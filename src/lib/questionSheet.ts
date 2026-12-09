/**
 * 질문지 엑셀 — 「요약」 · 「질문지」 두 시트(2026-12-09 요청, 양식은 계명대동산의료원 영문 질문지 v4 2026-12-01).
 *
 * 질문은 브랜드 언어 그대로 한 열에 둔다(한국어 브랜드는 「질문」, 영어 질문 브랜드는 「질문 (영문 원문)」 — 번역은 만들지 않는다).
 * 값은 저장된 판정 기록 그대로이고 새로 판단하지 않는다. 앱 점수(스코어카드)는 그대로 옮기고, 질문지 시트에서 다시 센 값은 수식으로
 * 둔다 — 엑셀에서 행을 고쳐도 다시 계산된다. 수식의 캐시 값도 같은 규칙으로 여기서 미리 낸다(엑셀이 다시 계산하기 전에도 맞게).
 *
 * 엔진 칸 규칙: 그 엔진의 응답 가운데 한 번이라도 언급되면 O, 답한 응답이 있는데 언급이 없으면 X, 모두 되물음이면 「되물음」, 응답이
 * 없으면 빈칸. 순위는 언급된 응답의 가장 좋은 추천 순위, 없으면 '-'. 반복이 2회 이상이면 앱 언급률(응답 단위)과 다시 센 값(엔진 단위)이
 * 다를 수 있어 요약에 그렇게 적는다.
 */
import type { WeeklyScorecard } from '../prompts/b8-report'
import { engineOrder } from './answerInsights.js'
import { ENGINE_LABEL, weekLabel } from './format.js'
import { stageOf, STAGE_LABEL } from './journeyStage.js'
import { isProbe } from './questionScope.js'
import type { QuestionBank, QuestionRepeatAnalysis, QuestionSpec } from './types'
import { colName, type XlsxCell, type XlsxRow, type XlsxSheet } from './xlsxWriter.js'

export interface QuestionSheetPeer {
  brandName: string
  aeoScore: number
  mentionRate: number
  self: boolean
}

export interface QuestionSheetInput {
  brandName: string
  industry: string
  region: string
  /** 영어 질문 브랜드인가(지역 꼬리표 「(영어 질문)」). */
  english: boolean
  bank: Pick<QuestionBank, 'version' | 'generatedAt' | 'questions'>
  weekOf: string
  analyses: QuestionRepeatAnalysis[]
  scorecard: WeeklyScorecard | null
  /** 같은 주 비교 그룹(점수 내림차순). 없으면 그 절을 뺀다. */
  peers: QuestionSheetPeer[]
  /** 만든 시각(ISO). */
  createdIso: string
}

export const GROUP_LABEL = {
  cohort: '① 코호트 공통',
  own: '② 브랜드 전용(이름 없음)',
  named: '③ 이름 넣은 질문',
  probe: '④ 실증 질문(점수 미포함)',
} as const

const TYPE_LABEL: Record<string, string> = {
  'category-agnostic': '일반(이름 없음)',
  'brand-direct': '브랜드 직접',
  comparison: '비교',
  'price-spec': '가격·사양',
  'troubleshooting-review': '문제·후기',
  'local-regional': '지역',
}

/** 코호트 공통 질문인가 — 공통 질문지의 판 번호는 c1 · c2 …(server/cohortBank). */
function isCohortShared(q: QuestionSpec): boolean {
  return /^c\d+$/.test(q.version) || (q as { cohortShared?: boolean }).cohortShared === true
}

export function groupOf(q: QuestionSpec): keyof typeof GROUP_LABEL {
  if (isProbe(q)) return 'probe'
  if (q.category !== 'category-agnostic') return 'named'
  return isCohortShared(q) ? 'cohort' : 'own'
}

export type EngineCell = 'O' | 'X' | '되물음' | ''

