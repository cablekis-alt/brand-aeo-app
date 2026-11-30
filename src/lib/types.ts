import type { Engine, QuestionCategory } from '../prompts/types'

export interface MentionSentence {
  sentence: string
  sentiment: 'positive' | 'neutral' | 'negative'
}

export interface CompetitorMentionDetail {
  name: string
  mentionCount: number
  sentences: MentionSentence[]
}

export type CitationOwnerType =
  | 'brand-owned'
  | 'competitor-owned'
  | 'third-party-authority'
  | 'third-party-ugc'
  | 'unknown'

export interface CitationDetail {
  raw: string
  domain: string | null
  ownerType: CitationOwnerType
  supportsBrandMention: boolean
}

export interface FactClaimDetail {
  claimText: string
  claimType: 'price' | 'spec' | 'date' | 'certification' | 'location' | 'other'
  verdict: 'supported' | 'contradicted' | 'unverifiable'
  responseValue: string | null
  factGraphValue: string | null
}

// 브랜드 종합 진단 화면이 그대로 소비하는, 반복 호출 1건당 판정 상세.
export interface QuestionRepeatAnalysis {
  questionId: string
  engine: Engine
  callIndex: number
  mentioned: boolean
  mentionSentences: MentionSentence[]
  competitorMentions: CompetitorMentionDetail[]
  shareOfMention: number
  citations: CitationDetail[]
  topRecommendation: string | null
  brandRank: number | null
  factualityClaims: FactClaimDetail[]
  factualitySupported: number
  factualityContradicted: number
  brandOwnedCitation: boolean
  /** 답 대신 사용자에게 되물은 응답 — "미언급"과 구분한다. 구버전 데이터엔 없다. */
  clarifying?: boolean
}

export interface QuestionSpec {
  questionId: string
  text: string
  category: QuestionCategory
  /** 구매 여정 단계. 옛 은행에는 없다 — 화면은 stageOf()로 추정하고 그렇게 밝힌다. */
  stage?: 'learn' | 'consider' | 'decide'
  /** 콘텐츠 주제. 추정 폴백이 없다 — 없으면 '미분류'로 세고 그 수를 화면이 밝힌다. */
  topic?: string
  industry: string
  region: string
  containsBrandName: boolean
  version: string
  /** 실증 질문(점수 · 본 글 제외, 측정은 함). 근거는 src/prompts/types.ts QuestionSpec.probe. */
  probe?: boolean
  /** 표현만 바꿔 쓴 실증(홀드아웃)의 원래 실증 질문 id. 근거는 src/prompts/types.ts QuestionSpec.paraphraseOf. */
  paraphraseOf?: string
}

// 질문 프롬프트 빌더.
export interface QuestionBank {
  version: string
  generatedAt: string
  questions: QuestionSpec[]
  /**
   * 마지막으로 잰 은행을 대신 줄 때, 다음 측정이 쓸 버전 — 그 버전 은행이 아직 없거나, 경쟁사 편집이 고쳐 만들어 아직 재지 않았다.
   */
  upcomingVersion?: string
  /** 다음 측정이 쓸 은행이 경쟁사 편집으로 고쳐 만든 것이면 그 내용(고친 · 뺀 질문 수). */
  upcomingDerived?: { replaced: number; removed: number }
  /** 다음 측정이 쓸 은행을 경쟁사 편집의 「브랜드 질문 모두 새로 쓰기」로 정했으면 새로 쓸 브랜드 질문 수(공통 질문은 그대로). */
  upcomingRegenerate?: { brandCount: number }
  /** 측정 전이라 예시 은행을 받았다(로컬 서버) — 이 판 번호는 실제 측정 은행의 것이 아니다. */
  demo?: boolean
}

// server/queries.ts의 CitationBreakdownRow와 같은 계약. 호스트당 한 줄, 소유권은 다수결.
export interface CitationBreakdownRow {
  domain: string
  ownerType: string
  ownerTypeCounts?: Record<string, number>
  mixed?: boolean
  citationCount: number
  share?: number
  supportingBrandMentionCount: number
  urls?: CitationBreakdownUrl[]
  /** 전주 점유율 — 비교 가능할 때만 값, 전주에 없던 도메인은 0, 비교 불가면 null. */
  previousShare?: number | null
}

export interface CitationBreakdownUrl {
  url: string
  citationCount: number
  engines: string[]
  supportingBrandMentionCount: number
}

