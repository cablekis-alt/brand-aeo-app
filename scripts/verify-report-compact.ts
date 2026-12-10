/**
 * 정기진단 보고서 압축판 본문 다섯 쪽(src/lib/reportCompact.ts)을 확인한다. 네트워크 · LLM 없음, 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: 요약 제목(맞춤 질문이 앞설 때 · 모두가 받는 질문이 앞설 때 · 전용 질문 없음) · 숫자 칸 4개 · 할 일 규칙(순서 · 최대 3개 ·
 * 경쟁사가 가져간 주제 · 아무도 못 가진 주제 · 틀린 답 · 자사 인용 0 엔진 · 맞춤 질문으로 채우기) · 주제 세 묶음 · 놓친 질문 순서 ·
 * 출처 자사 줄과 빠진 엔진 · 올린 글 셈 · 틀린 답 묶기와 원문 확인 전 숨김 · 영문판.
 *
 * 실행: npx tsx scripts/verify-report-compact.ts
 */
import type { CohortPages, GroupStat, PageBrand } from '../src/lib/reportCohortPages'
import {
  claimGroups,
  compactPositionTitle,
  compactRisks,
  compactSources,
  compactSummary,
  compactTodos,
  compactTopicsTitle,
  missedQuestions,
  postCounts,
  topicSplit,
  zeroOwnedEngines,
  type CompactInput,
} from '../src/lib/reportCompact'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}
const eq = (name: string, got: unknown, want: unknown) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)

const engines = ['openai', 'gemini', 'perplexity']
const st = (mentioned: number, responses: number, extra: Partial<GroupStat> = {}): GroupStat => ({
  questions: responses / 3,
  responses,
  mentioned,
  byEngine: { openai: 0, gemini: 0, perplexity: 0 },
  avgRank: mentioned ? 1.5 : null,
  firstRank: 0,
  owned: 0,
  ...extra,
})
const brand = (
  id: string,
  name: string,
  score: number,
  position: number,
  common: GroupStat,
  dedicated: GroupStat | null,
  extra: Partial<PageBrand> = {},
): PageBrand => ({
  tenantId: id,
  brandName: name,
  isSelf: id === 'self',
  score,
  position,
  tied: false,
  loaded: true,
  groups: { common, dedicated },
  unnamed: dedicated ? st(common.mentioned + dedicated.mentioned, common.responses + dedicated.responses) : common,
  ownedDomains: [],
  aliases: [],
  prev: { common: null, dedicated: null },
  ...extra,
})

function pagesOf(opts: { dedicated?: boolean; zeroGemini?: boolean; topicsNobody?: boolean } = {}): CohortPages {
  const ded = opts.dedicated !== false
  const self = brand('self', '가나투어', 33, 2, st(1, 66), ded ? st(14, 78, { firstRank: 11 }) : null, {
    ownedDomains: ['ganatour.kr', 'blog.naver.com/ganatour'],
    prev: { common: { mentioned: 2, responses: 66 }, dedicated: { mentioned: 13, responses: 78 } },
  })
  const lead = brand('lead', '다라시청', 42, 1, st(26, 66), ded ? st(29, 78) : null)
  const third = brand('third', '마바관광', 24, 3, st(9, 66), ded ? st(5, 78) : null)
  return {
    engines,
    brands: [lead, self, third],
    self,
    groups: {
      common: { key: 'common', label: '공통 질문', labelEn: 'Shared questions', questions: 22, topics: [], examples: [] },
      dedicated: ded ? { key: 'dedicated', label: '전용 질문', labelEn: 'Dedicated questions', questions: 26, topics: [], examples: [] } : null,
    },
    named: { questions: 14, responses: 42, owned: 38 },
    ownedInMentioned: {
      mentioned: 15,
      owned: opts.zeroGemini === false ? 15 : 12,
      byEngine: {
        openai: { mentioned: 7, owned: 7 },
        gemini: { mentioned: 3, owned: opts.zeroGemini === false ? 3 : 0 },
        perplexity: { mentioned: 5, owned: 5 },
      },
    },
    topics: {
      common: [
        { topic: '정보 채널', hit: true, instead: null },
        { topic: '여행 준비', hit: false, instead: '다라시청' },
        { topic: '숙박', hit: false, instead: '다라시청' },
        ...(opts.topicsNobody === false ? [] : [{ topic: '먹거리', hit: false, instead: null }]),
      ],
      dedicated: ded
        ? [
            { topic: 'AI 코스', hit: true, instead: null },
            { topic: '꽃구경', hit: false, instead: '마바관광' },
            { topic: '야경', hit: false, instead: null },
          ]
        : [],
    },
    questions: {
      common: [
        { text: '정보 사이트 추천', hit: true, instead: null, insteadCount: 0 },
        { text: '여행 준비 어디서', hit: false, instead: '다라시청', insteadCount: 3 },
        { text: '숙박 어디', hit: false, instead: '다라시청', insteadCount: 5 },
        { text: '먹거리', hit: false, instead: null, insteadCount: 0 },
      ],
      dedicated: ded ? [{ text: '꽃구경 명소', hit: false, instead: '마바관광', insteadCount: 2 }] : [],
    },
    prevRun: { at: '2026-12-08T03:48:00Z', weekOf: '2026-W50', bankVersion: 'v8' },
  }
}

