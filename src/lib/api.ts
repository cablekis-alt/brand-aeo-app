import type { OpportunityRow } from './questionOpportunity'
import demoScorecards from '../data/demo-scorecards.json'
import { noteDataSource } from './dataSource'
import type { Engine, MarketScope, QuestionProfile } from '../prompts/types'
import type { WeeklyScorecard } from '../prompts/b8-report'
import type { BaselineAdvice } from './cohortBaseline'
import type { EeatAnalysis } from '../prompts/b6-eeat'
import type { CitationQuestionScope, CitationSourceAnalysis } from '../prompts/b7-citation-sources'
import type { PublishSettings } from './publishSettings'
import { normalizeExtraArticles, topicArticleId, type ExtraArticle } from './extraArticles'
import { parseWriterPlan, type WriterPlan } from './probePlan'
import type { IndexCheckRecord, IndexEngine, IndexState, PublishStatus } from './publishStatus'
import type { AutoAttemptView } from './indexAuto'
import type { BlogListResult, BlogSource, CommitItem, CommitResult, IgnoredList, PostImportRead, UnignoreResult } from './postImport'
// 앱 밖 글 모듈은 타입으로만 불러온다 — 정기진단 보고서가 이 파일을 불러오므로 런타임 import가 생기면 보고서가 앱 밖 글 모듈을 끌어온다
// (scripts/verify-external-posts.ts 정적 검사).
import type { ExternalPostView, ExternalRemovedReason } from './externalPosts'
// 구글 AI 개요 규칙 모듈도 타입으로만 불러온다 — 같은 까닭(보고서 · 개요 화면의 닫힘에 시범 모듈이 들지 않게, scripts/verify-google-aio.ts 정적 검사).
// 화면(src/pages/GoogleAio.tsx)이 쓰는 함수는 화면이 규칙 모듈에서 직접 불러온다.
import type { AioCountry, AioItem, AioRun, AioRunSummary, AioSourceMark, AioView } from './googleAio'
import type { AnswerEvidence } from './answerEvidence'
import { validScene, type PhotoScene } from './photoScenes'
import { isMapImageId, normalizeMapPoints, parseMapAppSrc, type MapPoint } from './mapImage'
import { parseOwnerPhotoAppSrc } from './ownerPhotos'
import { parseScreenAppSrc, type ScreenKind, type ScreenShotView } from './screenCapture'
import type { ConditionChange } from './comparability'
import type {
  AiReferralReport,
  CitationBreakdown,
  QuestionBank,
  QuestionRepeatAnalysis,
  RankingView,
} from './types'

export interface TenantSummary {
  tenantId: string
  brandName: string
  aliases: string[]
  ownedDomains: string[]
  industry: string
  region: string
  engines: Engine[]
  questionBankSize: number
  competitors: string[]
  /** 사실이 적힌 페이지. 없으면 소유 도메인 루트를 쓴다. */
  brandPageUrl?: string
  /** 시장 범위 — 서버가 없으면 지역형(local)으로 채운다. */
  marketScope?: MarketScope
  /** B2B형의 구매자. */
  buyer?: string
}

const FALLBACK_TENANTS: TenantSummary[] = [
  {
    tenantId: 'example-brand',
    brandName: '뷰성형외과',
    aliases: ['뷰성형외과', '강남 뷰성형외과', 'VIEW성형외과', 'View Clinic'],
    ownedDomains: ['viewclinic.com'],
    industry: '성형외과',
    region: '서울 강남',
    engines: ['openai', 'gemini'],
    questionBankSize: 12,
    competitors: ['강남성형A', '강남성형B'],
  },
]

function isScorecard(value: unknown): value is WeeklyScorecard {
  if (!value || typeof value !== 'object') return false
  const card = value as WeeklyScorecard
  return typeof card.tenantId === 'string' && typeof card.weekOf === 'string' && typeof card.aeoScore?.current === 'number'
}

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path)
    if (!res.ok) return null
    // 서버가 측정 전 주차를 데모로 바꿔 줬는지 — 화면 배너의 유일한 근거다(dataSource.ts).
    noteDataSource(path, res.headers.get('X-Data-Source') === 'demo')
    return (await res.json()) as T
  } catch {
    return null
  }
}

/**
 * 브랜드 목록 — 실패하면 throw한다. 호출부(TenantProvider)가 이전 목록을 지키고 재시도하려면
 * "빈 목록"과 "조회 실패"를 반드시 구분해야 한다. 서버가 실제로 준 빈 배열은 "브랜드 0개"로
 * 그대로 믿는다(그래야 브랜드가 없을 때 더미 대신 빈 상태 화면이 나온다).
 *
 * 응답이 없어도 무한정 기다리지 않는다 — 기다리는 동안 화면에 브랜드 선택 드롭다운 자체가
 * 없어서 "눌러도 안 눌리는" 상태로 보이기 때문이다.
 */
export async function fetchTenants(timeoutMs = 5000, includeCompetitors = false): Promise<TenantSummary[]> {
  let res: Response
  try {
    // includeCompetitors: 코호트 비교용으로만 등록된 경쟁사까지 — 경쟁사 보기(읽기 전용)가 쓴다.
    res = await fetch(includeCompetitors ? '/api/tenants?all=1' : '/api/tenants', { signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    // AbortSignal.timeout은 "signal timed out"이라는 영문 DOMException을 던진다 — 화면에
    // 그대로 노출되지 않도록 우리 문구로 바꾼다.
    const timedOut = err instanceof DOMException && err.name === 'TimeoutError'
    throw new Error(
      timedOut
        ? `브랜드 목록이 ${timeoutMs / 1000}초 안에 응답하지 않았습니다.`
        : '브랜드 목록을 불러오지 못했습니다(서버 연결 불가).',
      { cause: err },
    )
  }
  if (!res.ok) throw new Error(`브랜드 목록 조회 실패 (HTTP ${res.status})`)
  const data: unknown = await res.json()
  if (!Array.isArray(data)) throw new Error('브랜드 목록 형식이 올바르지 않습니다.')
  return data as TenantSummary[]
}

/** 재시도까지 실패했을 때 쓰는 데모 목록(백엔드 없이 UI만 보는 로컬 개발용). */
export const DEMO_TENANTS: TenantSummary[] = FALLBACK_TENANTS

export async function loadScorecards(tenantId: string): Promise<WeeklyScorecard[]> {
  const remote = await getJson<unknown>(`/api/scorecards/${encodeURIComponent(tenantId)}`)
  if (Array.isArray(remote) && remote.every(isScorecard) && remote.length > 0) {
    return remote
  }
  // 서버가 없거나(웹) 응답이 비면 번들된 데모 스코어카드 — 이것도 데모다.
  noteDataSource(`/api/scorecards/${encodeURIComponent(tenantId)}`, true)
  return (demoScorecards as WeeklyScorecard[]).filter((card) => card.tenantId === tenantId)
}

// 브랜드 종합 진단 — 실측 데이터가 없는 주차는 빈 배열(화면에서 "데이터 없음"으로 처리).
export async function loadQuestionAnalyses(tenantId: string, weekOf: string): Promise<QuestionRepeatAnalysis[]> {
  const remote = await getJson<QuestionRepeatAnalysis[]>(
    `/api/question-analyses/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`,
  )
  return remote ?? []
}

// 질문 프롬프트 빌더 — version을 생략하면 서버가 테넌트의 현재 버전을 반환한다.
/**
 * 질문 은행. **주차의 은행 버전을 넘겨야 한다.**
 *
 * 버전을 빼면 서버가 테넌트의 **현재** 버전을 준다. 그러면 옛 주차를 볼 때 질문 id가 맞지
 * 않아 질문 텍스트·카테고리가 조용히 빈 값이 된다(화면에 빈 줄이 뜨고 카테고리가 뭉친다).
 * 주차 버전은 스코어카드의 questionBankVersion에 있다 — v0.1.49 이전 카드엔 없으므로,
 * 없으면 버전 없이 요청해 현재 은행으로 폴백한다.
 */
export async function loadQuestionBank(tenantId: string, version?: string): Promise<QuestionBank | null> {
  const path = `/api/question-bank/${encodeURIComponent(tenantId)}`
  return getJson<QuestionBank>(version ? `${path}?version=${encodeURIComponent(version)}` : path)
}

// URL 상세 분석.
export async function loadCitationBreakdown(
  tenantId: string,
  weekOf: string,
  engine?: string | null,
): Promise<CitationBreakdown> {
  const base = `/api/citations/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`
  const remote = await getJson<CitationBreakdown>(engine ? `${base}?engine=${encodeURIComponent(engine)}` : base)
  return remote ?? { rows: [], brandOwnedCitationRate: 0 }
}

const EMPTY_EEAT: EeatAnalysis = {
  overall: 0,
  experience: { score: 0, evidence: [] },
  expertise: { score: 0, evidence: [] },
  authoritativeness: { score: 0, evidence: [] },
  trustworthiness: { score: 0, evidence: [] },
  mentionedCallCount: 0,
  totalCallCount: 0,
}

const EMPTY_CITATION_SOURCES: CitationSourceAnalysis = {
  totalCitations: 0,
  uniqueUrls: 0,
  uniqueDomains: 0,
  qualityRate: 0,
  mix: [],
  byEngine: [],
  urls: [],
  consensusDomains: [],
}

// EEAT 분석.
export async function loadEeat(tenantId: string, weekOf: string): Promise<EeatAnalysis> {
  const remote = await getJson<EeatAnalysis>(`/api/eeat/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`)
  return remote ?? EMPTY_EEAT
}

// AI 인용출처 분석. questions를 주면 그 질문 유형(브랜드 이름 없는 질문 / 이름을 댄 질문)의 응답만 센다.
export async function loadCitationSources(
  tenantId: string,
  weekOf: string,
  engine?: string | null,
  questions?: CitationQuestionScope | null,
): Promise<CitationSourceAnalysis> {
  const base = `/api/citation-sources/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`
  const params = new URLSearchParams()
  if (engine) params.set('engine', engine)
  if (questions) params.set('questions', questions)
  const qs = params.toString()
  const remote = await getJson<CitationSourceAnalysis>(qs ? `${base}?${qs}` : base)
  return remote ?? EMPTY_CITATION_SOURCES
}

// 랭킹 분석.
export async function loadRanking(tenantId: string, weekOf: string): Promise<RankingView | null> {
  return getJson<RankingView>(`/api/ranking/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`)
}

/**
 * 상호(브랜드명)로 공식 도메인을 역추론한다 — Site AEO 진단 대상 결정용.
 * 판단 엔진(Gemini) 호출 1회가 든다. 확실하지 않으면 서버가 domain을 ""로 돌려준다
 * (프롬프트가 도메인을 지어내지 못하게 막아 둔다).
 *
 * 주의: 한국 사업체의 도메인·주소 회상은 Vercel 리전에서 신뢰할 수 없다 — 호출부가
 * 데스크톱 앱에서만 쓰도록 게이트한다.
 */
export async function inferBrandDomain(
  brandName: string,
  region = '',
): Promise<{ brandName: string; domain: string; industry: string; region: string; address: string } | null> {
  try {
    const res = await fetch('/api/infer?kind=identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandName, region }),
    })
    if (!res.ok) return null
    return (await res.json()) as { brandName: string; domain: string; industry: string; region: string; address: string }
  } catch {
    return null
  }
}

/**
 * 별칭 추론 — AI 답변이 이 브랜드를 부르는 다른 표기.
 *
 * 언급 판정이 브랜드명과 별칭을 그대로 쓰므로, 별칭이 비면 한국어 답변의 다른 표기를 통째로
 * 놓친다(실측: 가온그룹이 "KAONGROUP.COM"으로 등록돼 언급 3/72). 실패하면 null —
 * 화면은 사용자가 직접 넣도록 두고 등록을 막지 않는다.
 */
export async function inferBrandAliases(
  brandName: string,
  industry = '',
  region = '',
  domain = '',
  market: 'kr' | 'intl' = 'kr',
): Promise<{ aliases: string[]; placeNames: string[] } | null> {
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  try {
    const res = await fetch('/api/infer?kind=aliases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandName, industry, region, domain, market }),
    })
    if (!res.ok) return null
    // 해외 브랜드는 도시 · 나라 이름(placeNames)을 따로 받는다 — 별칭에 넣을지는 등록 화면 체크 칸이 정한다.
    const body = (await res.json()) as { aliases?: unknown; placeNames?: unknown }
    return Array.isArray(body.aliases) ? { aliases: strings(body.aliases), placeNames: strings(body.placeNames) } : null
  } catch (err) {
    console.error('[inferBrandAliases] 별칭 추론 실패', err)
    return null
  }
}

// AI 리퍼럴 트래픽(GA4) — 로컬/데스크톱 백엔드에만 라우트가 있다.
// 404(웹 배포)와 "GA 미설정"을 구분해 화면에서 다른 안내를 띄운다.
export async function loadAiReferrals(tenantId: string, days = 28): Promise<AiReferralReport> {
  const remote = await getJson<AiReferralReport>(
    `/api/ga-referrals/${encodeURIComponent(tenantId)}?days=${days}`,
  )
  return (
    remote ?? {
      configured: false,
      reason: 'unavailable',
      rows: [],
      totalAiSessions: 0,
      totalSessions: 0,
      aiShare: 0,
    }
  )
}

// 측정 상태 — 최근 GitHub Actions 측정 실행 목록.
export interface MeasureRunInfo {
  id: number
  runNumber: number
  title: string
  status: string
  conclusion: string | null
  event: string
  createdAt: string
  updatedAt: string
  htmlUrl: string
}

export async function loadMeasureRuns(): Promise<{ enabled: boolean; runs: MeasureRunInfo[] }> {
  const remote = await getJson<{ enabled: boolean; runs: MeasureRunInfo[] }>('/api/measure-requests?view=runs')
  return remote ?? { enabled: false, runs: [] }
}

/** 진행 중인 GitHub Actions 측정 run을 취소한다. */
export async function cancelMeasureRun(runId: number): Promise<void> {
  const res = await fetch('/api/measure-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'cancel', runId }),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `취소 실패 (HTTP ${res.status})`)
  }
}

/**
 * 사용자가 멈춘 측정 — 실패가 아니다(서버가 409 · cancelled로 가른다, server/index.ts). 화면은 빨간 오류가 아니라 안내로 알린다
 * (상용화 UI 3차 U4: 직접 멈춘 측정이 「✗ 측정을 중단했습니다 (tenant=…)」로 찍혔다).
 */
export class MeasureCancelled extends Error {
  constructor() {
    super('측정을 멈췄습니다. 이번 주 데이터는 그대로입니다.')
    this.name = 'MeasureCancelled'
  }
}

/** 다른 측정이 이미 돌고 있다 — 앱은 한 번에 하나씩 잰다(서버가 409 · busy로 가른다, server/index.ts). */
export class MeasureBusy extends Error {
  constructor(message = '이미 측정 중입니다 — 측정 상태에서 진행을 보세요.') {
    super(message)
    this.name = 'MeasureBusy'
  }
}

/** 측정 결과 안내 한 줄 — 멈춘 측정은 ✗ 없이(화면이 ✗로 오류 색을 고른다). */
export function measureErrorText(err: unknown, fallback = '측정 실패'): string {
  if (err instanceof MeasureCancelled) return err.message
  return `✗ ${err instanceof Error ? err.message : fallback}`
}

/**
 * 브랜드 전체 측정(경쟁사·코호트 포함)을 로컬 백엔드에 요청한다. 수 분 걸린다.
 *
 * 세 화면(측정·브랜드 관리·온보딩)이 같은 엔드포인트를 각자 fetch하고 있었다 —
 * reuseCohort 같은 옵션이 늘면 한 곳만 빠뜨리게 되므로 여기로 모은다.
 *
 * @param reuseCohort 이번 주 카드가 이미 있는(같은 엔진으로 잰) 경쟁사는 다시 재지 않는다.
 * @param selfOnly 이 브랜드만 잰다 — 경쟁사는 재지 않고, 순위는 경쟁사들의 이번 주 카드로 다시 매긴다.
 */
export async function measureTenantAll(
  tenantId: string,
  reuseCohort = false,
  selfOnly = false,
  skipOwnUnnamed = false,
): Promise<{ brandName?: string; aeoScore?: number; weekOf?: string; weekCardKept?: string }> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/measure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reuseCohort, selfOnly, skipOwnUnnamed }),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; cancelled?: boolean; busy?: boolean }
    if (res.status === 409 && body.cancelled) throw new MeasureCancelled()
    if (res.status === 409 && body.busy) throw new MeasureBusy(body.error)
    throw new Error(body.error || `측정 실패 (HTTP ${res.status})`)
  }
  return (await res.json()) as { brandName?: string; aeoScore?: number; weekOf?: string; weekCardKept?: string }
}

/** 브랜드 삭제 미리보기(server/tenantRemovedStore.ts TenantDeletePreview). */
export interface TenantDeletePreview {
  tenantId: string
  brandName: string
  baked: boolean
  cohorts: { industry: string; region: string; weeks: number; firstWeekOf: string; lastWeekOf: string }[]
  competitorOf: { tenantId: string; brandName: string }[]
  /** 함께 지울 경쟁사 · 다른 브랜드가 써서 남길 경쟁사(옛 서버에는 없다). */
  competitors?: { remove: { tenantId: string; brandName: string }[]; keep: { tenantId: string; brandName: string; usedBy: string[] }[] }
  measuring: boolean
}

/** 지우기 전 미리보기 — 로컬 백엔드 전용. 못 읽으면 throw한다. */
export async function loadDeletePreview(tenantId: string): Promise<TenantDeletePreview> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/delete-preview`)
  const body = (await res.json().catch(() => null)) as (TenantDeletePreview & { error?: string }) | null
  if (!res.ok || !body) throw new Error(body?.error || `삭제 미리보기를 읽지 못했습니다 (HTTP ${res.status})`)
  return body
}

/** 지운 브랜드 — 되살릴 수 있는 목록(server/tenantRemovedStore.ts). */
export interface RemovedTenantSummary {
  tenantId: string
  brandName: string
  industry: string
  region: string
  removedAt: string
}

/** 지운 브랜드 목록 — 라우트가 없는 환경(웹)이면 빈 목록. */
export async function loadRemovedTenants(): Promise<RemovedTenantSummary[]> {
  const res = await fetch('/api/tenants/removed')
  if (res.status === 404) return []
  const body = (await res.json().catch(() => null)) as RemovedTenantSummary[] | { error?: string } | null
  if (!res.ok || !Array.isArray(body)) throw new Error((body as { error?: string } | null)?.error || `지운 브랜드를 읽지 못했습니다 (HTTP ${res.status})`)
  return body
}

/** 지운 브랜드를 설정째 되살린다. 같은 ID · 같은 홈페이지가 이미 있거나 측정 중이면 그 까닭으로 throw. */
export async function restoreTenant(tenantId: string): Promise<{ tenantId: string; brandName: string }> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/restore`, { method: 'POST' })
  const body = (await res.json().catch(() => ({}))) as { tenantId?: string; brandName?: string; error?: string }
  if (!res.ok) throw new Error(body.error || `되살리지 못했습니다 (HTTP ${res.status})`)
  return { tenantId: body.tenantId ?? tenantId, brandName: body.brandName ?? tenantId }
}

