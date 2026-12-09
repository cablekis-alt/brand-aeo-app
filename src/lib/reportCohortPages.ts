import type { WeeklyScorecard } from '../prompts/b8-report'
import type { RunAnswers } from './api'
import { compareConditions } from './comparability'
import { textKey } from './cohortExam'
import { ENGINE_LABEL } from './format'
import { isScoredAgnostic } from './questionScope'
import type { CohortRow } from './reviewReport'
import type { QuestionBank, QuestionRepeatAnalysis, QuestionSpec as BankQuestion } from './types'

/** 질문지의 공통 표시 · 넘겨받은 표시(src/prompts/types.ts QuestionSpec) — 화면 타입에는 없어 덧붙인다. */
type QuestionSpec = BankQuestion & { cohortShared?: boolean; examFrom?: string }

/**
 * 정기진단 보고서 앞 다섯 쪽(표지 · 한눈에 · 읽는 법 · 공통 질문 · 전용 질문) — 비교 그룹 측정 보고(2026-12-09 사용자 승인 설계안,
 * 「VisitTallinn-코호트측정」 손 보고서 1~5쪽을 앱으로 옮긴 것).
 *
 * 숫자는 모두 그 주 질문별 판정 기록에서 센다 — 카드(server/aggregate.ts)와 같은 모집단(점수에 세는 이름 없는 질문 · 실증 제외)이다.
 * 문장은 규칙 템플릿이다(판정 엔진을 쓰지 않는다). 브랜드 이름 뒤에는 조사를 붙이지 않는다 — 영어 · 한글 이름 모두에서 틀리지 않게
 * 「이름: 값」 · 「이름 값」 꼴로만 쓴다.
 *
 * 묶음은 이 브랜드 질문지에서 정한다 — 공통 = 비교 그룹 공통 질문(cohortShared), 전용 = 이 브랜드 자신의 이름 없는 질문(경쟁사는 같은
 * 문장을 넘겨받아 잰다 — src/lib/cohortExam.ts). 경쟁사 쪽은 문장으로 맞춘다(질문 id는 브랜드마다 다르다). 경쟁사 자신의 전용 질문은
 * 어느 묶음에도 넣지 않는다 — 넣으면 분모가 브랜드마다 달라진다.
 */

export type GroupKey = 'common' | 'dedicated'

export interface GroupStat {
  /** 이 브랜드 기록에서 찾은 묶음 질문 수 · 응답 수 · 불린 응답 수. */
  questions: number
  responses: number
  mentioned: number
  /** 엔진별 불린 응답 수(엔진 순서는 pages.engines). */
  byEngine: Record<string, number>
  /** 불린 응답의 평균 추천 순위(순위가 매겨진 답만). 없으면 null. */
  avgRank: number | null
  /** 첫 추천(1위)으로 나온 응답 수. */
  firstRank: number
  /** 자기 공식 사이트를 출처로 단 응답 수. */
  owned: number
}

export interface PageBrand {
  tenantId: string
  brandName: string
  isSelf: boolean
  score: number
  position: number
  tied: boolean
  /** 그 주 판정 기록을 읽었는지 — 못 읽으면 묶음 값이 모두 null(「확인 불가」). */
  loaded: boolean
  groups: Record<GroupKey, GroupStat | null>
  /** 공통 + 전용(이름 없는 질문 전체). */
  unnamed: GroupStat | null
  ownedDomains: string[]
  aliases: string[]
  /** 직전 측정에서 같은 묶음 문장의 불린 응답 수 — 견줄 수 없으면(회차 없음 · 조건 다름 · 문장이 빠짐) null. */
  prev: Record<GroupKey, { mentioned: number; responses: number } | null>
}

export interface TopicPill {
  topic: string
  /** 이 브랜드가 한 번이라도 불렸나. */
  hit: boolean
  /** 안 불린 주제에서 가장 많이 불린 다른 브랜드 — 아무도 안 불렸으면 null. */
  instead: string | null
}

export interface GroupInfo {
  key: GroupKey
  label: string
  questions: number
  topics: string[]
}

export interface RankInGroup {
  rank: number
  tied: boolean
  /** 이 브랜드를 뺀 가장 많이 불린 곳. */
  bestOther: PageBrand | null
}

