import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import EntityMatchPanel from '../components/EntityMatchPanel'
import SiteReportView from '../components/SiteReportView'
import { useTenant } from '../context/useTenant'
import { checkEntityMatch, pageMentionsBrand, type EntityMatchReport } from '../lib/aeo/entityMatch'
import {
  findTenantByDomain,
  looksLikeUrl,
  resolveWithoutNetwork,
  subjectBrand,
  tenantSiteUrl,
  toHttpsUrl,
  type ResolvedTarget,
} from '../lib/aeo/resolveTarget'
import { evaluateAeo, unevaluableReport } from '../lib/aeo/scoreAeo'
import { robotsAiAccess, type RobotsAiAccess } from '../lib/aeo/robots'
import { extractPage } from '../lib/aeo/extractPage'
import { fetchPage } from '../lib/aeo/fetchPage'
import { inferBrandDomain, saveSiteScore, type TenantSummary } from '../lib/api'
import { siteDifference } from '../lib/comparability'
import { parsePublicHttpUrl } from '../lib/aeo/netGuard'
import type { AeoReport, AuditContext } from '../lib/aeo/types'

/** 선택한 브랜드의 대표 주소를 진단용 https URL로. 등록된 브랜드 페이지가 소유 도메인을 이긴다. */
function brandSiteUrl(tenant: TenantSummary | undefined): string {
  return tenant ? (tenantSiteUrl(tenant) ?? '') : ''
}