const claims = [
  { question: 'q1', engine: 'gemini', said: '6개 권역', registered: '권역 5곳' },
  { question: 'q2', engine: 'perplexity', said: '근대거리 포함 6개', registered: '권역 5곳' },
  { question: 'q3', engine: 'gemini', said: '숙소', registered: '여행 정보 사이트' },
]

function input(pages: CohortPages, extra: Partial<CompactInput> = {}): CompactInput {
  return {
    pages,
    score: { value: 33, delta: 0, average: 33.6, runs: 5 },
    contradicted: claims,
    hallucinations: 3,
    factsReviewed: true,
    sources: [
      { domain: 'city.go.kr', count: 288, engines: ['gemini', 'openai', 'perplexity'] },
      { domain: 'www.ganatour.kr', count: 83, engines: ['openai', 'perplexity'] },
      { domain: 'blog.naver.com', count: 69, engines: ['perplexity'] },
    ],
    citations: { total: 1513, owned: 298 },
    posts: { tiers: ['repeated', 'repeated', 'once', 'none', 'none', 'none'], repeated: [] },
    trend: [],
    ...extra,
  }
}

// ── 요약
{
  const p = pagesOf()
  const s = compactSummary(input(p))
  eq('제목 · 맞춤 질문이 앞섬', s.title, '비교 그룹 3곳 중 2위 — 맞춤 질문은 2위지만, 모두가 받는 질문 22개에서는 3위입니다')
  eq('숫자 칸 4개', s.tiles.length, 4)
  eq('점수 칸', [s.tiles[0]!.value, s.tiles[0]!.small, s.tiles[0]!.note], ['33', '점 · 2위', '최근 5번 평균 33.6 · 직전 보합'])
  eq('먼저 꺼낸 답 칸', [s.tiles[1]!.value, s.tiles[1]!.small, s.tiles[1]!.note], ['10%', '15/144', '2위 · 1위 다라시청 38%'])
  eq('같은 질문 칸', [s.tiles[2]!.label, s.tiles[2]!.value, s.tiles[2]!.note], ['같은 질문 22개로 겨룬 결과', '2%', '3곳 중 3위 · 직전 2답'])
  eq('자사 근거 칸 · 0 엔진', [s.tiles[3]!.value, s.tiles[3]!.note], ['80%', 'Gemini 0'])
  eq('lede', s.lede, 'ChatGPT · Gemini · Perplexity에 브랜드 이름 없이 48개 질문을 물었습니다. 1위는 다라시청입니다.')
  eq(
    '세 줄 꼬리표',
    s.lines.map((l) => l.tag),
    ['앞선 곳', '뒤진 곳', '비어 있는 곳'],
  )
  check('뒤진 줄은 경쟁사가 가져간 주제', s.lines[1]!.text.includes('여행 준비 · 숙박 → 다라시청'), s.lines[1]!.text)
  check('비어 있는 줄은 0 엔진', s.lines[2]!.text.startsWith('Gemini:'), s.lines[2]!.text)
}
{
  // 모두가 받는 질문이 더 앞설 때 — 다른 제목
  const p = pagesOf()
  p.self.groups.dedicated = st(2, 78)
  p.brands = p.brands.map((b) => (b.isSelf ? p.self : b))
  p.brands[2]!.groups.dedicated = st(30, 78)
  p.self.groups.common = st(30, 66)
  const s = compactSummary(input(p))
  check('제목 · 모두가 받는 질문이 앞섬', s.title.includes('모두가 받는 질문 22개에서 1위, 맞춤 질문은 3위'), s.title)
}
{
  const p = pagesOf({ dedicated: false })
  const s = compactSummary(input(p))
  eq('전용 질문 없음 · 제목', s.title, '비교 그룹 3곳 중 2위 — 이름 없는 질문 22개에서 2%')
  eq('전용 질문 없음 · 셋째 칸은 순위', s.tiles[2]!.label, '불릴 때 평균 순위')
  eq('전용 질문 없음 · 위치 제목', compactPositionTitle(p), '이름 없는 질문에서 가장 많이 불린 곳 — 다라시청 39%')
}