export interface CohortPages {
  engines: string[]
  brands: PageBrand[]
  self: PageBrand
  /** 전용 질문이 없으면 dedicated가 null이고, common이 이름 없는 질문 전체다(label도 「이름 없는 질문」). */
  groups: Record<GroupKey, GroupInfo | null>
  /** 이 브랜드의 이름 넣은 질문 — 응답 수 · 자사 사이트를 단 응답 수. 없으면 null. */
  named: { questions: number; responses: number; owned: number } | null
  /** 이름 없는 질문에서 불린 응답 중 자사 사이트를 단 응답 — 엔진별까지. */
  ownedInMentioned: { mentioned: number; owned: number; byEngine: Record<string, { mentioned: number; owned: number }> }
  topics: Record<GroupKey, TopicPill[]>
  /** 이 브랜드 직전 측정 — 「직전 측정」 칸 머리. 견줄 수 없으면 null. */
  prevRun: { at: string | null; weekOf: string; bankVersion: string | null } | null
}

/** 한 브랜드의 직전 측정 — 그 회차 질문지(판이 다르면 그 판)와 함께. 없거나 못 읽었으면 null. */
export interface PrevInput {
  current: RunAnswers
  previous: RunAnswers
  bank: QuestionBank | null
}

export interface PageInput {
  card: WeeklyScorecard
  cohort: CohortRow[]
  banks: Record<string, QuestionBank | null>
  analyses: Record<string, QuestionRepeatAnalysis[] | null>
  tenants: { tenantId: string; aliases: string[]; ownedDomains: string[] }[]
  /** 브랜드별 직전 측정(설치본만 — 웹은 비어 있다). */
  previous?: Record<string, PrevInput | null>
}

type Conditions = RunAnswers['conditions']
const asCard = (c: Conditions, weekOf: string) => ({ ...c, weekOf, modelsUsed: c.modelsUsed ?? undefined }) as unknown as Parameters<typeof compareConditions>[0]

/**
 * 직전 측정의 묶음별 불린 응답 수. 엔진 · 판정 · 모델 · 반복이 하나라도 다르면 견주지 않는다(같은 조건 규칙 — comparability.ts). 질문지
 * 판은 달라도 된다 — 대신 그 묶음 문장이 직전 회차 질문지에 모두 있어야 한다(2026-12-09 결정: 손 보고서가 v3 · v4의 같은 공통 22문항을 견줬다).
 */
function prevCounts(p: PrevInput | null | undefined, keys: Record<GroupKey, Set<string>>): Record<GroupKey, { mentioned: number; responses: number } | null> {
  const none = { common: null, dedicated: null }
  if (!p || !p.bank) return none
  const diffs = compareConditions(asCard(p.previous.conditions, p.previous.weekOf), asCard(p.current.conditions, p.current.weekOf)).filter(
    (d) => d.dimension !== '질문지',
  )
  if (diffs.length > 0) return none
  const textOf = new Map((p.bank.questions as QuestionSpec[]).filter(isScoredAgnostic).map((q) => [q.questionId, textKey(q.text)]))
  const out: Record<GroupKey, { mentioned: number; responses: number } | null> = { common: null, dedicated: null }
  for (const g of ['common', 'dedicated'] as const) {
    if (keys[g].size === 0) continue
    const rows = p.previous.answers.filter(([id]) => keys[g].has(textOf.get(id) ?? ''))
    const covered = new Set(rows.map(([id]) => textOf.get(id)))
    if (covered.size !== keys[g].size) continue
    out[g] = { mentioned: rows.filter((r) => r[2] === 1).length, responses: rows.length }
  }
  return out
}

const GROUP_LABEL: Record<GroupKey, string> = { common: '공통 질문', dedicated: '전용 질문' }

function emptyStat(engines: string[]): GroupStat {
  return { questions: 0, responses: 0, mentioned: 0, byEngine: Object.fromEntries(engines.map((e) => [e, 0])), avgRank: null, firstRank: 0, owned: 0 }
}

function statOf(analyses: QuestionRepeatAnalysis[], engines: string[]): GroupStat {
  const s = emptyStat(engines)
  s.questions = new Set(analyses.map((a) => a.questionId)).size
  s.responses = analyses.length
  const ranks: number[] = []
  for (const a of analyses) {
    if (a.brandOwnedCitation) s.owned += 1
    if (!a.mentioned) continue
    s.mentioned += 1
    s.byEngine[a.engine] = (s.byEngine[a.engine] ?? 0) + 1
    if (a.brandRank !== null) ranks.push(a.brandRank)
    if (a.brandRank === 1) s.firstRank += 1
  }
  s.avgRank = ranks.length ? ranks.reduce((x, y) => x + y, 0) / ranks.length : null
  return s
}

