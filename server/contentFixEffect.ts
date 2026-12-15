import { computeFixEffect, FIX_BASELINE_DAYS, type EffectRun, type FixEffect } from '../src/lib/contentFixEffect.js';
import { readContentFixes } from './contentFix.js';
import { getIsoWeekString } from './dateUtil.js';
import { weekSamples } from './runSamples.js';
import type { ResultStore } from './store.js';

/**
 * 「고쳤어요」를 누른 글마다 효과(src/lib/contentFixEffect.ts)를 센다 — 가장 이른 「고쳤어요」 4주 전부터 마지막 측정까지의 회차를,
 * 회차 보기 · 질문별 기회와 같은 표본 규칙(server/runSamples.ts)으로 읽는다. 질문 문장은 회차마다 그 회차 질문지 판에서 찾는다.
 * 새 판정 호출 · 쓰기 없음. Express 전용 — 웹은 404(화면이 숨긴다).
 */

export interface ContentFixEffectResult {
  tenantId: string;
  /** 글 키별 효과 — 「고쳤어요」를 누른 글만. */
  effects: Record<string, FixEffect>;
  issues: string[];
}

type Store = Pick<ResultStore, 'getScorecardHistory' | 'getQuestionAnalyses' | 'listRunSnapshots' | 'getQuestionBank'>;

export async function contentFixEffects(store: Store, tenantId: string): Promise<ContentFixEffectResult> {
  const applied = Object.values(await readContentFixes(tenantId)).flatMap((e) => (e.applied ? [{ key: e.key, ...e.applied }] : []));
  if (applied.length === 0) return { tenantId, effects: {}, issues: [] };

  const earliest = Math.min(...applied.map((a) => Date.parse(a.at)).filter((t) => !Number.isNaN(t)));
  const fromWeek = getIsoWeekString(new Date(earliest - FIX_BASELINE_DAYS * 86400000));
  const cards = (await store.getScorecardHistory(tenantId, 60)).filter((c) => c.weekOf >= fromWeek);

  const issues: string[] = [];
  const banks = new Map<string, Map<string, string> | null>();
  const textsOf = async (version: string | undefined) => {
    if (!version) return null;
    if (!banks.has(version)) {
      const bank = await store.getQuestionBank(tenantId, version);
      if (!bank) issues.push(`질문지 ${version}을 찾지 못했습니다`);
      banks.set(version, bank ? new Map(bank.questions.map((q) => [q.questionId, q.text])) : null);
    }
    return banks.get(version) ?? null;
  };

  const runs: EffectRun[] = [];
  for (const card of cards) {
    const week = await weekSamples(store, tenantId, card, await store.getQuestionAnalyses(tenantId, card.weekOf));
    issues.push(...week.issues.map((i) => `${i.weekOf} · ${i.runId}: ${i.reason}`));
    for (const s of week.samples) {
      if (!s.at) {
        issues.push(`${card.weekOf}: 측정 시각이 없는 기록은 고친 날 앞뒤를 가릴 수 없어 뺐습니다`);
        continue;
      }
      const texts = await textsOf(s.scorecard.questionBankVersion);
      if (!texts) continue;
      runs.push({
        at: s.at,
        answers: s.analyses.flatMap((a) => {
          const questionText = texts.get(a.questionId);
          return questionText ? [{ questionText, mentioned: a.mentioned, citations: a.citations.map((c) => c.raw) }] : [];
        }),
      });
    }
  }

  const effects: Record<string, FixEffect> = {};
  for (const a of applied) effects[a.key] = computeFixEffect({ key: a.key, appliedAt: a.at, questions: a.questions, runs });
  return { tenantId, effects, issues: [...new Set(issues)] };
}