// URL 상세 분석.
export interface CitationBreakdown {
  rows: CitationBreakdownRow[]
  brandOwnedCitationRate: number
  totalCitations?: number
  engines?: string[]
  engine?: string | null
  comparison?: CitationComparison | null
}

export interface CitationComparison {
  previousWeekOf: string
  comparable: boolean
  reason?: string
  previousEngines: string[]
  currentEngines: string[]
  /**
   * 엔진 필터로 한 엔진만 고르면 비교가 살아나는가 — 다른 점이 수집 엔진 구성뿐일 때만 true. 질문지 · 판정 등 다른 조건이
   * 바뀌었거나 기록이 없으면 필터를 골라도 견줄 수 없으니 false(그 안내를 하지 않는다). 이 값이 없는 옛 서버 응답은 안내를 그대로 둔다.
   */
  filterHelps?: boolean
}

// AI 리퍼럴 트래픽(GA4) — server/gaReferrals.ts의 응답 계약.
// 클라이언트가 server/를 직접 import하면 google-auth-library가 번들에 섞이므로 형만 따로 둔다.
export interface AiReferralRow {
  engine: string
  label: string
  sessions: number
  activeUsers: number
  engagedSessions: number
  share: number
  sources: string[]
}

export interface AiReferralReport {
  configured: boolean
  reason?: string
  propertyId?: string
  startDate?: string
  endDate?: string
  rows: AiReferralRow[]
  totalAiSessions: number
  totalSessions: number
  aiShare: number
}

// 랭킹 분석.
export interface MentionShare {
  name: string
  mentionCount: number
  share: number
}

/** 한 수집 엔진만 놓고 본 지표. 코호트 순위는 엔진별로 나눌 수 없어 여기 없다. */
export interface EngineRanking {
  engine: string
  competitorShareOfMention: MentionShare[]
  topRecommendationRate: number
  mentionCalls: number
  rankedCalls: number
}

export interface PromptedSplit {
  named: { answered: number; mentioned: number; rate: number }
  unnamed: { answered: number; mentioned: number; rate: number }
}

export interface RankingView {
  /** 이름을 대고 물었을 때 / 대지 않고 물었을 때의 언급률. 질문 은행을 못 읽으면 null. */
  promptedSplit?: PromptedSplit | null
  cohort: {
    position: number
    /** 동점인 브랜드 수(이 브랜드 포함). 2 이상이면 「공동」. 옛 응답엔 없다. */
    tiedCount?: number
    totalTenants: number
    /**
     * Brand AEO Score 내림차순. 지표를 함께 싣는 이유는 "몇 위인지"가 아니라 "왜 그 자리인지"를
     * 같은 줄에서 읽기 위해서다 — 상위권의 공통점이 눈에 들어와야 순위표가 진단이 된다.
     */
    peers: {
      tenantId: string
      brandName: string
      aeoScore: number
      /** 경쟁 순위(동점은 같은 번호). 옛 응답엔 없어 화면이 줄 번호로 대신한다. */
      rank?: number
      tied?: boolean
      mentionRate: number
      brandOwnedCitationRate: number
      /** 평균 추천 순위와 그 순위가 매겨진 응답 수 — 점수 가중치 15인 지표. */
      avgRecommendationRank?: number | null
      rankedResponses?: number | null
      shareOfMention: number | null
      /** 전주 순위. 전주에 측정이 없거나 그때 없던 브랜드면 null — 0이나 '보합'으로 적지 않는다. */
      previousRank?: number | null
      /** 그 주에 재지 않아 앞 주 카드를 이어 쓴 브랜드만 — 그 카드의 주차(src/lib/cohortBaseline.ts). */
      weekOf?: string
    }[]
    /** 변동 계산에 쓴 전주. null이면 비교할 주차가 없다. */
    previousWeekOf?: string | null
  }
  competitorShareOfMention: MentionShare[]
  /** 언급 점유의 모집단. 'all'은 질문 은행을 못 읽어 전체 응답으로 폴백한 경우. */
  mentionScope: 'category-agnostic' | 'all'
  topRecommendationRate: number
  /**
   * 수집 엔진별 분해. 엔진이 하나면 길이 1이라 화면에서 감춘다.
   *
   * 선택 필드다 — 아직 갱신되지 않은 백엔드(설치본 앱, 재배포 전 Vercel)는 이 필드 없이
   * 응답한다. 있다고 단정하면 그 조합에서 랭킹 화면이 통째로 깨진다.
   */
  byEngine?: EngineRanking[]
}
