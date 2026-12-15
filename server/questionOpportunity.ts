import { computeQuestionOpportunity, type OpportunityRow } from '../src/lib/questionOpportunity.js';
import { previousIsoWeek } from './dateUtil.js';
import { getRawCallsForQuestions } from './rawCallStore.js';
import { weekSamples } from './runSamples.js';
import type { ResultStore } from './store.js';
import type { QuestionRepeatAnalysis } from './types.js';

/**
 * 질문별 기회 점수(src/lib/questionOpportunity.ts)의 표본 모으기 — 2026-12-15 결정(권장안):
 *   · 마지막 카드의 질문지 판으로 잰 회차만, 마지막 카드 주와 그 앞 3주(최근 4주) 안에서.
 *   · 회차는 회차 보기 · 올린 글 이력과 같은 규칙(server/runSamples.ts)으로 세고, 판정은 그 주 파일과 짝지은 회차면 그 주 파일 것을 쓴다.
 *   · 엔진이 빠지거나 일부만 들어온 회차도 넣는다 — 들어온 답만큼 센다(비율이라 답 수가 달라도 섞인다).
 *   · 답 형식은 마지막 카드 주의 원문(raw-calls.json — 그 주 카드가 된 측정 하나)에서만 찾는다. 회차마다 원문을 남기지 않는다.
 * 새 판정 호출 · 쓰기 없음. Express 전용 — 웹은 404(화면이 숨긴다).
 */

export const OPPORTUNITY_WEEKS = 4;

export interface OpportunityRunRef {
  weekOf: string;
  runId: string | null;
  at: string | null;
  answers: number;
}

export interface QuestionOpportunityResult {
  tenantId: string;
  bankVersion: string | null;
  /** 표본에 든 주(오래된 순). */
  weeks: string[];
  runs: OpportunityRunRef[];
  /** 답 형식을 찾은 원문 주. 원문이 없으면 null. */
  formatWeek: string | null;
  rows: OpportunityRow[];
  issues: string[];
}

type Store = Pick<ResultStore, 'getScorecardHistory' | 'getQuestionAnalyses' | 'listRunSnapshots' | 'getQuestionBank'>;

export async function questionOpportunity(store: Store, tenantId: string): Promise<QuestionOpportunityResult> {
  const empty = (issues: string[] = []): QuestionOpportunityResult => ({
    tenantId,
    bankVersion: null,
    weeks: [],
    runs: [],
    formatWeek: null,
    rows: [],
    issues,
  });
  const cards = await store.getScorecardHistory(tenantId, 60);
  const latest = cards.at(-1);
  if (!latest) return empty();
  const bankVersion = latest.questionBankVersion ?? null;
  if (!bankVersion) return empty(['마지막 측정에 질문지 판이 적혀 있지 않습니다']);

  const window = new Set<string>([latest.weekOf]);
  let w: string | null = latest.weekOf;
  for (let i = 1; i < OPPORTUNITY_WEEKS && w; i++) {
    w = previousIsoWeek(w);
    if (w) window.add(w);
  }

  const issues: string[] = [];
  const runs: OpportunityRunRef[] = [];
  const answers: QuestionRepeatAnalysis[] = [];
  const weeks: string[] = [];
  for (const card of cards.filter((c) => window.has(c.weekOf))) {
    const week = await weekSamples(store, tenantId, card, await store.getQuestionAnalyses(tenantId, card.weekOf));
    issues.push(...week.issues.map((i) => `${i.weekOf} · ${i.runId}: ${i.reason}`));
    let used = false;
    for (const s of week.samples) {
      if (s.scorecard.questionBankVersion !== bankVersion || s.analyses.length === 0) continue;
      answers.push(...s.analyses);
      runs.push({ weekOf: card.weekOf, runId: s.runId, at: s.at, answers: s.analyses.length });
      used = true;
    }
    if (used) weeks.push(card.weekOf);
  }

  const bank = await store.getQuestionBank(tenantId, bankVersion);
  if (!bank) return { ...empty([...issues, `질문지 ${bankVersion}을 찾지 못했습니다`]), bankVersion, weeks, runs };
  const unnamed = bank.questions.filter((q) => !q.containsBrandName);
  const raw = await getRawCallsForQuestions(
    tenantId,
    latest.weekOf,
    unnamed.map((q) => q.questionId),
  );
  const rawTexts = new Map<string, string>();
  for (const r of raw) rawTexts.set(r.questionId, `${rawTexts.get(r.questionId) ?? ''}\n${r.rawText}`);

  return {
    tenantId,
    bankVersion,
    weeks,
    runs,
    formatWeek: raw.length > 0 ? latest.weekOf : null,
    rows: computeQuestionOpportunity(unnamed, answers, rawTexts),
    issues,
  };
}
