import type { NavIconName } from '../components/NavIcon'

/**
 * 메뉴 정의 — 사이드바와 상단 작업 막대(경로 표시)가 함께 쓴다.
 *
 * 메뉴는 **쓰는 사람의 일** 순서로 묶는다 — 개요 → 진단 → 실행 → 보고·측정.
 *
 * 상용화 UI 2차(2026-10)에서 묶음을 줄였다. 매주 여는 화면만 위에 두고, 가끔 여는 상세 화면은
 * 「상세 분석」에 접는다. 측정(브랜드·경쟁사 측정·측정 상태)은 보고 옆으로 옮겼다 — 측정 결과를 매주 읽는 보고와 같은
 * 자리에 있는 편이 찾기 쉽다. 자동 측정은 기본으로 꺼져 있어, 측정은 브랜드 현황 줄의 「측정」이나 측정 화면에서 건다.
 * 항목 이름은 각 화면의 이름을 그대로 쓴다(메뉴와 화면 제목이 다르면 사람이 같은 곳인지 헷갈린다).
 *
 * 그룹 이름은 처음엔 질문(어디가 비어 있나 / 그래서 뭘 하나)이었다. 처음 쓰는 사람에겐 안내가 되지만
 * 매일 쓰는 화면에서는 훑어 읽기 어렵고 줄도 길어 짧은 명사로 바꿨다.
 *
 * 배지 둘: 측정 상태에 진행 중 건수, 콘텐츠 생성에 남은 건수. 메뉴를 열기 전에 "지금 할 일이 있나"가
 * 보이게 — 개요까지 가지 않아도 된다.
 */
export interface MenuItem {
  label: string
  to: string
  badge?: 'measuring' | 'actions'
  /** 주 메뉴만 아이콘을 단다. 접히는 상세·설정 항목은 글자만 두고 아이콘 자리만큼 들여 맞춘다. */
  icon?: NavIconName
  /**
   * 고객 브랜드에서만 여는 화면 — 경쟁사 보기(읽기 전용)에서는 잠긴다. 측정·글쓰기·설정처럼 그 브랜드를
   * 위해 무언가를 만들거나 바꾸는 화면이다. 보는 화면(개요·답변·순위·분석)은 경쟁사로도 연다.
   */
  customerOnly?: true
}
export interface MenuGroup {
  id: string
  title?: string
  items: MenuItem[]
  /** 접히는 그룹. 기본은 닫힘, 현재 경로가 안에 있으면 열림. */
  foldable?: boolean
}