/** 측정 전 계획(server/measureAndBake.ts MeasurePreview). */
export interface MeasurePreview {
  weekOf: string
  engines: string[]
  enginesError: string | null
  judgeEngine: string
  targets: { tenantId: string; brandName: string; reusable: boolean; reason: string | null }[]
  peers: { tenantId: string; brandName: string; engines: string[]; judgeEngine: string | null; sameTools: boolean }[]
  /** 경쟁사까지 함께 잴지 권장(server/measureAndBake.ts · src/lib/cohortBaseline.ts adviseBaseline). 옛 서버면 없다. */
  baseline?: BaselineAdvice
  /** 경쟁사 다시 재는 주기(주) — null이면 조건이 바뀔 때만. 옛 서버면 없다. */
  refreshWeeks?: number | null
  /** 전용 이름 없는 질문 수 · 「전용 질문 포함」을 끌 수 있는가(server/measureAndBake.ts). 옛 서버면 없다. */
  ownUnnamed?: { count: number; skippable: boolean }
  /** 이 계획이 전용 질문을 빼고 잴 때의 것인가. 옛 서버면 없다. */
  skipOwnUnnamed?: boolean
}

/** 경쟁사 다시 재는 주기를 바꾼다 — null(조건이 바뀔 때만) · 4 · 8 · 12주. 로컬 백엔드 전용. 실패하면 throw. */
export async function saveCompetitorRefreshWeeks(tenantId: string, weeks: number | null): Promise<void> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/competitor-refresh`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weeks }),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `주기를 저장하지 못했습니다 (HTTP ${res.status})`)
  }
}

/** 측정 전 계획 — 로컬 백엔드 전용. 못 읽으면 throw한다(화면은 미리 확인 없이도 측정할 수 있다). */
export async function loadMeasurePreview(tenantId: string, skipOwnUnnamed = false): Promise<MeasurePreview> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/measure-preview${skipOwnUnnamed ? '?skipOwnUnnamed=1' : ''}`)
  const body = (await res.json().catch(() => null)) as (MeasurePreview & { error?: string }) | null
  if (!res.ok || !body) throw new Error(body?.error || `측정 계획을 읽지 못했습니다 (HTTP ${res.status})`)
  return body
}

/**
 * 진행 중인 로컬 측정을 멈춘다(로컬 백엔드 전용).
 * stopping은 곧 멈추는 브랜드(이번 주 데이터를 쓰지 않음), finishing은 이미 저장을 시작해 마무리하는 브랜드다.
 */
export async function cancelLocalMeasure(): Promise<{ stopping: string[]; finishing: string[] }> {
  const res = await fetch('/api/measure-cancel', { method: 'POST' })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `측정 중단 실패 (HTTP ${res.status})`)
  }
  return (await res.json()) as { stopping: string[]; finishing: string[] }
}

/**
 * 실행 항목의 집행 상태 — 데스크톱·로컬 전용이다.
 *
 * 웹(Vercel)에는 이 라우트가 없다(Hobby 함수 한도를 새로 쓰지 않으려고 만들지 않았다).
 * 그래서 **null은 오류가 아니라 "이 환경에는 저장 기능이 없다"** 는 뜻이다. 호출부는 이걸로
 * 컨트롤을 숨긴다 — 저장되지 않는 버튼을 보여 주는 것보다 아예 없는 편이 정직하다.
 */
export type ActionStatus = 'todo' | 'doing' | 'done' | 'skip'
export interface ActionStateEntry {
  status: ActionStatus
  updatedAt: string
  markedWeek?: string
  note?: string
  /** 집행하고 올린 글 주소. 다음 측정의 인용 주소와 맞춰 "그 글이 인용됐나"를 가린다. */
  publishedUrls?: string[]
}
export type ActionStateMap = Record<string, ActionStateEntry>

export async function loadActionStates(tenantId: string): Promise<ActionStateMap | null> {
  return getJson<ActionStateMap>(`/api/action-states/${encodeURIComponent(tenantId)}`)
}

/**
 * 집행 원장 — 올린 글 주소 한 줄 = 기록 한 줄(server/publishedPosts.ts). 데스크톱·로컬 전용이다.
 * 주소는 v0.4.3부터 여기에 쓴다. 집행 상태 파일에 남은 옛 주소는 서버가 「옛 기록」(legacy)으로 합쳐 준다.
 */
export type PostVia = 'own' | 'channel' | 'orphan' | 'direct'
export type PostRemovedReason = 'mistake' | 'taken-down'
/** 질문 은행에서 고른 질문으로 쓴 글(topic:)의 질문 스냅샷 — 은행 버전을 모르면 bankVersion null, 문장 없음. */
export interface TopicSnapshot {
  bankVersion: string | null
  questionIds: string[]
  questionTexts: string[]
}
/** 올린 글을 고친 날(server/publishedPosts.ts PostEdit) — 기존 글을 수정해 원문을 바꿨을 때 남긴다. */
export interface PostEdit {
  /** 고친 날(한국 날짜). */
  editedOn: string
  recordedAt: string
  draftGeneratedAt?: string
  adaptationSourceKey?: string
}
/** 고친 날을 남길 때 보내는 값 — 고칠 때 붙여 넣은 판을 함께 남긴다. */
export type PostEditInput = Pick<PostEdit, 'editedOn' | 'draftGeneratedAt' | 'adaptationSourceKey'>
export interface PublishedPost {
  id: string
  url: string
  /** 비교용 키(src/lib/publishedUrl.ts trackingKey). */
  key: string
  /** 올린 날(한국 날짜). null이면 모른다(옛 기록). */
  publishedOn: string | null
  publishedOnSource: 'default-today' | 'user' | 'legacy'
  recordedAt: string
  articleId: string
  targetActionId: string
  via: PostVia
  articleTitle?: string
  draftGeneratedAt?: string
  adaptationSourceKey?: string
  viewingWeek?: string
  topic?: TopicSnapshot
  /** 고친 날(오래된 순). */
  edits?: PostEdit[]
  removedAt?: string
  removedReason?: PostRemovedReason
  legacy?: true
}

/** 원장 요청 실패 — 서버가 준 이유를 그대로 싣는다(409 다른 글의 주소, 400 첫 화면 주소 등). */
export class PublishedPostsRequestError extends Error {}

async function postsRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new PublishedPostsRequestError(body.error || `집행 기록 요청 실패 (HTTP ${res.status})`)
  return body
}

/**
 * 원장 읽기. **null은 "이 환경에는 기록 기능이 없다"(웹 — 라우트 404)**는 뜻이고, 그 밖의 실패(파일이 깨짐 등)는 이유와 함께
 * throw한다 — 기능을 조용히 숨기면 왜 적을 수 없는지 모른다.
 */
export async function loadPublishedPosts(tenantId: string): Promise<PublishedPost[] | null> {
  const path = `/api/published-posts/${encodeURIComponent(tenantId)}`
  let res: Response
  try {
    res = await fetch(path)
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (res.status === 404) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    // 브랜드가 없다는 404는 기능이 없다는 뜻이 아니다 — 그대로 알린다.
    if (body?.error?.startsWith('tenant not found')) throw new PublishedPostsRequestError(body.error)
    return null
  }
  const body = (await res.json().catch(() => ({}))) as { posts?: PublishedPost[]; error?: string }
  if (!res.ok || !Array.isArray(body.posts)) throw new PublishedPostsRequestError(body.error || `집행 기록을 읽지 못했습니다 (HTTP ${res.status})`)
  return body.posts
}

export interface RecordPostInput {
  url: string
  articleId: string
  targetActionId: string
  via: PostVia
  articleTitle?: string
  draftGeneratedAt?: string
  adaptationSourceKey?: string
  viewingWeek?: string
  publishedOn: string
  /** 사람이 날짜를 고쳤는가(아니면 기본값 오늘). */
  publishedOnChosen: boolean
  /** 「올렸어요」 — 같은 요청에서 그 항목을 「집행함」으로 바꾼다. */
  markDone: boolean
  /** topic: 글이면 질문 스냅샷. */
  topic?: TopicSnapshot
}

/** 올린 글 인용 이력(server/publishedHistory.ts) — 주소 × 측정 주차. 서버 타입과 같은 모양이다. */
export interface HistoryWeek {
  weekOf: string
  /** 판정 기록이 있다. false면 그 주 칸은 0이 아니라 확인 불가다. */
  analysed: boolean
  window: import('./publishedUrl').MeasureWindow | null
  engines: string[]
  bankVersion: string | null
  /** 응답 수 — 실증 질문의 응답은 이름 없는 질문에 넣지 않고 probe로 센다. */
  responses: { all: number; unnamed: number | null; named: number | null; probe: number | null; unknown: number }
  /** 직전 측정 주와 달라진 측정 조건. */
  changes: string[]
  /** 그 주 회차 — 같은 주에 여러 번 잰 주에만(옛 서버는 없다). */
  runs?: HistoryRun[]
  /** 읽지 못해 칸에서 뺀 회차. */
  runIssues?: string[]
}
/** 그 주 회차 하나(server/publishedHistory.ts HistoryRun). */
export interface HistoryRun {
  runId: string | null
  kind: 'run' | 'week-file'
  at: string | null
  window: import('./publishedUrl').MeasureWindow | null
  weekCard: 'saved' | 'kept' | 'week-file'
  isWeekCard: boolean
  selfOnly: boolean | null
  preserved?: true
  engines: string[]
  partialEngines: string[]
  missingEngines: string[]
  bankVersion: string | null
}
/** 회차가 여럿인 주의 칸 — 올린 뒤 회차 가운데 몇 번 인용됐나(server/publishedHistory.ts RunCellTally). */
export interface RunCellTally {
  measured: number
  cited: number
  weak: number
  weakEngines: string[]
  unsure: number
  citedDays: number[]
}
export interface HistoryCell {
  timing: import('./publishedUrl').PostTiming
  afterRemoval: boolean
  tally: import('./publishedUrl').WeekTally | null
  variantCited: number
  /** 올린 뒤 측정이 올린 날에서 며칠 뒤였나 — 갓 올린 글은 판단을 미룬다(publishTracking.ts INDEXING_GRACE_DAYS). 회차가 여럿이면 가장 늦은 회차. */
  daysAfterPublish?: number
  topicMention?: { answered: number; mentioned: number } | null
  earlierPostingLive?: true
  /** 회차가 여럿인 주 — 회차별로 센 값. */
  runs?: RunCellTally
  /** 같은 주에 올리기 전 회차에서 이미 인용됐다. */
  citedBeforeRuns?: number
}
export interface PostHistory {
  post: PublishedPost
  cells: (HistoryCell | null)[]
}
export interface PublishedHistory {
  weeks: HistoryWeek[]
  posts: PostHistory[]
}

/** 이력 읽기. null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadPublishedHistory(tenantId: string, weeks = 12): Promise<PublishedHistory | null> {
  let res: Response
  try {
    res = await fetch(`/api/published-history/${encodeURIComponent(tenantId)}?weeks=${weeks}`)
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  const body = (await res.json().catch(() => null)) as (PublishedHistory & { error?: string }) | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.weeks)) {
    throw new PublishedPostsRequestError(body?.error || `올린 글 인용 이력을 읽지 못했습니다 (HTTP ${res.status})`)
  }
  return body
}

/**
 * 앱 밖 글 인용 이력의 한 행(server/externalPosts.ts ExternalHistoryRow) — 계산에 넘긴 원장 모양(post — 앱 글 표와 같은 칸 계산)과 앱 밖
 * 줄(external — 상태 · 옮긴 날)을 함께 싣는다. post는 원장 기록이 아니다: 앱 밖 글 절에만 쓴다.
 */
export interface ExternalHistoryRow extends PostHistory {
  external: ExternalPostView
  /** weeks와 같은 순서 — 그 주에 서버가 이 행에서 비운 회차 수(까닭별, server/externalPosts.ts ExternalBlankedRuns). 없으면 null. */
  blanked: (ExternalBlankedRuns | null)[]
}
/** 서버가 앱 밖 행에서 비운 회차 수 — repost 다시 올리기 전(C9), moved 앱 글 표가 셈(D12). */
export interface ExternalBlankedRuns {
  repost: number
  moved: number
}
export interface ExternalHistory {
  weeks: HistoryWeek[]
  posts: ExternalHistoryRow[]
}

/** 앱 밖 글 인용 이력 읽기. null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadExternalHistory(tenantId: string, weeks = 12): Promise<ExternalHistory | null> {
  let res: Response
  try {
    res = await fetch(`/api/external-history/${encodeURIComponent(tenantId)}?weeks=${weeks}`)
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  const body = (await res.json().catch(() => null)) as (ExternalHistory & { error?: unknown }) | null
  const error = typeof body?.error === 'string' ? body.error : null
  if (res.status === 404 && !error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.weeks) || !Array.isArray(body.posts)) {
    throw new PublishedPostsRequestError(error || `앱 밖 글 인용 이력을 읽지 못했습니다 (HTTP ${res.status})`)
  }
  return body
}

/** 측정 회차별 보기(server/runHistory.ts) — 서버 타입과 같은 모양이다. */
export interface RunPoint {
  kind: 'run' | 'week-file'
  runId: string | null
  weekOf: string
  at: string | null
  window: import('./publishedUrl').MeasureWindow | null
  selfOnly: boolean | null
  inCohortRun: boolean | null
  preserved?: true
  weekCard: 'saved' | 'kept' | 'week-file'
  weekCardKeptReason?: string
  isWeekCard: boolean
  engines: Record<string, { planned: number; succeeded: number }> | null
  enginesUsed: string[]
  partialEngines: string[]
  missingEngines: string[]
  engineIssues: string[]
  conditionKey: string
  changesFromPrev: string[]
  bankVersion: string | null
  ranked: { k: number; n: number; mentioned: number; ci: { lower: number; upper: number } | null } | null
  score: number | null
  scoreAtMeasure: number | null
  agnosticQuestions: number | null
  repeatsPerQuestion: number | null
}
export interface RunPostCell {
  timing: import('./publishedUrl').PostTiming
  afterRemoval: boolean
  daysAfterPublish: number | null
  withinGrace: boolean
  cited: number
  unnamedCited: number | null
  variantCited: number
  byEngine: Record<string, number>
}
export interface RunPostRow {
  post: PublishedPost
  cells: (RunPostCell | null)[]
  measuredRuns: number
  citedRuns: number
  afterGrace: { measured: number; cited: number }
  firstCited: { at: string | null; daysAfterPublish: number } | null
  lastUncitedDaysBefore: number | null
  unsureRuns: number
  weakRuns: number
  weakEngines: string[]
  /** 고친 글이면 마지막으로 고친 뒤의 회차(server/runHistory.ts) — 위 숫자와 같은 기간 · 같은 셈. 옛 서버면 없다. */
  sinceEdit?: { editedOn: string; measured: number; cited: number; weak: number; firstCitedDays: number | null } | null
}
export interface RunHistory {
  points: RunPoint[]
  posts: RunPostRow[]
  weekCardScores: Record<string, number>
  issues: string[]
}

/** 정기진단 보고서 「직전 측정」 칸 — 그 주 카드 회차와 바로 앞 회차의 질문별 언급(server/previousRun.ts와 같은 계약). */
export interface RunAnswers {
  weekOf: string
  runId: string | null
  at: string | null
  conditions: {
    enginesUsed: string[]
    judgeEngine: string | null
    judgeModel: string | null
    modelsUsed: Record<string, string> | null
    questionBankVersion: string | null
    repeatsPerQuestion: number | null
  }
  answers: [questionId: string, engine: string, mentioned: 0 | 1][]
}
export interface PreviousRunResult {
  current: RunAnswers | null
  previous: RunAnswers | null
  issues: string[]
}

/** 직전 회차 읽기. null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadPreviousRun(tenantId: string, weekOf: string): Promise<PreviousRunResult | null> {
  const res = await fetch(`/api/previous-run/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`)
  const body = (await res.json().catch(() => null)) as (PreviousRunResult & { error?: string }) | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !('previous' in body)) throw new Error(body?.error || `직전 측정 기록을 읽지 못했습니다 (HTTP ${res.status})`)
  return body
}

/** 질문별 기회 점수 응답 — server/questionOpportunity.ts QuestionOpportunityResult와 같은 모양. */
export interface QuestionOpportunityResult {
  tenantId: string
  bankVersion: string | null
  weeks: string[]
  runs: { weekOf: string; runId: string | null; at: string | null; answers: number }[]
  formatWeek: string | null
  rows: OpportunityRow[]
  issues: string[]
}

/** 질문별 기회 점수 읽기. null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadQuestionOpportunity(tenantId: string): Promise<QuestionOpportunityResult | null> {
  let res: Response
  try {
    res = await fetch(`/api/question-opportunity/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as (QuestionOpportunityResult & { error?: string }) | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.rows)) throw new Error(body?.error || `질문별 기회 점수를 읽지 못했습니다 (HTTP ${res.status})`)
  return body
}

/** 「고칠 글」 첫 문장 수정안 — server/contentFix.ts와 같은 모양. */
export interface StoredContentFix {
  key: string
  url: string
  fetchedUrl: string
  generatedAt: string
  model?: string
  questions: string[]
  current: { title: string; lead: string }
  fix: { title: string; lead: string; why: string }
  notes: string[]
  reused?: boolean
  applied?: AppliedContentFix
}
/** 「고쳤어요」 — 누른 때(ISO)와 그때 카드의 질문. */
export interface AppliedContentFix {
  at: string
  questions: string[]
}
/** 수정안 없이 「고쳤어요」만 누른 글. */
export interface AppliedOnlyContentFix {
  key: string
  url: string
  applied: AppliedContentFix
}
export type ContentFixEntry = StoredContentFix | AppliedOnlyContentFix
export const hasFixDraft = (e: ContentFixEntry | undefined): e is StoredContentFix => Boolean(e && 'fix' in e)

