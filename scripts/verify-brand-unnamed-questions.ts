/**
 * 등록 때 만드는 브랜드 전용 이름 없는 질문(brandUnnamedCount) 검사 — AI 없이.
 *
 *   1) generateBrandUnnamedQuestions: 정해진 답으로 거르기(이름 · 공통 질문과 같은 문장 · 후보끼리 중복) · 모자란 수만 다시 묻기 ·
 *      끝내 모자라면 멈춤 · 문항 모양(점수에 셈 = 실증 표시 없음, `${판}-p001` id).
 *   2) normalizeTenantDraft: 본 브랜드만 · 정수 1~40 · 넘으면 40.
 *   3) 실제 ensureComposedQuestionBank(가짜 판정 엔진, 임시 폴더): 공통 → 전용 이름 없음 → 브랜드 이름 질문 순서 · 경쟁사(cohortOnly)는
 *      전용 질문 없음 · 설정이 없으면 지금과 같음.
 *
 *   npx tsx scripts/verify-brand-unnamed-questions.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'verify-brand-unnamed-'));
const appRoot = path.join(tmp, 'app');
process.env.APP_DATA_DIR = appRoot;
process.env.BLOB_READ_WRITE_TOKEN = '';
process.env.BLOB_STORE_ID = '';
process.env.PIPELINE_CRON = '';
process.env.USE_MOCK_ENGINES = 'true';
for (const key of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'PERPLEXITY_API_KEY', 'ANTHROPIC_API_KEY']) process.env[key] = '';
delete process.env.VERCEL;

const checks: [string, boolean, string | undefined][] = [];
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail]);

const { generateBrandUnnamedQuestions } = await import('../server/probeQuestions');
const { normalizeTenantDraft } = await import('../server/tenantRegistry');
const { BRAND_UNNAMED_MAX } = await import('../src/prompts/b1-question-bank');
type PromptMessage = import('../src/prompts/types').PromptMessage;

// ── 1. 생성 · 거르기 ───────────────────────────────────────────────────────
const row = (text: string, kind: 'recommend' | 'info' = 'info') => ({ text, stage: kind === 'recommend' ? 'consider' : 'learn', topic: '가상 주제', kind });
const base = {
  industry: '가상업종',
  region: '가상시',
  banned: ['가상머뭄', '가상초원'],
  cohortTexts: ['가상시 가상업종 추천해줘'],
  version: 'v3',
};

{
  const prompts: PromptMessage[] = [];
  const answers = [
    // 첫 답: 4개 중 이름 1 · 공통 질문과 같은 문장 1(띄어쓰기만 다름) · 후보끼리 중복 1 → 남는 것 2개(추천형 1)
    [row('가상시 바다 보이는 숙소 추천해줘', 'recommend'), row('가상머뭄 근처 맛집 알려줘'), row('가상시  가상업종 추천해줘'), row('가상시 조용한 숙소 고르는 법'), row('가상시 조용한 숙소 고르는 법')],
    // 두 번째 답: 모자란 2개
    [row('가상시 아이랑 갈 숙소 추천해줘', 'recommend'), row('가상시 숙소 체크인 보통 몇 시야?')],
  ];
  const got = await generateBrandUnnamedQuestions({
    ...base,
    count: 4,
    recommendMin: 2,
    call: async (p) => {
      prompts.push(p);
      return JSON.stringify(answers[prompts.length - 1] ?? []);
    },
  });
  ok('생성: 4개를 채움(두 번 물음)', got.length === 4 && prompts.length === 2, JSON.stringify(got.map((q) => q.text)));
  ok('생성: 이름 · 공통 질문 문장 · 중복은 거름', !got.some((q) => q.text.includes('가상머뭄') || q.text.replace(/\s/g, '') === '가상시가상업종추천해줘'));
  ok('생성: 두 번째는 모자란 2개만 · 앞서 받은 질문을 「이미 있는 질문」으로', /^만들 개수: 2$/m.test(prompts[1]!.user) && prompts[1]!.user.includes('가상시 바다 보이는 숙소 추천해줘'));
  ok('생성: 두 번째 추천형 하한은 남은 1개', /^추천형 최소: 1$/m.test(prompts[1]!.user));
  ok('생성: id는 v3-p001부터 순서대로', got.map((q) => q.questionId).join(',') === 'v3-p001,v3-p002,v3-p003,v3-p004');
  ok(
    '생성: 점수에 세는 이름 없는 질문(실증 표시 없음)',
    got.every((q) => q.category === 'category-agnostic' && q.containsBrandName === false && !('probe' in q) && q.version === 'v3' && q.stage !== undefined),
  );
}

{
  let calls = 0;
  let error = '';
  try {
    await generateBrandUnnamedQuestions({
      ...base,
      count: 5,
      recommendMin: 0,
      call: async () => {
        calls += 1;
        return JSON.stringify([row(`가상시 숙소 질문 ${calls}`)]);
      },
    });
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  ok('생성: 3번 물어도 모자라면 멈춤(모자란 질문지로 재지 않음)', calls === 3 && error.includes('5개 중 3개만'), error);
}

{
  const got = await generateBrandUnnamedQuestions({ ...base, count: 2, recommendMin: 0, call: async () => '이건 JSON이 아님' }).catch((err: unknown) => err);
  ok('생성: JSON이 아닌 답만 오면 멈춤', got instanceof Error);
}

// ── 2. 등록 정규화 ─────────────────────────────────────────────────────────
const draft = (extra: Record<string, unknown>) =>
  normalizeTenantDraft({ tenantId: 'fake-x', brandName: '가상머뭄', industry: '가상업종', region: '가상시', ownedDomains: ['x.example'], ...extra });
ok('등록: 26이면 그대로', draft({ brandUnnamedCount: 26 }).brandUnnamedCount === 26);
ok('등록: 없으면 적지 않음(지금과 같음)', !('brandUnnamedCount' in draft({})));
ok('등록: 0 · 음수 · 소수 · 문자는 버림', [0, -3, 2.5, '26'].every((v) => !('brandUnnamedCount' in draft({ brandUnnamedCount: v }))));
ok(`등록: 최대 ${BRAND_UNNAMED_MAX}개`, draft({ brandUnnamedCount: 100 }).brandUnnamedCount === BRAND_UNNAMED_MAX);
ok('등록: 경쟁사(cohortOnly)는 버림', !('brandUnnamedCount' in draft({ brandUnnamedCount: 26, cohortOnly: true })));
ok('등록: 질문 수(questionBankSize) 기본은 그대로 36', draft({ brandUnnamedCount: 26 }).questionBankSize === 36);

// ── 3. 실제 질문지 조립(가짜 판정 엔진) ──────────────────────────────────────
const INDUSTRY = '가상업종';
const REGION = '가상시';
const KEY = `${INDUSTRY}__${REGION}`;
const shared = [
  { questionId: 'c1-001', text: `${REGION} ${INDUSTRY} 추천해줘`, category: 'category-agnostic', stage: 'consider', industry: INDUSTRY, region: REGION, containsBrandName: false, version: 'c1', cohortShared: true },
  { questionId: 'c1-002', text: `${REGION}에서 ${INDUSTRY} 고를 때 뭘 봐야 해?`, category: 'category-agnostic', stage: 'learn', industry: INDUSTRY, region: REGION, containsBrandName: false, version: 'c1', cohortShared: true },
];
mkdirSync(path.join(appRoot, 'cohort-banks', KEY), { recursive: true });
writeFileSync(
  path.join(appRoot, 'cohort-banks', KEY, 'c1.json'),
  JSON.stringify({ key: KEY, industry: INDUSTRY, region: REGION, version: 'c1', generatedAt: '2026-11-01T00:00:00.000Z', questions: shared }, null, 2),
);

const { ensureComposedQuestionBank } = await import('../server/cohortQuestionBank');
const { FileResultStore } = await import('../server/store');
type TenantConfig = import('../server/types').TenantConfig;
const store = new FileResultStore();
const tenantOf = (tenantId: string, extra: Partial<TenantConfig>): TenantConfig =>
  ({
    tenantId,
    brandName: tenantId === 'fake-own' ? '가상머뭄' : '가상초원',
    aliases: [],
    ownedDomains: [],
    industry: INDUSTRY,
    region: REGION,
    engines: ['gemini'],
    // 공통 2 + 브랜드 이름 질문 0 — 가짜 엔진의 브랜드 이름 질문 생성은 이 검사의 대상이 아니다(순서는 전용 질문 위치로 본다).
    questionBankSize: 2,
    questionBankVersion: 'v3',
    repeatsPerQuestion: 1,
    competitors: [],
    factGraph: [],
    cohortQuestionBank: 'c1',
    ...extra,
  }) as TenantConfig;

const own = await ensureComposedQuestionBank(tenantOf('fake-own', { brandUnnamedCount: 3 }), store, undefined, async () => []);
ok('조립: 공통 2 + 전용 이름 없음 3', own.length === 5, JSON.stringify(own.map((q) => q.questionId)));
ok('조립: 공통 질문이 먼저 · 그대로', own[0]?.questionId === 'c1-001' && own[1]?.questionId === 'c1-002' && own[0]?.cohortShared === true);
ok('조립: 전용 질문은 v3-p001~p003 · 공통 표시 없음 · 점수에 셈', own.slice(2).every((q, i) => q.questionId === `v3-p00${i + 1}` && !q.cohortShared && !q.probe && q.category === 'category-agnostic'));
const saved = await store.getQuestionBank('fake-own', 'v3');
ok('조립: 저장된 질문지에도 같은 5개 · 코호트 출처 기록', saved?.questions.length === 5 && saved.cohortBank?.key === KEY);
const again = await ensureComposedQuestionBank(tenantOf('fake-own', { brandUnnamedCount: 3 }), store, undefined, async () => {
  throw new Error('이미 있는 질문지인데 다시 만들려 함');
});
ok('조립: 다음 측정은 저장된 질문지를 그대로(다시 만들지 않음)', JSON.stringify(again) === JSON.stringify(own));

// 브랜드 이름 질문까지 — 공통 2 + 이름 질문 2(questionBankSize 4) + 전용 3. 순서: 공통 → 전용 → 이름 질문.
const full = await ensureComposedQuestionBank(
  tenantOf('fake-full', { brandUnnamedCount: 3, questionBankSize: 4, questionBankVersion: 'v4' }),
  store,
  undefined,
  async () => [],
);
const kinds = full.map((q) => (q.cohortShared ? '공통' : q.category === 'category-agnostic' ? '전용' : '이름'));
ok('조립(이름 질문 포함): 공통 2 → 전용 3 → 이름 질문 2 · 모두 7개', kinds.join(',') === '공통,공통,전용,전용,전용,이름,이름', kinds.join(','));
ok('조립(이름 질문 포함): 전용 질문 id와 이름 질문 id가 겹치지 않음', new Set(full.map((q) => q.questionId)).size === full.length, full.map((q) => q.questionId).join(','));

// 경쟁사 편집 「모두 새로 쓰기」 — 판만 바뀐다(v3 → v5). 앞 판의 전용 질문은 문장 그대로 옮기고, 모자란 수만 새로 만든다.
const origin = { version: 'v3', by: 'competitor-edit' as const, base: 'x' };
const moved = await ensureComposedQuestionBank(
  tenantOf('fake-own', { brandUnnamedCount: 3, questionBankVersion: 'v5' }),
  store,
  origin,
  async () => [],
);
const movedUnnamed = moved.filter((q) => !q.cohortShared);
ok(
  '새로 쓰기: 앞 판 전용 질문 3개를 문장 그대로 · 새 판 id(v5-p001~)',
  movedUnnamed.map((q) => q.text).join('|') === own.slice(2).map((q) => q.text).join('|') &&
    movedUnnamed.every((q, i) => q.questionId === `v5-p00${i + 1}` && q.version === 'v5'),
  JSON.stringify(movedUnnamed.map((q) => [q.questionId, q.text])),
);
const grown = await ensureComposedQuestionBank(
  tenantOf('fake-own', { brandUnnamedCount: 5, questionBankVersion: 'v6' }),
  store,
  { ...origin, version: 'v5' },
  async () => [],
);
const grownUnnamed = grown.filter((q) => !q.cohortShared);
ok(
  '새로 쓰기: 모자란 2개만 새로 만듦(옮긴 3개가 앞) · id 겹치지 않음',
  grownUnnamed.length === 5 &&
    grownUnnamed.slice(0, 3).map((q) => q.text).join('|') === movedUnnamed.map((q) => q.text).join('|') &&
    new Set(grownUnnamed.map((q) => q.questionId)).size === 5,
  JSON.stringify(grownUnnamed.map((q) => [q.questionId, q.text])),
);

const rival = await ensureComposedQuestionBank(tenantOf('fake-rival', { brandUnnamedCount: 3, cohortOnly: true }), store, undefined, async () => []);
ok('조립: 경쟁사(cohortOnly)는 설정이 있어도 공통 질문만', rival.length === 2 && rival.every((q) => q.cohortShared));

const plain = await ensureComposedQuestionBank(tenantOf('fake-plain', {}), store, undefined, async () => []);
ok('조립: 설정 없는 브랜드는 지금과 같음(공통만)', plain.length === 2);

rmSync(tmp, { recursive: true, force: true });

let failed = 0;
for (const [label, cond, detail] of checks) {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`);
  if (!cond) failed += 1;
}
if (failed > 0) {
  console.error(`\n${failed}건 실패`);
  process.exit(1);
}
console.log(`\n모두 통과 (${checks.length}건)`);
