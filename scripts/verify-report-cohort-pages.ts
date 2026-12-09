/**
 * 정기진단 보고서 앞 다섯 쪽(src/lib/reportCohortPages.ts)을 확인한다. 네트워크 · LLM 없음, 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: 묶음 나누기(공통 = cohortShared, 전용 = 이 브랜드 자신의 이름 없는 질문 — 경쟁사는 문장으로 맞춤, 띄어쓰기 · 대소문자 무시) ·
 * 경쟁사 자신의 전용 질문은 어느 묶음에도 안 넣음 · 전용 질문을 받지 않은 경쟁사는 확인 불가(null) · 실증 질문 제외 · 엔진별 · 평균 순위 ·
 * 1순위 답 · 자사 인용 · 이름 넣은 질문 · 공동 순위 · 표지 · 한눈에 · 묶음 쪽 문장 · 주제 칩(불림 · 대신 불린 곳 · 아무도) · 공통 표시가
 * 없는 질문지 · 한 번도 안 불린 브랜드 · 쪽을 만들지 않는 경우(비교 그룹 1곳 · 이 브랜드 기록 없음).
 *
 * 실행: npx tsx scripts/verify-report-cohort-pages.ts
 */
import {
  buildCohortPages,
  coverText,
  defaultCoverTitle,
  groupPageText,
  reportWeekLabel,
  summaryText,
  type PageInput,
} from '../src/lib/reportCohortPages'
import type { CohortRow } from '../src/lib/reviewReport'
import type { WeeklyScorecard } from '../src/prompts/b8-report'
import type { QuestionBank, QuestionRepeatAnalysis } from '../src/lib/types'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)

type Q = QuestionBank['questions'][number] & { cohortShared?: boolean; examFrom?: string }
const q = (questionId: string, text: string, extra: Partial<Q> = {}): Q => ({
  questionId,
  text,
  category: 'category-agnostic',
  industry: '여행',
  region: '서울',
  containsBrandName: false,
  version: 'v1',
  ...extra,
})
const bank = (questions: Q[]): QuestionBank => ({ version: 'v1', generatedAt: '2026-12-01', questions })

/** 응답 하나 — mentioned · rank · owned만 의미 있다. */
const a = (questionId: string, engine: 'openai' | 'gemini', mentioned: boolean, brandRank: number | null = null, owned = false): QuestionRepeatAnalysis =>
  ({
    questionId,
    engine,
    callIndex: 1,
    mentioned,
    mentionSentences: [],
    competitorMentions: [],
    shareOfMention: 0,
    citations: [],
    topRecommendation: null,
    brandRank: mentioned ? brandRank : null,
    factualityClaims: [],
    factualitySupported: 0,
    factualityContradicted: 0,
    brandOwnedCitation: owned,
  }) as QuestionRepeatAnalysis

const card = {
  tenantId: 'self',
  brandName: '가나호텔',
  weekOf: '2026-W50',
  industry: '서울 호텔',
  region: '서울',
  enginesUsed: ['openai', 'gemini'],
  questionBankVersion: 'v1',
  repeatsPerQuestion: 1,
} as unknown as WeeklyScorecard

const row = (tenantId: string, brandName: string, score: number, position: number, extra: Partial<CohortRow> = {}): CohortRow => ({
  tenantId,
  brandName,
  isSelf: tenantId === 'self',
  score,
  position,
  tied: false,
  mentionRate: 0,
  ownedRate: 0,
  avgRank: null,
  rankedResponses: null,
  sameQuestions: true,
  questionMatch: null,
  basisWeekOf: null,
  loaded: true,
  ...extra,
})

// 질문지 — 이 브랜드: 공통 2(주제 숙소 · 교통) · 전용 2(주제 야경 · 맛집) · 이름 넣은 1 · 실증 1.
const selfBank = bank([
  q('s-c1', 'Where to stay in Seoul?', { cohortShared: true, topic: '숙소' }),
  q('s-c2', 'How to get around Seoul?', { cohortShared: true, topic: '교통' }),
  q('s-d1', 'Best hotel with a night view', { topic: '야경' }),
  q('s-d2', 'Hotel near good local food', { topic: '맛집' }),
  q('s-n1', '가나호텔 가격은?', { category: 'price-spec', containsBrandName: true }),
  q('s-p1', 'Probe question', { probe: true }),
])
// 경쟁사 b: 공통 2 · 넘겨받은 전용 2(띄어쓰기 · 대소문자만 다름) · 자기 전용 1(어느 묶음에도 안 들어가야 함).
const bBank = bank([
  q('b-c1', 'Where to stay in Seoul?', { cohortShared: true, topic: '숙소' }),
  q('b-c2', 'How to get around Seoul?', { cohortShared: true, topic: '교통' }),
  q('b-d1', 'best hotel  with a NIGHT view', { examFrom: 'self', topic: '야경' }),
  q('b-d2', 'Hotel near good local food', { examFrom: 'self', topic: '맛집' }),
  q('b-own', 'Only b asks this', { topic: '기타' }),
])
// 경쟁사 c: 공통만(전용을 넘겨받지 않음).
const cBank = bank([
  q('c-c1', 'Where to stay in Seoul?', { cohortShared: true, topic: '숙소' }),
  q('c-c2', 'How to get around Seoul?', { cohortShared: true, topic: '교통' }),
])

