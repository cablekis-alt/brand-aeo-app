/**
 * 판정 응답 모양 검사(server/judgeShape.ts)를 확인한다. AI는 부르지 않는다.
 *
 * 왜: 판정 모델이 형식을 어긴 답을 돌려주면 parseJsonLoose가 답 속 안쪽 조각을 집어, 브랜드 언급 판정에 targetBrand가 없는 값으로
 * 측정 전체가 「Cannot read properties of undefined (reading 'mentioned')」로 멈췄다(2026-11-29 에이아이오투오).
 *
 *   npx tsx scripts/verify-judge-shape.ts
 */
import { parseJsonLoose } from '../server/jsonParse'
import { isBrandMentionResult, isCitationResult, isFactCheckResult, isRecommendationOrderResult, judgeShapeError, judgeWithRetry } from '../server/judgeShape'

const checks: [string, boolean][] = []
const ok = (label: string, cond: boolean) => checks.push([label, cond])

// 1) 정상 답은 통과
const good = { targetBrand: { mentioned: true, mentionCount: 1, mentions: [{ mentionOrder: 1, sentence: '가상 브랜드', sentiment: 'neutral', matchedAlias: '가상' }] }, competitorMentions: [{ name: '경쟁', mentionCount: 1, mentions: [] }] }
ok('브랜드 언급: 정상 답은 통과', isBrandMentionResult(good))
ok('브랜드 언급: 경쟁사 칸이 없어도 통과(빈 목록으로 다룸)', isBrandMentionResult({ targetBrand: { mentioned: false } }))

// 2) 실패 재현 — 바깥 객체가 끊겨 parseJsonLoose가 안쪽 조각(문장 하나)을 집는다
const truncated = '판정 결과입니다.\n{"targetBrand": {"mentioned": true, "mentions": [{"mentionOrder": 1, "sentence": "가상 브랜드를 추천", "sentiment": "positive", "matchedAlias": "가상"}'
const picked = parseJsonLoose<unknown>(truncated)
ok('재현: 끊긴 답에서 parseJsonLoose가 targetBrand 없는 안쪽 조각을 집는다', picked !== null && typeof picked === 'object' && !('targetBrand' in (picked as object)))
ok('브랜드 언급: 그 조각은 형식 오류로 거른다(예전에는 여기서 측정 전체가 멈췄다)', !isBrandMentionResult(picked))
ok('브랜드 언급: 읽지 못한 답(null) · targetBrand 없음 · mentioned가 참거짓 아님은 거른다', !isBrandMentionResult(null) && !isBrandMentionResult({}) && !isBrandMentionResult({ targetBrand: { mentioned: 'yes' } }))
ok('브랜드 언급: 경쟁사 칸이 목록이 아니거나 이름이 없으면 거른다', !isBrandMentionResult({ targetBrand: { mentioned: true }, competitorMentions: {} }) && !isBrandMentionResult({ targetBrand: { mentioned: true }, competitorMentions: [{}] }))

// 3) 출처 · 순위 · 사실성
ok('출처: citations 목록과 raw 주소가 있어야 통과', isCitationResult({ citations: [{ raw: 'https://a.example', ownerType: 'unknown' }] }) && isCitationResult({ citations: [] }) && !isCitationResult({ citations: [{}] }) && !isCitationResult({}))
ok('순위: ranking 목록과 entity가 있어야 통과', isRecommendationOrderResult({ ranking: [{ rank: 1, entity: '가상', basis: null }], topRecommendation: '가상' }) && isRecommendationOrderResult({ ranking: [] }) && !isRecommendationOrderResult({ ranking: [{ rank: 1 }] }) && !isRecommendationOrderResult(null))
ok('사실성: claims 목록이어야 통과', isFactCheckResult({ claims: [] }) && !isFactCheckResult({ claims: 'x' }))

// 4) 멈출 때 문구
const err = judgeShapeError('mention', 'c1-010', 'gemini')
ok('멈춤 문구: 판정 종류 · 엔진 · 질문 · 다시 측정 안내', err.message.includes('판정 응답 형식 오류(브랜드 언급)') && err.message.includes('gemini · c1-010') && err.message.includes('다시 측정'))

ok('멈춤 문구: 빈 답이면 「판정 응답 없음」 · 횟수', judgeShapeError('fact', 'v6-009', 'perplexity', 'empty', 3).message.startsWith('판정 응답 없음(사실성) — 판정 엔진이 3번 모두 답을 주지 않았습니다'))

// 5) 다시 묻기 — 빈 답 · 형식 불일치는 쉬고 다시, 끝내 안 되면 사실성은 판정 없음 · 나머지는 멈춤(2026-11-29 v0.4.94 사실성 빈 답으로 측정 멈춤)
{
  const goodText = JSON.stringify(good)
  const seq = (texts: string[]) => {
    let i = 0
    return async () => ({ text: texts[Math.min(i++, texts.length - 1)]! })
  }
  const slept: number[] = []
  const quiet = { sleep: async (ms: number) => void slept.push(ms), warn: () => {} }
  const r1 = await judgeWithRetry({ kind: 'mention', questionId: 'q', engine: 'gemini', ask: seq(['', truncated, goodText]), valid: isBrandMentionResult, ...quiet })
  ok('다시 묻기: 빈 답 → 형식 불일치 → 정상이면 세 번째 답을 쓴다 · 호출 3건 모두 센다', r1.value.targetBrand.mentioned === true && r1.calls.length === 3 && !r1.fellBack)
  ok('다시 묻기: 묻기 사이에 2초 · 5초 쉰다', slept.join() === '2000,5000')
  const r2 = await judgeWithRetry({ kind: 'fact', questionId: 'v6-009', engine: 'perplexity', ask: seq(['']), valid: isFactCheckResult, fallback: { claims: [] }, ...quiet })
  ok('다시 묻기: 사실성은 끝내 빈 답이면 판정 없음(주장 0건)으로 두고 멈추지 않는다', r2.fellBack && r2.value.claims.length === 0 && r2.calls.length === 3)
  let thrown = ''
  try {
    await judgeWithRetry({ kind: 'mention', questionId: 'c1-010', engine: 'gemini', ask: seq(['']), valid: isBrandMentionResult, ...quiet })
  } catch (e) {
    thrown = (e as Error).message
  }
  ok('다시 묻기: 브랜드 언급은 끝내 빈 답이면 「판정 응답 없음」으로 멈춘다(안 불림으로 채우지 않음)', thrown.startsWith('판정 응답 없음(브랜드 언급)'))
  let thrown2 = ''
  try {
    await judgeWithRetry({ kind: 'rank', questionId: 'c1-001', engine: 'openai', ask: seq(['{"x":1}']), valid: isRecommendationOrderResult, ...quiet })
  } catch (e) {
    thrown2 = (e as Error).message
  }
  ok('다시 묻기: 형식이 계속 틀리면 「판정 응답 형식 오류」로 멈춘다', thrown2.startsWith('판정 응답 형식 오류(추천 순위)'))
}

let failed = 0
for (const [label, pass] of checks) {
  console.log(`${pass ? '✓' : '✗'} ${label}`)
  if (!pass) failed += 1
}
if (failed > 0) {
  console.error(`\n${failed}건 실패`)
  process.exit(1)
}
console.log(`\n모두 통과 (${checks.length}건)`)
