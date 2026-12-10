import type { PostTier } from './publishTracking'
import {
  engineLabel,
  pctText,
  placeText,
  rankInGroup,
  rankText,
  type CohortPages,
  type GroupKey,
  type GroupStat,
  type PageBrand,
  type QuestionPill,
  type ReportLang,
} from './reportCohortPages'

/**
 * 정기진단 보고서 압축판 본문 다섯 쪽(요약 · 경쟁 위치 · 놓친 질문 · 출처와 우리 글 · 틀린 답) — 2026-12-10 사용자 승인 A안(시안
 * post-drafts.local/report-compact-2026-12-10). 지금 보고서의 나머지(읽는 법 · 점수 풀이 · 지표별 진단 · 전체 표 등)는 부록으로 간다.
 *
 * 숫자는 모두 이미 센 값(앞 다섯 쪽 데이터 · 출처 상위 · 집행 표 · 「틀림」 기록)에서 고르고 묶기만 한다 — 새로 재거나 판정 엔진을 쓰지
 * 않는다. 문장은 규칙 템플릿이고, 브랜드 이름 뒤에는 조사를 붙이지 않는다(reportCohortPages와 같은 규칙).
 *
 * 묶음 이름은 보고서 안에서만 바꿔 부른다 — 공통 = 「모두가 받는 질문」(같은 질문으로 겨룬 결과), 전용 = 「맞춤 질문」.
 */

export interface CompactScore {
  value: number
  /** 직전 측정 대비 — 견줄 수 없으면 null. */
  delta: number | null
  /** 같은 조건 최근 회차 평균 — 회차 기록이 없으면 null. */
  average: number | null
  runs: number
}

export interface CompactClaim {
  question: string
  engine: string
  said: string
  registered: string
}

export interface CompactSource {
  domain: string
  count: number
  engines: string[]
}

export interface CompactPost {
  title: string
  url: string
  citedWeeks: number
  measuredAfter: number
  firstCitedDays: number | null
}

export interface CompactInput {
  pages: CohortPages
  score: CompactScore
  /** 이번 주 「틀림」 주장(실증 제외) — 기록을 못 읽었으면 빈 목록, 건수는 hallucinations. */
  contradicted: CompactClaim[]
  hallucinations: number
  /** 운영자가 원문을 확인했는가 — 확인 전에는 틀린 답 원문을 종이에 싣지 않는다(결정 D8 · 2026-12-10 권장안). */
  factsReviewed: boolean
  /** 이름 없이 물은 질문의 출처 상위(reportExplain topSourceDomains). */
  sources: CompactSource[]
  /** 모든 질문 기준 인용 · 자사 인용 — 못 읽었으면 null. */
  citations: { total: number; owned: number } | null
  /** 집행 표 — 판단이 나온 글의 판단과 여러 주 인용된 글. 기록이 없으면 null. */
  posts: { tiers: PostTier[]; repeated: CompactPost[] } | null
  /** 주차별 점수 — same = 이번 주와 같은 측정 조건. */
  trend: { weekOf: string; score: number; same: boolean }[]
}

const TOP = 5

type Lang = ReportLang
const isEn = (l: Lang) => l === 'en'

/** 묶음 이름 — 보고서 압축판 전용. */
export function compactGroupName(pages: CohortPages, key: GroupKey, lang: Lang = 'ko'): string {
  const n = pages.groups[key]?.questions ?? 0
  if (!pages.groups.dedicated) return isEn(lang) ? `Unbranded questions (${n})` : `이름 없는 질문 ${n}개`
  if (key === 'common') return isEn(lang) ? `Same questions for all (${n})` : `모두가 받는 질문 ${n}개`
  return isEn(lang) ? `Questions tailored to the brand (${n})` : `맞춤 질문 ${n}개`
}

const rate = (s: GroupStat | null) => (s && s.responses > 0 ? s.mentioned / s.responses : 0)