/** 이 브랜드 질문지에서 묶음별 문장 키와 주제. 공통 질문 표시가 없는 질문지는 이름 없는 질문 전체가 공통이다. */
function groupKeysOf(bank: QuestionBank): Record<GroupKey, QuestionSpec[]> {
  const scored = (bank.questions as QuestionSpec[]).filter(isScoredAgnostic)
  const hasShared = scored.some((q) => q.cohortShared)
  if (!hasShared) return { common: scored, dedicated: [] }
  return {
    common: scored.filter((q) => q.cohortShared),
    dedicated: scored.filter((q) => !q.cohortShared && !q.examFrom),
  }
}

/** 한 브랜드의 판정 기록을 묶음 문장으로 나눈다. 점수에 세는 이름 없는 질문만(실증 제외). */
function splitAnalyses(bank: QuestionBank | null, analyses: QuestionRepeatAnalysis[], keys: Record<GroupKey, Set<string>>) {
  const out: Record<GroupKey, QuestionRepeatAnalysis[]> = { common: [], dedicated: [] }
  if (!bank) return null
  const byId = new Map(bank.questions.map((q) => [q.questionId, q]))
  for (const a of analyses) {
    const q = byId.get(a.questionId)
    if (!q || !isScoredAgnostic(q)) continue
    const k = textKey(q.text)
    if (keys.common.has(k)) out.common.push(a)
    else if (keys.dedicated.has(k)) out.dedicated.push(a)
  }
  return out
}

function uniqueTopics(questions: QuestionSpec[]): string[] {
  return [...new Set(questions.map((q) => q.topic?.trim()).filter((t): t is string => Boolean(t)))]
}

/**
 * 다섯 쪽 데이터. 비교 그룹 기록을 둘 이상 읽지 못했거나 이 브랜드의 질문지 · 판정 기록이 없으면 null — 그때 보고서는 예전 표지를 쓴다.
 */
