export type Engine = 'openai' | 'gemini' | 'claude' | 'perplexity';

/**
 * 측정 질문의 언어. 기본은 한국어다. 'en'은 해외 환자처럼 영어로 묻는 측정이다 — 질문 생성과
 * 엔진 지시문만 바뀌고, 판정·집계는 같다.
 */
export type QuestionLanguage = 'ko' | 'en';

export type QuestionCategory =
  | 'category-agnostic' // 브랜드명 없이 카테고리로만 묻는 질문 (AEO 핵심 지표)
  | 'brand-direct' // 브랜드명을 직접 언급하는 질문
  | 'comparison' // A vs B 비교 질문
  | 'price-spec' // 가격/스펙 질문
  | 'troubleshooting-review' // 후기/문제해결 질문
  | 'local-regional'; // 지역 특화 질문

export interface QuestionSpec {
  questionId: string;
  text: string;
  category: QuestionCategory;
  /** 구매 여정 단계(b1b-journey-stage). 옛 은행에는 없다 — 화면은 없으면 추정값을 쓰고 그렇게 밝힌다. */
  stage?: 'learn' | 'consider' | 'decide';
  /** 콘텐츠 주제(b1c-question-topic). 업종마다 달라 고정 목록이 없다. 없으면 화면은 '미분류'로 센다. */
  topic?: string;
  industry: string;
  region: string;
  containsBrandName: boolean;
  version: string;
  /** 코호트 공통 질문지에서 온 문항이면 true — 같은 코호트 브랜드가 똑같이 받는다. */
  cohortShared?: boolean;
  /**
   * 경쟁사(비교용 브랜드)가 넘겨받은 고객 전용 이름 없는 질문이면 그 고객 id — 고객과 같은 시험지를 풀게 한다(src/lib/cohortExam.ts).
   * 점수에 센다(이름 없는 질문). 고객 자신의 전용 질문에는 없다.
   */
  examFrom?: string;
  /**
   * 실증 질문이면 true — 콘텐츠가 인용되는지 실험하려고 같은 판에 덧붙인 문항이다. 측정은 다른 질문처럼 매번 묻지만
   * 점수 · 코호트 비교 · 본 글에서는 뺀다(src/lib/questionScope.ts). 이름 없는 질문(category-agnostic)으로만 쓴다.
   */
  probe?: boolean;
  /**
   * 다른 실증 질문을 표현만 바꿔 쓴 실증(홀드아웃)이면 그 원래 질문 id — 처치 글이 문장이 다른 같은 의도의 질문에도 인용되는지
   * 본다(scripts/add-probe-questions.ts --paraphrase-of). 실증 질문에만 있다.
   */
  paraphraseOf?: string;
}

export interface CompetitorContext {
  name: string;
  aliases: string[];
  domains: string[];
}

/**
 * 시장 범위 — 이 브랜드가 누구에게 파는가. 지역 · 경쟁사 · 질문지가 이 값을 따른다.
 *   local    지역형: 동네 손님(병원 · 펜션 · 학원). 지역이 질문에 들어간다.
 *   national 전국형: 전국 소비자(보험 · 통신 · 가전). 지역은 「국내」, 제품 · 브랜드를 비교한다.
 *   b2b      B2B형: 기업 고객에게 납품(셋톱박스 · 부품 · 장비). 구매 · 조달 담당자가 공급사를 찾는다.
 * 값이 없으면 지역형으로 본다 — 시장 범위가 생기기 전의 브랜드가 모두 그렇게 측정됐다.
 */
export type MarketScope = 'local' | 'national' | 'b2b';
export const MARKET_SCOPES: MarketScope[] = ['local', 'national', 'b2b'];
/** 전국형 · B2B형 브랜드의 지역 값 — 본사 주소가 아니라 시장 전체를 뜻한다. */
export const NATIONAL_REGION = '국내';

export interface BrandContext {
  brandName: string;
  aliases: string[];
  ownedDomains: string[];
  competitors: CompetitorContext[];
  industry: string;
  region: string;
  /** 없으면 지역형(local). */
  marketScope?: MarketScope;
  /** B2B형의 구매자(예: "통신사 IPTV 셋톱박스 구매 · 조달 담당자") — 질문하는 사람이 된다. */
  buyer?: string;
}

/**
 * 질문 설계 정보 — 브랜드 전용 이름 없는 질문과 이름 넣은 질문을 만들 때만 쓴다. 코호트 공통 질문은 쓰지 않는다(같은 업종 · 지역의
 * 브랜드가 함께 받는 시험지라 업종 · 지역만 준다 — buildCohortQuestionBankPrompt). 비거나 없으면 예전처럼 업종 · 지역 · 시장 범위로만 만든다.
 *
 * 왜 두나: 전용 질문을 업종 · 지역만 보고 만들자 브랜드가 답이 될 수 없는 질문이 나왔다(2026-12-01 동산병원 영어 v3: 난임 · 피부 등
 * 26개에서 언급 0/78 → 「대구 · 암 · 로봇 · 외국인 · 검진」으로 손으로 바꾼 v4에서 19/78). 효과가 난 질문은 브랜드가 실제로 답이 되는
 * 조건(지역 · 언어 · 서비스)을 담고 있었다.
 */
export interface QuestionProfile {
  /** 질문하는 사람(예: "대구 · 경북으로 치료받으러 오는 해외 환자와 보호자"). 있으면 시장 범위의 기본 화자 대신 쓴다. */
  audience?: string;
  /** 전용 질문이 주로 다룰 서비스 · 상품(예: 암 치료, 로봇수술). 전용 질문의 70% 이상이 이 주제를 다룬다. */
  focusTopics?: string[];
  /** 이 브랜드가 실제로 답이 되는 조건(예: 대구 · 서울 밖, 러시아어 통역). 추천형 질문에 담는다. */
  answerConditions?: string[];
  /** 다루지 않는 주제(예: 난임, 피부 · 미용). 이 낱말이 든 전용 질문은 버린다. */
  excludedTopics?: string[];
}

export interface FactGraphNode {
  id: string;
  type: 'price' | 'spec' | 'date' | 'certification' | 'location' | 'other';
  claim: string;
  value: string;
  sourceUrl?: string;
  updatedAt: string;
}

export interface PromptMessage {
  system: string;
  user: string;
}

export interface NormalizedResponse {
  engine: Engine;
  questionId: string;
  callIndex: 1 | 2 | 3;
  timestamp: string;
  rawText: string;
  structuredCitations: string[]; // 엔진 API가 별도 필드로 반환한 URL (Perplexity citations 등)
  usedWebSearch: boolean;
  tokenUsage?: number;
  latencyMs?: number;
}