const selfAnalyses = [
  // 공통: openai만 c1에서 2위로 불림 → 1/4
  a('s-c1', 'openai', true, 2),
  a('s-c1', 'gemini', false),
  a('s-c2', 'openai', false),
  a('s-c2', 'gemini', false),
  // 전용: 3/4, 1위 2번, 자사 인용 openai 하나
  a('s-d1', 'openai', true, 1, true),
  a('s-d1', 'gemini', true, 1),
  a('s-d2', 'openai', true, 3),
  a('s-d2', 'gemini', false),
  // 이름 넣은: 2응답 중 자사 인용 2
  a('s-n1', 'openai', true, null, true),
  a('s-n1', 'gemini', true, null, true),
  // 실증: 세지 않아야 함
  a('s-p1', 'openai', true, 1, true),
  a('s-p1', 'gemini', true, 1, true),
]
const bAnalyses = [
  a('b-c1', 'openai', true, 1, true),
  a('b-c1', 'gemini', false),
  a('b-c2', 'openai', false),
  a('b-c2', 'gemini', false),
  a('b-d1', 'openai', false),
  a('b-d1', 'gemini', false),
  a('b-d2', 'openai', true, 1),
  a('b-d2', 'gemini', false),
  a('b-own', 'openai', true, 1),
  a('b-own', 'gemini', true, 1),
]
const cAnalyses = [a('c-c1', 'openai', false), a('c-c1', 'gemini', false), a('c-c2', 'openai', true, 4), a('c-c2', 'gemini', true, 2)]

const base: PageInput = {
  card,
  cohort: [row('self', '가나호텔', 40, 1), row('b', '다라호텔', 30, 2), row('c', '마바호텔', 20, 3)],
  banks: { self: selfBank, b: bBank, c: cBank },
  analyses: { self: selfAnalyses, b: bAnalyses, c: cAnalyses },
  tenants: [
    { tenantId: 'self', aliases: ['가나호텔', 'Gana Hotel'], ownedDomains: ['gana.example'] },
    { tenantId: 'b', aliases: ['다라호텔'], ownedDomains: ['dara.example'] },
  ],
}