/** 점수 순위 1위인 다른 브랜드 — 이 브랜드가 1위면 2위. */
function scoreLeader(pages: CohortPages): PageBrand | null {
  const others = pages.brands.filter((b) => !b.isSelf).sort((a, b) => a.position - b.position || b.score - a.score)
  return others[0] ?? null
}

/** 묶음에서 가장 많이 불린 곳(이 브랜드 포함). */
function groupTop(pages: CohortPages, key: GroupKey): PageBrand | null {
  const rows = pages.brands.filter((b) => b.groups[key] !== null)
  return rows.sort((a, b) => rate(b.groups[key]) - rate(a.groups[key]) || Number(b.isSelf) - Number(a.isSelf))[0] ?? null
}

/** 불린 답에서 자사 사이트를 한 번도 달지 않은 엔진(불린 답이 있는 엔진만). */
export function zeroOwnedEngines(pages: CohortPages): string[] {
  return pages.engines.filter((e) => (pages.ownedInMentioned.byEngine[e]?.mentioned ?? 0) > 0 && pages.ownedInMentioned.byEngine[e]!.owned === 0)
}

// ───────── 1쪽 · 요약 ─────────

export interface CompactTile {
  label: string
  value: string
  small: string
  note: string
  lead?: boolean
}

export interface CompactTodo {
  title: string
  detail: string
}

export interface CompactSummary {
  title: string
  lede: string
  tiles: CompactTile[]
  lines: { tone: 'good' | 'bad' | 'warn'; tag: string; text: string }[]
  todos: CompactTodo[]
}

/** 주제 하나 — 같은 이름이 두 묶음(모두가 받는 질문 · 맞춤 질문)에 있으면 한 주제로 합치고 keys에 둘 다 적는다. */
export interface TopicItem {
  topic: string
  keys: GroupKey[]
}

/**
 * 주제를 세 칸으로 — 불린 · 아무도 못 가진 · 대신 불린 곳별. 같은 이름의 주제는 묶음과 상관없이 한 주제로 센다(2026-12-10 사용자 결정 —
 * 「방문 전 확인」이 두 묶음에 따로 세어져 32개로 나왔다). 합친 주제는 어느 묶음에서든 불렸으면 「불린 주제」, 아니면 먼저 대신 불린 곳
 * (모두가 받는 질문 쪽 먼저), 그것도 없으면 「아무도」.
 */
export function topicSplit(pages: CohortPages): {
  hit: TopicItem[]
  open: TopicItem[]
  taken: { brand: string; topics: TopicItem[] }[]
  total: number
} {
  const merged = new Map<string, { keys: GroupKey[]; hit: boolean; instead: string | null }>()
  for (const key of ['common', 'dedicated'] as const) {
    for (const p of pages.topics[key]) {
      const m = merged.get(p.topic) ?? { keys: [], hit: false, instead: null }
      if (!m.keys.includes(key)) m.keys.push(key)
      m.hit ||= p.hit
      m.instead ??= p.instead
      merged.set(p.topic, m)
    }
  }
  const hit: TopicItem[] = []
  const open: TopicItem[] = []
  const byBrand = new Map<string, TopicItem[]>()
  for (const [topic, m] of merged) {
    const t = { topic, keys: m.keys }
    if (m.hit) hit.push(t)
    else if (!m.instead) open.push(t)
    else byBrand.set(m.instead, [...(byBrand.get(m.instead) ?? []), t])
  }
  const taken = [...byBrand].map(([brand, topics]) => ({ brand, topics })).sort((a, b) => b.topics.length - a.topics.length)
  return { hit, open, taken, total: merged.size }
}

/** 안 불린 질문(두 묶음) — 대신 불린 답이 많은 순. */
export function missedQuestions(pages: CohortPages): QuestionPill[] {
  return [...pages.questions.common, ...pages.questions.dedicated].filter((p) => !p.hit).sort((a, b) => b.insteadCount - a.insteadCount)
}

