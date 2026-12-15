/**
 * 「고칠 글」(src/lib/fixTargets.ts · server/contentFix.ts · src/prompts/b9e-name-first-fix.ts)을 확인한다. 네트워크 · LLM · 실데이터 없음,
 * 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: 질문별 기회가 우리 글의 원래 주소를 남기나 · 「이름 붙이기」만 묶나 · 같은 글(주소 변형)은 카드 하나 · 출처 횟수 합 ·
 * 카드 정렬(출처 → 점수 → 주소) · 카드 안 질문 정렬 · 원래 주소가 없으면 https:// · 제목 뽑기(og → title → h1) · 첫 부분 뽑기(메뉴 ·
 * 머리말 · h1 건너뜀) · 수정안 검사(없는 숫자 · 과장 표현 · 첫 문장에 이름 없음 · 별칭은 이름으로 셈) · 프롬프트(조사 · 질문 · 사실 · 영어).
 *
 * 실행: npx tsx scripts/verify-fix-targets.ts
 */
import { fixNotes, pageLeadOf, pageTitleOf } from '../server/contentFix'
import { computeFixTargets } from '../src/lib/fixTargets'
import { buildNameFirstFixPrompt } from '../src/prompts/b9e-name-first-fix'
import {
  computeQuestionOpportunity,
  type OpportunityAnswer,
  type OpportunityQuestion,
  type OpportunityRow,
} from '../src/lib/questionOpportunity'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

// ── 질문별 기회가 원래 주소를 남기나 ──
const qs: OpportunityQuestion[] = [{ questionId: 'q1', text: '군산 짬뽕 어디', containsBrandName: false }]
const own = (raw: string) => ({ raw, domain: 'fake-brand.kr', ownerType: 'brand-owned' as const })
const ans = (cites: ReturnType<typeof own>[], mentioned = false): OpportunityAnswer => ({
  questionId: 'q1',
  engine: 'openai',
  mentioned,
  brandRank: null,
  citations: cites,
  competitorMentions: [],
})
const opp = computeQuestionOpportunity(qs, [
  ans([own('https://www.fake-brand.kr/guide?utm_source=x')]),
  ans([own('https://fake-brand.kr/guide')]),
  ans([]),
])
check('기회: 주소 변형은 한 글로 셈', opp[0]?.ownedCited.length === 1 && opp[0].ownedCited[0].count === 2)
check('기회: 처음 본 원래 주소를 남김', opp[0]?.ownedCited[0].url === 'https://www.fake-brand.kr/guide?utm_source=x')
check('기회: 엑셀 칸은 읽기 좋은 꼴 그대로', opp[0]?.ownedCited[0].name === 'fake-brand.kr/guide')
check('기회: 이 질문은 이름 붙이기', opp[0]?.type === 'add-name')

// ── 묶기 ──
const row = (id: string, type: OpportunityRow['type'], score: number, owned: { name: string; count: number; url?: string }[]): OpportunityRow => ({
  questionId: id,
  text: `질문 ${id}`,
  stage: null,
  topic: null,
  probe: false,
  answers: 6,
  clarifying: 0,
  mentionRate: 0,
  ownedNoNameRate: 0.5,
  competitorRate: 0,
  replaceableShare: 0,
  ranks: [],
  score,
  type,
  formats: [],
  ownedCited: owned,
  topSources: [],
  competitors: [],
})
const targets = computeFixTargets([
  row('a', 'add-name', 60, [{ name: 'b.kr/x', count: 2, url: 'https://b.kr/x' }, { name: 'b.kr/y', count: 1, url: 'https://b.kr/y' }]),
  row('b', 'add-name', 80, [{ name: 'b.kr/x', count: 1, url: 'https://www.b.kr/x' }]),
  row('c', 'add-name', 90, [{ name: 'b.kr/z', count: 1 }]),
  row('d', 'named', 10, [{ name: 'b.kr/x', count: 5, url: 'https://b.kr/x' }]),
  row('e', 'open', 70, [{ name: 'b.kr/w', count: 4, url: 'https://b.kr/w' }]),
])
check('묶기: 이름 붙이기만 — 카드 3장', targets.length === 3, targets.map((t) => t.key).join(','))
check('묶기: 같은 글은 질문 둘을 한 카드에', targets[0]?.key === 'b.kr/x' && targets[0].questions.length === 2)
check('묶기: 출처 횟수 합(이미 불림 · 빈 땅은 안 셈)', targets[0]?.cited === 3)
check('묶기: 처음 본 원래 주소로 엶', targets[0]?.url === 'https://b.kr/x')
check('묶기: 가장 높은 기회 점수', targets[0]?.topScore === 80)
check('묶기: 카드 안 질문은 출처 많은 순', targets[0]?.questions.map((q) => q.questionId).join(',') === 'a,b')
check('정렬: 출처 같으면 점수 높은 글 먼저', targets[1]?.key === 'b.kr/z' && targets[2]?.key === 'b.kr/y')
check('주소: 원래 주소가 없으면 https:// 붙임', targets[1]?.url === 'https://b.kr/z')
check('빈 목록', computeFixTargets([]).length === 0)