/** 저장된 수정안(글 키별). null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadContentFixes(tenantId: string): Promise<Record<string, ContentFixEntry> | null> {
  let res: Response
  try {
    res = await fetch(`/api/content-fix/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as (Record<string, ContentFixEntry> & { error?: unknown }) | null
  if (res.status === 404 && !(typeof body?.error === 'string' && body.error.startsWith('tenant not found'))) return null
  if (!res.ok || !body || typeof body !== 'object') {
    throw new Error(typeof body?.error === 'string' ? body.error : `수정안을 읽지 못했습니다 (HTTP ${res.status})`)
  }
  return body as Record<string, ContentFixEntry>
}

/** 「고쳤어요」 기록 · 되돌리기. 돌려주는 값은 그 글 항목(기록만 있던 글을 되돌리면 null). 실패하면 throw. */
export async function setContentFixApplied(
  tenantId: string,
  input: { key: string; url: string; questions: string[] },
  applied: boolean,
): Promise<ContentFixEntry | null> {
  const res = await fetch(`/api/content-fix/${encodeURIComponent(tenantId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, applied }),
  })
  const body = (await res.json().catch(() => ({}))) as { entry?: ContentFixEntry | null; error?: string }
  if (!res.ok) throw new Error(body.error || `「고쳤어요」 기록 실패 (HTTP ${res.status})`)
  return body.entry ?? null
}

/** 「고쳤어요」 누른 글의 효과 — server/contentFixEffect.ts와 같은 모양. */
export interface ContentFixEffectResult {
  tenantId: string
  effects: Record<string, import('./contentFixEffect').FixEffect>
  issues: string[]
}

/** 효과 읽기. null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadContentFixEffects(tenantId: string): Promise<ContentFixEffectResult | null> {
  let res: Response
  try {
    res = await fetch(`/api/content-fix-effect/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as (ContentFixEffectResult & { error?: unknown }) | null
  if (res.status === 404 && !(typeof body?.error === 'string' && body.error.startsWith('tenant not found'))) return null
  if (!res.ok || !body || typeof body.effects !== 'object') {
    throw new Error(typeof body?.error === 'string' ? body.error : `고친 글 효과를 읽지 못했습니다 (HTTP ${res.status})`)
  }
  return body
}

/** 수정안 만들기(있으면 재사용, force면 다시). 실패하면 throw — 글을 읽지 못한 이유도 그 문장 그대로 온다. */
export async function generateContentFix(
  tenantId: string,
  input: { key: string; url: string; questions: string[] },
  force = false,
): Promise<StoredContentFix> {
  const res = await fetch(`/api/content-fix/${encodeURIComponent(tenantId)}${force ? '?force=1' : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const body = (await res.json().catch(() => ({}))) as StoredContentFix & { error?: string }
  if (!res.ok) throw new Error(body.error || `수정안 만들기 실패 (HTTP ${res.status})`)
  return body
}

/** 회차 보기 읽기. null은 이 환경에 기능이 없다(웹 — 라우트 404). 그 밖의 실패는 이유와 함께 throw한다. */
export async function loadRunHistory(tenantId: string, weeks = 6): Promise<RunHistory | null> {
  let res: Response
  try {
    res = await fetch(`/api/run-history/${encodeURIComponent(tenantId)}?weeks=${weeks}`)
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  const body = (await res.json().catch(() => null)) as (RunHistory & { error?: string }) | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.points)) {
    throw new PublishedPostsRequestError(body?.error || `측정 회차 기록을 읽지 못했습니다 (HTTP ${res.status})`)
  }
  return body
}

export async function recordPublishedPost(
  tenantId: string,
  input: RecordPostInput,
): Promise<{ post: PublishedPost; posts: PublishedPost[]; states?: ActionStateMap; existing: boolean }> {
  return postsRequest(`/api/published-posts/${encodeURIComponent(tenantId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export async function patchPublishedPost(
  tenantId: string,
  postId: string,
  patch: { publishedOn?: string; remove?: PostRemovedReason; restore?: true; addEdit?: PostEditInput; removeEdit?: string },
): Promise<{ post: PublishedPost; posts: PublishedPost[] }> {
  return postsRequest(`/api/published-posts/${encodeURIComponent(tenantId)}/${encodeURIComponent(postId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

/**
 * 발행 현황(server/publishStatus.ts) — 고객 브랜드 모두의 올린 글 · 작성자 배정 · 색인 확인. **null은 "이 환경에는 기능이 없다"(웹 —
 * 라우트 404)**는 뜻이고, 그 밖의 실패는 이유와 함께 throw한다. 한 브랜드의 파일이 깨진 것은 실패가 아니라 issues로 온다.
 */
export async function loadPublishStatus(): Promise<PublishStatus | null> {
  let res: Response
  try {
    res = await fetch('/api/publish-status')
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (res.status === 404) return null
  const body = (await res.json().catch(() => null)) as (PublishStatus & { error?: string }) | null
  if (!res.ok || !body || !Array.isArray(body.rows)) throw new PublishedPostsRequestError(body?.error || `발행 현황을 읽지 못했습니다 (HTTP ${res.status})`)
  return body
}

/** 색인 확인 표시(server/indexChecks.ts) — state null은 미확인으로 되돌린다. 실패하면 서버가 준 이유와 함께 throw한다. */
export async function saveIndexCheck(tenantId: string, postId: string, engine: IndexEngine, state: IndexState | null): Promise<IndexCheckRecord> {
  const body = await postsRequest<{ record: IndexCheckRecord }>(`/api/index-checks/${encodeURIComponent(tenantId)}/${encodeURIComponent(postId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine, state }),
  })
  return body.record
}

// ── 색인 자동 확인(server/indexAuto.ts) — 서버 타입과 같은 모양이다. Express 전용이라 웹은 404(GET이 null). ──────────────

export type IndexAutoTrigger = 'button' | 'open'
export interface IndexAutoSettings {
  /** 한 번에 검색할 글 수 상한(1~200). */
  runCap: number
  /** 발행 현황을 열 때 하루 한 번 자동으로(기본 끔). */
  autoOnOpen: boolean
}
export interface IndexAutoRunItem {
  key: string
  tenantId: string
  postId: string
  rowName: string
  tier: 'day14' | 'day30'
  outcome: 'found' | 'not-found' | 'unknown'
  reason?: string
  matched?: string
  wrote?: 'shown' | 'not-yet'
  skipped?: string
}
export interface IndexAutoRunRecord {
  runId: string
  trigger: IndexAutoTrigger
  startedAt: string
  /** null이면 끝나지 않았다(도는 중이거나, 앱이 꺼져 끊김). */
  endedAt: string | null
  planned: number
  searched: number
  found: number
  notFound: number
  unknown: number
  skipped: number
  notRun: number
  stoppedBy: { kind: string; message: string } | null
  items: IndexAutoRunItem[]
}
export interface IndexAutoStatus {
  configured: boolean
  configError: string | null
  settings: IndexAutoSettings
  running: { runId: string; trigger: IndexAutoTrigger; startedAt: string; total: number; done: number } | null
  lastRun: IndexAutoRunRecord | null
  attemptsByKey: Record<string, AutoAttemptView[]>
  openRunToday: boolean
  /** 앱을 두 번 켠 다른 서버가 SerpAPI 실행을 쥐고 있으면 그 안내(그동안 이 서버는 시작하지 않는다). */
  busyElsewhere: string | null
}
/** 이번 결제 주기 색인 몫 · 계정 숫자(어림 — 계정 값 − 그 뒤 이 PC가 보낸 수). */
export interface IndexAutoQuota {
  cycle: string
  cap: number
  used: number
  featureLeft: number
  floor: number
  accountLeft: number
  aboveFloor: number
  hourLeft: number
  allowed: number
  planName: string | null
  searchesPerMonth: number | null
  rateLimitPerHour: number | null
}
export interface IndexAutoPlan {
  /** 실행에 넘길 계획 id(10분) — 검색할 수가 0이면 null. */
  planId: string | null
  expiresAt: string | null
  trigger: IndexAutoTrigger
  today: string
  candidates: number
  searches: number
  limitedBy: 'run-cap' | 'feature-cap' | 'floor' | 'hour' | 'account' | null
  /** 계정 · 장부를 못 읽었거나 계정 상태로는 검색하지 않는 까닭(그러면 0). */
  blocked: string | null
  targets: { key: string; tenantId: string; postId: string; rowName: string; tier: 'day14' | 'day30'; turn: string; since: string; batch: 'first' | 'retry'; query: string }[]
  manual: number
  unsupported: { key: string; rowName: string; reason: string; text: string }[]
  settled: number
  quota: IndexAutoQuota | null
  settings: IndexAutoSettings
}

/**
 * 색인 자동 확인 요청 실패 — status는 서버 HTTP 상태(닿지 못했으면 0), code는 409의 까닭(plan-changed 계획이 바뀜 · busy 이 서버에서 도는 중 ·
 * busy-elsewhere 앱을 두 번 켠 다른 서버에서 도는 중 · open-off · open-done · limit). 화면은 글자 대신 code로 할 일을 고른다.
 */
export class IndexAutoRequestError extends Error {
  readonly status: number
  readonly code: string | null
  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.name = 'IndexAutoRequestError'
    this.status = status
    this.code = code
  }
}

async function indexAutoRequest<T>(path: string, init: RequestInit | undefined, what: string): Promise<{ status: number; body: (T & { error?: string; code?: string }) | null }> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (err) {
    throw new IndexAutoRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, 0)
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null
  if (!res.ok && res.status !== 404) throw new IndexAutoRequestError(body?.error || `${what} (HTTP ${res.status})`, res.status, typeof body?.code === 'string' ? body.code : null)
  return { status: res.status, body }
}

const jsonInit = (method: 'POST' | 'PUT', payload: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })

/** 색인 자동 확인 상태(검색 · 계정 읽기 없음 — 진행을 2초마다 묻는 데 쓴다). **null은 이 환경에 기능이 없다(웹 — 404)**. */
export async function loadIndexAuto(): Promise<IndexAutoStatus | null> {
  const { status, body } = await indexAutoRequest<IndexAutoStatus>('/api/index-auto', undefined, '자동 확인 상태를 읽지 못했습니다')
  if (status === 404) return null
  if (!body || typeof body.configured !== 'boolean' || !body.settings) throw new IndexAutoRequestError('자동 확인 상태를 읽지 못했습니다(응답 모양).', status)
  return body
}

/** 계획 — 검색은 하지 않는다(서버가 SerpAPI 계정만 무료로 읽는다). 검색할 수가 있으면 planId를 준다. */
export async function planIndexAuto(trigger: IndexAutoTrigger): Promise<IndexAutoPlan> {
  const { status, body } = await indexAutoRequest<IndexAutoPlan>('/api/index-auto/plan', jsonInit('POST', { trigger }), '자동 확인 계획을 받지 못했습니다')
  if (status === 404 || !body || typeof body.searches !== 'number') throw new IndexAutoRequestError(body?.error || `자동 확인 계획을 받지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 실행 — 계획 id로만(검색이 든다). 서버는 202로 바로 돌려주고 뒤에서 하나씩 검색한다(진행은 loadIndexAuto). */
export async function runIndexAuto(planId: string): Promise<{ runId: string; total: number }> {
  const { status, body } = await indexAutoRequest<{ runId: string; total: number }>('/api/index-auto/run', jsonInit('POST', { planId }), '자동 확인을 시작하지 못했습니다')
  if (status === 404 || !body || typeof body.runId !== 'string') throw new IndexAutoRequestError(body?.error || `자동 확인을 시작하지 못했습니다 (HTTP ${status})`, status)
  return body
}

// ── 네이버 자동 확인(server/naverIndex.ts) ──────────────────────────────────

export interface NaverRunItem {
  key: string
  tenantId: string
  postId: string
  rowName: string
  outcome: 'shown' | 'not-yet' | 'skipped' | 'unknown'
  reason?: string
}

export interface NaverRun {
  startedAt: string
  endedAt: string | null
  total: number
  done: number
  shown: number
  notYet: number
  skipped: number
  unknown: number
  untitled: number
  stoppedBy: string | null
  items: NaverRunItem[]
}

export interface NaverIndexStatus {
  configured: boolean
  configMessage: string | null
  run: NaverRun | null
  running: boolean
}

/** 네이버 자동 확인 상태 — 진행을 묻는 데도 쓴다. **null은 이 환경에 기능이 없다(웹 — 404)**. */
export async function loadNaverIndex(): Promise<NaverIndexStatus | null> {
  const { status, body } = await indexAutoRequest<NaverIndexStatus>('/api/naver-index', undefined, '네이버 자동 확인 상태를 읽지 못했습니다')
  if (status === 404) return null
  if (!body || typeof body.configured !== 'boolean' || typeof body.running !== 'boolean') throw new IndexAutoRequestError('네이버 자동 확인 상태를 읽지 못했습니다(응답 모양).', status)
  return body
}

/** 실행 — 서버는 202로 바로 돌려주고 뒤에서 하나씩 검색한다(진행은 loadNaverIndex). */
export async function runNaverIndex(): Promise<{ total: number }> {
  const { status, body } = await indexAutoRequest<{ total: number }>('/api/naver-index/run', jsonInit('POST', {}), '네이버 자동 확인을 시작하지 못했습니다')
  if (status === 404 || !body || typeof body.total !== 'number') throw new IndexAutoRequestError(body?.error || `네이버 자동 확인을 시작하지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 설정 저장 — 바꾼 칸만. 서버가 저장한 설정을 돌려준다. */
export async function saveIndexAutoSettings(patch: Partial<IndexAutoSettings>): Promise<IndexAutoSettings> {
  const { status, body } = await indexAutoRequest<{ settings: IndexAutoSettings }>('/api/index-auto/settings', jsonInit('PUT', patch), '자동 확인 설정을 저장하지 못했습니다')
  if (status === 404 || !body?.settings) throw new IndexAutoRequestError(body?.error || `자동 확인 설정을 저장하지 못했습니다 (HTTP ${status})`, status)
  return body.settings
}

// ── 구글 AI 개요 · 네이버 AI 브리핑(server/googleAio.ts) — 서버 타입과 같은 모양이다. Express 전용이라 웹은 404(상태 GET이 null). ──────────────

/** 판정 엔진 — 키가 없으면 ready false · problem에 까닭(시작하지 않는다). */
export interface GoogleAioJudge {
  engine: string
  label: string
  ready: boolean
  problem: string | null
}
/** 이 서버에서 도는 이 브랜드 회차의 진행(서버 메모리 — 파일 · 원장을 읽지 않는다). 숫자는 「이번 실행」 기준(이어 재기면 이번에 보낸 것만). */
export interface GoogleAioProgress {
  runId: string
  startedAt: string
  resumed: boolean
  /** 이번에 보낼 질문 수 · 끝낸 수. */
  planned: number
  done: number
  totalQuestions: number
  /** 이번에 보낸 검색 · 이번 최대 검색. */
  searches: number
  maxSearches: number
  shown: number
  absent: number
  unreadable: number
  failed: number
  /** 본문이 있는데 판정이 없는 있음. */
  judgeUnknown: number
  /** 본문 없이 출처만 온 있음(판정하지 않음). 옛 서버는 칸이 없다. */
  noText?: number
  cancelling: boolean
}
export interface GoogleAioStatus {
  tenantId: string
  /** 이 PC 스위치. */
  enabled: boolean
  settingsError: string | null
  pilot: boolean
  pilotMessage: string | null
  /** 측정 대상 목록에 있는가 · 넣을 수 있는가 · 못 넣는 까닭 · 목록의 브랜드 수. 옛 서버는 칸이 없다. */
  target?: boolean
  eligible?: boolean
  eligibleMessage?: string | null
  targets?: number
  location: string | null
  /** 검색 나라(잴 수 있을 때) · 고를 수 있는 나라(영어 질문 브랜드의 구글만). 옛 서버는 칸이 없다. */
  country?: AioCountry | null
  countries?: AioCountry[]
  signature: string | null
  /** 이 PC에 SerpAPI 키가 있는가 · 연결 주소 설정이 틀렸으면 그 까닭. */
  configured: boolean
  configError: string | null
  judge: GoogleAioJudge
  measuring: boolean
  running: GoogleAioProgress | null
  /** 다른 창(앱을 두 번 켬)이 AI 개요 잠금을 쥐었다. */
  runningElsewhere: boolean
  /** 지금 시작하지 못하는 까닭(다른 브랜드 회차 · 색인 자동 확인 · 다른 창). */
  busy: string | null
  rejudging: { runId: string; total: number; done: number } | null
  /** 마지막 다시 판정 — stopMessage는 멈춘 까닭(멈추지 않았으면 null). */
  rejudged: { runId: string; judged: number; failed: number; stopped: boolean; stopMessage?: string | null; at: string } | null
  /** 회차 · 지표 — 도는 중 · 다시 판정 중에는 null(가벼운 GET — 화면은 앞서 받은 것을 둔다, 앞서 받은 것이 없으면 view 읽기로 한 번). */
  view: AioView | null
  unreadableRuns: number
  lastRunAt: string | null
  /** 이어 잴 수 있는 오늘 멈춘 회차. */
  resumable: { runId: string; remaining: number } | null
}
/** 이번 결제 주기 AI 개요 몫 · 계정 숫자(계정 값 − 그 뒤 이 PC가 보낸 수). 숫자는 계정 · 장부 값 그대로다. */
export interface GoogleAioQuota {
  cycle: string
  cap: number
  sent: number
  left: number
  /** 지금 더 보낼 수 있는 수(몫 · 계정 바닥 · 시간당 남은 수의 최솟값). */
  allowed: number
  floor: number
  accountLeft: number
  aboveFloor: number
  hourLeft: number
  planName: string | null
  searchesPerMonth: number | null
  rateLimitPerHour: number | null
  planRenewalDate: string | null
}
export interface GoogleAioPlan {
  /** 실행에 넘길 계획 id(10분) — 시작할 수 없으면 null(blocked에 까닭). */
  planId: string | null
  expiresAt: string | null
  tenantId: string
  resume: { runId: string; remaining: number } | null
  questions: number
  totalQuestions: number
  /** 이번에 예약하는 최대 검색 M. */
  maxSearches: number
  maxJudgeCalls: number
  judge: GoogleAioJudge
  location: string | null
  /** 검색 나라 — 옛 서버는 칸이 없다(한국). */
  country?: AioCountry
  signature: string
  bankLabel: string | null
  quota: GoogleAioQuota | null
  /** 「이미 낸 요금 안 · 검색당 환산」(USD) — 모르는 요금제면 null. */
  perSearchUsd: number | null
  /** 걸리는 시간 어림(분) — [적게, 많게]. */
  expectedMinutes: [number, number]
  lastRunAt: string | null
  daysSinceLastRun: number | null
  /** 지난 회차가 14일 안. */
  recent: boolean
  blocked: { kind: 'bank' | 'judge' | 'account' | 'limit'; message: string } | null
}
export interface GoogleAioDetailItem extends Omit<AioItem, 'rawBlock'> {
  hasRawBlock: boolean
  sources: AioSourceMark[]
  /** 본문엔 이름이 없고 출처 제목 · 이름에만 나옴(null = 확인 불가 · 있음 아님). */
  sourceOnly: boolean | null
}
export interface GoogleAioRunDetail {
  run: Omit<AioRun, 'items'>
  summary: AioRunSummary
  items: GoogleAioDetailItem[]
  /** 원장 · 앱 밖 글을 못 읽어 올린 글 표시를 못 했다. */
  postsUnreadable: boolean
}

/**
 * 구글 AI 개요 · 네이버 AI 브리핑 요청 실패 — status는 서버 HTTP 상태(닿지 못했으면 0), code는 409의 까닭(plan-changed · busy · busy-elsewhere · limit ·
 * pilot-off · not-pilot · measuring · judge · resume · not-running). 화면은 글자 대신 code로 할 일을 고른다.
 */
export class GoogleAioRequestError extends Error {
  readonly status: number
  readonly code: string | null
  constructor(message: string, status: number, code: string | null = null) {
    super(message)
    this.name = 'GoogleAioRequestError'
    this.status = status
    this.code = code
  }
}

async function googleAioRequest<T>(path: string, init: RequestInit | undefined, what: string): Promise<{ status: number; body: (T & { error?: string; code?: string }) | null }> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (err) {
    throw new GoogleAioRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, 0)
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null
  const error = typeof body?.error === 'string' ? body.error : null
  if (!res.ok && res.status !== 404) throw new GoogleAioRequestError(error || `${what} (HTTP ${res.status})`, res.status, typeof body?.code === 'string' ? body.code : null)
  // 브랜드가 없다는 404(경쟁사 · 지운 브랜드)는 「이 환경에 기능이 없음」(웹 404)과 가른다 — 늘 오류다.
  if (res.status === 404 && error?.startsWith('tenant not found')) throw new GoogleAioRequestError(error, 404)
  return { status: res.status, body }
}

/** 검색 면의 서버 길 조각 — 'google-aio'(구글 AI 개요) · 'naver-aib'(네이버 AI 브리핑, 2026-11-23). 함수마다 마지막 인자로 받고, 주지 않으면 구글. */
const aioPath = (tenantId: string, rest = '', api: string = 'google-aio') => `/api/${api}/${encodeURIComponent(tenantId)}${rest}`
const aioName = (api: string) => (api === 'naver-aib' ? '네이버 AI 브리핑' : '구글 AI 개요')

/**
 * 상태 · 회차 · 지표(검색 · 계정 읽기 없음 — 진행을 2초마다 묻는 데 쓴다). **null은 이 환경에 기능이 없다(웹 — 404)**. opts.view는 도는
 * 동안에도 회차 · 지표를 한 번 읽는다(화면을 새로 열었는데 앞서 받은 결과가 없을 때만 — 2초마다 쓰지 않는다).
 */
export async function loadGoogleAio(tenantId: string, opts: { view?: boolean } = {}, api: string = 'google-aio'): Promise<GoogleAioStatus | null> {
  const { status, body } = await googleAioRequest<GoogleAioStatus>(aioPath(tenantId, opts.view ? '?view=1' : '', api), undefined, `${aioName(api)} 상태를 읽지 못했습니다`)
  if (status === 404) return null
  if (!body || typeof body.enabled !== 'boolean' || typeof body.configured !== 'boolean' || !body.judge) throw new GoogleAioRequestError(`${aioName(api)} 상태를 읽지 못했습니다(응답 모양).`, status)
  return body
}

/** 회차 하나 — 문항마다 본문 앞부분 · 출처(자사 · 올린 글 표시는 서버가 읽을 때 계산). */
export async function loadGoogleAioRun(tenantId: string, runId: string, api: string = 'google-aio'): Promise<GoogleAioRunDetail> {
  const { status, body } = await googleAioRequest<GoogleAioRunDetail>(aioPath(tenantId, `/runs/${encodeURIComponent(runId)}`, api), undefined, '회차를 읽지 못했습니다')
  if (status === 404 || !body || !body.run || !Array.isArray(body.items)) throw new GoogleAioRequestError(body?.error || `회차를 읽지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 계획 — 검색은 하지 않는다(서버가 SerpAPI 계정만 무료로 읽는다). 시작할 수 있으면 planId를 준다. resume은 이어 잴 회차 id. */
export async function planGoogleAio(tenantId: string, resume: string | null = null, api: string = 'google-aio'): Promise<GoogleAioPlan> {
  const { status, body } = await googleAioRequest<GoogleAioPlan>(aioPath(tenantId, '/plan', api), jsonInit('POST', resume ? { resume } : {}), '계획을 받지 못했습니다')
  if (status === 404 || !body || typeof body.maxSearches !== 'number') throw new GoogleAioRequestError(body?.error || `계획을 받지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 실행 — 계획 id로만(검색이 든다). 서버는 202로 바로 돌려주고 뒤에서 하나씩 잰다(진행은 loadGoogleAio). */
export async function runGoogleAio(tenantId: string, planId: string, api: string = 'google-aio'): Promise<{ runId: string; planned: number; maxSearches: number; resumed: boolean }> {
  const { status, body } = await googleAioRequest<{ runId: string; planned: number; maxSearches: number; resumed: boolean }>(aioPath(tenantId, '/run', api), jsonInit('POST', { planId }), '시작하지 못했습니다')
  if (status === 404 || !body || typeof body.runId !== 'string') throw new GoogleAioRequestError(body?.error || `시작하지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 중단 — 다음 검색 전에 멈춘다(지금 날아가는 요청 하나는 끝까지 받는다). */
export async function cancelGoogleAio(tenantId: string, runId: string, api: string = 'google-aio'): Promise<void> {
  const { status, body } = await googleAioRequest<{ cancelling: boolean }>(aioPath(tenantId, `/runs/${encodeURIComponent(runId)}/cancel`, api), jsonInit('POST', {}), '중단하지 못했습니다')
  if (status === 404 || !body?.cancelling) throw new GoogleAioRequestError(body?.error || `중단하지 못했습니다 (HTTP ${status})`, status)
}

/** 다시 판정(검색 0) — unknown은 판정 불가만, all은 본문이 있는 있음 모두. 202로 바로 돌려준다(진행은 loadGoogleAio). */
export async function rejudgeGoogleAio(tenantId: string, runId: string, scope: 'unknown' | 'all', api: string = 'google-aio'): Promise<{ runId: string; total: number }> {
  const { status, body } = await googleAioRequest<{ runId: string; total: number }>(aioPath(tenantId, `/runs/${encodeURIComponent(runId)}/rejudge`, api), jsonInit('POST', { scope }), '다시 판정을 시작하지 못했습니다')
  if (status === 404 || !body || typeof body.total !== 'number') throw new GoogleAioRequestError(body?.error || `다시 판정을 시작하지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 측정 대상에 넣기 · 빼기(검색 0) — 이 PC 설정 파일의 목록만 고친다. */
export async function saveAioTarget(tenantId: string, include: boolean, api: string = 'google-aio', country?: AioCountry): Promise<{ target: boolean; targets: number }> {
  const { status, body } = await googleAioRequest<{ target: boolean; targets: number }>(
    aioPath(tenantId, '/target', api),
    jsonInit('PUT', country ? { include, country } : { include }),
    '측정 대상을 저장하지 못했습니다',
  )
  if (status === 404 || typeof body?.target !== 'boolean') throw new GoogleAioRequestError(body?.error || `측정 대상을 저장하지 못했습니다 (HTTP ${status})`, status)
  return body
}

/** 사용량 — 이번 결제 주기 몫 · 이 브랜드 한 회차 최대 검색 · 측정 대상 수. */
export interface GoogleAioUsage {
  quota: GoogleAioQuota | null
  blocked: string | null
  perRun: number | null
  targets: number
  enabled: boolean
}
/** 사용량(계정 읽기만 — 검색 0). null은 이 환경에 기능이 없다(웹 · 옛 서버 — 404). */
export async function loadAioUsage(tenantId: string, api: string = 'google-aio'): Promise<GoogleAioUsage | null> {
  const { status, body } = await googleAioRequest<GoogleAioUsage>(aioPath(tenantId, '/usage', api), undefined, '사용량을 읽지 못했습니다')
  if (status === 404 || !body || typeof body.targets !== 'number') return null
  return body
}

/** 이 PC를 측정 담당으로 · 빼기 — 본문은 { enabled }만. */
export async function saveGoogleAioSettings(enabled: boolean, api: string = 'google-aio'): Promise<{ enabled: boolean }> {
  const { status, body } = await googleAioRequest<{ settings: { enabled: boolean } }>(`/api/${api}/settings`, jsonInit('PUT', { enabled }), '이 PC 설정을 저장하지 못했습니다')
  if (status === 404 || typeof body?.settings?.enabled !== 'boolean') throw new GoogleAioRequestError(body?.error || `이 PC 설정을 저장하지 못했습니다 (HTTP ${status})`, status)
  return body.settings
}

/**
 * 주소 한꺼번에 등록(server/postImport.ts)의 저장한 블로그. **null은 "이 환경에는 기능이 없다"(웹 — 라우트 404)**는 뜻이고, 그 밖의 실패는
 * 이유와 함께 throw한다.
 */
export async function loadBlogSources(): Promise<BlogSource[] | null> {
  let res: Response
  try {
    res = await fetch('/api/blog-sources')
  } catch (err) {
    throw new PublishedPostsRequestError(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (res.status === 404) return null
  const body = (await res.json().catch(() => null)) as { sources?: BlogSource[]; error?: string } | null
  if (!res.ok || !body || !Array.isArray(body.sources)) throw new PublishedPostsRequestError(body?.error || `저장한 블로그를 읽지 못했습니다 (HTTP ${res.status})`)
  return body.sources
}

/** 저장한 블로그를 통째로 저장한다(더하기 · 빼기 모두). 서버가 홈 주소로 맞춘 목록을 돌려준다. 실패하면 이유와 함께 throw한다. */
export async function saveBlogSources(urls: string[]): Promise<BlogSource[]> {
  const body = await postsRequest<{ sources: BlogSource[] }>('/api/blog-sources', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sources: urls }),
  })
  return body.sources
}

/** 저장한 블로그 하나의 새 글(고객 브랜드 원장에 아직 없는 글 주소). signal로 멈춘다. */
export function listImportBlogPosts(source: string, signal?: AbortSignal): Promise<BlogListResult> {
  return postsRequest<BlogListResult>('/api/post-import/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
    signal,
  })
}

/** 글 주소 하나를 읽어 앱 글 후보와 원장 기록을 받는다(페이지를 읽지 못하면 ok:false · 이유). signal로 멈춘다. */
export function readImportPost(url: string, signal?: AbortSignal): Promise<PostImportRead> {
  return postsRequest<PostImportRead>('/api/post-import/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
  })
}

/**
 * 사람이 확인한 줄을 적는다 — 앱 글은 원장에, 앱 밖 글은 고른 브랜드들의 앱 밖 글 목록에, 무시는 앱 전체 무시 목록에. 줄마다 결과(새로 적음 ·
 * 이미 있던 기록 · 걸림과 이유 — 앱 밖 글은 브랜드마다)가 줄 순서대로 온다. warnings는 적은 뒤의 일(등록한 주소의 무시 풀기)이 실패한 것.
 * 요청 자체가 실패하면 throw한다.
 */
export async function commitPostImport(items: CommitItem[]): Promise<{ results: CommitResult[]; warnings: string[] }> {
  const body = await postsRequest<{ results: CommitResult[]; warnings?: string[] }>('/api/post-import/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  })
  return { results: body.results, warnings: body.warnings ?? [] }
}

/** 「무시한 글 보기」 — 앱 전체 무시 목록(최근 것부터)과 상한. 목록이 깨졌으면 서버가 준 이유와 함께 throw한다(빈 목록으로 보이지 않게). */
export function loadIgnoredPosts(): Promise<IgnoredList> {
  return postsRequest<IgnoredList>('/api/post-import/ignored')
}

/** 「되돌리기」 — 이 주소들의 무시를 푼다(다음 새 글 찾기에 다시 나온다). 푼 줄 수와 남은 목록. 실패하면 이유와 함께 throw한다. */
export function unignorePosts(urls: string[]): Promise<UnignoreResult> {
  return postsRequest<UnignoreResult>('/api/post-import/unignore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls }),
  })
}

/**
 * 앱 밖 글 한 줄 고치기(server/externalPosts.ts) — 올린 날(null이면 모름) · 빼기(잘못 적음 · 글을 내림) · 되살리기(잘못 적음으로 뺀 줄만). 그
 * 브랜드 줄에만 적용된다. 실패하면 서버가 준 이유와 함께 throw한다.
 */
export async function patchExternalPost(
  tenantId: string,
  postId: string,
  patch: { publishedOn: string | null } | { remove: ExternalRemovedReason } | { restore: true },
): Promise<{ post: ExternalPostView; posts: ExternalPostView[] }> {
  return postsRequest(`/api/external-posts/${encodeURIComponent(tenantId)}/${encodeURIComponent(postId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

/** 실패하면 null. 화면은 이전 상태를 되돌리고 사용자에게 알린다(조용히 삼키지 않는다). */
export async function saveActionState(
  tenantId: string,
  actionId: string,
  status: ActionStatus,
  markedWeek?: string,
): Promise<ActionStateMap | null> {
  try {
    const res = await fetch(`/api/action-states/${encodeURIComponent(tenantId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionId, status, markedWeek }),
    })
    if (!res.ok) return null
    return (await res.json()) as ActionStateMap
  } catch {
    return null
  }
}

/**
 * CI 측정 결과 동기화 — 데스크톱 전용. GET은 가능 여부(토큰·repo), POST는 실제 동기화.
 * null은 라우트가 없는 환경(웹)이다 — 화면은 이 경우 섹션 자체를 숨긴다.
 */
export interface CiSyncSummary {
  enabled: boolean
  repo: string
  cardsAdded: number
  analysesAdded: number
  banksAdded: number
  ranksUpdated: number
  skippedExisting: number
  tenantsTouched: string[]
}
export async function loadCiSyncStatus(): Promise<{ enabled: boolean; repo: string } | null> {
  return getJson<{ enabled: boolean; repo: string }>('/api/ci-sync')
}
/** 실패하면 throw — 동기화가 조용히 "0건"으로 끝나면 사용자가 성공으로 읽는다. */
export async function runCiSync(): Promise<CiSyncSummary> {
  const res = await fetch('/api/ci-sync', { method: 'POST' })
  const body = (await res.json().catch(() => ({}))) as CiSyncSummary & { error?: string }
  if (!res.ok) throw new Error(body.error || `동기화 실패 (HTTP ${res.status})`)
  return body
}

/**
 * 질문 은행 구매 여정 단계 보정 — stage가 없는 문항만 판정 엔진이 매긴다(데스크톱·로컬 전용).
 * 실패하면 throw. 조용히 0건으로 끝나면 사용자가 성공으로 읽는다.
 */
export async function tagQuestionBankStages(
  tenantId: string,
  version?: string,
): Promise<{ total: number; taggedBefore: number; taggedAfter: number }> {
  const q = version ? `?version=${encodeURIComponent(version)}` : ''
  const res = await fetch(`/api/question-bank/${encodeURIComponent(tenantId)}/tag-stages${q}`, { method: 'POST' })
  const body = (await res.json().catch(() => ({}))) as { total: number; taggedBefore: number; taggedAfter: number; error?: string }
  if (!res.ok) throw new Error(body.error || `단계 매기기 실패 (HTTP ${res.status})`)
  return body
}

/**
 * 질문 은행 콘텐츠 주제 배정 — topic이 없는 문항만 판정 엔진이 매긴다(데스크톱·로컬 전용).
 * 이미 있는 주제는 재사용하게 서버가 프롬프트에 넣는다 — 주차마다 이름이 바뀌면 추이를 못 본다.
 */
export async function tagQuestionBankTopics(
  tenantId: string,
  version?: string,
): Promise<{ total: number; taggedBefore: number; taggedAfter: number; brandTopicsDropped: number; topics: string[] }> {
  const q = version ? `?version=${encodeURIComponent(version)}` : ''
  const res = await fetch(`/api/question-bank/${encodeURIComponent(tenantId)}/tag-topics${q}`, { method: 'POST' })
  const body = (await res.json().catch(() => ({}))) as {
    total: number
    taggedBefore: number
    taggedAfter: number
    brandTopicsDropped: number
    topics: string[]
    error?: string
  }
  if (!res.ok) throw new Error(body.error || `주제 매기기 실패 (HTTP ${res.status})`)
  return body
}

/** 콘텐츠 브리프(데스크톱·로컬 전용). null = 라우트 없는 환경(웹) → 화면은 버튼을 숨긴다. */
export type { ContentBrief } from '../prompts/b9b-content-brief'
export interface StoredBrief {
  actionId: string
  generatedAt: string
  brief: import('../prompts/b9b-content-brief').ContentBrief
  /** 설계에 쓴 질문별 근거(데스크톱 앱만) — 근거 없이 만든 브리프 · 예전 기록에는 없다. */
  hints?: import('./briefHints').BriefHint[]
  reused?: boolean
}
export async function loadContentBriefs(tenantId: string): Promise<Record<string, StoredBrief> | null> {
  return getJson<Record<string, StoredBrief>>(`/api/content-brief/${encodeURIComponent(tenantId)}`)
}
/**
 * 브리프 요청. angle · avoid는 추가 글만 보낸다(src/lib/draftGaps.ts briefInputOf) — 없으면 서버 프롬프트가 예전과 같다.
 * 상한을 넘는 값은 서버가 자른다(src/prompts/b9b-content-brief.ts briefFocusOf).
 */
export interface ContentBriefInput {
  actionId: string
  kind: 'listing' | 'content'
  title: string
  targetDomain?: string
  questionTexts: string[]
  evidence: string
  angle?: string
  avoid?: import('../prompts/b9b-content-brief').BriefAvoid
}
/** 실패하면 throw — 브리프가 조용히 비면 사용자가 "없는 게 정상"으로 읽는다. */
export async function generateContentBrief(
  tenantId: string,
  input: ContentBriefInput,
  force = false,
): Promise<StoredBrief> {
  const res = await fetch(`/api/content-brief/${encodeURIComponent(tenantId)}${force ? '?force=1' : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const body = (await res.json().catch(() => ({}))) as StoredBrief & { error?: string }
  if (!res.ok) throw new Error(body.error || `브리프 생성 실패 (HTTP ${res.status})`)
  return body
}

/**
 * 콘텐츠 초안(데스크톱·로컬 전용) — 브리프에서 한 걸음.
 * 사실이 없는 자리는 문장을 짓지 않고 gap으로 비워 온다. null = 라우트 없는 환경(웹).
 */
export type { ContentDraft, DraftBlock, DraftSection } from '../prompts/b9c-content-draft'
export interface StoredDraft {
  actionId: string
  generatedAt: string
  draft: import('../prompts/b9c-content-draft').ContentDraft
  reused?: boolean
  /** 사람이 고친 마크다운. 있으면 화면·내보내기가 이것을 쓴다. */
  editedMarkdown?: string
  editedAt?: string
  /** 고친 글의 사실 가드 경고. 저장을 막지는 않는다. */
  editWarnings?: string[]
  /** 화면에서 채운 빈칸 기록 — 키 `절:블록`. 내보내기는 src/lib/draftGaps.ts로 반영한다. */
  gapFills?: Record<string, GapFill>
  /** 실측 사례 — 사람이 원문과 대조해 확인하면 발행본에 붙는다(src/lib/answerEvidence.ts). */
  evidence?: AnswerEvidence
  /** 사람이 고른 홈페이지 사진 — 본문에는 넣지 않고 내보낼 때만 사진 자리에 넣는다(src/lib/articlePhotos.ts). */
  photos?: import('./articlePhotos').PhotoPick[]
  /** 사람이 사진을 뺀 자리와 뺀 사진 주소 — 자동 채우기가 다시 채우지 않는다(server/contentDraft.ts와 같다). */
  photoCleared?: import('./articlePhotos').ClearedPhotoPlace[]
}
/** 빈칸 하나의 처리 — 확인한 값, 뺌, 또는 페이지에서 찾아 둔 후보(확인 전). server/contentDraft.ts와 같다. */
export interface GapFill {
  value?: string
  omit?: boolean
  suggested?: string
  sourceUrl?: string
}
export async function loadContentDrafts(tenantId: string): Promise<Record<string, StoredDraft> | null> {
  return getJson<Record<string, StoredDraft>>(`/api/content-draft/${encodeURIComponent(tenantId)}`)
}
/** 실패하면 throw. 브리프가 없으면 409와 함께 그 사실을 알려준다. */
export async function generateContentDraft(
  tenantId: string,
  /** format 'article' = 블로그 긴 글 형식(src/prompts/b9c-content-draft.ts). 없으면 옛 형식. */
  input: { actionId: string; targetDomain?: string; format?: 'article' },
  force = false,
): Promise<StoredDraft> {
  const res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}${force ? '?force=1' : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const body = (await res.json().catch(() => ({}))) as StoredDraft & { error?: string }
  if (!res.ok) throw new Error(body.error || `초안 생성 실패 (HTTP ${res.status})`)
  return body
}

/**
 * 글의 실측 사례 — build(이 글의 질문으로 찾기) · confirm(원문과 맞음) · include · exclude(발행본에 넣기) · clear.
 * 판정 호출이 없다. 실패하면 이유를 담아 throw.
 */
export async function updateDraftEvidence(
  tenantId: string,
  body: { actionId: string; op: 'build' | 'confirm' | 'include' | 'exclude' | 'clear'; questionIds?: string[]; weekOf?: string },
): Promise<StoredDraft> {
  const res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}/evidence`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as StoredDraft & { error?: string }
  if (!res.ok) throw new Error(data.error || `실측 사례 저장 실패 (HTTP ${res.status})`)
  return data
}

/** 브랜드별 발행 설정(src/lib/publishSettings.ts). 라우트가 없는 환경(웹)이면 null. */
export async function loadPublishSettings(tenantId: string): Promise<PublishSettings | null> {
  return getJson<PublishSettings>(`/api/tenants/${encodeURIComponent(tenantId)}/publish-settings`)
}
/** 실패하면 이유를 담아 throw. */
export async function savePublishSettings(tenantId: string, settings: PublishSettings): Promise<PublishSettings> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/publish-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  const body = (await res.json().catch(() => ({}))) as PublishSettings & { error?: string }
  if (!res.ok) throw new Error(body.error || `발행 설정 저장 실패 (HTTP ${res.status})`)
  return body
}

/** 고른 홈페이지 사진 한 장의 파일(「사진 N장 받기」) — 서버가 그 자리에 고른 사진만 받아 준다. 실패하면 throw. */
export async function fetchDraftPhotoFile(
  tenantId: string,
  q: { actionId: string; generatedAt: string; place: PhotoPlace },
): Promise<Blob> {
  const params = new URLSearchParams({
    actionId: q.actionId,
    generatedAt: q.generatedAt,
    slot: q.place.slot,
    nth: String(q.place.nth),
    heading: q.place.heading,
  })
  const res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}/photo-file?${params.toString()}`)
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `사진을 받지 못했습니다 (HTTP ${res.status})`)
  }
  return res.blob()
}

/**
 * 이 브랜드의 홈페이지 사진을 글에 써도 된다는 확인(한 번) — 확인 시각은 서버가 찍는다. 의료 업종은 medical까지. public이면 공공 사진
 * (공공누리 제1유형) 사용 확인(photoRights.publicAt) — 홈페이지 사진 확인이 먼저 있어야 한다.
 */
export async function savePhotoRights(tenantId: string, opts: { medical?: boolean; public?: boolean } = {}): Promise<PublishSettings> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/photo-rights`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts.public ? { public: true } : opts.medical ? { medical: true } : {}),
  })
  const body = (await res.json().catch(() => ({}))) as PublishSettings & { error?: string }
  if (!res.ok) throw new Error(body.error || `사진 사용 확인 저장 실패 (HTTP ${res.status})`)
  // 같은 화면에서 발행 설정을 먼저 읽어 둔 곳(콘텐츠 생성의 올리기 목록)이 새 확인을 쓰게 알린다 — 낡은 설정이면 고른 사진을 뺀다.
  // (이 파일은 서버 타입 검사에도 들어간다 — DOM 타입이 없어 window 대신 globalThis로 부른다.)
  const target = globalThis as { dispatchEvent?: (event: Event) => boolean }
  target.dispatchEvent?.(new CustomEvent<PhotoRightsChange>(PHOTO_RIGHTS_EVENT, { detail: { tenantId, settings: body } }))
  return body
}

