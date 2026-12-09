/**
 * 브랜드 시장 판별 — 등록 화면 자동 채우기가 「한국 브랜드인가, 해외 브랜드인가」를 먼저 정한다.
 *
 * 왜: 자동 채우기의 추론(server/brandInference.ts)은 모두 한국 사업체를 전제로 짜여 있다. 해외 브랜드를 넣으면
 * 칸이 비거나 한국식 값이 들어간다 — 실측(2026-12-08~09): visittallinn.ee의 브랜드명이 「비짓 탈린」, 지역은 빈 값,
 * 질문 언어는 한국어로 남았다. 판별 결과가 해외면 추론을 해외판으로 부르고(InferMarket 'intl') 질문 언어를 영어로 고른다.
 *
 * 한국 브랜드 경로는 바꾸지 않는다 — 근거가 모자라면 한국으로 둔다(이 기능 전의 동작).
 * 서버(server/brandInference.ts · api/infer.ts)도 이 파일을 쓴다 — 브라우저 전용 API를 쓰지 않는다.
 */

/** 추론 서버에 넘기는 시장 — 'kr'은 지금까지의 한국 프롬프트, 'intl'은 해외판. */
export type InferMarket = 'kr' | 'intl'

export function inferMarketOf(v: unknown): InferMarket {
  return v === 'intl' ? 'intl' : 'kr'
}

export interface MarketSignals {
  /** 대표 도메인 또는 최종 주소의 호스트(예: visittallinn.ee, www.k-wonjin.co.kr). */
  domain?: string
  /** 페이지 <html lang>(예: en-gb). */
  htmlLang?: string
  /** 페이지 og:locale(예: en_GB). */
  ogLocale?: string
  /** 페이지 본문 — 한글 비율을 본다. */
  text?: string
  /** 사람이 친 상호 또는 페이지에서 뽑은 이름. */
  brandName?: string
  /** 추론이 알려 준 나라(ISO 3166-1 두 글자, 예: EE · KR). */
  country?: string
}

export interface BrandMarket {
  foreign: boolean
  /** ISO 두 글자(대문자). 모르면 ''. 한국이면 'KR'. */
  country: string
  /** 화면 표시용 나라 이름(한국어). 모르면 ''. */
  countryKo: string
  /** 판별 근거(화면 · 시험용). */
  reason: string
}

/**
 * 나라 도메인(ccTLD) → 나라. 일반 용도로 널리 팔리는 끝자리(.io · .co · .ai · .me · .tv 등)는 넣지 않는다 —
 * 그 끝자리만으로 나라를 정하면 한국 스타트업이 해외로 판별된다.
 */
const CC_TLD: Record<string, [string, string]> = {
  ee: ['EE', '에스토니아'],
  fi: ['FI', '핀란드'],
  lv: ['LV', '라트비아'],
  lt: ['LT', '리투아니아'],
  se: ['SE', '스웨덴'],
  dk: ['DK', '덴마크'],
  no: ['NO', '노르웨이'],
  is: ['IS', '아이슬란드'],
  uk: ['GB', '영국'],
  ie: ['IE', '아일랜드'],
  de: ['DE', '독일'],
  at: ['AT', '오스트리아'],
  ch: ['CH', '스위스'],
  fr: ['FR', '프랑스'],
  be: ['BE', '벨기에'],
  nl: ['NL', '네덜란드'],
  lu: ['LU', '룩셈부르크'],
  it: ['IT', '이탈리아'],
  es: ['ES', '스페인'],
  pt: ['PT', '포르투갈'],
  gr: ['GR', '그리스'],
  pl: ['PL', '폴란드'],
  cz: ['CZ', '체코'],
  sk: ['SK', '슬로바키아'],
  hu: ['HU', '헝가리'],
  si: ['SI', '슬로베니아'],
  hr: ['HR', '크로아티아'],
  ro: ['RO', '루마니아'],
  bg: ['BG', '불가리아'],
  tr: ['TR', '튀르키예'],
  jp: ['JP', '일본'],
  cn: ['CN', '중국'],
  tw: ['TW', '대만'],
  hk: ['HK', '홍콩'],
  sg: ['SG', '싱가포르'],
  th: ['TH', '태국'],
  vn: ['VN', '베트남'],
  ph: ['PH', '필리핀'],
  my: ['MY', '말레이시아'],
  id: ['ID', '인도네시아'],
  in: ['IN', '인도'],
  au: ['AU', '호주'],
  nz: ['NZ', '뉴질랜드'],
  ca: ['CA', '캐나다'],
  us: ['US', '미국'],
  mx: ['MX', '멕시코'],
  br: ['BR', '브라질'],
  ae: ['AE', '아랍에미리트'],
  za: ['ZA', '남아프리카공화국'],
}

/** 언어 꼬리(en-GB의 GB)에서 쓰는 나라 — gb는 도메인 끝자리가 uk라 따로 둔다. */
const BY_CODE: Record<string, [string, string]> = Object.fromEntries(
  [...Object.values(CC_TLD), ['GB', '영국'] as [string, string]].map((v) => [v[0], v]),
)

const HANGUL = /[가-힣]/g

export function hasHangul(s: string): boolean {
  return /[가-힣]/.test(s)
}