// ── 제목 · 첫 부분 ──
check('제목: og:title 먼저', pageTitleOf('<title>T</title><meta property="og:title" content="OG &amp; 제목">') === 'OG & 제목')
check('제목: content가 앞에 와도', pageTitleOf('<meta content="앞 제목" property="og:title">') === '앞 제목')
check('제목: 없으면 <title>', pageTitleOf('<title> 문서 제목 </title><h1>H</h1>') === '문서 제목')
check('제목: 그것도 없으면 h1', pageTitleOf('<body><h1>큰 <b>제목</b></h1></body>') === '큰 제목')
check('제목: 아무것도 없으면 빈 문자열', pageTitleOf('<p>본문</p>') === '')

const longP = '군산 근대거리는 걸어서 두 시간이면 주요 건물을 모두 볼 수 있는 산책 코스입니다.'
const html = `<html><body><header>로그인 메뉴 검색</header><nav>홈 소개 예약</nav>
<article><h1>근대거리 걷기</h1><p>짧음</p><p>${longP}</p><p>두 번째 문단입니다.</p></article><footer>주소 · 전화</footer></body></html>`
const lead = pageLeadOf(html)
check('첫 부분: 메뉴 · 머리말 · h1 건너뜀', lead.startsWith('군산 근대거리는') || lead.startsWith('짧음 군산 근대거리는'), lead)
check('첫 부분: 본문 다음 문단까지', lead.includes('두 번째 문단입니다.'))
check('첫 부분: 꼬리말 안 넣음', !lead.includes('주소 · 전화'))
check('첫 부분: 길이 상한', pageLeadOf(`<main><p>${'가'.repeat(40)}. ${'나'.repeat(3000)}</p></main>`, 100).length <= 100)
check('첫 부분: article · main 없으면 body', pageLeadOf(`<body><p>${longP}</p></body>`).startsWith('군산 근대거리는'))

// ── 수정안 검사 ──
const brand = { brandName: '군산각', aliases: ['Gunsangak'], factGraph: [{ id: 'f', type: 'price' as const, claim: '코스 요금', value: '3만 원', updatedAt: '' }] }
const cur = { title: '근대거리 걷기', lead: longP }
check('검사: 문제 없으면 비어 있음', fixNotes({ title: '군산각 근대거리 코스', lead: '군산각은 두 시간 산책 코스를 안내합니다.', why: '' }, cur, brand).length === 0)
check(
  '검사: 지금 글 · 사실에 없는 숫자',
  fixNotes({ title: '군산각 근대거리 5곳', lead: '군산각은 3만 원 코스를 안내합니다.', why: '' }, cur, brand).some((n) => n.includes('「5」')),
)
check(
  '검사: 사실에 있는 숫자는 통과',
  !fixNotes({ title: '군산각 코스', lead: '군산각은 3만 원 코스를 안내합니다.', why: '' }, cur, brand).some((n) => n.includes('숫자')),
)
check('검사: 과장 표현', fixNotes({ title: '군산 최고의 코스', lead: '군산각은 코스를 안내합니다.', why: '' }, cur, brand).some((n) => n.includes('「최고」')))
check(
  '검사: 지금 글에 이미 있던 표현은 통과',
  !fixNotes({ title: '가장 짧은 길', lead: '군산각은 코스를 안내합니다.', why: '' }, { title: '가장 짧은 길', lead: longP }, brand).some((n) => n.includes('가장')),
)
check('검사: 첫 문장에 이름 없음', fixNotes({ title: '군산각 코스', lead: '이곳은 코스를 안내합니다.', why: '' }, cur, brand).some((n) => n.includes('이름이 없습니다')))
check('검사: 별칭도 이름으로 셈', !fixNotes({ title: 'x', lead: 'gunsangak guides the walk.', why: '' }, cur, brand).some((n) => n.includes('이름이 없습니다')))

// ── 프롬프트 ──
const p = buildNameFirstFixPrompt({
  ...brand,
  industry: '여행',
  region: '전북 군산',
  page: { url: 'https://b.kr/x', title: '근대거리 걷기', lead: longP },
  questions: ['군산 근대거리 코스 추천'],
})
check('프롬프트: 받침 있는 이름은 「은」', p.system.includes('"군산각은 …"'))
check('프롬프트: 받침 없는 이름은 「는」', buildNameFirstFixPrompt({ ...brand, brandName: '스테이', industry: '', region: '', page: { url: '', title: '', lead: '' }, questions: [] }).system.includes('"스테이는 …"'))
check('프롬프트: 질문 · 지금 제목 · 첫 부분', p.user.includes('군산 근대거리 코스 추천') && p.user.includes('근대거리 걷기') && p.user.includes('산책 코스'))
check('프롬프트: 등록된 사실', p.system.includes('코스 요금: 3만 원'))
check('프롬프트: 한국어 기본', p.system.includes('한국어로 씁니다'))
check('프롬프트: 영어 테넌트', buildNameFirstFixPrompt({ ...brand, industry: '', region: '', page: { url: '', title: '', lead: '' }, questions: [], language: 'en' }).system.includes('in English'))

console.log(`${failed === 0 ? '✓' : '✗'} verify-fix-targets: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
