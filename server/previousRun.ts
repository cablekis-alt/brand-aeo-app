import type { WeeklyScorecard } from '../src/prompts/b8-report.js';
import { weekSamples, type WeekSample } from './runSamples.js';
import type { ResultStore } from './store.js';

/**
 * 정기진단 보고서 「직전 측정」 칸(src/lib/reportCohortPages.ts) — 그 주 카드가 된 회차와 그 바로 앞 회차의 질문별 언급만 돌려준다.
 *
 * 「바로 앞」은 같은 주에서 그 주 카드 회차보다 먼저 끝난 회차, 없으면 앞 주 카드 주의 마지막 회차다. 엔진이 빠지거나 일부만 들어온
 * 회차는 건너뛴다(응답 수가 달라 견줄 수 없다). 회차 표본은 회차 보기 · 올린 글 이력과 같은 규칙(server/runSamples.ts)이다.
 *
 * 응답은 견주기에 필요한 것만 — 측정 조건(카드의 엔진 · 판정 · 모델 · 질문지 · 반복)과 [질문 id, 엔진, 언급 0/1]. 조건 비교와 질문 묶음
 * 맞추기는 화면이 한다(질문지 판이 달라도 묶음 문장이 같으면 견준다 — 2026-12-09 결정). Express 전용 — 웹은 404(칸을 뺀다).
 */

export interface RunConditions {
  enginesUsed: string[];
  judgeEngine: string | null;
  judgeModel: string | null;
  modelsUsed: Record<string, string> | null;
  questionBankVersion: string | null;
  repeatsPerQuestion: number | null;
}

export interface RunAnswers {
  weekOf: string;
  runId: string | null;
  /** 측정을 마친 때(ISO). 모르면 null. */
  at: string | null;
  conditions: RunConditions;
  answers: [questionId: string, engine: string, mentioned: 0 | 1][];
}

export interface PreviousRunResult {
  current: RunAnswers | null;
  previous: RunAnswers | null;
  issues: string[];
}

type Store = Pick<ResultStore, 'getScorecardHistory' | 'getQuestionAnalyses' | 'listRunSnapshots'>;

function conditionsOf(card: WeeklyScorecard): RunConditions {
  return {
    enginesUsed: [...(card.enginesUsed ?? [])],
    judgeEngine: card.judgeEngine ?? null,
    judgeModel: card.judgeModel ?? null,
    modelsUsed: (card.modelsUsed as Record<string, string> | undefined) ?? null,
    questionBankVersion: card.questionBankVersion ?? null,
    repeatsPerQuestion: card.repeatsPerQuestion ?? null,
  };
}

function toAnswers(weekOf: string, s: WeekSample): RunAnswers {
  return {
    weekOf,
    runId: s.runId,
    at: s.at,
    conditions: conditionsOf(s.scorecard),
    answers: s.ownAnalyses.map((a) => [a.questionId, a.engine, a.mentioned ? 1 : 0]),
  };
}

const complete = (s: WeekSample) => s.partialEngines.length === 0 && s.missingEngines.length === 0 && s.ownAnalyses.length > 0;

export async function previousRunAnswers(store: Store, tenantId: string, weekOf: string): Promise<PreviousRunResult> {
  const cards = await store.getScorecardHistory(tenantId, 60);
  const idx = cards.findIndex((c) => c.weekOf === weekOf);
  if (idx < 0) return { current: null, previous: null, issues: [] };
  const issues: string[] = [];
  const card = cards[idx]!;
  const week = await weekSamples(store, tenantId, card, await store.getQuestionAnalyses(tenantId, weekOf));
  issues.push(...week.issues.map((i) => `${i.weekOf} · ${i.runId}: ${i.reason}`));
  const at = week.samples.findIndex((s) => s.isWeekFile);
  if (at < 0) return { current: null, previous: null, issues };
  const current = toAnswers(weekOf, week.samples[at]!);
  let previous = [...week.samples.slice(0, at)].reverse().find(complete) ?? null;
  let previousWeek = weekOf;
  if (!previous && idx > 0) {
    const prevCard = cards[idx - 1]!;
    const prev = await weekSamples(store, tenantId, prevCard, await store.getQuestionAnalyses(tenantId, prevCard.weekOf));
    issues.push(...prev.issues.map((i) => `${i.weekOf} · ${i.runId}: ${i.reason}`));
    previous = [...prev.samples].reverse().find(complete) ?? null;
    previousWeek = prevCard.weekOf;
  }
  return { current, previous: previous ? toAnswers(previousWeek, previous) : null, issues };
}
