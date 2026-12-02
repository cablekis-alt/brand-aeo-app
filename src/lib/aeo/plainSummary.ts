import type { RobotsAiAccess } from './robots'
import type { AeoReport, CategoryId, CategoryResult, Recommendation } from './types'

/**
 * Site AEO 진단을 쉬운 말로 — 결과 맨 위 「한눈에 보기」(components/SitePlainSummary.tsx).
 *
 * 왜: 진단 리포트가 도구가 보는 순서와 말(크롤러 · JS 렌더링 · canonical · SSR · E-E-A-T)로 쓰여 고객이 읽지 못했다(2026-12-02 aiem.co
 * 「진단 내용이 너무 어렵다」). 사장님이 알고 싶은 것은 「문제가 있나 · 뭘 해야 하나 · 누가 얼마나 걸리나」다.
 * 점수 · 진단은 바꾸지 않는다 — 같은 리포트를 다른 말로 보여 줄 뿐이다(AI를 부르지 않는다). 개선 작업 문장은 진단 엔진이 쓴 것을 그대로
 * 두고, 그 안의 전문 용어만 「쉬운 풀이」로 옆에 단다.
 */

export type PlainStatus = 'good' | 'ok' | 'fix' | 'unknown'
export type PlainTone = 'good' | 'ok' | 'fix' | 'blocked'

export const PLAIN_STATUS_LABEL: Record<PlainStatus, string> = { good: '좋음', ok: '보통', fix: '손볼 것', unknown: '확인 불가' }
export const PLAIN_STATUS_ICON: Record<PlainStatus, string> = { good: '✅', ok: '🟡', fix: '⚠️', unknown: '❓' }

export interface PlainRow {
  key: CategoryId | 'robots'
  label: string
  status: PlainStatus
  text: string
}

export interface PlainTerm {
  term: string
  meaning: string
}

export interface PlainTodo {
  n: number
  who: string
  task: string
  terms: PlainTerm[]
  effect: string
  time: string
}

export interface PlainSummary {
  tone: PlainTone
  headline: string
  rows: PlainRow[]
  todos: PlainTodo[]
  next: string
}

/** 영역 이름 → 쉬운 이름 · 무엇을 보나(상태 문장 앞부분). */
const AREA: Record<CategoryId, { label: string; what: string }> = {
  crawler: { label: 'AI가 찾아와 읽을 수 있나', what: '검색 · AI 로봇이 페이지를 가져가 색인할 수 있는지' },
  content: { label: '내용이 AI가 인용하기 좋게 정리됐나', what: '제목 · 소제목 · 질문과 바로 답하는 문장이 있는지' },
  eeat: { label: '믿을 만한 정보인가 (작성자 · 날짜 · 연락처)', what: '누가 언제 쓴 글인지, 회사 정보가 드러나는지' },
  structured: { label: 'AI용 안내표가 있나 (구조화 데이터)', what: '회사 · 상품 정보를 AI가 바로 읽는 안내표(JSON-LD)가 있는지' },
  technical: { label: '기본 기술 상태', what: '대표 주소 · 보안 연결(HTTPS) · 검색 결과 설명 문구 같은 기본기' },
  agent: { label: 'AI 비서가 쓰기 쉬운가', what: '버튼 · 링크 · 입력 칸 · 이미지 설명이 기계도 알아보게 돼 있는지' },
}
const AREA_ORDER: CategoryId[] = ['crawler', 'content', 'eeat', 'structured', 'technical', 'agent']

