import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import MeasureProgress, { type ActiveMeasure } from '../components/MeasureProgress'
import { useTenant } from '../context/useTenant'
import { extractPage } from '../lib/aeo/extractPage'
import { fetchPage } from '../lib/aeo/fetchPage'
import { parsePublicHttpUrl } from '../lib/aeo/netGuard'
import { fetchFactCandidatesFor, inferBrandAliases, measureErrorText, measureTenantAll, type FactCandidate } from '../lib/api'
import {
  COMPETITOR_REACH,
  defaultCompetitorReach,
  detectBrandMarket,
  hasHangul,
  isPlaceBrandIndustry,
  marketLabel,
  ogLocaleFromHtml,
  type BrandMarket,
  type CompetitorReach,
  type InferMarket,
} from '../lib/brandMarket'
import { isAddressLike, isDomainLike, scopeLabel } from '../lib/brandVariant'
import { MEASURING_NOTE, useMeasureClaim, useMeasureStatus } from '../lib/measureStatus'
import { durationText, groupMeasureRuns, recentRunDurations } from '../lib/measureRuns'
import { directionParticle, objectParticle, subjectParticle, topicParticle } from '../lib/korean'
import { questionProfilePreset, splitProfileList } from '../lib/questionProfilePresets'
import { BRAND_UNNAMED_DEFAULT } from '../prompts/b1-question-bank'
import { NATIONAL_REGION, type MarketScope, type QuestionProfile } from '../prompts/types'

// 한국 주소 best-effort 추출 (시/도 + 시/군/구 + 로/길 + 번지 + 선택 건물). 실패해도 사용자가 직접 수정 가능.
const KR_ADDRESS =
  /((?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청?[남북]?|충[남북]|전라?[남북]?|전[남북]|경상?[남북]?|경[남북]|제주)[가-힣]*(?:특별자치[시도]|특별[시도]|광역시|도)?\s?[가-힣]+(?:시|군|구)\s?[가-힣0-9]+(?:로|길)\s?\d+[-\d]*(?:\s+[가-힣A-Za-z0-9]+(?:타워|빌딩|건물|센터|프라자)(?:\s*\d+\s*[-~]?\s*\d*\s*층)?)?)/

function htmlToPlain(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 등록이 이미 있는 tenantId와 부딪혔을 때 서버가 알려 주는 상대 — server/tenantPromote.ts TenantConflict와 같은 모양. */
interface TenantConflict {
  kind: 'competitor' | 'customer' | 'repo'
  tenantId: string
  brandName: string
  industry: string
  region: string
  ownedDomains: string[]
  sameSite: boolean
  weeks: number
  lastWeekOf: string | null
  measuredThisWeek: boolean
  overrides: string[]
  referencedBy: { tenantId: string; brandName: string }[]
  sharedIdLines: { tenantId: string; brandName: string; line: string; domain: string }[]
  /** 이 홈페이지를 쓰는 고객 브랜드(부딪힌 브랜드 포함). 데스크톱 서버만 보낸다. */
  siblings?: { tenantId: string; brandName: string; industry: string; region: string; marketScope: string }[]
  /** 같은 홈페이지를 다른 범위로 하나 더 등록할 때의 새 id와 막히는 이유(lib/brandVariant.ts). 데스크톱 서버만 보낸다. */
  variant?: { tenantId: string; blocked: string | null; twinId?: string | null; sameSettings?: boolean; restoredWeeks: number } | null
}

function firstKrAddress(text: string): string {
  return text.match(KR_ADDRESS)?.[0]?.trim() ?? ''
}

/** 도로명 주소 → 코호트용 지역 ("서울시 서초구 …" → "서울 서초"). */
function regionFromAddress(addr: string): string {
  const m = addr.match(
    /((?:서울|부산|대구|인천|광주|대전|울산|세종)(?:특별시|광역시|시)?|(?:경기|강원|충남|충북|전남|전북|경남|경북|제주|충청[남북]|전라[남북]|경상[남북])(?:도)?)\s*([가-힣]+(?:시|군|구))/,
  )
  if (!m) return ''
  const sido = m[1]
    .replace('충청남도', '충남')
    .replace('충청북도', '충북')
    .replace('전라남도', '전남')
    .replace('전라북도', '전북')
    .replace('경상남도', '경남')
    .replace('경상북도', '경북')
    .replace(/특별시|광역시|특별자치시|특별자치도|도$/g, '')
    .replace(/시$/, '')
  const district = m[2].replace(/(?:시|군|구)$/, '')
  return `${sido} ${district}`.trim()
}

function locationClues(plain: string): string {
  const hits: string[] = []
  const addr = firstKrAddress(plain)
  if (addr) hits.push(addr)
  const around = plain.match(/.{0,24}(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|제주)[가-힣0-9\s,.]{0,60}/g) ?? []
  for (const s of around) {
    const t = s.replace(/\s+/g, ' ').trim()
    if (t && !hits.includes(t)) hits.push(t)
    if (hits.length >= 6) break
  }
  return hits.join('\n')
}

/** 2단계 칸 값이 어디서 왔나 — 자동으로 채운 값을 사람이 확인할 수 있게 칸 옆에 보인다. */
type FieldKey = 'brandName' | 'domain' | 'industry' | 'region' | 'address'
type FieldSource = 'page' | 'search' | 'typed'
const SOURCE_LABEL: Record<FieldSource, string> = { page: '페이지에서', search: 'AI 추론', typed: '직접 입력' }

const reachTitle = (r: CompetitorReach) => COMPETITOR_REACH.find((x) => x.id === r)?.title ?? r

function SourceTag({ src }: { src?: FieldSource }) {
  if (!src) return null
  return <span className={`field-source is-${src}`}>{SOURCE_LABEL[src]}</span>
}

interface CompetitorDraft {
  name: string
  aliases: string[]
  domains: string[]
}

interface TenantDraft {
  tenantId: string
  brandName: string
  aliases: string[]
  ownedDomains: string[]
  industry: string
  region: string
  engines: string[]
  /**
   * 질문 배분(문항 수 · 반복 수 · 은행 버전)은 **보내지 않는다** — 서버의
   * normalizeTenantDraft가 정한다. 여기서 값을 정하면 기본값이 두 곳에 생겨 갈린다.
   *
   * 실제로 갈렸다. 서버 기본을 36문항 × 1회 · v3으로 올렸는데 이 화면이 12문항 × 3회를
   * 하드코딩한 채 버전만 v3으로 바꿔서, **v3 딱지가 붙은 12문항 은행**이 만들어졌다 —
   * 버전 표시가 거짓이 되는, 버전을 안 올린 것보다 나쁜 상태였다.
   */
  questionBankSize?: number
  questionBankVersion?: string
  repeatsPerQuestion?: number
  competitors: CompetitorDraft[]
  factGraph: { id: string; type: string; claim: string; value: string; updatedAt: string }[]
  cohortOnly?: boolean
  autoCohort?: boolean
  /** 브랜드 전용 이름 없는 질문 수 — 「글 운영용 전용 질문 함께 만들기」를 켰을 때만 보낸다(범위 검사는 서버). */
  brandUnnamedCount?: number
  /** 지역형이면 보내지 않는다(서버 기본). */
  marketScope?: MarketScope
  buyer?: string
  /** 질문 설계 정보 — 칸이 모두 비면 보내지 않는다(서버가 정리 · 자르기를 한다, normalizeQuestionProfile). */
  questionProfile?: QuestionProfile
  /** 영어 질문 측정이면 'en' — 한국어(기본)는 보내지 않는다. */
  questionLanguage?: 'en'
}

/**
 * 영어 질문 측정 브랜드의 지역 꼬리표 · id 꼬리 — 한국어 측정과 비교 그룹 · 기록을 나눈다(서버 cohortPlan.ts는 경쟁사 id에 -en을 붙이고,
 * lib/brandVariant.ts는 이 꼬리표로 언어를 읽는다). 2026-12-01 동산병원 영어 브랜드는 설정을 손으로 넣었다 — 등록 화면에서 고르게 한다.
 */
const EN_REGION_TAG = ' (영어 질문)'
const EN_ID_SUFFIX = '-en'

/** 시장 범위 카드 — 브랜드 추가 화면의 선택지(상용화 UI 7차 시안). */
const SCOPE_OPTIONS: { id: MarketScope; title: string; desc: string; examples: string }[] = [
  { id: 'local', title: '지역형', desc: '동네 손님에게 판다. 가까운 곳을 찾는 질문이 많다.', examples: '병원 · 치과 · 펜션 · 학원' },
  { id: 'national', title: '전국형', desc: '전국 소비자에게 판다. 지역보다 제품 · 브랜드를 비교한다.', examples: '보험 · 통신 · 가전 · 식품' },
  { id: 'b2b', title: 'B2B형', desc: '기업 고객에게 납품한다. 구매 · 조달 담당자가 공급사를 찾는다.', examples: '부품 · 장비 · 단말 · 소재' },
]

function hostToDomain(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return u
  }
}

function slugFromDomain(domain: string): string {
  const label = domain.split('.')[0] || 'brand'
  return label.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'brand'
}

// 도메인이 없는 브랜드(상호 기반, 홈페이지 없음)의 tenantId. ASCII 상호는 그대로 슬러그화하고,
// 한글 등 비ASCII 상호는 결정적 짧은 해시로 고유 id를 만든다(여러 무도메인 브랜드가 'brand'로 충돌 방지).
function slugFromName(name: string): string {
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (ascii && ascii !== '-') return ascii
  let h = 0
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return `brand-${h.toString(36)}`
}

function makeTenantId(domain: string, brandName: string): string {
  return domain ? slugFromDomain(domain) : brandName.trim() ? slugFromName(brandName) : 'brand'
}

// 한국 상호는 업종을 포함하는 경우가 많다("바노바기성형외과의원"→"성형외과"). AI 추론이 업종을
// 누락할 때의 결정적 폴백. 더 구체적인 키워드를 앞에 둔다(치과의원이 치과보다 먼저 매치되도록).
const INDUSTRY_KEYWORDS = [
  '성형외과', '피부과', '치과의원', '치과병원', '치과', '안과', '이비인후과', '정형외과', '재활의학과',
  '산부인과', '비뇨기과', '신경외과', '마취통증의학과', '가정의학과', '한의원', '한방병원', '내과', '외과',
  '의원', '병원', '약국', '동물병원', '카페', '펜션', '게스트하우스', '호텔', '모텔', '리조트',
  '미용실', '헤어', '네일', '피부관리', '필라테스', '요가', '헬스', '피트니스', '학원', '어학원',
  '유치원', '어린이집', '베이커리', '제과', '안경원', '안경', '레스토랑', '식당', '부동산',
]
function industryFromName(name: string): string {
  return INDUSTRY_KEYWORDS.find((k) => name.includes(k)) ?? ''
}

// 주소가 홈페이지 본문에 없을 때, 같은 도메인의 "오시는 길·연락처" 링크를 찾아 한 번 더 수집한다.
const CONTACT_KEYWORDS = [
  '오시는', '찾아오시', '오시는길', '연락처', '위치', '약도', '지도',
  'contact', 'location', 'directions', 'direction', 'map', 'access', 'find-us', 'findus', 'way',
]
function findContactUrl(html: string, baseUrl: string): string | null {
  try {
    const base = new URL(baseUrl)
    const scored: { url: string; score: number }[] = []
    for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = m[1]
      const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
      const hrefLow = href.toLowerCase()
      let score = 0
      for (const k of CONTACT_KEYWORDS) {
        if (text.includes(k)) score += 2
        if (hrefLow.includes(k)) score += 3
      }
      if (score === 0) continue
      let abs: URL
      try {
        abs = new URL(href, base)
      } catch {
        continue
      }
      if (abs.protocol !== 'https:' && abs.protocol !== 'http:') continue
      if (abs.hostname !== base.hostname) continue // 같은 도메인만
      if (abs.href.replace(/#.*$/, '') === base.href.replace(/#.*$/, '')) continue // 자기 자신 제외
      scored.push({ url: abs.href, score })
    }
    scored.sort((a, b) => b.score - a.score)
    return scored[0]?.url ?? null
  } catch {
    return null
  }
}


/** "강남언니, gangnamunni.com" 형식 줄들을 경쟁사 배열로. */
/**
 * 함께 측정하는 경쟁사 수 — server/cohortPlan.ts MAX_AUTO_COHORT와 같다(그 모듈은 서버 쪽이라 화면에서 import하지 않는다). 목록은 더 넣을 수
 * 있지만 6번째부터는 「대기」로 측정하지 않는다 — 등록 화면이 이를 말하지 않아 자동 추천이 11곳을 채운 일이 있었다(2026-12-02).
 */
const COMPETITOR_MEASURED_MAX = 5

function parseCompetitors(raw: string): CompetitorDraft[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, domain] = line.split(',').map((s) => s.trim())
      return {
        name: name || '',
        aliases: name ? [name] : [],
        domains: domain ? [hostToDomain(domain.includes('://') ? domain : `https://${domain}`)] : [],
      }
    })
    .filter((c) => c.name)
}

type StageStatus = 'current' | 'done' | 'locked' | 'open'

function stageStatus(id: 1 | 2 | 3 | 4, extracted: boolean, ready: boolean): StageStatus {
  if (id === 1) return extracted ? 'done' : 'current'
  if (!extracted) return 'locked'
  if (id === 2) return ready ? 'done' : 'current'
  if (id === 4) return ready ? 'current' : 'open'
  return 'open'
}

function StageShell({
  id,
  code,
  title,
  status,
  children,
  lockedHint,
}: {
  id: string
  code: string
  title: string
  status: StageStatus
  children: ReactNode
  /** 잠겼을 때 보여 줄 안내. 단계마다 먼저 해야 할 일이 다르다. */
  lockedHint?: string
}) {
  const locked = status === 'locked'
  return (
    <section id={id} className={`onboard-stage panel${status === 'current' ? ' is-current' : ''}${locked ? ' is-locked' : ''}`}>
      <header className="onboard-stage-head">
        <span className="onboard-stage-code">{code}</span>
        <h2>{title}</h2>
        {status === 'done' && <span className="onboard-stage-mark">완료</span>}
        {status === 'current' && <span className="onboard-stage-mark on">진행</span>}
      </header>
      {locked ? (
        <p className="onboard-lock">{lockedHint ?? '상호 또는 URL로 자동 채우기를 먼저 실행하세요.'}</p>
      ) : (
        children
      )}
    </section>
  )
}

// BrandManageList·ApiKeySettings와 같은 순서·이름. 세 화면이 달라지면 같은 엔진으로 안 보인다.
// 키 상태는 /api/health가 **엔진 id**로 색인해 준다(engineKeys). 환경변수 이름은 서버 안에만
// 있으므로 여기 두지 않는다 — 두면 그걸로 조회하게 되고, 실제로 그래서 네 엔진이 전부
// "키 없음"으로 잠겼다(v0.1.98 회귀).
const ENGINE_CHOICES: { id: string; label: string }[] = [
  { id: 'gemini', label: 'Gemini' },
  { id: 'openai', label: 'ChatGPT' },
  { id: 'claude', label: 'Claude' },
  { id: 'perplexity', label: 'Perplexity' },
]

/**
 * active인 동안 경과 초를 센다. 시작할 때 0으로 되돌린다.
 *
 * 진짜 진행률의 대체물이다 — 어디까지 갔는지는 못 말해도 "멈추지 않았다"는 말은 한다.
 * 서버가 단계를 내보내게 되면 이 자리를 그것으로 바꾼다.
 */
function useElapsed(active: boolean): number {
  const [sec, setSec] = useState(0)
  useEffect(() => {
    if (!active) return
    // 시작 시각을 기준으로 계산한다 — 이펙트 본문에서 setState로 0을 찍으면 렌더가 한 번 더
    // 돌고(react-hooks/set-state-in-effect), 탭이 멈춰 있던 동안의 틱도 놓친다.
    const start = Date.now()
    const t = window.setInterval(() => setSec(Math.floor((Date.now() - start) / 1000)), 500)
    return () => {
      window.clearInterval(t)
      setSec(0)
    }
  }, [active])
  return active ? sec : 0
}

