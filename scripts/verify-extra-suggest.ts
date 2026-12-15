/**
 * 「글 더 만들기」 질문별 기회(src/lib/extraSuggest.ts)를 확인한다. 네트워크 · LLM · 실데이터 없음, 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: 문장 매칭(공백만 정리) · 같은 문장은 앞 행 · 꼬리표 문구(이름 붙이기 안내 · 형식 없음) · 기회 순 정렬(꼬리표 없는 질문은
 * 뒤에 원래 순서, 하나도 안 뺌) · 추천 묶음(유형만 · 점수 순 · 다른 글이 맡은 질문 · id 없는 질문 제외 · 본 글에 하나 남김 · n개).
 *
 * 실행: npx tsx scripts/verify-extra-suggest.ts
 */
import {
  opportunityTags,
  questionTagLabel,
  sortByOpportunity,
  suggestCount,
  suggestPick,
  SUGGEST_SIZE,
} from '../src/lib/extraSuggest'
import type { OpportunityRow, OpportunityType } from '../src/lib/questionOpportunity'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const row = (text: string, score: number, type: OpportunityType, over: Partial<OpportunityRow> = {}): OpportunityRow => ({
  questionId: `q-${text}`,
  text,
  stage: null,
  topic: null,
  probe: false,
  answers: 12,
  clarifying: 0,
  mentionRate: 0,
  ownedNoNameRate: 0,
  competitorRate: 0,
  replaceableShare: 0,
  ranks: [],
  score,
  type,
  formats: [],
  ownedCited: [],
  topSources: [],
  competitors: [],
  ...over,
})

const rows = [
  row('가상 빈땅 A', 80, 'open', { formats: ['표', '금액'] }),
  row('가상 경쟁 B', 70, 'competitor'),
  row('가상 빈땅 C', 60, 'open'),
  row('가상 이름 D', 50, 'add-name'),
  row('가상 빈땅 E', 40, 'open'),
  row('가상 불림 F', 30, 'named'),
  row('가상 빈땅 A', 10, 'competitor'),
]
const tags = opportunityTags(rows)

// ── 꼬리표 ──
check('같은 문장은 앞 행(점수 높은 쪽)', tags.get('가상 빈땅 A')?.score === 80)
check('행 수만큼(중복 하나 뺌)', tags.size === 6)
check('꼬리표: 형식 붙음', questionTagLabel(tags.get('가상 빈땅 A')!) === '빈 땅 · 기회 80.0 · 답 형식 표·금액')
check('꼬리표: 형식 없으면 생략', questionTagLabel(tags.get('가상 경쟁 B')!) === '경쟁사 자리 · 기회 70.0')
check('꼬리표: 이름 붙이기 안내', questionTagLabel(tags.get('가상 이름 D')!) === '이름 붙이기 · 기회 50.0 · 고칠 글 카드에서 다루는 질문')

// ── 정렬 ──
const items = [
  { id: 'x', text: '가상 꼬리표 없음 X', takenBy: [] as string[] },
  { id: 'e', text: '가상  빈땅 E', takenBy: [] as string[] },
  { id: 'a', text: '가상 빈땅 A ', takenBy: [] as string[] },
  { id: 'y', text: '가상 꼬리표 없음 Y', takenBy: [] as string[] },
  { id: 'c', text: '가상 빈땅 C', takenBy: ['다른 글'] },
  { id: 'b', text: '가상 경쟁 B', takenBy: [] as string[] },
  { id: null, text: '가상 경쟁 B 옛 문장', takenBy: [] as string[] },
]
const sorted = sortByOpportunity(items, tags).map((q) => q.id)
check('정렬: 점수 순 앞 · 꼬리표 없는 질문 뒤 원래 순서', sorted.join() === 'a,b,c,e,x,y,', sorted.join())
check('정렬: 하나도 빼지 않는다', sorted.length === items.length)
check('정렬: 같은 점수는 원래 순서', sortByOpportunity([{ text: 'P' }, { text: 'Q' }], opportunityTags([row('Q', 5, 'open'), row('P', 5, 'open')])).map((q) => q.text).join() === 'P,Q')

// ── 추천 묶음 ──
check('추천: 빈 땅만 점수 순 · 맡은 질문(C) 제외', suggestPick(items, tags, 'open').join() === 'a,e')
check('추천: 경쟁사 자리', suggestPick(items, tags, 'competitor').join() === 'b')
check('추천: 해당 유형 없음', suggestPick(items, tags, 'named').length === 0)
check('추천: n개까지', suggestPick(items, tags, 'open', 1).join() === 'a')
check('추천 수', suggestCount(items, tags, 'open') === 2 && suggestCount(items, tags, 'competitor') === 1)
const onlyTwo = [
  { id: 'a', text: '가상 빈땅 A', takenBy: [] as string[] },
  { id: 'c', text: '가상 빈땅 C', takenBy: [] as string[] },
]
check('추천: 본 글에 하나는 남긴다', suggestPick(onlyTwo, tags, 'open').join() === 'a')
check('추천: 고를 수 있는 질문이 하나면 없음', suggestPick(onlyTwo.slice(0, 1), tags, 'open').length === 0)
const many = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, text: `빈땅 ${i}`, takenBy: [] as string[] }))
const manyTags = opportunityTags(many.map((m, i) => row(m.text, i, 'open')))
check('추천: 기본 크기', suggestPick(many, manyTags, 'open').length === SUGGEST_SIZE && suggestPick(many, manyTags, 'open')[0] === 'm11')

console.log(`${failed === 0 ? '✓' : '✗'} verify-extra-suggest: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