/** 자사 인용이 0인 엔진에서 먼저 볼 일 — 엔진마다 근거를 찾는 곳이 다르다. */
const ENGINE_FIX: Record<string, { ko: string; en: string }> = {
  gemini: { ko: '구글 색인', en: 'Google indexing' },
  openai: { ko: 'Bing 색인', en: 'Bing indexing' },
  perplexity: { ko: 'PerplexityBot 크롤러 허용', en: 'allowing PerplexityBot' },
}

/**
 * 다음 2주 할 일 — 해당하는 것만, 정해진 순서로 최대 3개(2026-12-10 승인 규칙).
 *   1. 모두가 받는 질문에서 경쟁사가 가져간 주제 → 그 주제에 답이 되는 글(아무도 못 가진 주제가 있으면 함께)
 *   2. 틀린 답이 있으면 → 원문 확인 · 등록 사실을 공식 페이지 첫 문단에
 *   3. 불린 답에서 자사 인용이 0인 엔진 → 엔진별 색인 · 크롤러 확인
 *   4. 셋이 모자라면 맞춤 질문 쪽 놓친 주제
 */
export function compactTodos(input: CompactInput, lang: Lang = 'ko'): CompactTodo[] {
  const en = isEn(lang)
  const { pages } = input
  const out: CompactTodo[] = []
  const split = topicSplit(pages)
  const takenIn = (key: GroupKey) =>
    split.taken.flatMap((t) => t.topics.filter((x) => x.keys.includes(key)).map((x) => ({ topic: x.topic, brand: t.brand })))
  const list = (xs: string[], max = 4) =>
    `${xs.slice(0, max).join(' · ')}${xs.length > max ? (en ? ` +${xs.length - max}` : ` 외 ${xs.length - max}`) : ''}`
  const brandsOf = (xs: { brand: string }[]) => [...new Set(xs.map((x) => x.brand))]

  const commonTaken = takenIn('common')
  if (en) {
    // 영문판 — 주제 이름은 한국어 자유 문구라 질문 수로 쓴다.
    const missed = pages.questions.common.filter((p) => !p.hit && p.instead)
    if (missed.length > 0)
      out.push({
        title: `Publish pages that answer the ${missed.length} shared questions where competitors were mentioned instead`,
        detail: `Mentioned instead: ${list(brandsOf(missed.map((m) => ({ brand: m.instead! }))), 3)} (page 3).`,
      })
  } else if (commonTaken.length > 0) {
    const open = split.open.map((t) => t.topic)
    out.push({
      title: `「${list(commonTaken.map((t) => t.topic))}」 질문에 답이 되는 글 — 주제마다 한 편`,
      detail: `${compactGroupName(pages, 'common')}에서 대신 ${list(brandsOf(commonTaken), 2)} 쪽이 불린 주제입니다.${
        open.length ? ` 아무도 못 가진 주제(${list(open)})는 먼저 쓰면 됩니다.` : ''
      } (3쪽)`,
    })
  }

  const claims = input.hallucinations
  if (claims > 0) {
    const g = claimGroups(input.contradicted)[0]
    out.push({
      title: en
        ? `Check the ${claims} answers judged wrong → put the registered facts in the first paragraph of the official page`
        : `틀린 답 ${claims}건 원문 확인 → 등록된 사실을 공식 페이지 첫 문단에`,
      detail: g
        ? en
          ? `Most frequent: “${g.said}” — registered: “${g.registered}” (page 5).`
          : `가장 많이 틀린 것: “${g.said}” — 등록: “${g.registered}” (5쪽)`
        : en
          ? 'The judge may be wrong too, so check the original answers first (page 5).'
          : '판정 오류일 수도 있어 원문부터 확인합니다(5쪽).',
    })
  }

  const zero = zeroOwnedEngines(pages)
  if (zero.length > 0) {
    const domain = pages.self.ownedDomains.find((d) => !d.includes('/')) ?? pages.self.ownedDomains[0] ?? (en ? 'official site' : '자사 사이트')
    const fixes = zero.map((e) => (ENGINE_FIX[e] ? (en ? ENGINE_FIX[e].en : ENGINE_FIX[e].ko) : engineLabel(e)))
    const counts = zero.map((e) => `${engineLabel(e)} 0/${pages.ownedInMentioned.byEngine[e]!.mentioned}`).join(' · ')
    out.push({
      title: en ? `${domain}: check ${fixes.join(' · ')}` : `${domain} ${fixes.join(' · ')} 확인`,
      detail: en
        ? `These engines mentioned the brand but never cited its site (${counts}) (page 4).`
        : `불린 답에서 자사 사이트를 한 번도 근거로 쓰지 않은 엔진입니다(${counts}) (4쪽)`,
    })
  }

  if (out.length < 3 && !en) {
    const dedTaken = takenIn('dedicated')
    if (dedTaken.length > 0)
      out.push({
        title: `맞춤 질문 놓친 주제 「${list(dedTaken.map((t) => t.topic))}」에 답이 되는 글`,
        detail: `${compactGroupName(pages, 'dedicated')}에서 대신 ${list(brandsOf(dedTaken), 2)} 쪽이 불린 주제입니다. (3쪽)`,
      })
  } else if (out.length < 3 && en) {
    const missed = pages.questions.dedicated.filter((p) => !p.hit && p.instead)
    if (missed.length > 0)
      out.push({
        title: `Publish pages that answer the ${missed.length} tailored questions where competitors were mentioned instead`,
        detail: `Mentioned instead: ${list(brandsOf(missed.map((m) => ({ brand: m.instead! }))), 3)} (page 3).`,
      })
  }
  return out.slice(0, 3)
}