/** "페이지를 읽는 중…" + 경과. 1초 미만이면 초를 숨긴다(깜빡임 방지). */
const withElapsed = (label: string, sec: number) => (sec > 0 ? `${label} ${sec}초` : label)

export default function BrandOnboarding() {
  const { reloadTenants, setTenantId, tenants } = useTenant()
  const [url, setUrl] = useState('')
  const [industry, setIndustry] = useState('')
  const [region, setRegion] = useState('')
  // STAGE 1 상호 검색의 '지역 힌트'는 결과 지역(region)과 분리한다. 힌트는 사용자가 명시적으로 넣은 값만 담아,
  // 브랜드를 바꿔 재검색할 때 이전 브랜드의 결과 지역이 힌트로 새어들어가 오답을 유발하지 않게 한다.
  const [regionHint, setRegionHint] = useState('')
  const [brandName, setBrandName] = useState('')
  const [domain, setDomain] = useState('')
  const [address, setAddress] = useState('')
  const [findingAddr, setFindingAddr] = useState(false)
  // 별칭 — 언급 판정이 이 목록을 그대로 쓴다. 비어 있으면 브랜드명 하나로만 센다.
  const [aliases, setAliases] = useState<string[]>([])
  const [aliasInput, setAliasInput] = useState('')
  const [findingAliases, setFindingAliases] = useState(false)
  const [addrMsg, setAddrMsg] = useState<string | null>(null)
  const [competitorsRaw, setCompetitorsRaw] = useState('')
  // 시장 범위 — 업종을 안 뒤 추론하고(kind=scope), 사람이 고르면 그 뒤로는 추론이 덮어쓰지 않는다.
  const [marketScope, setMarketScope] = useState<MarketScope>('local')
  // 질문 언어 — 영어면 해외 고객이 영어로 묻는 질문으로 잰다(지역 꼬리표 · id 꼬리로 한국어 측정과 나눈다).
  const [questionLanguage, setQuestionLanguage] = useState<'ko' | 'en'>('ko')
  // 브랜드 시장(lib/brandMarket.ts) — 자동 채우기가 판별한다. 해외면 추론을 해외판으로 부르고 질문 언어를 영어로 고른다.
  // 사람이 질문 언어를 직접 고르면(langTouched) 그 뒤로는 판별이 덮어쓰지 않는다.
  const [market, setMarket] = useState<BrandMarket | null>(null)
  const [langTouched, setLangTouched] = useState(false)
  const [fieldSrc, setFieldSrc] = useState<Partial<Record<FieldKey, FieldSource>>>({})
  // 해외 브랜드 경쟁 범위(같은 도시 · 같은 나라 · 다른 나라 포함) — 업종으로 기본값을 고르고, 사람이 고르면 그 뒤로는 덮어쓰지 않는다.
  const [compReach, setCompReach] = useState<CompetitorReach>('city')
  const [reachTouched, setReachTouched] = useState(false)
  // 해외 브랜드의 도시 · 나라 이름(Tallinn) — 별칭 찾기가 따로 돌려준다. 체크 칸을 켰을 때만 별칭으로 등록한다(기본 끔).
  const [placeNames, setPlaceNames] = useState<string[]>([])
  const [placeAliasOn, setPlaceAliasOn] = useState(false)
  // 해외판 경쟁사 추천이 알려 준 경쟁사 도시(이름 소문자 → Riga). 체크 칸을 켜면 경쟁사 별칭에도 넣는다 — 우리만 도시 이름으로 세면
  // 우리 점수만 부푼다(같은 기준으로 맞춘다).
  const [compCities, setCompCities] = useState<Record<string, string>>({})
  const rememberCities = (list: { name: string; city?: string }[]) =>
    setCompCities((prev) => {
      const next = { ...prev }
      for (const c of list) if (c.name && c.city) next[c.name.trim().toLowerCase()] = c.city.trim()
      return next
    })
  const markSrc = (k: FieldKey, src: FieldSource) => setFieldSrc((prev) => (prev[k] === src ? prev : { ...prev, [k]: src }))
  const [buyer, setBuyer] = useState('')
  const [scopeTouched, setScopeTouched] = useState(false)
  const [scopeInferred, setScopeInferred] = useState<MarketScope | null>(null)
  const [scopeChangedAfterComp, setScopeChangedAfterComp] = useState(false)
  // 수집 엔진 — 기본값은 "키가 있는 엔진 전부"다. 키 없는 엔진을 기본으로 켜 두면
  // 측정에서 조용히 빠져(부분 저하) 고른 것과 실제로 잰 것이 달라진다.
  // 키 상태는 서버가 /api/health로 알려 준다(존재 여부만) — 웹·데스크톱 모두 같은 경로.
  const [keyStatus, setKeyStatus] = useState<Record<string, boolean> | null>(null)
  // 전역 지정(COLLECT_ENGINES). 켜져 있으면 브랜드별 설정보다 이것이 이긴다
  // (server/pipeline.ts의 resolveCollectionEngines: override ?? tenant.engines).
  const [globalEngines, setGlobalEngines] = useState<string[] | null>(null)
  const [engines, setEngines] = useState<string[]>(['openai', 'gemini', 'claude', 'perplexity'])
  // 3단계 사실 — 주소가 있을 때만 뽑는다. 고른 것만 테넌트 초안의 factGraph에 담긴다.
  const [findingFacts, setFindingFacts] = useState(false)
  const [factCands, setFactCands] = useState<FactCandidate[] | null>(null)
  const [factsMsg, setFactsMsg] = useState<string | null>(null)
  const [picked, setPicked] = useState<FactCandidate[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [extracted, setExtracted] = useState(false)
  const [canRegister, setCanRegister] = useState(false)
  // 측정 경로: local(=/run 로컬 측정) | github(=GitHub Actions dispatch) | none(=대기열만).
  const [measureVia, setMeasureVia] = useState<'local' | 'github' | 'none'>('none')
  // 로컬 백엔드에서만 주소 조회(Gemini)가 동작한다 — Vercel(미국 리전)에선 "모름"이라 버튼을 숨긴다.
  const [addrLookupOn, setAddrLookupOn] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [registerMsg, setRegisterMsg] = useState<string | null>(null)
  // 이미 있는 tenantId와 부딪혔을 때 — 경쟁사로만 재던 같은 곳이면 「고객 브랜드로 전환」을 고를 수 있다.
  // 어느 입력으로 부딪혔는지(draftKey)를 함께 둔다 — 그 뒤 입력이 바뀌면(자동 채우기 포함) 패널이 설명하는 상대 ·
  // 바뀌는 업종이 지금 입력과 달라지므로 패널을 숨기고 등록을 다시 누르게 한다.
  const [conflict, setConflict] = useState<{ info: TenantConflict; draftKey: string } | null>(null)
  // 전환하면서 이 브랜드를 경쟁사 목록에서 뺄 고객 브랜드(업종이 바뀌면 기본으로 고른다).
  const [removeFrom, setRemoveFrom] = useState<string[]>([])
  // 등록 완료 시 true — 등록 완료 단계에서 "이 브랜드 전체 측정"을 바로 실행할 수 있게 한다.
  const [registered, setRegistered] = useState(false)
  // 실제로 등록된 id — 다른 범위로 하나 더 등록하면 초안 id(gunsan)가 아니라 범위 꼬리가 붙은 id(gunsan-national)다.
  // 이것을 안 쓰면 「6 측정」이 새 브랜드가 아니라 원래 브랜드를 잰다.
  const [registeredAs, setRegisteredAs] = useState<string | null>(null)
  // 다른 범위로 하나 더 등록할 때 원래 브랜드의 사실 · 브랜드 페이지 · 발행 설정을 가져올지(기본 켬).
  const [copyBusiness, setCopyBusiness] = useState(true)
  const [measuring, setMeasuring] = useState(false)
  const claim = useMeasureClaim()
  // 측정에 걸리는 시간 — 고정 숫자(「보통 3분」) 대신 이 PC의 최근 측정 기록으로 말한다(상용화 UI 3차 U13).
  const measureStatus = useMeasureStatus()
  // 측정을 건너뛰었나 — 6단계를 '완료'로 보고 다음 할 일을 안내한다.
  const [skippedMeasure, setSkippedMeasure] = useState(false)
  const [measureMsg, setMeasureMsg] = useState<string | null>(null)
  // 경쟁사도 cohortOnly로 함께 측정 → 코호트 랭킹이 1/N으로 채워진다(기본 켬).
  const [withCohort, setWithCohort] = useState(true)
  // 글 운영용 전용 이름 없는 질문(점수에 셈)을 질문지에 함께 만들지(기본 끔 — 측정 비용이 약 1.7배).
  // 전용 이름 없는 질문은 기본으로 함께 만든다(2026-12-01 결정 — 새 브랜드는 공통 + 전용 26 + 이름 넣은 질문 = 62문항). 진단만 받는 브랜드는 끈다.
  const [withUnnamed, setWithUnnamed] = useState(true)
  // 질문 설계 정보(2026-12-02) — 전용 · 이름 넣은 질문의 방향. 목록 칸은 쉼표로 나눠 적는다. 비우면 예전처럼 업종 · 지역으로만 만든다.
  const [qpAudience, setQpAudience] = useState('')
  const [qpFocus, setQpFocus] = useState('')
  const [qpConditions, setQpConditions] = useState('')
  const [qpExcluded, setQpExcluded] = useState('')
  const [qpBusy, setQpBusy] = useState(false)
  const [qpMsg, setQpMsg] = useState<string | null>(null)
  const [suggestingComp, setSuggestingComp] = useState(false)
  // 오래 걸리는 작업마다 경과 초. 1단계는 실측 90초가 넘어 침묵이 가장 길다.
  const busySec = useElapsed(busy)
  const factsSec = useElapsed(findingFacts)
  const compSec = useElapsed(suggestingComp)
  /**
   * 서버가 보고하는 측정 진행. 경과 초는 "멈추지 않았다"까지만 말하고, 어디쯤인지는 못 말한다.
   * 코호트를 함께 재면 브랜드가 여럿이므로 목록으로 받는다.
   */
  const [progress, setProgress] = useState<ActiveMeasure[]>([])
  useEffect(() => {
    if (!measuring || measureVia !== 'local') return
    let alive = true
    const poll = () => {
      fetch('/api/measure-status')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (alive && d?.active) setProgress(d.active)
        })
        .catch(() => {})
    }
    poll()
    const t = window.setInterval(poll, 2000)
    return () => {
      alive = false
      window.clearInterval(t)
      setProgress([])
    }
  }, [measuring, measureVia])
  const [compMsg, setCompMsg] = useState<string | null>(null)
  // 경쟁사 정하는 방법 — 기본은 자동 추천(추천 5곳을 그대로 쓴다), 고르면 직접 입력(칸에서 고친다). 2026-12-02 사용자 요청.
  const [compMode, setCompMode] = useState<'auto' | 'manual'>('auto')
  // 코호트 표기 불일치 방지 — 기존 브랜드의 업종·지역을 자동완성으로 제공한다.
  const [cohortIndustries, setCohortIndustries] = useState<string[]>([])
  const [cohortRegions, setCohortRegions] = useState<string[]>([])

  useEffect(() => {
    let alive = true
    fetch('/api/tenants?all=1')
      .then((r) => (r.ok ? r.json() : []))
      .then((list: { industry?: string; region?: string }[]) => {
        if (!alive || !Array.isArray(list)) return
        const uniq = (vals: (string | undefined)[]) =>
          [...new Set(vals.filter((v): v is string => Boolean(v && v.trim())))].sort((a, b) => a.localeCompare(b, 'ko'))
        setCohortIndustries(uniq(list.map((t) => t.industry)))
        setCohortRegions(uniq(list.map((t) => t.region)))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // 배포(Vercel)에서도 /api/health가 canRegister를 알려 준다.
  useEffect(() => {
    let alive = true
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return
        setCanRegister(Boolean(d.canRegister))
        setMeasureVia(d.measureVia === 'local' || d.measureVia === 'github' ? d.measureVia : 'none')
        setAddrLookupOn(typeof d.backend === 'string' && d.backend !== 'vercel')
        if (d.engineKeys) {
          const keys = d.engineKeys as Record<string, boolean>
          setKeyStatus(keys)
          // 전역 지정이 있으면 그것이 실제로 쓰일 값이다 — 체크된 것과 재는 것이 같아야 한다.
          const global = Array.isArray(d.collectEngines) ? (d.collectEngines as string[]) : null
          setGlobalEngines(global)
          const withKey = (global ?? ENGINE_CHOICES.map((e) => e.id)).filter((id) => keys[id])
          if (withKey.length > 0) setEngines(withKey)
        }
      })
      .catch(() => {
        if (alive) setCanRegister(false)
      })
    return () => {
      alive = false
    }
  }, [])

  /** 판별한 시장을 적고, 사람이 질문 언어를 직접 고르지 않았으면 그에 맞춰 고른다. 추론 서버에 넘길 값을 돌려준다. */
  function applyMarket(m: BrandMarket): InferMarket {
    setMarket(m)
    if (!langTouched) setQuestionLanguage(m.foreign ? 'en' : 'ko')
    return m.foreign ? 'intl' : 'kr'
  }

  async function handleExtract(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setExtracted(false)
    const parsed = parsePublicHttpUrl(url)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    setBusy(true)
    setFieldSrc(brandName.trim() ? { brandName: 'typed' } : {})
    try {
      const payload = await fetchPage(parsed.href)
      if (payload.fetchError && !payload.html) {
        // 페이지를 못 읽어도 도메인으로는 추론할 수 있다(봇 차단 때와 같은 길). 전에는 도메인만 넣고 끝나 업종 · 지역이 비었다 —
        // visittallinn.ee가 앱 수집에서 응답 시간 초과로 이 길을 탔다(2026-12-09).
        const failedDomain = hostToDomain(parsed.href)
        setDomain(failedDomain)
        markSrc('domain', 'page')
        const failedMarket = applyMarket(detectBrandMarket({ domain: failedDomain, brandName }))
        setExtracted(true)
        let name = brandName.trim()
        let ind = industry
        let reg = region
        try {
          const rd = await fetch('/api/infer?kind=domain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain: failedDomain, market: failedMarket }),
          })
          if (rd.ok) {
            const jd = (await rd.json()) as { brandName?: string; industry?: string; region?: string; address?: string }
            if (jd.brandName && !name) {
              name = jd.brandName
              setBrandName(jd.brandName)
              markSrc('brandName', 'search')
            }
            if (jd.industry && !ind) {
              ind = jd.industry
              setIndustry(jd.industry)
              markSrc('industry', 'search')
            }
            if (jd.region && !reg) {
              reg = jd.region
              setRegion(jd.region)
              markSrc('region', 'search')
            }
            if (jd.address && !address) {
              setAddress(jd.address)
              markSrc('address', 'search')
            }
          }
        } catch (err) {
          console.error('[BrandOnboarding] 도메인 추론 실패 — 칸은 직접 채우면 된다', err)
        }
        setError(
          `페이지를 가져오지 못했습니다: ${payload.fetchError.replace(/[.\s]+$/, '')}. ${
            ind || reg ? 'AI가 도메인으로 추론한 값을 넣었으니 확인해 주세요.' : '브랜드명·업종·지역은 직접 입력해 진행할 수 있습니다.'
          }`,
        )
        const intlFailed = failedMarket === 'intl'
        const scope = await resolveScope(name, ind, '', false, intlFailed)
        await autoFillCompetitors(name, ind, scope.marketScope === 'local' ? reg : NATIONAL_REGION, failedDomain, true, scope, intlFailed)
        return
      }
      const s = extractPage({
        requestedUrl: parsed.href,
        finalUrl: payload.finalUrl || parsed.href,
        status: payload.status,
        contentType: payload.contentType,
        redirected: payload.redirected,
        html: payload.html,
        robotsTxt: payload.robotsTxt,
        robotsTxtStatus: payload.robotsTxtStatus,
        sitemapFound: payload.sitemapFound,
        llmsTxtFound: payload.llmsTxtFound,
        xRobotsTag: payload.xRobotsTag,
        fetchError: payload.fetchError,
        fetchErrorCode: payload.fetchErrorCode,
        renderMode: payload.renderMode,
        rendered: payload.rendered,
        renderWarning: payload.renderWarning,
      })
      // 봇 차단(JS-only 리다이렉트) 감지 — body에 실제 텍스트가 없고 JS 리다이렉트 패턴만 있으면 경고.
      const htmlContent = payload.html || ''
      const isBotBlocked =
        !s.mainText?.trim() &&
        !s.title?.trim() &&
        (htmlContent.includes('ckattempt') || htmlContent.includes('slowAES') ||
          (htmlContent.length < 3000 && /location\.href/.test(htmlContent)))

      const guessedName =
        s.ogSiteName?.trim() ||
        s.orgCandidates?.[0]?.trim() ||
        (s.title || '').split(/[|\-–—:·]/)[0].trim()
      const finalDomain = hostToDomain(s.finalUrl || parsed.href)
      setDomain(finalDomain)
      markSrc('domain', 'page')
      // 사람이 친 상호가 페이지 <title>·og:site_name보다 나은 근거다 — 그 브랜드를 찾는
      // 사람이 실제로 부르는 이름이기 때문이다. 실측: 「이디야커피」가 「Ediya」로 바뀌었고,
      // 한국어 답변은 "이디야"라고 하므로 그대로 두면 언급 판정이 대부분을 놓친다.
      // 뽑은 이름은 버리지 않고 별칭 후보로 넘긴다(그 표기도 답변에 나올 수 있다).
      setBrandName((prev) => prev.trim() || guessedName)
      if (!brandName.trim() && guessedName) markSrc('brandName', 'page')
      if (guessedName && brandName.trim() && guessedName !== brandName.trim()) {
        setAliases((prev) => (prev.includes(guessedName) ? prev : [...prev, guessedName]))
      }
      // 진단용 extractPage는 footer를 버리므로, 주소는 원본 HTML 전체에서 다시 찾는다.
      const pagePlain = htmlToPlain(payload.html || '')
      // 해외 브랜드면 한국 주소 · 지역 규칙(도로명 정규식 · 연락처 페이지 · 주소 검색)을 건너뛰고 추론을 해외판으로 부른다.
      const inferMarket = applyMarket(
        detectBrandMarket({
          domain: finalDomain,
          htmlLang: s.lang,
          ogLocale: ogLocaleFromHtml(payload.html || ''),
          text: s.mainText || pagePlain,
          brandName,
        }),
      )
      const intl = inferMarket === 'intl'
      let resolvedAddr = intl ? '' : firstKrAddress(s.mainText || '') || firstKrAddress(pagePlain)
      let resolvedRegion = (intl ? '' : regionFromAddress(resolvedAddr)) || region
      let resolvedIndustry = industry
      if (resolvedAddr) markSrc('address', 'page')
      if (resolvedRegion && !region) markSrc('region', 'page')
      // 서초구 강남대로/강남역 병원은 기존 코호트가 "서울 강남"인 경우가 많다.
      if (
        resolvedRegion === '서울 서초' &&
        cohortRegions.includes('서울 강남') &&
        /강남역|강남대로/.test(pagePlain)
      ) {
        resolvedRegion = '서울 강남'
      }
      if (resolvedAddr) setAddress(resolvedAddr)
      if (resolvedRegion) setRegion((prev) => prev || resolvedRegion)
      setExtracted(true)

      // 업종·지역·주소는 정규식만으로 부족하니, 읽어온 본문+푸터 위치 단서를 Gemini로 추론해 비어 있는 칸만 채운다.
      const pageText = (s.mainText || '').trim()
      // 위치 단서는 한국 주소 · 지명 규칙이라 해외 페이지에는 붙이지 않는다.
      const clues = intl ? '' : locationClues(pagePlain)
      const inferText = [clues && `위치 단서:\n${clues}`, pageText].filter(Boolean).join('\n\n')
      if (isBotBlocked || !pageText) {
        // 봇 차단 또는 텍스트 없음 — 도메인으로 추론 시도
        try {
          const res = await fetch('/api/infer?kind=domain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain: finalDomain, market: inferMarket }),
          })
          if (res.ok) {
            const inferred = (await res.json()) as { brandName?: string; industry?: string; region?: string; address?: string }
            if (inferred.brandName) {
              if (!brandName.trim() && !guessedName) markSrc('brandName', 'search')
              setBrandName((prev) => prev || inferred.brandName!)
            }
            if (inferred.industry) {
              if (!resolvedIndustry) markSrc('industry', 'search')
              resolvedIndustry = resolvedIndustry || inferred.industry
              setIndustry((prev) => prev || inferred.industry!)
            }
            if (inferred.region) {
              if (!resolvedRegion) markSrc('region', 'search')
              resolvedRegion = resolvedRegion || inferred.region
              setRegion((prev) => prev || inferred.region!)
            }
            if (!resolvedAddr && inferred.address) {
              markSrc('address', 'search')
              resolvedAddr = inferred.address
              setAddress((prev) => prev || inferred.address!)
            }
          }
        } catch {
          // 추론 실패는 무시
        }
        if (isBotBlocked) {
          setError('이 사이트는 봇 차단이 적용되어 자동 추출이 제한됩니다. AI가 도메인 기반으로 일부 정보를 채웠으니 확인 후 수정해 주세요.')
        }
      }
      if (inferText) {
        try {
          const res = await fetch('/api/infer?kind=brand', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: inferText, brandName: guessedName, market: inferMarket }),
          })
          if (res.ok) {
            const inferred = (await res.json()) as { industry?: string; region?: string; address?: string }
            if (inferred.industry) {
              if (!resolvedIndustry) markSrc('industry', 'page')
              resolvedIndustry = resolvedIndustry || inferred.industry
              setIndustry((prev) => prev || inferred.industry!)
            }
            if (inferred.region) {
              if (!resolvedRegion) markSrc('region', 'page')
              resolvedRegion = resolvedRegion || inferred.region
              setRegion((prev) => prev || inferred.region!)
            }
            if (!resolvedAddr && inferred.address) {
              markSrc('address', 'page')
              resolvedAddr = inferred.address
              setAddress((prev) => prev || inferred.address!)
            }
          }
        } catch {
          // 추론 실패는 무시 — 사용자가 직접 입력하면 된다.
        }
      }

      // A) 주소가 아직 없으면 같은 도메인의 "오시는 길·연락처" 페이지를 찾아 한 번 더 수집·추출한다.
      if (!resolvedAddr && !intl) {
        const contactUrl = findContactUrl(payload.html || '', s.finalUrl || parsed.href)
        const guarded = contactUrl ? parsePublicHttpUrl(contactUrl) : null
        if (guarded?.ok) {
          try {
            const cp = await fetchPage(guarded.href)
            if (cp.html) {
              const cs = extractPage({
                requestedUrl: guarded.href,
                finalUrl: cp.finalUrl || guarded.href,
                status: cp.status,
                contentType: cp.contentType,
                redirected: cp.redirected,
                html: cp.html,
                robotsTxt: cp.robotsTxt,
                robotsTxtStatus: cp.robotsTxtStatus,
                sitemapFound: cp.sitemapFound,
                llmsTxtFound: cp.llmsTxtFound,
                xRobotsTag: cp.xRobotsTag,
                fetchError: cp.fetchError,
                fetchErrorCode: cp.fetchErrorCode,
                renderMode: cp.renderMode,
                rendered: cp.rendered,
                renderWarning: cp.renderWarning,
              })
              const cText = (cs.mainText || '').trim()
              const cPlain = htmlToPlain(cp.html || '')
              let contactAddr = firstKrAddress(cText) || firstKrAddress(cPlain)
              if (!contactAddr && cText) {
                try {
                  const r2 = await fetch('/api/infer?kind=brand', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: cText, brandName: guessedName }),
                  })
                  if (r2.ok) {
                    const inf2 = (await r2.json()) as { address?: string }
                    if (inf2.address) contactAddr = inf2.address
                  }
                } catch {
                  // 무시
                }
              }
              if (contactAddr) {
                resolvedAddr = contactAddr
                markSrc('address', 'page')
                setAddress((prev) => prev || contactAddr)
                const fromAddr = regionFromAddress(contactAddr)
                if (fromAddr) {
                  if (!resolvedRegion) markSrc('region', 'page')
                  resolvedRegion = resolvedRegion || fromAddr
                  setRegion((prev) => prev || fromAddr)
                }
              }
            }
          } catch {
            // 연락처 페이지 수집 실패는 무시 — 직접 입력하면 된다.
          }
        }
      }

      // B) 페이지에서 끝까지 못 찾으면 브랜드명+지역으로 주소 조회(Vercel 포함).
      if (!resolvedAddr && guessedName && !intl) {
        try {
          const rb = await fetch('/api/infer?kind=address', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ brandName: guessedName, region: resolvedRegion }),
          })
          if (rb.ok) {
            const jb = (await rb.json()) as { address?: string }
            if (jb.address) {
              markSrc('address', 'search')
              setAddress((prev) => prev || jb.address!)
              const fromAddr = regionFromAddress(jb.address)
              if (fromAddr) {
                if (!resolvedRegion) markSrc('region', 'search')
                setRegion((prev) => prev || fromAddr)
              }
            }
          }
        } catch {
          // 무시 — 직접 입력하면 된다.
        }
      }

      // C) 업종·지역·주소가 아직 비어 있으면 도메인 그라운딩으로 최종 보강한다.
      //    JS 렌더링 사이트(예: banobagi.com)는 정적 수집 텍스트가 비거나 빈약해, 위 텍스트 추론이
      //    업종을 못 채우는 경우가 있다. 그러면 환경(Vercel/로컬)마다 페이지 수집 결과가 달라 결과가
      //    엇갈리고, 업종이 비면 아래 경쟁사 자동추론까지 건너뛴다. 도메인 추론으로 빈 칸만 메워
      //    두 환경이 같은 결과로 수렴하게 한다. (사용자가 등록 전 확인하므로 안전한 폴백)
      //    해외판 도메인 추론은 엔진 여럿을 한 바퀴 돌아 느리다 — 주소만 빈 경우엔 부르지 않는다(주소는 사실 칸에만 쓰인다).
      if ((!resolvedIndustry || !resolvedRegion || (!resolvedAddr && !intl)) && finalDomain) {
        try {
          const rd = await fetch('/api/infer?kind=domain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain: finalDomain, market: inferMarket }),
          })
          if (rd.ok) {
            const jd = (await rd.json()) as { industry?: string; region?: string; address?: string }
            if (jd.industry) {
              if (!resolvedIndustry) markSrc('industry', 'search')
              resolvedIndustry = resolvedIndustry || jd.industry
              setIndustry((prev) => prev || jd.industry!)
            }
            if (jd.region) {
              if (!resolvedRegion) markSrc('region', 'search')
              resolvedRegion = resolvedRegion || jd.region
              setRegion((prev) => prev || jd.region!)
            }
            if (jd.address && !resolvedAddr) {
              markSrc('address', 'search')
              resolvedAddr = jd.address
              setAddress((prev) => prev || jd.address!)
            }
          }
        } catch {
          // 무시 — 사용자가 직접 채우면 된다.
        }
      }

      // D) 업종이 끝까지 비면 브랜드명에서 직접 추출한다(결정적·환경 무관 폴백).
      //    한국 상호는 업종을 포함하는 경우가 많다("바노바기성형외과의원"→"성형외과"). AI 그라운딩이
      //    간헐적으로 업종을 누락해도 이름으로 확실히 채워, 경쟁사 자동추론까지 이어지게 한다.
      if (!resolvedIndustry && guessedName) {
        const fromName = industryFromName(guessedName)
        if (fromName) {
          resolvedIndustry = fromName
          setIndustry((prev) => prev || fromName)
        }
      }

      // 시장 범위 → 경쟁사. 전국형 · B2B형이면 경쟁사를 지역으로 좁히지 않는다(지역 칸은 「국내」로 보인다).
      const scope = await resolveScope(guessedName, resolvedIndustry, inferText, false, intl)
      const compRegion = scope.marketScope === 'local' ? resolvedRegion : NATIONAL_REGION
      // 경쟁사 자동 채우기 — URL·상호 두 진입 경로가 공유한다. URL 경로는 사용자가 이미 넣은 경쟁사는 보존.
      await autoFillCompetitors(guessedName, resolvedIndustry, compRegion, finalDomain, true, scope, intl)
    } catch (err) {
      setError(err instanceof Error ? err.message : '수집 중 오류가 발생했습니다.')
    } finally {
      setBusy(false)
    }
  }

  /**
   * 시장 범위를 정한다 — 사람이 이미 골랐으면 그 값, 아니면 추론(kind=scope). 경쟁사 추론보다 먼저 불러야
   * 경쟁사를 맞는 기준(같은 지역 / 전국 / 같은 고객사)으로 찾는다. 추론이 실패하면 지역형.
   */
  async function resolveScope(
    name: string,
    industryVal: string,
    text: string,
    fresh = false,
    intl = false,
  ): Promise<{ marketScope: MarketScope; buyer: string }> {
    // fresh: 다른 브랜드를 새로 조회했다 — 앞 브랜드에서 고른 값을 쓰지 않는다(state는 이 렌더의 값이라 직접 넘긴다).
    if (scopeTouched && !fresh) return { marketScope, buyer }
    // 해외 브랜드는 지역형으로 둔다 — 전국형 · B2B형의 지역 「국내」는 한국이라, 해외 브랜드에 붙이면 한국 시장으로 잰다.
    if (intl) {
      setMarketScope('local')
      setBuyer('')
      setScopeInferred(null)
      return { marketScope: 'local', buyer: '' }
    }
    if (!name || !industryVal) return { marketScope: 'local', buyer: '' }
    try {
      const r = await fetch('/api/infer?kind=scope', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandName: name, industry: industryVal, text: text.slice(0, 1500) }),
      })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = (await r.json()) as { marketScope?: MarketScope; buyer?: string }
      const scope: MarketScope = j.marketScope === 'national' || j.marketScope === 'b2b' ? j.marketScope : 'local'
      const who = scope === 'b2b' ? (j.buyer ?? '').trim() : ''
      setMarketScope(scope)
      setBuyer(who)
      setScopeInferred(scope)
      return { marketScope: scope, buyer: who }
    } catch (err) {
      console.error('[BrandOnboarding] 시장 범위를 추론하지 못했습니다 — 지역형으로 둡니다', err)
      return { marketScope: 'local', buyer: '' }
    }
  }

  // 경쟁사 자동 채우기 — 경쟁사 칸이 비어 있고 브랜드·업종이 있으면 추론한다(URL·상호 공용).
  // 로컬은 즉시 추론, 배포는 도메인이 있으면 CI에 맡기고 폴링, 도메인이 없으면 직접 입력을 안내한다.
  async function autoFillCompetitors(
    name: string,
    industryVal: string,
    regionVal: string,
    domainVal: string,
    skipIfFilled: boolean,
    scope: { marketScope: MarketScope; buyer: string } = { marketScope: 'local', buyer: '' },
    intl = false,
  ) {
    if (!name || !industryVal) return
    if (skipIfFilled && competitorsRaw.trim()) return
    // 처음 채울 때도 함께 측정하는 수까지만 — 6번째부터는 측정하지 않는 「대기」가 된다.
    const fill = (list: { name: string; domain?: string }[]) =>
      setCompetitorsRaw(
        list
          .slice(0, COMPETITOR_MEASURED_MAX)
          .map((c) => (c.domain ? `${c.name}, ${c.domain}` : c.name))
          .join('\n'),
      )
    // 해외 브랜드 — 한국판 추천(한국어 이름 · 같은 시군구 · 「국내」)을 쓰면 한국 관광공사 같은 엉뚱한 곳이 나온다(2026-12-08).
    // 경쟁 범위를 붙여 해외판으로 묻는다. 영어 회상은 Vercel 리전 문제가 없어 배포에서도 CI를 거치지 않고 바로 부른다.
    if (intl) {
      const reach = reachTouched ? compReach : defaultCompetitorReach(industryVal)
      if (!reachTouched) setCompReach(reach)
      try {
        setCompMsg(`경쟁사 추론 중… (${reachTitle(reach)} · 영어 공식 이름)`)
        const r = await fetch('/api/infer?kind=competitors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandName: name, industry: industryVal, region: regionVal, domain: domainVal, market: 'intl', reach, ...scope }),
        })
        const list = r.ok ? ((await r.json()) as { name: string; domain?: string; city?: string }[]) : []
        if (Array.isArray(list) && list.length) {
          fill(list)
          rememberCities(list)
          setCompMsg(`✓ 경쟁사 ${Math.min(list.length, COMPETITOR_MEASURED_MAX)}곳 자동 추천됨(${reachTitle(reach)}) — 경쟁 범위를 바꾸면 다시 찾습니다.`)
        } else setCompMsg('경쟁사 자동 추론 결과가 없습니다 — 영어 공식 이름과 도메인을 직접 입력하세요.')
      } catch (err) {
        console.error('[BrandOnboarding] 해외 경쟁사 추론 실패', err)
        setCompMsg(null)
      }
      return
    }
    if (addrLookupOn) {
      // 로컬 — 그라운딩 추론이 동기로 동작한다.
      try {
        setCompMsg('경쟁사 추론 중…')
        const r = await fetch('/api/infer?kind=competitors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandName: name, industry: industryVal, region: regionVal, ...scope }),
        })
        const list = r.ok ? ((await r.json()) as { name: string; domain?: string }[]) : []
        if (Array.isArray(list) && list.length) {
          fill(list)
          setCompMsg(`✓ 경쟁사 ${Math.min(list.length, COMPETITOR_MEASURED_MAX)}곳 자동 추천됨 — 바꾸려면 「직접 입력」을 고르세요.`)
        } else setCompMsg('경쟁사 자동 추론 결과가 없습니다 — 직접 입력하세요.')
      } catch {
        setCompMsg(null)
      }
      return
    }
    // 배포 — Vercel은 추론이 안 되므로 CI 러너에 맡기고 결과를 폴링한다(~1-2분). 폴링 키가 도메인이라 도메인이 필요.
    if (!domainVal) {
      setCompMsg('도메인이 없어 경쟁사 자동 추론을 건너뜁니다 — 직접 입력하거나 측정 시 다시 추론합니다.')
      return
    }
    try {
      const dsp = await fetch('/api/infer?kind=competitors-dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandName: name, industry: industryVal, region: regionVal, domain: domainVal, ...scope }),
      })
      const dj = (await dsp.json().catch(() => ({}))) as { dispatched?: boolean }
      if (dj.dispatched) {
        setCompMsg('경쟁사 추론 중… (CI, ~1-2분) 완료되면 3.경쟁사에 자동 표시됩니다.')
        void (async () => {
          for (let i = 0; i < 26; i++) {
            await new Promise((r) => setTimeout(r, 7000))
            try {
              const pr = await fetch('/api/infer?kind=competitors-result', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ domain: domainVal }),
              })
              if (!pr.ok) continue
              const pj = (await pr.json()) as { pending: boolean; competitors: { name: string; domain?: string }[] }
              if (!pj.pending) {
                if (pj.competitors.length) {
                  fill(pj.competitors)
                  setCompMsg(`✓ 경쟁사 ${Math.min(pj.competitors.length, COMPETITOR_MEASURED_MAX)}곳 자동 추천됨 — 바꾸려면 「직접 입력」을 고르세요.`)
                } else setCompMsg('경쟁사 자동 추론 결과가 없습니다 — 직접 입력하세요.')
                return
              }
            } catch {
              // 다음 주기에 재시도
            }
          }
          setCompMsg('경쟁사 추론이 지연됩니다 — 직접 입력하거나 잠시 후 다시 시도하세요.')
        })()
      }
    } catch {
      // 무시 — 직접 입력하면 된다.
    }
  }

  // 상호(브랜드명) 기반 진입 — 이름만으로 도메인·업종·지역·주소를 역추론해 폼을 채운다.
  /**
   * 1단계 시작 — 주소가 있으면 페이지를 읽고(정확), 없으면 상호로 추론한다(빠름).
   *
   * 두 경로를 버튼 하나로 합친 이유: 접어 둔 대안은 아무도 안 쓴다. 주소를 넣으면 더 정확해지는데
   * 그 사실이 <details> 안에 숨어 있었다.
   */
  async function handleStart(e: FormEvent) {
    // 상호 칸에 주소를 넣으면 이름 · 별칭이 주소가 되어 AI 답변 속 상호를 언급으로 세지 못한다(실측 dona — 상용화 UI 3차 U7).
    // 주소는 홈페이지 칸으로 옮기고 상호를 다시 묻는다. 도메인 모양(「trip.com」)은 실제 이름일 수도 있어 확인만 받는다.
    if (isAddressLike(brandName)) {
      e.preventDefault()
      const moved = !url.trim()
      if (moved) setUrl(brandName.trim())
      setBrandName('')
      setError(
        `상호에는 사람들이 부르는 이름을 넣어 주세요 — 예: 도전과나눔. ${moved ? '넣으신 주소는 홈페이지 칸으로 옮겼습니다.' : '홈페이지 칸에는 이미 주소가 있어 그대로 두었습니다.'}`,
      )
      return
    }
    const typed = brandName.trim()
    if (
      isDomainLike(typed) &&
      !window.confirm(`「${typed}」${subjectParticle(typed).slice(typed.length)} 사람들이 부르는 브랜드 이름이 맞나요? 상호가 따로 있으면 취소하고 그 이름을 넣어 주세요.`)
    ) {
      e.preventDefault()
      return
    }
    // 다른 브랜드를 새로 조회하면 앞 브랜드의 등록 상태를 비운다 — 남으면 6단계가 앞 브랜드(registeredAs)를 잰다. URL 경로도 같다.
    setRegistered(false)
    setRegisteredAs(null)
    setRegisterMsg(null)
    setConflict(null)
    setMeasureMsg(null)
    setSkippedMeasure(false)
    if (url.trim()) {
      // URL 경로는 상호를 페이지에서 뽑지만, 사용자가 적어 넣은 상호가 더 믿을 만하다 —
      // handleExtract가 덮어쓰지 않도록 여기서 지키지는 않는다(2단계에서 확인·수정한다).
      await handleExtract(e)
      return
    }
    await handleIdentify(e)
  }

  async function handleIdentify(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setExtracted(false)
    const name = brandName.trim()
    if (!name) {
      setError('상호(브랜드명)를 입력하세요.')
      return
    }
    // 재검색(다른 브랜드 조회 후 재실행) 시 이전 결과가 남지 않도록 파생 필드를 먼저 비운다.
    // 상호(입력)와 지역 힌트(regionHint)만 유지하고, 아래에서 새 결과로 덮어쓴다.
    const hint = regionHint.trim()
    setDomain('')
    setIndustry('')
    setRegion('')
    setAddress('')
    setCompetitorsRaw('')
    setCompMsg(null)
    setMarketScope('local')
    // 질문 언어는 아래에서 판별한 시장으로 고른다 — 다른 브랜드를 새로 조회했으니 앞 브랜드에서 사람이 고른 언어는 잊는다.
    setQuestionLanguage('ko')
    setLangTouched(false)
    setMarket(null)
    setReachTouched(false)
    setPlaceNames([])
    setPlaceAliasOn(false)
    setCompCities({})
    setFieldSrc({ brandName: 'typed' })
    setCompMode('auto')
    setBuyer('')
    setScopeTouched(false)
    setScopeInferred(null)
    setScopeChangedAfterComp(false)
    // 다른 브랜드를 새로 조회했다 — 앞 브랜드의 질문 설계 정보를 넘기지 않는다.
    setQpAudience('')
    setQpFocus('')
    setQpConditions('')
    setQpExcluded('')
    setQpMsg(null)
    setBusy(true)
    try {
      type Identified = { brandName?: string; domain?: string; industry?: string; region?: string; address?: string; country?: string }
      const identify = async (m: InferMarket): Promise<Identified> => {
        const res = await fetch('/api/infer?kind=identify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandName: name, region: hint, market: m }),
        })
        return (res.ok ? await res.json() : {}) as Identified
      }
      // 한글 상호 · 한글 지역 힌트면 지금까지처럼 한국판으로 묻는다. 로마자 상호는 해외판으로 먼저 묻고, 추론한 나라가 한국이거나
      // 모르면 한국판으로 다시 묻는다(영문 상호를 쓰는 한국 브랜드 — 이 경우만 한 번 더 부른다).
      let info: Identified
      let found: BrandMarket
      if (hasHangul(name) || hasHangul(hint)) {
        info = await identify('kr')
        found = detectBrandMarket({ domain: info.domain, brandName: name })
      } else {
        const abroad = await identify('intl')
        found = detectBrandMarket({ domain: abroad.domain, country: abroad.country, brandName: name })
        info = found.foreign ? abroad : await identify('kr')
      }
      applyMarket(found)
      const resolvedName = info.brandName || name
      // 업종이 비면 상호에서 결정적으로 보강(경쟁사 추론까지 이어지게).
      const resolvedIndustry = info.industry || industryFromName(resolvedName)
      const resolvedRegion = info.region || hint

      // 새 결과로 덮어쓴다(값이 없으면 비운다 — 이전 브랜드 값 잔존 방지).
      // 상호만 예외다: 여기 오는 입력은 사람이 친 상호 그 자체이므로 추론이 다듬은 표기로
      // 바꾸지 않는다. 다른 표기는 별칭으로 들어간다.
      if (info.brandName && name.trim() && info.brandName !== name.trim()) {
        setAliases((prev) => (prev.includes(info.brandName!) ? prev : [...prev, info.brandName!]))
      }
      setBrandName(name.trim() || resolvedName)
      setDomain(info.domain || '')
      setIndustry(resolvedIndustry)
      setRegion(resolvedRegion)
      setAddress(info.address || '')
      setFieldSrc({
        brandName: 'typed',
        ...(info.domain ? { domain: 'search' as const } : {}),
        ...(info.industry ? { industry: 'search' as const } : {}),
        ...(info.region ? { region: 'search' as const } : resolvedRegion ? { region: 'typed' as const } : {}),
        ...(info.address ? { address: 'search' as const } : {}),
      })
      setExtracted(true)

      const scope = await resolveScope(resolvedName, resolvedIndustry, '', true, found.foreign)
      const compRegion = scope.marketScope === 'local' ? resolvedRegion : NATIONAL_REGION
      await autoFillCompetitors(resolvedName, resolvedIndustry, compRegion, info.domain || '', false, scope, found.foreign)

      if (!info.domain) {
        setError(
          '공식 도메인을 찾지 못했습니다. 홈페이지가 있으면 아래 “대표 도메인”에 직접 넣으면 측정 정확도(브랜드 소유 인용)가 올라갑니다. 없어도 등록·측정은 가능합니다.',
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '상호 조회 중 오류가 발생했습니다.')
    } finally {
      setBusy(false)
    }
  }

  // B) 수동 — 브랜드명+지역으로 웹검색 그라운딩 주소 조회. 사용자가 이름을 채운 뒤 쓰기 좋다.
  async function handleFindAddress() {
    if (!brandName.trim()) {
      setAddrMsg('브랜드명을 먼저 입력하세요.')
      return
    }
    setFindingAddr(true)
    setAddrMsg(null)
    try {
      const r = await fetch('/api/infer?kind=address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandName: brandName.trim(), region: region.trim() }),
      })
      const j = (await r.json().catch(() => ({}))) as { address?: string; error?: string }
      if (!r.ok) throw new Error(j.error || `조회 실패 (HTTP ${r.status})`)
      if (j.address) {
        setAddress(j.address)
        setAddrMsg(null)
        const fromAddr = regionFromAddress(j.address)
        if (fromAddr) setRegion((prev) => prev || fromAddr)
      } else {
        setAddrMsg('웹에서 주소를 확실히 찾지 못했습니다. 직접 입력하세요.')
      }
    } catch (err) {
      setAddrMsg(err instanceof Error ? err.message : '주소 조회 실패')
    } finally {
      setFindingAddr(false)
    }
  }

  const effectiveRegion = marketScope === 'local' ? region.trim() : NATIONAL_REGION
  // 경쟁사 칸의 줄 수 — 함께 측정은 앞 5곳까지(6번째부터는 대기).
  const compLines = parseCompetitors(competitorsRaw)
  // 지금 목록(자동 추천이면 보이는 5곳)에 있는 경쟁사의 도시 — 체크 칸 안내에 보인다.
  const compCityList = [
    ...new Set(
      (compMode === 'auto' ? compLines.slice(0, COMPETITOR_MEASURED_MAX) : compLines)
        .map((c) => compCities[c.name.trim().toLowerCase()])
        .filter((v): v is string => Boolean(v)),
    ),
  ]
  const compCount = compLines.length
  const compOverflow = compLines.slice(COMPETITOR_MEASURED_MAX).map((c) => c.name)
  const questionProfile: QuestionProfile | undefined = (() => {
    const p: QuestionProfile = {
      ...(qpAudience.trim() ? { audience: qpAudience.trim() } : {}),
      ...(splitProfileList(qpFocus).length ? { focusTopics: splitProfileList(qpFocus) } : {}),
      ...(splitProfileList(qpConditions).length ? { answerConditions: splitProfileList(qpConditions) } : {}),
      ...(splitProfileList(qpExcluded).length ? { excludedTopics: splitProfileList(qpExcluded) } : {}),
    }
    return Object.keys(p).length ? p : undefined
  })()
  const qpPreset = questionProfilePreset(industry)

  /** 질문 설계 정보 추천 — 홈페이지 · 검색 · 고른 사실로 채운다. 이미 적은 칸은 덮지 않는다(사람이 고친 값이 먼저다). */
  async function suggestQuestionProfile() {
    if (!brandName.trim() || !industry.trim()) return
    setQpBusy(true)
    setQpMsg('질문 설계를 추천받는 중…')
    try {
      const r = await fetch('/api/infer?kind=question-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brandName: brandName.trim(),
          industry: industry.trim(),
          region: effectiveRegion,
          marketScope,
          buyer,
          domain,
          facts: picked.map((f) => `${f.claim}: ${f.value}`),
          ...(questionLanguage === 'en' ? { language: 'en' } : {}),
        }),
      })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const { profile } = (await r.json()) as { profile: QuestionProfile | null }
      if (!profile) {
        setQpMsg('추천을 받지 못했습니다 — 직접 적거나 비워 두세요(비우면 업종 · 지역으로만 질문을 만듭니다).')
        return
      }
      setQpAudience((prev) => prev || profile.audience || '')
      setQpFocus((prev) => prev || (profile.focusTopics ?? []).join(', '))
      setQpConditions((prev) => prev || (profile.answerConditions ?? []).join(', '))
      setQpExcluded((prev) => prev || (profile.excludedTopics ?? []).join(', '))
      setQpMsg('✓ 추천을 채웠습니다 — 이 브랜드가 실제로 하는 것만 남기고 고치세요. 이미 적은 칸은 그대로 뒀습니다.')
    } catch (err) {
      console.error('[BrandOnboarding] 질문 설계를 추천받지 못했습니다', err)
      setQpMsg('추천을 받지 못했습니다 — 직접 적거나 비워 두세요.')
    } finally {
      setQpBusy(false)
    }
  }
  const english = questionLanguage === 'en'
  const tenant: TenantDraft = {
    tenantId: makeTenantId(domain, brandName) + (english ? EN_ID_SUFFIX : ''),
    brandName: brandName.trim(),
    // 브랜드명은 항상 첫 별칭. 추론·직접 입력분을 뒤에 붙인다(중복 제거는 sanitize가 한다).
    aliases: brandName.trim()
      ? [
          brandName.trim(),
          ...[...aliases, ...(market?.foreign && placeAliasOn ? placeNames : [])].filter(
            (a, i, all) => a.trim() && a.trim() !== brandName.trim() && all.indexOf(a) === i,
          ),
        ]
      : [],
    ownedDomains: domain ? [domain] : [],
    industry: industry.trim(),
    // 전국형 · B2B형은 지역이 「국내」다 — 본사 주소의 시 · 구는 주소(팩트)로만 남는다. 영어 질문이면 꼬리표로 비교 그룹을 나눈다.
    region: effectiveRegion ? effectiveRegion + (english ? EN_REGION_TAG : '') : '',
    ...(english ? { questionLanguage: 'en' as const } : {}),
    ...(marketScope !== 'local' ? { marketScope } : {}),
    ...(marketScope === 'b2b' && buyer.trim() ? { buyer: buyer.trim() } : {}),
    // 5단계에서 고른 엔진. 데스크톱이 아니면 키를 알 수 없어 4개 그대로 두고, 측정 때
    // 키 없는 엔진이 걸러진다(부분 저하).
    engines,
    // 질문 배분은 서버가 정한다(위 TenantDraft 주석 참고).
    // 자동 추천 방식은 보이는 5곳만 보낸다(직접 입력 방식은 적은 대로 — 6번째부터는 서버가 대기로 둔다).
    competitors: (compMode === 'auto' ? compLines.slice(0, COMPETITOR_MEASURED_MAX) : compLines).map((c) => {
      // 도시 이름 별칭을 켰으면 경쟁사도 자기 도시 이름으로 센다(우리만 세면 비교가 기운다).
      const city = market?.foreign && placeAliasOn ? compCities[c.name.trim().toLowerCase()] : undefined
      return city && !c.aliases.some((a) => a.toLowerCase() === city.toLowerCase()) ? { ...c, aliases: [...c.aliases, city] } : c
    }),
    // 주소 한 줄 + 3단계에서 고른 사실. 주소와 값이 겹치면 고른 쪽이 보통 더 자세하다.
    factGraph: [
      ...(address.trim()
        ? [
            {
              id: 'brand-address',
              type: 'location',
              claim: '주소',
              value: address.trim(),
              updatedAt: new Date().toISOString().slice(0, 10),
            },
          ]
        : []),
      ...picked
        .filter((f) => f.value.replace(/\s/g, '') !== address.trim().replace(/\s/g, ''))
        .map((f, i) => ({
          id: `fact-${i + 1}`,
          type: f.type,
          claim: f.claim,
          value: f.value,
          updatedAt: new Date().toISOString().slice(0, 10),
        })),
    ],
    // 경쟁사 비움+측정 시 자동 추론된 경쟁사를 코호트로 함께 측정할지. 체크 해제 시에만 false로 전달.
    ...(withCohort ? {} : { autoCohort: false }),
    ...(withUnnamed ? { brandUnnamedCount: BRAND_UNNAMED_DEFAULT } : {}),
    ...(questionProfile ? { questionProfile } : {}),
  }

  // 도메인은 선택 — 홈페이지 없는 브랜드(상호 기반)도 등록·측정할 수 있게 한다(브랜드 소유 인용률만 0이 됨).
  const ready = Boolean(tenant.brandName && tenant.industry && tenant.region)
  // 해외 브랜드에서 자동 채우기가 못 채운 칸 — 등록을 막지는 않고 알린다(국내 브랜드는 지금처럼 * 표시만).
  const intlGaps = [
    !brandName.trim() && '브랜드명',
    !domain.trim() && '대표 도메인',
    !industry.trim() && '업종',
    !region.trim() && '지역',
  ].filter((v): v is string => Boolean(v))
  const canSuggestComp = Boolean(brandName.trim() && industry.trim())
  const json = JSON.stringify(tenant, null, 2)
  // 전환 패널이 어느 입력으로 확인한 것인지 비교하는 열쇠. 사실의 updatedAt은 렌더마다 오늘 날짜(UTC)로 다시 만들어져
  // 한국 시각 09:00을 넘기면 입력이 그대로여도 바뀌므로 뺀다.
  const draftKey = JSON.stringify({
    ...tenant,
    factGraph: tenant.factGraph.map((f) => ({ id: f.id, type: f.type, claim: f.claim, value: f.value })),
  })

  /** 브랜드 페이지에서 사실 후보를 뽑는다. 저장하지 않는다 — 고른 것만 등록 때 함께 간다. */
  async function findFacts() {
    const target = url.trim() || domain.trim()
    if (!target || !brandName.trim()) return
    setFindingFacts(true)
    setFactsMsg(null)
    try {
      const r = await fetchFactCandidatesFor(target, brandName.trim(), industry.trim())
      setFactCands(r.candidates)
      setPicked(r.candidates)
      setFactsMsg(
        r.candidates.length
          ? `${r.sourceUrl}에서 ${r.candidates.length}건을 찾았습니다. 값이 페이지에 글자 그대로 있는 것만 남겼습니다.`
          : `${r.sourceUrl}에는 확인 가능한 값이 없었습니다. 사실이 적힌 다른 주소(이용 안내·요금 등)를 2단계 도메인 칸에 넣어 보세요.`,
      )
    } catch (err) {
      setFactsMsg(err instanceof Error ? err.message : String(err))
      setFactCands([])
    } finally {
      setFindingFacts(false)
    }
  }

  // 같은 업종·지역 경쟁사를 Gemini로 추천해 경쟁사 칸에 병합한다. 도메인은 백엔드에서 DNS 검증된 것만 온다.
  async function suggestCompetitors(reachOverride?: CompetitorReach) {
    const reach = reachOverride ?? compReach
    setSuggestingComp(true)
    setCompMsg(
      market?.foreign
        ? `경쟁사를 추론하는 중… (${reachTitle(reach)} · 영어 공식 이름, 십여 초)`
        : '경쟁사를 추론하는 중… (웹검색·도메인 확인, 십여 초)',
    )
    try {
      const res = await fetch('/api/infer?kind=competitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brandName: brandName.trim(),
          industry: industry.trim(),
          region: effectiveRegion,
          marketScope,
          buyer: marketScope === 'b2b' ? buyer.trim() : '',
          // 해외 브랜드는 경쟁 범위를 붙여 해외판으로 찾는다(서버 inferIntlCompetitors).
          ...(market?.foreign ? { market: 'intl', reach, domain: domain.trim() } : {}),
        }),
      })
      setScopeChangedAfterComp(false)
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `추천 실패 (HTTP ${res.status})`)
      }
      const list = (await res.json()) as { name: string; domain: string; city?: string }[]
      if (market?.foreign && Array.isArray(list)) rememberCities(list)
      if (!Array.isArray(list) || list.length === 0) {
        setCompMsg('추천 결과가 없습니다 — 「직접 입력」을 골라 적어 주세요.')
        return
      }
      // 자동 추천 방식이면 목록을 새 추천 5곳으로 바꾼다(더하지 않는다). 직접 입력 방식은 아래처럼 빈자리만 채운다.
      if (compMode === 'auto') {
        const top = list.filter((c) => c.name).slice(0, COMPETITOR_MEASURED_MAX)
        setCompetitorsRaw(top.map((c) => (c.domain ? `${c.name}, ${c.domain}` : c.name)).join('\n'))
        const noDomain = top.filter((c) => !c.domain).length
        setCompMsg(
          `✓ 경쟁사 ${top.length}곳 자동 추천됨${noDomain ? ` — 도메인 미확인 ${noDomain}곳은 이름으로만 판정합니다` : ''}. 바꾸려면 「직접 입력」을 고르세요.`,
        )
        return
      }
      const existing = new Set(
        competitorsRaw
          .split('\n')
          .map((l) => l.split(',')[0]?.trim())
          .filter(Boolean),
      )
      // 함께 측정하는 수(5곳)까지만 더한다 — 넘치는 추천은 넣지 않고 이름만 알린다(넣으면 측정하지 않는 「대기」가 된다).
      const fresh = list.filter((c) => c.name && !existing.has(c.name))
      const room = Math.max(0, COMPETITOR_MEASURED_MAX - existing.size)
      const added = fresh.slice(0, room)
      const skipped = fresh.slice(room)
      const lines = added.map((c) => (c.domain ? `${c.name}, ${c.domain}` : c.name))
      if (lines.length) setCompetitorsRaw((prev) => [prev.trim(), ...lines].filter(Boolean).join('\n'))
      const noDomain = added.filter((c) => !c.domain).length
      const skippedNames = skipped.map((c) => c.name).join(', ')
      setCompMsg(
        added.length === 0
          ? `이미 ${COMPETITOR_MEASURED_MAX}곳이 있어 추천을 더하지 않았습니다.${skipped.length ? ` 추천: ${skippedNames}.` : ''}`
          : `✓ ${added.length}곳 추가${noDomain ? ` — 도메인 미확인 ${noDomain}곳은 이름만 넣었으니 확인·보완하세요` : ''}.` +
              (skipped.length
                ? ` 함께 측정은 ${COMPETITOR_MEASURED_MAX}곳까지라 ${skipped.length}곳은 넣지 않았습니다: ${skippedNames}. 바꾸려면 위 줄을 지우고 직접 적으세요.`
                : '') +
              ' 경쟁사는 직접 검토를 권합니다.',
      )
    } catch (err) {
      setCompMsg(`✗ ${err instanceof Error ? err.message : '추천 실패'}`)
    } finally {
      setSuggestingComp(false)
    }
  }

  // 등록만 한다 — 등록 후 드롭다운에 바로 보인다. 측정은 STAGE 1 "브랜드·경쟁사 측정"에서 별도로.
  async function registerBrand() {
    // 2단계에서 상호를 고쳤을 수 있다 — 주소면 등록하지 않는다(1단계와 같은 규칙).
    if (isAddressLike(tenant.brandName)) {
      setRegisterMsg('✗ 상호에 주소가 들어 있어요. 2단계에서 사람들이 부르는 이름으로 바꿔 주세요 — 예: 도전과나눔.')
      return
    }
    setRegistering(true)
    setConflict(null)
    setRegisterMsg('브랜드를 등록하는 중…')
    try {
      const reg = await fetch('/api/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json,
      })
      if (!reg.ok) {
        const body = (await reg.json().catch(() => ({}))) as { error?: string; conflict?: TenantConflict }
        if (reg.status === 409 && body.conflict) {
          // 덮어쓰지 않는다 — 무엇과 부딪혔는지 보이고, 같은 곳의 경쟁사면 전환을 고르게 한다.
          const c = body.conflict
          setConflict({ info: c, draftKey })
          // 업종이 바뀌면 그 고객의 경쟁사 줄은 「이름 겹침 · 측정 안 됨」이 되므로 빼기를 기본으로 고른다.
          setRemoveFrom(c.industry !== tenant.industry ? c.referencedBy.map((r) => r.tenantId) : [])
          setRegisterMsg(null)
          return
        }
        throw new Error(body.error || `등록 실패 (HTTP ${reg.status})`)
      }
      await reloadTenants()
      setTenantId(tenant.tenantId)
      setRegistered(true)
      setRegisteredAs(tenant.tenantId)
      // 등록 완료 — 아래 "이 브랜드 전체 측정 시작" 버튼으로 바로 측정할 수 있다(경쟁사·코호트 포함).
      setRegisterMsg(`✓ 등록 완료 — ${tenant.brandName}. 상단 브랜드 메뉴에서 선택할 수 있습니다.`)
    } catch (err) {
      setRegisterMsg(`✗ ${err instanceof Error ? err.message : '실패했습니다.'}`)
    } finally {
      setRegistering(false)
    }
  }

  // 경쟁사로만 재던 같은 곳을 고객 브랜드로 전환한다 — id를 그대로 두어 지난 기록을 잇는다(server/tenantPromote.ts).
  async function promoteBrand() {
    if (!conflict || conflict.draftKey !== draftKey) return
    const info = conflict.info
    setRegistering(true)
    setRegisterMsg('고객 브랜드로 전환하는 중…')
    try {
      const res = await fetch(`/api/tenants/${encodeURIComponent(tenant.tenantId)}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft: tenant, removeFrom }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        questionBankVersion?: string
        setAside?: string[]
        removedFrom?: string[]
        removeErrors?: { tenantId: string; error: string }[]
      }
      if (!res.ok) throw new Error(body.error || `전환 실패 (HTTP ${res.status})`)
      await reloadTenants()
      setTenantId(tenant.tenantId)
      setRegistered(true)
      setRegisteredAs(tenant.tenantId)
      const names = (ids: string[]) => ids.map((id) => info.referencedBy.find((r) => r.tenantId === id)?.brandName ?? id).join(', ')
      const kept = info.weeks > 0 ? ` 지난 기록 ${info.weeks}주를 잇습니다.` : ''
      const bank = body.questionBankVersion ? ` 질문지는 첫 측정에서 새로 만듭니다(${body.questionBankVersion}).` : ''
      const aside = body.setAside?.length ? ` 경쟁사일 때 고친 설정(${body.setAside.join(' · ')})은 백업으로 옮겼습니다.` : ''
      const removed = body.removedFrom?.length ? ` ${names(body.removedFrom)} 경쟁사 목록에서 뺐습니다.` : ''
      const failed = body.removeErrors?.length
        ? ` 빼지 못한 곳: ${body.removeErrors.map((e) => `${names([e.tenantId])}(${e.error})`).join(', ')}`
        : ''
      const moved = info.industry !== tenant.industry || info.region !== tenant.region
      const wait = moved && info.measuredThisWeek ? ' 이번 주에 경쟁사로 잰 기록을 남기려면 다음 주 월요일부터 재세요.' : ''
      setConflict(null)
      setRegisterMsg(
        `✓ 고객 브랜드로 전환했습니다 — ${tenant.brandName}.${kept}${bank}${aside}${removed}${failed}${wait}`,
      )
    } catch (err) {
      setRegisterMsg(`✗ ${err instanceof Error ? err.message : '실패했습니다.'}`)
    } finally {
      setRegistering(false)
    }
  }

  // 같은 홈페이지를 다른 범위로 하나 더 등록한다 — 부딪힌 고객 브랜드는 그대로 두고 id에 범위 꼬리를 붙인 새 브랜드를 만든다
  // (server/tenantPromote.ts registerVariant, lib/brandVariant.ts).
  async function registerVariantBrand() {
    if (!conflict || conflict.draftKey !== draftKey) return
    const info = conflict.info
    setRegistering(true)
    setRegisterMsg('다른 범위로 하나 더 등록하는 중…')
    try {
      const res = await fetch(`/api/tenants/${encodeURIComponent(tenant.tenantId)}/variant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft: tenant, copyBusinessFiles: copyBusiness }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        tenantId?: string
        questionBankVersion?: string
        copied?: string[]
        copyErrors?: { file: string; error: string }[]
        setAside?: string[]
        restoredWeeks?: number
      }
      if (!res.ok || !body.tenantId) throw new Error(body.error || `등록 실패 (HTTP ${res.status})`)
      await reloadTenants()
      setTenantId(body.tenantId)
      setRegistered(true)
      setRegisteredAs(body.tenantId)
      const copied = body.copied?.length ? ` ${info.brandName}에서 ${objectParticle(body.copied.join(' · '))} 가져왔습니다.` : ''
      const failed = body.copyErrors?.length ? ` 가져오지 못한 것: ${body.copyErrors.map((e) => `${e.file}(${e.error})`).join(', ')}.` : ''
      const aside = body.setAside?.length ? ` 지운 같은 id에 남아 있던 설정(${body.setAside.join(' · ')})은 백업으로 옮겼습니다.` : ''
      const restored = body.restoredWeeks ? ` 지운 같은 id의 지난 기록 ${body.restoredWeeks}주가 되살아났습니다.` : ''
      setConflict(null)
      setRegisterMsg(
        `✓ 다른 범위로 하나 더 등록했습니다 — ${tenant.brandName} · ${scopeLabel(tenant.marketScope)}. ` +
          `기존 ${info.brandName}(${info.industry} · ${info.region})${topicParticle(info.brandName).slice(info.brandName.length)} 그대로입니다.` +
          `${copied}${failed}${aside}${restored}` +
          ` 질문지는 첫 측정에서 만듭니다(${body.questionBankVersion ?? tenant.questionBankVersion}).`,
      )
    } catch (err) {
      setRegisterMsg(`✗ ${err instanceof Error ? err.message : '실패했습니다.'}`)
    } finally {
      setRegistering(false)
    }
  }

  // 등록한 본 브랜드를 바로 전체 측정한다(경쟁사·코호트 포함) — STAGE 1로 이동하지 않고 여기서 실행.
  // 로컬은 이 탭에서 즉시 측정(서버가 진행 상태를 추적), 배포는 GitHub Actions를 트리거한다.
  async function measureRegisteredBrand() {
    const id = registeredAs ?? tenant.tenantId
    if (!id || measuring) return
    setMeasuring(true)
    setMeasureMsg(
      measureVia === 'github'
        ? `${tenant.brandName} GitHub Actions 측정 요청 중…`
        : `${tenant.brandName} ${MEASURING_NOTE}`,
    )
    try {
      if (measureVia === 'github') {
        const res = await fetch('/api/measure-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'run', tenantId: id }),
        })
        const body = (await res.json().catch(() => ({}))) as { error?: string; htmlUrl?: string }
        if (!res.ok) throw new Error(body.error || `측정 요청 실패 (HTTP ${res.status})`)
        setMeasureMsg(
          `✓ GitHub Actions가 시작됐습니다. 수 분~수십 분 뒤 결과가 반영됩니다.` +
            (body.htmlUrl ? ` 진행: ${body.htmlUrl}` : ''),
        )
        return
      }
      // 이 화면이 결과를 알린다 — 이 화면을 보고 있으면 화면 아래 결과 띠를 겹쳐 띄우지 않는다.
      claim(id)
      const d = await measureTenantAll(id)
      setMeasureMsg(`✓ ${d.brandName ?? tenant.brandName} 측정을 마쳤습니다 — Brand AEO ${d.aeoScore ?? '?'}점(100점 만점). 개요 · 경쟁 순위에서 확인하세요.`)
    } catch (err) {
      setMeasureMsg(measureErrorText(err))
    } finally {
      setMeasuring(false)
    }
  }

  // 이 PC의 최근 측정 10번(고객 브랜드 측정)이 걸린 시간 — 3번이 안 되면 어림 대신 일반 안내.
  const recentRange = recentRunDurations(groupMeasureRuns(measureStatus.completed, (id) => !tenants.some((t) => t.tenantId === id)))
  const durationHint = recentRange
    ? `이 PC의 최근 측정 ${recentRange.count}번은 ${durationText(recentRange.minSec)}~${durationText(recentRange.maxSec)} 걸렸습니다 — 경쟁사 수와 엔진 상태에 따라 다릅니다.`
    : '걸리는 시간은 경쟁사 수와 엔진 상태에 따라 다릅니다(보통 3~15분). 진행 표시에 남은 시간이 나옵니다.'

  const currentStage = !extracted ? 1 : !ready ? 2 : 5
  const s1 = stageStatus(1, extracted, ready)
  const s2 = stageStatus(2, extracted, ready)
  const s3 = stageStatus(3, extracted, ready)
  const s4 = stageStatus(4, extracted, ready)
  const s5 = stageStatus(4, extracted, ready)
  // 6단계는 등록해야 열린다. 측정했거나 건너뛰면 완료.
  const s6: StageStatus = !registered ? 'locked' : measuring || !skippedMeasure ? 'current' : 'done'
  /** 사실을 뽑을 주소가 있나 — 없으면 3단계는 건너뛴다. */
  const factSource = url.trim() || domain.trim()

  function goStage(n: 1 | 2 | 3 | 4 | 5 | 6) {
    document.getElementById(`stage-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <>
      <header className="onboard-masthead">
        <div>
          <p className="brand">시작</p>
          <h1>브랜드 추가</h1>
          <p className="lead">
            상호만 넣으면 도메인·업종·지역·경쟁사까지 자동으로 채웁니다. 홈페이지 주소를 함께 넣으면 그 페이지를
            읽어 더 정확해집니다. 확인 후 등록하면 브랜드 목록에 추가됩니다.
          </p>
        </div>
      </header>

      <nav className="onboard-steps" aria-label="브랜드 추가 단계">
        {(
          [
            [1, '1', '브랜드', s1],
            [2, '2', '정보', s2],
            [3, '3', '사실', s3],
            [4, '4', '경쟁사', s4],
            [5, '5', '등록', s5],
            [6, '6', '측정', s6],
          ] as const
        ).map(([n, code, label, status]) => (
          <button
            key={n}
            type="button"
            className={`onboard-step${n === currentStage ? ' is-current' : ''}${status === 'done' ? ' is-done' : ''}${status === 'locked' ? ' is-locked' : ''}`}
            onClick={() => goStage(n)}
          >
            <span className="onboard-step-code">
              {code}
              {status === 'done' ? ' · 완료' : n === currentStage ? ' · 진행' : ''}
            </span>
            <span className="onboard-step-title">{label}</span>
          </button>
        ))}
      </nav>

      <StageShell id="stage-1" code="1" title="브랜드" status={s1}>
        <form className="site-form" onSubmit={handleStart}>
          <div className="onboard-grid">
            <label className="field">
              <span>상호 (브랜드명) *</span>
              <input
                type="text"
                placeholder="예: 원진성형외과"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>지역 (선택 · 같은 이름이 여럿일 때)</span>
              <input
                type="text"
                list="cohort-regions"
                placeholder="예: 서울 강남"
                value={regionHint}
                onChange={(e) => setRegionHint(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            <span>홈페이지 주소 (선택 · 넣으면 훨씬 정확합니다)</span>
            <input
              type="text"
              inputMode="url"
              placeholder="예: k-wonjin.co.kr"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          {/* 두 길의 정확도가 다르다는 것을 화면이 말한다 — 접어 두면 아무도 모른다. */}
          <div className="onboard-paths">
            <p className={url.trim() ? 'onboard-path is-on' : 'onboard-path'}>
              <b>주소를 넣으면</b> 그 페이지를 읽어 업종·지역·별칭을 채웁니다. 브랜드가 스스로 공개한 값이라
              정확합니다. 사실(요금·시간·규정)도 여기서 가져올 수 있습니다.
            </p>
            <p className={url.trim() ? 'onboard-path' : 'onboard-path is-on'}>
              <b>상호만 넣으면</b> AI가 기억으로 추론합니다. 빠르지만 한국 지역 업체에서는 틀릴 때가 있으니
              다음 단계에서 값을 꼭 확인해 주세요.
            </p>
          </div>
          <span className="hint">
            홈페이지가 없어도 등록·측정할 수 있습니다 — 언급 판정은 도메인이 아니라 상호와 별칭으로 합니다.
          </span>
          <button type="submit" className="primary" disabled={busy || !brandName.trim()}>
            {busy ? withElapsed(url.trim() ? '페이지를 읽는 중…' : '조회 중…', busySec) : '자동으로 채우기'}
          </button>
        </form>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </StageShell>

      <StageShell id="stage-2" code="2" title="브랜드 정보" status={s2}>
        <div className="onboard-grid">
          <label className="field">
            <span>
              브랜드명 * <SourceTag src={fieldSrc.brandName} />
            </span>
            <input
              type="text"
              value={brandName}
              onChange={(e) => {
                setBrandName(e.target.value)
                markSrc('brandName', 'typed')
              }}
              placeholder="예: 뷰성형외과"
            />
          </label>
          <label className="field">
            <span>
              대표 도메인 (선택) <SourceTag src={fieldSrc.domain} />
            </span>
            <input
              type="text"
              value={domain}
              onChange={(e) => {
                setDomain(e.target.value)
                markSrc('domain', 'typed')
              }}
              placeholder="예: viewclinic.com"
            />
            <span className="hint">홈페이지가 있으면 넣으세요 — 브랜드 소유 인용률 측정에 쓰입니다. 없어도 등록됩니다.</span>
          </label>
          <fieldset className="field span2 scope-pick">
            <legend>
              시장 범위 * <span className="hint">이 브랜드는 누구에게 파나요? 지역 · 경쟁사 · 질문지가 이 값을 따릅니다.</span>
            </legend>
            <div className="scope-cards" role="radiogroup" aria-label="시장 범위">
              {SCOPE_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={marketScope === o.id}
                  className={`scope-card${marketScope === o.id ? ' on' : ''}`}
                  onClick={() => {
                    if (o.id === marketScope) return
                    setMarketScope(o.id)
                    setScopeTouched(true)
                    if (competitorsRaw.trim()) setScopeChangedAfterComp(true)
                  }}
                >
                  <span className="scope-card-title">{o.title}</span>
                  <span className="scope-card-desc">{o.desc}</span>
                  <span className="scope-card-ex">예: {o.examples}</span>
                  {scopeInferred === o.id && <span className="scope-card-badge">페이지에서 추론됨</span>}
                </button>
              ))}
            </div>
            {marketScope === 'b2b' && (
              <label className="scope-buyer">
                <span>누가 사나요? (질문하는 사람이 됩니다)</span>
                <input
                  type="text"
                  value={buyer}
                  onChange={(e) => {
                    setBuyer(e.target.value)
                    setScopeTouched(true)
                  }}
                  placeholder="예: 통신사 IPTV 셋톱박스 구매 · 조달 담당자"
                />
              </label>
            )}
            {scopeChangedAfterComp && (
              <span className="hint">
                ⚠ 경쟁사를 찾은 뒤 시장 범위를 바꿨습니다 — 아래 「경쟁사 자동 추천」으로 다시 찾으면 새 기준(
                {marketScope === 'local' ? '같은 지역' : marketScope === 'national' ? '전국 시장' : '같은 고객사에 납품'})으로 찾습니다.
              </span>
            )}
          </fieldset>
          <fieldset className="field span2 scope-pick">
            <legend>
              질문 언어 <span className="hint">AI에게 어떤 말로 물을까요?</span>
            </legend>
            <div className="lang-pick" role="radiogroup" aria-label="질문 언어">
              {(
                [
                  ['ko', '한국어', '국내 고객이 한국어로 묻는 질문'],
                  ['en', '영어', '해외 고객(외국인 환자 · 관광객 등)이 영어로 묻는 질문'],
                ] as const
              ).map(([id, title, desc]) => (
                <label key={id} className={`lang-option${questionLanguage === id ? ' on' : ''}`}>
                  <input type="radio" name="question-language" checked={questionLanguage === id} onChange={() => {
                      setQuestionLanguage(id)
                      setLangTouched(true)
                    }}
                  />
                  <span>
                    <b>{title}</b> <span className="hint">{desc}</span>
                  </span>
                </label>
              ))}
            </div>
            {market && (
              <span className="hint">
                자동 판별: {marketLabel(market)}
                {market.foreign
                  ? langTouched && questionLanguage === 'ko'
                    ? ' — 해외 브랜드지만 한국어로 고르셨습니다(한국인 고객이 한국어로 묻는 경우).'
                    : ' — 해외 브랜드라 영어를 골랐습니다. 바꿀 수 있습니다.'
                  : ''}
              </span>
            )}
            {questionLanguage === 'en' && (
              <span className="hint">
                영어로 재는 브랜드는 한국어 측정과 따로 비교합니다 — 지역 뒤에 「{EN_REGION_TAG.trim()}」, 브랜드 id 뒤에 「{EN_ID_SUFFIX}」가
                붙습니다. 상호 · 별칭 · 경쟁사에는 <b>영어 공식 이름</b>을 넣으세요(예: Keimyung University Dongsan Medical Center). 같은 브랜드를
                한국어로도 재려면 한국어로 한 번 더 등록하세요.
              </span>
            )}
          </fieldset>
          <label className="field">
            <span>
              업종 * <SourceTag src={fieldSrc.industry} />
            </span>
            <input
              type="text"
              list="cohort-industries"
              value={industry}
              onChange={(e) => {
                setIndustry(e.target.value)
                markSrc('industry', 'typed')
              }}
              placeholder="예: 성형외과"
            />
            <datalist id="cohort-industries">
              {cohortIndustries.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            <span className="hint">
              코호트 랭킹은 <b>업종·지역이 정확히 일치</b>해야 같은 그룹입니다. 기존 값이 있으면 목록에서 고르세요.
            </span>
            {industry.trim() && cohortIndustries.length > 0 && !cohortIndustries.includes(industry.trim()) && (
              <span className="hint">⚠ 기존 코호트에 없는 업종입니다 — 새 코호트로 분리됩니다.</span>
            )}
          </label>
          <label className="field">
            <span>
              지역 * <SourceTag src={fieldSrc.region} />
            </span>
            {marketScope === 'local' ? (
              <input
                type="text"
                list="cohort-regions"
                value={region}
                onChange={(e) => {
                  setRegion(e.target.value)
                  markSrc('region', 'typed')
                }}
                placeholder={market?.foreign ? '예: 에스토니아 탈린' : '예: 서울 강남'}
              />
            ) : (
              <input type="text" value={NATIONAL_REGION} readOnly aria-readonly="true" className="scope-region-locked" />
            )}
            {marketScope !== 'local' && (
              <span className="hint">
                전국형 · B2B형은 지역이 「{NATIONAL_REGION}」입니다{region.trim() ? ` — 본사 지역(${region.trim()})은 주소로만 보관합니다` : ''}.
              </span>
            )}
            <datalist id="cohort-regions">
              {cohortRegions.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            {marketScope === 'local' && region.trim() && cohortRegions.length > 0 && !cohortRegions.includes(region.trim()) && (
              <span className="hint">
                ⚠ 기존 코호트에 없는 지역입니다 — 새 코호트로 분리됩니다. 의도한 것이 아니면 기존 값과 맞추세요.
              </span>
            )}
          </label>
          <label className="field span2">
            <span>별칭 (AI 답변에서 이 브랜드를 부르는 다른 표기)</span>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'stretch' }}>
              <input
                type="text"
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  const t = aliasInput.trim()
                  if (t && !aliases.includes(t) && t !== brandName.trim()) setAliases((prev) => [...prev, t])
                  setAliasInput('')
                }}
                placeholder="예: 원진, Wonjin — 입력 후 Enter"
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="ghost"
                disabled={findingAliases || !brandName.trim()}
                title="브랜드명·업종·지역으로 표기 변형을 찾습니다"
                onClick={async () => {
                  setFindingAliases(true)
                  try {
                    const found = await inferBrandAliases(
                      brandName.trim(),
                      industry.trim(),
                      region.trim(),
                      domain,
                      market?.foreign ? 'intl' : 'kr',
                    )
                    if (found) {
                      // 브랜드명은 등록 시 어차피 맨 앞에 붙으므로 여기서는 뺀다.
                      const rest = found.aliases.filter((a) => a.trim() && a.trim() !== brandName.trim())
                      setAliases((prev) => [...new Set([...prev, ...rest])])
                      setPlaceNames(found.placeNames)
                    }
                  } finally {
                    setFindingAliases(false)
                  }
                }}
              >
                {findingAliases ? '찾는 중…' : '별칭 찾기'}
              </button>
            </div>
            {aliases.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {aliases.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className="ghost"
                    onClick={() => setAliases((prev) => prev.filter((x) => x !== a))}
                    title="빼기"
                  >
                    {a} ×
                  </button>
                ))}
              </div>
            )}
            <span className="hint">
              언급 판정이 이 목록을 그대로 씁니다. 비어 있으면 브랜드명 한 가지 표기로만 세기 때문에,
              AI가 다른 이름으로 부르면 언급을 놓칩니다. 업종·지역처럼 우리만 가리키지 않는 말은
              자동으로 걸러집니다.
            </span>
          </label>
          {market?.foreign && placeNames.length > 0 && (
            <div className="field span2 place-alias">
              <label className="place-alias-toggle">
                <input type="checkbox" checked={placeAliasOn} onChange={(e) => setPlaceAliasOn(e.target.checked)} />
                <span>
                  도시 · 나라 이름(<b>{placeNames.join(', ')}</b>)도 이 브랜드 언급으로 보기
                </span>
              </label>
              <span className="hint">
                켜면 AI 답변이 이 도시를 말할 때마다 언급으로 셉니다.
                {isPlaceBrandIndustry(industry)
                  ? ' 관광청처럼 도시 자체를 알리는 곳은 답변이 기관 이름 대신 도시 이름으로 부르는 일이 많아 켜는 편이 맞을 수 있습니다.'
                  : ' 도시 안의 한 업체라면 끄세요 — 같은 도시의 경쟁사 문장까지 우리 언급이 됩니다.'}
                {' '}켜면 자동 추천된 경쟁사에도 각자의 도시 이름을 별칭으로 넣어 같은 기준으로 셉니다
                {compCityList.length > 0 ? ` (${compCityList.join(', ')})` : ''}. 직접 적은 경쟁사는 4단계 목록에서 따로 확인하세요.
              </span>
            </div>
          )}
          <label className="field span2">
            <span>
              주소 (Fact Graph · 선택) <SourceTag src={fieldSrc.address} />
            </span>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'stretch' }}>
              <input
                type="text"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value)
                  markSrc('address', 'typed')
                }}
                placeholder={market?.foreign ? '예: Niguliste 2, 10146 Tallinn, Estonia' : '예: 서울 강남구 봉은사로 107'}
                style={{ flex: 1 }}
              />
              {addrLookupOn && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => void handleFindAddress()}
                  disabled={findingAddr || !brandName.trim()}
                  title="브랜드명·지역으로 주소를 찾습니다"
                >
                  {findingAddr ? '찾는 중…' : '주소 찾기'}
                </button>
              )}
            </div>
            <span className="hint">
              사실성 검증에 쓰입니다. 자동 추출이 비면 직접 입력하세요
              {addrLookupOn ? ' (또는 브랜드명·지역을 채운 뒤 "주소 찾기").' : '.'}
            </span>
            {addrMsg && (
              <span className="hint" style={{ color: 'var(--accent)' }} role="status">
                {addrMsg}
              </span>
            )}
          </label>
        </div>
      </StageShell>

      <StageShell id="stage-3" code="3" title="사실" status={s3}>
        {!factSource ? (
          <p className="muted">
            홈페이지 주소가 없어 건너뜁니다. 사실은 나중에 <b>브랜드 사실</b> 화면에서 넣거나, 초안의 빈칸에
            바로 적어 넣을 수 있습니다.
          </p>
        ) : (
          <>
            <p className="hint" style={{ marginTop: 0 }}>
              브랜드 페이지에서 <b>확인 가능한 값</b>만 뽑습니다 — 요금·시간·규정처럼 손님과 맺는 약속. 값이
              페이지에 글자 그대로 있는 것만 남기고, 홍보 문구와 설명 문장은 뺍니다. 여기서 채워 두면 첫 초안의
              빈칸이 그만큼 줄어듭니다.
            </p>
            <div className="brief-bar" style={{ marginBottom: 8 }}>
              <button type="button" className="ghost" onClick={() => void findFacts()} disabled={findingFacts}>
                {findingFacts ? withElapsed('페이지 읽는 중…', factsSec) : '브랜드 페이지에서 찾기'}
              </button>
              {factCands && factCands.length > 0 && (
                <span className="st st-info">
                  {picked.length}/{factCands.length}건 선택
                </span>
              )}
            </div>
            {factsMsg && <p className="doc-meta">{factsMsg}</p>}
            {factCands && factCands.length > 0 && (
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}>넣기</th>
                    <th className="cell-text">주장</th>
                    <th>값</th>
                  </tr>
                </thead>
                <tbody>
                  {factCands.map((f) => {
                    const on = picked.some((p) => p.claim === f.claim && p.value === f.value)
                    return (
                      <tr key={`${f.claim}|${f.value}`}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${f.claim} 넣기`}
                            checked={on}
                            onChange={(e) =>
                              setPicked((prev) =>
                                e.target.checked
                                  ? [...prev, f]
                                  : prev.filter((p) => !(p.claim === f.claim && p.value === f.value)),
                              )
                            }
                          />
                        </td>
                        <td className="cell-text">{f.claim}</td>
                        <td>
                          <b>{f.value}</b>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </StageShell>

      <StageShell id="stage-4" code="4" title="경쟁사" status={s4}>
        <div className="field">
          {market?.foreign && (
            <fieldset className="scope-pick comp-reach">
              <legend>
                경쟁 범위 <span className="hint">해외 브랜드는 누구와 견줄지 따로 고릅니다. 바꾸면 경쟁사를 다시 찾습니다.</span>
              </legend>
              <div className="lang-pick" role="radiogroup" aria-label="경쟁 범위">
                {COMPETITOR_REACH.map((r) => (
                  <label key={r.id} className={`lang-option${compReach === r.id ? ' on' : ''}`}>
                    <input
                      type="radio"
                      name="competitor-reach"
                      checked={compReach === r.id}
                      disabled={suggestingComp}
                      onChange={() => {
                        setCompReach(r.id)
                        setReachTouched(true)
                        if (compMode === 'auto' && canSuggestComp) void suggestCompetitors(r.id)
                      }}
                    />
                    <span>
                      <b>{r.title}</b> <span className="hint">{r.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="lang-pick comp-mode" role="radiogroup" aria-label="경쟁사 정하는 방법">
            {(
              [
                [
                  'auto',
                  '자동 추천 (기본)',
                  `${market?.foreign ? '업종 · 경쟁 범위' : '업종 · 지역(시장 범위)'}에 맞는 경쟁사 ${COMPETITOR_MEASURED_MAX}곳을 AI가 찾아 그대로 씁니다`,
                ],
                ['manual', '직접 입력', '경쟁사를 직접 적거나 추천 목록을 고칩니다'],
              ] as const
            ).map(([id, title, desc]) => (
              <label key={id} className={`lang-option${compMode === id ? ' on' : ''}`}>
                <input type="radio" name="competitor-mode" checked={compMode === id} onChange={() => setCompMode(id)} />
                <span>
                  <b>{title}</b> <span className="hint">{desc}</span>
                </span>
              </label>
            ))}
          </div>
          {compMode === 'auto' ? (
            <div className="comp-auto">
              {compLines.length > 0 ? (
                <ol className="comp-auto-list">
                  {compLines.slice(0, COMPETITOR_MEASURED_MAX).map((c) => (
                    <li key={c.name}>
                      <b>{c.name}</b>{' '}
                      <span className="hint">{c.domains[0] ?? '도메인 미확인 — 이름으로만 판정'}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="hint">
                  {addrLookupOn
                    ? '아직 추천된 경쟁사가 없습니다 — 「다시 추천받기」를 누르거나, 비워 두면 첫 측정 때 자동으로 찾습니다.'
                    : '자동 채우기 뒤 CI에서 1~2분 안에 채워집니다. 비워 두면 첫 측정 때 자동으로 찾습니다.'}
                </p>
              )}
              {addrLookupOn && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => void suggestCompetitors()}
                  disabled={!canSuggestComp || suggestingComp}
                  title={canSuggestComp ? '' : '브랜드명·업종을 먼저 채우세요'}
                >
                  {suggestingComp ? withElapsed('추천 중…', compSec) : '다시 추천받기'}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="onboard-comp-label">
                <span>경쟁사 (한 줄에 하나: 이름, 도메인)</span>
                {addrLookupOn && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void suggestCompetitors()}
                    disabled={!canSuggestComp || suggestingComp}
                    title={canSuggestComp ? '' : '브랜드명·업종을 먼저 채우세요'}
                  >
                    {suggestingComp ? withElapsed('추천 중…', compSec) : '자동 추천으로 빈자리 채우기'}
                  </button>
                )}
              </div>
              <textarea
                rows={5}
                value={competitorsRaw}
                onChange={(e) => setCompetitorsRaw(e.target.value)}
                placeholder={'예) 경쟁사A, competitor-a.com\n경쟁사B, competitor-b.co.kr'}
              />
            </>
          )}
          {compMode === 'manual' && compCount > 0 && (
            <span className={compCount > COMPETITOR_MEASURED_MAX ? 'error' : 'hint'} role="status">
              {compCount > COMPETITOR_MEASURED_MAX
                ? `${compCount}곳 — 함께 측정은 앞 ${COMPETITOR_MEASURED_MAX}곳까지입니다. ${COMPETITOR_MEASURED_MAX + 1}번째부터(${compOverflow.join(', ')})는 대기로 측정하지 않으니, 중요한 곳을 위로 올리거나 지우세요.`
                : `${compCount}곳 / 최대 ${COMPETITOR_MEASURED_MAX}곳 함께 측정`}
            </span>
          )}
          <span className="hint">
            경쟁사와 같은 질문으로 함께 재서 비교 그룹 순위를 냅니다. 함께 측정은 {COMPETITOR_MEASURED_MAX}곳까지입니다.
            {compMode === 'auto' ? ' 추천이 맞지 않으면 「직접 입력」으로 바꿔 고치세요.' : ' 6번째 줄부터는 대기로 측정하지 않습니다.'}
          </span>
          {compMsg && (
            <span className={compMsg.startsWith('✗') ? 'error' : 'hint'} role="status">
              {compMsg}
            </span>
          )}
        </div>
      </StageShell>

      <StageShell id="stage-5" code="5" title="등록" status={s5}>
        <div className="onboard-register">
          {/* 내부 id는 제목(마우스를 올리면)으로 — 화면 글자로는 「테넌트 · tenantId」 같은 개발 말을 쓰지 않는다(상용화 UI 3차 U4). */}
          <p className="onboard-tenant" title={`id: ${registeredAs ?? (tenant.tenantId || '—')}`}>
            등록할 브랜드
          </p>
          {keyStatus && (
            <div className="onboard-engines">
              <p className="onboard-engines-title">수집 엔진</p>
              <span className="engine-cell">
                {ENGINE_CHOICES.map((e) => {
                  const keyMissing = !keyStatus[e.id]
                  return (
                    <label
                      key={e.id}
                      className={keyMissing ? 'disabled' : undefined}
                      title={keyMissing ? `${e.label} 키가 이 PC에 없습니다.` : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={engines.includes(e.id)}
                        disabled={keyMissing || registered}
                        onChange={() =>
                          setEngines((prev) => (prev.includes(e.id) ? prev.filter((x) => x !== e.id) : [...prev, e.id]))
                        }
                      />{' '}
                      {e.label}
                      {keyMissing && <span className="muted"> — 키 없음</span>}
                    </label>
                  )
                })}
              </span>
              <p className="hint" style={{ margin: '4px 0 0' }}>
                {engines.length === 0 ? (
                  <b style={{ color: 'var(--bad)' }}>엔진을 하나 이상 고르세요.</b>
                ) : globalEngines ? (
                  // 전역 지정이 켜져 있으면 여기 고른 값은 저장만 되고 측정에는 안 쓰인다.
                  // 그 사실을 적지 않으면 화면이 "3개로 잰다"고 거짓말을 한다.
                  <>
                    지금은 <b>전역 지정</b>이 켜져 있어 이 브랜드도{' '}
                    <b>{globalEngines.map((id) => ENGINE_CHOICES.find((e) => e.id === id)?.label ?? id).join(' · ')}</b>
                    (<b>{globalEngines.length}개</b>)로 측정됩니다. 위에서 고른 값은 저장되지만 지금 측정에는 쓰이지
                    않습니다 — 쓰려면 <Link to="/measure-tenant">브랜드·경쟁사 측정</Link>의 「수집 엔진」에서{' '}
                    <b>브랜드별 설정 사용</b>으로 바꾸세요.
                  </>
                ) : (
                  <>
                    <b>{engines.length}개</b> 선택 — 엔진 1개 기준 대비 수집·판정 호출이 약 <b>{engines.length}배</b>가 되고
                    측정 시간도 그만큼 늘어납니다. 등록 후에는 아래 브랜드 목록에서 바꿀 수 있습니다.
                  </>
                )}
              </p>
            </div>
          )}
          {canRegister && measureVia !== 'none' && (
            <label className="onboard-cohort">
              <input type="checkbox" checked={withCohort} onChange={(e) => setWithCohort(e.target.checked)} />
              <span>
                측정 시 경쟁사도 코호트로 함께 측정 — 코호트 랭킹(1/N)을 채웁니다. 해제하면 본 브랜드만 측정합니다.
              </span>
            </label>
          )}
          {canRegister && !registered && (
            <label className="onboard-cohort">
              <input type="checkbox" checked={withUnnamed} onChange={(e) => setWithUnnamed(e.target.checked)} />
              <span>
                글 운영용 전용 질문 {BRAND_UNNAMED_DEFAULT}개 함께 만들기 — 브랜드 이름 없이 묻는 질문을 {BRAND_UNNAMED_DEFAULT}개 더
                만들어 점수에 셉니다. 측정마다 AI 호출이 약{' '}
                {BRAND_UNNAMED_DEFAULT * Math.max(1, engines.length)}회 늘고, 판정도 그만큼 늘어납니다. 이 질문에 맞춰 글을 쓸
                브랜드에 맞습니다. 진단만 받는 브랜드는 꺼도 됩니다. 비교 그룹 경쟁사도 같은 질문을 받아 같은 시험지로 순위를 매깁니다.
              </span>
            </label>
          )}
          {canRegister && !registered && (
            <fieldset className="onboard-qprofile">
              <legend>질문 설계 (선택)</legend>
              <p className="hint">
                전용 질문과 이름 넣은 질문을 이 방향으로 만듭니다. 전용 질문의 70% 이상이 핵심 주제를 다루고, 추천형 질문에 답이 될 조건을
                담습니다. 비교 그룹이 함께 받는 공통 질문에는 쓰지 않습니다. 비워 두면 업종 · 지역으로만 만듭니다. 목록 칸은 쉼표로
                나눠 적으세요.
              </p>
              <div className="onboard-grid">
                <label className="field span2">
                  <span>질문하는 사람</span>
                  <input value={qpAudience} onChange={(e) => setQpAudience(e.target.value)} placeholder={qpPreset.audience} maxLength={120} />
                </label>
                <label className="field span2">
                  <span>핵심 주제 (최대 8개)</span>
                  <input value={qpFocus} onChange={(e) => setQpFocus(e.target.value)} placeholder={qpPreset.focusTopics} />
                </label>
                <label className="field">
                  <span>답이 될 조건 — 이 브랜드가 실제로 갖춘 것만</span>
                  <input value={qpConditions} onChange={(e) => setQpConditions(e.target.value)} placeholder={qpPreset.answerConditions} />
                </label>
                <label className="field">
                  <span>빼는 주제</span>
                  <input value={qpExcluded} onChange={(e) => setQpExcluded(e.target.value)} placeholder={qpPreset.excludedTopics} />
                </label>
              </div>
              {addrLookupOn && (
                <div className="onboard-qprofile-actions">
                  <button type="button" onClick={suggestQuestionProfile} disabled={qpBusy || !brandName.trim() || !industry.trim()}>
                    {qpBusy ? '추천받는 중…' : '홈페이지 · 사실로 추천받기'}
                  </button>
                  {!withUnnamed && <span className="hint">전용 질문을 끄면 이름 넣은 질문에만 씁니다.</span>}
                </div>
              )}
              {qpMsg && <p className="hint">{qpMsg}</p>}
            </fieldset>
          )}
          {market?.foreign && !registered && intlGaps.length > 0 && (
            <p className="hint onboard-check-needed" role="status">
              ⚠ 확인 필요 — 해외 브랜드라 자동으로 못 채운 칸이 있습니다: {intlGaps.join(' · ')}. 등록은 할 수 있지만 맞는 값을 넣으면
              측정이 정확해집니다.
            </p>
          )}
          <div className="onboard-register-actions">
            {canRegister && !registered && (
              <button
                type="button"
                className="primary"
                onClick={registerBrand}
                disabled={!ready || registering || engines.length === 0}
              >
                {registering ? '등록 중…' : '브랜드 등록'}
              </button>
            )}

          </div>
        </div>
        {!ready && <p className="hint">* 브랜드명·업종·지역을 채우면 등록할 수 있습니다 (도메인은 선택).</p>}
        {registered ? (
          <p className="hint">
            등록됐습니다. 아래 <b>6 측정</b>에서 이어서 재거나, 나중으로 미룰 수 있습니다.
          </p>
        ) : canRegister ? (
          <p className="hint">
            등록하면 <b>6 측정</b>이 열립니다 — 경쟁사·코호트까지 함께 잽니다
            {measureVia === 'local' ? '.' : ' (GitHub Actions).'} 지금 재지 않고 나중으로 미룰 수도 있습니다.
          </p>
        ) : (
          <p className="hint">
            자동 등록을 쓰려면 Vercel 프로젝트에 Blob 스토어를 연결하세요. 지금은 JSON을 복사해{' '}
            <code>tenants.config.json</code>에 추가할 수 있습니다.
          </p>
        )}
        {conflict && !registered && conflict.draftKey === draftKey && (
          <ConflictPanel
            conflict={conflict.info}
            draft={{ industry: tenant.industry, region: tenant.region, ownedDomains: tenant.ownedDomains, marketScope: tenant.marketScope }}
            removeFrom={removeFrom}
            onToggle={(id) => setRemoveFrom((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
            onPromote={() => void promoteBrand()}
            onVariant={() => void registerVariantBrand()}
            copyBusiness={copyBusiness}
            onCopyToggle={() => setCopyBusiness((v) => !v)}
            busy={registering}
          />
        )}
        {conflict && !registered && conflict.draftKey !== draftKey && (
          <p className="hint" role="status">
            입력이 바뀌어(자동 채우기 포함) 이미 있는 브랜드와 겹치는지 다시 확인해야 합니다 — 「브랜드 등록」을 다시 눌러 주세요.
          </p>
        )}
        {registerMsg && (
          <p className={registerMsg.startsWith('✗') ? 'error' : 'hint'} role="status" style={{ fontWeight: 500 }}>
            {registerMsg}
          </p>
        )}
        {/* 개발용 명령 — 데스크톱 앱에서는 보이지 않는다. */}
        {!(typeof window !== 'undefined' && window.electron?.isElectron) && (
          <p className="hint onboard-cli">
            로컬 측정 CLI: <code>npm run measure:local -- {registeredAs ?? (tenant.tenantId || '<tenantId>')}</code> (경쟁사·코호트 포함, baking·배포까지)
          </p>
        )}
      </StageShell>

      <StageShell id="stage-6" code="6" title="측정" status={s6} lockedHint="먼저 5단계에서 브랜드를 등록하세요.">
        {measureVia === 'none' ? (
          <p className="muted">
            이 환경에서는 측정을 실행할 수 없습니다. 로컬 앱에서 <Link to="/measure-tenant">브랜드·경쟁사 측정</Link>을
            쓰거나 CLI로 돌리세요.
          </p>
        ) : (
          <>
            <p className="hint" style={{ marginTop: 0 }}>
              {/* 문항 수는 서버가 정한다. 화면이 숫자를 박으면 서버 기본값과 어긋난다 — 이 파일 위쪽
                  주석에 그 사고 기록이 있다(화면 12문항 × 3회 / 서버 36문항 × 1회). */}
              질문지 전체를 엔진에 물어 <b>어느 질문에서 밀리는지</b>를 잽니다. 경쟁사까지 함께 재면 비교 그룹(코호트) 순위(1/N)도
              나옵니다. {durationHint}
            </p>
            <div className="onboard-register-actions">
              <button
                type="button"
                className="primary"
                onClick={() => void measureRegisteredBrand()}
                disabled={measuring}
              >
                {measuring ? '측정 중…' : '측정 시작'}
              </button>
              {!measuring && !skippedMeasure && (
                <button type="button" className="ghost" onClick={() => setSkippedMeasure(true)}>
                  나중에 하기
                </button>
              )}
            </div>
            {measuring && <MeasureProgress active={progress} />}
            {skippedMeasure && !measuring && (
              // 건너뛰어도 반쪽이 아니다 — 측정은 우선순위를 매기는 일이지 글쓰기의 전제가 아니다(v0.1.91).
              <p className="hint">
                측정을 미뤘습니다. 질문지는 <b>첫 측정 때</b> 이 브랜드의 업종 · 지역 질문으로 만들어집니다 — 나중에{' '}
                <Link to="/measure-tenant">브랜드·경쟁사 측정</Link>에서 돌리면 <Link to="/questions">질문 프롬프트 빌더</Link>에
                질문이 생기고, 실행 항목이 많이 밀리는 순서대로 채워집니다.
              </p>
            )}
            {measureMsg && (
              <p className={measureMsg.startsWith('✗') ? 'error' : 'hint'} role="status" style={{ fontWeight: 500 }}>
                {measureMsg} {measuring && <Link to="/measure-status">측정 상태에서 진행 보기</Link>}
              </p>
            )}
          </>
        )}
        <p className="hint">
          등록한 브랜드의 수집 엔진 · 삭제는 <Link to="/brands?view=manage">브랜드 현황 › 관리</Link>에서 합니다.
        </p>
      </StageShell>
    </>
  )
}

/**
 * 등록이 이미 있는 tenantId와 부딪혔을 때 — 그냥 덮어쓰지 않는다(server/tenantPromote.ts 주석). 경쟁사로만 재던
 * 같은 곳(홈페이지가 같음)이면 고객 브랜드로 전환하고, 바뀌는 것을 미리 보인다. 다른 경우는 이유만 알린다.
 */
function ConflictPanel({
  conflict: c,
  draft,
  removeFrom,
  onToggle,
  onPromote,
  onVariant,
  copyBusiness,
  onCopyToggle,
  busy,
}: {
  conflict: TenantConflict
  draft: { industry: string; region: string; ownedDomains: string[]; marketScope?: MarketScope }
  removeFrom: string[]
  onToggle: (tenantId: string) => void
  onPromote: () => void
  onVariant: () => void
  copyBusiness: boolean
  onCopyToggle: () => void
  busy: boolean
}) {
  // 조사만 떼어 쓴다 — 「군산여행의 모든것」은 · 전북 군산으로(받침에 맞게).
  const tp = (w: string) => topicParticle(w).slice(w.length)
  const dp = (w: string) => directionParticle(w).slice(w.length)
  // 이미 등록된 고객 · 저장소 브랜드와 홈페이지가 같다 — 덮어쓰지 않고 다른 범위로 하나 더 등록할 수 있다(데스크톱 서버만 variant를 보낸다).
  // 같은 설정(범위 · 업종 · 지역)으로 다시 등록했으면 아래 「이미 등록된 브랜드」 안내로 간다. 범위만 바꿨으면(전국형 → B2B형) 막힌 까닭을 보인다.
  const sameAgain = Boolean(c.variant?.sameSettings)
  // 다른 범위로 하나 더 등록하는 길 — 같은 설정으로 다시 눌렀을 때 함께 알린다.
  const variantHint = c.variant ? ' 같은 홈페이지를 다른 범위로 하나 더 등록하려면 2단계(정보)에서 시장 범위 · 업종 · 지역을 바꿔 「브랜드 등록」을 다시 누르세요.' : ''
  if ((c.kind === 'customer' || c.kind === 'repo') && c.sameSite && c.variant && !sameAgain) {
    const v = c.variant
    return (
      <div className="onboard-conflict" role="region" aria-label="다른 범위로 하나 더 등록">
        <p className="onboard-conflict-title">
          「{c.brandName}」{tp(c.brandName)} 이 홈페이지로 이미 등록돼 있습니다 — 덮어쓰지 않습니다
        </p>
        {c.siblings && c.siblings.length > 0 && (
          <ul className="onboard-conflict-siblings">
            {c.siblings.map((s) => (
              <li key={s.tenantId}>
                {s.brandName} · {s.industry} · {s.region} · {scopeLabel(s.marketScope)} <span className="muted">({s.tenantId})</span>
              </li>
            ))}
          </ul>
        )}
        {v.blocked ? (
          <p className="error" role="alert">
            ✗ 다른 범위로 하나 더 등록할 수 없습니다 — {v.blocked} 2단계(정보)에서 시장 범위 · 업종 · 지역을 바꾼 뒤 「브랜드 등록」을 다시
            눌러 주세요. 기존 브랜드를 고치려면 아래 브랜드 목록에서 고치세요.
          </p>
        ) : (
          <>
            <p className="hint">
              같은 홈페이지를 <b>다른 범위로 하나 더</b> 등록할 수 있습니다 — 새로 등록:{' '}
              <b>
                {draft.industry} · {draft.region} · {scopeLabel(draft.marketScope)}
              </b>{' '}
              → <code>{v.tenantId}</code>. 기존 브랜드와 그 기록은 그대로 두고, 새 브랜드는 기록 0주에서 시작해 첫 측정 때 질문지를
              만듭니다. 이름은 같고 목록에는 범위 표시가 붙어 구분됩니다.
            </p>
            {v.restoredWeeks > 0 && (
              <p className="hint onboard-conflict-warn">
                예전에 지운 {v.tenantId}의 지난 기록 {v.restoredWeeks}주가 함께 되살아납니다.
              </p>
            )}
            <label className="onboard-conflict-copy">
              <input type="checkbox" checked={copyBusiness} onChange={onCopyToggle} />
              <span>
                {c.brandName}의 사실 · 브랜드 페이지 · 발행 설정을 가져오기(등록할 때 한 번 복사합니다 — 이후 고친 내용은 서로 반영되지
                않습니다)
              </span>
            </label>
            <p className="hint">
              두 범위를 매주 재면 이 홈페이지의 측정 비용이 약 두 배입니다(경쟁사 코호트 포함). 올린 글 기록은 브랜드마다 따로입니다.
            </p>
            <div className="onboard-register-actions">
              <button type="button" className="primary" onClick={onVariant} disabled={busy}>
                {busy ? '등록 중…' : '다른 범위로 하나 더 등록'}
              </button>
            </div>
          </>
        )}
      </div>
    )
  }
  if (c.kind === 'customer') {
    return (
      <p className="error" role="alert">
        ✗ {c.brandName}({c.tenantId}){tp(c.brandName)} 이미 등록된 고객 브랜드입니다 — 덮어쓰지 않습니다. 아래 브랜드 목록에서 고치세요.
        {variantHint}
      </p>
    )
  }
  if (c.kind === 'repo') {
    return (
      <p className="error" role="alert">
        ✗ {c.brandName}({c.tenantId}){tp(c.brandName)} 저장소 설정에 있는 브랜드라 앱에서 바꿀 수 없습니다.
        {variantHint}
      </p>
    )
  }
  if (!c.sameSite) {
    // id는 홈페이지 첫 마디로 정해지고 이 화면에는 id를 고치는 칸이 없다 — 주소가 맞으면 지금은 등록할 길이 없다.
    return (
      <p className="error" role="alert">
        ✗ 이 홈페이지로 정해지는 id({c.tenantId})를 다른 곳이 이미 경쟁사로 쓰고 있습니다 —{' '}
        {c.brandName}({c.ownedDomains.join(', ') || '홈페이지 없음'}). 같은 곳이 아니라 덮어쓰지 않습니다. 홈페이지 주소가 맞는지 확인해 주세요.
        맞다면 지금은 이 주소로 등록할 수 없습니다(id는 홈페이지 첫 마디로 정해집니다).
      </p>
    )
  }
  const moved = c.industry !== draft.industry || c.region !== draft.region
  const industryChanged = c.industry !== draft.industry
  return (
    <div className="onboard-conflict" role="region" aria-label="고객 브랜드로 전환">
      <p className="onboard-conflict-title">
        「{c.brandName}」{tp(c.brandName)} 경쟁사로 이미 측정한 곳입니다 ({c.tenantId} ·{' '}
        {c.weeks > 0 ? `지난 기록 ${c.weeks}주` : '측정 기록 없음'})
      </p>
      <p className="hint">
        홈페이지({c.ownedDomains.join(', ')})가 같아 같은 곳으로 봅니다. 덮어쓰지 않고 <b>고객 브랜드로 전환</b>합니다 — id를 그대로
        두어{c.weeks > 0 ? ' 지난 기록을 잇고,' : ''} 위에서 넣은 값(이름 · 경쟁사 · 엔진 등)으로 바꿉니다. 질문지는 첫 측정에서 새로
        만듭니다.
      </p>
      {c.overrides.length > 0 && (
        <p className="hint">
          경쟁사일 때 따로 고친 설정({c.overrides.join(' · ')})은 백업으로 옮기고 위에서 넣은 값을 씁니다.
        </p>
      )}
      {moved && (
        <p className="hint onboard-conflict-warn">
          업종 · 지역이 <b>{c.industry} · {c.region}</b> → <b>{draft.industry} · {draft.region}</b>{dp(draft.region)} 바뀝니다.
          {c.weeks > 0 ? ` 지난 기록은 ${c.industry} · ${c.region} 코호트에 남고,` : ''} 다음 측정부터 새 코호트로 잽니다.
        </p>
      )}
      {moved && c.measuredThisWeek && (
        <p className="hint onboard-conflict-warn">
          이번 주({c.lastWeekOf})에 경쟁사로 잰 기록이 있습니다. 주차 기록은 한 주에 하나라, 이번 주에 다시 재면 그 기록을 새 측정이
          덮어쓰고 {c.industry} · {c.region} 순위는 이 브랜드를 빼고 다시 매깁니다. 이번 주 기록을 남기려면 다음 주 월요일부터 재세요.
        </p>
      )}
      {c.referencedBy.length > 0 && (
        <div className="onboard-conflict-refs">
          {c.referencedBy.map((r) => (
            <label key={r.tenantId}>
              <input type="checkbox" checked={removeFrom.includes(r.tenantId)} onChange={() => onToggle(r.tenantId)} /> {r.brandName}의 경쟁사
              목록에서 빼기
            </label>
          ))}
          <p className="hint">
            {industryChanged
              ? '빼지 않으면 업종이 달라 그 브랜드를 잴 때 「이름 겹침 · 측정 안 됨」으로 남습니다. 빼기는 경쟁사 편집 서랍에서 되돌릴 수 있습니다.'
              : '빼지 않으면 그 브랜드를 잴 때 이 브랜드도 이 브랜드의 설정으로 함께 잽니다.'}
          </p>
        </div>
      )}
      {c.sharedIdLines.length > 0 && (
        // 홈페이지가 다른데 id만 같아 지금 이 브랜드로 재고 있는 줄 — 다른 곳이라 빼지 않고 알린다(server/tenantPromote.ts).
        <p className="hint onboard-conflict-warn">
          홈페이지는 다른데 id({c.tenantId})만 같아 지금 이 브랜드로 재고 있는 경쟁사 줄이 있습니다 —{' '}
          {c.sharedIdLines.map((l) => `${l.brandName}의 「${l.line}」(${l.domain})`).join(', ')}. 다른 곳이라 빼지 않습니다.
          {industryChanged ? ' 전환하면 그 줄은 업종이 달라 「이름 겹침 · 측정 안 됨」이 됩니다.' : ''} 그 줄의 홈페이지를 확인해
          주세요.
        </p>
      )}
      <div className="onboard-register-actions">
        <button type="button" className="primary" onClick={onPromote} disabled={busy}>
          {busy ? '전환 중…' : '고객 브랜드로 전환'}
        </button>
      </div>
    </div>
  )
}
