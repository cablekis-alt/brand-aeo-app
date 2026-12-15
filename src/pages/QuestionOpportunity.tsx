import { Fragment, useEffect, useMemo, useState } from 'react'
import { useTenant } from '../context/useTenant'
import { loadQuestionOpportunity, type QuestionOpportunityResult } from '../lib/api'
import { downloadBlob } from '../lib/fileDownload'
import { weekLabel } from '../lib/format'
import {
  buildOpportunitySheets,
  countByType,
  OPPORTUNITY_TYPE_ACTION,
  OPPORTUNITY_TYPE_LABEL,
  OPPORTUNITY_TYPE_ORDER,
  opportunitySheetFileName,
  type CountedItem,
  type OpportunityType,
} from '../lib/questionOpportunity'
import { buildXlsx, XLSX_MIME } from '../lib/xlsxWriter'

/**
 * 질문별 기회 점수(src/lib/questionOpportunity.ts · server/questionOpportunity.ts) — 브랜드 이름 없는 질문마다 「어디에 어떤 글을 쓰면
 * AI가 우리를 근거로 쓰고 이름까지 부를지」. 읽기만 한다(새 판정 · 쓰기 없음). 웹은 API가 없어 안내만 한다.
 */

const TYPE_TONE: Record<OpportunityType, string> = {
  'add-name': 'chip good',
  open: 'chip info',
  competitor: 'chip warn',
  named: 'chip',
}

const pct = (n: number) => `${Math.round(n * 100)}%`
const list = (items: CountedItem[]) => items.map((i) => `${i.name} (${i.count})`)

function Detail({ title, items, note }: { title: string; items: string[]; note?: string }) {
  return (
    <div className="sentence-meta" style={{ margin: '4px 0' }}>
      <b>{title}</b>
      {note ? ` · ${note}` : ''}
      {items.length === 0 ? (
        <div>없음</div>
      ) : (
        items.map((i) => <div key={i}>{i}</div>)
      )}
    </div>
  )
}

type Loaded = { tenantId: string; result: QuestionOpportunityResult | null; error: string | null }

