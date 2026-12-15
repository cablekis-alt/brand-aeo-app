/**
 * 질문별 기회 점수 — 브랜드 이름이 없는 질문마다 「어떤 글을 쓰면 AI가 우리를 근거로 쓰고 이름까지 부를지」를 점수와 유형으로 나눈다
 * (2026-12-15 결정, 읽기 전용 시제품 post-drafts.local/opportunity-1215와 같은 공식).
 *
 * 새 판정 호출 없이, 이미 저장된 답 판정(언급 · 순위 · 출처 소유 · 경쟁사)과 마지막 회차 답 원문만으로 센다. 화면 · 서버 · 검증 스크립트가
 * 같은 함수를 쓰는 순수 모듈이다(DOM · node 모듈 없음).
 *
 * 비율(모두 그 질문의 답 수 기준, 되물은 답은 분모에서 뺀다 — 질문별 승패와 같다):
 *   m 언급률 — 답에 우리 이름이 나온 비율
 *   u 이름 빠진 자사 출처 — 우리 사이트를 출처로 달았는데 이름은 안 나온 답 비율
 *   c 경쟁사 등장 — 경쟁사 이름이 하나라도 나온 답 비율
 *   s 대체 가능 출처 — 출처 가운데 블로그 · 후기 · 분류 못 한 사이트 비중(공공 · 경쟁사 · 우리 제외). 출처가 없으면 0
 *
 * 기회 점수 = 100 × (1 − m) × [0.5 × min(1, 3u) + 0.3 × (1 − c) + 0.2 × s] (반올림, 0~100).
 *   아직 안 불렸고(1 − m), 우리 글이 이미 근거로 쓰이고(u — 세 답에 하나면 꽉 찬다), 경쟁사가 적고(1 − c), 바꿔 들어갈 출처가 많을수록 높다.
 *   가중치는 첫 값이다 — 「점수 높은 질문에 쓴 글이 실제로 인용 · 언급으로 이어졌나」로 나중에 맞춘다.
 *
 * 유형(위에서부터 먼저 맞는 것): m ≥ 30% 이미 불림 → u ≥ 10% 이름 붙이기 → c ≥ 50% 경쟁사 자리 → 나머지 빈 땅.
 */
import { colName, type XlsxCell, type XlsxRow, type XlsxSheet } from './xlsxWriter.js'

export type OpportunityType = 'named' | 'add-name' | 'competitor' | 'open'

export const OPPORTUNITY_TYPE_ORDER: OpportunityType[] = ['add-name', 'open', 'competitor', 'named']

export const OPPORTUNITY_TYPE_LABEL: Record<OpportunityType, string> = {
  named: '이미 불림',
  'add-name': '이름 붙이기',
  competitor: '경쟁사 자리',
  open: '빈 땅',
}

/** 유형마다 할 일 — 화면 · 엑셀이 같은 말을 쓴다. */
export const OPPORTUNITY_TYPE_ACTION: Record<OpportunityType, string> = {
  'add-name': '이미 출처로 쓰인 우리 글의 제목 · 첫 문장에 브랜드 이름을 주어로 넣기',
  open: '답 형식에 맞춘 새 글 — 지금 출처는 블로그 · 플랫폼 위주라 들어갈 자리가 있음',
  competitor: '경쟁사와 같은 기준의 비교표 + 우리만의 근거',
  named: '유지 · 갱신',
}

export const OPPORTUNITY_WEIGHTS = { addName: 0.5, fewCompetitors: 0.3, replaceable: 0.2 } as const
export const NAMED_MIN = 0.3
export const ADD_NAME_MIN = 0.1
export const COMPETITOR_MIN = 0.5

export type AnswerFormat = '표' | '금액' | '날짜' | '절차'
const FORMAT_ORDER: AnswerFormat[] = ['표', '금액', '날짜', '절차']

/** 답 원문에서 형식 꼬리표를 찾는다 — 마크다운 표 · 원 단위 금액 · 날짜 · 단계/절차/순서. */
export function answerFormats(text: string): AnswerFormat[] {
  const found = new Set<AnswerFormat>()
  if (/\|\s*:?-{3,}/.test(text)) found.add('표')
  if (/\d[\d,.]*\s*(만|천)?\s*원/.test(text)) found.add('금액')
  if (/(20\d\d년|\d{1,2}월\s*\d{1,2}일)/.test(text)) found.add('날짜')
  if (/(단계|절차|순서)/.test(text)) found.add('절차')
  return FORMAT_ORDER.filter((f) => found.has(f))
}

type OwnerType = 'brand-owned' | 'competitor-owned' | 'third-party-authority' | 'third-party-ugc' | 'unknown'
const REPLACEABLE: ReadonlySet<OwnerType> = new Set<OwnerType>(['third-party-ugc', 'unknown'])

/** 계산에 쓰는 답 판정 — 저장된 QuestionRepeatAnalysis의 일부다. */
export interface OpportunityAnswer {
  questionId: string
  engine: string
  mentioned: boolean
  brandRank: number | null
  clarifying?: boolean
  citations: { raw: string; domain: string | null; ownerType: OwnerType }[]
  competitorMentions: { name: string }[]
}