export interface QuestionSheetRow {
  q: QuestionSpec
  group: keyof typeof GROUP_LABEL
  mention: Record<string, EngineCell>
  rank: Record<string, number | null>
  ownedEngines: number
  example: string
}

/** 마크다운 기호(** · __ · `)와 겹 공백만 걷는다. */
function plain(s: string): string {
  return s.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim()
}

export function questionSheetRows(input: Pick<QuestionSheetInput, 'bank' | 'analyses'>, engines: string[]): QuestionSheetRow[] {
  const byQ = new Map<string, QuestionRepeatAnalysis[]>()
  for (const a of input.analyses) {
    const list = byQ.get(a.questionId) ?? []
    list.push(a)
    byQ.set(a.questionId, list)
  }
  return input.bank.questions.map((q) => {
    const list = (byQ.get(q.questionId) ?? []).slice().sort((a, b) => engineOrder(a.engine, b.engine) || a.callIndex - b.callIndex)
    const mention: Record<string, EngineCell> = {}
    const rank: Record<string, number | null> = {}
    let ownedEngines = 0
    let example = ''
    for (const e of engines) {
      const rs = list.filter((a) => a.engine === e)
      const answered = rs.filter((a) => !a.clarifying)
      const hits = answered.filter((a) => a.mentioned)
      mention[e] = rs.length === 0 ? '' : answered.length === 0 ? '되물음' : hits.length > 0 ? 'O' : 'X'
      const ranks = hits.map((a) => a.brandRank).filter((r): r is number => typeof r === 'number' && r > 0)
      rank[e] = ranks.length ? Math.min(...ranks) : null
      if (rs.some((a) => a.brandOwnedCitation)) ownedEngines += 1
      if (!example) {
        const s = hits.flatMap((a) => a.mentionSentences.map((m) => plain(m.sentence))).find(Boolean)
        if (s) example = `[${ENGINE_LABEL[e] ?? e}] ${s}`
      }
    }
    return { q, group: groupOf(q), mention, rank, ownedEngines, example }
  })
}

function enginesOf(input: QuestionSheetInput): string[] {
  const fromAnalyses = [...new Set(input.analyses.map((a) => a.engine as string))]
  return fromAnalyses.sort(engineOrder)
}

const utc = (iso: string) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '')

export function questionSheetFileName(input: Pick<QuestionSheetInput, 'brandName' | 'english' | 'bank' | 'createdIso'>): string {
  const date = input.createdIso.slice(0, 10)
  // 브랜드 이름만 다듬는다 — 파일 이름 전체를 자르면 영어 긴 이름에서 .xlsx가 잘린다.
  const brand = input.brandName.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 50) || 'brand'
  return `${brand}_${input.english ? '영문' : '한글'}질문지_${input.bank.version}_${date}.xlsx`
}