export default function QuestionOpportunity() {
  const { tenant } = useTenant()
  const tenantId = tenant?.tenantId ?? ''
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [filter, setFilter] = useState<OpportunityType | 'all'>('all')
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    if (!tenantId) return
    let alive = true
    loadQuestionOpportunity(tenantId).then(
      (result) => {
        if (alive) setLoaded({ tenantId, result, error: null })
      },
      (err: unknown) => {
        if (alive) setLoaded({ tenantId, result: null, error: err instanceof Error ? err.message : String(err) })
      },
    )
    return () => {
      alive = false
    }
  }, [tenantId])

  const current = loaded?.tenantId === tenantId ? loaded : null
  const data = current?.result ?? null
  const rows = useMemo(() => data?.rows ?? [], [data])
  const counts = useMemo(() => countByType(rows), [rows])
  const shown = filter === 'all' ? rows : rows.filter((r) => r.type === filter)

  function exportSheet() {
    if (!tenant || !data) return
    const createdIso = new Date().toISOString()
    const bytes = buildXlsx(
      buildOpportunitySheets({
        brandName: tenant.brandName,
        bankVersion: data.bankVersion,
        weeks: data.weeks,
        runCount: data.runs.length,
        formatWeek: data.formatWeek,
        rows: shown,
      }),
      { title: `${tenant.brandName} 질문별 기회 점수`, createdIso },
    )
    downloadBlob(opportunitySheetFileName(tenant.brandName, createdIso), new Blob([bytes], { type: XLSX_MIME }))
  }

  if (!tenant) return null

  return (
    <>
      <header className="page-head">
        <div className="page-title">
          <p className="page-eyebrow">
            {tenant.brandName}
            {data?.bankVersion ? ` · 질문지 ${data.bankVersion}` : ''}
          </p>
          <h1>질문별 기회</h1>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={exportSheet} disabled={shown.length === 0}>
            엑셀 내려받기
          </button>
        </div>
      </header>
      <p className="lead">
        브랜드 이름이 없는 질문마다 최근 측정의 AI 답을 모아, <b>어떤 글을 쓰면 AI가 우리를 근거로 쓰고 이름까지 부를지</b>를 점수와 유형으로
        나눴습니다. 점수가 높을수록 손댈 가치가 큰 질문입니다.
      </p>

      {!current && <p className="muted">불러오는 중…</p>}
      {current?.error && <p className="error">질문별 기회 점수를 읽지 못했습니다: {current.error}</p>}
      {current && !current.error && !data && (
        <p className="muted">이 화면은 데스크톱 앱에서만 열립니다 — 측정 회차 기록을 앱이 직접 읽어 셉니다.</p>
      )}
      {data && rows.length === 0 && (
        <p className="muted">
          {data.bankVersion
            ? `셀 답이 없습니다 — 최근 4주에 질문지 ${data.bankVersion}로 잰 브랜드 이름 없는 질문의 답이 없습니다.`
            : '아직 측정 기록이 없습니다 — 측정하면 질문마다 기회 점수가 나옵니다.'}
        </p>
      )}
      {data && data.issues.length > 0 && rows.length === 0 && <p className="hint">{data.issues.join(' · ')}</p>}

      {data && rows.length > 0 && (
        <>
          <p className="sentence-meta">
            질문지 {data.bankVersion} · {data.weeks.map(weekLabel).join(', ')} · 회차 {data.runs.length}번 · 질문 {rows.length}개 · 답 형식은{' '}
            {data.formatWeek ? `${weekLabel(data.formatWeek)} 마지막 측정 원문에서` : '원문이 없어 비움'}
          </p>
          {data.issues.length > 0 && <p className="hint">읽지 못한 회차가 있습니다: {data.issues.join(' · ')}</p>}

          <div className="ans-filters" style={{ marginTop: 10 }}>
            <div className="seg" role="group" aria-label="유형">
              <button type="button" className={filter === 'all' ? 'on' : undefined} onClick={() => setFilter('all')}>
                전체 {rows.length}
              </button>
              {OPPORTUNITY_TYPE_ORDER.map((t) => (
                <button key={t} type="button" className={filter === t ? 'on' : undefined} onClick={() => setFilter(t)}>
                  {OPPORTUNITY_TYPE_LABEL[t]} {counts[t]}
                </button>
              ))}
            </div>
          </div>
          {filter !== 'all' && <p className="hint">할 일: {OPPORTUNITY_TYPE_ACTION[filter]}</p>}

          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th className="num" style={{ whiteSpace: 'nowrap' }}>점수</th>
                  <th>유형</th>
                  <th className="cell-text">질문</th>
                  <th className="num">언급률</th>
                  <th className="num" title="우리 사이트를 출처로 달았는데 이름은 안 나온 답의 비율">
                    이름 빠진 자사 출처
                  </th>
                  <th className="num">경쟁사 등장</th>
                  <th>답 형식</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const expanded = open === r.questionId
                  return (
                    <Fragment key={r.questionId}>
                      <tr>
                        <td className="num">
                          <b>{r.score}</b>
                        </td>
                        <td>
                          <span className={TYPE_TONE[r.type]}>{OPPORTUNITY_TYPE_LABEL[r.type]}</span>
                        </td>
                        <td className="cell-text" style={{ maxWidth: 420 }}>
                          {r.text}
                          {r.probe && (
                            <>
                              {' '}
                              <span className="chip">실증</span>
                            </>
                          )}
                          <span className="sentence-meta" style={{ display: 'block' }}>
                            {r.questionId} · 답 {r.answers}건{r.clarifying > 0 ? ` · 되물음 ${r.clarifying}` : ''}
                            {r.ranks.length > 0 ? ` · 받은 순위 ${r.ranks.join(', ')}` : ''}
                            {' · '}
                            <button
                              type="button"
                              className="linklike"
                              aria-expanded={expanded}
                              onClick={() => setOpen(expanded ? null : r.questionId)}
                            >
                              {expanded ? '근거 닫기' : '근거 보기'}
                            </button>
                          </span>
                        </td>
                        <td className="num">{pct(r.mentionRate)}</td>
                        <td className="num">{pct(r.ownedNoNameRate)}</td>
                        <td className="num">{pct(r.competitorRate)}</td>
                        <td>{r.formats.length ? r.formats.join(' · ') : '—'}</td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td />
                          <td colSpan={6} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'left' }}>
                            <p className="hint" style={{ margin: '2px 0 6px' }}>
                              할 일: {OPPORTUNITY_TYPE_ACTION[r.type]}
                            </p>
                            <Detail title="근거로 쓰인 우리 글" items={list(r.ownedCited)} />
                            <Detail title="지금 주요 출처" items={list(r.topSources)} note={`대체 가능 출처 ${pct(r.replaceableShare)}`} />
                            <Detail title="함께 나온 경쟁사" items={list(r.competitors)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>

          <details className="hint" style={{ marginTop: 12 }}>
            <summary>점수 · 유형은 이렇게 셉니다</summary>
            <p>
              브랜드 이름이 없는 질문만, 마지막 측정의 질문지 판으로 최근 4주 안에 잰 회차를 모두 모아 셉니다. 엔진이 되물은 답은 뺍니다.
            </p>
            <p>
              <b>기회 점수 = 100 × (1 − 언급률) × [0.5 × min(1, 3 × 이름 빠진 자사 출처) + 0.3 × (1 − 경쟁사 등장) + 0.2 × 대체 가능 출처]</b>
              — 아직 안 불렸고, 우리 글이 이미 근거로 쓰이고, 경쟁사가 적고, 블로그 · 후기처럼 바꿔 들어갈 출처가 많을수록 높습니다. 가중치는
              첫 값이라 앞으로 맞춰 갑니다.
            </p>
            <p>
              유형은 위에서부터 먼저 맞는 것: 언급률 30% 이상 <b>이미 불림</b> → 이름 빠진 자사 출처 10% 이상 <b>이름 붙이기</b> → 경쟁사
              등장 50% 이상 <b>경쟁사 자리</b> → 나머지 <b>빈 땅</b>. 회차가 적으면 질문 하나당 답이 열몇 개라, 점수 10점 안쪽 차이는 순서를
              바꿔 볼 만한 차이가 아닙니다.
            </p>
          </details>
        </>
      )}
    </>
  )
}
