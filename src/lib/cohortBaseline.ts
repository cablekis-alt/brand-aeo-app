import type { WeeklyScorecard } from '../prompts/b8-report.js'
import { compareConditions, weeksBetween } from './comparability.js'

/**
 * 코호트 비교 기준 — 그 주에 잰 카드 + 그 주에 재지 않은 구성원의 「이어 쓰는」 카드.
 *
 * 2026-11-30 결정: 경쟁사까지 함께 재는 것은 처음과 조건이 바뀔 때뿐이고, 그 사이에는 고객 브랜드만 잰다(측정 비용). 그래서 고객만 잰
 * 주에도 순위 · 비교가 비지 않게, 그 주에 카드가 없는 구성원은 **그 주 이전의 가장 최근 카드**를 쓴다. 여기서는 기간 제한을 두지
 * 않는다 — 기준 주차를 카드에 그대로 남겨 화면이 「W49 기준(n주 전)」으로 밝힌다. 주기적으로 다시 재는 것(예: 4주마다)은 브랜드
 * 설정(competitorRefreshWeeks)이 측정 화면의 권장 방식만 바꾼다(measureBaselineStatus).
 *
 * 이어 쓰는 조건: 그 주에 잰 카드 **모두**와 측정 조건이 같다(comparability.ts — 수집 엔진 · 수집 모델 · 판정 엔진 · 판정 모델 · 반복).
 * 질문지 판은 브랜드마다 따로 매겨 견주지 않는다(같은 질문인지는 질문지 비교가 문장으로 본다 — questionScope.ts). 조건이 다르거나
 * 확인할 수 없으면(기록 없음) 쓰지 않는다 — 다른 조건의 점수를 한 줄에 세우면 순위가 조건 차이를 잰다. 그 주에 잰 카드가 하나도
 * 없으면 이어 쓸 기준이 없어 아무것도 돌려주지 않는다.
 *
 * 순서: 그 주에 잰 카드(입력 순서) → 이어 쓴 카드(입력 순서). 입력은 브랜드 폴더 순서다(store.getCohortScorecards와 같다).
 */

export interface TenantCards {
  tenantId: string
  /** 그 브랜드의 주간 카드 — 순서는 상관없다. */
  cards: WeeklyScorecard[]
}

export interface CohortBaseline {
  /** 순위에 넣는 카드 전부(그 주 카드 + 이어 쓴 카드). */
  cards: WeeklyScorecard[]
  /** 그 가운데 이어 쓴 카드(weekOf가 기준 주보다 앞). */
  carried: WeeklyScorecard[]
}

/**
 * 측정 조건이 같은가 — 질문지 판을 뺀 모든 조건이 바뀌지도, 확인 불가도 아니고, 시험지 서명(고객 전용 이름 없는 질문 — cohortExam.ts)도
 * 같다. 서명이 없는 카드는 ''로 본다(그런 질문이 없거나 옛 카드).
 */
export function sameMeasureConditions(a: WeeklyScorecard, b: WeeklyScorecard): boolean {
  return compareConditions(a, b).filter((d) => d.dimension !== '질문지').length === 0 && (a.examKey ?? '') === (b.examKey ?? '')
}

export function selectCohortBaseline(
  tenants: readonly TenantCards[],
  industry: string,
  region: string,
  weekOf: string,
  /** 순위에서 뺄 카드(코호트 제외 목록 · 지운 브랜드). 이어 쓸 카드에도 똑같이 쓴다. */
  excluded: (card: WeeklyScorecard) => boolean = () => false,
): CohortBaseline {
  const inCohort = (c: WeeklyScorecard) => c.industry === industry && c.region === region
  const same: WeeklyScorecard[] = []
  const missing: WeeklyScorecard[] = []
  for (const t of tenants) {
    // 같은 주 카드는 폴더마다 첫 장 — getCohortScorecards와 같은 규칙.
    const week = t.cards.find((c) => inCohort(c) && c.weekOf === weekOf)
    if (week) {
      if (!excluded(week)) same.push(week)
      continue
    }
    const earlier = t.cards
      .filter((c) => inCohort(c) && c.weekOf < weekOf && (weeksBetween(c.weekOf, weekOf) ?? 0) > 0 && !excluded(c))
      .sort((a, b) => b.weekOf.localeCompare(a.weekOf))[0]
    if (earlier) missing.push(earlier)
  }
  if (same.length === 0) return { cards: [], carried: [] }
  const carried = missing.filter((c) => same.every((s) => sameMeasureConditions(c, s)))
  return { cards: [...same, ...carried], carried }
}

/** 이어 쓴 카드가 기준 주보다 몇 주 앞인가 — 화면 표시용. 모르면 null. */
export function baselineAgeWeeks(card: Pick<WeeklyScorecard, 'weekOf'>, weekOf: string): number | null {
  return card.weekOf === weekOf ? 0 : weeksBetween(card.weekOf, weekOf)
}

/** 측정 화면에 보일 경쟁사 한 곳의 기준 기록. */
export interface BaselinePeer {
  tenantId: string
  brandName: string
  /** 이어 쓸 수 있는 가장 최근 카드의 주차. 기록이 없으면 null. */
  weekOf: string | null
  /** 이번 주보다 몇 주 앞인가(이번 주면 0). 기록이 없으면 null. */
  ageWeeks: number | null
  /** 이 브랜드만 재도 순위에 쓸 수 있는가. */
  usable: boolean
  /** 쓸 수 없는 까닭(쓸 수 있으면 null). */
  reason: string | null
}

