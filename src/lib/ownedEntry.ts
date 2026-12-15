/**
 * 자사 주소 칸의 한 줄 — 사이트 주소(호스트, 하위 도메인 포함) 또는 블로그 플랫폼의 「주소/블로그 아이디」.
 *
 * 왜: 군산각 네이버 블로그(blog.naver.com/gunsangak)를 자사 주소로 넣으려면 호스트만으로는 안 된다 — blog.naver.com 전체를 자사로 보면
 * 남의 블로그 글까지 자사 인용으로 잡힌다(2026-11-25). 그래서 네이버 블로그만 아이디까지 적은 줄을 받고, 주소를 맞출 때는 그 아이디의
 * 글만 자사로 본다. 호스트만 쓰는 곳(사진 출처 · 화면 프로필 등)은 hostOnlyOwned로 이 줄을 빼고 본다.
 */

/** 아이디까지 적어야 하는 블로그 플랫폼 — 정규화한 줄의 호스트와, 같은 블로그로 볼 호스트. */
const BLOG_HOSTS: Record<string, readonly string[]> = {
  'blog.naver.com': ['blog.naver.com', 'm.blog.naver.com'],
}
const BLOG_ALIAS: Record<string, string> = { 'm.blog.naver.com': 'blog.naver.com' }
const BLOG_ID_RE = /^[a-z0-9_-]+$/
/** 블로그 아이디가 아닌 첫 경로(네이버 블로그의 글 보기 · 목록 화면). */
const NOT_BLOG_ID = new Set(['postview.naver', 'postlist.naver', 'prologue', 'mylog', 'blogid'])

export interface OwnedEntry {
  host: string
  /** 블로그 플랫폼 줄이면 그 아이디(소문자), 사이트 주소 줄이면 null. */
  blogId: string | null
}

function parseLoose(raw: string): URL | null {
  const s = raw.trim()
  if (!s) return null
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`)
  } catch {
    // 주소로 읽히지 않는 값.
    return null
  }
}

const cleanHost = (h: string) => h.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '')

/** 블로그 플랫폼 주소에서 아이디 — 첫 경로 또는 blogId 질의. 없으면 null. */
function blogIdOf(u: URL): string | null {
  const q = u.searchParams.get('blogId')?.toLowerCase() ?? null
  if (q && BLOG_ID_RE.test(q)) return q
  let first: string
  try {
    first = decodeURIComponent(u.pathname.split('/').filter(Boolean)[0] ?? '').toLowerCase()
  } catch {
    // 깨진 퍼센트 표기 — 아이디로 보지 않는다.
    return null
  }
  return first && BLOG_ID_RE.test(first) && !NOT_BLOG_ID.has(first) ? first : null
}

/** 아이디까지 적어야 하는 블로그 플랫폼 호스트인가(blog.naver.com · m.blog.naver.com). */
export function isBlogPathHost(host: string): boolean {
  const h = cleanHost(host)
  return h in BLOG_HOSTS || h in BLOG_ALIAS
}

/** 자사 주소 칸 한 줄을 읽는다. 블로그 플랫폼인데 아이디가 없으면 blogId null(호스트 줄로 남는다 — 편집기가 막는다). */
export function parseOwnedEntry(raw: string): OwnedEntry | null {
  const u = parseLoose(raw)
  if (!u) return null
  const host = cleanHost(u.hostname)
  if (!host) return null
  if (isBlogPathHost(host)) {
    const base = BLOG_ALIAS[host] ?? host
    return { host: base, blogId: blogIdOf(u) }
  }
  return { host, blogId: null }
}

/** 저장 · 비교에 쓰는 한 줄 표기 — 「site.example」 또는 「blog.naver.com/아이디」. 읽을 수 없으면 ''. */
export function ownedEntryKey(raw: string): string {
  const e = parseOwnedEntry(raw)
  if (!e) return ''
  return e.blogId ? `${e.host}/${e.blogId}` : e.host
}

/** 블로그 아이디까지 적은 줄인가. */
export function isBlogEntry(raw: string): boolean {
  return parseOwnedEntry(raw)?.blogId != null
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/** 주소(URL)가 이 자사 주소 줄에 드는가 — 사이트 줄은 그 호스트 · 하위 도메인, 블로그 줄은 같은 블로그 아이디의 글만. */
export function urlMatchesOwnedEntry(url: string, raw: string): boolean {
  const entry = parseOwnedEntry(raw)
  if (!entry) return false
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    // 주소가 아니다.
    return false
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const host = cleanHost(u.hostname)
  if (entry.blogId) return (BLOG_HOSTS[entry.host] ?? []).includes(host) && blogIdOf(u) === entry.blogId
  // 아이디 없는 블로그 플랫폼 줄은 아무 주소도 자사로 보지 않는다 — 남의 블로그까지 잡히는 것보다 안 잡히는 쪽으로 실패한다.
  if (isBlogPathHost(entry.host)) return false
  return under(host, entry.host)
}

/** 주소가 자사 주소 목록의 어느 줄에 드는가. */
export function urlOwnedBy(url: string, owned: readonly string[]): boolean {
  return owned.some((d) => urlMatchesOwnedEntry(url, d))
}

/**
 * 판정을 고정할 때 쓰는 맞춤 — 자사 주소에 들되, 다른 곳(다른 브랜드 · 경쟁사)이 자사 주소 아래 더 구체적인 주소를 가졌으면 그 주소는 뺀다.
 * 에이아이오투오(o2osolution.ai) 아래 스테이,머뭄 페이지(web4ai.o2osolution.ai)가 있어, 호스트만 보면 에이아이오투오 측정에서 남의 페이지가 자사가 된다.
 */
export function ownedUrlMatcher(owned: readonly string[], others: readonly string[]): (url: string) => boolean {
  const own = owned.map(ownedEntryKey).filter(Boolean)
  const nested = nestedUnder(own, others)
  return (url) => urlOwnedBy(url, own) && !urlOwnedBy(url, nested)
}

/** others 가운데 자사 주소 아래에 든 더 구체적인 줄(자사 주소와 같은 줄은 빼고). */
function nestedUnder(own: readonly string[], others: readonly string[]): string[] {
  return [...new Set(others.map(ownedEntryKey))]
    .filter((o) => o && !own.includes(o))
    .filter((o) => {
      const e = parseOwnedEntry(o)!
      const sample = e.blogId ? `https://${e.host}/${e.blogId}` : `https://${e.host}/`
      return urlOwnedBy(sample, own)
    })
}