export function compactSummary(input: CompactInput, lang: Lang = 'ko'): CompactSummary {
  const en = isEn(lang)
  const { pages, score } = input
  const { self, groups } = pages
  const n = pages.brands.length
  const place = (r: { rank: number; tied: boolean }) => placeText(r, lang)
  const selfPlace = place({ rank: self.position, tied: self.tied })
  const leader = scoreLeader(pages)
  const c = rankInGroup(pages, (b) => b.groups.common)
  const d = groups.dedicated ? rankInGroup(pages, (b) => b.groups.dedicated) : null
  const cs = self.groups.common!
  const ds = self.groups.dedicated
  const cq = groups.common!.questions

  let title: string
  if (d && ds) {
    if (d.rank < c.rank)
      title = en
        ? `${selfPlace} of ${n} — ahead on tailored questions, but ${place(c)} on the ${cq} questions everyone gets`
        : `비교 그룹 ${n}곳 중 ${selfPlace} — 맞춤 질문은 ${place(d)}지만, 모두가 받는 질문 ${cq}개에서는 ${place(c)}입니다`
    else if (c.rank < d.rank)
      title = en
        ? `${selfPlace} of ${n} — ${place(c)} on the ${cq} questions everyone gets, ${place(d)} on tailored questions`
        : `비교 그룹 ${n}곳 중 ${selfPlace} — 모두가 받는 질문 ${cq}개에서 ${place(c)}, 맞춤 질문은 ${place(d)}입니다`
    else
      title = en
        ? `${selfPlace} of ${n} — ${place(c)} on both shared and tailored questions`
        : `비교 그룹 ${n}곳 중 ${selfPlace} — 모두가 받는 질문과 맞춤 질문 모두 ${place(c)}입니다`
  } else {
    title = en
      ? `${selfPlace} of ${n} — mentioned in ${pctText(cs.mentioned, cs.responses)} of answers to ${cq} unbranded questions`
      : `비교 그룹 ${n}곳 중 ${selfPlace} — 이름 없는 질문 ${cq}개에서 ${pctText(cs.mentioned, cs.responses)}`
  }
  const engines = pages.engines.map(engineLabel).join(' · ')
  const unnamed = self.unnamed!
  const lede = en
    ? `We asked ${engines} ${unnamed.questions} questions without the brand name. ${self.position === 1 && !self.tied ? `Next: ${leader?.brandName ?? '—'}.` : `#1: ${leader?.brandName ?? '—'}.`}`
    : `${engines}에 브랜드 이름 없이 ${unnamed.questions}개 질문을 물었습니다. ${self.position === 1 && !self.tied ? `2위는 ${leader?.brandName ?? '—'}입니다.` : `1위는 ${leader?.brandName ?? '—'}입니다.`}`

  const all = rankInGroup(pages, (b) => b.unnamed)
  const tiles: CompactTile[] = []
  const deltaText =
    score.delta === null
      ? ''
      : score.delta === 0
        ? en
          ? 'flat vs previous'
          : '직전 보합'
        : `${en ? 'vs previous' : '직전 대비'} ${score.delta > 0 ? '+' : ''}${score.delta}`
  tiles.push({
    label: 'Brand AEO Score',
    value: String(score.value),
    small: en ? `pts · ${selfPlace}` : `점 · ${selfPlace}`,
    note: [
      score.average !== null && score.runs > 1
        ? en
          ? `avg of last ${score.runs} runs ${score.average}`
          : `최근 ${score.runs}번 평균 ${score.average}`
        : '',
      deltaText,
    ]
      .filter(Boolean)
      .join(' · '),
    lead: true,
  })
  const leadNote = (r: ReturnType<typeof rankInGroup>, pick: (b: PageBrand) => GroupStat | null) =>
    r.bestOther
      ? r.rank === 1 && !r.tied
        ? en
          ? `#1 · next ${r.bestOther.brandName} ${pctText(pick(r.bestOther)!.mentioned, pick(r.bestOther)!.responses)}`
          : `1위 · 다음 ${r.bestOther.brandName} ${pctText(pick(r.bestOther)!.mentioned, pick(r.bestOther)!.responses)}`
        : en
          ? `${place(r)} · #1 ${r.bestOther.brandName} ${pctText(pick(r.bestOther)!.mentioned, pick(r.bestOther)!.responses)}`
          : `${place(r)} · 1위 ${r.bestOther.brandName} ${pctText(pick(r.bestOther)!.mentioned, pick(r.bestOther)!.responses)}`
      : place(r)
  tiles.push({
    label: en ? 'Answers that brought it up (unbranded questions)' : 'AI가 먼저 꺼낸 답 (이름 없는 질문)',
    value: pctText(unnamed.mentioned, unnamed.responses),
    small: `${unnamed.mentioned}/${unnamed.responses}`,
    note: leadNote(all, (b) => b.unnamed),
  })
  if (d) {
    const prev = self.prev.common
    tiles.push({
      label: en ? `Head-to-head on the same ${cq} questions` : `같은 질문 ${cq}개로 겨룬 결과`,
      value: pctText(cs.mentioned, cs.responses),
      small: `${cs.mentioned}/${cs.responses}`,
      note: `${en ? `${place(c)} of ${pages.brands.filter((b) => b.groups.common).length}` : `${pages.brands.filter((b) => b.groups.common).length}곳 중 ${place(c)}`}${
        prev && prev.responses === cs.responses ? (en ? ` · previous ${prev.mentioned}` : ` · 직전 ${prev.mentioned}답`) : ''
      }`,
    })
  } else {
    tiles.push({
      label: en ? 'Average rank when mentioned' : '불릴 때 평균 순위',
      value: rankText(unnamed.avgRank, lang),
      small: '',
      note: en ? `${unnamed.firstRank} first picks` : `첫 추천 ${unnamed.firstRank}답`,
    })
  }
  const om = pages.ownedInMentioned
  const zero = zeroOwnedEngines(pages)
  tiles.push({
    label: en ? 'Mentions that cite the official site' : '불린 답 중 우리 사이트를 근거로 댄 비율',
    value: pctText(om.owned, om.mentioned),
    small: `${om.owned}/${om.mentioned}`,
    note: zero.length
      ? zero.map((e) => `${engineLabel(e)} 0`).join(' · ')
      : pages.named
        ? en
          ? `branded questions ${pages.named.owned}/${pages.named.responses}`
          : `이름 넣은 질문 ${pages.named.owned}/${pages.named.responses}`
        : '',
  })

  // 앞선 곳 · 뒤진 곳 · 비어 있는 곳 — 한 줄씩.
  const lines: CompactSummary['lines'] = []
  const T = en ? { good: 'Ahead', bad: 'Behind', warn: 'Gaps' } : { good: '앞선 곳', bad: '뒤진 곳', warn: '비어 있는 곳' }
  const split = topicSplit(pages)
  const groupLine = (key: GroupKey, r: ReturnType<typeof rankInGroup>, s: GroupStat, lag: boolean) => {
    const head = en
      ? `${compactGroupName(pages, key, lang)}: ${pctText(s.mentioned, s.responses)} · ${place(r)}.`
      : `${compactGroupName(pages, key)}에서 ${pctText(s.mentioned, s.responses)} · ${place(r)}.`
    if (!lag)
      return `${head} ${en ? `When mentioned: average rank ${rankText(s.avgRank, lang)}, ${s.firstRank} first picks.` : `불리면 평균 ${rankText(s.avgRank)}, 첫 추천 ${s.firstRank}답입니다.`}`
    const taken = split.taken.flatMap((t) => t.topics.filter((x) => x.keys.includes(key)).map((x) => ({ ...x, brand: t.brand })))
    if (en || taken.length === 0)
      return `${head}${s.mentioned > 0 ? ` ${en ? 'Even when mentioned' : '불려도'} ${en ? `average rank ${rankText(s.avgRank, lang)}.` : `평균 ${rankText(s.avgRank)}입니다.`}` : ''}`
    const top = taken[0]!.brand
    const topics = taken.filter((t) => t.brand === top).map((t) => t.topic)
    return `${head} ${topics.slice(0, 4).join(' · ')}${topics.length > 4 ? ` 외 ${topics.length - 4}` : ''} → ${top}`
  }
  if (d && ds) {
    const [lead, lag] =
      d.rank < c.rank || (d.rank === c.rank && rate(ds) >= rate(cs)) ? (['dedicated', 'common'] as const) : (['common', 'dedicated'] as const)
    const rOf = (k: GroupKey) => (k === 'common' ? c : d)
    const sOf = (k: GroupKey) => (k === 'common' ? cs : ds)
    if (sOf(lead).mentioned > 0)
      lines.push({
        tone: 'good',
        tag: T.good,
        text: groupLine(lead, rOf(lead), sOf(lead), false),
      })
    lines.push({
      tone: 'bad',
      tag: T.bad,
      text: groupLine(lag, rOf(lag), sOf(lag), true),
    })
  } else if (cs.mentioned > 0) {
    lines.push({
      tone: c.rank === 1 ? 'good' : 'bad',
      tag: c.rank === 1 ? T.good : T.bad,
      text: groupLine('common', c, cs, c.rank !== 1),
    })
  } else {
    lines.push({
      tone: 'bad',
      tag: T.bad,
      text: en ? 'Not mentioned by any engine on unbranded questions.' : '이름 없는 질문에서 엔진 모두 한 번도 부르지 않았습니다.',
    })
  }
  if (om.mentioned === 0) {
    lines.push({
      tone: 'warn',
      tag: T.warn,
      text: en ? 'No mentions yet, so official-site citations cannot be assessed.' : '불린 답이 없어 자사 사이트 근거를 볼 수 없습니다.',
    })
  } else if (zero.length > 0) {
    const names = zero.map(engineLabel).join(' · ')
    lines.push({
      tone: 'warn',
      tag: T.warn,
      text: en
        ? `${names}: mentioned the brand but never cited its official site.`
        : `${names}: 불린 답에서 자사 사이트를 한 번도 근거로 쓰지 않았습니다.`,
    })
  } else if (split.open.length > 0 && !en) {
    lines.push({
      tone: 'warn',
      tag: T.warn,
      text: `아직 아무도 못 가진 주제 ${split.open.length}개 — ${split.open
        .slice(0, 4)
        .map((t) => t.topic)
        .join(' · ')}`,
    })
  } else {
    lines.push({
      tone: 'warn',
      tag: T.warn,
      text: en
        ? `${om.owned} of ${om.mentioned} mentions cite the official site.`
        : `불린 답 ${om.mentioned}개 중 ${om.owned}개가 자사 사이트를 근거로 답니다.`,
    })
  }
  return { title, lede, tiles, lines, todos: compactTodos(input, lang) }
}

