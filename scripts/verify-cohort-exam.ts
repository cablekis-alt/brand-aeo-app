/**
 * 같은 시험지(2단계) 검사 — AI 없이(가짜 엔진).
 *
 * 경쟁사(비교용 브랜드)는 같은 코호트 고객 브랜드의 전용 이름 없는 질문까지 받아, 고객과 경쟁사의 이름 없는 질문이 문장까지 같아진다
 * (src/lib/cohortExam.ts). 고객 전용 질문이 바뀌면 경쟁사 질문지 판이 오르고, 서명이 다른 옛 경쟁사 기록은 이어 쓰지 않는다.
 *
 *   1) examKeyOf · examQuestionsFor — 순서 · 띄어쓰기 무관 · 모으기 · 중복 · id · 넘겨받은 표시.
 *   2) 실제 alignCohortExam + ensureQuestionBank(임시 폴더 · 오버레이) — 판 올림 · 질문지 조립 · 서명 같음 · 다시 불러도 그대로.
 *   3) 이어 쓰기 · 측정 권장의 서명 조건.
 *   4) 보고서 비교: 같은 시험지면 「같음」.
 *
 *   npx tsx scripts/verify-cohort-exam.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'verify-cohort-exam-'));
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

type QuestionSpec = import('../src/prompts/types').QuestionSpec;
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
const named = q('v3-001', '가상머뭄 체크인 몇 시야?', { category: 'brand-direct', containsBrandName: true, stage: 'decide' });

// ── 1. 서명 · 모으기 ─────────────────────────────────────────────────────────
const { examKeyOf, examQuestionsFor, ownUnnamedQuestions } = await import('../src/lib/cohortExam');
const own = [q('v3-p001', '가상시 바다 보이는 숙소 추천해줘'), q('v3-p002', '가상시 조용한 숙소 고르는 법', { stage: 'learn' })];
const clientBank = [...shared, ...own, named, q('v3-p003', '실증 질문', { probe: true })];
ok('서명: 공통 질문만 있으면 빈 값', examKeyOf([...shared, named]) === '');
ok('서명: 순서 · 띄어쓰기가 달라도 같음', examKeyOf(clientBank) === examKeyOf([q('z-1', '가상시  조용한 숙소 고르는 법'), q('z-2', '가상시 바다 보이는 숙소 추천해줘')]));
ok('서명: 문장이 하나 다르면 다름', examKeyOf(clientBank) !== examKeyOf([q('z-1', '가상시 조용한 숙소 고르는 법')]));
ok('전용 질문: 공통 · 이름 질문 · 실증은 빼고 2개', ownUnnamedQuestions(clientBank).map((x) => x.questionId).join(',') === 'v3-p001,v3-p002');
const other = [...shared, q('v2-p001', '가상시 바다 보이는 숙소 추천해줘'), q('v2-p002', '가상시 아이랑 갈 숙소')];
const exam = examQuestionsFor([{ tenantId: 'zz', questions: other }, { tenantId: 'me', questions: clientBank }], { version: 'v5', industry: IND, region: REG });
ok('모으기: 고객 id 순 · 같은 문장은 한 번(3개)', exam.map((x) => `${x.questionId}:${x.examFrom}`).join(',') === 'v5-x001:me,v5-x002:me,v5-x003:zz', exam.map((x) => `${x.questionId}:${x.examFrom}`).join(','));
ok('모으기: 넘겨받은 질문은 이름 없음 · 공통 아님 · 경쟁사 판', exam.every((x) => x.category === 'category-agnostic' && !x.cohortShared && !x.containsBrandName && x.version === 'v5'));
ok('모으기: 넘겨받은 질문은 그 경쟁사의 전용 질문으로 다시 세지 않음', ownUnnamedQuestions(exam).length === 0);

// ── 2. 실제 판 올림 · 조립 ───────────────────────────────────────────────────
const put = (file: string, value: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
};
const tenantOf = (tenantId: string, brandName: string, version: string, cohortOnly: boolean) => ({
  tenantId,
  brandName,
  aliases: [brandName],
  ownedDomains: cohortOnly ? [] : [`${tenantId}.example`],
  industry: IND,
  region: REG,
  engines: ['gemini'],
  questionBankSize: 2,
  questionBankVersion: version,
  repeatsPerQuestion: 1,
  competitors: [],
  factGraph: [],
  cohortQuestionBank: 'c1',
  ...(cohortOnly ? { cohortOnly: true } : {}),
});
const KEY = `${IND}__${REG}`;
put(path.join(appRoot, 'cohort-banks', KEY, 'c1.json'), { key: KEY, industry: IND, region: REG, version: 'c1', generatedAt: '2026-11-01T00:00:00.000Z', questions: shared });
put(path.join(appRoot, 'tenants.overlay.json'), [tenantOf('fake-me', '가상머뭄', 'v3', false), tenantOf('fake-rival', '가상초원', 'v4', true)]);
const bankOf = (version: string, questions: QuestionSpec[]) => ({ version, generatedAt: '2026-11-01T00:00:00.000Z', cohortBank: { key: KEY, version: 'c1' }, questions });
put(path.join(appRoot, 'data', 'fake-me', 'question-bank', 'v3.json'), bankOf('v3', clientBank));
// 경쟁사의 옛 질문지 — 공통 질문만(고객 전용 질문을 받기 전)
put(path.join(appRoot, 'data', 'fake-rival', 'question-bank', 'v4.json'), bankOf('v4', shared));

const { alignCohortExam, ensureQuestionBank } = await import('../server/pipeline');
const { loadRuntimeTenants } = await import('../server/tenantRegistry');
const { FileResultStore } = await import('../server/store');
const store = new FileResultStore();
const rivalNow = async () => (await loadRuntimeTenants()).find((t) => t.tenantId === 'fake-rival')!;
const meNow = async () => (await loadRuntimeTenants()).find((t) => t.tenantId === 'fake-me')!;

const aligned = await alignCohortExam(await rivalNow(), store);
ok('판 올림: 고객 전용 질문이 생겨 경쟁사 v4 → v5', aligned.tenant.questionBankVersion === 'v5', aligned.tenant.questionBankVersion);
const overlay = JSON.parse(readFileSync(path.join(appRoot, 'tenants.overlay.json'), 'utf-8')) as { tenantId: string; questionBankVersion: string }[];
ok('판 올림: 오버레이에 v5 · 고객 판은 그대로', overlay.find((t) => t.tenantId === 'fake-rival')?.questionBankVersion === 'v5' && overlay.find((t) => t.tenantId === 'fake-me')?.questionBankVersion === 'v3');
ok('판 올림: 옛 v4 질문지 파일은 그대로', readFileSync(path.join(appRoot, 'data', 'fake-rival', 'question-bank', 'v4.json'), 'utf-8') === JSON.stringify(bankOf('v4', shared), null, 2));
const rivalQuestions = await ensureQuestionBank(aligned.tenant, store, aligned.exam);
ok('조립: 경쟁사 v5 = 공통 2 + 고객 전용 2', rivalQuestions.map((x) => x.questionId).join(',') === 'c1-001,c1-002,v5-x001,v5-x002', rivalQuestions.map((x) => x.questionId).join(','));
ok('조립: 고객과 경쟁사의 시험지 서명이 같음', examKeyOf(rivalQuestions) === examKeyOf(clientBank) && examKeyOf(clientBank) !== '');
const again = await alignCohortExam(await rivalNow(), store);
ok('다시 맞추기: 서명이 같으면 판을 올리지 않음', again.tenant.questionBankVersion === 'v5');
ok('고객 브랜드는 맞추지 않음(그대로)', (await alignCohortExam(await meNow(), store)).exam === undefined);

// 고객 전용 질문이 바뀌면(새 판 v4) 경쟁사 판이 또 오른다
put(path.join(appRoot, 'data', 'fake-me', 'question-bank', 'v4.json'), bankOf('v4', [...shared, ...own, q('v4-p003', '가상시 반려견 숙소'), named]));
put(path.join(appRoot, 'tenants.overlay.json'), [tenantOf('fake-me', '가상머뭄', 'v4', false), tenantOf('fake-rival', '가상초원', 'v5', true)]);
const changed = await alignCohortExam(await rivalNow(), store);
ok('고객 전용 질문이 바뀌면 경쟁사 v5 → v6 · 넘겨받는 질문 3개', changed.tenant.questionBankVersion === 'v6' && changed.exam?.length === 3, `${changed.tenant.questionBankVersion} ${changed.exam?.length}`);
let mismatch = '';
try {
  await ensureQuestionBank({ ...(await rivalNow()), questionBankVersion: 'v5' }, store, changed.exam);
} catch (err) {
  mismatch = err instanceof Error ? err.message : String(err);
}
ok('판을 올리지 않고 다른 시험지로 재려 하면 멈춤', mismatch.includes('시험지'), mismatch);

// 판이 오를 때 경쟁사 자기 이름 질문은 앞 판에서 옮긴다(AI로 새로 만들지 않음 — 가짜 엔진이면 「mock 브랜드」 문장이 된다)
{
  const rivalNamed = q('v4-001', '가상초원 주차 돼?', { category: 'brand-direct', containsBrandName: true, stage: 'decide' });
  put(path.join(appRoot, 'data', 'fake-rival2', 'question-bank', 'v4.json'), bankOf('v4', [...shared, rivalNamed]));
  const overlayNow = JSON.parse(readFileSync(path.join(appRoot, 'tenants.overlay.json'), 'utf-8')) as unknown[];
  put(path.join(appRoot, 'tenants.overlay.json'), [...overlayNow, { ...tenantOf('fake-rival2', '가상초원', 'v4', true), questionBankSize: 3 }]);
  const r2 = (await loadRuntimeTenants()).find((t) => t.tenantId === 'fake-rival2')!;
  const a2 = await alignCohortExam(r2, store);
  const built = await ensureQuestionBank(a2.tenant, store, a2.exam);
  const namedNow = built.filter((x) => x.category !== 'category-agnostic');
  ok(
    '판 올림: 경쟁사 이름 질문은 앞 판 문장 그대로 · 새 판 id',
    a2.tenant.questionBankVersion === 'v5' && namedNow.length === 1 && namedNow[0]!.text === '가상초원 주차 돼?' && namedNow[0]!.questionId === 'v5-001',
    JSON.stringify(namedNow.map((x) => [x.questionId, x.text])),
  );
  ok('판 올림: 순서는 공통 → 넘겨받은 전용 → 이름 질문', built.map((x) => (x.cohortShared ? 'c' : x.examFrom ? 'x' : 'n')).join('') === 'ccxxxn', built.map((x) => x.questionId).join(','));
}

// ── 3. 이어 쓰기 · 측정 권장 ─────────────────────────────────────────────────
const { sameMeasureConditions, adviseBaseline } = await import('../src/lib/cohortBaseline');
type WeeklyScorecard = import('../src/prompts/b8-report').WeeklyScorecard;
const card = (tenantId: string, weekOf: string, examKey?: string) =>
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
    ...(examKey ? { examKey } : {}),
  }) as unknown as WeeklyScorecard;
const key = examKeyOf(clientBank);
ok('이어 쓰기: 서명이 같으면 같은 조건', sameMeasureConditions(card('a', '2026-W49', key), card('me', '2026-W50', key)));
ok('이어 쓰기: 고객 전용 질문을 받기 전 경쟁사 기록(서명 없음)은 다른 조건', !sameMeasureConditions(card('a', '2026-W49'), card('me', '2026-W50', key)));
ok('이어 쓰기: 둘 다 서명 없으면(전용 질문 없는 코호트) 같은 조건', sameMeasureConditions(card('a', '2026-W49'), card('me', '2026-W50')));
const advice = adviseBaseline({
  weekOf: '2026-W50',
  anchor: card('me', '2026-W49', key),
  peers: [{ tenantId: 'a', brandName: '가', latest: card('a', '2026-W49') }],
  enginesNow: ['gemini'],
  judgeEngineNow: 'claude',
  examKeyNow: key,
  refreshWeeks: null,
});
ok('권장: 경쟁사가 전용 질문을 받기 전 기록이면 함께 측정', advice.recommendFull && (advice.peers[0]!.reason ?? '').includes('시험지 다름'), advice.peers[0]!.reason ?? '');
const changedNow = adviseBaseline({
  weekOf: '2026-W50',
  anchor: card('me', '2026-W49', key),
  peers: [{ tenantId: 'a', brandName: '가', latest: card('a', '2026-W49', key) }],
  enginesNow: ['gemini'],
  judgeEngineNow: 'claude',
  examKeyNow: 'other-key',
  refreshWeeks: null,
});
ok('권장: 이 브랜드 전용 질문이 바뀌었으면(지금 질문지 서명) 함께 측정', changedNow.recommendFull);

// ── 4. 보고서 비교 ───────────────────────────────────────────────────────────
const { compareGeneralQuestions, generalQuestionTexts } = await import('../src/lib/questionScope');
ok(
  '보고서: 같은 시험지면 질문지 「같음」(전용 +n이 아님)',
  compareGeneralQuestions(generalQuestionTexts({ questions: clientBank }), generalQuestionTexts({ questions: rivalQuestions }))?.state === 'same',
);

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
