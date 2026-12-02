/**
 * Site AEO 「한눈에 보기」(src/lib/aeo/plainSummary.ts) 확인 — 진단 상태마다 한 줄 결론 · 지금 상태 · 해야 할 일 · 쉬운 풀이.
 *
 *   1) JS 렌더링(aiem.co 같은 경우): 막힘 결론 · 확인 불가 영역은 「나쁘다는 뜻은 아니에요」 · 다음 단계가 다시 진단 안내.
 *   2) 점수 띠: 80 이상 좋음 · 60 이상 보통 · 그 아래 손볼 것. AI 검색 로봇이 막히면 점수와 상관없이 그것부터.
 *   3) 접속 실패: 막힘 결론 · 사용자가 줄 자료가 할 일.
 *   4) 쉬운 풀이: canonical · SSR · 301 · JSON-LD를 찾고, 같은 풀이는 한 번만. 걸리는 시간 · 담당.
 *
 *   npx tsx scripts/verify-site-plain-summary.ts
 */
const { plainSummary, plainTerms, isJsRendered } = await import('../src/lib/aeo/plainSummary')
type AeoReport = import('../src/lib/aeo/types').AeoReport
type CategoryResult = import('../src/lib/aeo/types').CategoryResult
type RobotsAiAccess = import('../src/lib/aeo/robots').RobotsAiAccess

const checks: [string, boolean, string?][] = []
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail])

const cat = (id: CategoryResult['id'], score: CategoryResult['score'], max: number, judgment = '양호', issues: string[] = []): CategoryResult => ({
  id,
  name: id,
  score,
  maxScore: max,
  judgment,
  positives: [],
  issues: issues.map((t) => ({ title: t, evidence: '', quote: null, severity: 'medium', aiImpact: '' })),
})

const base = (over: Partial<AeoReport>): AeoReport => ({
  url: 'https://example.com/',
  analyzedAt: '2026-12-02T00:00:00.000Z',
  pageTitle: '가상',
  coreTopic: '가상',
  topicInferred: true,
  audience: '',
  audienceInferred: true,
  collectionMode: 'static',
  accessStatus: 'ok',
  accessFailure: null,
  overallScore: 70,
  grade: '보통',
  oneLiner: '',
  categories: [],
  strengths: [],
  problems: [],
  recommendations: [],
  contentSuggestions: null,
  citableSentences: [],
  verdict: null,
  limitations: [],
  disclaimer: '',
  source: 'heuristic',
  pageType: 'product',
  bodyWordCount: 500,
  ...over,
})

const robotsOpen: RobotsAiAccess = {
  searchBlocked: [],
  trainingBlocked: [],
  searchTotal: 11,
  trainingTotal: 6,
  searchBots: [],
  trainingBots: [],
}

// ── 1. JS 렌더링 ──
{
  const js = 'JS 렌더링 — 정적 수집으로 본문 미확인'
  const r = base({
    overallScore: null,
    grade: '확인 불가 · JS 렌더링',
    bodyWordCount: 0,
    categories: [cat('crawler', 23, 26, '양호. canonical이 없습니다'), cat('content', 'unknown', 22, js), cat('eeat', 'unknown', 18, js), cat('structured', 'unknown', 15, js), cat('technical', 'unknown', 12, js), cat('agent', 'unknown', 7, js)],
    recommendations: [
      { priority: 1, workType: 'dev', task: 'canonical을 https://aiem.co/ 한 주소로 고정하고 HTTP→HTTPS 301을 거세요.', expectedEffect: '동일 문서의 수집 신호가 한 URL로 모입니다.', difficulty: '낮음', before: null, after: null },
      { priority: 2, workType: 'dev', task: '핵심 본문을 서버 렌더링(SSR/prerender)으로 HTML에 함께 출력하세요.', expectedEffect: 'JS 미실행 크롤러에도 콘텐츠가 노출됩니다.', difficulty: '높음', before: null, after: null },
    ],
  })
  const s = plainSummary(r, robotsOpen)
  ok('JS: 판별', isJsRendered(r))
  ok('JS: 막힘 결론 · 문은 열림 · 글이 안 보임', s.tone === 'blocked' && s.headline.includes('문은 열려') && s.headline.includes('글이 안 보이는'), s.headline)
  ok('JS: AI 출입 허용 좋음(로봇 11종)', s.rows[0]!.key === 'robots' && s.rows[0]!.status === 'good' && s.rows[0]!.text.includes('11종'))
  const content = s.rows.find((x) => x.key === 'content')!
  ok('JS: 확인 불가 영역은 「나쁘다는 뜻은 아니에요」', content.status === 'unknown' && content.text.includes('나쁘다는 뜻은 아니에요'))
  ok('JS: 영역 쉬운 이름', s.rows.some((x) => x.label.startsWith('믿을 만한 정보인가')) && s.rows.some((x) => x.label.includes('AI용 안내표')))
  ok('JS: 글 보이게 고치기를 1번으로(엔진 순서는 대표 주소가 먼저)', s.todos.length === 2 && s.todos[0]!.task.includes('SSR') && s.todos[0]!.time === '며칠 이상' && s.todos[1]!.time === '30분 ~ 반나절')
  ok('JS: 담당', s.todos.every((t) => t.who === '홈페이지 개발자'))
  ok('JS: 1번 쉬운 풀이 서버 렌더링', s.todos[0]!.terms.some((x) => x.term.startsWith('서버 렌더링')))
  ok('JS: 2번 쉬운 풀이 canonical · 301 · HTTPS', ['canonical', '301 리다이렉트', 'HTTPS'].every((t) => s.todos[1]!.terms.some((x) => x.term === t)), JSON.stringify(s.todos[1]!.terms.map((x) => x.term)))
  ok('JS: 다음 단계 = 1번 하고 다시 진단', s.next.startsWith('1번(글이 처음부터 보이게 고치기)') && s.next.includes('다시 진단'), s.next)
}