/** 글자(공백 · 숫자 · 기호 제외) 가운데 한글 비율. */
export function hangulRatio(text: string): number {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '')
  if (!letters) return 0
  return (letters.match(HANGUL)?.length ?? 0) / letters.length
}

/** HTML에서 og:locale을 뽑는다(속성 순서가 바뀌어도 된다). 없으면 ''. */
export function ogLocaleFromHtml(html: string): string {
  const tag = html.match(/<meta[^>]+(?:property|name)=["']og:locale["'][^>]*>/i)?.[0] ?? ''
  return tag.match(/content=["']([^"']+)["']/i)?.[1]?.trim() ?? ''
}

function hostOf(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '')
}

function fromCode(code: string): [string, string] | null {
  return BY_CODE[code.trim().toUpperCase()] ?? null
}

const KR: Omit<BrandMarket, 'reason'> = { foreign: false, country: 'KR', countryKo: '한국' }
const kr = (reason: string): BrandMarket => ({ ...KR, reason })
const abroad = (c: [string, string] | null, reason: string): BrandMarket => ({
  foreign: true,
  country: c?.[0] ?? '',
  countryKo: c?.[1] ?? '',
  reason,
})

/**
 * 신호를 강한 것부터 본다. 한국 쪽 근거(.kr · 한국어 페이지 · 한글 본문 · 한글 상호)가 있으면 한국, 해외 나라 도메인이나 한글 없는
 * 외국어 페이지면 해외. 근거가 모자라면 한국(이 기능 전의 동작)으로 둔다.
 */
export function detectBrandMarket(s: MarketSignals): BrandMarket {
  const host = hostOf(s.domain ?? '')
  const tld = host.includes('.') ? host.slice(host.lastIndexOf('.') + 1) : ''
  const lang = (s.htmlLang || s.ogLocale || '').trim().toLowerCase().replace('_', '-')
  const text = (s.text ?? '').trim()
  const ratio = text.length >= 200 ? hangulRatio(text) : null
  const koreanPage = lang.startsWith('ko') || (ratio !== null && ratio >= 0.05)

  if (tld === 'kr') return kr(`도메인 .${tld}`)
  if (koreanPage) return kr(lang.startsWith('ko') ? `페이지 언어 ${lang}` : '본문이 한국어')
  // 사람이 한글 상호를 쳤으면 한국 브랜드로 본다 — 영어로만 된 홈페이지를 둔 한국 B2B 기업이 해외로 판별되지 않게.
  if (hasHangul(s.brandName ?? '')) return kr('상호가 한글')

  const byTld = CC_TLD[tld] ?? null
  if (byTld) return abroad(byTld, `도메인 .${tld}`)

  if (lang && (ratio === null || ratio < 0.01)) {
    // en-gb → GB. 언어 꼬리가 없으면(en) 나라는 모른다.
    const region = lang.split('-')[1] ?? ''
    return abroad(region ? fromCode(region) : null, `페이지 언어 ${lang}`)
  }

  const country = (s.country ?? '').trim().toUpperCase()
  if (country === 'KR') return kr('추론한 나라 한국')
  if (/^[A-Z]{2}$/.test(country)) return abroad(fromCode(country) ?? [country, ''], `추론한 나라 ${country}`)

  return kr('판별 근거 부족 — 한국으로 둠')
}

/** 화면 표시 — 「에스토니아 · 도메인 .ee」. */
export function marketLabel(m: BrandMarket): string {
  return `${m.countryKo || (m.foreign ? '해외' : '한국')} · ${m.reason}`
}

/**
 * 해외 브랜드의 경쟁 범위 — 한국 브랜드의 시장 범위(지역형 · 전국형 · B2B형)는 「국내」= 한국이라 해외 브랜드에 맞지 않는다.
 * 탈린 관광청의 경쟁 상대는 같은 도시에도, 한국에도 없고 다른 나라 도시들이다(2026-12-08 실측).
 */
export type CompetitorReach = 'city' | 'country' | 'global'

export const COMPETITOR_REACH: { id: CompetitorReach; title: string; desc: string }[] = [
  { id: 'city', title: '같은 도시', desc: '같은 도시의 같은 업종(병원 · 식당 · 호텔)' },
  { id: 'country', title: '같은 나라', desc: '그 나라 안의 같은 업종 브랜드' },
  { id: 'global', title: '다른 나라 포함', desc: '여행자 · 고객이 견주는 다른 나라 브랜드(관광청 · 항공 · 호텔 체인)' },
]

export function competitorReachOf(v: unknown): CompetitorReach {
  return v === 'country' || v === 'global' ? v : 'city'
}

/** 업종으로 고른 기본값 — 사람이 바꿀 수 있다. 도시 · 나라를 마케팅하는 곳과 여러 나라에서 파는 곳은 다른 나라와 견준다. */
export function defaultCompetitorReach(industry: string): CompetitorReach {
  if (/관광|여행|도시\s*마케팅|컨벤션|항공|호텔\s*체인|크루즈/.test(industry)) return 'global'
  return 'city'
}

/** 도시 · 나라 이름 별칭을 둘지 안내할 업종 — 이런 곳은 AI 답변이 기관 이름 대신 도시 이름으로 부르는 일이 많다. */
export function isPlaceBrandIndustry(industry: string): boolean {
  return /관광|도시\s*마케팅|컨벤션/.test(industry)
}
