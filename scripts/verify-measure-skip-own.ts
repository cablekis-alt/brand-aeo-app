/**
 * 측정 때 브랜드 전용 이름 없는 질문 빼기(2026-11-30 결정) 검사 — AI 없이(가짜 엔진, 임시 폴더).
 *
 * 측정 화면의 「브랜드 전용 질문 n개도 묻기」를 끄면 이번 측정만 공통 질문 + 이름 넣은 질문으로 묻는다. 질문지는 그대로 두고, 함께
 * 재는 경쟁사도 넘겨받은 전용 질문을 빼 같은 시험지로 둔다. 카드에 ownUnnamedSkipped를 적어 같은 조건 비교에서 질문지가 다른 것으로 본다.
 *
 *   1) withoutOwnUnnamed · ownUnnamedSkippable — 무엇을 빼고 무엇을 남기나, 공통 질문 없는 질문지는 그대로.
 *   2) 같은 조건 비교(comparability) · 이어 쓰기 조건 · 보고서 비교 질문 집합.
 *   3) 실제 측정(measureAndBake) — 이 브랜드만 · 경쟁사도 함께, 물은 질문 · 카드 표시 · 질문지 파일 그대로 · 측정 전 계획.
 *
 *   npx tsx scripts/verify-measure-skip-own.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'verify-measure-skip-own-'));
process.env.APP_DATA_DIR = tmp;
process.env.BLOB_READ_WRITE_TOKEN = '';
process.env.BLOB_STORE_ID = '';
process.env.PIPELINE_CRON = '';
process.env.USE_MOCK_ENGINES = 'true';
for (const key of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'PERPLEXITY_API_KEY', 'ANTHROPIC_API_KEY']) process.env[key] = '';
delete process.env.VERCEL;

const checks: [string, boolean, string | undefined][] = [];
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail]);

type QuestionSpec = import('../src/prompts/types').QuestionSpec;
type WeeklyScorecard = import('../src/prompts/b8-report').WeeklyScorecard;
const IND = '가상업종';
const REG = '가상시';
const q = (questionId: string, text: string, extra: Partial<QuestionSpec> = {}): QuestionSpec => ({
  questionId,
  text,
  category: 'category-agnostic',
  stage: 'consider',
  industry: IND,
  region: REG,
  containsBrandName: false,
  version: questionId.split('-')[0]!,
  ...extra,
});
const shared = [q('c1-001', '가상시 가상업종 추천해줘', { cohortShared: true }), q('c1-002', '가상시 가상업종 고르는 법', { cohortShared: true, stage: 'learn' })];
const own = [q('v3-p001', '가상시 바다 보이는 숙소 추천해줘'), q('v3-p002', '가상시 조용한 숙소 고르는 법', { stage: 'learn' })];
const named = q('v3-001', '가상머뭄 체크인 몇 시야?', { category: 'brand-direct', containsBrandName: true, stage: 'decide' });
const probe = q('v3-p003', '실증 질문', { probe: true });
const clientBank = [...shared, ...own, named, probe];
const ids = (list: { questionId: string }[]) => list.map((x) => x.questionId).join(',');

try {
  // ── 1. 무엇을 빼나 ─────────────────────────────────────────────────────────
  const { withoutOwnUnnamed, ownUnnamedSkippable, examKeyOf } = await import('../src/lib/cohortExam');
  ok('빼기: 공통 · 이름 질문 · 실증은 남기고 전용 2개만 뺌', ids(withoutOwnUnnamed(clientBank)) === 'c1-001,c1-002,v3-001,v3-p003', ids(withoutOwnUnnamed(clientBank)));
  ok('빼기: 뺀 질문의 시험지 서명은 빈 값', examKeyOf(withoutOwnUnnamed(clientBank)) === '' && examKeyOf(clientBank) !== '');
  const rivalBank = [...shared, q('v5-x001', '가상시 바다 보이는 숙소 추천해줘', { examFrom: 'me' }), q('v5-001', '가상초원 주차 돼?', { category: 'brand-direct', containsBrandName: true })];
  ok('빼기: 경쟁사가 넘겨받은 전용 질문도 뺌', ids(withoutOwnUnnamed(rivalBank)) === 'c1-001,c1-002,v5-001', ids(withoutOwnUnnamed(rivalBank)));
  const noShared = [...own, named];
  ok('빼기: 공통 질문이 없는 질문지는 뺄 수 없음 · 그대로', !ownUnnamedSkippable(noShared) && withoutOwnUnnamed(noShared).length === noShared.length);
  ok('빼기: 전용 질문이 없으면 뺄 수 없음', !ownUnnamedSkippable([...shared, named]));
  ok('빼기: 공통 + 전용이 있으면 뺄 수 있음', ownUnnamedSkippable(clientBank));

  // ── 2. 같은 조건 · 이어 쓰기 · 보고서 비교 ───────────────────────────────────
  const { compareConditions } = await import('../src/lib/comparability');
  const { sameMeasureConditions } = await import('../src/lib/cohortBaseline');
  const card = (tenantId: string, weekOf: string, extra: Partial<WeeklyScorecard> = {}) =>
    ({
      tenantId,
      brandName: tenantId,
      weekOf,
      industry: IND,
      region: REG,
      aeoScore: { current: 10 },
      enginesUsed: ['gemini'],
      judgeEngine: 'claude',
      judgeModel: 'm',
      modelsUsed: { gemini: 'g' },
      repeatsPerQuestion: 1,
      questionBankVersion: 'v3',
      ...extra,
    }) as unknown as WeeklyScorecard;
  const diff = compareConditions(card('me', '2026-W49', { examKey: 'k' }), card('me', '2026-W50', { ownUnnamedSkipped: true }));
  ok(
    '같은 조건: 같은 판이어도 전용 질문을 뺀 측정은 질문지 바뀜',
    diff.length === 1 && diff[0]!.dimension === '질문지' && diff[0]!.state === 'changed' && diff[0]!.to === 'v3 · 전용 질문 뺌',
    JSON.stringify(diff),
  );
  ok('같은 조건: 둘 다 뺀 측정이면 같음', compareConditions(card('me', '2026-W49', { ownUnnamedSkipped: true }), card('me', '2026-W50', { ownUnnamedSkipped: true })).length === 0);
  ok(
    '이어 쓰기: 뺀 측정은 서명 없는 경쟁사 기록(공통 질문만)과 같은 조건',
    sameMeasureConditions(card('rival', '2026-W49', { questionBankVersion: 'v4' }), card('me', '2026-W50', { ownUnnamedSkipped: true })),
  );
  ok(
    '이어 쓰기: 뺀 측정은 전용 질문을 받은 경쟁사 기록과 다른 조건',
    !sameMeasureConditions(card('rival', '2026-W49', { examKey: examKeyOf(clientBank) }), card('me', '2026-W50', { ownUnnamedSkipped: true })),
  );
  const { compareGeneralQuestions, generalQuestionTexts } = await import('../src/lib/questionScope');
  const skipped = { ownUnnamedSkipped: true };
  ok('보고서: 뺀 카드는 공통 질문만 셈', [...(generalQuestionTexts({ questions: clientBank }, skipped) ?? [])].length === 2);
  ok(
    '보고서: 둘 다 뺀 카드면 질문지 「같음」',
    compareGeneralQuestions(generalQuestionTexts({ questions: clientBank }, skipped), generalQuestionTexts({ questions: rivalBank }, skipped))?.state === 'same',
  );
  ok('보고서: 뺀 카드 표시가 없으면 전용 질문까지 셈(지금 그대로)', [...(generalQuestionTexts({ questions: clientBank }) ?? [])].length === 4);

  // ── 3. 실제 측정 ───────────────────────────────────────────────────────────
  const put = (rel: string, value: unknown) => {
    const file = path.join(tmp, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2));
  };
  const KEY = `${IND}__${REG}`;
  const base = { engines: ['gemini'], repeatsPerQuestion: 1, factGraph: [], cohortQuestionBank: 'c1', industry: IND, region: REG };
  put('tenants.overlay.json', [
    {
      ...base,
      tenantId: 'fake-me',
      brandName: '가상머뭄',
      aliases: ['가상머뭄'],
      ownedDomains: ['fake-me.example'],
      questionBankSize: 5,
      questionBankVersion: 'v3',
      competitors: [{ name: '가상초원', aliases: ['가상초원'], domains: ['fake-rival.example'] }],
    },
    { ...base, tenantId: 'fake-rival', brandName: '가상초원', aliases: ['가상초원'], ownedDomains: ['fake-rival.example'], questionBankSize: 3, questionBankVersion: 'v4', competitors: [], cohortOnly: true },
  ]);
  put(`cohort-banks/${KEY}/c1.json`, { key: KEY, industry: IND, region: REG, version: 'c1', generatedAt: '2026-11-01T00:00:00.000Z', questions: shared });
  const bankOf = (version: string, questions: QuestionSpec[]) => ({ version, generatedAt: '2026-11-01T00:00:00.000Z', cohortBank: { key: KEY, version: 'c1' }, questions });
  const rivalNamed = q('v4-001', '가상초원 주차 돼?', { category: 'brand-direct', containsBrandName: true, stage: 'decide' });
  put('data/fake-me/question-bank/v3.json', bankOf('v3', clientBank));
  put('data/fake-rival/question-bank/v4.json', bankOf('v4', [...shared, rivalNamed]));
  const clientBankFile = readFileSync(path.join(tmp, 'data/fake-me/question-bank/v3.json'), 'utf-8');

  const { measureAndBake, measurePreview } = await import('../server/measureAndBake');
  const { loadRuntimeTenants } = await import('../server/tenantRegistry');
  const { getIsoWeekString } = await import('../server/dateUtil');
  const { FileResultStore } = await import('../server/store');
  const store = new FileResultStore();
  const week = getIsoWeekString(new Date());
  const tenantOf = async (id: string) => (await loadRuntimeTenants()).find((t) => t.tenantId === id)!;
  const askedIds = async (id: string) => [...new Set((await store.getQuestionAnalyses(id, week)).map((a) => a.questionId))].sort().join(',');
  const weekCard = async (id: string) => (await store.getScorecardHistory(id, 99)).find((c) => c.weekOf === week);

  const plan = await measurePreview(await tenantOf('fake-me'), store);
  ok('계획: 전용 질문 2개 · 뺄 수 있음', plan.ownUnnamed.count === 2 && plan.ownUnnamed.skippable && !plan.skipOwnUnnamed, JSON.stringify(plan.ownUnnamed));
  const planSkip = await measurePreview(await tenantOf('fake-me'), store, true);
  ok('계획: 빼고 잴 때의 계획이라고 적음', planSkip.skipOwnUnnamed === true);

  // 이 브랜드만 · 전용 질문 뺌
  await measureAndBake(await tenantOf('fake-me'), store, { selfOnly: true, skipOwnUnnamed: true });
  ok('이 브랜드만 · 뺌: 공통 · 이름 질문 · 실증만 물음', (await askedIds('fake-me')) === 'c1-001,c1-002,v3-001,v3-p003', await askedIds('fake-me'));
  const mineSkipped = await weekCard('fake-me');
  ok('이 브랜드만 · 뺌: 카드에 ownUnnamedSkipped · 서명 없음', mineSkipped?.ownUnnamedSkipped === true && !mineSkipped?.examKey, JSON.stringify({ s: mineSkipped?.ownUnnamedSkipped, k: mineSkipped?.examKey }));
  ok('이 브랜드만 · 뺌: 질문지 파일은 그대로', readFileSync(path.join(tmp, 'data/fake-me/question-bank/v3.json'), 'utf-8') === clientBankFile);

  // 경쟁사도 함께 · 전용 질문 뺌 — 경쟁사는 시험지 판이 올라도 넘겨받은 전용 질문은 묻지 않는다
  await measureAndBake(await tenantOf('fake-me'), store, { skipOwnUnnamed: true });
  const rivalCard = await weekCard('fake-rival');
  const rivalAsked = await askedIds('fake-rival');
  ok('함께 · 뺌: 경쟁사는 넘겨받은 전용 질문을 묻지 않음', rivalAsked !== '' && !rivalAsked.includes('-x'), rivalAsked);
  ok('함께 · 뺌: 경쟁사 카드에도 ownUnnamedSkipped', rivalCard?.ownUnnamedSkipped === true);
  ok('함께 · 뺌: 고객 순위는 경쟁사와 함께(2곳)', (await weekCard('fake-me'))?.cohortRank?.totalTenants === 2);

  // 다시 모두 묻기 — 같은 주 카드가 덮이고 표시가 사라진다
  await measureAndBake(await tenantOf('fake-me'), store, { selfOnly: true });
  ok('다시 모두 물음: 전용 질문까지 물음', (await askedIds('fake-me')) === 'c1-001,c1-002,v3-001,v3-p001,v3-p002,v3-p003', await askedIds('fake-me'));
  const mineFull = await weekCard('fake-me');
  ok('다시 모두 물음: 카드 표시 없음 · 서명 있음', !mineFull?.ownUnnamedSkipped && mineFull?.examKey === examKeyOf(clientBank));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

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
