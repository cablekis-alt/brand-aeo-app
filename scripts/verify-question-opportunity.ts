/**
 * 질문별 기회 점수(src/lib/questionOpportunity.ts)를 확인한다. 네트워크 · LLM · 실데이터 없음, 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: 점수 공식(경계 · 반올림 · u 3배 상한) · 유형 순서(이미 불림 → 이름 붙이기 → 경쟁사 자리 → 빈 땅)와 문턱 ·
 * 이름 넣은 질문 빼기 · 되물은 답 분모에서 빼기 · 답 없는 질문 빼기 · 같은 답 안 같은 경쟁사 한 번만 · 출처 없는 답 · 순위 모으기 ·
 * 정렬(점수 → id) · 형식 꼬리표 · 주소 읽기 꼴(퍼센트 인코딩 · 깨진 인코딩 · utm) · 유형별 개수 · 엑셀 시트(머리글 행 · 필터 범위 · 줄 수) ·
 * 파일 이름의 금지 문자.
 *
 * 실행: npx tsx scripts/verify-question-opportunity.ts
 */
import {
  answerFormats,
  buildOpportunitySheets,
  computeQuestionOpportunity,
  countByType,
  opportunityScore,
  opportunitySheetFileName,
  opportunityType,
  readableUrl,
  type OpportunityAnswer,
  type OpportunityQuestion,
} from '../src/lib/questionOpportunity'
import { buildXlsx } from '../src/lib/xlsxWriter'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

// ── 공식 ──
check('점수: 다 0이면 0.3 × 100 = 30', opportunityScore(0, 0, 0, 0) === 30)
check('점수: 꽉 찬 기회는 100', opportunityScore(0, 1, 0, 1) === 100)
check('점수: 이미 다 불렸으면 0', opportunityScore(1, 1, 0, 1) === 0)
check('점수: u는 3배 뒤 1에서 멈춤', opportunityScore(0, 0.34, 1, 0) === opportunityScore(0, 0.9, 1, 0) && opportunityScore(0, 0.9, 1, 0) === 50)
check('점수: u 1/6이면 절반', opportunityScore(0, 1 / 6, 1, 0) === 25)
check('점수: (1 − m)을 곱함', opportunityScore(0.5, 0, 0, 0) === 15)

check('유형: m 30% 이상 이미 불림', opportunityType(0.3, 0.5, 1) === 'named')
check('유형: m 29% · u 10% 이름 붙이기', opportunityType(0.29, 0.1, 1) === 'add-name')
check('유형: u 9% · c 50% 경쟁사 자리', opportunityType(0, 0.09, 0.5) === 'competitor')
check('유형: 나머지 빈 땅', opportunityType(0, 0.09, 0.49) === 'open')

// ── 형식 · 주소 ──
check('형식: 표 · 금액 · 날짜 · 절차 순서대로', answerFormats('| a | b |\n|---|---|\n3만 원 · 12월 12일 · 가입 절차').join(',') === '표,금액,날짜,절차')
check('형식: 없으면 빈 배열', answerFormats('그냥 문장입니다.').length === 0)
check('형식: 「먼저」만으로는 절차가 아님', !answerFormats('먼저 확인하세요').includes('절차'))
check('주소: scheme · www · utm 떼고 한글 풀기', readableUrl('https://www.ex.kr/guides/%EA%B5%B0%EC%82%B0/?utm_source=openai') === 'ex.kr/guides/군산')
check('주소: 깨진 인코딩은 그대로', readableUrl('https://ex.kr/a%E0%A4%A') === 'ex.kr/a%E0%A4%A')
check('주소: 쿼리는 남김', readableUrl('https://ex.kr/b.php?id=1&utm_x=2') === 'ex.kr/b.php?id=1')

// ── 계산 ──
const own = (raw: string) => ({ raw, domain: new URL(raw).hostname, ownerType: 'brand-owned' as const })
const ugc = (raw: string) => ({ raw, domain: new URL(raw).hostname, ownerType: 'third-party-ugc' as const })
const gov = (raw: string) => ({ raw, domain: new URL(raw).hostname, ownerType: 'third-party-authority' as const })
const ans = (questionId: string, o: Partial<OpportunityAnswer> = {}): OpportunityAnswer => ({
  questionId,
  engine: 'openai',
  mentioned: false,
  brandRank: null,
  citations: [],
  competitorMentions: [],
  ...o,
})
const questions: OpportunityQuestion[] = [
  { questionId: 'q-named', text: '가짜브랜드 어때?', containsBrandName: true },
  { questionId: 'q-add', text: '근거는 우리 글인데 이름이 없는 질문', containsBrandName: false, stage: 'consider', topic: '요금' },
  { questionId: 'q-comp', text: '경쟁사가 차지한 질문', containsBrandName: false },
  { questionId: 'q-open', text: '빈 땅 질문', containsBrandName: false, probe: true },
  { questionId: 'q-hit', text: '이미 불리는 질문', containsBrandName: false },
  { questionId: 'q-empty', text: '답이 없는 질문', containsBrandName: false },
  { questionId: 'q-clar', text: '되묻기만 한 질문', containsBrandName: false },
]
const answers: OpportunityAnswer[] = [
  ans('q-named', { mentioned: true }),
  // q-add: 3답 중 1답이 우리 글 출처 · 이름 없음, 1답은 되물음(분모 제외)
  ans('q-add', { citations: [own('https://www.fake-brand.kr/price/'), ugc('https://blog.example.com/1')] }),
  ans('q-add', { engine: 'gemini', citations: [gov('https://www.gov.example.kr/a')] }),
  ans('q-add', { engine: 'perplexity', citations: [ugc('https://blog.example.com/2')] }),
  ans('q-add', { engine: 'perplexity', callIndex: 2, clarifying: true } as Partial<OpportunityAnswer>),
  // q-comp: 2답 모두 경쟁사, 같은 답에 같은 경쟁사가 두 번 나와도 한 번
  ans('q-comp', { competitorMentions: [{ name: '경쟁A' }, { name: '경쟁A' }] }),
  ans('q-comp', { engine: 'gemini', competitorMentions: [{ name: '경쟁B' }] }),
  // q-open: 출처 없음
  ans('q-open'),
  ans('q-open', { engine: 'gemini' }),
  // q-hit: 2답 중 1답 언급(50%) · 순위 2
  ans('q-hit', { mentioned: true, brandRank: 2, citations: [own('https://www.fake-brand.kr/')] }),
  ans('q-hit', { engine: 'gemini', brandRank: null }),
  ans('q-clar', { clarifying: true }),
]
const raw = new Map([['q-add', '| 상품 | 요금 |\n|---|---|\n| 500M | 3만 3천 원 |']])
const rows = computeQuestionOpportunity(questions, answers, raw)
const by = new Map(rows.map((r) => [r.questionId, r]))

