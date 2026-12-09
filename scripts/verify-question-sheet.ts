/**
 * 질문지 엑셀(src/lib/questionSheet.ts · src/lib/xlsxWriter.ts)을 확인한다. 네트워크 · LLM 없음, 데이터는 손으로 쓴 가짜다.
 *
 * 무엇을 보나: zip 구조(로컬 헤더 · 중앙 디렉터리 · CRC) · 필수 파트 · XML 특수 문자 · 시트 이름 · 틀 고정 · 자동 필터 · 병합 ·
 * 엔진 칸 규칙(O · X · 되물음 · 빈칸) · 순위(가장 좋은 순위 · '-') · 자사 출처 엔진 수 · 언급 문장 예시(마크다운 걷음) · 묶음(코호트 ·
 * 전용 · 이름 넣음 · 실증) · 질문 열 머리글(한국어 · 영어) · 수식과 캐시 값 · 스코어카드 없음 · 측정 전(엔진 0) · 파일 이름(긴 영어 이름에서도
 * .xlsx가 남음).
 *
 * 실행: npx tsx scripts/verify-question-sheet.ts
 */
import { buildQuestionSheets, GROUP_LABEL, questionSheetFileName, questionSheetRows, type QuestionSheetInput } from '../src/lib/questionSheet'
import { buildXlsx, colName, xmlText, zipStore } from '../src/lib/xlsxWriter'
import type { WeeklyScorecard } from '../src/prompts/b8-report'
import type { QuestionRepeatAnalysis, QuestionSpec } from '../src/lib/types'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