export function buildCohortPages(input: PageInput): CohortPages | null {
  const { card, cohort, banks, analyses, tenants } = input
  const selfBank = banks[card.tenantId]
  const selfAnalyses = analyses[card.tenantId]
  if (!selfBank || !selfAnalyses || selfAnalyses.length === 0) return null
  if (cohort.filter((r) => r.loaded).length < 2) return null
  const engines = (card.enginesUsed ?? []).length ? [...card.enginesUsed!] : [...new Set(selfAnalyses.map((a) => a.engine))]
  const specs = groupKeysOf(selfBank)
  if (specs.common.length === 0) return null
  const keys: Record<GroupKey, Set<string>> = {
    common: new Set(specs.common.map((q) => textKey(q.text))),
    dedicated: new Set(specs.dedicated.map((q) => textKey(q.text))),
  }
  const hasDedicated = specs.dedicated.length > 0
  const tenantById = new Map(tenants.map((t) => [t.tenantId, t]))

  const brands: PageBrand[] = cohort.map((r) => {
    const list = analyses[r.tenantId]
    const split = list ? splitAnalyses(banks[r.tenantId] ?? null, list, keys) : null
    const t = tenantById.get(r.tenantId)
    const common = split ? statOf(split.common, engines) : null
    // 경쟁사가 전용 질문을 넘겨받지 않았으면(옛 측정) 0이 아니라 확인 불가 — 받지 않은 질문에서 안 불린 것과 다르다.
    const dedicated = split && hasDedicated && split.dedicated.length > 0 ? statOf(split.dedicated, engines) : null
    // 이름 없는 질문 전체(공통 + 전용)는 두 묶음을 모두 받은 곳만 — 공통만 받은 곳의 비율과 나란히 놓으면 분모가 다른 값을 견준다.
    const unnamed = split && (!hasDedicated || dedicated) ? statOf([...split.common, ...(dedicated ? split.dedicated : [])], engines) : null
    return {
      tenantId: r.tenantId,
      brandName: r.brandName,
      isSelf: r.isSelf,
      score: r.score,
      position: r.position,
      tied: r.tied,
      loaded: split !== null && (common?.responses ?? 0) > 0,
      groups: { common, dedicated },
      unnamed,
      ownedDomains: t?.ownedDomains ?? [],
      aliases: t?.aliases ?? [],
      prev: (() => {
        const c = prevCounts(input.previous?.[r.tenantId], keys)
        // 이번 값이 없는 묶음은 직전 값도 싣지 않는다(견줄 짝이 없다).
        return { common: common ? c.common : null, dedicated: dedicated ? c.dedicated : null }
      })(),
    }
  })
  const self = brands.find((b) => b.isSelf)
  if (!self || !self.loaded) return null

  const selfSplit = splitAnalyses(selfBank, selfAnalyses, keys)!
  const unnamedSelf = [...selfSplit.common, ...selfSplit.dedicated]
  const ownedByEngine: Record<string, { mentioned: number; owned: number }> = Object.fromEntries(engines.map((e) => [e, { mentioned: 0, owned: 0 }]))
  let om = 0
  let oo = 0
  for (const a of unnamedSelf) {
    if (!a.mentioned) continue
    om += 1
    const slot = (ownedByEngine[a.engine] ??= { mentioned: 0, owned: 0 })
    slot.mentioned += 1
    if (a.brandOwnedCitation) {
      oo += 1
      slot.owned += 1
    }
  }
  const byId = new Map(selfBank.questions.map((q) => [q.questionId, q]))
  const namedRows = selfAnalyses.filter((a) => {
    const q = byId.get(a.questionId)
    return q !== undefined && q.containsBrandName !== false && q.category !== 'category-agnostic' && !q.probe
  })
  const named = namedRows.length
    ? { questions: new Set(namedRows.map((a) => a.questionId)).size, responses: namedRows.length, owned: namedRows.filter((a) => a.brandOwnedCitation).length }
    : null

  const topics = {
    common: topicPills(specs.common, keys, brands, banks, analyses),
    dedicated: hasDedicated ? topicPills(specs.dedicated, keys, brands, banks, analyses) : [],
  }

  return {
    engines,
    brands,
    self,
    groups: {
      common: { key: 'common', label: hasDedicated ? GROUP_LABEL.common : '이름 없는 질문', questions: specs.common.length, topics: uniqueTopics(specs.common) },
      dedicated: hasDedicated ? { key: 'dedicated', label: GROUP_LABEL.dedicated, questions: specs.dedicated.length, topics: uniqueTopics(specs.dedicated) } : null,
    },
    named,
    ownedInMentioned: { mentioned: om, owned: oo, byEngine: ownedByEngine },
    topics,
    prevRun:
      (self.prev.common || self.prev.dedicated) && input.previous?.[card.tenantId]
        ? {
            at: input.previous[card.tenantId]!.previous.at,
            weekOf: input.previous[card.tenantId]!.previous.weekOf,
            bankVersion: input.previous[card.tenantId]!.previous.conditions.questionBankVersion,
          }
        : null,
  }
}

/** 주제별로 이 브랜드가 불렸는지, 안 불렸으면 대신 가장 많이 불린 곳. 주제가 없는 질문은 뺀다. */
function topicPills(
  questions: QuestionSpec[],
  keys: Record<GroupKey, Set<string>>,
  brands: PageBrand[],
  banks: Record<string, QuestionBank | null>,
  analyses: Record<string, QuestionRepeatAnalysis[] | null>,
): TopicPill[] {
  const topicOfKey = new Map(questions.filter((q) => q.topic?.trim()).map((q) => [textKey(q.text), q.topic!.trim()]))
  // 주제 → 브랜드 → 불린 응답 수
  const counts = new Map<string, Map<string, number>>()
  for (const t of topicOfKey.values()) counts.set(t, new Map())
  for (const b of brands) {
    const bank = banks[b.tenantId]
    const list = analyses[b.tenantId]
    if (!bank || !list) continue
    const split = splitAnalyses(bank, list, keys)
    if (!split) continue
    const byId = new Map(bank.questions.map((q) => [q.questionId, q]))
    for (const a of [...split.common, ...split.dedicated]) {
      if (!a.mentioned) continue
      const topic = topicOfKey.get(textKey(byId.get(a.questionId)!.text))
      if (!topic) continue
      const m = counts.get(topic)!
      m.set(b.tenantId, (m.get(b.tenantId) ?? 0) + 1)
    }
  }
  const selfId = brands.find((b) => b.isSelf)!.tenantId
  return [...counts].map(([topic, m]) => {
    const hit = (m.get(selfId) ?? 0) > 0
    let instead: string | null = null
    if (!hit) {
      const best = [...m].filter(([id]) => id !== selfId).sort((a, b) => b[1] - a[1])[0]
      instead = best ? (brands.find((b) => b.tenantId === best[0])?.brandName ?? null) : null
    }
    return { topic, hit, instead }
  })
}

