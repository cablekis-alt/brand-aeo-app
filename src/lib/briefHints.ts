/**
 * 브리프 힌트 — 질문별 기회(src/lib/questionOpportunity.ts)의 계산을 글 브리프에 넘기는 모양.
 *
 * 브리프는 질문 문장만 받으면 「답 형식」 · 「지금 출처」 · 「함께 나온 경쟁사」를 모른다. 질문별 기회가 이미 센 그 값을 질문마다
 * 한 줄로 붙여, 표로 답하는 질문엔 표 절을, 경쟁사 자리엔 비교 기준표를 두게 한다.
 *
 * 매칭은 질문 문장 그대로(앞뒤 공백 · 연속 공백만 정리). 판이 바뀌어 문장이 다르면 그 질문엔 힌트가 없다 — 비슷한 문장을 짐작해
 * 붙이면 다른 질문의 측정을 이 글에 씌우게 된다.
 */
import {
  OPPORTUNITY_TYPE_LABEL,
  type AnswerFormat,
  type OpportunityRow,
  type OpportunityType,
} from './questionOpportunity.js'

export interface BriefHint {
  text: string
  type: OpportunityType
  /** 기회 점수 0~100(소수 한 자리). */
  score: number
  formats: AnswerFormat[]
  /** 우리 것이 아닌 출처 도메인(많이 쓰인 순, 최대 3). */
  sources: string[]
  /** 출처 가운데 블로그 · 커뮤니티 · 알 수 없음의 비중(0~1). */
  replaceableShare: number
  /** 함께 나온 경쟁사(많이 나온 순, 최대 3). */
  competitors: string[]
  /** 힌트를 센 답 수(되물음 뺌). */
  answers: number
}

/** 프롬프트 · 저장에 싣는 힌트 수 상한 — 브리프 질문이 아주 많아도 프롬프트가 불지 않게. */
export const BRIEF_HINT_LIMIT = 20

const squash = (s: string): string => s.trim().replace(/\s+/g, ' ')

/**
 * 브리프 질문 가운데 기회 행이 있는 것만 힌트로. 점수 높은 순, 같으면 브리프에 놓인 순서. 같은 문장이 두 번 오면 한 번만.
 */
export function briefHintsFor(questionTexts: readonly string[], rows: readonly OpportunityRow[]): BriefHint[] {
  const byText = new Map<string, OpportunityRow>()
  for (const r of rows) {
    const k = squash(r.text)
    if (k && !byText.has(k)) byText.set(k, r)
  }
  const seen = new Set<string>()
  const hits: { hint: BriefHint; at: number }[] = []
  questionTexts.forEach((q, at) => {
    const k = squash(q)
    const r = byText.get(k)
    if (!r || seen.has(k)) return
    seen.add(k)
    hits.push({
      at,
      hint: {
        text: q.trim(),
        type: r.type,
        score: r.score,
        formats: [...r.formats],
        sources: r.topSources.map((s) => s.name),
        replaceableShare: r.replaceableShare,
        competitors: r.competitors.map((c) => c.name),
        answers: r.answers,
      },
    })
  })
  return hits
    .sort((a, b) => b.hint.score - a.hint.score || a.at - b.at)
    .slice(0, BRIEF_HINT_LIMIT)
    .map((h) => h.hint)
}

/** 질문 순서 — 힌트가 있는 질문을 점수 순으로 앞에, 나머지는 원래 순서대로 뒤에. 질문은 하나도 빼지 않는다. */
export function orderByHints(questionTexts: readonly string[], hints: readonly BriefHint[]): string[] {
  const rank = new Map(hints.map((h, i) => [squash(h.text), i]))
  const hinted: { q: string; i: number }[] = []
  const rest: string[] = []
  for (const q of questionTexts) {
    const i = rank.get(squash(q))
    if (i === undefined) rest.push(q)
    else hinted.push({ q, i })
  }
  return [...hinted.sort((a, b) => a.i - b.i).map((h) => h.q), ...rest]
}

/** 힌트 한 줄의 꼬리 — 프롬프트와 화면이 같은 말을 쓴다. 질문 문장은 앞에 붙이지 않는다. */
export function briefHintLabel(h: BriefHint): string {
  const parts = [`${OPPORTUNITY_TYPE_LABEL[h.type]} · 기회 ${h.score.toFixed(1)}`]
  if (h.type === 'named') parts.push('유지 · 갱신')
  parts.push(`답 형식 ${h.formats.length ? h.formats.join('·') : '특별한 형식 없음'}`)
  parts.push(
    h.sources.length
      ? `지금 출처 ${h.sources.join(', ')} (블로그 · 커뮤니티 ${Math.round(h.replaceableShare * 100)}%)`
      : '지금 출처 없음',
  )
  parts.push(h.competitors.length ? `함께 나온 경쟁사 ${h.competitors.join(', ')}` : '함께 나온 경쟁사 없음')
  return parts.join(' · ')
}