// ── zip 읽기(검사용) ──
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of data) {
    crc ^= b
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}
function unzip(buf: Uint8Array): Map<string, string> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const end = buf.length - 22
  if (v.getUint32(end, true) !== 0x06054b50) throw new Error('끝 레코드 없음')
  const count = v.getUint16(end + 10, true)
  let p = v.getUint32(end + 16, true)
  const out = new Map<string, string>()
  const dec = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('중앙 디렉터리 서명 틀림')
    const crc = v.getUint32(p + 16, true)
    const size = v.getUint32(p + 20, true)
    const nameLen = v.getUint16(p + 28, true)
    const off = v.getUint32(p + 42, true)
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen))
    if (v.getUint32(off, true) !== 0x04034b50) throw new Error(`로컬 헤더 서명 틀림: ${name}`)
    const lName = v.getUint16(off + 26, true)
    const data = buf.subarray(off + 30 + lName, off + 30 + lName + size)
    if (crc32(data) !== crc) throw new Error(`CRC 틀림: ${name}`)
    out.set(name, dec.decode(data))
    p += 46 + nameLen
  }
  return out
}
/** 아주 단순한 짝 맞춤 검사 — 여는 태그와 닫는 태그가 같은 순서로 닫히는지. */
function wellFormed(xml: string): boolean {
  const stack: string[] = []
  for (const m of xml.replace(/<\?[^>]*\?>/g, '').matchAll(/<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m
    if (self) continue
    if (close) {
      if (stack.pop() !== name) return false
    } else stack.push(name)
  }
  return stack.length === 0 && !/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/.test(xml)
}

// ── 1. 작성기 낱개 ──
check('colName A', colName(0) === 'A')
check('colName Z', colName(25) === 'Z')
check('colName AA', colName(26) === 'AA')
check('colName AZ', colName(51) === 'AZ')
check('xmlText 특수 문자', xmlText('a<b>&"c"') === 'a&lt;b&gt;&amp;&quot;c&quot;')
check('xmlText 제어 문자 지움 · 줄바꿈 남김', xmlText('a\u0001b\nc') === 'ab\nc')
{
  const z = unzip(zipStore([{ name: '한글.txt', data: new TextEncoder().encode('가나다') }]))
  check('zipStore 한글 이름 · 내용 왕복', z.get('한글.txt') === '가나다')
}

// ── 2. 가짜 질문지 · 판정 ──
const q = (id: string, version: string, category: QuestionSpec['category'], extra: Partial<QuestionSpec> = {}): QuestionSpec => ({
  questionId: id,
  text: `Question ${id} — what & which <best>?`,
  category,
  stage: 'learn',
  topic: '주제 A',
  industry: '관광청',
  region: '에스토니아 탈린 (영어 질문)',
  containsBrandName: category !== 'category-agnostic',
  version,
  ...extra,
})
const questions: QuestionSpec[] = [
  q('c1-001', 'c1', 'category-agnostic'),
  q('c1-002', 'c1', 'category-agnostic', { stage: 'consider' }),
  q('v4-001', 'v4', 'category-agnostic', { stage: 'decide' }),
  q('v4-002', 'v4', 'category-agnostic', { probe: true }),
  q('v3-001', 'v3', 'brand-direct', { stage: 'consider' }),
  q('v1-009', 'v1', 'comparison', { stage: undefined, text: 'A vs B 어느 쪽이 나을까요?' }),
]
const a = (questionId: string, engine: string, callIndex: number, mentioned: boolean, extra: Partial<QuestionRepeatAnalysis> = {}): QuestionRepeatAnalysis =>
  ({
    questionId,
    engine,
    callIndex,
    mentioned,
    mentionSentences: mentioned ? [{ sentence: `**Brand X** is great for ${questionId}.`, sentiment: 'positive' }] : [],
    competitorMentions: [],
    shareOfMention: 0,
    citations: [],
    topRecommendation: null,
    brandRank: null,
    factualityClaims: [],
    factualitySupported: 0,
    factualityContradicted: 0,
    brandOwnedCitation: false,
    ...extra,
  }) as QuestionRepeatAnalysis
const analyses: QuestionRepeatAnalysis[] = [
  // c1-001: openai O(순위 3, 2회 중 1회) · gemini X · perplexity 되물음
  a('c1-001', 'openai', 0, false),
  a('c1-001', 'openai', 1, true, { brandRank: 3, brandOwnedCitation: true }),
  a('c1-001', 'gemini', 0, false),
  a('c1-001', 'gemini', 1, false),
  a('c1-001', 'perplexity', 0, false, { clarifying: true }),
  a('c1-001', 'perplexity', 1, false, { clarifying: true }),
  // c1-002: 셋 다 X
  a('c1-002', 'openai', 0, false),
  a('c1-002', 'gemini', 0, false),
  a('c1-002', 'perplexity', 0, false),
  // v4-001: gemini O 순위 없음 · perplexity O 순위 1 · 4 → 1, openai 응답 없음
  a('v4-001', 'gemini', 0, true),
  a('v4-001', 'perplexity', 0, true, { brandRank: 4, brandOwnedCitation: true }),
  a('v4-001', 'perplexity', 1, true, { brandRank: 1 }),
  // v3-001: 셋 다 O
  a('v3-001', 'openai', 0, true, { brandRank: 1 }),
  a('v3-001', 'gemini', 0, true),
  a('v3-001', 'perplexity', 0, true),
]
const scorecard = {
  tenantId: 'demo-en',
  weekOf: '2026-W50',
  industry: '관광청',
  region: '에스토니아 탈린 (영어 질문)',
  brandName: 'Brand X',
  aeoScore: { current: 46, ma4: 46, previousWeek: null, ciLow: 40, ciHigh: 52 },
  mentionRate: 0.25,
  shareOfMention: null,
  avgRecommendationRank: 2,
  rankedResponses: 3,
  factualityScore: null,
  brandOwnedCitationRate: 0.1,
  cohortRank: { position: 1, totalTenants: 6 },
  hallucinationFlags: [],
  judgeEngine: 'claude',
  judgeModel: 'claude-sonnet-5-5',
  modelsUsed: { openai: 'gpt-x', gemini: 'gemini-y' },
  repeatsPerQuestion: 2,
} as WeeklyScorecard
const base: QuestionSheetInput = {
  brandName: 'Brand X & Co',
  industry: '관광청',
  region: '에스토니아 탈린 (영어 질문)',
  english: true,
  bank: { version: 'v4', generatedAt: '2026-12-08T10:00:00.000Z', questions },
  weekOf: '2026-W50',
  analyses,
  scorecard,
  peers: [
    { brandName: 'Brand X & Co', aeoScore: 46, mentionRate: 0.25, self: true },
    { brandName: 'Rival <One>', aeoScore: 30, mentionRate: 0.15, self: false },
  ],
  createdIso: '2026-12-09T05:06:07.890Z',
}

// ── 3. 행 규칙 ──
const engines = ['openai', 'gemini', 'perplexity']
const rows = questionSheetRows(base, engines)
const byId = new Map(rows.map((r) => [r.q.questionId, r]))
const r1 = byId.get('c1-001')!
check('O: 반복 중 한 번이라도 언급', r1.mention.openai === 'O')
check('X: 답했는데 언급 없음', r1.mention.gemini === 'X')
check('되물음: 모두 되물음', r1.mention.perplexity === '되물음')
check('순위 3', r1.rank.openai === 3)
check('자사 출처 엔진 수 1', r1.ownedEngines === 1)
check('예시는 마크다운 걷음 · 엔진 이름', r1.example === '[ChatGPT] Brand X is great for c1-001.', r1.example)
const r3 = byId.get('v4-001')!
check('빈칸: 응답 없음', r3.mention.openai === '')
check('가장 좋은 순위 1', r3.rank.perplexity === 1)
check('언급됐지만 순위 없음은 null', r3.rank.gemini === null)
check('예시는 엔진 순서대로 첫 언급(Gemini)', r3.example.startsWith('[Gemini]'), r3.example)
check('묶음 코호트', r1.group === 'cohort')
check('묶음 전용', r3.group === 'own')
check('묶음 실증', byId.get('v4-002')!.group === 'probe')
check('묶음 이름 넣은 질문', byId.get('v3-001')!.group === 'named' && byId.get('v1-009')!.group === 'named')

// ── 4. 파일 전체 ──
const sheets = buildQuestionSheets(base)
const bytes = buildXlsx(sheets, { title: 'Brand X & Co 질문지 v4', createdIso: base.createdIso })
const z = unzip(bytes)
for (const part of ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) {
  check(`파트 있음 ${part}`, z.has(part))
  const x = z.get(part) ?? ''
  check(`XML 짝 맞음 ${part}`, wellFormed(x))
}
const wb = z.get('xl/workbook.xml')!
check('시트 이름 요약 · 질문지', /<sheet name="요약"[^>]*r:id="rId1"\/><sheet name="질문지"[^>]*r:id="rId2"\/>/.test(wb))
check('필터 이름 정의', wb.includes(`'질문지'!$A$1:$Q$7`), wb.match(/<definedName[^>]*>[^<]*/)?.[0])
check('core 시각 초까지', z.get('docProps/core.xml')!.includes('2026-12-09T05:06:07Z'))
check('core 제목 이스케이프', z.get('docProps/core.xml')!.includes('Brand X &amp; Co 질문지 v4'))

const qx = z.get('xl/worksheets/sheet2.xml')!
check('틀 고정 H열 · 1행', qx.includes('xSplit="8" ySplit="1" topLeftCell="I2"'))
check('자동 필터 A1:Q7', qx.includes('<autoFilter ref="A1:Q7"/>'))
check('머리글 영문 원문', qx.includes('질문 (영문 원문)'))
check('엔진 머리글 순서', /ChatGPT 언급.*Gemini 언급.*Perplexity 언급.*언급 엔진 수.*ChatGPT 순위.*Gemini 순위.*Perplexity 순위.*자사 출처 인용 엔진 수.*언급 문장 예시/.test(qx))
check('질문 글 이스케이프', qx.includes('what &amp; which &lt;best&gt;?'))
check('언급 엔진 수 수식 + 캐시', qx.includes('<c r="L2" s="7"><f>COUNTIF(I2:K2,&quot;O&quot;)</f><v>1</v></c>'), qx.match(/<c r="L2"[^/]*?<\/c>/)?.[0])
check('셋 다 O 행 캐시 3', /<c r="L6"[^>]*><f>COUNTIF\(I6:K6,&quot;O&quot;\)<\/f><v>3<\/v><\/c>/.test(qx))
check('순위 없는 언급은 -', /<c r="N4"[^>]*t="inlineStr"><is><t xml:space="preserve">-<\/t>/.test(qx))
check('응답 없는 엔진 순위는 빈칸(서식만)', /<c r="M4" s="\d+"\/>/.test(qx), qx.match(/<c r="M4"[^>]*>/)?.[0])
check('옛 질문 단계 (추정)', qx.includes('(추정)'))

const sx = z.get('xl/worksheets/sheet1.xml')!
check('제목 줄', sx.includes('Brand X &amp; Co — 질문지 v4 · 2026년 50주차 측정'))
check('질문 언어 영어', sx.includes('영어(질문은 영문 원문 그대로)'))
check('엔진 · 모델', sx.includes('ChatGPT gpt-x · Gemini gemini-y · Perplexity'))
check('판정 모델', sx.includes('Claude claude-sonnet-5-5'))
check('점수 46', /<c r="B12" s="7"><v>46<\/v><\/c>/.test(sx), sx.match(/<row r="12".*?<\/row>/)?.[0])
check('언급률 백분율 칸', /<c r="B13" s="8"><v>0.25<\/v>/.test(sx))
check('평균 순위 소수', /<c r="B14" s="9"><v>2<\/v>/.test(sx))
const scoredFormula = `COUNTIF('질문지'!$C$2:$C$7,&quot;${GROUP_LABEL.cohort}&quot;)+COUNTIF('질문지'!$C$2:$C$7,&quot;${GROUP_LABEL.own}&quot;)`
check('점수 질문 수 수식 · 캐시 3(실증 · 이름 넣음 뺌)', sx.includes(`<f>${scoredFormula}</f><v>3</v>`))
check('응답 칸 수 9', /<f>B19\*3<\/f><v>9<\/v>/.test(sx), sx.match(/<row r="20".*?<\/row>/)?.[0])
// 점수 질문: c1-001 O 1 · c1-002 0 · v4-001 O 2 → 3칸 / 9칸
check('언급된 칸 3', /SUMPRODUCT\(\(\('질문지'!\$C\$2:\$C\$7=&quot;① 코호트 공통&quot;\)\+\('질문지'!\$C\$2:\$C\$7=&quot;② 브랜드 전용\(이름 없음\)&quot;\)\)\*'질문지'!\$L\$2:\$L\$7\)<\/f><v>3<\/v>/.test(sx))
check('다시 센 언급률 1/3', sx.includes(`<f>IFERROR(B21/B20,0)</f><v>${3 / 9}</v>`))
check('반복 2회 안내', sx.includes('반복이 2회 이상이라 앱 언급률(응답 단위)과 다를 수 있습니다'))
check('이름 넣은 질문 언급 칸 3', /&quot;③ 이름 넣은 질문&quot;\)\*'질문지'!\$L\$2:\$L\$7\)<\/f><v>3<\/v>/.test(sx))
check('실증 묶음 줄 있음', sx.includes('④ 실증 질문(점수 미포함)'))
check('구성 COUNTIFS 수식', sx.includes(`COUNTIFS('질문지'!$C$2:$C$7,$A`))
check('추정 단계 안내', sx.includes('단계 기록이 없는 옛 질문 1개'))
check('비교 그룹 우리 표시', sx.includes('Brand X &amp; Co (우리)'))
check('비교 그룹 이스케이프', sx.includes('Rival &lt;One&gt;'))
check('주석 병합', /<mergeCells count="4">/.test(sx))

