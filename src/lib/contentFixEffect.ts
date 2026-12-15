/**
 * 「고칠 글」을 고친 뒤 효과 — 고친 날 앞뒤 측정을 그 글이 겨냥한 질문들로만 다시 센다(2026-12-15 결정, 4단계 권장안).
 *
 *   · 기준(고치기 전): 고친 때 직전 4주(28일) 안의 회차를 한데 모은 비율.
 *   · 고친 뒤: 고친 때 다음에 끝난 회차 하나하나.
 *   · 판정은 언급률로 한다 — 고친 뒤 회차가 2회 이상이고 **매 회** 기준보다 높으면 「좋아짐」, 매 회 낮으면 「나빠짐」, 섞이면
 *     「변화 없음」. 같은 설정 측정도 회마다 몇 %p 흔들려(단일 측정 흔들림) 한 번 오른 것으로는 말하지 않는다.
 *   · 질문은 문장(공백 접음)으로 맞춘다. 질문지 판이 바뀌어 문장이 없어진 회차는 그 질문 답이 없다 — 앞이나 뒤에 답이 하나도 없으면
 *     「확인 불가」.
 *   · 이 글 인용은 주소를 읽기 좋은 꼴(readableUrl — scheme · www · utm · 끝 / 뗌)로 맞춘다. 같은 글의 주소 변형이 한 글로 세진다.
 *
 * 순수 모듈이다(DOM · node 모듈 없음). 서버(server/contentFixEffect.ts)와 검증 스크립트가 같은 함수를 쓴다.
 */
import { readableUrl } from './questionOpportunity.js'

/** 기준으로 쓰는 고치기 전 기간. */
export const FIX_BASELINE_DAYS = 28
/** 판정에 필요한 고친 뒤 회차 수. */
export const FIX_MIN_AFTER_RUNS = 2

export interface EffectAnswer {
  questionText: string
  mentioned: boolean
  /** 답에 달린 출처 주소(원문). */
  citations: string[]
}

export interface EffectRun {
  /** 측정을 마친 때(ISO). */
  at: string
  answers: EffectAnswer[]
}

export interface EffectRate {
  /** 그 글이 겨냥한 질문의 답 수. */
  answers: number
  /** 답에 우리 이름이 나온 비율(0~1). */
  mention: number
  /** 이 글이 출처로 쓰인 답 비율(0~1). */
  cited: number
  /** 이 글이 출처로 쓰였는데 이름은 안 나온 답 비율(0~1) — 고치려던 바로 그 문제. */
  citedNoName: number
}

export interface EffectRunRate extends EffectRate {
  at: string
}

export type FixVerdict = 'better' | 'worse' | 'flat' | 'pending' | 'unknown'

export const FIX_VERDICT_LABEL: Record<FixVerdict, string> = {
  better: '좋아짐',
  worse: '나빠짐',
  flat: '변화 없음',
  pending: '판단 전',
  unknown: '확인 불가',
}

export interface FixEffect {
  key: string
  appliedAt: string
  /** 기준 — 고치기 전 4주 회차를 모은 비율. 그 기간에 답이 없으면 null. */
  before: EffectRate | null
  beforeRuns: number
  /** 고친 뒤 회차(오래된 순). 그 질문 답이 없는 회차는 뺀다. */
  after: EffectRunRate[]
  verdict: FixVerdict
  reason: string
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

function rateOf(answers: readonly EffectAnswer[], key: string): EffectRate {
  let mention = 0
  let cited = 0
  let citedNoName = 0
  for (const a of answers) {
    const hit = a.citations.some((c) => readableUrl(c) === key)
    if (a.mentioned) mention += 1
    if (hit) cited += 1
    if (hit && !a.mentioned) citedNoName += 1
  }
  const n = answers.length
  return { answers: n, mention: n ? mention / n : 0, cited: n ? cited / n : 0, citedNoName: n ? citedNoName / n : 0 }
}

export function computeFixEffect(input: { key: string; appliedAt: string; questions: readonly string[]; runs: readonly EffectRun[] }): FixEffect {
  const targets = new Set(input.questions.map(squash))
  const applied = Date.parse(input.appliedAt)
  const from = applied - FIX_BASELINE_DAYS * 86400000
  const pick = (r: EffectRun) => r.answers.filter((a) => targets.has(squash(a.questionText)))

  const beforeAnswers: EffectAnswer[] = []
  let beforeRuns = 0
  const after: EffectRunRate[] = []
  for (const r of [...input.runs].sort((a, b) => a.at.localeCompare(b.at))) {
    const t = Date.parse(r.at)
    if (Number.isNaN(t)) continue
    const answers = pick(r)
    if (answers.length === 0) continue
    if (t < applied && t >= from) {
      beforeAnswers.push(...answers)
      beforeRuns += 1
    } else if (t > applied) {
      after.push({ at: r.at, ...rateOf(answers, input.key) })
    }
  }
  const before = beforeAnswers.length ? rateOf(beforeAnswers, input.key) : null
  const base = { key: input.key, appliedAt: input.appliedAt, before, beforeRuns, after }

  if (!before) return { ...base, verdict: 'unknown', reason: '고치기 전 4주에 이 질문들을 잰 측정이 없어 비교할 기준이 없습니다.' }
  if (after.length < FIX_MIN_AFTER_RUNS) {
    return { ...base, verdict: 'pending', reason: `고친 뒤 측정 ${after.length}/${FIX_MIN_AFTER_RUNS}회 — 두 번 재야 판단합니다.` }
  }
  if (after.every((r) => r.mention > before.mention)) {
    return { ...base, verdict: 'better', reason: `고친 뒤 ${after.length}회 모두 언급률이 고치기 전보다 높습니다.` }
  }
  if (after.every((r) => r.mention < before.mention)) {
    return { ...base, verdict: 'worse', reason: `고친 뒤 ${after.length}회 모두 언급률이 고치기 전보다 낮습니다.` }
  }
  return { ...base, verdict: 'flat', reason: `고친 뒤 ${after.length}회의 언급률이 고치기 전과 같거나 오르내립니다.` }
}
