/**
 * 남의 등록 주소를 자사로 적은 판정 바로잡기(src/lib/ownedEntry.ts ownerTypeResolver · server/ownedDomainsEditor.ts fixForeignOwned)를 확인한다.
 * 임시 폴더를 APP_DATA_DIR로 쓰고 가짜 브랜드만 만든다. AI는 부르지 않는다.
 *
 * 왜: 판정 모델이 같은 상위 도메인 · 판매 관계를 보고 남의 주소를 자사로 적었다 — 스테이,머뭄 ← 군산각 gunsan.webforai.kr,
 * 기가요 ← KT스카이라이프 m.skylife.co.kr(2026-12-15). 자사 주소 목록이 비었거나 짧은 브랜드가 많아 목록 밖 자사는 그대로 둔다.
 *
 *   npx tsx scripts/verify-foreign-owned.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ownerTypeResolver } from '../src/lib/ownedEntry'

const dir = mkdtempSync(path.join(tmpdir(), 'verify-foreign-owned-'))
process.env.APP_DATA_DIR = dir
process.env.BLOB_READ_WRITE_TOKEN = ''
process.env.BLOB_STORE_ID = ''
process.env.USE_MOCK_ENGINES = 'true'

const checks: [string, boolean][] = []
const ok = (label: string, cond: boolean) => checks.push([label, cond])
const writeJson = (rel: string, value: unknown) => {
  const file = path.join(dir, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value))
}
const readJson = <T>(rel: string): T => JSON.parse(readFileSync(path.join(dir, rel), 'utf-8')) as T

// ── 규칙(순수) ──
const holders = [
  { tenantId: 'stay', ownedDomains: ['stay.hub.example'], competitors: [{ domains: ['rival.example'] }] },
  { tenantId: 'town', ownedDomains: ['town.hub.example', 'blog.naver.com/townblog'] },
  { tenantId: 'town-national', ownedDomains: ['town.hub.example'] },
  { tenantId: 'parent', ownedDomains: ['hub.example'] },
  { tenantId: 'carrier', ownedDomains: ['carrier.example'] },
]
const stay = ownerTypeResolver(holders[0]!, holders)
const town = ownerTypeResolver(holders[1]!, holders)
const parent = ownerTypeResolver(holders[3]!, holders)
ok('내 주소는 판정과 관계없이 자사', stay('https://stay.hub.example/a', 'unknown') === 'brand-owned')
ok('다른 브랜드 주소를 자사로 적었으면 unknown', stay('https://town.hub.example/guide', 'brand-owned') === 'unknown')
ok('다른 브랜드의 다른 하위 사이트는 판정 그대로', stay('https://shop2.carrier.example/x', 'brand-owned') === 'brand-owned')
ok('경쟁사 주소를 자사로 적었으면 competitor-owned', stay('https://www.rival.example/', 'brand-owned') === 'competitor-owned')
ok('목록 밖 · 남의 주소도 아니면 판정 그대로(자사)', stay('https://unlisted.example/', 'brand-owned') === 'brand-owned')
ok('자사가 아닌 판정은 남의 주소여도 그대로', stay('https://town.hub.example/guide', 'third-party-ugc') === 'third-party-ugc')
ok('범위 변형(같은 홈페이지)은 남이 아님', ownerTypeResolver(holders[2]!, holders)('https://town.hub.example/a', 'unknown') === 'brand-owned')
ok('블로그 줄은 그 아이디 글만 남의 주소', stay('https://blog.naver.com/townblog/1', 'brand-owned') === 'unknown' && stay('https://blog.naver.com/someone/1', 'brand-owned') === 'brand-owned')
ok('내 주소 아래 남의 더 구체적인 주소는 남의 것', parent('https://stay.hub.example/a', 'brand-owned') === 'unknown' && parent('https://hub.example/', 'unknown') === 'brand-owned')
ok('자사 주소가 없는 브랜드도 남의 주소는 바로잡음', ownerTypeResolver({ tenantId: 'none' }, holders)('https://carrier.example/', 'brand-owned') === 'unknown')
const twins = [
  { tenantId: 'clinic', brandName: '가상의원', ownedDomains: ['clinic.example'] },
  { tenantId: 'clinic-en', brandName: 'Fake Clinic', aliases: ['Fake Clinic'], ownedDomains: ['clinic-en.example'] },
  { tenantId: 'clinic2', brandName: '가상 의원', ownedDomains: ['clinic2.example'] },
  { tenantId: 'comp-x', brandName: '다른곳', aliases: ['가상의원'], ownedDomains: ['dup.example'] },
  { tenantId: 'stranger', brandName: '남남', ownedDomains: ['stranger.example'] },
]
const clinic = ownerTypeResolver(twins[0]!, twins)
ok('같은 곳 따로 등록: 영어판 id · 띄어쓰기만 다른 이름 · 별칭 같은 곳은 남이 아님',
  clinic('https://clinic-en.example/', 'brand-owned') === 'brand-owned' && clinic('https://clinic2.example/', 'brand-owned') === 'brand-owned' &&
  clinic('https://dup.example/', 'brand-owned') === 'brand-owned')
const dept = [
  { tenantId: 'gsps', brandName: '강남세브란스성형외과', ownedDomains: ['gsps.example'] },
  { tenantId: 'gsh', brandName: '강남세브란스병원', ownedDomains: ['hospital.example'] },
]
ok('한 곳으로 볼 등록(병원 · 진료과)은 남이 아님', ownerTypeResolver(dept[0]!, dept)('https://hospital.example/ps', 'brand-owned') === 'brand-owned')
ok('이름 · 별칭 · id가 다른 곳은 남', clinic('https://stranger.example/', 'brand-owned') === 'unknown')
const plat = [
  { tenantId: 'city-a', brandName: '가 시 지도', ownedDomains: ['platform.example'] },
  { tenantId: 'city-b', brandName: '나 시 지도', ownedDomains: [] },
]
ok('플랫폼 바탕 주소로 등록한 곳 아래 다른 사이트는 남의 것이 아님', ownerTypeResolver(plat[1]!, plat)('https://citb.platform.example/', 'brand-owned') === 'brand-owned')
ok('흔한 앞머리(m · www)는 같은 사이트', stay('https://m.carrier.example/x', 'brand-owned') === 'unknown' && stay('https://www.carrier.example/', 'brand-owned') === 'unknown')
ok('town은 자기 블로그를 자사로', town('https://m.blog.naver.com/townblog/2', 'unknown') === 'brand-owned')

try {
  const editor = await import('../server/ownedDomainsEditor')
  const { aggregateWeeklyMetrics, ciBounds } = await import('../server/aggregate')
  const { movingAverage4 } = await import('../server/scoring')
  const { FileResultStore } = await import('../server/store')
  type Analysis = import('../server/types').QuestionRepeatAnalysis
  type Card = import('../src/prompts/b8-report').WeeklyScorecard
  const store = new FileResultStore()

  const base = { engines: ['gemini'], questionBankSize: 3, questionBankVersion: 'v1', repeatsPerQuestion: 1, factGraph: [] }
  writeJson('tenants.overlay.json', [
    { ...base, tenantId: 'fa', brandName: '가상 숙소', aliases: ['가상 숙소'], ownedDomains: ['fa.hub.example'], industry: '펜션', region: '가상시', competitors: [{ name: '경쟁 하나', aliases: ['경쟁 하나'], domains: ['rival.example'] }] },
    { ...base, tenantId: 'fb', brandName: '이웃 가게', aliases: ['이웃 가게'], ownedDomains: ['fb.hub.example'], industry: '관광', region: '가상시', competitors: [] },
  ])
  const questions = ['q1', 'q2', 'q3'].map((questionId) => ({
    questionId, text: questionId, category: 'category-agnostic', industry: '펜션', region: '가상시', containsBrandName: false, version: 'v1',
  }))
  writeJson('data/fa/question-bank/v1.json', { version: 'v1', generatedAt: '2026-12-01', questions })
  const cite = (raw: string, ownerType: string) => ({ raw, domain: new URL(raw).hostname, ownerType, supportsBrandMention: false })
  const analysis = (questionId: string, citations: ReturnType<typeof cite>[]): Analysis => ({
    questionId, engine: 'gemini', callIndex: 0, mentioned: false, mentionSentences: [], competitorMentions: [], shareOfMention: 0,
    citations, topRecommendation: null, brandRank: null, factualityClaims: [], factualitySupported: 0, factualityContradicted: 0,
    brandOwnedCitation: citations.some((c) => c.ownerType === 'brand-owned'),
  }) as unknown as Analysis
  const week = (): Analysis[] => [
    analysis('q1', [cite('https://fa.hub.example/a', 'brand-owned')]),
    analysis('q2', [cite('https://fb.hub.example/guide', 'brand-owned'), cite('https://news.example/x', 'third-party-authority')]),
    analysis('q3', [cite('https://rival.example/p', 'brand-owned'), cite('https://unlisted.example/', 'brand-owned')]),
  ]
  const tenantLike = { competitors: [{ name: '경쟁 하나' }] }
  const cardFor = (weekOf: string, analyses: Analysis[], prior: number[]): Card => {
    const m = aggregateWeeklyMetrics(tenantLike, questions as never, analyses)
    return {
      tenantId: 'fa', weekOf, industry: '펜션', region: '가상시', brandName: '가상 숙소',
      aeoScore: { current: m.score, ma4: Math.round(movingAverage4([...prior, m.score])), previousWeek: prior.at(-1) ?? null, ...ciBounds(m.score, m.ciMargin) },
      mentionRate: m.mentionRate, shareOfMention: m.shareOfMention, shareOfMentionMentions: m.shareOfMentionMentions,
      avgRecommendationRank: m.avgRecommendationRank, rankedResponses: m.rankedResponses, factualityScore: m.factualityScore,
      brandOwnedCitationRate: m.brandOwnedCitationRate, hallucinationFlags: m.hallucinationFlags, enginesUsed: m.enginesUsed,
      questionBankVersion: 'v1', cohortRank: { position: 1, totalTenants: 1, members: [] },
    } as unknown as Card
  }
  const a49 = week()
  const c49 = cardFor('2026-W49', a49, [])
  writeJson('data/fa/2026-W49/question-analyses.json', a49)
  writeJson('data/fa/2026-W49/scorecard.json', c49)
  writeJson('data/fa/scorecard-history.json', [c49])
  writeJson('data/fa/2026-W49/runs/run-1/question-analyses.json', a49)
  writeJson('data/fa/2026-W49/runs/run-1/scorecard.json', c49)
  writeJson('data/fa/2026-W49/runs/run-1/run.json', { runId: 'run-1', tenantId: 'fa', weekOf: '2026-W49', startedAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T01:00:00.000Z', selfOnly: false, inCohortRun: false, weekCard: 'saved', engines: {}, engineIssues: [], contextFingerprint: 'fp' })

  // ── 미리보기: 쓰지 않는다 ──
  const before = readFileSync(path.join(dir, 'data/fa/2026-W49/question-analyses.json'), 'utf-8')
  const dry = await editor.fixForeignOwned('fa', store, false)
  ok('미리보기: 주 파일 2건(남의 주소 · 경쟁사) · 회차 2건', dry.changed === 2 && dry.runChanged === 2 && dry.runs === 1)
  ok('미리보기: 파일 그대로 · 백업 없음', readFileSync(path.join(dir, 'data/fa/2026-W49/question-analyses.json'), 'utf-8') === before && dry.backupDir === null)
  ok('미리보기: 자사 인용률이 내려감', dry.weeks.length === 1 && dry.weeks[0]!.rateAfter < dry.weeks[0]!.rateBefore)

  // ── 적용 ──
  const done = await editor.fixForeignOwned('fa', store, true)
  const after = readJson<Analysis[]>('data/fa/2026-W49/question-analyses.json')
  ok('적용: 다른 브랜드 주소 → unknown', after[1]!.citations[0]!.ownerType === 'unknown' && after[1]!.brandOwnedCitation === false)
  ok('적용: 경쟁사 주소 → competitor-owned · 목록 밖은 자사 그대로', after[2]!.citations[0]!.ownerType === 'competitor-owned' && after[2]!.citations[1]!.ownerType === 'brand-owned')
  ok('적용: 내 주소 자사 그대로', after[0]!.citations[0]!.ownerType === 'brand-owned')
  const card = readJson<Card>('data/fa/2026-W49/scorecard.json')
  const want = aggregateWeeklyMetrics(tenantLike, questions as never, after)
  ok('적용: 카드 자사 인용률 · 점수 다시 셈', Math.abs(card.brandOwnedCitationRate - want.brandOwnedCitationRate) < 1e-9 && card.aeoScore.current === want.score)
  ok('적용: 히스토리도', readJson<Card[]>('data/fa/scorecard-history.json')[0]!.brandOwnedCitationRate === card.brandOwnedCitationRate)
  ok('적용: 회차 판정 · 카드도', readJson<Analysis[]>('data/fa/2026-W49/runs/run-1/question-analyses.json')[1]!.citations[0]!.ownerType === 'unknown' &&
    readJson<Card>('data/fa/2026-W49/runs/run-1/scorecard.json').brandOwnedCitationRate === card.brandOwnedCitationRate)
  ok('적용: 판정 맥락 지문 그대로', readJson<{ contextFingerprint: string }>('data/fa/2026-W49/runs/run-1/run.json').contextFingerprint === 'fp')
  const backup = done.backupDir ? path.join(dir, 'data/fa', done.backupDir) : ''
  ok('적용: 백업에 옛 판정', Boolean(backup) && existsSync(path.join(backup, '2026-W49/question-analyses.json')) &&
    readFileSync(path.join(backup, '2026-W49/question-analyses.json'), 'utf-8') === before)
  const again = await editor.fixForeignOwned('fa', store, true)
  ok('두 번째: 바꿀 것 없음 · 백업 안 만듦', again.changed === 0 && again.runChanged === 0 && again.backupDir === null &&
    readdirSync(path.join(dir, 'data/fa')).filter((d) => d.startsWith('before-foreign-owned-')).length === 1)
} finally {
  rmSync(dir, { recursive: true, force: true })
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