/** 사진 사용 확인이 바뀌었다(savePhotoRights) — 화면 안에서만 도는 알림. */
export const PHOTO_RIGHTS_EVENT = 'brand-aeo:photo-rights'
export interface PhotoRightsChange {
  tenantId: string
  settings: PublishSettings
}

/**
 * 추가 글 정의(server/extraArticles.ts · src/lib/extraArticles.ts) — 데스크톱·로컬 전용. **null은 "이 환경에는 추가 글 기능이 없다"
 * (웹 — 라우트 404)**는 뜻이라 화면은 칸을 숨기고 오류 문구를 띄우지 않는다. 그 밖의 실패는 이유와 함께 throw한다. corrupt면 파일이
 * 깨져 빈 목록으로 읽었고 서버가 쓰기를 거절한다. 뺀 글(removedAt)도 함께 온다.
 */
export async function loadExtraArticles(tenantId: string): Promise<{ articles: ExtraArticle[]; corrupt: boolean } | null> {
  let res: Response
  try {
    res = await fetch(`/api/extra-articles/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as { articles?: unknown; corrupt?: unknown; error?: string } | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.articles)) throw new Error(body?.error || `추가 글을 읽지 못했습니다 (HTTP ${res.status})`)
  return { articles: normalizeExtraArticles(body.articles), corrupt: body.corrupt === true }
}

/**
 * 작성자 배정(server/probePlanStore.ts · src/lib/probePlan.ts) — 데스크톱·로컬 전용. **null은 "이 환경에는 배정 기능이 없다"(웹 —
 * 라우트 404)**는 뜻이라 화면은 배정 파일이 없을 때와 똑같이 그린다. 그 밖의 실패는 이유와 함께 throw한다. 파일이 없으면 plan null ·
 * corrupt false, 깨졌으면 plan null · corrupt true(서버가 글 만들기를 막는다). 받은 plan도 다시 검사해 틀리면 깨진 것으로 본다.
 */
export async function loadProbePlan(tenantId: string): Promise<{ plan: WriterPlan | null; corrupt: boolean } | null> {
  let res: Response
  try {
    res = await fetch(`/api/probe-plan/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as { plan?: unknown; corrupt?: unknown; error?: string } | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || typeof body !== 'object' || !('plan' in body)) throw new Error(body?.error || `작성자 배정을 읽지 못했습니다 (HTTP ${res.status})`)
  if (body.corrupt === true || body.plan === null) return { plan: null, corrupt: body.corrupt === true }
  const parsed = parseWriterPlan(body.plan)
  return parsed.plan ? { plan: parsed.plan, corrupt: false } : { plan: null, corrupt: true }
}

/** 추가 글을 만들 때 보내는 값 — id는 고른 질문으로 여기서 짓는다(서버가 다시 맞춰 본다). questionTexts는 questionIds와 같은 순서. */
export interface NewExtraArticleInput {
  name: string
  angle?: string
  bankVersion: string
  questionIds: string[]
  questionTexts: string[]
  createdWeek?: string
}

/** 저장 결과 — 성공하면 서버가 돌려준 목록 전체(뺀 글 포함), 실패하면 서버가 준 이유(409 다른 글이 맡은 질문 · 10편 상한 등). */
export type ExtraArticleSaveResult = { ok: true; article: ExtraArticle; articles: ExtraArticle[] } | { ok: false; error: string }

async function extraArticlesRequest(tenantId: string, method: 'POST' | 'PATCH', payload: unknown, failure: string): Promise<ExtraArticleSaveResult> {
  let res: Response
  try {
    res = await fetch(`/api/extra-articles/${encodeURIComponent(tenantId)}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    return { ok: false, error: `앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}` }
  }
  const body = (await res.json().catch(() => null)) as { article?: unknown; articles?: unknown; error?: string } | null
  if (!res.ok || !body || !Array.isArray(body.articles)) return { ok: false, error: body?.error || `${failure} (HTTP ${res.status})` }
  const articles = normalizeExtraArticles(body.articles)
  const article = normalizeExtraArticles([body.article])[0]
  if (!article) return { ok: false, error: `${failure} — 서버 응답의 모양이 맞지 않습니다.` }
  return { ok: true, article, articles }
}

export function createExtraArticle(tenantId: string, input: NewExtraArticleInput): Promise<ExtraArticleSaveResult> {
  return extraArticlesRequest(tenantId, 'POST', { ...input, id: topicArticleId(input.questionIds) }, '추가 글을 만들지 못했습니다')
}

/** 이름 · 각도 고치기(각도 ''는 지우기), removed true면 목록에서 빼기 · false면 되살리기. */
export function updateExtraArticle(
  tenantId: string,
  patch: { id: string; name?: string; angle?: string; removed?: boolean },
): Promise<ExtraArticleSaveResult> {
  return extraArticlesRequest(tenantId, 'PATCH', patch, '추가 글을 고치지 못했습니다')
}

/** 사람이 고친 초안을 저장한다. 실패하면 throw — 조용히 삼키면 고친 글이 사라진 줄 모른다. */
export async function saveContentDraft(
  tenantId: string,
  actionId: string,
  markdown: string,
): Promise<StoredDraft> {
  const res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actionId, markdown }),
  })
  const body = (await res.json().catch(() => ({}))) as StoredDraft & { error?: string }
  if (!res.ok) throw new Error(body.error || `초안 저장 실패 (HTTP ${res.status})`)
  return body
}

/** 채널 다듬기 결과 — server/channelAdapt.ts와 같은 모양. 콘텐츠 항목 → 채널 항목. */
export interface ChannelAdaptation {
  contentActionId: string
  channelActionId: string
  channelDomain: string
  style: import('../prompts/b9d-channel-adapt').ChannelStyle
  title: string
  markdown: string
  generatedAt: string
  sourceKey: string
  notes?: string[]
  /** 제목이 사실 대조를 거쳤나(server/channelAdapt.ts) — 아니면 「제목 복사」가 다듬은 제목을 쓰지 않는다. */
  titleChecked?: boolean
}
export type ChannelAdaptationMap = Record<string, Record<string, ChannelAdaptation>>
/** null = 라우트 없는 환경(웹). */
export async function loadChannelAdaptations(tenantId: string): Promise<ChannelAdaptationMap | null> {
  return getJson<ChannelAdaptationMap>(`/api/channel-adapt/${encodeURIComponent(tenantId)}`)
}
/** 판정 1~2회. 실패하면 throw. */
export async function adaptForChannel(
  tenantId: string,
  /** format 'article' — 원문이 블로그 글 형식이면 블로그 채널에서 구조 · 서식을 지킨다(b9d-channel-adapt). */
  input: { contentActionId: string; channelActionId: string; channelDomain: string; channelBadge: string; sourceMarkdown: string; format?: 'article' },
): Promise<ChannelAdaptation> {
  const res = await fetch(`/api/channel-adapt/${encodeURIComponent(tenantId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const body = (await res.json().catch(() => ({}))) as ChannelAdaptation & { error?: string }
  if (!res.ok) throw new Error(body.error || `채널 다듬기 실패 (HTTP ${res.status})`)
  return body
}

/** 브랜드 현황 — server/portfolio.ts와 같은 모양. 상태: 이번 주 완료·측정 오래됨·질문지 다름·기록 없음·경쟁사 미측정·측정 전. */
export type PortfolioStatus = 'done' | 'stale' | 'diff' | 'unknown' | 'alone' | 'none'
export interface PortfolioRow {
  tenantId: string
  brandName: string
  industry: string
  region: string
  competitors: number
  status: PortfolioStatus
  weekOf: string | null
  score: number | null
  rank: number | null
  totalTenants: number | null
  tied: boolean
  /** 직전 측정과 같은 조건일 때만 점수 변화. */
  delta: number | null
  /** 직전 측정과 견줄 수 없을 때 이유 한 구절 — 「질문지 바뀜」 · 「수집 모델 기록 없음」(뒤에 「바뀜」을 덧붙이지 않는다). */
  changeReason: string | null
  /** delta · changeReason이 가리키는 직전 측정 주차 — 2주 이상 떨어졌으면 「전주」 대신 「직전 측정(Wxx)」. */
  previousWeekOf: string | null
  /** 마지막 측정이 이번 주에서 몇 주 전인가(이번 주 0, 측정 전 null). 옛 서버 응답에는 없다. */
  ageWeeks?: number | null
  /** changeReason을 조건별로(바뀜 · 기록 없음). 견줄 수 있거나 앞 측정이 없으면 null. 옛 서버 응답에는 없다. */
  changeDims?: { changed: ConditionChange[]; unknown: ConditionChange[] } | null
  /**
   * 다음 측정에서 함께 잴 경쟁사 수(측정과 같은 계산). 경쟁사를 함께 재지 않는 브랜드면 null.
   * blocked 중 collision은 다른 업종 브랜드와 ID가 겹친 곳, 나머지는 중복(옛 서버 응답에는 collision이 없다).
   */
  competitorPlan: { measured: number; cap: number; waiting: number; blocked: number; collision?: number } | null
  /** 경쟁사 편집을 저장했고 아직 다시 재지 않았다. */
  competitorEdit: { savedAt: string; summary: string } | null
  /** 기본 정보(업종 · 지역 · 시장 범위)를 바꿨고 아직 새 설정으로 재지 않았다 — 「기본 정보 바뀜 · 다음 측정 대기」. */
  profileEdit: { savedAt: string; summary: string } | null
}
/** null = 라우트 없는 환경(웹). 데스크톱 앱 전용 — 판정 호출 없이 저장된 기록만 읽는다. */
/** 코호트 미니 리더보드의 한 줄 — server/portfolio.ts CohortMember와 같은 모양. */
export interface CohortMember {
  tenantId: string
  brandName: string
  score: number
  rank: number
  tied: boolean
  mentionRate: number
  brandOwnedCitationRate: number
  competitor: boolean
  /** 고객 브랜드인데 그 뒤 주차에 다시 쟀으면 그 주차(이 코호트는 지난 기록). */
  laterWeek: string | null
  /** 이 주에 재지 않아 같은 조건의 앞 주 기록을 이어 쓴 곳 — 그 기록의 주차(src/lib/cohortBaseline.ts). 그 주에 쟀으면 null. */
  basisWeekOf: string | null
}
export interface PortfolioCohort {
  industry: string
  region: string
  weekOf: string
  members: CohortMember[]
}
export interface Portfolio {
  currentWeek: string
  rows: PortfolioRow[]
  cohorts: PortfolioCohort[]
}

export async function loadPortfolio(): Promise<Portfolio | null> {
  return getJson<Portfolio>('/api/portfolio')
}

/** 경쟁사 편집 서랍 — server/competitorEditor.ts CompetitorEditorState와 같은 모양. */
export type CompetitorPlanStatus = 'measured' | 'waiting' | 'collision' | 'duplicate' | 'unnamed'
export interface EditorCompetitorRow {
  index: number
  name: string
  aliases: string[]
  domains: string[]
  draftId: string | null
  status: CompetitorPlanStatus
  takesSlot: boolean
  targetTenantId: string | null
  otherRegion: boolean
  existingCustomer: boolean
  collidesWith: { tenantId: string; brandName: string; industry: string; region: string } | null
  /** id가 겹친 다른 업종 브랜드 — 그 브랜드 대신 별도 id(targetTenantId)로 따로 잰다. */
  separateFrom: { tenantId: string; brandName: string; industry: string; region: string } | null
  deleted: boolean
  deletedOtherIndustry: { brandName: string; industry: string } | null
  cohortWeeks: number
  cohortFirstWeekOf: string | null
  /** 지난 기록에서 뺀 범위(코호트 제외 목록). */
  excluded: ExcludedRange[]
  /** 이 경쟁사를 함께 재는 다른 고객 브랜드 — 있으면 지난 기록에서 뺄 수 없다. */
  measuredByOthers: string[]
  latest: { weekOf: string; score: number; mentionRate: number; brandOwnedCitationRate: number } | null
  questionIds: string[]
  /** 「업종 다름」 판정 — 모르면 null(server/competitorEditor.ts IndustryMark). */
  industry: IndustryMark | null
}
export interface IndustryMark {
  verdict: 'same' | 'different'
  looksLike: string | null
  by: 'ai' | 'person'
}
/** 「브랜드 질문 모두 새로 쓰기」 — server/competitorEditor.ts RewriteAllPlan과 같은 모양. */
export interface RewriteAllPlan {
  available: boolean
  reason: string | null
  fromVersion: string
  toVersion: string
  size: number
  brandCount: number
  key: string
}
/** 업종 확인 · 표시의 응답 — verdict null이면 모른다(칩 없음). error는 확인하지 못한 이유. */
export interface IndustryResult {
  name: string
  verdict: 'same' | 'different' | null
  looksLike: string | null
  reason: string | null
  by: 'ai' | 'person' | null
  error?: string
}
/** 코호트 제외 목록에 든 범위 — fromWeek가 없으면 처음부터. */
export interface ExcludedRange {
  id: string
  fromWeek?: string
  untilWeek: string
}
export interface RankLite {
  position: number
  totalTenants: number
  tiedCount: number
}
/** 「지난 기록에서도 빼기」 · 「다시 세기」 미리보기 — server/competitorEditor.ts ExclusionPreview와 같은 모양. */
export interface ExclusionPreview {
  items: { tenantId: string; brandName: string; action: 'exclude' | 'restore'; fromWeek?: string; untilWeek: string; firstWeek: string; weeks: number }[]
  weeks: { weekOf: string; before: RankLite | null; after: RankLite }[]
  locked: { tenantId: string; brandName: string; by: string[] }[]
  otherCustomers: { brandName: string; weeks: number }[]
  cardsRewritten: number
  key: string
}
/** 지난 기록 바꾸기 — 뺄 경쟁사(onlyWeek면 그 주만)와 다시 셀 경쟁사. */
export interface PastOutInput {
  add: { tenantId: string; onlyWeek?: string }[]
  restore: string[]
}
export interface CompetitorEntry {
  name: string
  aliases: string[]
  domains: string[]
}
export interface EditorPastCompetitor {
  tenantId: string
  brandName: string
  aliases: string[]
  domains: string[]
  weeks: number
  firstWeekOf: string
  lastWeekOf: string
  lastScore: number
  /** 지금 코호트에 있는 이 경쟁사 카드 전체 — 「지난 기록에서도 빼기」가 빼는 범위. 0이면 옛 코호트 기록뿐이다. */
  cohortWeeks: number
  cohortFirstWeekOf: string | null
  cohortLastWeekOf: string | null
  excluded: ExcludedRange[]
}
export interface CompetitorEditorState {
  tenantId: string
  brandName: string
  industry: string
  region: string
  cap: number
  measuredCount: number
  waitingCount: number
  blockedCount: number
  baseline: { weekOf: string; score: number; rank: number; totalTenants: number; tied: boolean } | null
  competitors: CompetitorEntry[]
  rows: EditorCompetitorRow[]
  past: EditorPastCompetitor[]
  /** continues: 예전 경쟁사를 다시 넣으면 같은 id로 지난 기록을 잇는가. */
  suggestions: (CompetitorEntry & { source: 'past' | 'cohort' | 'answers'; note: string; continues?: boolean })[]
  questionBank: {
    version: string
    exists: boolean
    measuredVersion: string | null
    sharedCount: number
    /** 브랜드 질문 수 — 공통 질문과 실증 질문은 세지 않는다. */
    brandCount: number
    /** 같은 판에 덧붙인 실증 질문 수 — 「모두 새로 쓰기」는 새 판을 만들어 이 질문들이 사라진다. */
    probeCount: number
    /** 경쟁사를 바꾸며 고쳐 만든 질문지면 그 출처. */
    derived: { from: string; replaced: number; removed: number } | null
    /** 「브랜드 질문 모두 새로 쓰기」 — 목록 그대로 질문지만 새로 쓰는 저장(서랍 바닥 줄). */
    rewriteAll: RewriteAllPlan
  }
  edit: {
    active: boolean
    stale: boolean
    savedAt: string | null
    summary: string | null
    undoAvailable: boolean
    repoCompetitors: CompetitorEntry[]
  }
  measuring: boolean
}
/** 바꾼 목록 미리 계산 — server/competitorEditor.ts EditPlan과 같은 모양. */
export interface CompetitorEditPlan {
  cap: number
  measuredCount: number
  waitingCount: number
  blockedCount: number
  rows: EditorCompetitorRow[]
  competitors: CompetitorEntry[]
  droppedHosts: string[]
  leaving: { name: string; tenantId: string | null; questionIds: string[]; thisWeek: boolean }[]
  notes: string[]
  errors: string[]
  unchanged: boolean
  measuring: boolean
  exclusion: ExclusionPreview | null
  questions: QuestionHandoffPlan
  /** 「브랜드 질문 모두 새로 쓰기」 — 고르면 저장할 때 버전만 올리고 다음 측정이 새로 쓴다. */
  rewriteAll: RewriteAllPlan
  /** 저장한 뒤 함께 재는데 비교 질문이 없는 곳(빠지는 질문 빼고 넘겨받는 질문 더해 · 업종 다름 제외). */
  noQuestion: string[]
  /** 「질문지 그대로 두기」로 저장하면 비교 질문이 없는 곳(지금 질문만). */
  noQuestionKept: string[]
}

/** 질문 넘겨받기 — server/questionHandoff.ts QuestionPlan과 같은 모양. */
export interface QuestionHandoffItem {
  fromId: string
  toId: string | null
  action: 'rewrite' | 'remove'
  source: { text: string; topic?: string; category: string; stage?: 'learn' | 'consider' | 'decide' }
  swaps: { from: CompetitorEntry; to: CompetitorEntry | null; via: 'hint' | 'promoted' | 'existing' | null }[]
  keep: CompetitorEntry[]
  expectedIndexes: number[]
  topicNeedsRewrite: boolean
  reason: 'hint' | 'promoted' | 'existing' | 'noReceiver'
}
export interface QuestionHandoffPlan {
  /** derive만 새 질문지를 만든다. same: 그대로 · repo: 저장소 질문지로 돌아감 · fresh: 다음 측정이 새로 만든다. */
  mode: 'same' | 'derive' | 'repo' | 'fresh'
  fromVersion: string
  toVersion: string
  sizeBefore: number
  sizeAfter: number
  items: QuestionHandoffItem[]
  receivers: { name: string; ids: string[] }[]
  unreceived: {
    name: string
    questionIds: string[]
    reason: 'noReceiver' | 'receiverHasOwn' | 'otherIndustry'
    own?: { name: string; questionIds: string[] }
    /** 「업종 다름」만 아니었으면 받을 수 있던 곳 — 이유가 receiverHasOwn이어도 싣는다. */
    other?: string[]
  }[]
  key: string
}
/** 넘겨받기 힌트 — from 자리를 to가 대신했다(이름). */
export interface HandoffHint {
  from: string
  to: string
}
/** 고쳐 쓴 비교 질문 — server/competitorRewrite.ts RewriteResult와 같은 모양. */
export interface QuestionRewriteResult {
  key: string
  drafts: { fromId: string; toId: string; text: string; topic?: string; attempts: number }[]
  failed: { fromId: string; reasons: string[] }[]
  ms: number
  engine?: string
}

/** 경쟁사 편집 서랍의 처음 상태 — 데스크톱 앱 전용(Express 라우트). 실패하면 throw한다. */
export async function loadCompetitorEditor(tenantId: string): Promise<CompetitorEditorState> {
  return competitorRequest(tenantId, '', 'GET', undefined, '경쟁사 목록을 불러오지 못했습니다')
}

async function competitorRequest<T>(tenantId: string, sub: string, method: string, body: unknown, failure: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/competitors${sub}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  })
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok || !json) throw new Error(json?.error || `${failure} (HTTP ${res.status})`)
  return json
}

/**
 * 바꾼 목록을 미리 계산한다 — 저장하지 않는다. 입력이 잘못되면 throw(서버 메시지). pastOut이 있으면 「지난 기록에서도 빼기」 ·
 * 「다시 세기」의 주차별 순위도 계산한다(exclusion).
 */
export function planCompetitorEdit(
  tenantId: string,
  competitors: CompetitorEntry[],
  pastOut?: PastOutInput | null,
  handoff: HandoffHint[] = [],
): Promise<CompetitorEditPlan> {
  return competitorRequest(
    tenantId,
    '/plan',
    'POST',
    { competitors, ...(pastOut ? { pastOut } : {}), ...(handoff.length ? { handoff } : {}) },
    '바꾼 목록을 계산하지 못했습니다',
  )
}

/**
 * 넘겨받은 비교 질문을 판정 엔진으로 고쳐 쓴다(미리보기 — 저장하지 않는다). key는 미리 계산한 계획의 것이다. fresh면 저장해 둔
 * 결과를 쓰지 않고 다르게 다시 쓴다. 한 문항에 최대 90초씩 걸릴 수 있어 3분에서 끊는다.
 */
export function draftCompetitorQuestions(
  tenantId: string,
  competitors: CompetitorEntry[],
  handoff: HandoffHint[],
  key: string,
  fresh = false,
): Promise<QuestionRewriteResult> {
  return competitorRequest(
    tenantId,
    '/questions',
    'POST',
    { competitors, key, ...(handoff.length ? { handoff } : {}), ...(fresh ? { fresh } : {}) },
    '비교 질문을 고쳐 쓰지 못했습니다',
    AbortSignal.timeout(180_000),
  )
}

/**
 * 저장 — 다음 측정부터 이 목록으로 잰다. 측정 중이면 throw. 지난 기록을 바꾸면 미리 본 결과의 previewKey를 함께 보낸다 — 그사이
 * 순위가 바뀌었으면 throw(409). 넘겨받은 질문이 있으면 고쳐 쓴 문장(미리 본 그대로)을 questions로 보낸다.
 */
export function saveCompetitorEdit(
  tenantId: string,
  competitors: CompetitorEntry[],
  summary: string,
  past?: { pastOut: PastOutInput; previewKey: string } | null,
  extra: {
    handoff?: HandoffHint[]
    /** mode: derive(기본) · all(브랜드 질문 모두 새로 쓰기) · keep(질문지 그대로 두기). drafts는 derive일 때만. */
    questions?: { mode?: 'derive' | 'all' | 'keep'; key: string; drafts?: { fromId: string; text: string; topic?: string }[] }
  } = {},
): Promise<CompetitorEditorState> {
  return competitorRequest(
    tenantId,
    '',
    'PUT',
    { competitors, summary, ...(past ?? {}), ...(extra.handoff?.length ? { handoff: extra.handoff } : {}), ...(extra.questions ? { questions: extra.questions } : {}) },
    '경쟁사 목록을 저장하지 못했습니다',
  )
}

/**
 * 경쟁사 「업종 다름」 확인 — 추가하거나 새 이름으로 바꿀 때 부른다(데스크톱 전용, 검색이 붙은 판정 1회 · 이미 본 이름이면 바로 답함).
 * 확인하지 못하면 verdict null · error로 돌아온다. 그라운딩 호출이 30초까지 걸릴 수 있어 45초에서 끊는다.
 */
export function checkCompetitorIndustry(tenantId: string, entry: CompetitorEntry): Promise<IndustryResult> {
  return competitorRequest(tenantId, '/industry', 'POST', entry, '업종을 확인하지 못했습니다', AbortSignal.timeout(45_000))
}

/** 사람이 정한 업종 — same(「펜션 맞음」) · different(「업종 다름으로 표시」) · null(표시 지우기). 바로 저장된다. */
export function markCompetitorIndustry(tenantId: string, name: string, mark: 'same' | 'different' | null): Promise<IndustryResult> {
  return competitorRequest(tenantId, '/industry/mark', 'POST', { name, mark }, '업종 표시를 저장하지 못했습니다')
}

/** 마지막 저장 되돌리기 — 그 뒤 측정했으면 throw. */
export function undoCompetitorEdit(tenantId: string): Promise<CompetitorEditorState> {
  return competitorRequest(tenantId, '/undo', 'POST', {}, '되돌리지 못했습니다')
}

/** 앱에서 고친 목록을 버리고 저장소 설정을 따른다. */
export function resetCompetitorEdit(tenantId: string): Promise<CompetitorEditorState> {
  return competitorRequest(tenantId, '', 'DELETE', undefined, '저장소 설정으로 돌아가지 못했습니다')
}

/** 기본 정보 서랍 — 이 고객과 함께 재는 경쟁사 측정 브랜드(server/brandProfileEditor.ts ProfileCompetitor). */
export interface ProfileCompetitor {
  tenantId: string
  brandName: string
  industry: string
  region: string
  movable: boolean
  defaultMove: boolean
  reason: string | null
}

/** 기본 정보 서랍의 처음 상태(server/brandProfileEditor.ts ProfileEditorState). */
export interface ProfileEditorState {
  tenantId: string
  brandName: string
  aliases: string[]
  industry: string
  region: string
  marketScope: MarketScope
  buyer: string
  questionBankVersion: string
  editable: boolean
  reason: string | null
  measuring: boolean
  industries: string[]
  regions: string[]
  competitors: ProfileCompetitor[]
}

export interface ProfileInput {
  /** 없으면 그대로. */
  brandName?: string
  /** 없으면 그대로. */
  aliases?: string[]
  industry: string
  region: string
  marketScope: MarketScope
  buyer: string
  move: string[]
}

/** 기본 정보 미리 계산(server/brandProfileEditor.ts ProfilePlan). */
export interface ProfilePlan {
  key: string
  unchanged: boolean
  errors: string[]
  notes: string[]
  measuring: boolean
  to: {
    brandName: string
    aliases: string[]
    industry: string
    region: string
    marketScope: MarketScope
    buyer: string
    questionBankVersion: string
    cohortQuestionBank: string | null
  }
  bank: { from: string; to: string }
  cohortBank: { from: string | null; to: string | null; members: string[] }
  moving: { tenantId: string; brandName: string }[]
  thisWeek: string[]
  summary: string
}

export interface ProfileSaveResult {
  ok: true
  tenantId: string
  summary: string
  questionBankVersion: string
  moved: string[]
  backupDir: string
}

/** 기본 정보 서랍 요청 — 데스크톱 앱 전용(Express 라우트). 실패하면 throw한다. */
async function profileRequest<T>(tenantId: string, sub: string, method: string, body: unknown, failure: string): Promise<T> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/profile${sub}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok || !json) throw new Error(json?.error || `${failure} (HTTP ${res.status})`)
  return json
}