// ───────── 2쪽 · 경쟁 위치 ─────────

export function compactPositionTitle(pages: CohortPages, lang: Lang = 'ko'): string {
  const en = isEn(lang)
  const c = groupTop(pages, 'common')
  const d = pages.groups.dedicated ? groupTop(pages, 'dedicated') : null
  const v = (b: PageBrand, k: GroupKey) => `${b.brandName} ${pctText(b.groups[k]!.mentioned, b.groups[k]!.responses)}`
  if (!c) return en ? 'Position in the benchmark group' : '비교 그룹 안 위치'
  if (d && d.groups.dedicated)
    return en
      ? `Most mentioned — shared questions: ${v(c, 'common')} · tailored questions: ${v(d, 'dedicated')}`
      : `가장 많이 불린 곳 — 모두가 받는 질문 ${v(c, 'common')} · 맞춤 질문 ${v(d, 'dedicated')}`
  return en ? `Most mentioned on unbranded questions: ${v(c, 'common')}` : `이름 없는 질문에서 가장 많이 불린 곳 — ${v(c, 'common')}`
}

// ───────── 3쪽 · 놓친 질문 ─────────

export function compactTopicsTitle(pages: CohortPages, lang: Lang = 'ko'): string {
  const en = isEn(lang)
  const missed = missedQuestions(pages)
  const all = pages.questions.common.length + pages.questions.dedicated.length
  if (en) {
    const open = missed.filter((m) => !m.instead).length
    return `Mentioned in ${all - missed.length} of ${all} questions${open ? ` — ${open} have no brand mentioned yet` : ''}`
  }
  const s = topicSplit(pages)
  if (s.total === 0) return `질문 ${all}개 중 ${all - missed.length}개에서 불렸습니다`
  if (s.hit.length === s.total) return `주제 ${s.total}개 모두에서 불렸습니다`
  return `주제 ${s.total}개 중 ${s.hit.length}개에서 불렸습니다${
    s.open.length ? ` — ${s.open.length}개는 아직 아무도 답을 차지하지 않았습니다` : ` — 나머지 ${s.total - s.hit.length}개는 경쟁사가 불렸습니다`
  }`
}

