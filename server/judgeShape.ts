import type { BrandMentionResult, CitationResult, FactCheckResult, RecommendationOrderResult } from './analysisTypes.js';
import { parseJsonLoose } from './jsonParse.js';

/*
 * 판정 응답 모양 검사 — 판정 모델이 형식을 어긴 답(칸이 빠짐 · 끊김)을 그대로 쓰면 측정 전체가 낯선 오류로 멈췄다
 * (2026-11-29 에이아이오투오: 브랜드 언급 판정에 targetBrand가 없어 「Cannot read properties of undefined (reading 'mentioned')」).
 * parseJsonLoose는 답 속 JSON 조각을 찾아 쓰므로 바깥 객체 대신 안쪽 조각을 집을 수 있다 — 쓰기 전에 필요한 칸이 있는지 본다.
 * 답이 비었거나 모양이 틀리면 잠깐 쉬고 그 판정만 다시 묻는다(최대 JUDGE_ATTEMPTS번, pipeline.ts analyzeRawCall). 끝내 안 되면 점수에 드는
 * 판정(언급 · 출처 · 순위)은 알아볼 수 있는 문구로 멈추고 — 「안 불림」 · 「인용 없음」으로 채우지 않는다 — 사실성은 그 응답만 판정 없음으로 둔다.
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

/** 판정을 묻는 최대 횟수 · 다시 묻기 전 쉬는 시간 — 판정 엔진의 일시 오류(과부하 · 속도 제한)를 넘기려고 쉰다(2026-11-29 v0.4.94는 바로 한 번만 다시 물어
 * 사실성 판정 하나가 연달아 빈 답이라 측정이 멈췄다). */
export const JUDGE_ATTEMPTS = 3;
export const JUDGE_RETRY_DELAY_MS = [2000, 5000];

/** empty: 빈 답(판정 클라이언트가 호출 실패 · 거절 · 출력 잘림을 빈 답으로 돌려준다), malformed: 답은 왔는데 필요한 칸이 없다. */
export type JudgeProblem = 'empty' | 'malformed';

/** 끝내 판정을 받지 못했을 때의 오류 — 측정 실패 줄에 이 문구가 남는다. */
export function judgeShapeError(kind: JudgeKind, questionId: string, engine: string, problem: JudgeProblem = 'malformed', attempts = JUDGE_ATTEMPTS): Error {
  const why =
    problem === 'empty'
      ? `판정 엔진이 ${attempts}번 모두 답을 주지 않았습니다(호출 실패 · 거절 · 출력 잘림)`
      : `판정 엔진이 ${attempts}번 모두 형식에 맞지 않는 답을 돌려줬습니다`;
  return new Error(
    `판정 응답 ${problem === 'empty' ? '없음' : '형식 오류'}(${JUDGE_KIND_LABEL[kind]}) — ${why}(${engine} · ${questionId}). ` +
      '이 주 데이터는 건드리지 않았습니다. 잠시 뒤 다시 측정하세요.',
  );
}

/**
 * 판정 하나를 받는다 — 빈 답 · 형식 불일치면 쉬고 다시 묻는다(최대 attempts번). 끝내 안 되면 fallback이 있으면 그 값(사실성 「판정 없음」),
 * 없으면 judgeShapeError를 던진다. 부른 호출은 모두 calls에 담는다(사용량 · 시간). sleep · warn은 시험에서 바꿔 끼운다.
 */
export async function judgeWithRetry<C extends { text: string }, T>(opts: {
  kind: JudgeKind;
  questionId: string;
  engine: string;
  ask: () => Promise<C>;
  valid: (v: unknown) => v is T;
  fallback?: T;
  attempts?: number;
  delaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  warn?: (msg: string) => void;
}): Promise<{ value: T; calls: C[]; fellBack: boolean }> {
  const attempts = opts.attempts ?? JUDGE_ATTEMPTS;
  const delays = opts.delaysMs ?? JUDGE_RETRY_DELAY_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const warn = opts.warn ?? ((m: string) => console.warn(m));
  const where = `${JUDGE_KIND_LABEL[opts.kind]} · ${opts.engine} · ${opts.questionId}`;
  const calls: C[] = [];
  let problem: JudgeProblem = 'empty';
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(delays[attempt - 1] ?? delays.at(-1) ?? 5000);
    const out = await opts.ask();
    calls.push(out);
    if (!out.text.trim()) {
      problem = 'empty';
    } else {
      const parsed = parseJsonLoose<unknown>(out.text);
      if (opts.valid(parsed)) return { value: parsed, calls, fellBack: false };
      problem = 'malformed';
    }
    warn(`[pipeline] 판정 응답 ${problem === 'empty' ? '없음(호출 실패 · 거절 · 잘림)' : '형식 불일치'} — ${attempt + 1}/${attempts}회 (${where})`);
  }
  if (opts.fallback !== undefined) {
    warn(`[pipeline] ${JUDGE_KIND_LABEL[opts.kind]} 판정을 받지 못해 이 응답은 「판정 없음」으로 둡니다 (${opts.engine} · ${opts.questionId})`);
    return { value: opts.fallback, calls, fellBack: true };
  }
  throw judgeShapeError(opts.kind, opts.questionId, opts.engine, problem, attempts);
}
