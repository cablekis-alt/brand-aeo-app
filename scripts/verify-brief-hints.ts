/**
 * 브리프 힌트(src/lib/briefHints.ts · src/prompts/b9b-content-brief.ts)를 확인한다. 네트워크 · LLM · 실데이터 없음, 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: 문장 그대로 매칭(공백만 정리) · 판이 달라 문장이 다르면 힌트 없음 · 점수 순(같으면 브리프 순서) · 같은 문장 한 번 ·
 * 상한 · 질문 순서(힌트 있는 질문 먼저, 하나도 안 뺌) · 힌트 줄 문구 · 힌트가 없으면 프롬프트가 예전 기준과 한 글자도 같다 ·
 * 힌트가 있으면 규칙 4-4와 근거 블록이 붙는다.
 *
 * 실행: npx tsx scripts/verify-brief-hints.ts
 */
import { createHash } from 'node:crypto'
import { BRIEF_HINT_LIMIT, briefHintLabel, briefHintsFor, orderByHints } from '../src/lib/briefHints'
import { buildContentBriefPrompt, type ContentBriefRequest } from '../src/prompts/b9b-content-brief'
import type { OpportunityRow } from '../src/lib/questionOpportunity'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const row = (text: string, score: number, over: Partial<OpportunityRow> = {}): OpportunityRow => ({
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
  replaceableShare: 0.8,
  ranks: [],
  score,
  type: 'open',
  formats: [],
  ownedCited: [],
  topSources: [],
  competitors: [],
  ...over,
})

const rows: OpportunityRow[] = [
  row('가상시 숙소 추천해줘', 40, {
    formats: ['표', '금액'],
    topSources: [{ name: 'blog.example', count: 5 }, { name: 'cafe.example', count: 2 }],
  }),
  row('가상시 조용한 숙소는?', 70, { type: 'competitor', competitors: [{ name: '가상 민박', count: 6 }] }),
  row('가상시 가족 여행 숙소', 55, { type: 'named', formats: ['절차'] }),
  row('다른 판 질문', 90),
]

// ── 매칭 · 순서 ──
const asked = ['가상시 숙소 추천해줘', '  가상시   조용한 숙소는? ', '가상시 바다 보이는 숙소', '가상시 가족 여행 숙소', '가상시 숙소 추천해줘']
const hints = briefHintsFor(asked, rows)
check('매칭: 브리프 질문 가운데 행이 있는 3개만', hints.length === 3, JSON.stringify(hints.map((h) => h.text)))
check('매칭: 공백만 다른 문장도 맞춘다', hints.some((h) => h.text === '가상시   조용한 숙소는?'))
check('매칭: 브리프에 없는 행(다른 판)은 안 붙는다', !hints.some((h) => h.text === '다른 판 질문'))
check('매칭: 문장이 조금이라도 다르면 없음', briefHintsFor(['가상시 숙소 추천해 줘'], rows).length === 0)
check('정렬: 점수 높은 순', hints.map((h) => h.score).join(',') === '70,55,40')
check(
  '정렬: 같은 점수면 브리프 순서',
  briefHintsFor(['B', 'A'], [row('A', 10), row('B', 10)])
    .map((h) => h.text)
    .join() === 'B,A',
)
check('같은 문장이 두 번 와도 한 번', hints.filter((h) => h.text === '가상시 숙소 추천해줘').length === 1)
check('힌트에 출처 · 경쟁사 이름만 옮긴다', hints[0]!.competitors.join() === '가상 민박' && hints[2]!.sources.join() === 'blog.example,cafe.example')
const many = Array.from({ length: BRIEF_HINT_LIMIT + 5 }, (_, i) => `질문 ${i}`)
check('상한', briefHintsFor(many, many.map((t, i) => row(t, i))).length === BRIEF_HINT_LIMIT)
check('행이 없으면 빈 배열', briefHintsFor(asked, []).length === 0)

const ordered = orderByHints(asked, hints)
check('질문 순서: 힌트 있는 질문이 점수 순으로 앞에', ordered.slice(0, 3).join('|') === '  가상시   조용한 숙소는? |가상시 가족 여행 숙소|가상시 숙소 추천해줘')
check('질문 순서: 하나도 빼지 않는다', ordered.length === asked.length)
check('질문 순서: 힌트 없는 질문은 원래 순서로 뒤에', ordered.at(-1) === '가상시 바다 보이는 숙소')
check('질문 순서: 힌트가 없으면 그대로', orderByHints(asked, []).join('|') === asked.join('|'))