// ───────── 문장 ─────────

export const pctText = (k: number, n: number) => (n > 0 ? `${Math.round((k / n) * 100)}%` : '—')
const rankText = (r: number | null) => (r === null ? '—' : `${r.toFixed(1)}위`)
const engineLabel = (e: string) => ENGINE_LABEL[e] ?? e

/** 묶음에서 불린 응답 수로 매긴 순위(1-2-2-4). 그 묶음 값이 없는 곳은 빼고 센다. */
export function rankInGroup(pages: CohortPages, pick: (b: PageBrand) => GroupStat | null): RankInGroup {
  const rows = pages.brands.filter((b) => pick(b) !== null)
  const me = pick(pages.self)!
  const rate = (s: GroupStat) => (s.responses > 0 ? s.mentioned / s.responses : 0)
  const better = rows.filter((b) => rate(pick(b)!) > rate(me)).length
  const same = rows.filter((b) => rate(pick(b)!) === rate(me)).length
  const others = rows.filter((b) => !b.isSelf).sort((a, b) => rate(pick(b)!) - rate(pick(a)!))
  return { rank: better + 1, tied: same > 1, bestOther: others[0] ?? null }
}

const placeText = (r: RankInGroup) => `${r.tied ? '공동 ' : ''}${r.rank}위`

/** 비교 그룹 곳 수 — 묶음 값이 있는 곳. */
const countIn = (pages: CohortPages, pick: (b: PageBrand) => GroupStat | null) => pages.brands.filter((b) => pick(b) !== null).length

/** 표지 제목 자동 제안 — 운영자가 고칠 수 있다. 조사 없이 끝나도록 「~부터 꺼내는가」. */
export function defaultCoverTitle(card: Pick<WeeklyScorecard, 'brandName' | 'industry' | 'region'>): string {
  const english = /영어/.test(card.region ?? '')
  return `${english ? '영어로 묻는 ' : ''}${card.industry} 질문 — AI는 ${card.brandName}부터 꺼내는가`
}

export interface CoverText {
  sub: string
  verdict: string
  badges: { text: string; tone: 'good' | 'warn' }[]
  kpis: { label: string; value: string; small: string; note: string; badge: string | null }[]
}

export function coverText(pages: CohortPages): CoverText {
  const { self, groups, engines, ownedInMentioned, named } = pages
  const n = pages.brands.length
  const all = rankInGroup(pages, (b) => b.unnamed)
  const allSelf = self.unnamed!
  const badges: CoverText['badges'] = [{ text: `${placeText(all)} / ${countIn(pages, (b) => b.unnamed)}곳`, tone: all.rank === 1 ? 'good' : 'warn' }]
  const kpis: CoverText['kpis'] = []
  const leaderBadge = (r: RankInGroup, value: (b: PageBrand) => string) =>
    r.bestOther
      ? r.rank === 1 && !r.tied
        ? `1위 · 2위 ${r.bestOther.brandName} ${value(r.bestOther)}`
        : r.rank === 1
          ? `공동 1위 · ${r.bestOther.brandName} ${value(r.bestOther)}`
          : `${placeText(r)} · 1위 ${r.bestOther.brandName} ${value(r.bestOther)}`
      : null
  kpis.push({
    label: '이름 없는 질문 언급',
    value: `${allSelf.mentioned}/${allSelf.responses}`,
    small: pctText(allSelf.mentioned, allSelf.responses),
    note: `브랜드 이름 없이 물은 ${allSelf.questions}문항 × 엔진 ${engines.length}곳`,
    badge: leaderBadge(all, (b) => String(b.unnamed!.mentioned)),
  })
  if (groups.dedicated) {
    const c = rankInGroup(pages, (b) => b.groups.common)
    const d = rankInGroup(pages, (b) => b.groups.dedicated)
    badges.push({ text: `공통 질문 ${placeText(c)}`, tone: c.rank === 1 ? 'good' : 'warn' })
    badges.push({ text: `전용 질문 ${placeText(d)}`, tone: d.rank === 1 ? 'good' : 'warn' })
    const cs = self.groups.common!
    kpis.push({
      label: `공통 질문 언급 (${groups.common!.questions}문항)`,
      value: pctText(cs.mentioned, cs.responses),
      small: `${cs.mentioned}/${cs.responses}`,
      note: '비교 그룹 모든 곳이 똑같이 받은 질문만 — 공정 비교 기준',
      badge: leaderBadge(c, (b) => pctText(b.groups.common!.mentioned, b.groups.common!.responses)),
    })
  } else {
    kpis.push({
      label: '평균 추천 순위',
      value: rankText(allSelf.avgRank),
      small: '',
      note: `불린 답에서 몇 번째로 추천됐는지 · 첫 추천 ${allSelf.firstRank}답`,
      badge: null,
    })
  }
  kpis.push({
    label: '이름 없는 답의 자사 인용',
    value: `${ownedInMentioned.owned}/${ownedInMentioned.mentioned}`,
    small: pctText(ownedInMentioned.owned, ownedInMentioned.mentioned),
    note: `불린 답 중 자사 사이트${self.ownedDomains[0] ? `(${self.ownedDomains[0]})` : ''}를 출처로 단 답`,
    badge: named ? `이름 넣은 질문은 ${named.owned}/${named.responses}` : null,
  })
  return {
    sub: `${self.brandName} · 비교 그룹 ${n - 1}곳 — ${engines.map(engineLabel).join(' · ')} 함께 측정`,
    verdict: `이름 없는 질문에서 ${countIn(pages, (b) => b.unnamed)}곳 중 ${placeText(all)}`,
    badges,
    kpis,
  }
}