export interface OpportunityQuestion {
  questionId: string
  text: string
  containsBrandName: boolean
  stage?: string
  topic?: string
  probe?: boolean
}

export interface CountedItem {
  name: string
  count: number
  /** 원래 주소(우리 글만) — name은 읽기 좋게 바꾼 꼴이라 다시 열 수 없다. 같은 글의 주소가 여럿이면 처음 본 것. */
  url?: string
}

export interface OpportunityRow {
  questionId: string
  text: string
  stage: string | null
  topic: string | null
  probe: boolean
  /** 되물은 답을 뺀 답 수. */
  answers: number
  clarifying: number
  mentionRate: number
  ownedNoNameRate: number
  competitorRate: number
  replaceableShare: number
  /** 이 질문에서 받은 순위(엔진 · 회차 섞어 오름차순). */
  ranks: number[]
  score: number
  type: OpportunityType
  formats: AnswerFormat[]
  /** 출처로 쓰인 우리 글 주소(많이 쓰인 순, 최대 3). */
  ownedCited: CountedItem[]
  /** 우리 것이 아닌 출처 도메인(많이 쓰인 순, 최대 3). */
  topSources: CountedItem[]
  /** 함께 나온 경쟁사(많이 나온 순, 최대 3). */
  competitors: CountedItem[]
}