const pages = buildCohortPages(base)
check('쪽 데이터가 만들어짐', pages !== null)
if (pages) {
  const by = Object.fromEntries(pages.brands.map((b) => [b.tenantId, b]))
  // 묶음 정의
  eq('공통 질문 수', pages.groups.common?.questions, 2)
  eq('전용 질문 수', pages.groups.dedicated?.questions, 2)
  eq('공통 라벨', pages.groups.common?.label, '공통 질문')
  eq('공통 주제', pages.groups.common?.topics, ['숙소', '교통'])
  // 이 브랜드
  const s = by.self
  eq('이 브랜드 공통 1/4', [s.groups.common?.mentioned, s.groups.common?.responses], [1, 4])
  eq('이 브랜드 전용 3/4', [s.groups.dedicated?.mentioned, s.groups.dedicated?.responses], [3, 4])
  eq('이 브랜드 이름 없는 4/8 · 실증 제외', [s.unnamed?.mentioned, s.unnamed?.responses, s.unnamed?.questions], [4, 8, 4])
  eq('전용 엔진별', s.groups.dedicated?.byEngine, { openai: 2, gemini: 1 })
  eq('전용 평균 순위 (1+1+3)/3', s.groups.dedicated?.avgRank?.toFixed(3), (5 / 3).toFixed(3))
  eq('전용 1순위 답', s.groups.dedicated?.firstRank, 2)
  eq('전용 자사 인용', s.groups.dedicated?.owned, 1)
  eq('이름 넣은 질문', pages.named, { questions: 1, responses: 2, owned: 2 })
  eq('불린 답 중 자사 인용', [pages.ownedInMentioned.mentioned, pages.ownedInMentioned.owned], [4, 1])
  eq('엔진별 자사 인용', pages.ownedInMentioned.byEngine, { openai: { mentioned: 3, owned: 1 }, gemini: { mentioned: 1, owned: 0 } })
  eq('공식 사이트 · 별칭', [s.ownedDomains, s.aliases], [['gana.example'], ['가나호텔', 'Gana Hotel']])
  // 경쟁사 b — 넘겨받은 전용은 문장으로 맞춤, 자기 전용은 뺌
  eq('b 공통 1/4', [by.b.groups.common?.mentioned, by.b.groups.common?.responses], [1, 4])
  eq('b 전용 1/4(띄어쓰기 · 대소문자 무시로 맞춤)', [by.b.groups.dedicated?.mentioned, by.b.groups.dedicated?.responses], [1, 4])
  eq('b 자기 전용 질문은 셈에서 뺌', by.b.unnamed?.responses, 8)
  eq('b 공통 자사 인용', by.b.groups.common?.owned, 1)
  // 경쟁사 c — 전용을 받지 않았으면 null(0이 아님)
  eq('c 전용 확인 불가', by.c.groups.dedicated, null)
  eq('c 이름 없는 질문 전체는 확인 불가(전용을 안 받아 분모가 다름)', by.c.unnamed, null)
  eq('c 공통은 그대로', [by.c.groups.common?.mentioned, by.c.groups.common?.responses], [2, 4])
  eq('목록에 없는 경쟁사 사이트는 빈 칸', by.c.ownedDomains, [])

  // 표지
  const cover = coverText(pages)
  eq('표지 결론(전체를 받은 2곳 중)', cover.verdict, '이름 없는 질문에서 2곳 중 1위')
  eq('표지 배지', cover.badges.map((b) => [b.text, b.tone]), [
    ['1위 / 2곳', 'good'],
    ['공통 질문 공동 2위', 'warn'],
    ['전용 질문 1위', 'good'],
  ])
  eq('표지 칸 1', [cover.kpis[0].value, cover.kpis[0].small, cover.kpis[0].badge], ['4/8', '50%', '1위 · 2위 다라호텔 2'])
  eq('표지 칸 2 — 공통 질문(c 2/4가 1위)', [cover.kpis[1].label, cover.kpis[1].value, cover.kpis[1].badge], ['공통 질문 언급 (2문항)', '25%', '공동 2위 · 1위 마바호텔 50%'])
  eq('표지 칸 3 — 자사 인용', [cover.kpis[2].value, cover.kpis[2].badge], ['1/4', '이름 넣은 질문은 2/2'])
  check('표지 칸 3 설명에 도메인', cover.kpis[2].note.includes('gana.example'))

  // 한눈에
  const sum = summaryText(pages)
  eq('한눈에 제목', sum.title, '이름 없는 질문 2곳 중 1위 — 공통 질문 공동 2위 · 전용 질문 1위')
  eq('카드 순서', sum.cards.map((c) => c.tone), ['lead', 'lag', 'gap'])
  eq('앞선 곳 = 전용', sum.cards[0].lines[0], '전용 질문 2문항에서 3/4(75%) — 다른 1곳은 많아야 1번.')
  eq('뒤진 곳 = 공통', sum.cards[1].lines[0], '공통 질문 2문항에서 1/4(25%) — 공동 2위 · 1위 마바호텔 50%.')
  eq('비어 있는 곳 — 엔진 0 밝힘', sum.cards[2].lines, [
    '이름 없는 질문에서 불린 답 4개 중 자사 사이트를 출처로 단 답은 1개입니다(Gemini 0).',
    '이름을 넣어 물으면 2답 중 2답이 자사 사이트를 답니다.',
  ])

  // 묶음 쪽
  eq('공통 쪽 제목', groupPageText(pages, 'common').title, '공통 질문 2문항 — 마바호텔 50%, 가나호텔 25%')
  eq('전용 쪽 제목', groupPageText(pages, 'dedicated').title, '전용 질문 2문항 — 가나호텔 3/4, 나머지는 많아야 1')
  eq('전용 쪽 곳 수(c 제외)', groupPageText(pages, 'dedicated').lines[0], '가나호텔: 3/4(75%) · 2곳 중 1위.')

  // 주제 칩
  eq('공통 주제 칩', pages.topics.common, [
    { topic: '숙소', hit: true, instead: null },
    { topic: '교통', hit: false, instead: '마바호텔' },
  ])
  eq('전용 주제 칩', pages.topics.dedicated, [
    { topic: '야경', hit: true, instead: null },
    { topic: '맛집', hit: true, instead: null },
  ])
}