/** 자사 주소 · 경쟁사 주소를 가진 브랜드 — 서버 TenantConfig와 화면 브랜드 요약이 모두 이 모양을 가진다. */
export interface OwnedHolder {
  tenantId: string
  brandName?: string
  aliases?: readonly string[]
  ownedDomains?: readonly string[]
  competitors?: readonly { domains?: readonly string[] }[]
}

/**
 * 이 브랜드 자사 주소 아래에 든 남의 주소(다른 브랜드 · 이 브랜드의 경쟁사) — 자사로 세지 않을 줄. 같은 홈페이지를 쓰는 범위 변형
 * (군산각 지역형 · 전국형)은 같은 곳이라 넣지 않는다. 측정 판정 고정 · 구글/네이버 AI 개요 · 발행 현황이 같은 목록을 쓴다.
 */
export function nestedOwnedExclusions(self: OwnedHolder, all: readonly OwnedHolder[]): string[] {
  const own = (self.ownedDomains ?? []).map(ownedEntryKey).filter(Boolean)
  const primary = own[0]
  const others = [
    ...all
      .filter((t) => t.tenantId !== self.tenantId && !(primary && ownedEntryKey((t.ownedDomains ?? [])[0] ?? '') === primary))
      .flatMap((t) => t.ownedDomains ?? []),
    ...(self.competitors ?? []).flatMap((c) => c.domains ?? []),
  ]
  return nestedUnder(own, others)
}

/** 호스트로만 비교하는 곳에 넘길 목록 — 블로그 플랫폼 줄(아이디 유무와 관계없이)을 뺀다. */
export function hostOnlyOwned(owned: readonly string[]): string[] {
  return owned.filter((d) => {
    const e = parseOwnedEntry(d)
    return e !== null && !isBlogPathHost(e.host)
  })
}

/**
 * 인용 하나의 주인 — 판정 모델 답을 자사 주소 목록으로 바로잡는다(측정 판정 · 지난 기록 고치기가 같은 규칙).
 *   - 내 자사 주소(남의 더 구체적인 주소는 빼고)에 들면 판정과 관계없이 'brand-owned'.
 *   - 판정이 'brand-owned'인데 이 브랜드 경쟁사 주소면 'competitor-owned', 다른 등록 브랜드의 자사 주소면 'unknown'.
 *   - 그 밖은 판정 그대로 — 자사 주소 목록이 비었거나 짧은 브랜드가 많아, 목록 밖이라고 자사를 빼면 맞는 자사 인용까지 사라진다.
 * 왜: 판정 모델은 같은 상위 도메인 · 판매 관계를 보고 남의 주소를 자사로 적는다 — 스테이,머뭄 ← 군산각 gunsan.webforai.kr,
 * 기가요 ← KT스카이라이프 m.skylife.co.kr(2026-12-15). 같은 홈페이지를 쓰는 범위 변형(군산각 지역형 · 전국형)과 같은 곳을 따로 등록한
 * 브랜드(sameBrand — 영어판 · 경쟁사로도 등록한 곳 · 이름 같은 두 등록)는 남으로 보지 않는다. 남의 주소는 그 호스트 그대로(또는 www · m 같은
 * 흔한 앞머리)만 본다 — 플랫폼 바탕 주소로 등록한 곳(원주시 전자지도 dadora.kr) 아래 다른 곳의 사이트(gunsan.dadora.kr)를 남의 것으로 잡지 않게.
 */
