/**
 * 경쟁사 기록 이어 쓰기(1단계) 검사 — AI 없이.
 *
 * 2026-11-30 결정: 경쟁사까지 함께 재는 것은 처음과 조건이 바뀔 때(그리고 브랜드별 주기를 정했으면 그 주기가 지났을 때)뿐이고,
 * 그 사이에는 고객 브랜드만 잰다. 고객만 잰 주에도 순위 · 비교가 비지 않게 같은 조건의 경쟁사 최근 기록을 이어 쓴다.
 *
 *   1) selectCohortBaseline: 그 주 카드 + 그 주에 없는 구성원의 가장 최근 같은 조건 카드 · 조건 다름/확인 불가 · 미래 주 · 제외 목록.
 *   2) adviseBaseline: 처음 · 조건 바뀜 · 주기 지남이면 함께, 아니면 이 브랜드만.
 *   3) computeCohortRank · sameCohortRank: 이어 쓴 카드의 주차를 목록에 남기고 비교에 넣는다.
 *   4) 실제 FileResultStore(임시 폴더): getCohortScorecards carry · reconcileCohortRanks가 고객 카드만 다시 쓰고 경쟁사 카드는 그대로.
 *   5) 경쟁사 다시 재는 주기 값 검사.
 *
 *   npx tsx scripts/verify-cohort-baseline.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'verify-cohort-baseline-'));
process.env.APP_DATA_DIR = path.join(tmp, 'app');
process.env.BLOB_READ_WRITE_TOKEN = '';
process.env.BLOB_STORE_ID = '';
process.env.PIPELINE_CRON = '';
delete process.env.VERCEL;

const checks: [string, boolean, string | undefined][] = [];
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail]);

const { selectCohortBaseline, adviseBaseline, sameMeasureConditions } = await import('../src/lib/cohortBaseline');
const { computeCohortRank, sameCohortRank } = await import('../server/scoring');
type WeeklyScorecard = import('../src/prompts/b8-report').WeeklyScorecard;

const IND = '가상업종';
const REG = '가상시';
const card = (tenantId: string, weekOf: string, score: number, extra: Partial<WeeklyScorecard> = {}): WeeklyScorecard =>
  ({
    tenantId,
    brandName: tenantId.toUpperCase(),
    weekOf,
    industry: IND,
    region: REG,
    aeoScore: { current: score, ma4: score, previousWeek: null, ciLow: score, ciHigh: score },
    mentionRate: score / 100,
    shareOfMention: null,
    avgRecommendationRank: null,
    rankedResponses: 0,
    factualityScore: null,
    brandOwnedCitationRate: 0,
    cohortRank: { position: 1, totalTenants: 1, tiedCount: 1, members: [{ tenantId, aeoScore: score }] },
    hallucinationFlags: [],
    enginesUsed: ['gemini', 'openai'],
    judgeEngine: 'claude',
    judgeModel: 'claude-sonnet-5-5',
    modelsUsed: { gemini: 'g-1', openai: 'o-1' },
    repeatsPerQuestion: 1,
    questionBankVersion: 'v3',
    ...extra,
  }) as WeeklyScorecard;

// ── 1. 고르기 ───────────────────────────────────────────────────────────────
{
  const me50 = card('me', '2026-W50', 20);
  const a = [card('a', '2026-W46', 30), card('a', '2026-W49', 40)];
  const b = [card('b', '2026-W49', 10, { judgeModel: 'claude-haiku-5-5' })]; // 판정 모델 다름
  const c = [card('c', '2026-W49', 50, { judgeModel: undefined })]; // 판정 모델 기록 없음 — 확인 불가
  const d = [card('d', '2026-W51', 60)]; // 미래 주
  const e = [card('e', '2026-W50', 5)]; // 그 주에 잼
  const f = [card('f', '2026-W48', 25, { industry: '다른업종' })]; // 다른 코호트
  const g = [card('g', '2026-W47', 15)];
  const got = selectCohortBaseline(
    [
      { tenantId: 'me', cards: [me50] },
      { tenantId: 'a', cards: a },
      { tenantId: 'b', cards: b },
      { tenantId: 'c', cards: c },
      { tenantId: 'd', cards: d },
      { tenantId: 'e', cards: e },
      { tenantId: 'f', cards: f },
      { tenantId: 'g', cards: g },
    ],
    IND,
    REG,
    '2026-W50',
    (x) => x.tenantId === 'g',
  );
  const ids = got.cards.map((x) => `${x.tenantId}@${x.weekOf}`).join(',');
  ok('고르기: 그 주 카드 먼저, 이어 쓴 것은 가장 최근 주(a W49)', ids === 'me@2026-W50,e@2026-W50,a@2026-W49', ids);
  ok('고르기: 판정 모델 다름(b) · 기록 없음(c) · 미래 주(d) · 다른 코호트(f) · 제외(g)는 빠짐', got.carried.length === 1 && got.carried[0]!.tenantId === 'a');
  ok('고르기: 그 주 카드가 없으면 아무것도 이어 쓰지 않음', selectCohortBaseline([{ tenantId: 'a', cards: a }], IND, REG, '2026-W50').cards.length === 0);
  ok('조건 같음: 질문지 판만 다르면 같은 조건', sameMeasureConditions(card('x', '2026-W49', 1, { questionBankVersion: 'v9' }), me50));
  ok('조건 다름: 수집 모델이 바뀌면 다른 조건', !sameMeasureConditions(card('x', '2026-W49', 1, { modelsUsed: { gemini: 'g-2', openai: 'o-1' } }), me50));
}

// ── 2. 권장 ─────────────────────────────────────────────────────────────────
{
  const anchor = card('me', '2026-W49', 20);
  const peer = (id: string, latest: WeeklyScorecard | null) => ({ tenantId: id, brandName: id.toUpperCase(), latest });
  const base = { weekOf: '2026-W51', enginesNow: ['openai', 'gemini'], judgeEngineNow: 'claude', refreshWeeks: null as number | null };
  const fine = adviseBaseline({ ...base, anchor, peers: [peer('a', card('a', '2026-W48', 30)), peer('b', card('b', '2026-W49', 10))] });
  ok('권장: 같은 조건 기록이 모두 있으면 이 브랜드만', !fine.recommendFull && fine.oldestWeekOf === '2026-W48' && fine.reason.includes('3주 전'), fine.reason);
  ok('권장: 처음이면 함께', adviseBaseline({ ...base, anchor: null, peers: [peer('a', card('a', '2026-W48', 30))] }).recommendFull);
  const noRecord = adviseBaseline({ ...base, anchor, peers: [peer('a', null)] });
  ok('권장: 기록 없는 경쟁사가 있으면 함께', noRecord.recommendFull && noRecord.peers[0]!.reason === '측정 기록 없음');
  const engines = adviseBaseline({ ...base, enginesNow: ['openai'], anchor, peers: [peer('a', card('a', '2026-W48', 30))] });
  ok('권장: 지금 수집 엔진과 다르면 함께', engines.recommendFull && engines.peers[0]!.reason === '수집 엔진이 지금과 다름');
  const judge = adviseBaseline({ ...base, judgeEngineNow: 'gemini', anchor, peers: [peer('a', card('a', '2026-W48', 30))] });
  ok('권장: 지금 판정 엔진과 다르면 함께', judge.recommendFull && judge.peers[0]!.reason === '판정 엔진이 지금과 다름');
  const model = adviseBaseline({ ...base, anchor, peers: [peer('a', card('a', '2026-W48', 30, { judgeModel: 'claude-haiku-5-5' }))] });
  ok('권장: 이 브랜드 마지막 측정과 모델이 다르면 함께 · 무엇이 다른지', model.recommendFull && (model.peers[0]!.reason ?? '').includes('판정 모델'), model.peers[0]!.reason ?? '');
  const due = adviseBaseline({ ...base, refreshWeeks: 4, anchor, peers: [peer('a', card('a', '2026-W47', 30))] });
  ok('권장: 주기(4주)가 지나면 함께', due.recommendFull && due.reason.includes('주기 4주'), due.reason);
  const notDue = adviseBaseline({ ...base, refreshWeeks: 4, anchor, peers: [peer('a', card('a', '2026-W48', 30))] });
  ok('권장: 주기 안이면 이 브랜드만', !notDue.recommendFull);
  ok('권장: 경쟁사가 없으면 이 브랜드만', !adviseBaseline({ ...base, anchor, peers: [] }).recommendFull);
}

// ── 3. 순위 목록 ─────────────────────────────────────────────────────────────
{
  const pool = [card('me', '2026-W50', 20), card('a', '2026-W49', 40), card('b', '2026-W50', 20)];
  const r = computeCohortRank(20, pool, '2026-W50');
  ok('순위: 이어 쓴 카드도 분모에 · 동점', r.position === 2 && r.totalTenants === 3 && r.tiedCount === 2);
  ok('순위: 이어 쓴 카드만 주차를 남김', JSON.stringify(r.members) === JSON.stringify([{ tenantId: 'a', aeoScore: 40, weekOf: '2026-W49' }, { tenantId: 'b', aeoScore: 20 }, { tenantId: 'me', aeoScore: 20 }]), JSON.stringify(r.members));
  ok('순위: 주차를 주지 않으면 지금과 같음(주차 없음)', computeCohortRank(20, pool).members!.every((m) => !('weekOf' in m)));
  const sameScoresOtherWeek = { ...r, members: r.members!.map((m) => (m.tenantId === 'a' ? { ...m, weekOf: '2026-W48' } : m)) };
  ok('순위 비교: 점수가 같아도 기준 주차가 다르면 다른 순위로 봄', !sameCohortRank(sameScoresOtherWeek, r) && sameCohortRank(r, r));
}

// ── 4. 실제 저장소 ───────────────────────────────────────────────────────────
{
  const { FileResultStore } = await import('../server/store');
  const { reconcileCohortRanks } = await import('../server/cohortRank');
  const dataDir = path.join(process.env.APP_DATA_DIR!, 'data');
  const histories: Record<string, WeeklyScorecard[]> = {
    me: [card('me', '2026-W49', 18), card('me', '2026-W50', 20)],
    a: [card('a', '2026-W49', 40)],
    b: [card('b', '2026-W49', 10, { judgeModel: 'claude-haiku-5-5' })],
  };
  for (const [id, h] of Object.entries(histories)) {
    mkdirSync(path.join(dataDir, id), { recursive: true });
    writeFileSync(path.join(dataDir, id, 'scorecard-history.json'), JSON.stringify(h, null, 2));
  }
  const store = new FileResultStore();
  const plain = await store.getCohortScorecards(IND, REG, '2026-W50');
  const carried = await store.getCohortScorecards(IND, REG, '2026-W50', { carry: true });
  ok('저장소: carry 없으면 그 주 카드만(지금과 같음)', plain.map((c) => c.tenantId).join(',') === 'me');
  ok('저장소: carry면 같은 조건 경쟁사(a W49)를 이어 씀 · 판정 모델 다른 b는 뺌', carried.map((c) => `${c.tenantId}@${c.weekOf}`).sort().join(',') === 'a@2026-W49,me@2026-W50', carried.map((c) => `${c.tenantId}@${c.weekOf}`).join(','));
  const aBefore = readFileSync(path.join(dataDir, 'a', 'scorecard-history.json'), 'utf-8');
  const updated = await reconcileCohortRanks(store, IND, REG, '2026-W50');
  const me = (await store.getScorecardHistory('me', 10)).find((c) => c.weekOf === '2026-W50')!;
  ok('다시 세기: 고객 카드 1장만 갱신', updated === 1, String(updated));
  ok('다시 세기: 고객 W50 순위 2/2 · 경쟁사 줄에 W49', me.cohortRank.position === 2 && me.cohortRank.totalTenants === 2 && me.cohortRank.members?.some((m) => m.tenantId === 'a' && m.weekOf === '2026-W49') === true, JSON.stringify(me.cohortRank));
  ok('다시 세기: 이어 쓴 경쟁사 카드 파일은 그대로', readFileSync(path.join(dataDir, 'a', 'scorecard-history.json'), 'utf-8') === aBefore);
  ok('다시 세기: 다시 불러도 바뀌지 않음', (await reconcileCohortRanks(store, IND, REG, '2026-W50')) === 0);
  const index = await store.scorecardIndex();
  ok('색인: cohortBaseline이 저장소 carry와 같은 답', index.cohortBaseline(IND, REG, '2026-W50').map((c) => `${c.tenantId}@${c.weekOf}`).sort().join(',') === 'a@2026-W49,me@2026-W50');
}

// ── 5. 주기 값 ─────────────────────────────────────────────────────────────
{
  const { normalizeRefreshWeeks } = await import('../server/competitorRefreshStore');
  ok('주기: 없음(null) · 4 · 8 · 12만', normalizeRefreshWeeks(null) === null && normalizeRefreshWeeks(4) === 4 && normalizeRefreshWeeks(12) === 12);
  const bad = [3, 0, '4', 52].filter((v) => {
    try {
      normalizeRefreshWeeks(v);
      return true;
    } catch {
      return false;
    }
  });
  ok('주기: 그 밖의 값은 거절', bad.length === 0, JSON.stringify(bad));
}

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