export interface SummaryText {
  title: string
  cards: { tone: 'lead' | 'lag' | 'gap'; title: string; lines: string[] }[]
}

export function summaryText(pages: CohortPages): SummaryText {
  const { self, groups, engines, ownedInMentioned, named } = pages
  const all = rankInGroup(pages, (b) => b.unnamed)
  const cards: SummaryText['cards'] = []
  let title = `이름 없는 질문 ${countIn(pages, (b) => b.unnamed)}곳 중 ${placeText(all)}`
  const groupLine = (key: GroupKey) => {
    const g = groups[key]!
    const pick = (b: PageBrand) => b.groups[key]
    const r = rankInGroup(pages, pick)
    const s = self.groups[key]!
    const others = pages.brands.filter((b) => !b.isSelf && pick(b) !== null)
    const maxOther = Math.max(0, ...others.map((b) => pick(b)!.mentioned))
    const head = `${g.label} ${g.questions}문항에서 ${s.mentioned}/${s.responses}(${pctText(s.mentioned, s.responses)})`
    const tail =
      r.rank === 1 && !r.tied
        ? `다른 ${others.length}곳은 많아야 ${maxOther}번`
        : r.bestOther
          ? `${placeText(r)} · ${r.rank === 1 ? '함께' : '1위'} ${r.bestOther.brandName} ${pctText(pick(r.bestOther)!.mentioned, pick(r.bestOther)!.responses)}`
          : placeText(r)
    return { r, s, line: `${head} — ${tail}.` }
  }
  if (groups.dedicated) {
    const c = groupLine('common')
    const d = groupLine('dedicated')
    title = `${title} — 공통 질문 ${placeText(c.r)} · 전용 질문 ${placeText(d.r)}`
    const [lead, lag] = d.r.rank < c.r.rank || (d.r.rank === c.r.rank && d.s.mentioned / d.s.responses >= c.s.mentioned / c.s.responses) ? [d, c] : [c, d]
    cards.push({ tone: 'lead', title: '앞선 곳', lines: [lead.line, `불리면 평균 ${rankText(lead.s.avgRank)}, 첫 추천 ${lead.s.firstRank}답입니다.`] })
    cards.push({ tone: 'lag', title: '뒤진 곳', lines: [lag.line, `불려도 평균 ${rankText(lag.s.avgRank)}, 첫 추천 ${lag.s.firstRank}답입니다.`] })
  } else if (self.unnamed!.mentioned === 0) {
    // 한 번도 불리지 않았으면 「앞선 곳」이 없다 — 위치와 함께 뒤진 곳 하나로만 쓴다.
    const c = groupLine('common')
    cards.push({ tone: 'lag', title: '뒤진 곳', lines: [c.line, '엔진 모두에서 한 번도 불리지 않았습니다.'] })
  } else {
    const c = groupLine('common')
    cards.push({ tone: 'lead', title: '앞선 곳', lines: [c.line, `불리면 평균 ${rankText(c.s.avgRank)}, 첫 추천 ${c.s.firstRank}답입니다.`] })
    const s = self.unnamed!
    const weakest = [...engines].sort((a, b) => (s.byEngine[a] ?? 0) - (s.byEngine[b] ?? 0))[0]
    cards.push({
      tone: 'lag',
      title: '뒤진 곳',
      lines: [`엔진별로는 ${engineLabel(weakest)}에서 ${s.byEngine[weakest] ?? 0}/${s.questions}번으로 가장 적게 불렸습니다.`],
    })
  }
  const gap: string[] = []
  if (ownedInMentioned.mentioned === 0) gap.push('이름 없는 질문에서 불린 답이 없어 자사 인용을 볼 수 없습니다.')
  else {
    const zero = engines.filter((e) => (ownedInMentioned.byEngine[e]?.mentioned ?? 0) > 0 && ownedInMentioned.byEngine[e].owned === 0).map(engineLabel)
    gap.push(
      `이름 없는 질문에서 불린 답 ${ownedInMentioned.mentioned}개 중 자사 사이트를 출처로 단 답은 ${ownedInMentioned.owned}개입니다${zero.length ? `(${zero.map((z) => `${z} 0`).join(' · ')})` : ''}.`,
    )
  }
  if (named) gap.push(`이름을 넣어 물으면 ${named.responses}답 중 ${named.owned}답이 자사 사이트를 답니다.`)
  cards.push({ tone: 'gap', title: '비어 있는 곳', lines: gap })
  return { title, cards }
}