/** 두 시트를 만든다. 첫 시트가 요약, 둘째가 질문지. */
export function buildQuestionSheets(input: QuestionSheetInput): XlsxSheet[] {
  const engines = enginesOf(input)
  const rows = questionSheetRows(input, engines)
  const n = rows.length
  const last = n + 1 // 질문지 마지막 행 번호
  const label = (e: string) => ENGINE_LABEL[e] ?? e

  // ── 질문지 시트 ──
  const head = [
    'No',
    '질문 ID',
    '묶음',
    '이름 포함',
    '단계',
    '유형',
    '주제',
    input.english ? '질문 (영문 원문)' : '질문',
    ...engines.map((e) => `${label(e)} 언급`),
    '언급 엔진 수',
    ...engines.map((e) => `${label(e)} 순위`),
    '자사 출처 인용 엔진 수',
    '언급 문장 예시',
  ]
  const mentionFrom = 8 // I열(0부터 8)
  const countCol = mentionFrom + engines.length
  const firstM = colName(mentionFrom)
  const lastM = colName(countCol - 1)
  const countName = colName(countCol)
  const qSheetRows: XlsxRow[] = [head.map((h): XlsxCell => ({ v: h, s: 'head' }))]
  rows.forEach((r, i) => {
    const rn = i + 2
    const stage = stageOf(r.q)
    const hits = engines.filter((e) => r.mention[e] === 'O').length
    qSheetRows.push([
      { v: i + 1, s: 'int' },
      { v: r.q.questionId, s: 'center' },
      { v: GROUP_LABEL[r.group], s: 'wrap' },
      { v: r.q.containsBrandName ? '있음' : '없음', s: 'center' },
      { v: STAGE_LABEL[stage.stage] + (stage.inferred ? '(추정)' : ''), s: 'center' },
      { v: TYPE_LABEL[r.q.category] ?? r.q.category, s: 'center' },
      { v: r.q.topic ?? '미분류', s: 'wrap' },
      { v: r.q.text, s: 'wrap' },
      ...engines.map((e): XlsxCell => ({ v: r.mention[e], s: 'center' })),
      engines.length ? { v: hits, f: `COUNTIF(${firstM}${rn}:${lastM}${rn},"O")`, s: 'int' } : { v: null, s: 'int' },
      ...engines.map((e): XlsxCell => ({ v: r.rank[e] ?? (r.mention[e] ? '-' : ''), s: 'center' })),
      { v: r.ownedEngines, s: 'int' },
      { v: r.example, s: 'wrap' },
    ])
  })
  const lastCol = colName(head.length - 1)
  const questionSheet: XlsxSheet = {
    name: '질문지',
    rows: qSheetRows,
    cols: [5, 10, 22, 9, 8, 14, 20, 70, ...engines.map(() => 11), 11, ...engines.map(() => 10), 12, 60],
    rowHeights: { 1: 32 },
    freeze: { cols: 8, rows: 1 },
    autoFilter: `A1:${lastCol}${last}`,
  }

  // ── 요약 시트 ──
  const sc = input.scorecard
  const s: XlsxRow[] = []
  const put = (row: XlsxRow) => s.push(row)
  const kv = (k: string, v: XlsxCell | string | number) => put([{ v: k, s: 'label' }, typeof v === 'object' ? v : { v, s: 'text' }])
  put([{ v: `${input.brandName} — 질문지 ${input.bank.version} · ${weekLabel(input.weekOf)} 측정`, s: 'title' }])
  put([])
  kv('업종 · 지역', `${input.industry} · ${input.region}`)
  kv('질문 언어', input.english ? '영어(질문은 영문 원문 그대로)' : '한국어')
  const cohortVersions = [...new Set(rows.filter((r) => r.group === 'cohort').map((r) => r.q.version))]
  kv('질문지 판', `${input.bank.version} (생성 ${utc(input.bank.generatedAt)}${cohortVersions.length ? ` · 코호트 공통 ${cohortVersions.join(', ')}` : ''})`)
  kv('측정 주차', `${input.weekOf} (${weekLabel(input.weekOf)})`)
  const models = sc?.modelsUsed ?? {}
  kv('측정 엔진', engines.length ? engines.map((e) => `${label(e)}${models[e] ? ` ${models[e]}` : ''}`).join(' · ') : '측정 기록 없음')
  kv('판정', sc?.judgeEngine ? `${label(sc.judgeEngine)}${sc.judgeModel ? ` ${sc.judgeModel}` : ''}` : '기록 없음')
  const repeats = sc?.repeatsPerQuestion ?? (input.analyses.length ? Math.max(...input.analyses.map((a) => a.callIndex)) + 1 : null)
  kv('질문당 반복', repeats ?? '-')
  put([])

  put([{ v: '앱 점수 (그 주 스코어카드)', s: 'section' }])
  if (sc) {
    put([{ v: 'Brand AEO Score', s: 'label' }, { v: sc.aeoScore.current, s: 'int' }, { v: `신뢰구간 ${sc.aeoScore.ciLow}–${sc.aeoScore.ciHigh}`, s: 'note' }])
    put([{ v: '언급률 (이름 없는 질문)', s: 'label' }, { v: sc.mentionRate, s: 'pct' }, { v: '앱 계산값(응답 단위)', s: 'note' }])
    put([
      { v: '평균 추천 순위', s: 'label' },
      sc.avgRecommendationRank === null ? { v: '확인 불가', s: 'center' } : { v: sc.avgRecommendationRank, s: 'dec' },
      { v: typeof sc.rankedResponses === 'number' ? `순위가 매겨진 응답 ${sc.rankedResponses}건` : '', s: 'note' },
    ])
    put([{ v: '자사 인용률', s: 'label' }, { v: sc.brandOwnedCitationRate, s: 'pct' }, { v: '모든 질문 기준', s: 'note' }])
    put([{ v: '코호트 순위', s: 'label' }, { v: `${sc.cohortRank.position}위 / ${sc.cohortRank.totalTenants}곳${(sc.cohortRank.tiedCount ?? 1) > 1 ? ' (공동)' : ''}`, s: 'center' }])
  } else {
    put([{ v: '이 주차의 스코어카드가 없습니다.', s: 'note' }])
  }
  put([])

  // 다시 센 값 — 수식 + 캐시 값
  const Q = (col: string) => `'질문지'!$${col}$2:$${col}$${last}`
  const scored = rows.filter((r) => r.group === 'cohort' || r.group === 'own')
  const named = rows.filter((r) => r.group === 'named')
  const hitsOf = (rs: QuestionSheetRow[]) => rs.reduce((t, r) => t + engines.filter((e) => r.mention[e] === 'O').length, 0)
  put([{ v: '질문지에서 다시 센 값 (수식 · 엔진 단위)', s: 'section' }])
  const r0 = s.length + 1
  const scoredFormula = `COUNTIF(${Q('C')},"${GROUP_LABEL.cohort}")+COUNTIF(${Q('C')},"${GROUP_LABEL.own}")`
  put([{ v: '점수에 세는 질문 수 (①+②)', s: 'label' }, { v: scored.length, f: scoredFormula, s: 'int' }])
  put([{ v: `응답 칸 수 (× 엔진 ${engines.length})`, s: 'label' }, { v: scored.length * engines.length, f: `B${r0}*${engines.length}`, s: 'int' }])
  const hitScored = hitsOf(scored)
  const L = countName
  put([
    { v: '언급된 칸 (①+②)', s: 'label' },
    { v: hitScored, f: `SUMPRODUCT(((${Q('C')}="${GROUP_LABEL.cohort}")+(${Q('C')}="${GROUP_LABEL.own}"))*${Q(L)})`, s: 'int' },
  ])
  put([
    { v: '언급률 (다시 셈)', s: 'label' },
    { v: scored.length && engines.length ? hitScored / (scored.length * engines.length) : 0, f: `IFERROR(B${r0 + 2}/B${r0 + 1},0)`, s: 'pct' },
    { v: (repeats ?? 1) > 1 ? '반복이 2회 이상이라 앱 언급률(응답 단위)과 다를 수 있습니다' : '되물음 칸은 언급 없음으로 셉니다', s: 'note' },
  ])
  put([{ v: '이름 넣은 질문에서 언급된 칸 (③)', s: 'label' }, { v: hitsOf(named), f: `SUMPRODUCT((${Q('C')}="${GROUP_LABEL.named}")*${Q(L)})`, s: 'int' }])
  put([])

  put([{ v: '구성: 묶음 × 단계 (질문 수)', s: 'section' }])
  put(['묶음', '탐색', '비교', '결정', '합계'].map((h): XlsxCell => ({ v: h, s: 'head' })))
  const groups = (Object.keys(GROUP_LABEL) as (keyof typeof GROUP_LABEL)[]).filter((g) => g !== 'probe' || rows.some((r) => r.group === 'probe'))
  const gStart = s.length + 1
  const stageNames = ['탐색', '비교', '결정'] as const
  const stageCount = (g: keyof typeof GROUP_LABEL, name: string) =>
    rows.filter((r) => r.group === g && STAGE_LABEL[stageOf(r.q).stage] + (stageOf(r.q).inferred ? '(추정)' : '') === name).length
  groups.forEach((g, i) => {
    const rn = gStart + i
    put([
      { v: GROUP_LABEL[g], s: 'wrap' },
      ...stageNames.map((name): XlsxCell => ({
        v: stageCount(g, name),
        f: `COUNTIFS(${Q('C')},$A${rn},${Q('E')},"${name}")`,
        s: 'int',
      })),
      { v: rows.filter((r) => r.group === g && !stageOf(r.q).inferred).length, f: `SUM(B${rn}:D${rn})`, s: 'int' },
    ])
  })
  const gEnd = gStart + groups.length - 1
  put([
    { v: '합계', s: 'totalLabel' },
    ...['B', 'C', 'D', 'E'].map((c, j): XlsxCell => ({
      v: j < 3 ? groups.reduce((t, g) => t + stageCount(g, stageNames[j]), 0) : rows.filter((r) => groups.includes(r.group) && !stageOf(r.q).inferred).length,
      f: `SUM(${c}${gStart}:${c}${gEnd})`,
      s: 'totalInt',
    })),
  ])
  const inferred = rows.filter((r) => stageOf(r.q).inferred).length
  if (inferred) put([{ v: `단계 기록이 없는 옛 질문 ${inferred}개는 문장으로 추정해 「(추정)」을 붙였고 이 표에서는 빠집니다.`, s: 'note' }])
  put([])

  const merges: string[] = []
  if (input.peers.length) {
    put([{ v: `같은 주 비교 그룹 (${input.industry} · ${input.region})`, s: 'section' }])
    put(['브랜드', 'Brand AEO Score', '언급률'].map((h): XlsxCell => ({ v: h, s: 'head' })))
    for (const p of input.peers) {
      put(p.self
        ? [{ v: `${p.brandName} (우리)`, s: 'totalLabel' }, { v: p.aeoScore, s: 'totalInt' }, { v: p.mentionRate, s: 'totalPct' }]
        : [{ v: p.brandName, s: 'wrap' }, { v: p.aeoScore, s: 'int' }, { v: p.mentionRate, s: 'pct' }])
    }
    put([])
  }

  const notes = [
    `출처: Web4AI Brand AEO 앱 저장 데이터(${input.weekOf} 판정 기록 · 스코어카드 · 질문지 ${input.bank.version}), 내려받은 시각 ${utc(input.createdIso)}.`,
    `묶음: ① 코호트 공통(같은 업종 · 지역 브랜드가 함께 받는 질문) · ② 브랜드 전용 이름 없는 질문 · ③ 이름 넣은 질문(점수 미포함)${rows.some((r) => r.group === 'probe') ? ' · ④ 실증 질문(점수 미포함)' : ''}. 점수는 ①+②만 셉니다.`,
    '엔진 칸: 한 번이라도 언급되면 O, 답했는데 언급이 없으면 X, 모두 되물었으면 「되물음」, 응답이 없으면 빈칸. 순위 \'-\'는 순위가 매겨지지 않은 응답입니다.',
    '단계: 탐색(learn) · 비교(consider) · 결정(decide).',
  ]
  for (const t of notes) {
    const rn = s.length + 1
    put([{ v: t, s: 'note' }])
    merges.push(`A${rn}:F${rn}`)
  }
  const rowHeights: Record<number, number> = {}
  merges.forEach((m) => {
    rowHeights[Number(m.match(/\d+/)![0])] = 28
  })

  const summary: XlsxSheet = { name: '요약', rows: s, cols: [34, 18, 16, 16, 16, 16], merges, rowHeights }
  return [summary, questionSheet]
}
