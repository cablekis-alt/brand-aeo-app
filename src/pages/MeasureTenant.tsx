import { useEffect, useMemo, useRef, useState } from 'react'
import MeasureProgress, { type ActiveMeasure } from '../components/MeasureProgress'
import { Link, useLocation } from 'react-router-dom'
import ApiKeySettings from '../components/ApiKeySettings'
import BrandPickerPanel, { type PickerRow } from '../components/BrandPickerPanel'
import NavIcon from '../components/NavIcon'
import { useTenant } from '../context/useTenant'
import { variantTag } from '../lib/brandVariant'
import { MEASURING_NOTE, useMeasureClaim, useMeasureStatus } from '../lib/measureStatus'
import { durationText, groupMeasureRuns, lastRunDurationSec } from '../lib/measureRuns'
import {
  loadMeasurePreview,
  loadPortfolio,
  measureErrorText,
  measureTenantAll,
  saveCompetitorRefreshWeeks,
  type MeasurePreview,
  type PortfolioCohort,
  type PortfolioRow,
} from '../lib/api'

interface MeasureTenantOption {
  tenantId: string
  brandName: string
  industry: string
  region: string
  cohortOnly?: boolean
  /** 같은 홈페이지를 다른 범위로 하나 더 등록한 브랜드를 가르는 데 쓴다(lib/brandVariant.ts variantTag). */
  ownedDomains: string[]
  marketScope?: string
}

type MeasureVia = 'local' | 'github' | 'none'
/** 고객 브랜드를 잴 때 경쟁사를 어떻게 — 함께 다시 재기 · 이번 주에 잰 곳은 다시 쓰기 · 이 브랜드만. */
type CohortMode = 'all' | 'reuse' | 'self'

