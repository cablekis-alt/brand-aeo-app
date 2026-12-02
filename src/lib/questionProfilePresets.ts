import { industryGroupOf } from './industryGroups'

/**
 * 등록 화면 「질문 설계」 칸의 업종군별 예시 — 칸 안의 흐린 안내 글(placeholder)로만 쓴다. 값으로 넣지 않는다:
 * 예시를 그대로 저장하면 그 브랜드가 하지 않는 서비스로 질문이 만들어진다(자동 추천 · 사람 입력만 값이 된다).
 * 업종군 이름은 industryGroups.ts INDUSTRY_GROUPS와 같다. 없는 업종군은 일반 예시.
 */
export interface QuestionProfilePreset {
  audience: string
  focusTopics: string
  answerConditions: string
  excludedTopics: string
}

const GENERAL: QuestionProfilePreset = {
  audience: '예: 이 지역에서 처음 업체를 찾는 30~40대 고객',
  focusTopics: '예: 주력 서비스, 대표 상품, 가격 · 비용',
  answerConditions: '예: 우리 지역, 당일 가능, 주말 영업',
  excludedTopics: '예: 하지 않는 서비스',
}

const PRESETS: Record<string, QuestionProfilePreset> = {
  '의료·뷰티': {
    audience: '예: 대구 · 경북으로 치료받으러 오는 해외 환자와 보호자',
    focusTopics: '예: 암 치료, 로봇수술, 외국인 진료, 정밀검진',
    answerConditions: '예: 대구 · 서울 밖, 러시아어 통역, 해외 보험 직접 청구',
    excludedTopics: '예: 난임, 피부 · 미용',
  },
  '통신·전자': {
    audience: '예: 인터넷을 새로 가입하거나 바꾸려는 가정 · 자취생 · 소상공인',
    focusTopics: '예: 인터넷 가입 사은품, 당일 설치, 결합 할인, 스카이라이프',
    answerConditions: '예: 3사 한 번에 비교, 당일 설치, 인터넷만 가입',
    excludedTopics: '예: 휴대폰 단말기 판매',
  },
  금융: {
    audience: '예: 처음 보험을 알아보는 사회초년생 · 자녀를 둔 부모',
    focusTopics: '예: 실손보험, 자동차보험, 보험료 비교',
    answerConditions: '예: 온라인 바로 가입, 24시간 상담',
    excludedTopics: '예: 대출, 투자 상품',
  },
  '관광·숙박': {
    audience: '예: 군산으로 1박 2일 여행을 계획하는 가족 · 커플',
    focusTopics: '예: 여행 코스, 숙소, 맛집, 축제 · 행사',
    answerConditions: '예: 군산 원도심, 외국어 안내, 날짜별 일정',
    excludedTopics: '예: 해외여행',
  },
  '산업·제조': {
    audience: '예: 부품 공급사를 찾는 제조사의 구매 · 조달 담당자',
    focusTopics: '예: 납품 실적, 인증 · 규격, 양산 · 품질 관리',
    answerConditions: '예: 소량 다품종, 국내 생산, 빠른 납기',
    excludedTopics: '예: 소비자용 제품',
  },
  '미디어·서비스': {
    audience: '예: AI 검색 노출을 고민하는 중소기업 마케팅 담당자',
    focusTopics: '예: 주력 서비스, 도입 사례, 비용',
    answerConditions: '예: 중소기업 전용, 한 달 단위 계약',
    excludedTopics: '예: 하지 않는 서비스',
  },
}

export function questionProfilePreset(industry: string): QuestionProfilePreset {
  return PRESETS[industryGroupOf(industry)] ?? GENERAL
}

/** 쉼표 · 줄바꿈으로 나눈 칸 → 낱말 목록(빈 칸 · 같은 낱말 빼기). 길이 · 개수 자르기는 서버 normalizeQuestionProfile이 한다. */
export function splitProfileList(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/[,，\n]/)) {
    const t = part.replace(/\s+/g, ' ').trim()
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}