export const MENU: MenuGroup[] = [
  {
    id: 'home',
    // 브랜드 현황은 맨 위 — 데스크톱 앱이 켤 때 여는 화면이고, 앱 안에서도 늘 한 번에 돌아올 수 있어야 한다.
    // AI 답변은 개요 바로 아래에 둔다 — 고객이 가장 먼저 묻는 「AI가 실제로 뭐라고 했나」를 보는 화면이다.
    items: [
      { label: '브랜드 현황', to: '/brands', icon: 'brands' },
      { label: '개요', to: '/', icon: 'dashboard' },
      { label: 'AI 답변', to: '/answers', icon: 'answers' },
    ],
  },
  {
    id: 'diagnose',
    title: '진단',
    items: [
      { label: '경쟁 순위', to: '/ranking', icon: 'ranking' },
      { label: '인용 갭 분석', to: '/citation-gap', icon: 'citation' },
      // 이름 없는 질문마다 어떤 글을 쓰면 AI가 우리를 근거로 쓰고 이름까지 부를지 — 점수 · 유형(2026-12-15, src/pages/QuestionOpportunity.tsx).
      { label: '질문별 기회', to: '/question-opportunity', icon: 'gap' },
      { label: '브랜드 종합 진단', to: '/diagnosis', icon: 'diagnosis' },
    ],
  },
  {
    id: 'act',
    title: '실행',
    items: [
      // 「실행 항목」에서 이름을 바꿨다. 이 화면이 실제로 하는 일은 쓸 글을 정하고 만들어
      // 내보내는 것이고, 고객이 찾는 말도 그쪽이다. 배지(남은 건수)는 그대로 쓴다.
      // 글을 고르고 · 한꺼번에 만들고 · PC로 내보내고 · 올린 주소만 적는 단순한 화면(2026-12-15). 콘텐츠 생성은 세부 작업용으로 그대로 둔다.
      { label: '글 만들기', to: '/write', icon: 'content', customerOnly: true },
      { label: '콘텐츠 생성', to: '/gap-actions', badge: 'actions', icon: 'content', customerOnly: true },
      { label: '콘텐츠 보관함', to: '/content-library', icon: 'library', customerOnly: true },
      // 고객 브랜드 모두의 올린 글 · 작성자별 진행 · 네이버 노출 · 구글 색인 확인을 한 표로 — 브랜드를 고르지 않는 화면이다(Layout MANAGEMENT_ROUTES).
      { label: '발행 현황', to: '/publish-status', icon: 'publish', customerOnly: true },
      { label: 'Site AEO Checker', to: '/site-diagnosis', icon: 'site', customerOnly: true },
    ],
  },
  {
    id: 'report',
    title: '보고·측정',
    items: [
      { label: '정기진단 보고서', to: '/report', icon: 'report', customerOnly: true },
      { label: 'AEO 퍼포먼스', to: '/performance', icon: 'performance' },
      { label: '브랜드·경쟁사 측정', to: '/measure-tenant', icon: 'measure', customerOnly: true },
      { label: '측정 상태', to: '/measure-status', badge: 'measuring', icon: 'status', customerOnly: true },
      // 점수 밖 참고 지표 — 구글 검색 AI 개요에 이 브랜드가 나오는지 SerpAPI로 따로 잰다(src/pages/GoogleAio.tsx). 측정 대상이 아니면 화면에서 넣는다.
      { label: '구글 AI 개요', to: '/google-aio', icon: 'aio', customerOnly: true },
      // 같은 화면의 네이버 면 — 네이버 검색 AI 브리핑에 이 브랜드가 나오는지(2026-11-23 시범, 12-02 정식).
      { label: '네이버 AI 브리핑', to: '/naver-aib', icon: 'aio', customerOnly: true },
    ],
  },
  {
    id: 'detail',
    title: '상세 분석',
    foldable: true,
    // 질문별 승패는 2차에서 여기로 옮겼다 — 질문 하나씩 보는 일은 AI 답변 화면이 맡고, 승·무·패와 감성 표는
    // 가끔 여는 상세 표다.
    items: [
      { label: '질문별 승패', to: '/question-winloss' },
      { label: '가시성 격차 분석', to: '/gap-analysis' },
      { label: '감성 분석', to: '/sentiment' },
      { label: 'URL 상세 분석', to: '/citations' },
      { label: 'AI 인용출처 분석', to: '/citation-sources' },
      { label: 'EEAT 분석', to: '/eeat' },
      { label: '경쟁 시계열', to: '/competitor-trends' },
      { label: 'AI 리퍼럴 트래픽', to: '/ai-referrals', customerOnly: true },
    ],
  },
  {
    id: 'settings',
    title: '설정',
    foldable: true,
    items: [
      { label: '브랜드 사실', to: '/brand-facts', customerOnly: true },
      { label: '질문 프롬프트 빌더', to: '/questions', customerOnly: true },
    ],
  },
]

/** 메뉴에 없는 고객 전용 화면 — 사이드바의 「브랜드 추가」. */
const EXTRA_CUSTOMER_ONLY = ['/brand-onboarding']

/** 경쟁사 보기(읽기 전용)에서 잠기는 화면인가. */
export function isCustomerOnlyPath(pathname: string): boolean {
  if (EXTRA_CUSTOMER_ONLY.includes(pathname)) return true
  return MENU.some((g) => g.items.some((i) => i.to === pathname && i.customerOnly))
}

/** 메뉴에 없는 화면의 이름 — 사이드바의 「브랜드 추가」로 들어간다. */
const EXTRA: Record<string, string> = { '/brand-onboarding': '브랜드 추가' }

/** 경로 표시용 — 지금 화면이 어느 묶음의 무엇인지. 메뉴에 없는 경로면 null. */
export function routeMeta(pathname: string): { group: string | null; label: string } | null {
  for (const g of MENU) {
    const item = g.items.find((i) => i.to === pathname)
    if (item) return { group: g.title ?? null, label: item.label }
  }
  return EXTRA[pathname] ? { group: null, label: EXTRA[pathname] } : null
}

/** 명령 창(Ctrl K)의 화면 목록 — 메뉴 순서 그대로, 묶음 이름을 함께. */
export function allScreens(competitorView = false): { label: string; to: string; group: string | null }[] {
  const out = MENU.flatMap((g) => g.items.map((i) => ({ label: i.label, to: i.to, group: g.title ?? null })))
  for (const [to, label] of Object.entries(EXTRA)) out.push({ label, to, group: null })
  return competitorView ? out.filter((s) => !isCustomerOnlyPath(s.to)) : out
}