// ───────── 4쪽 · 출처와 우리 글 ─────────

const bare = (d: string) => d.toLowerCase().replace(/^www\./, '')

/** 출처가 이 브랜드 자사 주소인가 — 경로 없이 등록된 주소만 호스트로 맞춘다(블로그 하위 주소는 플랫폼 묶음이라 견주지 않는다). */
export function isOwnedSource(pages: CohortPages, domain: string): boolean {
  return pages.self.ownedDomains.some((d) => !d.includes('/') && bare(d) === bare(domain))
}

export interface CompactSourceRow extends CompactSource {
  owned: boolean
  /** 자사 줄에서 이 출처를 쓰지 않은 엔진. */
  missing: string[]
}

export function compactSources(input: CompactInput, lang: Lang = 'ko'): { title: string; rows: CompactSourceRow[] } {
  const en = isEn(lang)
  const { pages } = input
  const rows = input.sources.slice(0, TOP).map((s) => {
    const owned = isOwnedSource(pages, s.domain)
    return {
      ...s,
      owned,
      missing: owned ? pages.engines.filter((e) => !s.engines.includes(e)) : [],
    }
  })
  const i = rows.findIndex((r) => r.owned)
  let title: string
  if (rows.length === 0) title = en ? 'No sources recorded for unbranded questions' : '이름 없는 질문 답에 붙은 출처 기록이 없습니다'
  else if (i < 0) title = en ? `The official site is not in the top ${rows.length} sources` : `자사 사이트는 출처 상위 ${rows.length}곳에 없습니다`
  else {
    const miss = rows[i]!.missing.map(engineLabel)
    title = en
      ? `The official site is source #${i + 1}${miss.length ? ` — but ${miss.join(' · ')} never cite it` : ''}`
      : `자사 사이트는 출처 ${i + 1}위입니다${miss.length ? ` — ${miss.join(' · ')}는 쓰지 않습니다` : ''}`
  }
  return { title, rows }
}