export interface GroupPageText {
  title: string
  lines: string[]
}

export function groupPageText(pages: CohortPages, key: GroupKey): GroupPageText {
  const g = pages.groups[key]!
  const pick = (b: PageBrand) => b.groups[key]
  const r = rankInGroup(pages, pick)
  const s = pages.self.groups[key]!
  const n = countIn(pages, pick)
  const others = pages.brands.filter((b) => !b.isSelf && pick(b) !== null)
  const maxOther = Math.max(0, ...others.map((b) => pick(b)!.mentioned))
  const lead = r.bestOther
  const leadStat = lead ? pick(lead)! : null
  const title =
    r.rank === 1 && !r.tied
      ? `${g.label} ${g.questions}문항 — ${pages.self.brandName} ${s.mentioned}/${s.responses}, 나머지는 많아야 ${maxOther}`
      : `${g.label} ${g.questions}문항 — ${lead!.brandName} ${pctText(leadStat!.mentioned, leadStat!.responses)}, ${pages.self.brandName} ${pctText(s.mentioned, s.responses)}`
  const lines = [
    `${pages.self.brandName}: ${s.mentioned}/${s.responses}(${pctText(s.mentioned, s.responses)}) · ${n}곳 중 ${placeText(r)}.`,
  ]
  if (lead && leadStat) {
    lines.push(
      r.rank === 1 && !r.tied
        ? `다음은 ${lead.brandName} ${leadStat.mentioned}/${leadStat.responses}(${pctText(leadStat.mentioned, leadStat.responses)}).`
        : `가장 많이 불린 곳: ${lead.brandName} ${leadStat.mentioned}/${leadStat.responses}(${pctText(leadStat.mentioned, leadStat.responses)}).`,
    )
    if (s.avgRank !== null && leadStat.avgRank !== null)
      lines.push(`불렸을 때 평균 추천 순위 — ${pages.self.brandName} ${rankText(s.avgRank)} · ${lead.brandName} ${rankText(leadStat.avgRank)} (작을수록 첫 추천에 가까움).`)
  }
  // 직전 측정과 견주기 — 이 브랜드와 이번에 많이 불린 곳 두 곳까지(같은 응답 수일 때만 「a → b」).
  const pairs = [pages.self, ...[...others].sort((a, b) => pick(b)!.mentioned - pick(a)!.mentioned)]
    .filter((b, i, arr) => arr.indexOf(b) === i)
    .filter((b) => b.prev[key] && b.prev[key]!.responses === pick(b)!.responses)
    .slice(0, 3)
  if (pages.self.prev[key] && pairs.length > 0) {
    lines.push(`직전 측정과 견주면 — ${pairs.map((b) => `${b.brandName} ${b.prev[key]!.mentioned} → ${pick(b)!.mentioned}`).join(', ')}답.`)
  }
  return { title, lines }
}

export { rankText, engineLabel }