// ── 할 일
{
  const todos = compactTodos(input(pagesOf()))
  eq('할 일 3개', todos.length, 3)
  check('1 · 경쟁사가 가져간 주제', todos[0]!.title === '「여행 준비 · 숙박」 질문에 답이 되는 글 — 주제마다 한 편', todos[0]!.title)
  check('1 · 아무도 못 가진 주제 함께', todos[0]!.detail.includes('아무도 못 가진 주제(먹거리 · 야경)'), todos[0]!.detail)
  check('2 · 틀린 답', todos[1]!.title.startsWith('틀린 답 3건 원문 확인'), todos[1]!.title)
  check('2 · 가장 많이 틀린 것', todos[1]!.detail.includes('“6개 권역” — 등록: “권역 5곳”'), todos[1]!.detail)
  eq('3 · 0 엔진 → 구글 색인', todos[2]!.title, 'ganatour.kr 구글 색인 확인')
  check('3 · 셈', todos[2]!.detail.includes('Gemini 0/3'), todos[2]!.detail)
}
{
  // 틀린 답 없음 · 0 엔진 없음 → 맞춤 질문 놓친 주제로 채움
  const todos = compactTodos(input(pagesOf({ zeroGemini: false }), { hallucinations: 0, contradicted: [] }))
  eq('채우기 · 2개', todos.length, 2)
  check('채우기 · 맞춤 질문', todos[1]!.title === '맞춤 질문 놓친 주제 「꽃구경」에 답이 되는 글', todos[1]!.title)
}
{
  const p = pagesOf()
  p.topics.common = p.topics.common.map((t) => ({ ...t, hit: true, instead: null }))
  const todos = compactTodos(input(p, { hallucinations: 0, contradicted: [] }))
  check('공통 주제 다 불림 → 첫 할 일은 0 엔진', todos[0]!.title.includes('구글 색인'), todos[0]?.title)
}
{
  const todos = compactTodos(input(pagesOf()), 'en')
  check(
    '영문 · 질문 수로',
    todos[0]!.title === 'Publish pages that answer the 2 shared questions where competitors were mentioned instead',
    todos[0]!.title,
  )
  check('영문 · 색인', todos[2]!.title === 'ganatour.kr: check Google indexing', todos[2]!.title)
}

// ── 주제 · 놓친 질문
{
  const p = pagesOf()
  const s = topicSplit(p)
  eq(
    '불린 주제',
    s.hit.map((t) => t.topic),
    ['정보 채널', 'AI 코스'],
  )
  eq(
    '아무도',
    s.open.map((t) => t.topic),
    ['먹거리', '야경'],
  )
  eq(
    '경쟁사별',
    s.taken.map((t) => [t.brand, t.topics.map((x) => x.topic)]),
    [
      ['다라시청', ['여행 준비', '숙박']],
      ['마바관광', ['꽃구경']],
    ],
  )
  eq('주제 수', s.total, 7)
  eq('3쪽 제목', compactTopicsTitle(p), '주제 7개 중 2개에서 불렸습니다 — 2개는 아직 아무도 답을 차지하지 않았습니다')
  eq(
    '놓친 질문 순서',
    missedQuestions(p).map((q) => q.text),
    ['숙박 어디', '여행 준비 어디서', '꽃구경 명소', '먹거리'],
  )
  const noOpen = pagesOf({ topicsNobody: false })
  noOpen.topics.dedicated = noOpen.topics.dedicated.filter((t) => t.instead || t.hit)
  eq('3쪽 제목 · 아무도 없음', compactTopicsTitle(noOpen), '주제 5개 중 2개에서 불렸습니다 — 나머지 3개는 경쟁사가 불렸습니다')
  eq('3쪽 영문', compactTopicsTitle(p, 'en'), 'Mentioned in 1 of 5 questions — 1 have no brand mentioned yet')
}