// 표지 제목 자동 제안
eq('표지 제목 — 한국어', defaultCoverTitle(card), '서울 호텔 질문 — AI는 가나호텔부터 꺼내는가')
eq('표지 제목 — 영어 질문', defaultCoverTitle({ brandName: 'Visit X', industry: '유럽 도시', region: '유럽 (영어 질문)' }), '영어로 묻는 유럽 도시 질문 — AI는 Visit X부터 꺼내는가')

// 공통 표시가 없는 질문지 — 이름 없는 질문 전체가 한 묶음, 전용 쪽 없음
{
  const plain = (b: QuestionBank): QuestionBank => ({ ...b, questions: b.questions.map((x) => ({ ...x, cohortShared: undefined, examFrom: undefined })) })
  const p2 = buildCohortPages({
    ...base,
    banks: { self: plain(bank(selfBank.questions.slice(0, 2) as Q[])), b: plain(bank(bBank.questions.slice(0, 2) as Q[])), c: cBank },
  })
  eq('공통 표시 없음 — 전용 null', p2?.groups.dedicated ?? null, null)
  eq('공통 표시 없음 — 라벨', p2?.groups.common?.label, '이름 없는 질문')
  eq('공통 표시 없음 — 표지 칸 2는 평균 추천 순위', p2 ? coverText(p2).kpis[1].label : null, '평균 추천 순위')
  eq('공통 표시 없음 — 배지 하나', p2 ? coverText(p2).badges.length : null, 1)
}

// 한 번도 안 불린 브랜드 — 「앞선 곳」 없이 뒤진 곳 · 비어 있는 곳
{
  const zero = selfAnalyses.map((x) => ({ ...x, mentioned: false, brandRank: null, brandOwnedCitation: false }))
  const plainSelf = bank(selfBank.questions.map((x) => ({ ...x, cohortShared: undefined })) as Q[])
  const p3 = buildCohortPages({ ...base, banks: { ...base.banks, self: plainSelf }, analyses: { ...base.analyses, self: zero } })
  const sum = p3 ? summaryText(p3) : null
  eq('안 불림 — 카드', sum?.cards.map((c) => c.tone), ['lag', 'gap'])
  eq('안 불림 — 자사 인용 문장', sum?.cards[1].lines[0], '이름 없는 질문에서 불린 답이 없어 자사 인용을 볼 수 없습니다.')
}

// 쪽을 만들지 않는 경우
eq('비교 그룹 1곳이면 null', buildCohortPages({ ...base, cohort: [row('self', '가나호텔', 40, 1), row('b', '다라호텔', 30, 2, { loaded: false })] }), null)
eq('이 브랜드 판정 기록 없으면 null', buildCohortPages({ ...base, analyses: { ...base.analyses, self: null } }), null)
eq('이 브랜드 질문지 없으면 null', buildCohortPages({ ...base, banks: { ...base.banks, self: null } }), null)
{
  const p4 = buildCohortPages({ ...base, analyses: { ...base.analyses, c: null } })
  eq('경쟁사 기록 못 읽음 — 그 곳은 null', p4?.brands.find((b) => b.tenantId === 'c')?.unnamed ?? null, null)
}