// ── 힌트 줄 ──
const byText = (t: string) => hints.find((h) => h.text.replace(/\s+/g, ' ') === t)!
check(
  '힌트 줄: 빈 땅',
  briefHintLabel(byText('가상시 숙소 추천해줘')) ===
    '빈 땅 · 기회 40.0 · 답 형식 표·금액 · 지금 출처 blog.example, cafe.example (블로그 · 커뮤니티 80%) · 함께 나온 경쟁사 없음',
  briefHintLabel(byText('가상시 숙소 추천해줘')),
)
check('힌트 줄: 경쟁사 자리', briefHintLabel(hints[0]!).startsWith('경쟁사 자리 · 기회 70.0') && briefHintLabel(hints[0]!).endsWith('함께 나온 경쟁사 가상 민박'))
check('힌트 줄: 이미 불림은 유지 · 갱신', briefHintLabel(byText('가상시 가족 여행 숙소')).includes('이미 불림 · 기회 55.0 · 유지 · 갱신 · 답 형식 절차'))
check('힌트 줄: 출처 없음 · 형식 없음', briefHintLabel(byText('가상시 조용한 숙소는?')).includes('답 형식 특별한 형식 없음 · 지금 출처 없음'))

// ── 프롬프트 ──
// 기준은 scripts/verify-extra-articles.ts와 같다 — 근거가 없으면 프롬프트가 예전과 한 글자도 다르지 않아야 한다.
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const base: ContentBriefRequest = {
  brandName: '가상 여관',
  industry: '숙박',
  region: '가상시',
  competitorNames: ['가상 민박', '가상 호텔'],
  factGraph: [
    { id: 'f1', type: 'price', claim: '1박 요금', value: '약 8만원', updatedAt: '2026-10-01T00:00:00.000Z' },
    { id: 'f2', type: 'location', claim: '위치', value: '가상역 도보 5분', updatedAt: '2026-10-01T00:00:00.000Z' },
  ],
  action: { kind: 'content', title: '가상 주제 콘텐츠 보강', questionTexts: ['가상시 숙소 추천해줘', '가상시 조용한 숙소는?'], evidence: '밀린 질문 2개' },
}
const BASE_USER =
  '브랜드: 가상 여관 (숙박 · 가상시)\n경쟁사: 가상 민박, 가상 호텔\n종류: 자사 사이트 콘텐츠 — 우리 도메인에 올릴 페이지의 브리프.\n실행 항목: 가상 주제 콘텐츠 보강\n왜 이 항목이 나왔나: 밀린 질문 2개\n\n이 글이 답해야 할 질문(AI가 이 출처를 꺼낸 질문 / 우리가 밀린 질문):\n- 가상시 숙소 추천해줘\n- 가상시 조용한 숙소는?\n\n팩트 그래프(이 사실만 쓸 수 있다):\n- [price] 1박 요금: 약 8만원\n- [location] 위치: 가상역 도보 5분'
const BASE_SYSTEM_SHA = '4a73467f54b6590ab58f581a74a4e19e9e36319a9d3f6229fad6c1dc0463f63c'
const none = buildContentBriefPrompt(base)
const empty = buildContentBriefPrompt({ ...base, hints: [] })
check('프롬프트: 근거 없음 — user 기준과 같다', none.user === BASE_USER)
check('프롬프트: 근거 없음 — system 기준과 같다', sha(none.system) === BASE_SYSTEM_SHA)
check('프롬프트: 빈 근거도 기준과 같다', empty.user === BASE_USER && sha(empty.system) === BASE_SYSTEM_SHA)

const withHints = buildContentBriefPrompt({ ...base, hints: briefHintsFor(base.action.questionTexts, rows) })
check('프롬프트: 근거 있으면 규칙 4-4', withHints.system.includes('4-4. **"질문별 근거"가 붙은 질문은'))
check('프롬프트: 규칙 4-4는 4-3 뒤 · 5 앞', withHints.system.indexOf('4-3.') < withHints.system.indexOf('4-4.') && withHints.system.indexOf('4-4.') < withHints.system.indexOf('5. 출력은'))
check('프롬프트: 표 → table 절', withHints.system.includes('비교표(format "table")'))
check('프롬프트: 첫 문장 주어', withHints.system.includes('첫 문장은 브랜드 이름을 주어로'))
check('프롬프트: 경쟁사 수치 금지', withHints.system.includes('경쟁사 이름 · 수치는 쓰지 않는다'))
check('프롬프트: 근거 블록은 질문 다음 · 팩트 그래프 앞', /우리가 밀린 질문\):\n- 가상시 숙소 추천해줘\n- 가상시 조용한 숙소는\?\n\n질문별 근거\(최근 측정 — 기회 점수 높은 순\):\n- 가상시 조용한 숙소는\?\n {2}→ 경쟁사 자리 · 기회 70\.0/.test(withHints.user), withHints.user)
check('프롬프트: 근거 줄 두 개', (withHints.user.match(/\n {2}→ /g) ?? []).length === 2)
check('프롬프트: 팩트 그래프는 그대로 끝에', withHints.user.endsWith('- [location] 위치: 가상역 도보 5분'))
const en = buildContentBriefPrompt({ ...base, language: 'en', hints: briefHintsFor(base.action.questionTexts, rows) })
check('프롬프트: 영어 규칙과 함께 붙는다', en.system.includes('4-4.') && en.system.includes('영어 원고'))

console.log(`${failed === 0 ? '✓' : '✗'} verify-brief-hints: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