export interface BaselineAdvice {
  /** 경쟁사까지 함께 재기를 권하는가. */
  recommendFull: boolean
  /** 화면에 보일 한 줄 까닭. */
  reason: string
  /** 쓸 수 있는 경쟁사 기록 가운데 가장 오래된 주차(없으면 null). */
  oldestWeekOf: string | null
  peers: BaselinePeer[]
}

/**
 * 「경쟁사도 함께 측정」을 권할지 — 처음(이 브랜드 기록 없음) · 조건이 바뀜(경쟁사 기록이 지금 도구 · 이 브랜드 마지막 측정과 다른
 * 조건) · 주기가 지남(브랜드 설정 competitorRefreshWeeks)일 때 권한다. 그 밖에는 이 브랜드만 재도 순위가 같은 조건의 경쟁사 기록으로
 * 매겨진다(selectCohortBaseline).
 *
 * 조건은 둘로 본다. 지금 쓸 도구(수집 엔진 · 판정 엔진)와 경쟁사 기록이 같은가, 그리고 이 브랜드의 마지막 카드와 경쟁사 기록이 같은
 * 조건인가(수집 · 판정 모델 · 반복까지 — sameMeasureConditions). 모델은 측정해 봐야 기록되므로, 측정 뒤 모델이 바뀐 것으로 드러나면
 * 그 경쟁사 기록은 순위에서 빠진다(selectCohortBaseline) — 화면이 미리 알 수 없는 경우다.
 */
export function adviseBaseline(input: {
  weekOf: string
  /** 이 브랜드의 가장 최근 카드(없으면 처음). */
  anchor: WeeklyScorecard | null
  /** 함께 잴 경쟁사마다 그 코호트의 가장 최근 카드(이번 주 포함, 없으면 null). */
  peers: { tenantId: string; brandName: string; latest: WeeklyScorecard | null }[]
  enginesNow: string[]
  judgeEngineNow: string
  /** 이 브랜드 지금 질문지의 시험지 서명(cohortExam.ts examKeyOf). 질문지가 아직 없으면 null — 그때는 마지막 카드로 본다. */
  examKeyNow?: string | null
  /** 경쟁사 다시 재는 주기(주). null이면 조건이 바뀔 때만. */
  refreshWeeks: number | null
}): BaselineAdvice {
  const examNow = input.examKeyNow ?? input.anchor?.examKey ?? ''
  const now = [...input.enginesNow].sort().join(',')
  const peers: BaselinePeer[] = input.peers.map((p) => {
    const card = p.latest
    const base = { tenantId: p.tenantId, brandName: p.brandName, weekOf: card?.weekOf ?? null, ageWeeks: card ? baselineAgeWeeks(card, input.weekOf) : null }
    const engines = [...(card?.enginesUsed ?? [])].sort().join(',')
    const reason = !card
      ? '측정 기록 없음'
      : now && engines !== now
        ? '수집 엔진이 지금과 다름'
        : card.judgeEngine && card.judgeEngine !== input.judgeEngineNow
          ? '판정 엔진이 지금과 다름'
          : (card.examKey ?? '') !== examNow
            ? examNow
              ? '이 브랜드 전용 질문을 받지 않은 기록(시험지 다름)'
              : '전용 질문까지 받은 기록 — 이번에는 전용 질문을 뺌(시험지 다름)'
            : input.anchor && !sameMeasureConditions(card, input.anchor)
            ? `이 브랜드 마지막 측정과 조건 다름(${compareConditions(card, input.anchor)
                .filter((d) => d.dimension !== '질문지')
                .map((d) => d.dimension)
                .join(' · ')})`
            : null
    return { ...base, usable: reason === null, reason }
  })
  const usable = peers.filter((p) => p.usable)
  const oldest = usable.map((p) => p.weekOf!).sort()[0] ?? null
  const oldestAge = oldest ? baselineAgeWeeks({ weekOf: oldest }, input.weekOf) : null
  const unusable = peers.filter((p) => !p.usable)
  const advice = (recommendFull: boolean, reason: string): BaselineAdvice => ({ recommendFull, reason, oldestWeekOf: oldest, peers })
  if (peers.length === 0) return advice(false, '함께 잴 경쟁사가 없습니다.')
  if (!input.anchor) return advice(true, '이 브랜드의 첫 측정입니다 — 경쟁사도 함께 재서 비교 기준을 만드세요.')
  if (unusable.length > 0) {
    return advice(true, `경쟁사 ${unusable.length}곳은 지금 조건으로 잰 기록이 없습니다 — 함께 측정하세요.`)
  }
  if (input.refreshWeeks !== null && oldestAge !== null && oldestAge >= input.refreshWeeks) {
    return advice(true, `경쟁사 기록이 ${oldest!.replace(/^\d{4}-/, '')} 기준으로 ${oldestAge}주 지났습니다(다시 재는 주기 ${input.refreshWeeks}주) — 함께 측정하세요.`)
  }
  return advice(
    false,
    `경쟁사 ${usable.length}곳 모두 같은 조건 기록이 있습니다(${oldest!.replace(/^\d{4}-/, '')} 기준${oldestAge ? ` · ${oldestAge}주 전` : ' · 이번 주'}) — 이 브랜드만 재도 됩니다.`,
  )
}