export function loadProfileEditor(tenantId: string): Promise<ProfileEditorState> {
  return profileRequest(tenantId, '', 'GET', undefined, '기본 정보를 불러오지 못했습니다')
}

export function planProfileEdit(tenantId: string, input: ProfileInput): Promise<ProfilePlan> {
  return profileRequest(tenantId, '/plan', 'POST', input, '바꿀 내용을 계산하지 못했습니다')
}

/** 저장 — 미리보기(previewKey)와 지금 계산이 다르면 서버가 409로 거절한다. */
export function saveProfileEdit(tenantId: string, input: ProfileInput, previewKey: string): Promise<ProfileSaveResult> {
  return profileRequest(tenantId, '', 'PUT', { input, previewKey }, '기본 정보를 저장하지 못했습니다')
}

/** 질문 설계 칸의 상태(server/questionProfileEditor.ts QuestionProfileState). */
export interface QuestionProfileState {
  tenantId: string
  brandName: string
  profile: QuestionProfile | null
  editable: boolean
  reason: string | null
  measuring: boolean
  bankVersion: string
  bankReady: boolean
  own: { questionId: string; text: string; topic: string | null; stage: string | null; focus: boolean; excluded: string | null }[]
  focusCount: number
  focusMin: number
}

export interface RegeneratePlan {
  key: string
  bankVersion: string
  nextVersion: string
  replacements: { questionId: string; from: string; to: { text: string; topic: string | null; stage: string | null; focus: boolean } }[]
  notes: string[]
}