// 직전 측정 — 조건이 같으면 묶음 문장으로 센다(질문지 판은 달라도 됨), 조건이 다르거나 문장이 빠지면 null
{
  const cond = { enginesUsed: ['openai', 'gemini'], judgeEngine: 'claude', judgeModel: 'm1', modelsUsed: null, questionBankVersion: 'v1', repeatsPerQuestion: 1 }
  const run = (weekOf: string, c: typeof cond, answers: [string, string, 0 | 1][]) => ({ weekOf, runId: 'r', at: '2026-12-08T11:43:00.000Z', conditions: c, answers })
  // 직전 회차는 v0 질문지 — 공통 2문장은 같고(id는 다름), 전용은 한 문장만 같다.
  const v0 = bank([
    q('o-c1', 'Where to stay in Seoul?', { cohortShared: true }),
    q('o-c2', 'How to get around Seoul?', { cohortShared: true }),
    q('o-d1', 'Best hotel with a night view'),
    q('o-dx', 'An old question that was replaced'),
  ])
  const prevAnswers: [string, string, 0 | 1][] = [
    ['o-c1', 'openai', 1], ['o-c1', 'gemini', 1], ['o-c2', 'openai', 0], ['o-c2', 'gemini', 0],
    ['o-d1', 'openai', 1], ['o-d1', 'gemini', 0], ['o-dx', 'openai', 1], ['o-dx', 'gemini', 1],
  ]
  const prevSelf = { current: run('2026-W50', cond, []), previous: run('2026-W50', { ...cond, questionBankVersion: 'v0' }, prevAnswers), bank: v0 }
  const p5 = buildCohortPages({ ...base, previous: { self: prevSelf, b: null } })!
  eq('직전 — 공통 2/4(판이 달라도 문장이 같음)', p5.self.prev.common, { mentioned: 2, responses: 4 })
  eq('직전 — 전용은 문장이 빠져 null', p5.self.prev.dedicated, null)
  eq('직전 — 기록 없는 경쟁사 null', p5.brands.find((x) => x.tenantId === 'b')!.prev.common, null)
  eq('직전 — 머리 정보', p5.prevRun, { at: '2026-12-08T11:43:00.000Z', weekOf: '2026-W50', bankVersion: 'v0' })
  eq('직전 — 견주기 문장', groupPageText(p5, 'common').lines.at(-1), '직전 측정과 견주면 — 가나호텔 2 → 1답.')
  const p6 = buildCohortPages({ ...base, previous: { self: { ...prevSelf, previous: { ...prevSelf.previous, conditions: { ...prevSelf.previous.conditions, judgeModel: 'm2' } } } } })!
  eq('직전 — 판정 모델이 다르면 null', p6.self.prev.common, null)
  eq('직전 — 견줄 수 없으면 머리 정보 없음', p6.prevRun, null)
  const p7 = buildCohortPages({ ...base, previous: { self: { ...prevSelf, previous: { ...prevSelf.previous, conditions: { ...prevSelf.previous.conditions, enginesUsed: ['openai'] } } } } })!
  eq('직전 — 엔진이 다르면 null', p7.self.prev.common, null)
  eq('직전 — 질문지를 못 읽으면 null', buildCohortPages({ ...base, previous: { self: { ...prevSelf, bank: null } } })!.self.prev.common, null)
  eq('직전 — 없으면 견주기 문장 없음', groupPageText(pages!, 'common').lines.some((l) => l.startsWith('직전')), false)
}

// 영문판 — 같은 숫자, 영어 문장. 브랜드 이름이 영어면 문장에 한글이 하나도 없어야 한다. 주제 대신 질문 문장(안 불린 질문 · 대신 불린 곳).
{
  const enInput: PageInput = {
    ...base,
    card: { ...card, brandName: 'Gana Hotel' } as WeeklyScorecard,
    cohort: [row('self', 'Gana Hotel', 40, 1), row('b', 'Dara Hotel', 30, 2), row('c', 'Maba Hotel', 20, 3)],
  }
  const pe = buildCohortPages(enInput)!
  const hangul = /[가-힣]/
  const texts = [
    ...Object.values(coverText(pe, 'en')).flatMap((v) => (Array.isArray(v) ? v.flatMap((x) => Object.values(x)) : [v])),
    summaryText(pe, 'en').title,
    ...summaryText(pe, 'en').cards.flatMap((c) => [c.title, ...c.lines]),
    ...(['common', 'dedicated'] as const).flatMap((k) => [groupPageText(pe, k, 'en').title, ...groupPageText(pe, k, 'en').lines]),
    defaultCoverTitle(enInput.card, 'en'),
  ].filter((x): x is string => typeof x === 'string')
  eq('영문 — 한글 없음', texts.filter((t) => hangul.test(t)), [])
  eq('영문 — 표지 판정', coverText(pe, 'en').verdict, '#1 of 2 on unbranded questions')
  eq('영문 — 숫자는 한국어판과 같음', coverText(pe, 'en').kpis.map((k) => k.value), coverText(pe).kpis.map((k) => k.value))
  eq('영문 — 묶음 쪽 첫 줄', groupPageText(pe, 'dedicated', 'en').lines[0], 'Gana Hotel: 3/4 (75%) · #1 of 2.')
  eq('영문 — 표지 제목', defaultCoverTitle(enInput.card, 'en'), 'Asked without a brand name, does AI bring up Gana Hotel first?')
  eq('영문 — 공통 질문 문장 칩', pe.questions.common, [
    { text: 'Where to stay in Seoul?', hit: true, instead: null, insteadCount: 0 },
    { text: 'How to get around Seoul?', hit: false, instead: 'Maba Hotel', insteadCount: 2 },
  ])
  eq('영문 — 묶음 예시 문장', pe.groups.common!.examples, ['Where to stay in Seoul?', 'How to get around Seoul?'])
  eq('영문 — 주차', reportWeekLabel('2026-W05', 'en'), '2026 W5')
  eq('한국어 — 주차', reportWeekLabel('2026-W05'), '2026년 5주차')
}

console.log(failed ? `실패 ${failed}건 / 통과 ${passed}건` : `모두 통과 (${passed}건)`)
if (failed) process.exit(1)
