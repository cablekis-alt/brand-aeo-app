/**
 * 「글 더 만들기」의 질문별 기회 꼬리표 · 기회 순 정렬 · 추천 묶음(src/components/ExtraArticleForm.tsx).
 *
 * 질문별 기회(src/lib/questionOpportunity.ts)는 이름 없는 질문마다 유형 · 점수 · 답 형식을 센다. 「글 더 만들기」는 본 글의 질문을 언급률
 * 낮은 순으로만 보여 줘, 어느 질문을 떼어 따로 쓸지 고를 근거가 없었다. 여기서 그 값을 질문 문장으로 맞춰 붙인다.
 *
 * 매칭은 문장 그대로(공백만 정리 — questionTextKey). 판이 바뀌어 문장이 다르면 꼬리표가 없다. 추천 묶음은 체크만 해 둔다 — 이름 · 각도를
 * 적고 만드는 것은 사람이다.
 */
import { questionTextKey } from './extraArticles.js'
import {
  OPPORTUNITY_TYPE_LABEL,
  type AnswerFormat,
  type OpportunityRow,
  type OpportunityType,
} from './questionOpportunity.js'

export interface QuestionTag {
  type: OpportunityType
  score: number
  formats: AnswerFormat[]
}

/** 추천 묶음 한 번에 고르는 질문 수 — 한 글이 깊게 답할 만큼. */
export const SUGGEST_SIZE = 5

/** 추천 단추를 두는 유형 — 새 글로 들어갈 자리. 「이름 붙이기」는 고칠 글 카드가, 「이미 불림」은 유지 · 갱신이 맡는다. */
export const SUGGEST_TYPES: OpportunityType[] = ['open', 'competitor']

/** 질문 문장(questionTextKey) → 꼬리표. 같은 문장이 두 번이면 앞 행(점수 높은 쪽 — 행은 점수 순으로 온다). */
export function opportunityTags(rows: readonly OpportunityRow[]): Map<string, QuestionTag> {
  const out = new Map<string, QuestionTag>()
  for (const r of rows) {
    const k = questionTextKey(r.text)
    if (k && !out.has(k)) out.set(k, { type: r.type, score: r.score, formats: [...r.formats] })
  }
  return out
}

/** 꼬리표 한 줄. 「이름 붙이기」는 새 글보다 기존 글 고치기가 맞다고 알린다(고르는 것은 막지 않는다). */
export function questionTagLabel(t: QuestionTag): string {
  const parts = [`${OPPORTUNITY_TYPE_LABEL[t.type]} · 기회 ${t.score.toFixed(1)}`]
  if (t.formats.length) parts.push(`답 형식 ${t.formats.join('·')}`)
  if (t.type === 'add-name') parts.push('고칠 글 카드에서 다루는 질문')
  return parts.join(' · ')
}

/** 기회 높은 순 — 꼬리표 있는 질문이 점수 순으로 앞, 같은 점수와 꼬리표 없는 질문은 원래 순서. 하나도 빼지 않는다. */
export function sortByOpportunity<T extends { text: string }>(items: readonly T[], tags: ReadonlyMap<string, QuestionTag>): T[] {
  return items
    .map((item, at) => ({ item, at, score: tags.get(questionTextKey(item.text))?.score }))
    .sort((a, b) => {
      if (a.score !== undefined && b.score !== undefined) return b.score - a.score || a.at - b.at
      if (a.score !== undefined) return -1
      if (b.score !== undefined) return 1
      return a.at - b.at
    })
    .map((x) => x.item)
}

/**
 * 추천 묶음 — 고를 수 있는 질문(id 있음 · 다른 글이 안 맡음) 가운데 그 유형을 점수 순으로 n개. 본 글에 질문이 하나는 남아야 하므로
 * 고를 수 있는 질문 수 − 1을 넘지 않는다.
 */
export function suggestPick(
  items: readonly { id: string | null; text: string; takenBy: readonly string[] }[],
  tags: ReadonlyMap<string, QuestionTag>,
  type: OpportunityType,
  n: number = SUGGEST_SIZE,
): string[] {
  const selectable = items.filter((q) => q.id !== null && q.takenBy.length === 0)
  const room = Math.max(0, Math.min(n, selectable.length - 1))
  return sortByOpportunity(
    selectable.filter((q) => tags.get(questionTextKey(q.text))?.type === type),
    tags,
  )
    .slice(0, room)
    .map((q) => q.id!)
}

/** 유형별로 추천할 수 있는 질문 수(단추 글자 · 비활성 판단). */
export function suggestCount(
  items: readonly { id: string | null; text: string; takenBy: readonly string[] }[],
  tags: ReadonlyMap<string, QuestionTag>,
  type: OpportunityType,
): number {
  return suggestPick(items, tags, type, Number.MAX_SAFE_INTEGER).length
}