async function questionProfileRequest<T>(tenantId: string, sub: string, method: string, body: unknown, failure: string): Promise<T> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/question-profile${sub}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok || !json) throw new Error(json?.error || `${failure} (HTTP ${res.status})`)
  return json
}

export function loadQuestionProfile(tenantId: string): Promise<QuestionProfileState> {
  return questionProfileRequest(tenantId, '', 'GET', undefined, '질문 설계를 불러오지 못했습니다')
}

/** 설계 정보만 저장 — 질문지는 그대로. 빈 값(null)이면 지운다. */
export function saveQuestionProfile(tenantId: string, profile: QuestionProfile | null): Promise<{ ok: true; profile: QuestionProfile | null }> {
  return questionProfileRequest(tenantId, '', 'PUT', { profile }, '질문 설계를 저장하지 못했습니다')
}

/** 고른 전용 질문의 새 문장 미리보기 — AI로 만든다(30초쯤). */
export function planQuestionRegenerate(tenantId: string, questionIds: string[]): Promise<RegeneratePlan> {
  return questionProfileRequest(tenantId, '/regenerate/plan', 'POST', { questionIds }, '새 질문을 만들지 못했습니다')
}

export function saveQuestionRegenerate(tenantId: string, key: string): Promise<{ ok: true; questionBankVersion: string; replaced: number; backupDir: string }> {
  return questionProfileRequest(tenantId, '/regenerate', 'PUT', { key }, '새 질문을 저장하지 못했습니다')
}

/** 자사 사이트 주소 칸의 처음 상태(server/ownedDomainsEditor.ts OwnedDomainsState). */
export interface OwnedDomainsState {
  tenantId: string
  brandName: string
  primary: string | null
  fixed: string[]
  extra: string[]
  editable: boolean
  reason: string | null
  measuring: boolean
}

export interface OwnedDomainsInput {
  extra: string[]
  applyPast: boolean
}

/** 지난 측정 적용 미리보기의 한 주(server/ownedDomainsEditor.ts PastWeekChange). */
export interface OwnedDomainsPastWeek {
  weekOf: string
  promoted: number
  rateBefore: number
  rateAfter: number
  scoreBefore: number
  scoreAfter: number
  ma4Before: number
  ma4After: number
  runs: number
  /** 그 주 회차 판정에서 자사로 바꿀 인용 수 — 회차에만 인용이 있을 수 있다. */
  runPromoted: number
}

export interface OwnedDomainsPlan {
  key: string
  unchanged: boolean
  extra: string[]
  added: string[]
  removed: string[]
  errors: string[]
  notes: string[]
  measuring: boolean
  applyPast: boolean
  past: { weeks: OwnedDomainsPastWeek[]; promoted: number; runPromoted: number; runs: number; skipped: string[]; cohortWeeks: number } | null
}

export interface OwnedDomainsSaveResult {
  ok: true
  tenantId: string
  extra: string[]
  applied: { weeks: number; runs: number; promoted: number; runPromoted: number; ranksUpdated: number } | null
  backupDir: string
}

/** 자사 사이트 주소 요청 — 데스크톱 앱 전용(Express 라우트). 실패하면 throw한다. */
async function ownedDomainsRequest<T>(tenantId: string, sub: string, method: string, body: unknown, failure: string): Promise<T> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/owned-domains${sub}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok || !json) throw new Error(json?.error || `${failure} (HTTP ${res.status})`)
  return json
}

export function loadOwnedDomains(tenantId: string): Promise<OwnedDomainsState> {
  return ownedDomainsRequest(tenantId, '', 'GET', undefined, '자사 사이트 주소를 불러오지 못했습니다')
}

export function planOwnedDomains(tenantId: string, input: OwnedDomainsInput): Promise<OwnedDomainsPlan> {
  return ownedDomainsRequest(tenantId, '/plan', 'POST', input, '바꿀 내용을 계산하지 못했습니다')
}

/** 저장 — 미리보기(previewKey)와 지금 계산이 다르면 서버가 409로 거절한다. */
export function saveOwnedDomains(tenantId: string, input: OwnedDomainsInput, previewKey: string): Promise<OwnedDomainsSaveResult> {
  return ownedDomainsRequest(tenantId, '', 'PUT', { input, previewKey }, '자사 사이트 주소를 저장하지 못했습니다')
}

/** 빈칸 기록 저장 — 판정 호출 없음. 실패하면 throw. */
export async function saveDraftGaps(
  tenantId: string,
  actionId: string,
  gapFills: Record<string, GapFill>,
): Promise<StoredDraft> {
  const res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}/gaps`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actionId, gapFills }),
  })
  const body = (await res.json().catch(() => ({}))) as StoredDraft & { error?: string }
  if (!res.ok) throw new Error(body.error || `빈칸 저장 실패 (HTTP ${res.status})`)
  return body
}

/** 사진 자리 하나 — 장면 글자 · 몇 번째 · 소제목(src/lib/articlePhotos.ts PhotoPick과 같은 열쇠). */
export type PhotoPlace = Pick<import('./articlePhotos').PhotoPick, 'slot' | 'nth' | 'heading'>
/**
 * 사진을 고를 때 보내는 값 — 확인 시각은 서버가 찍는다. 자사 화면(origin screen)이면 화면 id · 변형 id와 찍은 화면 id(shotId)를 보낸다 —
 * 서버는 화면이 보낸 src · pageUrl · alt를 쓰지 않고 이 PC의 screens.json에서 찾아 단다.
 */
export type PhotoPickInput = Omit<import('./articlePhotos').PhotoPick, 'confirmedAt'> & { shotId?: string }

/** 출처 붙이기 — 이미 고른 출처 없는 공공 사진(자리 · 주소)에 붙일 공공 사진 표시와 그 사진을 찾은 장소 페이지. */
export type PhotoCreditInput = { place: PhotoPlace; src: string; pageUrl: string } & import('./articlePhotos').PublicPhotoFields

/**
 * 글 사진 자리에 고른 홈페이지 사진을 넣거나(pick — replaces가 있으면 그 자리에서 옮긴다) 뺀다(remove). 출처 없는 공공 사진에 출처를
 * 붙인다(credit). 판정 호출 없음. 화면이 본 초안(generatedAt)이 그사이 다시 만들어졌으면 서버가 409로 거절한다. photoNote는 사이트 설명을
 * 쓰지 않은 이유.
 */
export async function saveDraftPhoto(
  tenantId: string,
  body:
    | { actionId: string; generatedAt: string; op: 'pick'; pick: PhotoPickInput; replaces?: PhotoPlace }
    | { actionId: string; generatedAt: string; op: 'remove' | 'drop' | 'undrop'; place: PhotoPlace }
    | ({ actionId: string; generatedAt: string; op: 'credit' } & PhotoCreditInput),
): Promise<StoredDraft & { photoNote?: string }> {
  const res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}/photos`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const out = (await res.json().catch(() => ({}))) as StoredDraft & { photoNote?: string; error?: string }
  if (!res.ok) throw Object.assign(new Error(out.error || `사진 저장 실패 (HTTP ${res.status})`), { status: res.status })
  return out
}

/** 자동 채우기 저장 결과 — server/contentDraft.ts AutoPhotoSaveResult와 같다. */
export interface AutoPhotoSaveResult {
  /** 사진을 하나라도 넣은 글(저장된 모양). */
  drafts: StoredDraft[]
  saved: number
  /** 출처를 붙인 사진 수(이미 고른 출처 없는 공공 사진). */
  credited: number
  /** 넣지 않은 사진 수 — 그사이 자리에 사진이 생겼거나, 글이 다 찼거나, 반복 상한 · 후보 검사에 걸렸다(바꿀 사진이 걸리면 그 자동 사진은 그대로). */
  skipped: number
  /** 그사이 다시 만들어진 글 — 건너뛰었다. */
  changed: string[]
  /** 초안이 없어진 글 — 건너뛰었다. */
  missing: string[]
  /** 장면이 어긋나 다른 사진으로 바꾼 자동 사진 수. */
  replaced: number
  /** 장면이 어긋나 뺀 자동 사진 수. */
  removed: number
  /** 바꾸거나 빼지 않은 자리 — 그사이 그 자리의 사진이 사람이 고른 사진이 되었거나 다른 사진으로 바뀌었다. */
  stale: { actionId: string; slot: string; nth: number }[]
}

/** 한 번에 보내는 글 수 — 서버가 받는 수(server/index.ts op auto)와 JSON 본문 한도 안. */
const AUTO_PHOTO_BATCH = 10

