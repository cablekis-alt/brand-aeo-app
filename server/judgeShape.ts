import type { BrandMentionResult, CitationResult, FactCheckResult, RecommendationOrderResult } from './analysisTypes.js';

/*
 * 판정 응답 모양 검사 — 판정 모델이 형식을 어긴 답(칸이 빠짐 · 끊김)을 그대로 쓰면 측정 전체가 낯선 오류로 멈췄다
 * (2026-11-29 에이아이오투오: 브랜드 언급 판정에 targetBrand가 없어 「Cannot read properties of undefined (reading 'mentioned')」).
 * parseJsonLoose는 답 속 JSON 조각을 찾아 쓰므로 바깥 객체 대신 안쪽 조각을 집을 수 있다 — 쓰기 전에 필요한 칸이 있는지 본다.
 * 모양이 틀리면 그 판정만 한 번 다시 묻고(pipeline.ts analyzeRawCall), 그래도 틀리면 알아볼 수 있는 문구로 멈춘다 — 「안 불림」 ·
 * 「인용 없음」으로 채우지 않는다(확인되지 않은 값은 0으로 메우지 않는다).
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isBrandMentionResult(v: unknown): v is BrandMentionResult {
  if (!isObj(v) || !isObj(v.targetBrand)) return false;
  const t = v.targetBrand;
  if (typeof t.mentioned !== 'boolean') return false;
  if (t.mentions !== undefined && !Array.isArray(t.mentions)) return false;
  if (v.competitorMentions !== undefined && !Array.isArray(v.competitorMentions)) return false;
  return (Array.isArray(v.competitorMentions) ? v.competitorMentions : []).every((c) => isObj(c) && typeof c.name === 'string');
}

export function isCitationResult(v: unknown): v is CitationResult {
  return isObj(v) && Array.isArray(v.citations) && v.citations.every((c) => isObj(c) && typeof c.raw === 'string');
}

export function isRecommendationOrderResult(v: unknown): v is RecommendationOrderResult {
  return isObj(v) && Array.isArray(v.ranking) && v.ranking.every((r) => isObj(r) && typeof r.entity === 'string');
}

export function isFactCheckResult(v: unknown): v is FactCheckResult {
  return isObj(v) && Array.isArray(v.claims) && v.claims.every((c) => isObj(c));
}

/** 판정 종류별 이름 — 멈출 때 문구에 쓴다. */
export const JUDGE_KIND_LABEL = {
  mention: '브랜드 언급',
  citation: '출처',
  rank: '추천 순위',
  fact: '사실성',
} as const;

export type JudgeKind = keyof typeof JUDGE_KIND_LABEL;

/** 다시 물어도 모양이 틀렸을 때의 오류 — 측정 실패 줄에 이 문구가 남는다. */
export function judgeShapeError(kind: JudgeKind, questionId: string, engine: string): Error {
  return new Error(
    `판정 응답 형식 오류(${JUDGE_KIND_LABEL[kind]}) — 판정 엔진이 두 번 모두 형식에 맞지 않는 답을 돌려줬습니다(${engine} · ${questionId}). ` +
      '이 주 데이터는 건드리지 않았습니다. 잠시 뒤 다시 측정하세요.',
  );
}