export function ownerTypeResolver(
  self: OwnedHolder,
  all: readonly OwnedHolder[],
): <T extends string>(url: string, judged: T) => T | 'brand-owned' | 'competitor-owned' | 'unknown' {
  const own = (self.ownedDomains ?? []).map(ownedEntryKey).filter(Boolean)
  const primary = own[0]
  const excluded = nestedOwnedExclusions(self, all)
  const competitors = (self.competitors ?? []).flatMap((c) => c.domains ?? [])
  const others = all
    .filter((t) => t.tenantId !== self.tenantId && !(primary && ownedEntryKey((t.ownedDomains ?? [])[0] ?? '') === primary))
    .filter((t) => !sameBrand(self, t))
    .flatMap((t) => t.ownedDomains ?? [])
  return (url, judged) => {
    if (urlOwnedBy(url, own) && !urlOwnedBy(url, excluded)) return 'brand-owned'
    if (judged !== 'brand-owned') return judged
    if (urlOwnedBy(url, competitors)) return 'competitor-owned'
    if (others.some((d) => urlIsSiteOf(url, d))) return 'unknown'
    return judged
  }
}

const brandKey = (s: string) => s.toLowerCase().replace(/[\s.,·'’()-]/g, '')
/** 범위 · 언어 꼬리표를 뗀 브랜드 id(daprs-en → daprs, gunsan-national → gunsan). */
const tenantStem = (id: string) => id.replace(/-(en|national)$/, '')

/**
 * 같은 곳을 따로 등록한 두 브랜드인가 — id에서 영어 · 전국 꼬리표를 떼면 같거나, 이름 · 별칭이 하나라도 같다.
 * 디에이성형외과 ↔ DA Plastic Surgery(daprs-en 별칭에 디에이성형외과), 뷰성형외과 두 등록, 대한민국 구석구석(고객 · 경쟁사)(2026-12-15).
 */
export function sameBrand(a: OwnedHolder, b: OwnedHolder): boolean {
  if (tenantStem(a.tenantId) === tenantStem(b.tenantId)) return true
  const names = (h: OwnedHolder) => [h.brandName ?? '', ...(h.aliases ?? [])].map(brandKey).filter((k) => k.length >= 2)
  const mine = new Set(names(a))
  if (names(b).some((k) => mine.has(k))) return true
  const ka = brandKey(a.brandName ?? '')
  const kb = brandKey(b.brandName ?? '')
  return SAME_PLACE.some((group) => group.includes(ka) && group.includes(kb))
}

/**
 * 이름은 다르지만 한 곳으로 볼 등록 — 병원과 그 안 진료과처럼 따로 등록했지만 같은 사이트를 함께 쓰는 곳. 모회사 · 자회사(가온그룹 ·
 * 가온브로드밴드)는 다른 회사라 넣지 않는다. 2026-12-15 사용자 결정: 강남세브란스성형외과 페이지가 병원 사이트에 있으면 자사.
 */
const SAME_PLACE: readonly (readonly string[])[] = [['강남세브란스병원', '강남세브란스성형외과']].map((g) => g.map(brandKey))

/** 같은 사이트로 볼 흔한 앞머리 — m.skylife.co.kr은 skylife.co.kr과 같은 곳이다. */
const SAME_SITE_PREFIX = new Set(['www', 'm', 'mobile', 'en', 'eng', 'english', 'kr', 'ko'])

/** 주소가 이 줄의 바로 그 사이트인가 — 하위 도메인 전체가 아니라 같은 호스트 · 흔한 앞머리만. 블로그 줄은 그 아이디 글. */
function urlIsSiteOf(url: string, raw: string): boolean {
  const entry = parseOwnedEntry(raw)
  if (!entry) return false
  if (entry.blogId || isBlogPathHost(entry.host)) return urlMatchesOwnedEntry(url, raw)
  if (!urlMatchesOwnedEntry(url, raw)) return false
  const host = cleanHost(new URL(url.trim()).hostname)
  if (host === entry.host) return true
  const prefix = host.slice(0, -(entry.host.length + 1))
  return SAME_SITE_PREFIX.has(prefix)
}