/**
 * 자동 채우기(src/lib/photoAutoPick.ts)가 고른 사진을 저장한다 — 글 AUTO_PHOTO_BATCH편씩 나눠 보내고(한 번에 drafts.json 쓰기 한 번),
 * 결과를 합친다. 그사이 다시 만들어진 글은 서버가 건너뛰고 changed로 알린다. 판정 호출 없음. 중간에 실패하면 그때까지 저장된 것은 남고
 * throw — 오류 응답이든 요청 자체가 끊긴 것이든(서버 재시작 · 연결 끊김) 앞 묶음까지의 결과를 partial로 붙인다(화면이 그 초안을 반영).
 * replaces(장면으로 다시 본 자동 사진 — 바꾸기 · 빼기)는 서버가 그 자리에 화면이 본 그 자동 사진이 있을 때만 하고, 아니면 stale로 알린다.
 */
export async function saveDraftPhotosAuto(
  tenantId: string,
  articles: readonly {
    actionId: string
    generatedAt: string
    picks: readonly import('./photoAutoPick').AutoPickInput[]
    credits?: readonly PhotoCreditInput[]
    replaces?: readonly import('./photoAutoPick').AutoReplaceInput[]
  }[],
  opts: { refillCleared?: boolean } = {},
): Promise<AutoPhotoSaveResult> {
  const total: AutoPhotoSaveResult = { drafts: [], saved: 0, credited: 0, skipped: 0, changed: [], missing: [], replaced: 0, removed: 0, stale: [] }
  const list = articles.filter((a) => a.picks.length > 0 || (a.credits?.length ?? 0) > 0 || (a.replaces?.length ?? 0) > 0)
  for (let i = 0; i < list.length; i += AUTO_PHOTO_BATCH) {
    let res: Response
    try {
      res = await fetch(`/api/content-draft/${encodeURIComponent(tenantId)}/photos`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'auto', articles: list.slice(i, i + AUTO_PHOTO_BATCH), ...(opts.refillCleared ? { refillCleared: true } : {}) }),
      })
    } catch (e) {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { partial: total })
    }
    const out = (await res.json().catch(() => ({}))) as Partial<AutoPhotoSaveResult> & { error?: string }
    if (!res.ok) throw Object.assign(new Error(out.error || `사진 저장 실패 (HTTP ${res.status})`), { status: res.status, partial: total })
    total.drafts.push(...(out.drafts ?? []))
    total.saved += out.saved ?? 0
    total.credited += out.credited ?? 0
    total.skipped += out.skipped ?? 0
    total.changed.push(...(out.changed ?? []))
    total.missing.push(...(out.missing ?? []))
    total.replaced += out.replaced ?? 0
    total.removed += out.removed ?? 0
    total.stale.push(...(out.stale ?? []))
  }
  return total
}

let photoFlags: Promise<{ tourApi: boolean; photoScenes: boolean; screens: boolean }> | null = null

/**
 * 이 PC의 사진 기능 — /api/health의 tourApi(관광공사 사진 3단계 · TourAPI 키) · photoScenes(사진 장면 · Claude 키)는 키가 있는지만,
 * screens는 자사 화면을 찍을 수 있는지(설치한 데스크톱 앱 — server/screens.ts). 웹(Vercel)에는 그 값이 없어 모두 false. 화면이 열려 있는
 * 동안 한 번 묻는다(실패하면 다음에 다시).
 */
function loadPhotoFlags(): Promise<{ tourApi: boolean; photoScenes: boolean; screens: boolean }> {
  photoFlags ??= fetch('/api/health')
    .then(async (res) => (res.ok ? ((await res.json()) as { tourApi?: unknown; photoScenes?: unknown; screens?: unknown }) : {}))
    .then((h) => ({ tourApi: h.tourApi === true, photoScenes: h.photoScenes === true, screens: h.screens === true }))
    .catch((e: unknown) => {
      console.warn('[api] /api/health를 읽지 못해 관광공사 사진 · 사진 장면 · 화면 찍기를 건너뜁니다', e)
      photoFlags = null
      return { tourApi: false, photoScenes: false, screens: false }
    })
  return photoFlags
}

/**
 * 이 PC에서 자사 화면을 찍을 수 있는가 — /api/health의 screens(설치한 데스크톱 앱만). 웹 · dev에는 없거나 false라 화면은 「화면 찍기」를
 * 숨긴다(찍어 둔 화면은 그래도 쓴다).
 */
export function loadScreenCaptureStatus(): Promise<boolean> {
  return loadPhotoFlags().then((f) => f.screens)
}

/**
 * 자사 화면 목록(GET /api/screens/:tenantId)의 화면 하나 — 프로필 표의 화면과 변형(찍을 주소), 글에 넣을 수 있는지. 장소 안내(placePages)는
 * 변형이 사이트 장소마다라 variants가 비어 있다(화면이 장소 사전에서 고른다).
 */
export interface ScreenListScreen {
  id: string
  kind: ScreenKind
  label: string
  saveAllowed: boolean
  placePages?: boolean
  variants: { id: string; label: string; url: string }[]
}

/** 자사 화면 목록 — available 이 실행에서 찍을 수 있는가, host 프로필 호스트(없으면 null), shots 이 PC에 찍어 둔 화면(늦게 찍은 것부터). */
export interface ScreenList {
  available: boolean
  host: string | null
  screens: ScreenListScreen[]
  shots: ScreenShotView[]
}

/**
 * 이 브랜드의 자사 화면 목록과 이 PC에 찍어 둔 화면(server/index.ts GET /api/screens/:tenantId). **null은 "이 환경에는 화면 기능이 없다"
 * (웹 — 라우트 없음)**는 뜻이다. 그 밖의 실패는 이유와 함께 throw한다. 찍어 둔 화면은 앱 주소 모양이 맞는 것만 받는다.
 */
export async function loadScreens(tenantId: string): Promise<ScreenList | null> {
  let res: Response
  try {
    res = await fetch(`/api/screens/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as Partial<ScreenList> & { error?: string } | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.screens) || !Array.isArray(body.shots)) throw new Error(body?.error || `자사 화면 목록을 읽지 못했습니다 (HTTP ${res.status})`)
  return {
    available: body.available === true,
    host: typeof body.host === 'string' ? body.host : null,
    screens: body.screens,
    shots: body.shots.filter((s) => parseScreenAppSrc(s?.src)?.shotId === s.id),
  }
}

/** 화면 찍기를 기다리는 최대 시간 — 서버가 한 장씩 찍는다(한 장 최대 45초 + 정리 · 앞에 줄 선 화면). */
const SCREEN_CAPTURE_TIMEOUT_MS = 180_000

/** 화면 찍기 결과(server/index.ts POST /api/screens/capture) — reused 오늘 같은 주소로 찍어 둔 것을 다시 씀, saveAllowed 글에 넣는 종류인가. */
export interface ScreenCaptureReply {
  shot: ScreenShotView
  reused: boolean
  saveAllowed: boolean
}

/**
 * 자사 화면 한 장을 찍는다(서버가 메인 프로세스에 청해 숨긴 창으로 찍고 이 PC에 저장한다). 찍을 주소는 서버가 프로필에서 만든다 — 화면은
 * 화면 id · 변형 id만 보낸다. 실패하면 이유와 서버의 오류 코드(code — unavailable · busy · timeout · kogl-image · blank …)를 담아 throw.
 */
export async function captureScreen(tenantId: string, screenId: string, variantId: string): Promise<ScreenCaptureReply> {
  let res: Response
  try {
    res = await fetch('/api/screens/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId, screenId, variantId }),
      signal: AbortSignal.timeout(SCREEN_CAPTURE_TIMEOUT_MS),
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw Object.assign(new Error(`화면 찍기가 ${SCREEN_CAPTURE_TIMEOUT_MS / 1000}초 안에 끝나지 않았어요.`, { cause: e }), { code: 'timeout' })
    }
    throw e
  }
  const out = (await res.json().catch(() => ({}))) as Partial<ScreenCaptureReply> & { error?: string; code?: string }
  if (!res.ok || !out.shot || parseScreenAppSrc(out.shot.src)?.shotId !== out.shot.id) {
    throw Object.assign(new Error(out.error || `화면을 찍지 못했어요 (HTTP ${res.status})`), { status: res.status, code: typeof out.code === 'string' ? out.code : 'failed' })
  }
  return { shot: out.shot, reused: out.reused === true, saveAllowed: out.saveAllowed === true }
}

/**
 * 찍어 둔 자사 화면 파일(앱 주소 /api/screens/<tenant>/<id>.png) · 앱이 그린 지도 파일(/api/maps/<tenant>/<id>.png — src/lib/mapImage.ts) —
 * 내보낼 때 그림을 문서 안에 넣는다(src/lib/screenExport.ts). 앱 주소 모양이 아니면 받지 않는다(다른 주소를 부르지 않게). 실패하거나 PNG가
 * 아니면 throw.
 */
export async function fetchScreenFile(src: string): Promise<Blob> {
  // 업주 사진(/api/owner-photos/<tenant>/<id>.<ext> — src/lib/ownerPhotos.ts)도 같은 길로 받는다(jpg · png · webp — 형식은 screenExport가 본다).
  const owner = parseOwnerPhotoAppSrc(src) !== null
  if (!parseScreenAppSrc(src) && !parseMapAppSrc(src) && !owner) throw new Error('자사 화면 · 지도 · 업주 사진 주소가 아니에요.')
  const res = await fetch(src)
  if (!res.ok) throw new Error(`그림을 받지 못했어요 (HTTP ${res.status})`)
  const blob = await res.blob()
  if (!owner && blob.type !== 'image/png') throw new Error(`화면 그림이 PNG가 아니에요(${blob.type || '형식 없음'}).`)
  return blob
}

/** 업주 사진 보관함(server/ownerPhotos.ts) — 이 PC에 올린 업주 사진과 장면을 읽을 수 있는가. 웹(보관함 없음)이면 null. */
export async function loadOwnerPhotos(tenantId: string): Promise<{ photos: import('./ownerPhotos').OwnerPhotoView[]; scenesAvailable: boolean } | null> {
  const res = await fetch(`/api/owner-photos/${encodeURIComponent(tenantId)}`)
  if (res.status === 404) return null
  const body = (await res.json().catch(() => ({}))) as { photos?: import('./ownerPhotos').OwnerPhotoView[]; scenesAvailable?: boolean; error?: string }
  if (!res.ok || !Array.isArray(body.photos)) throw new Error(body.error || `업주 사진 목록을 읽지 못했어요 (HTTP ${res.status})`)
  return { photos: body.photos, scenesAvailable: Boolean(body.scenesAvailable) }
}

/**
 * 업주 사진 한 장을 올린다 — 사진 바이트 그대로, 설명 · 권리는 쿼리. confirmed는 화면이 「업주(촬영자)에게 홈페이지 · 블로그 게시 허락을
 * 받았다」 확인을 받았을 때만 보낸다(「제품 화면」이면 회사의 게시 확인). product를 주면 「제품 화면」으로 표시한다(제품 이름 — 쉼표로 다른
 * 이름). 서버가 장면을 한 번 읽는다(sceneCalls — 비용 셈).
 */
export async function uploadOwnerPhoto(
  tenantId: string,
  file: Blob,
  meta: { alt: string; holder: string; note?: string; product?: string },
): Promise<{ photo: import('./ownerPhotos').OwnerPhotoView; existed: boolean; sceneCalls: number }> {
  const q = new URLSearchParams({
    confirmed: '1',
    alt: meta.alt,
    holder: meta.holder,
    ...(meta.note ? { note: meta.note } : {}),
    ...(meta.product ? { product: meta.product } : {}),
  })
  const res = await fetch(`/api/owner-photos/${encodeURIComponent(tenantId)}?${q.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type && /^image\/(jpeg|png|webp)$/.test(file.type) ? file.type : 'application/octet-stream' },
    body: file,
  })
  const body = (await res.json().catch(() => ({}))) as { photo?: import('./ownerPhotos').OwnerPhotoView; existed?: boolean; sceneCalls?: number; error?: string }
  if (!res.ok || !body.photo) throw new Error(body.error || `업주 사진을 올리지 못했어요 (HTTP ${res.status})`)
  return { photo: body.photo, existed: Boolean(body.existed), sceneCalls: body.sceneCalls ?? 0 }
}

/** 업주 사진의 설명을 고친다 · 「제품 화면」 표시를 바꾼다(null이면 뺀다) · 장면을 다시 읽는다 · 보관함에서 뺀다(파일도 지운다). */
export async function updateOwnerPhoto(
  tenantId: string,
  id: string,
  action: { alt: string } | { productScreen: { product: string } | null } | { rereadScene: true } | { remove: true },
): Promise<import('./ownerPhotos').OwnerPhotoView | null> {
  const base = `/api/owner-photos/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`
  const res =
    'remove' in action
      ? await fetch(base, { method: 'DELETE' })
      : 'rereadScene' in action
        ? await fetch(`${base}/scene`, { method: 'POST' })
        : await fetch(base, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) })
  const body = (await res.json().catch(() => ({}))) as { photo?: import('./ownerPhotos').OwnerPhotoView; error?: string }
  if (!res.ok) throw new Error(body.error || `업주 사진을 바꾸지 못했어요 (HTTP ${res.status})`)
  return body.photo ?? null
}

/** 이 PC에 그려 둔 군산 지도 한 장(server/maps.ts mapImageView — 앱 주소 · 대체 텍스트 · 위치 문장 · 그린 표지 · 뺀 표지). */
export type MapImageItem = import('./photoAutoPick').AutoMapDrawn

/**
 * 군산 지도 목록(GET /api/maps/:tenantId) — available 이 실행에서 그릴 수 있는가(설치한 데스크톱 앱), source 장소 목록 출처가 있는 브랜드인가,
 * points 저장한 장소 목록(없으면 null), maps 이 PC에 그려 둔 지도(늦게 그린 것부터).
 */
export interface MapList {
  available: boolean
  source: boolean
  points: { fetchedAt: string; source: string; version: string; count: number } | null
  maps: MapImageItem[]
}

/** 그린 지도 기록 모양 — 앱 주소의 지도 id가 기록과 같고 글자 칸이 있을 때만(다른 주소를 그림으로 받지 않게). */
function mapItemOk(m: unknown): m is MapImageItem {
  if (!m || typeof m !== 'object') return false
  const r = m as Record<string, unknown>
  return (
    isMapImageId(r.id) &&
    parseMapAppSrc(r.src)?.mapId === r.id &&
    typeof r.variant === 'string' &&
    typeof r.pointsVersion === 'string' &&
    typeof r.alt === 'string' &&
    typeof r.caption === 'string' &&
    typeof r.source === 'string' &&
    typeof r.drawnAt === 'string' &&
    Array.isArray(r.markers)
  )
}

/**
 * 이 브랜드의 군산 지도 목록(server/index.ts GET /api/maps/:tenantId). **null은 "이 환경에는 지도 기능이 없다"(웹 — 라우트 없음)**는 뜻이다 —
 * 화면은 「설치한 데스크톱 앱에서만」으로 알린다. 그 밖의 실패는 이유와 함께 throw한다. 그린 지도는 앱 주소 모양이 맞는 것만 받는다.
 */
export async function loadMaps(tenantId: string): Promise<MapList | null> {
  let res: Response
  try {
    res = await fetch(`/api/maps/${encodeURIComponent(tenantId)}`)
  } catch (err) {
    throw new Error(`앱 서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const body = (await res.json().catch(() => null)) as (Partial<MapList> & { maps?: unknown[]; error?: string }) | null
  if (res.status === 404 && !body?.error?.startsWith('tenant not found')) return null
  if (!res.ok || !body || !Array.isArray(body.maps)) throw new Error(body?.error || `군산 지도 목록을 읽지 못했습니다 (HTTP ${res.status})`)
  return {
    available: body.available === true,
    source: body.source === true,
    points: body.points && typeof body.points === 'object' && typeof body.points.version === 'string' ? body.points : null,
    maps: body.maps.filter(mapItemOk),
  }
}

/** 지도 장소 목록(GET /api/maps/:tenantId/points) — 서버가 자사 사이트 /map/에서 점만 받아 저장한 것. stale이면 받지 못해 저장한 목록이다. */
export interface MapPointsReply {
  fetchedAt: string
  source: string
  version: string
  points: MapPoint[]
  fetched: boolean
  stale: boolean
  warning?: string
}

/**
 * 군산 지도의 장소 목록 — 서버가 기한(7일) 안의 저장한 목록을 주거나 자사 사이트 /map/을 한 번 받아 점만 저장한다(server/mapPoints.ts). 받은
 * 장소도 다시 검사한다(normalizeMapPoints). 실패하면 이유와 함께 throw.
 */
export async function loadMapPoints(tenantId: string): Promise<MapPointsReply> {
  const res = await fetch(`/api/maps/${encodeURIComponent(tenantId)}/points`)
  const body = (await res.json().catch(() => null)) as (Partial<MapPointsReply> & { points?: unknown; error?: string }) | null
  if (!res.ok || !body || typeof body.version !== 'string' || !Array.isArray(body.points)) {
    throw new Error(body?.error || `군산 지도 장소 목록을 읽지 못했습니다 (HTTP ${res.status})`)
  }
  return {
    fetchedAt: typeof body.fetchedAt === 'string' ? body.fetchedAt : '',
    source: typeof body.source === 'string' ? body.source : '',
    version: body.version,
    points: normalizeMapPoints(body.points).points,
    fetched: body.fetched === true,
    stale: body.stale === true,
    ...(typeof body.warning === 'string' && body.warning ? { warning: body.warning } : {}),
  }
}

/** 지도 한 장의 그리기 결과 — 그렸거나(다시 썼으면 reused) 그리지 못했다(code — src/lib/mapImage.ts mapDrawFailText로 화면 글자). */
export type MapRenderItem = { ids: string[]; ok: true; reused: boolean; map: MapImageItem } | { ids: string[]; ok: false; code: string; message: string }

/** 지도 그리기를 기다리는 최대 시간 — 서버가 한 장씩 메인에 맡긴다(한 장 1초 안팎, 앞에 줄 선 화면 찍기 · 지도까지 기다린다). */
const MAP_RENDER_TIMEOUT_MS = 180_000

/**
 * 군산 지도를 그린다(POST /api/maps/:tenantId/render — 서버가 메인 프로세스에 청해 오프스크린 창에서 동봉한 OSM 데이터로 그리고 이 PC에
 * 저장한다). 화면은 장소 id만 보낸다 — 좌표 · 이름 · 틀은 서버가 장소 목록에서 정한다. 장마다 결과를 돌려준다. 그릴 수 없는 실행(503 —
 * 웹 · 개발 서버)이나 요청 오류는 이유와 서버의 code를 담아 throw.
 */
export async function renderMaps(tenantId: string, maps: readonly { ids: readonly string[] }[]): Promise<MapRenderItem[]> {
  let res: Response
  try {
    res = await fetch(`/api/maps/${encodeURIComponent(tenantId)}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maps: maps.map((m) => ({ ids: [...m.ids] })) }),
      signal: AbortSignal.timeout(MAP_RENDER_TIMEOUT_MS),
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw Object.assign(new Error(`지도 그리기가 ${MAP_RENDER_TIMEOUT_MS / 1000}초 안에 끝나지 않았어요.`, { cause: e }), { code: 'timeout' })
    }
    throw e
  }
  const out = (await res.json().catch(() => ({}))) as { results?: unknown; error?: string; code?: string }
  if (!res.ok || !Array.isArray(out.results)) {
    throw Object.assign(new Error(out.error || `지도를 그리지 못했어요 (HTTP ${res.status})`), { status: res.status, code: typeof out.code === 'string' ? out.code : 'failed' })
  }
  return out.results.map((raw): MapRenderItem => {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const ids = Array.isArray(r.ids) ? r.ids.filter((x): x is string => typeof x === 'string') : []
    if (r.ok === true && mapItemOk(r.map)) return { ids, ok: true, reused: r.reused === true, map: r.map }
    return {
      ids,
      ok: false,
      code: r.ok === true ? 'bad-reply' : typeof r.code === 'string' ? r.code : 'failed',
      message: typeof r.message === 'string' ? r.message : '지도를 그리지 못했어요.',
    }
  })
}