/** 전문 용어 풀이 — 개선 작업 문장에 들어 있으면 옆에 단다. 앞의 것부터 찾고, 같은 풀이는 한 번만. */
const GLOSSARY: { re: RegExp; term: string; meaning: string }[] = [
  { re: /SSR|prerender|프리렌더|서버\s*렌더링/i, term: '서버 렌더링(SSR · prerender)', meaning: '화면이 뜬 뒤 그리는 대신, 처음부터 글이 들어 있는 페이지를 보내기' },
  { re: /JS\s*렌더링|자바스크립트\s*렌더링|JavaScript/i, term: 'JS 렌더링', meaning: '페이지가 뜬 뒤 글을 나중에 그리는 방식 — 많은 AI 로봇에는 빈 페이지로 보임' },
  { re: /canonical/i, term: 'canonical', meaning: '같은 페이지가 여러 주소로 열릴 때 「대표 주소는 이것」이라고 알려 주는 표시' },
  { re: /\b301\b/, term: '301 리다이렉트', meaning: '옛 주소로 들어오면 새 주소로 자동으로 옮겨 주기' },
  { re: /HTTPS/i, term: 'HTTPS', meaning: '자물쇠 표시가 붙는 보안 연결' },
  { re: /JSON-?LD|schema|스키마|구조화\s*데이터/i, term: 'JSON-LD(구조화 데이터)', meaning: '회사 · 상품 정보를 AI가 바로 읽도록 정해진 형식으로 적은 안내표' },
  { re: /robots\.txt/i, term: 'robots.txt', meaning: '어떤 로봇이 사이트에 들어와도 되는지 적은 출입 규칙 파일' },
  { re: /noindex/i, term: 'noindex', meaning: '「검색 결과에 싣지 마세요」라는 표시 — 붙어 있으면 AI 검색에도 안 나옴' },
  { re: /llms\.txt/i, term: 'llms.txt', meaning: 'AI에게 사이트의 중요한 페이지를 알려 주는 안내 파일' },
  { re: /sitemap|사이트맵/i, term: '사이트맵', meaning: '사이트의 페이지 목록 — 로봇이 빠짐없이 찾아가게 해 줌' },
  { re: /meta\s*description|메타\s*설명|description/i, term: '메타 설명', meaning: '검색 결과에 제목 아래 뜨는 한두 줄 소개 문구' },
  { re: /\bH1\b|\bH2\b|소제목/i, term: 'H1 · H2(제목 · 소제목)', meaning: '글의 큰 제목과 소제목 — AI가 내용 구조를 이것으로 파악' },
  { re: /\bOG\b|Open\s*Graph/i, term: 'OG 태그', meaning: '링크를 공유할 때 뜨는 제목 · 사진 · 설명 미리보기 정보' },
  { re: /E-?E-?A-?T/i, term: 'E-E-A-T', meaning: '경험 · 전문성 · 권위 · 신뢰 — 누가 쓴 믿을 만한 글인지' },
  { re: /\balt\b|대체\s*텍스트/i, term: '이미지 설명(alt)', meaning: '그림을 못 보는 기계에게 그림 내용을 글로 알려 주는 설명' },
  { re: /FAQ|자주\s*묻는/i, term: 'FAQ', meaning: '자주 묻는 질문과 답 — AI가 그대로 인용하기 좋은 형식' },
  { re: /hreflang/i, term: 'hreflang', meaning: '같은 내용의 다른 언어 페이지가 어디 있는지 알려 주는 표시' },
]

export function plainTerms(text: string): PlainTerm[] {
  const out: PlainTerm[] = []
  for (const g of GLOSSARY) {
    if (g.re.test(text) && !out.some((t) => t.term === g.term)) out.push({ term: g.term, meaning: g.meaning })
  }
  return out
}

const TIME: Record<Recommendation['difficulty'], string> = { 낮음: '30분 ~ 반나절', 중간: '하루 ~ 이틀', 높음: '며칠 이상' }
const WHO: Record<Recommendation['workType'], string> = { dev: '홈페이지 개발자', content: '콘텐츠 담당' }

/** JS 렌더링으로 본문을 못 읽은 진단인가 — 진단 엔진이 등급 · 영역 판단에 남기는 말로 가린다(scoreAeo.ts). */
export function isJsRendered(report: Pick<AeoReport, 'grade' | 'categories'>): boolean {
  return /JS\s*렌더링/.test(report.grade ?? '') || report.categories.some((c) => /JS\s*렌더링/.test(c.judgment))
}

function areaStatus(c: CategoryResult): PlainStatus {
  if (typeof c.score !== 'number' || c.maxScore <= 0) return 'unknown'
  const r = c.score / c.maxScore
  return r >= 0.8 ? 'good' : r >= 0.6 ? 'ok' : 'fix'
}

function areaText(c: CategoryResult, status: PlainStatus, js: boolean): string {
  const a = AREA[c.id]
  if (status === 'unknown') {
    return js
      ? '페이지 글이 AI 로봇에게 보이지 않아 채점하지 못했어요. 나쁘다는 뜻은 아니에요 — 글이 보이게 고친 뒤 다시 진단하면 나옵니다.'
      : '이번 진단에서는 확인하지 못했어요.'
  }
  const top = c.issues[0]?.title
  if (status === 'good') return `${a.what} — 잘 돼 있어요.`
  if (status === 'ok') return `${a.what} — 대체로 괜찮지만 보완할 점이 있어요${top ? `(예: ${top})` : ''}.`
  return `${a.what} — 부족해요${top ? `. 가장 큰 문제: ${top}` : ''}.`
}

function robotsRow(robots: RobotsAiAccess | null | undefined, crawler: CategoryResult | undefined): PlainRow {
  if (robots) {
    const blocked = robots.searchBlocked.length
    if (blocked === 0) {
      return {
        key: 'robots',
        label: 'AI 출입 허용',
        status: 'good',
        text: `ChatGPT · Perplexity · Claude · Gemini 등 AI 검색 로봇 ${robots.searchTotal}종이 모두 사이트에 들어올 수 있어요.`,
      }
    }
    return {
      key: 'robots',
      label: 'AI 출입 허용',
      status: 'fix',
      text: `AI 검색 로봇 ${robots.searchTotal}종 가운데 ${blocked}종이 막혀 있어요(${robots.searchBlocked.slice(0, 4).join(', ')}${blocked > 4 ? ' 등' : ''}). 막힌 AI의 답에는 이 사이트가 나올 수 없어요.`,
    }
  }
  const status = crawler ? areaStatus(crawler) : 'unknown'
  return { key: 'robots', label: 'AI 출입 허용', status, text: status === 'unknown' ? '출입 규칙 파일(robots.txt)을 확인하지 못했어요.' : 'AI 로봇 출입 규칙은 진단 점수에 반영했어요.' }
}