export function postCounts(tiers: PostTier[]): {
  all: number
  repeated: number
  once: number
  none: number
} {
  return {
    all: tiers.length,
    repeated: tiers.filter((t) => t === 'repeated').length,
    once: tiers.filter((t) => t === 'once').length,
    none: tiers.filter((t) => t === 'none').length,
  }
}

// ───────── 5쪽 · 틀린 답 ─────────

export interface ClaimGroup {
  registered: string
  said: string
  count: number
  engines: string[]
}

/** 등록 사실이 같은 「틀림」끼리 묶는다 — 많은 순. 묶을 기준이 따로 없어 같은 등록 문장만 합친다. */
export function claimGroups(claims: CompactClaim[]): ClaimGroup[] {
  const by = new Map<string, ClaimGroup>()
  for (const c of claims) {
    const k = c.registered.trim()
    const g = by.get(k) ?? {
      registered: k,
      said: c.said.trim(),
      count: 0,
      engines: [],
    }
    g.count += 1
    if (!g.engines.includes(c.engine)) g.engines.push(c.engine)
    by.set(k, g)
  }
  return [...by.values()].sort((a, b) => b.count - a.count)
}

export function compactRisks(input: CompactInput, lang: Lang = 'ko'): { title: string; lede: string; rows: ClaimGroup[] | null; more: number } {
  const en = isEn(lang)
  const n = input.hallucinations
  if (n === 0)
    return {
      title: en ? 'No answers contradicted the registered facts' : '등록된 사실과 다른 AI 답은 없었습니다',
      lede: '',
      rows: null,
      more: 0,
    }
  if (!input.factsReviewed || input.contradicted.length === 0)
    return {
      title: en
        ? `${n} answers were judged to contradict the registered facts — under review`
        : `AI 답 ${n}건이 등록된 사실과 다르다고 판정됐습니다 — 원문 확인 중`,
      lede: en
        ? 'The judgement itself can be wrong, so the answers are printed only after we check the originals.'
        : '판정이 틀렸을 수도 있어, 원문을 확인한 뒤에 내용을 싣습니다.',
      rows: null,
      more: 0,
    }
  const groups = claimGroups(input.contradicted)
  return {
    title: en
      ? `${n} answers contradicted the registered facts — ${groups.length} distinct issues`
      : `AI 답 ${n}건이 등록된 사실과 달랐습니다 — ${groups.length}가지로 묶입니다`,
    lede: en
      ? 'Checked against the original answers. Fix the first paragraph of the official page.'
      : '원문을 확인했습니다. 고칠 곳은 공식 페이지 첫 문단입니다.',
    rows: groups.slice(0, TOP),
    more: Math.max(0, groups.length - TOP),
  }
}