/** 이 PC에서 관광공사 사진(3단계, TourAPI)을 쓸 수 있는가 — /api/health의 tourApi. 웹에는 없어 false. */
export function loadTourApiStatus(): Promise<boolean> {
  return loadPhotoFlags().then((f) => f.tourApi)
}

/** 이 PC에서 사진 장면(비전 모델)을 읽을 수 있는가 — /api/health의 photoScenes. 웹에는 없어 false(장면 없이 고른다). */
export function loadPhotoScenesStatus(): Promise<boolean> {
  return loadPhotoFlags().then((f) => f.photoScenes)
}

/** 사진 장면 응답(server/photoScenes.ts PhotoScenesResult와 같다). */
export interface PhotoScenesReply {
  scenes: Record<string, PhotoScene>
  missing: string[]
  failed: Record<string, string>
  described: number
  calls: number
  pending: number
  available: boolean
  model: string
  notes: string[]
}

/** 장면 한 번 묻기를 기다리는 최대 시간 — 서버가 사진을 받고 모델을 부른다(한 장 수 초 · 동시에 3장). */
const SCENE_REQUEST_TIMEOUT_MS = 180_000

/**
 * 사진들의 장면(server/photoScenes.ts) — 읽어 둔 장면은 그대로, 없는 사진은 limit장까지 새로 읽는다(0이면 읽어 둔 것만). 장면은 서버가
 * 검사해 보내지만 화면도 모양을 다시 본다(validScene). 요청이 틀리거나 시간 안에 답이 없으면 throw.
 */
export async function loadPhotoScenes(srcs: readonly string[], limit: number): Promise<PhotoScenesReply> {
  let res: Response
  try {
    res = await fetch('/api/photo-scenes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ srcs, limit }),
      signal: AbortSignal.timeout(SCENE_REQUEST_TIMEOUT_MS),
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') throw new Error(`사진 장면 요청이 ${SCENE_REQUEST_TIMEOUT_MS / 1000}초 안에 끝나지 않았어요.`, { cause: e })
    throw e
  }
  const out = (await res.json().catch(() => ({}))) as Partial<PhotoScenesReply> & { error?: string }
  if (!res.ok) throw new Error(out.error || `사진 장면을 읽지 못했어요 (HTTP ${res.status})`)
  const scenes: PhotoScenesReply['scenes'] = {}
  for (const [src, raw] of Object.entries(out.scenes ?? {})) {
    const scene = validScene(raw)
    if (scene) scenes[src] = scene
  }
  return {
    scenes,
    missing: Array.isArray(out.missing) ? out.missing.filter((s): s is string => typeof s === 'string') : [],
    failed: out.failed && typeof out.failed === 'object' ? out.failed : {},
    described: typeof out.described === 'number' ? out.described : 0,
    calls: typeof out.calls === 'number' ? out.calls : 0,
    pending: typeof out.pending === 'number' ? out.pending : 0,
    available: out.available === true,
    model: typeof out.model === 'string' ? out.model : '',
    notes: Array.isArray(out.notes) ? out.notes.filter((s): s is string => typeof s === 'string') : [],
  }
}

/** 장소 하나의 관광공사 사진을 기다리는 최대 시간 — 서버가 TourAPI를 몇 번(한 번에 10초까지) 부른다. 넘으면 남은 장소는 묻지 않는다. */
const TOUR_REQUEST_TIMEOUT_MS = 60_000

/**
 * 사이트 장소 하나의 관광공사 사진 후보(server/tourPhotos.ts) — 공공 사진 사용 확인이 있어야 한다. 서비스 오류(승인 없음 · 한도 등)는
 * 결과의 note · error로 오고, 키가 없거나 요청이 틀리거나 TOUR_REQUEST_TIMEOUT_MS 안에 답이 없으면 throw.
 */
export async function loadTourPhotos(tenantId: string, q: import('./tourPhotos').TourPhotoQuery): Promise<import('./tourPhotos').TourPhotoResult> {
  const params = new URLSearchParams({ place: q.place })
  for (const n of q.names ?? []) params.append('name', n)
  if (q.address) params.set('address', q.address)
  if (q.lat !== undefined && q.lng !== undefined) {
    params.set('lat', String(q.lat))
    params.set('lng', String(q.lng))
  }
  let res: Response
  try {
    res = await fetch(`/api/tourapi/photos/${encodeURIComponent(tenantId)}?${params.toString()}`, { signal: AbortSignal.timeout(TOUR_REQUEST_TIMEOUT_MS) })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new Error(`관광공사 사진 요청이 ${TOUR_REQUEST_TIMEOUT_MS / 1000}초 안에 끝나지 않아 남은 장소는 찾지 않았어요 — 잠시 뒤 다시 눌러 주세요.`, { cause: e })
    }
    throw e
  }
  const out: unknown = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = (out as { error?: unknown }).error
    throw new Error(typeof error === 'string' && error ? error : `관광공사 사진을 찾지 못했어요 (HTTP ${res.status})`)
  }
  return out as import('./tourPhotos').TourPhotoResult
}

/**
 * 장소 없는 자리에 견줄 지역 사진(server/tourPhotos.ts findRegionTourPhotos) — 브랜드 도시 이름으로 찾은 관광사진. 공공 사진 사용 확인이
 * 있어야 하고 지역형 브랜드만 사진이 온다(아니면 note). 서비스 오류는 note · error로 오고, 키가 없거나 시간 안에 답이 없으면 throw.
 */
export async function loadRegionTourPhotos(tenantId: string): Promise<import('./tourPhotos').TourPhotoResult> {
  let res: Response
  try {
    res = await fetch(`/api/tourapi/photos/${encodeURIComponent(tenantId)}?mode=region`, { signal: AbortSignal.timeout(TOUR_REQUEST_TIMEOUT_MS) })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new Error(`지역 사진 요청이 ${TOUR_REQUEST_TIMEOUT_MS / 1000}초 안에 끝나지 않았어요 — 잠시 뒤 다시 눌러 주세요.`, { cause: e })
    }
    throw e
  }
  const out: unknown = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = (out as { error?: unknown }).error
    throw new Error(typeof error === 'string' && error ? error : `지역 사진을 찾지 못했어요 (HTTP ${res.status})`)
  }
  return out as import('./tourPhotos').TourPhotoResult
}

/** 브랜드 사실(팩트 그래프) — 데스크톱·로컬 전용. null = 라우트 없는 환경(웹). */
/**
 * 브랜드 페이지에서 팩트 그래프 후보를 뽑는다. 저장하지 않는다 — 사람이 골라 넣는다.
 * 값이 페이지에 글자 그대로 없으면 서버가 버리고 그 이유를 dropped에 담는다.
 */
export interface FactCandidate {
  type: FactNode['type']
  claim: string
  value: string
  sourceUrl: string
}
export async function fetchFactCandidates(
  tenantId: string,
  url?: string,
): Promise<{ candidates: FactCandidate[]; sourceUrl: string; dropped: string[] }> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/fact-candidates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(url ? { url } : {}),
  })
  const body = (await res.json().catch(() => ({}))) as {
    candidates?: FactCandidate[]
    sourceUrl?: string
    dropped?: string[]
    error?: string
  }
  if (!res.ok) throw new Error(body.error || `사실 후보를 가져오지 못했습니다 (HTTP ${res.status})`)
  return { candidates: body.candidates ?? [], sourceUrl: body.sourceUrl ?? '', dropped: body.dropped ?? [] }
}

/**
 * 등록 **전** 브랜드에서 사실 후보를 뽑는다 — 온보딩용.
 *
 * 테넌트가 아직 없어 `/api/tenants/:id/fact-candidates`를 쓸 수 없다. 온보딩이 끝났을 때
 * 팩트 그래프가 비어 있으면 첫 초안이 빈칸투성이가 된다 — 111개 브랜드 중 사실 2건 이상이
 * 1곳뿐이었던 이유가 그것이다.
 */
export async function fetchFactCandidatesFor(
  url: string,
  brandName: string,
  industry = '',
): Promise<{ candidates: FactCandidate[]; sourceUrl: string; dropped: string[] }> {
  const res = await fetch('/api/fact-candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, brandName, industry }),
  })
  const body = (await res.json().catch(() => ({}))) as {
    candidates?: FactCandidate[]
    sourceUrl?: string
    dropped?: string[]
    error?: string
  }
  if (!res.ok) throw new Error(body.error || `사실 후보를 가져오지 못했습니다 (HTTP ${res.status})`)
  return { candidates: body.candidates ?? [], sourceUrl: body.sourceUrl ?? '', dropped: body.dropped ?? [] }
}

export interface GapFactHit {
  need: string
  type: FactNode['type']
  claim: string
  value: string
  sourceUrl: string
}

/**
 * 초안의 빈칸을 브랜드 페이지에서 찾아본다. **저장하지 않는다** — 사람이 확인하고 넣는다.
 * 페이지에 없으면 missing으로 돌아오고, 화면은 그 자리에 입력칸을 띄운다.
 */
export async function findFactsForGaps(
  tenantId: string,
  needs: string[],
  url?: string,
): Promise<{ found: GapFactHit[]; missing: string[]; sourceUrl: string; dropped: string[] }> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/fact-for-gaps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ needs, ...(url ? { url } : {}) }),
  })
  const body = (await res.json().catch(() => ({}))) as {
    found?: GapFactHit[]
    missing?: string[]
    sourceUrl?: string
    dropped?: string[]
    error?: string
  }
  if (!res.ok) throw new Error(body.error || `빈칸을 채우지 못했습니다 (HTTP ${res.status})`)
  return {
    found: body.found ?? [],
    missing: body.missing ?? needs,
    sourceUrl: body.sourceUrl ?? '',
    dropped: body.dropped ?? [],
  }
}

/** 브랜드 페이지 주소를 저장한다. 빈 문자열을 넘기면 지워져 소유 도메인 루트로 되돌아간다. */
/** 답변에 함께 나온 브랜드 — 판정이 아니라 사람이 확인할 후보다. */
export interface DiscoveredBrand {
  name: string
  mentions: number
  answers: number
  engines: string[]
  questionIds: string[]
  registered: boolean
}

export interface DiscoveryResult {
  brands: DiscoveredBrand[]
  /** 업종에서 쓸 이름 접미사. 비어 있으면 이 업종에서는 찾을 수 없다는 뜻이다. */
  suffixes: string[]
  /** 'fallback'에서 0개는 "경쟁사가 없다"가 아니라 "이 방식으로는 못 찾는다"는 뜻이다. */
  suffixSource: 'catalog' | 'fallback' | 'none'
  answersScanned: number
}

export async function loadDiscoveredBrands(tenantId: string, weekOf: string): Promise<DiscoveryResult | null> {
  return getJson<DiscoveryResult>(
    `/api/discovered-brands/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}`,
  )
}

/** 저장된 AI 답변 원문. 질문 하나 단위로만 받는다(한 주차 전체는 실측 215KB). */
export interface RawAnswer {
  engine: string
  callIndex: number
  rawText: string
  citations: string[]
  usedWebSearch: boolean
  latencyMs?: number
  calledAt: string
}

export async function loadRawAnswers(
  tenantId: string,
  weekOf: string,
  questionId: string,
): Promise<RawAnswer[] | null> {
  return getJson<RawAnswer[]>(
    `/api/raw-answers/${encodeURIComponent(tenantId)}/${encodeURIComponent(weekOf)}?questionId=${encodeURIComponent(questionId)}`,
  )
}

/**
 * 엔진 사용량(전체 브랜드 합산). 비용은 내려오지 않는다 — 화면이 단가 설정으로 계산한다.
 * 대신 입력·출력을 나눠 준다. 합계만으로는 환산조차 못 한다(출력이 몇 배 비싸고 비중이
 * 엔진마다 다르다).
 */
export interface UsageRow {
  engine: string
  calls: number
  tokens: number
  inputTokens: number
  outputTokens: number
  /** 엔진이 알려 준 실제 청구액 합. null이면 단가로 계산해야 한다(0과 다르다). */
  billedCost: number | null
  latencyMs: number
  tenants: number
  /** 웹검색을 쓴 호출 수. 판정 줄은 0이다. */
  searchCalls: number
  /** 검색 호출의 달별 분포와, 같은 달에 이 주차보다 앞서 쓴 검색 수(월 무료 한도 계산용). */
  searchByMonth: { month: string; searches: number; priorInMonth: number }[]
}

export interface UsageStats {
  weeks: {
    weekOf: string
    byEngine: UsageRow[]
    judgeByEngine: UsageRow[]
    calls: number
    tokens: number
    judgeCalls: number
    judgeTokens: number
  }[]
  filesRead: number
  /** 판정 기록이 있는 주차. 없는 주차는 그 기능이 생기기 전에 측정한 것이다. */
  weeksWithJudge: string[]
}

/**
 * 엔진 단가. **기본값이 없다** — 비어 있으면 "미설정"이고 화면은 비용을 만들지 않는다.
 * 단가를 코드에 박으면 벤더가 가격을 바꾼 뒤에도 그대로 거짓을 말한다.
 */
export interface EngineRate {
  model?: string
  inputPerM?: number
  outputPerM?: number
  /** 웹검색 1회당 요금. 검색한 호출에만 붙는다. */
  perRequest?: number
  /** 달마다 무료인 검색 건수. */
  freeRequestsPerMonth?: number
}

export interface EnginePricing {
  currency: string
  updatedAt: string
  engines: Record<string, EngineRate>
  /** 지금 실제로 호출하는 모델. 읽기 전용 — 모델은 환경변수로만 바뀐다. */
  currentModels?: Record<string, string>
}

export async function loadPricing(): Promise<EnginePricing | null> {
  return getJson<EnginePricing>('/api/engine-pricing')
}

export async function savePricing(p: EnginePricing): Promise<EnginePricing | { error: string }> {
  try {
    const res = await fetch('/api/engine-pricing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    })
    const body = (await res.json().catch(() => null)) as (EnginePricing & { error?: string }) | null
    if (!res.ok || !body) return { error: body?.error ?? `저장 실패 (HTTP ${res.status})` }
    return body
  } catch (err) {
    return { error: err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.' }
  }
}

export async function loadUsage(weeks = 4): Promise<UsageStats | null> {
  return getJson<UsageStats>(`/api/usage?weeks=${weeks}`)
}

/** 엔진별 언급률 추이. byEngine이 비면 그 주차는 질문 은행을 읽지 못해 분류할 수 없었다는 뜻이다. */
export interface EngineTrendPoint {
  weekOf: string
  byEngine: { engine: string; mentionRate: number; answers: number }[]
  overall: number | null
}

export async function loadEngineTrend(tenantId: string, weeks = 12): Promise<EngineTrendPoint[] | null> {
  return getJson<EngineTrendPoint[]>(`/api/engine-trend/${encodeURIComponent(tenantId)}?weeks=${weeks}`)
}

/** 주차별 코호트 평균(자사 제외). avg가 null인 주는 비교할 브랜드가 없었다는 뜻이다. */
export interface CohortTrendPoint {
  weekOf: string
  avg: number | null
  peerCount: number
}

export async function loadCohortTrend(tenantId: string, weeks = 12): Promise<CohortTrendPoint[] | null> {
  return getJson<CohortTrendPoint[]>(`/api/cohort-trend/${encodeURIComponent(tenantId)}?weeks=${weeks}`)
}

/** Site AEO Checker의 주차별 기록. 주차 키는 서버가 정한다(클라이언트 시계를 믿지 않는다). */
export interface SiteScoreRecord {
  weekOf: string
  score: number
  grade: string | null
  url: string
  pageTitle: string
  collectionMode: string
  categories: { id: string; name: string; score: number | null; maxScore: number }[]
  measuredAt: string
}

export async function loadSiteScores(tenantId: string): Promise<Record<string, SiteScoreRecord> | null> {
  return getJson<Record<string, SiteScoreRecord>>(`/api/site-scores/${encodeURIComponent(tenantId)}`)
}

/**
 * 진단 결과를 이번 주 칸에 기록한다. 실패 사유를 문자열로 돌려준다 — 조용히 삼키면
 * "저장된 줄 알았는데 추이가 안 생기는" 상태가 된다(진단 화면이 그대로 보여 준다).
 */
export async function saveSiteScore(
  tenantId: string,
  input: Omit<SiteScoreRecord, 'weekOf' | 'measuredAt'>,
): Promise<{ weekOf: string; scores: Record<string, SiteScoreRecord> } | { error: string }> {
  try {
    const res = await fetch(`/api/site-scores/${encodeURIComponent(tenantId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const body = (await res.json().catch(() => null)) as
      | { weekOf?: string; scores?: Record<string, SiteScoreRecord>; error?: string }
      | null
    if (!res.ok) return { error: body?.error ?? `저장 실패 (HTTP ${res.status})` }
    if (!body?.weekOf || !body.scores) return { error: '서버가 저장 결과를 돌려주지 않았습니다.' }
    return { weekOf: body.weekOf, scores: body.scores }
  } catch (err) {
    return { error: err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.' }
  }
}

export async function saveBrandPageUrl(tenantId: string, url: string): Promise<string> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/brand-page`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  const body = (await res.json().catch(() => ({}))) as { brandPageUrl?: string; error?: string }
  if (!res.ok) throw new Error(body.error || `주소를 저장하지 못했습니다 (HTTP ${res.status})`)
  return body.brandPageUrl ?? ''
}

/** 브랜드별 수집 엔진을 저장한다. 전역 지정(COLLECT_ENGINES)이 켜져 있으면 그쪽이 이긴다. */
export async function saveTenantEngines(tenantId: string, engines: Engine[]): Promise<Engine[]> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/engines`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engines }),
  })
  const body = (await res.json().catch(() => ({}))) as { engines?: Engine[]; error?: string }
  if (!res.ok) throw new Error(body.error || `엔진을 저장하지 못했습니다 (HTTP ${res.status})`)
  return body.engines ?? engines
}

export interface FactNode {
  id: string
  type: 'price' | 'spec' | 'date' | 'certification' | 'location' | 'other'
  claim: string
  value: string
  sourceUrl?: string
  updatedAt: string
}
export async function loadFactGraph(
  tenantId: string,
): Promise<{ tenantId: string; source: 'file' | 'config'; factGraph: FactNode[] } | null> {
  return getJson(`/api/tenants/${encodeURIComponent(tenantId)}/fact-graph`)
}
export async function saveFactGraph(
  tenantId: string,
  factGraph: FactNode[],
): Promise<{ factGraph: FactNode[]; dropped: number }> {
  const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/fact-graph`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ factGraph }),
  })
  const body = (await res.json().catch(() => ({}))) as { factGraph: FactNode[]; dropped: number; error?: string }
  if (!res.ok) throw new Error(body.error || `저장 실패 (HTTP ${res.status})`)
  return body
}