/** 주소를 사람이 읽는 꼴로 — 앞 scheme · www 와 utm 꼬리를 떼고 퍼센트 인코딩을 푼다. 풀 수 없으면 그대로 둔다. */
export function readableUrl(raw: string): string {
  let s = raw.trim()
  try {
    s = decodeURI(s)
  } catch {
    // 깨진 인코딩(%가 짝이 안 맞음)은 원문 그대로 보여 준다 — 화면에서 주소를 감추는 것보다 낫다.
  }
  s = s.replace(/^https?:\/\/(www\.)?/i, '')
  s = s.replace(/[?&]utm_[^&#]*/g, '').replace(/\?$/, '')
  return s.replace(/\/$/, '') || s
}

function topCounts(counts: Map<string, number>, n: number, urls?: ReadonlyMap<string, string>): CountedItem[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([name, count]) => {
      const url = urls?.get(name)
      return url ? { name, count, url } : { name, count }
    })
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

export function opportunityScore(m: number, u: number, c: number, s: number): number {
  const w = OPPORTUNITY_WEIGHTS
  return Math.round(100 * (1 - m) * (w.addName * Math.min(1, 3 * u) + w.fewCompetitors * (1 - c) + w.replaceable * s))
}

export function opportunityType(m: number, u: number, c: number): OpportunityType {
  if (m >= NAMED_MIN) return 'named'
  if (u >= ADD_NAME_MIN) return 'add-name'
  if (c >= COMPETITOR_MIN) return 'competitor'
  return 'open'
}

/**
 * 브랜드 이름이 없는 질문마다 한 줄. 답이 하나도 없는 질문(되물음만 있는 질문 포함)은 뺀다. 점수 높은 순, 같으면 질문 id 순.
 * rawTexts는 질문 id → 그 질문의 답 원문(엔진 여럿을 이어 붙인 것). 없으면 형식은 빈 배열이다.
 */
export function computeQuestionOpportunity(
  questions: OpportunityQuestion[],
  answers: OpportunityAnswer[],
  rawTexts: ReadonlyMap<string, string> = new Map(),
): OpportunityRow[] {
  const byQuestion = new Map<string, OpportunityAnswer[]>()
  for (const a of answers) {
    const list = byQuestion.get(a.questionId)
    if (list) list.push(a)
    else byQuestion.set(a.questionId, [a])
  }
  const rows: OpportunityRow[] = []
  for (const q of questions) {
    if (q.containsBrandName) continue
    const all = byQuestion.get(q.questionId) ?? []
    const A = all.filter((a) => !a.clarifying)
    const n = A.length
    if (n === 0) continue
    let mentioned = 0
    let ownedNoName = 0
    let withCompetitor = 0
    let citations = 0
    let replaceable = 0
    const ranks: number[] = []
    const owned = new Map<string, number>()
    const ownedUrls = new Map<string, string>()
    const sources = new Map<string, number>()
    const competitors = new Map<string, number>()
    for (const a of A) {
      if (a.mentioned) mentioned += 1
      if (a.brandRank !== null) ranks.push(a.brandRank)
      const ownCites = a.citations.filter((c) => c.ownerType === 'brand-owned')
      if (ownCites.length > 0 && !a.mentioned) ownedNoName += 1
      for (const c of ownCites) {
        const key = readableUrl(c.raw)
        bump(owned, key)
        if (!ownedUrls.has(key)) ownedUrls.set(key, c.raw.trim())
      }
      for (const c of a.citations) {
        citations += 1
        if (REPLACEABLE.has(c.ownerType)) replaceable += 1
        if (c.ownerType !== 'brand-owned' && c.domain) bump(sources, c.domain.replace(/^www\./, ''))
      }
      const names = new Set(a.competitorMentions.map((c) => c.name))
      if (names.size > 0) withCompetitor += 1
      for (const name of names) bump(competitors, name)
    }
    const m = mentioned / n
    const u = ownedNoName / n
    const c = withCompetitor / n
    const s = citations > 0 ? replaceable / citations : 0
    rows.push({
      questionId: q.questionId,
      text: q.text,
      stage: q.stage ?? null,
      topic: q.topic ?? null,
      probe: Boolean(q.probe),
      answers: n,
      clarifying: all.length - n,
      mentionRate: m,
      ownedNoNameRate: u,
      competitorRate: c,
      replaceableShare: s,
      ranks: ranks.sort((x, y) => x - y),
      score: opportunityScore(m, u, c, s),
      type: opportunityType(m, u, c),
      formats: answerFormats(rawTexts.get(q.questionId) ?? ''),
      ownedCited: topCounts(owned, 3, ownedUrls),
      topSources: topCounts(sources, 3),
      competitors: topCounts(competitors, 3),
    })
  }
  return rows.sort((a, b) => b.score - a.score || a.questionId.localeCompare(b.questionId))
}

export function countByType(rows: Pick<OpportunityRow, 'type'>[]): Record<OpportunityType, number> {
  const out: Record<OpportunityType, number> = { named: 0, 'add-name': 0, competitor: 0, open: 0 }
  for (const r of rows) out[r.type] += 1
  return out
}

// ── 엑셀 내려받기 ──

export interface OpportunitySheetInput {
  brandName: string
  bankVersion: string | null
  weeks: string[]
  runCount: number
  formatWeek: string | null
  rows: OpportunityRow[]
}

const cellList = (items: CountedItem[]) => items.map((i) => `${i.name} (${i.count})`).join('\n')

export function opportunitySheetFileName(brandName: string, createdIso: string): string {
  const day = createdIso.slice(0, 10).replace(/-/g, '')
  const safe = brandName.replace(/[\\/:*?"<>|]/g, '_').trim() || 'brand'
  return `${safe} 질문별 기회 점수 ${day}.xlsx`
}

export function buildOpportunitySheets(input: OpportunitySheetInput): XlsxSheet[] {
  const head = [
    '점수',
    '유형',
    '질문',
    '질문 ID',
    '언급률',
    '이름 빠진 자사 출처',
    '경쟁사 등장',
    '대체 가능 출처',
    '답 수',
    '받은 순위',
    '답 형식',
    '근거로 쓰인 우리 글',
    '지금 주요 출처',
    '함께 나온 경쟁사',
    '할 일',
  ]
  const top: XlsxRow[] = [
    [{ v: `${input.brandName} — 브랜드 이름 없는 질문의 기회 점수`, s: 'title' }],
    [
      {
        v: `질문지 ${input.bankVersion ?? '-'} · ${input.weeks.join(', ') || '-'} · 회차 ${input.runCount}번 · 답 형식은 ${input.formatWeek ?? '원문 없음'} 원문에서`,
        s: 'note',
      },
    ],
    [
      {
        v: '기회 점수 = 100 × (1 − 언급률) × [0.5 × min(1, 3 × 이름 빠진 자사 출처) + 0.3 × (1 − 경쟁사 등장) + 0.2 × 대체 가능 출처] · 유형: 언급률 30% 이상 이미 불림 → 이름 빠진 자사 출처 10% 이상 이름 붙이기 → 경쟁사 등장 50% 이상 경쟁사 자리 → 나머지 빈 땅',
        s: 'note',
      },
    ],
    [],
    head.map((h): XlsxCell => ({ v: h, s: 'head' })),
  ]
  const headRow = top.length
  for (const r of input.rows) {
    top.push([
      { v: r.score, s: 'int' },
      { v: OPPORTUNITY_TYPE_LABEL[r.type], s: 'center' },
      { v: r.text + (r.probe ? ' (실증)' : ''), s: 'wrap' },
      { v: r.questionId, s: 'center' },
      { v: r.mentionRate, s: 'pct' },
      { v: r.ownedNoNameRate, s: 'pct' },
      { v: r.competitorRate, s: 'pct' },
      { v: r.replaceableShare, s: 'pct' },
      { v: r.answers, s: 'int' },
      { v: r.ranks.join(', '), s: 'center' },
      { v: r.formats.join(' · '), s: 'center' },
      { v: cellList(r.ownedCited), s: 'wrap' },
      { v: cellList(r.topSources), s: 'wrap' },
      { v: cellList(r.competitors), s: 'wrap' },
      { v: OPPORTUNITY_TYPE_ACTION[r.type], s: 'wrap' },
    ])
  }
  return [
    {
      name: '기회 점수',
      rows: top,
      cols: [7, 11, 60, 10, 9, 11, 10, 10, 7, 12, 14, 48, 34, 26, 40],
      rowHeights: { [headRow]: 32 },
      freeze: { cols: 3, rows: headRow },
      autoFilter: `A${headRow}:${colName(head.length - 1)}${headRow + input.rows.length}`,
    },
  ]
}
