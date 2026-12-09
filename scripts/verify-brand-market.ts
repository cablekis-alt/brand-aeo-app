/**
 * 등록 화면 시장 판별(src/lib/brandMarket.ts)을 확인한다. AI는 부르지 않는다.
 *
 * 왜: 자동 채우기가 해외 브랜드를 한국 브랜드로 다뤄 칸이 비거나 한국식 값이 들어갔다(visittallinn.ee, 2026-12-08~09).
 * 판별이 해외로 기울면 한국 브랜드가 해외판 추론을 타 회귀가 생기므로, 한국 쪽 예(.kr · 한국어 페이지 · 한글 상호 · 영어
 * 홈페이지를 둔 한국 기업)를 함께 본다.
 *
 *   npx tsx scripts/verify-brand-market.ts
 */
import {
  competitorReachOf,
  defaultCompetitorReach,
  detectBrandMarket,
  hangulRatio,
  inferMarketOf,
  isPlaceBrandIndustry,
  ogLocaleFromHtml,
  type MarketSignals,
} from '../src/lib/brandMarket'
import { sanitizeAliases } from '../server/brandInference'

const checks: [string, boolean][] = []
const ok = (label: string, cond: boolean) => checks.push([label, cond])

const ko = '서울 강남구에 있는 성형외과입니다. 상담 예약은 전화로 받습니다. '.repeat(10)
const en = 'Welcome to the official travel guide of the city. Plan your trip, find events and places to stay. '.repeat(5)

const cases: [string, MarketSignals, boolean, string][] = [
  ['visittallinn.ee 영어 페이지', { domain: 'visittallinn.ee', htmlLang: 'en-gb', text: en, brandName: '' }, true, 'EE'],
  ['visittallinn.ee 도메인만', { domain: 'visittallinn.ee' }, true, 'EE'],
  ['myhelsinki.fi', { domain: 'www.myhelsinki.fi', htmlLang: 'en' }, true, 'FI'],
  ['영국 .co.uk', { domain: 'https://www.example.co.uk/about', text: en }, true, 'GB'],
  ['.com + en-GB 페이지', { domain: 'liveriga.com', htmlLang: 'en-GB', text: en }, true, 'GB'],
  ['.com + og:locale en_US', { domain: 'example.com', ogLocale: 'en_US', text: en }, true, 'US'],
  ['.com + 언어 꼬리 없음', { domain: 'example.com', htmlLang: 'en', text: en }, true, ''],
  ['상호 조회 — 추론한 나라 EE', { domain: 'visittallinn.ee', country: 'EE', brandName: 'Visit Tallinn' }, true, 'EE'],
  ['상호 조회 — .com · 나라 SE', { domain: 'visitstockholm.com', country: 'SE', brandName: 'Visit Stockholm' }, true, 'SE'],
  // 한국 쪽
  ['.co.kr', { domain: 'k-wonjin.co.kr', htmlLang: 'en' }, false, 'KR'],
  ['.kr 영어 페이지라도 한국', { domain: 'example.kr', htmlLang: 'en', text: en }, false, 'KR'],
  ['.com + 한국어 페이지', { domain: 'ediya.com', htmlLang: 'ko', text: ko }, false, 'KR'],
  ['.com + lang 없음 + 한국어 본문', { domain: 'banobagi.com', text: ko }, false, 'KR'],
  ['영어 홈페이지 + 한글 상호(한국 B2B)', { domain: 'o2osolution.ai', htmlLang: 'en', text: en, brandName: '에이아이오투오' }, false, 'KR'],
  ['.ee라도 한글 상호를 쳤으면 한국', { domain: 'example.ee', brandName: '탈린한식당' }, false, 'KR'],
  ['상호 조회 — 나라 KR', { domain: 'samsung.com', country: 'KR', brandName: 'Samsung' }, false, 'KR'],
  ['근거 없음 → 한국', { domain: 'example.com' }, false, 'KR'],
  ['.io는 나라로 보지 않음', { domain: 'startup.io' }, false, 'KR'],
  ['빈 입력', {}, false, 'KR'],
]
for (const [label, sig, foreign, country] of cases) {
  const m = detectBrandMarket(sig)
  ok(`${label} → ${foreign ? '해외' : '한국'} ${country || '(나라 모름)'} (받음: ${m.foreign ? '해외' : '한국'} ${m.country} · ${m.reason})`, m.foreign === foreign && m.country === country)
}

ok('한글 비율 — 한국어 본문', hangulRatio(ko) > 0.9)
ok('한글 비율 — 영어 본문', hangulRatio(en) === 0)
ok('한글 비율 — 빈 값', hangulRatio('') === 0)
ok('og:locale — property 먼저', ogLocaleFromHtml('<meta property="og:locale" content="en_GB">') === 'en_GB')
ok('og:locale — content 먼저', ogLocaleFromHtml('<meta content="et_EE" property="og:locale" />') === 'et_EE')
ok('og:locale — 없음', ogLocaleFromHtml('<meta property="og:title" content="x">') === '')
ok('inferMarketOf — intl', inferMarketOf('intl') === 'intl')
ok('inferMarketOf — 모르는 값은 kr', inferMarketOf('xx') === 'kr' && inferMarketOf(undefined) === 'kr')

// 경쟁 범위 기본값 — 도시 · 나라를 알리는 곳과 여러 나라에서 파는 곳은 다른 나라와 견준다.
for (const [ind, want] of [['관광청', 'global'], ['관광안내소', 'global'], ['도시마케팅', 'global'], ['항공사', 'global'], ['호텔 체인', 'global'], ['호텔', 'city'], ['치과', 'city'], ['미술관', 'city'], ['', 'city']] as const) {
  ok(`경쟁 범위 기본값 ${ind || '(빈 업종)'} → ${want}`, defaultCompetitorReach(ind) === want)
}
ok('competitorReachOf — 모르는 값은 city', competitorReachOf('x') === 'city' && competitorReachOf('global') === 'global')
ok('도시 이름 안내 업종 — 관광청', isPlaceBrandIndustry('관광청') && !isPlaceBrandIndustry('호텔'))

// 별칭 거르기 — 도메인 형태는 받지 않는다(인용을 언급으로 셀 수 있다). 브랜드명이 도메인 형태면 예외.
{
  const got = sanitizeAliases('Visit Tallinn', ['visittallinn.ee', 'VisitTallinn.ee', 'Tallinn Tourist Information Centre', 'Dr.Kim', 'liveriga.co.uk'], '관광청', '에스토니아 탈린')
  ok(`도메인 형태 별칭 뺌 (받음: ${got.join(' | ')})`, !got.some((a) => /\.(ee|uk)$/.test(a)) && got.includes('Tallinn Tourist Information Centre') && got.includes('Dr.Kim'))
  const dom = sanitizeAliases('Hotels.com', ['hotels.com', 'Hotels', 'HotelsCom'])
  ok(`브랜드명이 도메인 형태면 예외 (받음: ${dom.join(' | ')})`, dom[0] === 'Hotels.com' && dom.includes('Hotels'))
  const kr = sanitizeAliases('원진성형외과', ['원진', 'Wonjin', 'k-wonjin.co.kr', '성형외과', '강남'], '성형외과', '서울 서초')
  ok(`국내 별칭 거르기 그대로 + 도메인 뺌 (받음: ${kr.join(' | ')})`, kr.join('|') === '원진성형외과|원진|Wonjin')
}

let failed = 0
for (const [label, pass] of checks) {
  if (!pass) failed += 1
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${label}`)
}
console.log(`\n${checks.length - failed}/${checks.length} 통과`)
if (failed) process.exit(1)