const ENGINE_LABEL: Record<string, string> = { openai: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity', claude: 'Claude' }
const engineText = (engines: string[]) => engines.map((e) => ENGINE_LABEL[e] ?? e).join(' · ') || '없음'

/**
 * 「이 브랜드만 측정」 전에 알릴 것 — 함께 순위를 매길 이번 주 경쟁사 카드가 없거나, 다른 도구(수집 · 판단 엔진)로 잰 카드면
 * 순위 비교가 맞지 않는다(2026-10-21: Gemini를 끈 뒤 군산각만 다시 재려다 겪음).
 */
function selfOnlyWarnings(p: MeasurePreview): string[] {
  const out: string[] = []
  if (p.enginesError) out.push(p.enginesError)
  // 경쟁사 기록을 이어 쓰는 서버(baseline)면 그 권장이 기준이다 — 이번 주에 잰 경쟁사가 없어도 같은 조건의 최근 기록으로 순위를 매긴다.
  if (p.baseline) {
    if (p.baseline.recommendFull) out.push(p.baseline.reason)
  } else if (p.peers.length === 0) out.push(`이번 주(${p.weekOf.replace(/^\d{4}-/, '')})에 잰 경쟁사가 없어 순위가 혼자(1/1)로 매겨집니다.`)
  const diff = p.peers.filter((x) => !x.sameTools)
  if (diff.length > 0) {
    const names = diff
      .slice(0, 3)
      .map((x) => `${x.brandName}(${engineText(x.engines)})`)
      .join(', ')
    out.push(
      `경쟁사 ${diff.length}곳의 이번 주 기록은 다른 도구로 쟀습니다 — ${names}${diff.length > 3 ? ` 외 ${diff.length - 3}곳` : ''}. ` +
        `이 브랜드만 지금 엔진(${engineText(p.engines)})으로 재면 같은 순위표에서 비교가 맞지 않습니다.`,
    )
  }
  return out
}

export default function MeasureTenant() {
  const { tenantId: currentTenantId, customer, setTenantId } = useTenant()
  // 다른 화면이 고를 대상을 넘긴다(결과 띠의 「다시 측정」 · 브랜드 현황 줄의 「측정」) — 바로 시작하지 않고 고른 채로 연다.
  const location = useLocation()
  const requestedPick = (location.state as { pick?: string } | null)?.pick ?? null
  const claim = useMeasureClaim()
  const measureStatus = useMeasureStatus()
  const [canMeasure, setCanMeasure] = useState(false)
  const [measureVia, setMeasureVia] = useState<MeasureVia>('none')
  const [healthReady, setHealthReady] = useState(false)
  const [tenants, setTenants] = useState<MeasureTenantOption[]>([])
  const [pickedTenant, setPickedTenant] = useState(requestedPick ?? '')
  const [measuring, setMeasuring] = useState(false)
  // 경쟁사를 어떻게 잴지. reuse: 이번 주 카드가 이미 있는 경쟁사를 다시 재지 않는다(주차 카드는 주차당 하나라 같은 주에 다시 재면
  // 앞선 측정을 덮어쓴다 — 데이터가 늘지 않고 표본만 바뀐다). self: 이 브랜드만 잰다. 기본은 all(현재 동작 유지).
  const [mode, setMode] = useState<CohortMode>('all')
  // 측정 방식을 사람이 고른 브랜드 · 권장으로 자동으로 맞춘 브랜드 — 사람이 고른 뒤에는 권장이 바꾸지 않는다.
  const [userModeFor, setUserModeFor] = useState<string | null>(null)
  const [autoModeFor, setAutoModeFor] = useState<string | null>(null)
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null)
  // 전용 이름 없는 질문을 빼고 잴 브랜드 — 이번 측정만 공통 질문 + 이름 넣은 질문으로 묻는다. 브랜드를 바꾸면 다시 켜진다(기본: 모두 묻기).
  const [skipOwnFor, setSkipOwnFor] = useState<string | null>(null)
  const skipOwn = skipOwnFor !== null && skipOwnFor === pickedTenant
  const pickMode = (next: CohortMode) => {
    setMode(next)
    setUserModeFor(pickedTenant)
  }
  // 측정 전 계획(어떤 경쟁사를 다시 재는가 · 이 브랜드만 재면 무엇이 맞지 않는가). 고른 브랜드 것만 보인다.
  const [preview, setPreview] = useState<{ tenantId: string; skip: boolean; value: MeasurePreview | null; error: string | null } | null>(null)
  const [previewSeq, setPreviewSeq] = useState(0)
  const [message, setMessage] = useState<string | null>(null)
  // 서버에서 실제로 진행 중인 측정(페이지를 벗어났다 와도 상태 유지). measureVia=local 전용.
  const [serverActive, setServerActive] = useState<ActiveMeasure[]>([])

  /*
   * 측정 대상 고르기 — 사이드바 브랜드 바꾸기와 같은 업종별 패널(BrandPickerPanel). 기본 select에 160곳
   * (고객 브랜드 + 경쟁사)이 한 줄로 늘어서 찾기 어려웠다. 여기서는 **지금 설정**의 업종·지역으로 묶는다 —
   * 측정하면 들어갈 코호트가 그것이라, 설정을 바꾼 직후에도 어디로 재게 될지가 보인다(사이드바는 마지막
   * 측정 기준). 경쟁사도 함께 두고 「경쟁사」 표시를 단다(경쟁사 하나만 측정하는 기능을 위해).
   */
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerAnchor, setPickerAnchor] = useState({ top: 0, left: 0 })
  const [portfolio, setPortfolio] = useState<{ loaded: boolean; rows: PortfolioRow[] | null; cohorts: PortfolioCohort[] }>({
    loaded: false,
    rows: null,
    cohorts: [],
  })
  const pickerRef = useRef<HTMLButtonElement>(null)
  const openPicker = () => {
    const rect = pickerRef.current?.getBoundingClientRect()
    if (rect) setPickerAnchor({ top: rect.bottom + 6, left: rect.left })
    setPickerOpen(true)
    loadPortfolio().then(
      (value) => setPortfolio({ loaded: true, rows: value?.rows ?? null, cohorts: value?.cohorts ?? [] }),
      (err: unknown) => {
        console.error('[MeasureTenant] 브랜드 현황을 읽지 못했습니다', err)
        setPortfolio((p) => ({ ...p, loaded: true }))
      },
    )
  }
  const closePicker = () => {
    setPickerOpen(false)
    pickerRef.current?.focus()
  }
  const pickerRows = useMemo((): PickerRow[] => {
    const byId = new Map((portfolio.rows ?? []).map((r) => [r.tenantId, r]))
    // 경쟁사 점수 — 고객 브랜드의 코호트 리더보드에 든 마지막 측정(브랜드 현황과 같은 값).
    const compScore = new Map<string, { score: number; week: string }>()
    for (const c of portfolio.cohorts) {
      for (const m of c.members) {
        const prev = compScore.get(m.tenantId)
        if (m.competitor && (!prev || prev.week < c.weekOf)) compScore.set(m.tenantId, { score: m.score, week: c.weekOf })
      }
    }
    return tenants.map((t) => {
      const p = byId.get(t.tenantId) ?? null
      const comp = t.cohortOnly ? compScore.get(t.tenantId) : undefined
      return {
        tenantId: t.tenantId,
        brandName: t.brandName,
        industry: t.industry,
        region: t.region,
        score: p?.score ?? comp?.score ?? null,
        p,
        competitor: Boolean(t.cohortOnly),
        week: comp?.week ?? null,
        variant: variantTag(t, tenants),
      }
    })
  }, [tenants, portfolio.rows, portfolio.cohorts])

  useEffect(() => {
    let alive = true
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return
        const via = d.measureVia === 'local' || d.measureVia === 'github' ? (d.measureVia as MeasureVia) : 'none'
        setMeasureVia(via)
        setCanMeasure(Boolean(d.canMeasure) || via !== 'none')
        setHealthReady(true)
      })
      .catch(() => {
        if (alive) {
          setCanMeasure(false)
          setMeasureVia('none')
          setHealthReady(true)
        }
      })
    fetch('/api/tenants?all=1')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (!alive) return
        // 홈페이지가 없는 옛 응답도 범위 표시 계산이 깨지지 않게 빈 목록으로 맞춘다.
        const next = ((Array.isArray(list) ? list : []) as MeasureTenantOption[]).map((t) => ({ ...t, ownedDomains: t.ownedDomains ?? [] }))
        setTenants(next)
        setPickedTenant((current) => current || currentTenantId || next[0]?.tenantId || '')
      })
      .catch(() => {
        if (alive) setTenants([])
      })
    return () => {
      alive = false
    }
  }, [currentTenantId])

  // 서버의 진행 중 측정을 폴링 — 다른 페이지 갔다 와도 "측정 중"이 유지된다.
  useEffect(() => {
    let alive = true
    const poll = () => {
      fetch('/api/measure-status')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (alive && d) setServerActive(Array.isArray(d.active) ? d.active : [])
        })
        .catch(() => {})
    }
    poll()
    const t = window.setInterval(poll, 5000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [])

  async function measureOne() {
    if (!pickedTenant || !canMeasure) return
    setMeasuring(true)
    const pickedName = tenants.find((t) => t.tenantId === pickedTenant)?.brandName ?? pickedTenant
    setMessage(
      measureVia === 'github'
        ? `${pickedName} GitHub Actions 측정 요청 중…`
        : `${pickedName} ${MEASURING_NOTE} 경과 · 남은 시간은 아래 진행 표시에 나옵니다.`,
    )
    try {
      if (measureVia === 'github') {
        const res = await fetch('/api/measure-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'run', tenantId: pickedTenant }),
        })
        const body = (await res.json().catch(() => ({}))) as { error?: string; htmlUrl?: string }
        if (!res.ok) throw new Error(body.error || `측정 요청 실패 (HTTP ${res.status})`)
        setMessage(
          `✓ GitHub Actions가 시작됐습니다. 수 분~수십 분 뒤 이 사이트에 점수가 반영됩니다.` +
            (body.htmlUrl ? ` 진행 상황: ${body.htmlUrl}` : ''),
        )
        return
      }
      // 경쟁사 하나만 잰 측정은 그 경쟁사 카드만 바뀐다 — 같은 주에 잰 고객 브랜드의 순위표에만 들어간다(1-C 검토).
      const competitorOnly = Boolean(tenants.find((t) => t.tenantId === pickedTenant)?.cohortOnly)
      // 이 화면이 결과를 알린다 — 이 화면을 보고 있으면 화면 아래 결과 띠를 겹쳐 띄우지 않는다.
      claim(pickedTenant)
      const d = await measureTenantAll(pickedTenant, mode === 'reuse', mode === 'self', skipOwn && !competitorOnly)
      // 엔진이 빠진 측정은 그 주 카드를 덮지 않는다(서버 weekCardKeepReason) — 화면 점수가 이번 측정 값이 아닌 까닭을 알린다.
      setMessage(
        d.weekCardKept
          ? `✓ ${d.brandName} 측정 완료 (이번 측정 Brand AEO Score ${d.aeoScore ?? '?'}). ${d.weekCardKept}. 이번 측정은 회차 기록에만 남습니다.`
          : // 측정이 끝나면 이 PC의 기록에 바로 반영된다 — 운영자가 할 수 없는 배포 지시(git commit · vercel)를 하지 않는다(상용화 UI 3차 U4).
            `✓ ${d.brandName} 측정을 마쳤습니다 — Brand AEO ${d.aeoScore ?? '?'}점(100점 만점). ${
              competitorOnly ? '같은 주에 잰 고객 브랜드의 경쟁 순위에 반영됩니다.' : '개요 · 경쟁 순위에 바로 반영됩니다.'
            }`,
      )
    } catch (err) {
      setMessage(measureErrorText(err))
    } finally {
      setMeasuring(false)
      // 측정으로 이번 주 카드가 바뀌었다 — 계획을 다시 받는다.
      setPreviewSeq((n) => n + 1)
    }
  }

  const picked = tenants.find((t) => t.tenantId === pickedTenant)
  // 시작 단추 옆 한 줄 — 이 브랜드를 지난번 잴 때 걸린 시간(이 PC의 완료 기록). 고정 숫자를 쓰지 않는다.
  const lastSec = pickedTenant
    ? lastRunDurationSec(
        groupMeasureRuns(measureStatus.completed, (id) => Boolean(tenants.find((t) => t.tenantId === id)?.cohortOnly)),
        pickedTenant,
      )
    : null
  const locked = healthReady && !canMeasure
  const wantsPreview = measureVia === 'local' && Boolean(picked) && !picked?.cohortOnly
  useEffect(() => {
    if (!wantsPreview || !pickedTenant) return
    let alive = true
    loadMeasurePreview(pickedTenant, skipOwn).then(
      (value) => alive && setPreview({ tenantId: pickedTenant, skip: skipOwn, value, error: null }),
      (err: unknown) => {
        console.error('[MeasureTenant] 측정 계획을 읽지 못했습니다', err)
        if (alive) setPreview({ tenantId: pickedTenant, skip: skipOwn, value: null, error: err instanceof Error ? err.message : String(err) })
      },
    )
    return () => {
      alive = false
    }
  }, [wantsPreview, pickedTenant, previewSeq, skipOwn])
  const plan = preview && preview.tenantId === pickedTenant && preview.skip === skipOwn ? preview.value : null
  // 권장 방식으로 맞춘다(브랜드 · 전용 질문 켜고 끔마다 한 번, 사람이 고르기 전에만) — 처음 · 조건이 바뀜 · 주기가 지남이면 함께,
  // 아니면 이 브랜드만. 전용 질문을 빼면 시험지가 달라 경쟁사 기록을 이어 쓸 수 있는지가 바뀐다.
  const autoKey = `${pickedTenant}|${skipOwn ? 1 : 0}`
  if (plan?.baseline && autoModeFor !== autoKey && userModeFor !== pickedTenant) {
    setAutoModeFor(autoKey)
    setMode(plan.baseline.recommendFull ? 'all' : 'self')
  }
  const changeRefresh = (value: string) => {
    const weeks = value === '' ? null : Number(value)
    setRefreshMsg(null)
    saveCompetitorRefreshWeeks(pickedTenant, weeks).then(
      () => setPreviewSeq((n) => n + 1),
      (err: unknown) => {
        console.error('[MeasureTenant] 경쟁사 다시 재는 주기를 저장하지 못했습니다', err)
        setRefreshMsg(err instanceof Error ? err.message : String(err))
      },
    )
  }
  const warnings = mode === 'self' && plan ? selfOnlyWarnings(plan) : []
  const remeasured = plan?.targets.filter((t) => !t.reusable) ?? []
  const start = () => {
    // 이 브랜드만 재는데 순위 비교가 맞지 않으면 확인을 받는다 — 그 주 카드를 덮어쓰고 순위표에 섞인다.
    if (warnings.length > 0 && !window.confirm(`${warnings.join('\n\n')}\n\n그래도 이 브랜드만 측정할까요?`)) return
    void measureOne()
  }
  // 데스크톱 앱 — 배포(GitHub Actions) · 개발용 명령(npm run) 안내는 웹 · 개발 환경에서만 보인다(상용화 UI 3차 U4).
  const isDesktop = typeof window !== 'undefined' && Boolean(window.electron?.isElectron)
  // 로컬 측정은 앱 전체에서 한 번에 하나씩 순차 실행되므로, 서버에 진행 중이 있으면 측정 중으로 본다.
  const isMeasuring = measuring || (measureVia === 'local' && serverActive.length > 0)

  // 사이드바에서 고객 브랜드를 바꾸면 측정 대상도 따라간다(측정 중이 아닐 때). 처음 열 때는 넘겨받은 대상(requestedPick)을 지킨다 —
  // 바뀐 것만 따른다. 같은 화면에서 다른 대상을 넘겨받으면(결과 띠의 「다시 측정」) 측정 중이어도 그 대상으로 바꿔 둔다 — 단추는
  // 측정이 끝나야 눌리지만, 사람이 고른 대상을 말없이 버리지 않게.
  const customerId = customer?.tenantId ?? ''
  const [followed, setFollowed] = useState({ customerId, locationKey: location.key })
  if (followed.customerId !== customerId || followed.locationKey !== location.key) {
    setFollowed({ customerId, locationKey: location.key })
    if (followed.locationKey !== location.key && requestedPick) setPickedTenant(requestedPick)
    else if (!isMeasuring && followed.customerId && customerId && followed.customerId !== customerId) setPickedTenant(customerId)
  }

  return (
    <>
      <p className="brand">측정</p>
      <h1>브랜드·경쟁사 측정</h1>
      <p className="lead">
        측정할 대상을 골라 실행합니다. <b>본 브랜드</b>를 고르면 <b>경쟁사·코호트까지 함께</b> 측정하고(경쟁 순위의 "이 브랜드
        측정"과 동일), <b>경쟁사</b>를 고르면 그 경쟁사 <b>하나만</b> 측정합니다(특정 경쟁사 스코어카드만 갱신).
        {!isDesktop && ' 배포에서는 GitHub Actions가, 로컬에서는 이 탭에서 바로 측정합니다.'}
      </p>

      <ApiKeySettings />

      <section className={`panel${locked ? ' measure-local-only' : ''}`}>
        <h3>측정할 대상 선택</h3>
        <p className="muted">
          목록에는 내 브랜드와 경쟁사(「경쟁사」 표시)가 모두 있고, 측정하면 들어갈 코호트(지금 설정의 업종 · 지역)로 묶입니다.{' '}
          {!healthReady
            ? '환경을 확인하는 중…'
            : measureVia === 'local'
              ? '대상을 고르고 측정하면, 끝나는 대로 개요 · 경쟁 순위에 반영됩니다.'
              : measureVia === 'github'
                ? '배포 환경입니다. 버튼은 GitHub Actions 측정을 시작하고, 완료·배포 후 새로고침하면 결과가 반영됩니다.'
                : '로컬에서만 측정 가능 — 배포에서 켜려면 Vercel에 GH_MEASURE_TOKEN을 넣으세요.'}
        </p>
        <div className="measure-pick">
          <button
            ref={pickerRef}
            type="button"
            className={`measure-target${pickerOpen ? ' is-open' : ''}`}
            onClick={() => (pickerOpen ? closePicker() : openPicker())}
            disabled={locked || isMeasuring}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            aria-label={`측정할 대상 고르기 — 지금 ${picked?.brandName ?? '선택 안 함'}`}
          >
            <span className="measure-target-text">
              <span className="measure-target-name">
                {picked ? picked.brandName : '측정할 대상 고르기…'}
                {picked?.cohortOnly && <span className="bsw-tag">경쟁사</span>}
              </span>
              {picked && (
                // 내부 id(web4ai)는 화면 글자가 아니라 제목(마우스를 올리면)으로 — 운영자가 찾을 때만 본다.
                <span className="measure-target-meta" title={picked.tenantId}>
                  {picked.industry} · {picked.region}
                </span>
              )}
            </span>
            <NavIcon name="updown" size={16} />
          </button>
          {pickerOpen && (
            <BrandPickerPanel
              rows={pickerRows}
              currentId={pickedTenant || null}
              known={portfolio.rows !== null}
              loading={!portfolio.loaded}
              anchor={pickerAnchor}
              label="측정할 대상 고르기"
              verb="고르기"
              cohortSize="listed"
              onPick={(id) => {
                setPickedTenant(id)
                // 고객 브랜드를 고르면 사이드바도 그 브랜드로 — 측정 카드 · 배지가 고른 브랜드를 가리키게. 경쟁사는 사이드바를 바꾸지 않는다.
                if (tenants.some((t) => t.tenantId === id && !t.cohortOnly)) setTenantId(id)
                closePicker()
              }}
              onClose={closePicker}
            />
          )}
          <button
            type="button"
            className="primary"
            onClick={start}
            disabled={locked || !pickedTenant || isMeasuring}
          >
            {isMeasuring
              ? '측정 중…'
              : !canMeasure
                ? '로컬에서만 측정 가능'
                : picked?.cohortOnly
                  ? '이 경쟁사만 측정'
                  : mode === 'self'
                    ? '이 브랜드만 측정'
                    : '브랜드 전체 측정 (경쟁사·코호트 포함)'}
          </button>
        </div>
        {measureVia === 'local' && picked && (
          <p className="hint measure-cost-line">
            {lastSec !== null ? `지난번 ${durationText(lastSec)} 걸렸습니다 · ` : ''}엔진 API 비용이 듭니다.
          </p>
        )}
        {!picked?.cohortOnly && measureVia === 'local' && (
          <fieldset className="measure-mode" disabled={locked || isMeasuring}>
            <legend className="sr-only">경쟁사 측정 방식</legend>
            <label>
              <input type="radio" name="measure-mode" checked={mode === 'all'} onChange={() => pickMode('all')} />
              <span>경쟁사도 함께 측정</span>
            </label>
            <label>
              <input type="radio" name="measure-mode" checked={mode === 'reuse'} onChange={() => pickMode('reuse')} />
              <span>
                이번 주에 이미 측정한 경쟁사는 건너뛰기
                <span className="hint"> (수집·판단 엔진이 그때와 같을 때만 재사용합니다. 경쟁사 하나당 2분 가까이 걸립니다.)</span>
              </span>
            </label>
            <label>
              <input type="radio" name="measure-mode" checked={mode === 'self'} onChange={() => pickMode('self')} />
              <span>
                이 브랜드만 측정
                <span className="hint"> (경쟁사는 다시 재지 않고, 순위는 같은 조건으로 잰 경쟁사들의 가장 최근 기록으로 매깁니다.)</span>
              </span>
            </label>
          </fieldset>
        )}
        {!picked?.cohortOnly && measureVia === 'local' && plan?.ownUnnamed?.skippable && (
          <label className="measure-own-unnamed">
            <input
              type="checkbox"
              checked={!skipOwn}
              onChange={(e) => setSkipOwnFor(e.target.checked ? null : pickedTenant)}
              disabled={locked || isMeasuring}
            />
            <span>
              브랜드 전용 질문 {plan.ownUnnamed.count}개도 묻기
              <span className="hint">
                {' '}
                (끄면 이번 측정만 공통 질문과 이름 넣은 질문으로 잽니다 — 비용이 줄지만 질문지가 달라 지난 측정과 증감을 견주지 않습니다.
                함께 재는 경쟁사도 같은 질문만 받습니다.)
              </span>
            </span>
          </label>
        )}
        {!picked?.cohortOnly && measureVia === 'local' && plan?.baseline && (
          <div className="measure-baseline">
            <p className={`hint measure-plan-note${plan.baseline.recommendFull ? ' warn' : ''}`}>
              {plan.baseline.recommendFull ? '권장: 경쟁사도 함께 측정 — ' : '권장: 이 브랜드만 측정 — '}
              {plan.baseline.reason}
            </p>
            {plan.baseline.peers.some((p) => !p.usable) && (
              <p className="hint measure-plan-note">
                {plan.baseline.peers
                  .filter((p) => !p.usable)
                  .map((p) => `${p.brandName}(${p.reason}${p.weekOf ? ` · 마지막 ${p.weekOf.replace(/^\d{4}-/, '')}` : ''})`)
                  .join(', ')}
              </p>
            )}
            <label className="measure-refresh">
              경쟁사 다시 재는 주기{' '}
              <select
                value={plan.refreshWeeks == null ? '' : String(plan.refreshWeeks)}
                onChange={(e) => changeRefresh(e.target.value)}
                disabled={locked || isMeasuring}
              >
                <option value="">조건이 바뀔 때만</option>
                <option value="4">4주마다</option>
                <option value="8">8주마다</option>
                <option value="12">12주마다</option>
              </select>
            </label>
            {refreshMsg && <p className="error">✗ {refreshMsg}</p>}
          </div>
        )}
        {!picked?.cohortOnly && mode === 'reuse' && plan && remeasured.length > 0 && (
          <p className="hint measure-plan-note">
            다시 재는 경쟁사 {remeasured.length}곳 — {remeasured.map((t) => `${t.brandName}(${t.reason ?? '이번 주 기록 없음'})`).join(', ')}
          </p>
        )}
        {!picked?.cohortOnly && mode === 'reuse' && plan && plan.targets.length > 0 && remeasured.length === 0 && (
          <p className="hint measure-plan-note">경쟁사 {plan.targets.length}곳 모두 이번 주 기록을 다시 씁니다 — 이 브랜드만 잽니다.</p>
        )}
        {warnings.map((w) => (
          <p key={w} className="hint measure-plan-note warn">
            ⚠ {w}
          </p>
        ))}
        {!picked?.cohortOnly && mode !== 'all' && preview?.tenantId === pickedTenant && preview.error && (
          <p className="hint measure-plan-note">측정 계획을 확인하지 못했습니다({preview.error}) — 측정은 할 수 있습니다.</p>
        )}
        {isMeasuring && serverActive.length > 0 && (
          // 이름만 나열하면 "돌고 있다"까지만 말한다. 단계·건수가 있으면 어디쯤인지가 보인다.
          <div style={{ marginTop: '10px' }} role="status">
            <MeasureProgress active={serverActive} />
            <p className="hint" style={{ marginTop: 6 }}>
              <Link to="/measure-status">측정 상태에서 전체 보기</Link>
            </p>
          </div>
        )}
        {picked && (
          <p className="hint" style={{ marginTop: '10px' }}>
            {picked.cohortOnly ? (
              <>
                <b>{picked.brandName}</b> 경쟁사 하나만 측정합니다.
              </>
            ) : mode === 'self' ? (
              <>
                <b>{picked.brandName}</b>만 측정합니다 — 경쟁사는 다시 재지 않고, 코호트 순위는 같은 조건으로 잰 경쟁사들의 가장 최근
                기록으로 매깁니다.
                {skipOwn ? ' 브랜드 전용 질문은 빼고 묻습니다.' : ''}
              </>
            ) : (
              <>
                <b>{picked.brandName}</b> + 경쟁사(도메인 없어도 이름 기준으로 코호트 측정)까지 함께 측정 → 코호트 순위 1/N이
                채워집니다.
                {skipOwn ? ' 브랜드 전용 질문은 빼고 묻습니다(경쟁사도).' : ''}
              </>
            )}
            {!isDesktop && (
              <>
                {' '}
                로컬 CLI: <code>npm run measure:local -- {picked.tenantId}</code>
              </>
            )}
          </p>
        )}
        {message && (
          <p className={message.startsWith('✗') ? 'error' : 'hint'} role="status" style={{ marginTop: '10px', fontWeight: 500 }}>
            {message}
          </p>
        )}
        {measureVia === 'github' && (
          <p className="hint" style={{ marginTop: '10px' }}>
            진행 상태는 <Link to="/measure-status">측정 상태</Link>에서 실시간으로 볼 수 있습니다.
          </p>
        )}
      </section>
    </>
  )
}