// ── 2. 점수 띠 · 로봇 막힘 ──
{
  const cats = [cat('crawler', 26, 26), cat('content', 20, 22), cat('eeat', 9, 18, '부족', ['작성자 정보가 없습니다']), cat('structured', 15, 15), cat('technical', 10, 12), cat('agent', 5, 7)]
  const good = plainSummary(base({ overallScore: 85, categories: cats }), robotsOpen)
  ok('띠: 85 → 좋음', good.tone === 'good' && good.headline.includes('85점'))
  const eeat = good.rows.find((x) => x.key === 'eeat')!
  ok('띠: 50% 영역은 손볼 것 · 가장 큰 문제', eeat.status === 'fix' && eeat.text.includes('작성자 정보가 없습니다'))
  ok('띠: 91% 영역은 좋음', good.rows.find((x) => x.key === 'content')!.status === 'good')
  ok('띠: 65 → 보통', plainSummary(base({ overallScore: 65, categories: cats }), robotsOpen).tone === 'ok')
  ok('띠: 40 → 손볼 것', plainSummary(base({ overallScore: 40, categories: cats }), robotsOpen).tone === 'fix')
  const blocked = plainSummary(base({ overallScore: 90, categories: cats }), { ...robotsOpen, searchBlocked: ['OAI-SearchBot', 'PerplexityBot'] })
  ok('로봇 막힘: 점수가 높아도 그것부터', blocked.tone === 'fix' && blocked.headline.includes('막혀') && blocked.rows[0]!.status === 'fix' && blocked.rows[0]!.text.includes('PerplexityBot'))
  const noRobots = plainSummary(base({ overallScore: 85, categories: cats }))
  ok('로봇 판정 없음: 영역 점수로 대신', noRobots.rows[0]!.status === 'good')
  ok('할 일 없음: 다음 단계 안내', noRobots.todos.length === 0 && noRobots.next.includes('다시 진단'))
}

// ── 3. 접속 실패 ──
{
  const s = plainSummary(
    base({
      accessStatus: 'failed',
      overallScore: null,
      accessFailure: { status: '403 차단', cause: '방화벽이 막았습니다', technical: '', neededFromUser: '방화벽에서 진단 도구 주소를 허용해 주세요', howToRetry: '허용 뒤 다시 진단하세요' },
    }),
  )
  ok('실패: 막힘 결론', s.tone === 'blocked' && s.headline.includes('들어가지 못해'))
  ok('실패: 상태 · 할 일 · 다음 단계', s.rows[0]!.text.includes('403 차단') && s.todos[0]!.task.includes('방화벽') && s.next.includes('다시 진단'))
}

// ── 4. 쉬운 풀이 ──
{
  const t = plainTerms('JSON-LD 스키마를 넣고 robots.txt와 sitemap, meta description, H1을 정리하세요')
  const names = t.map((x) => x.term)
  ok('풀이: 여러 용어', ['JSON-LD(구조화 데이터)', 'robots.txt', '사이트맵', '메타 설명', 'H1 · H2(제목 · 소제목)'].every((n) => names.includes(n)), names.join(','))
  ok('풀이: 같은 풀이는 한 번만(JSON-LD · 스키마)', names.filter((n) => n.startsWith('JSON-LD')).length === 1)
  ok('풀이: 용어 없으면 빈 목록', plainTerms('소개 글을 더 자세히 쓰세요').length === 0)
}

let failed = 0
for (const [label, cond, detail] of checks) {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`)
  if (!cond) failed += 1
}
if (failed > 0) {
  console.error(`\n${failed}건 실패`)
  process.exit(1)
}
console.log(`\n모두 통과 (${checks.length}건)`)