// ── 같은 이름 주제는 하나로(2026-12-10) — 어느 묶음에서든 불렸으면 불린 주제, 두 묶음 표시
{
  const p = pagesOf()
  p.topics.common.push({ topic: '방문 전 확인', hit: false, instead: '다라시청' })
  p.topics.dedicated.push({ topic: '방문 전 확인', hit: true, instead: null })
  const s = topicSplit(p)
  eq('합침 · 주제 수', s.total, 8)
  eq('합침 · 불린 주제에 두 묶음', s.hit.find((t) => t.topic === '방문 전 확인')?.keys, ['common', 'dedicated'])
  check('합침 · 경쟁사 칸에서 빠짐', !s.taken.some((t) => t.topics.some((x) => x.topic === '방문 전 확인')))
  const q = pagesOf()
  q.topics.common.push({ topic: '주차', hit: false, instead: '다라시청' })
  q.topics.dedicated.push({ topic: '주차', hit: false, instead: '마바관광' })
  const t = topicSplit(q)
  eq('합침 · 안 불림 → 모두가 받는 질문 쪽 대신 불린 곳', t.taken.find((x) => x.brand === '다라시청')?.topics.find((x) => x.topic === '주차')?.keys, ['common', 'dedicated'])
  eq('합침 · 한 번만 셈', t.total, 8)
}

// ── 출처 · 올린 글
{
  const p = pagesOf()
  const s = compactSources(input(p))
  eq(
    '자사 줄',
    s.rows.map((r) => r.owned),
    [false, true, false],
  )
  eq('자사 줄 빠진 엔진', s.rows[1]!.missing, ['gemini'])
  eq('출처 제목', s.title, '자사 사이트는 출처 2위입니다 — Gemini는 쓰지 않습니다')
  check('블로그 하위 주소는 자사로 안 셈', !s.rows[2]!.owned)
  eq(
    '출처에 자사 없음',
    compactSources(input(p, { sources: [{ domain: 'a.kr', count: 3, engines: ['openai'] }] })).title,
    '자사 사이트는 출처 상위 1곳에 없습니다',
  )
  eq('올린 글 셈', postCounts(['repeated', 'repeated', 'once', 'none', 'none', 'none']), { all: 6, repeated: 2, once: 1, none: 3 })
  eq('0 엔진', zeroOwnedEngines(p), ['gemini'])
}

// ── 틀린 답
{
  const g = claimGroups(claims)
  eq(
    '묶기',
    g.map((x) => [x.registered, x.count, x.engines]),
    [
      ['권역 5곳', 2, ['gemini', 'perplexity']],
      ['여행 정보 사이트', 1, ['gemini']],
    ],
  )
  const r = compactRisks(input(pagesOf()))
  eq('확인함 · 표', [r.title, r.rows?.length], ['AI 답 3건이 등록된 사실과 달랐습니다 — 2가지로 묶입니다', 2])
  const hidden = compactRisks(input(pagesOf(), { factsReviewed: false }))
  eq('확인 전 · 표 없음', [hidden.title, hidden.rows], ['AI 답 3건이 등록된 사실과 다르다고 판정됐습니다 — 원문 확인 중', null])
  eq('없음', compactRisks(input(pagesOf(), { hallucinations: 0, contradicted: [] })).title, '등록된 사실과 다른 AI 답은 없었습니다')
}

console.log(`verify-report-compact: ${passed} 통과, ${failed} 실패`)
if (failed > 0) process.exit(1)