/** 진단 리포트 → 쉬운 요약. robots는 화면이 따로 읽은 출입 규칙 판정(없으면 영역 점수로 대신 말한다). */
export function plainSummary(report: AeoReport, robots?: RobotsAiAccess | null): PlainSummary {
  if (report.accessStatus === 'failed' || report.accessFailure) {
    const f = report.accessFailure
    return {
      tone: 'blocked',
      headline: '이 페이지에 들어가지 못해 진단하지 못했어요. AI 검색 로봇도 같은 이유로 못 들어갈 수 있어요.',
      rows: [
        {
          key: 'crawler',
          label: '페이지 접속',
          status: 'fix',
          text: f ? `${f.status} — ${f.cause}` : '페이지를 열지 못했어요.',
        },
      ],
      todos: f
        ? [{ n: 1, who: '홈페이지 관리자', task: f.neededFromUser, terms: plainTerms(f.neededFromUser), effect: '진단과 AI 로봇 접속이 가능해져요.', time: '확인 필요' }]
        : [],
      next: f?.howToRetry || '주소를 확인하고 다시 진단해 주세요.',
    }
  }

  const js = isJsRendered(report)
  const byId = new Map(report.categories.map((c) => [c.id, c]))
  const rows: PlainRow[] = [robotsRow(robots, byId.get('crawler'))]
  for (const id of AREA_ORDER) {
    const c = byId.get(id)
    if (!c) continue
    const status = areaStatus(c)
    rows.push({ key: id, label: AREA[id].label, status, text: areaText(c, status, js) })
  }

  const blockedSearch = (robots?.searchBlocked.length ?? 0) > 0
  const score = report.overallScore
  let tone: PlainTone
  let headline: string
  if (js) {
    tone = 'blocked'
    headline = blockedSearch
      ? 'AI가 들어오는 문 일부가 막혀 있고, 들어와도 읽을 글이 보이지 않는 상태예요.'
      : 'AI가 들어오는 문은 열려 있는데, 들어와서 읽을 글이 안 보이는 상태예요. 페이지 글이 화면이 뜬 뒤에 그려지는 방식이라, 많은 AI 검색 도구에는 빈 페이지로 보여요.'
  } else if (score === null) {
    tone = 'blocked'
    headline = '페이지 글을 읽지 못해 내용은 채점하지 못했어요.'
  } else if (blockedSearch) {
    tone = 'fix'
    headline = `AI 검색 로봇 일부가 막혀 있어요. 막힌 AI의 답에는 이 사이트가 나올 수 없으니 이것부터 풀어야 해요(지금 ${score}점).`
  } else if (score >= 80) {
    tone = 'good'
    headline = `AI 검색에 대비가 잘 돼 있어요(${score}점). 아래 몇 가지만 다듬으면 돼요.`
  } else if (score >= 60) {
    tone = 'ok'
    headline = `AI가 읽을 수는 있지만 인용되기엔 아쉬운 점이 있어요(${score}점). 아래 순서대로 보완하세요.`
  } else {
    tone = 'fix'
    headline = `AI 검색에 대비가 많이 부족해요(${score}점). 아래 할 일부터 차례로 하세요.`
  }

  // JS 렌더링이면 「글이 처음부터 보이게」 작업이 가장 중요하다 — 진단 엔진은 쉬운 일(대표 주소 등)을 앞에 두기도 해서 앞으로 옮긴다.
  const isRenderFix = (r: Recommendation) => /SSR|prerender|프리렌더|서버\s*렌더링/i.test(r.task)
  const ordered = js ? [...report.recommendations.filter(isRenderFix), ...report.recommendations.filter((r) => !isRenderFix(r))] : report.recommendations
  const todos: PlainTodo[] = ordered.map((r, i) => ({
    n: i + 1,
    who: WHO[r.workType],
    task: r.task,
    terms: plainTerms(`${r.task} ${r.expectedEffect}`),
    effect: r.expectedEffect,
    time: TIME[r.difficulty] ?? r.difficulty,
  }))

  const first = todos[0]
  const renderN = js ? ordered.findIndex(isRenderFix) + 1 : 0
  const next = js
    ? `${renderN > 0 ? `${renderN}번(글이 처음부터 보이게 고치기)` : '페이지 글이 처음부터 보이게 고친 것'}을 한 뒤 다시 진단하면, 지금 「확인 불가」인 내용 · 신뢰도 점수가 나와요.`
    : first
      ? `1번부터 하고 다시 진단해 점수가 오르는지 확인하세요.`
      : '지금 상태를 유지하면서, 새 글을 올릴 때마다 다시 진단해 보세요.'

  return { tone, headline, rows, todos, next }
}