check('이름 넣은 질문은 뺌', !by.has('q-named'))
check('답 없는 질문 · 되묻기만 한 질문은 뺌', !by.has('q-empty') && !by.has('q-clar'))
check('줄 수 4', rows.length === 4, String(rows.length))
const add = by.get('q-add')
check('q-add: 되물음 빼고 답 3 · 되물음 1', add?.answers === 3 && add.clarifying === 1)
check('q-add: u = 1/3', Math.abs((add?.ownedNoNameRate ?? 0) - 1 / 3) < 1e-9)
check('q-add: s = 블로그 2 / 출처 4', Math.abs((add?.replaceableShare ?? 0) - 0.5) < 1e-9)
check('q-add: 유형 이름 붙이기', add?.type === 'add-name')
check('q-add: 점수 = 100 × (0.5 + 0.3 + 0.1) = 90', add?.score === 90, String(add?.score))
check('q-add: 우리 글 주소', add?.ownedCited[0]?.name === 'fake-brand.kr/price' && add.ownedCited[0].count === 1)
check('q-add: 주요 출처에 우리 도메인 없음', add?.topSources.every((s) => !s.name.includes('fake-brand')) === true)
check('q-add: 출처 도메인 www 뗌', add?.topSources.some((s) => s.name === 'gov.example.kr') === true)
check('q-add: 형식 표 · 금액', add?.formats.join(',') === '표,금액')
check('q-add: 단계 · 주제 옮김', add?.stage === 'consider' && add.topic === '요금')
const comp = by.get('q-comp')
check('q-comp: c 100% · 경쟁사 자리', comp?.competitorRate === 1 && comp.type === 'competitor')
check('q-comp: 같은 답의 같은 경쟁사는 한 번', comp?.competitors.find((c) => c.name === '경쟁A')?.count === 1)
check('q-comp: 점수 0(경쟁사 꽉 참 · 출처 없음)', comp?.score === 0)
const open = by.get('q-open')
check('q-open: 출처 없으면 s 0 · 빈 땅 · 점수 30', open?.replaceableShare === 0 && open.type === 'open' && open.score === 30)
check('q-open: 실증 표시', open?.probe === true)
check('q-open: 원문 없으면 형식 없음', open?.formats.length === 0)
const hit = by.get('q-hit')
check('q-hit: m 50% · 이미 불림', hit?.mentionRate === 0.5 && hit.type === 'named')
check('q-hit: 언급된 답의 자사 출처는 이름 빠짐이 아님', hit?.ownedNoNameRate === 0)
check('q-hit: 순위 모음', hit?.ranks.join(',') === '2')
check('정렬: 점수 높은 순', rows.every((r, i) => i === 0 || rows[i - 1]!.score >= r.score))
check('정렬: 같은 점수면 id 순', computeQuestionOpportunity(
  [
    { questionId: 'b', text: 'b', containsBrandName: false },
    { questionId: 'a', text: 'a', containsBrandName: false },
  ],
  [ans('b'), ans('a')],
).map((r) => r.questionId).join(',') === 'a,b')
const counts = countByType(rows)
check('유형별 개수', counts['add-name'] === 1 && counts.competitor === 1 && counts.open === 1 && counts.named === 1)

// ── 엑셀 ──
const sheets = buildOpportunitySheets({ brandName: '가짜브랜드', bankVersion: 'v9', weeks: ['2026-W50'], runCount: 2, formatWeek: '2026-W50', rows })
const sheet = sheets[0]!
check('엑셀: 시트 하나', sheets.length === 1 && sheet.name === '기회 점수')
check('엑셀: 머리글 5행 · 자료 4줄', sheet.rows.length === 5 + rows.length, String(sheet.rows.length))
check('엑셀: 자동 필터 범위', sheet.autoFilter === 'A5:O9', sheet.autoFilter)
check('엑셀: 틀 고정 머리글까지', sheet.freeze?.rows === 5)
let bytes: Uint8Array | null = null
try {
  bytes = buildXlsx(sheets, { title: '가짜', createdIso: '2026-12-15T00:00:00.000Z' })
} catch (e) {
  check('엑셀: 만들기', false, e instanceof Error ? e.message : String(e))
}
check('엑셀: zip 시작(PK)', bytes !== null && bytes[0] === 0x50 && bytes[1] === 0x4b)
check('파일 이름: 금지 문자 바꿈 · 날짜', opportunitySheetFileName('a/b:c', '2026-12-15T09:00:00Z') === 'a_b_c 질문별 기회 점수 20261215.xlsx')

console.log(`${failed === 0 ? '✓' : '✗'} verify-question-opportunity: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