// ── 5. 한국어 · 측정 전 · 스코어카드 없음 ──
{
  const ko = buildQuestionSheets({ ...base, english: false, region: '전북 군산', analyses: [], scorecard: null, peers: [] })
  const kz = unzip(buildXlsx(ko, { title: 't', createdIso: base.createdIso }))
  const kq = kz.get('xl/worksheets/sheet2.xml')!
  const ks = kz.get('xl/worksheets/sheet1.xml')!
  check('한국어 머리글 「질문」', kq.includes('>질문<') && !kq.includes('영문 원문'))
  check('측정 전: 엔진 열 없음(언급 엔진 수 칸은 남김 — 요약 수식이 가리킴) · 필터 A1:K7', kq.includes('<autoFilter ref="A1:K7"/>'), kq.match(/<autoFilter[^>]*>/)?.[0])
  check('측정 전 엔진 안내', ks.includes('측정 기록 없음'))
  check('스코어카드 없음 안내', ks.includes('이 주차의 스코어카드가 없습니다.'))
  check('비교 그룹 절 없음', !ks.includes('같은 주 비교 그룹'))
  check('XML 짝 맞음(한국어)', wellFormed(kq) && wellFormed(ks))
}

// ── 6. 파일 이름 ──
const long = questionSheetFileName({ ...base, brandName: 'Keimyung University Dongsan Medical Center / KMU: "Dongsan"' })
check('긴 영어 이름에서도 .xlsx', long.endsWith('_영문질문지_v4_2026-12-09.xlsx'), long)
check('금지 문자 없음', !/[\\/:*?"<>|]/.test(long), long)
check('한글 질문지 이름', questionSheetFileName({ ...base, english: false, brandName: '군산각' }) === '군산각_한글질문지_v4_2026-12-09.xlsx')

console.log(`verify-question-sheet: ${passed} 통과 · ${failed} 실패`)
if (failed) process.exit(1)