/** 인쇄 머리말의 진단 시각 — 한국 시각 「2026-10-25 10:35」. 종이는 연도까지 있어야 언제 것인지 안다. */
function printedAt(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : new Date(t + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')
}

/**
 * 인쇄 머리말 제목 — 진단한 주소(스킴 · 끝 「/」 뺌). 페이지 제목은 쓰지 않는다: 수집에 실패하면 「확인 불가」,
 * 제목이 없으면 「(제목 없음)」, 봇 차단이면 차단 화면의 제목이 들어 있어 문서 제목으로 읽히면 틀린 말이 된다.
 */
function printedAddress(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}

/**
 * 엔티티 일치 결과. 등록되지 않은 주소를 고른 브랜드로 대신 판정하려 했는데 페이지에 그 브랜드 이름이 한 번도
 * 없으면 판정하지 않고(skipped) 이유만 남긴다.
 */
type EntityResult = { kind: 'checked'; report: EntityMatchReport } | { kind: 'skipped'; brandName: string }

export default function SiteDiagnosis() {
  const { tenant, tenants } = useTenant()
  // 상호 추론은 데스크톱에서만 — Vercel 리전에서는 한국 사업체 회상이 신뢰할 수 없다.
  const isElectron = typeof window !== 'undefined' && Boolean(window.electron?.isElectron)

  const [url, setUrl] = useState(() => brandSiteUrl(tenant))
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<AeoReport | null>(null)
  // 엔티티 일치는 총점과 분리해 따로 담는다 — scoreAeo를 거치지 않으므로 배점에 영향이 없다.
  const [entity, setEntity] = useState<EntityResult | null>(null)
  // 입력을 무엇으로 해석했는지(URL/등록 브랜드/추론) — 추론 결과를 조용히 진단하지 않기 위해 표시한다.
  const [resolved, setResolved] = useState<ResolvedTarget | null>(null)
  /*
   * 주차 기록 결과 — 진단은 됐는데 기록이 안 된 경우를 화면이 말해야 한다.
   *
   * 남의 페이지나 미등록 주소를 진단하는 일이 흔하고(경쟁사 확인), 그건 기록하면 **안 된다**.
   * 조용히 건너뛰면 "왜 추이가 안 생기지"가 되고, 조용히 저장하면 남의 점수가 우리 추이에 섞인다.
   * 그래서 건너뛴 이유까지 한 줄로 남긴다.
   */
  const [saveNote, setSaveNote] = useState<{ tone: 'ok' | 'skip' | 'fail'; text: string } | null>(null)
  /*
   * 크롤러 접근 현황 — 점수 안에 묻혀 있던 봇 단위 판정을 밖으로 꺼낸다.
   *
   * 지금은 「AI 크롤러 접근·색인」 점수(26점)에 반영만 되고, 어떤 봇이 막혔는지는 지적 사항
   * 문장에서만 스쳐 지나간다. 고객이 가장 먼저 확인해야 할 사실인데 찾아 읽어야 했다.
   *
   * 읽기 전용이다. 이건 **고객 사이트의 robots.txt를 읽은 결과**이고 우리가 바꿀 수 없다.
   * 토글로 그리면 "여기서 끄면 차단된다"로 읽혀 거짓 약속이 된다.
   */
  const [robots, setRobots] = useState<RobotsAiAccess | null>(null)
  // 입력 옆에 보여줄 해석 미리보기. 등록 브랜드는 호출 없이 즉시 알 수 있어 타이핑 중에 보여준다.
  // 렌더마다 계산하는 파생값이다(effect로 저장하면 한 박자 늦게 따라온다).
  const typed = url.trim()
  const preview = typed && !looksLikeUrl(typed) ? resolveWithoutNetwork(typed, tenants, tenant) : null

  // 브랜드를 바꾸면 그 브랜드의 소유 도메인으로 분석 URL을 채우고, 이전 진단 결과는 비운다.
  // 이펙트로 하면 새 브랜드 화면에 옛 주소 · 결과가 한 번 그려진다 — 렌더 중에 직전 브랜드와 견줘 바로 비운다.
  const tenantKey = tenant?.tenantId
  const [urlTenantKey, setUrlTenantKey] = useState(tenantKey)
  if (urlTenantKey !== tenantKey) {
    setUrlTenantKey(tenantKey)
    setUrl(brandSiteUrl(tenant))
    setReport(null)
    setEntity(null)
    setResolved(null)
    setError(null)
    setSaveNote(null)
    setRobots(null)
  }

  /**
   * 이 진단을 어느 브랜드의 이번 주 Site AEO Score로 남길지 정하고 기록한다.
   *
   * 주인은 **드롭다운 선택이 아니라 진단한 주소**가 정한다 — subjectBrand가 엔티티 일치에서
   * 하는 판단과 같은 이유다. 경쟁사 URL을 넣고 진단한 값이 우리 추이에 들어가면 그래프가
   * 조용히 거짓이 된다. 서버도 같은 검사를 한 번 더 한다(방어선 둘).
   */
  async function recordWeeklyScore(target: ResolvedTarget, evaluated: AeoReport) {
    if (!isElectron) {
      setSaveNote({ tone: 'skip', text: '주차 기록은 데스크톱 앱에서만 남습니다 — 이 진단은 저장되지 않았습니다.' })
      return
    }
    const owner =
      target.source === 'tenant' && target.tenantId
        ? (tenants.find((t) => t.tenantId === target.tenantId) ?? null)
        : findTenantByDomain(target.url, tenants, tenant)
    if (!owner) {
      setSaveNote({
        tone: 'skip',
        text: '등록된 브랜드의 소유 주소가 아니라 주차 기록에 남기지 않았습니다(진단 결과는 아래에 그대로 있습니다).',
      })
      return
    }
    // 총점이 없는 진단은 기록하지 않는다 — 0점으로도 중간값으로도 적지 않는다.
    if (evaluated.overallScore === null) {
      setSaveNote({ tone: 'skip', text: '총점이 나오지 않아 주차 기록에 남기지 않았습니다.' })
      return
    }
    const saved = await saveSiteScore(owner.tenantId, {
      score: evaluated.overallScore,
      grade: evaluated.grade,
      url: evaluated.url,
      pageTitle: evaluated.pageTitle,
      collectionMode: evaluated.collectionMode,
      categories: evaluated.categories.map((c) => ({
        id: c.id,
        name: c.name,
        score: typeof c.score === 'number' ? c.score : null,
        maxScore: c.maxScore,
      })),
    })
    if ('error' in saved) {
      setSaveNote({ tone: 'fail', text: `주차 기록에 실패했습니다 — ${saved.error}` })
      return
    }
    /*
     * 직전 진단과의 증감 — 같은 페이지(주소)를 같은 방식으로 잰 진단끼리만(siteComparable · 정기진단 보고서 Site 칸과 같은 규칙).
     * 실측 ktcorp corp.kt.com 57 → www.kt.com 0이 「-57」로 찍혔다. 직전 진단은 바로 전 주가 아닐 수 있어 「전주」라고 하지 않는다.
     */
    const weeks = Object.keys(saved.scores).sort()
    const prevWeek = weeks.filter((w) => w < saved.weekOf).at(-1)
    const prevRecord = prevWeek ? saved.scores[prevWeek] : undefined
    const siteDiff = prevRecord ? siteDifference(prevRecord, { url: evaluated.url, collectionMode: evaluated.collectionMode }) : null
    const change = prevRecord ? evaluated.overallScore - prevRecord.score : 0
    const delta = !prevRecord
      ? ' · 첫 기록이라 견줄 직전 진단이 없습니다'
      : siteDiff
        ? ` · 직전 진단(${prevWeek})과 ${siteDiff === '주소' ? '주소가' : `${siteDiff}이`} 달라 견주지 않습니다`
        : ` · 직전 진단(${prevWeek}) ${prevRecord.score}점 대비 ${change >= 0 ? '+' : ''}${change}`
    setSaveNote({
      tone: 'ok',
      text: `${owner.brandName}의 ${saved.weekOf} Site AEO Score로 기록했습니다${delta}.`,
    })
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setReport(null)
    setEntity(null)
    setResolved(null)
    setSaveNote(null)
    setRobots(null)

    setBusy(true)
    try {
      // ①URL → ②등록 브랜드명 → ③추론. 앞의 둘은 호출이 없다.
      let target = resolveWithoutNetwork(url, tenants, tenant)
      if (!target) {
        if (!isElectron) {
          setError('URL을 입력하세요. 상호로 도메인을 찾는 기능은 데스크톱 앱에서만 동작합니다(웹에서는 결과를 신뢰할 수 없습니다).')
          return
        }
        const inferred = await inferBrandDomain(url.trim(), tenant?.region ?? '')
        if (!inferred?.domain?.trim()) {
          setError(`「${url.trim()}」의 공식 도메인을 찾지 못했습니다. URL을 직접 입력하세요.`)
          return
        }
        target = { url: toHttpsUrl(inferred.domain), source: 'infer', brandName: inferred.brandName || url.trim() }
      }
      setResolved(target)

      const parsed = parsePublicHttpUrl(target.url)
      if (!parsed.ok) {
        setError(parsed.error)
        return
      }
      const context: AuditContext = { topicOrQuery: topic.trim(), audience: '', competitorUrls: [] }
      const payload = await fetchPage(parsed.href)
      if (payload.fetchError && !payload.html) {
        setReport(
          unevaluableReport(parsed.href, {
            status: '수집 실패',
            cause: payload.fetchError,
            technical: '수집 프록시가 HTML을 반환하지 못했습니다.',
            neededFromUser: '본문 HTML, 또는 접근 가능한 공개 URL, 필요 시 스크린샷.',
            howToRetry: '사설 IP가 아닌 공개 HTTPS 페이지인지 확인한 뒤 다시 시도하세요.',
          }),
        )
        return
      }
      const signals = extractPage({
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
      const evaluated = evaluateAeo(signals, context)
      setReport(evaluated)
      // 점수와 **같은 함수**로 낸다 — 화면이 따로 계산하면 점수와 다른 말을 할 수 있다.
      setRobots(robotsAiAccess(signals.robotsTxt, signals.finalUrl || signals.requestedUrl))
      await recordWeeklyScore(target, evaluated)
      // 판정 기준은 **진단한 페이지의 주체 브랜드**다. 드롭다운 선택을 그대로 쓰면 상호를 넣거나
      // 남의 URL을 넣었을 때 짝이 어긋난다(뷰성형외과 페이지를 t'order 기준으로 판정하는 일).
      const subject = subjectBrand(target, tenants, tenant)
      // 고른 브랜드로 대신 정한 주소는 페이지가 그 브랜드를 부를 때만 판정한다 — 상관없는 남의 사이트(군산각을 고른 채
      // 진단한 컴북스)에 「title · og:site_name에 군산각을 넣으라」고 권하면 안 된다.
      if (subject?.viaSelected && !pageMentionsBrand(signals, subject.brandName, subject.aliases)) {
        setEntity({ kind: 'skipped', brandName: subject.brandName })
      } else {
        const checked = subject ? checkEntityMatch(signals, subject.brandName, subject.aliases) : null
        setEntity(checked ? { kind: 'checked', report: checked } : null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '진단 중 오류가 발생했습니다.')
    } finally {
      setBusy(false)
    }
  }

  // AI 출입 규칙(robots.txt) 판정 상자 — 결과의 「상세 진단(개발자용)」 맨 위에 넣는다(로봇 이름 목록은 개발자용이다). 쉬운 요약의
  // 「AI 출입 허용」 줄은 같은 판정을 robots로 받는다.
  const crawlerPanel = robots ? (
    <section className="crawler-panel">
      <h3>AI 크롤러 접근</h3>
      <p className="hint" style={{ marginTop: 0 }}>
        이 페이지의 <code>robots.txt</code>를 읽은 결과입니다.{' '}
        {/* 「여기서 바꿀 수 없습니다」는 화면 조작 안내라 종이에는 싣지 않는다 — 판정의 출처(robots.txt)는 남긴다. */}
        <span className="no-print">
          <b>읽기 전용</b>이며 여기서 바꿀 수 없습니다 — 고객 사이트의 파일이므로 수정은 그쪽에서 해야 합니다.{' '}
        </span>
        아래 점수의 「AI 크롤러 접근·색인」이 이 판정을 그대로 씁니다.
      </p>
      <div className="crawler-groups">
        <div>
          <p className="crawler-head">
            답변·검색 봇
            <span className="muted"> — 라이브 인용·노출을 만듭니다. 여기가 막히면 치명적입니다.</span>
          </p>
          <ul className="crawler-list">
            {robots.searchBots.map((b) => (
              <li key={b.name} className={b.allowed ? 'ok' : 'no'}>
                <span aria-hidden="true">{b.allowed ? '✓' : '✕'}</span>
                {b.name}
                <span className="sr-only">{b.allowed ? ' 허용' : ' 차단'}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="crawler-head">
            학습 봇
            <span className="muted"> — 차단해도 노출에는 거의 영향이 없습니다.</span>
          </p>
          <ul className="crawler-list">
            {robots.trainingBots.map((b) => (
              <li key={b.name} className={b.allowed ? 'ok' : 'no'}>
                <span aria-hidden="true">{b.allowed ? '✓' : '✕'}</span>
                {b.name}
                <span className="sr-only">{b.allowed ? ' 허용' : ' 차단'}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  ) : null

  return (
    <>
      <p className="brand no-print">실행</p>
      <h1 className="no-print">Site AEO Checker</h1>
      <p className="lead no-print">
        단일 페이지 URL의 AI 검색 대응 준비도를 6개 영역, 100점 만점으로 진단합니다. 브랜드 가시성(주간 파이프라인)과
        달리, 지금 이 페이지의 HTML을 직접 수집해 즉시 채점합니다. 실제 인용·노출·순위를 예측하지 않습니다.
      </p>

      <form className="site-form no-print" onSubmit={handleSubmit}>
        <label className="field">
          <span>{isElectron ? '분석 URL 또는 브랜드명' : '분석 URL'}</span>
          <input
            type="text"
            inputMode="url"
            autoComplete="url"
            placeholder={isElectron ? 'https://example.com 또는 삼성서울병원' : 'https://example.com'}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              // 입력이 바뀌면 앞선 결과는 다른 URL의 것이다 — 남겨두면 입력과 결과가 어긋난다
              // (해석 줄이 옛 도메인을 가리키거나, 옛 리포트가 새 입력 아래 남는다).
              if (report || resolved || error) {
                setReport(null)
                setEntity(null)
                setResolved(null)
                setError(null)
              }
            }}
            required
          />
          {isElectron && typed && !looksLikeUrl(typed) && (
            <span className="resolve-line">
              {resolved && resolved.source !== 'url' ? (
                <>
                  <b>→ {resolved.url}</b>{' '}
                  {resolved.source === 'tenant'
                    ? `· 등록 브랜드 「${resolved.brandName}」`
                    : `· 「${resolved.brandName}」로 찾은 도메인 (추론값이므로 맞는 사이트인지 확인하세요)`}
                </>
              ) : preview ? (
                <>
                  <b>→ {preview.url}</b> · 등록 브랜드 「{preview.brandName}」 — 추가 호출 없이 바로 진단합니다
                </>
              ) : (
                <>→ 진단할 때 공식 도메인을 찾습니다 (판단 엔진 호출 1회)</>
              )}
            </span>
          )}
          <span className="hint">
            선택한 브랜드의 소유 도메인이 자동 입력됩니다 — 다른 페이지를 진단하려면 URL을 바꾸세요.
            {isElectron && (
              <>
                {' '}
                <b>상호를 넣어도 됩니다</b> — 등록된 브랜드면 그 도메인을 바로 쓰고, 아니면 공식 도메인을 찾습니다(판단
                엔진 호출 1회).
              </>
            )}{' '}
            공개 HTTPS 페이지만 수집하며, 사설 IP·로그인 페이지는 진단할 수 없습니다.
          </span>
        </label>
        <label className="field">
          <span>핵심 주제 / 검색어 (선택)</span>
          <input
            type="text"
            placeholder="비우면 페이지에서 추론"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? '페이지를 수집하는 중…' : 'AEO 진단하기'}
        </button>
      </form>

      {error && (
        <p className="error no-print" role="alert">
          {error}
        </p>
      )}
      {saveNote && (
        <p
          className={`${saveNote.tone === 'fail' ? 'error' : 'muted'} no-print`}
          role={saveNote.tone === 'fail' ? 'alert' : undefined}
        >
          {saveNote.tone === 'ok' ? '✓ ' : ''}
          {saveNote.text}
          {saveNote.tone === 'ok' && (
            <>
              {' '}
              <Link to="/">대시보드</Link>에서 Brand AEO Score와 나란히 봅니다.
            </>
          )}
        </p>
      )}
      {report && (
        <>
          <div className="page-actions site-print-actions no-print">
            <button type="button" className="btn" onClick={() => window.print()}>
              인쇄 · PDF 저장
            </button>
          </div>
          {/* 종이에는 입력 칸 대신 무엇을 언제 진단했는지가 맨 위에 온다. */}
          <header className="print-only site-print-head">
            <p className="page-eyebrow">Site AEO 진단 리포트</p>
            <h1>{printedAddress(report.url)}</h1>
            <p className="muted">
              {printedAt(report.analyzedAt)} 진단
              {/* 본문을 읽은 진단에서만 — 실패 리포트의 제목 칸은 「확인 불가」나 차단 화면의 제목이다. */}
              {report.accessStatus === 'ok' && <> · 페이지 제목 「{report.pageTitle}」</>}
            </p>
          </header>
        </>
      )}
      {report && <SiteReportView report={report} robots={robots} crawler={crawlerPanel} />}
      {report && entity?.kind === 'checked' && <EntityMatchPanel report={entity.report} />}
      {report && entity?.kind === 'skipped' && (
        // 고른 브랜드 이름이 나오는 화면 안내라 종이에는 싣지 않는다 — 남의 사이트 PDF에 다른 브랜드 이름이 찍히면 안 된다.
        <p className="muted no-print" style={{ marginTop: 28 }}>
          등록된 브랜드 주소가 아니고, 이 페이지에 「{entity.brandName}」 언급도 없어 엔티티 일치는 보지 않았습니다.
        </p>
      )}
    </>
  )
}
