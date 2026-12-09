import { useEffect, useState } from 'react'
import { loadGoogleAio, type GoogleAioStatus } from '../lib/api'
import type { AioRatio, AioRunSummary } from '../lib/googleAio'

/**
 * 정기진단 보고서 「검색 AI 노출」 절 — 구글 AI 개요 · 네이버 AI 브리핑의 가장 최근 요약 회차를 점수 밖 참고 지표로 보인다.
 * 상태 GET(검색 · 계정 읽기 없음)만 부르고, 규칙 모듈(src/lib/googleAio.ts)은 타입으로만 불러온다 — 보고서의 닫힘에 AI 개요 모듈이
 * 들지 않게(scripts/verify-google-aio.ts 정적 검사). 두 면 모두 요약 회차가 없으면(웹 · 잰 적 없음) 절을 그리지 않는다.
 */

const SURFACES = [
  { api: 'google-aio', label: '구글 AI 개요', short: 'AI 개요', subj: 'AI 개요가' },
  { api: 'naver-aib', label: '네이버 AI 브리핑', short: 'AI 브리핑', subj: 'AI 브리핑이' },
] as const

type Row = { label: string; short: string; subj: string; summary: AioRunSummary | null; running: boolean; error: string | null }

const pct = (r: AioRatio) => (r.rate === null ? '확인 불가' : `${Math.round(r.rate * 1000) / 10}%`)
const frac = (r: AioRatio) => (r.rate === null ? '' : ` (${r.k}/${r.n})`)
const day = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
const ageDays = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
const STALE_DAYS = 31

function rowOf(label: string, short: string, subj: string, st: GoogleAioStatus | null): Row | null {
  if (!st) return null
  return { label, short, subj, summary: st.view?.summary ?? null, running: Boolean(st.running || st.runningElsewhere), error: null }
}

export default function ReportSearchAi({ tenantId, brandName }: { tenantId: string; brandName: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all(
      SURFACES.map((s) =>
        loadGoogleAio(tenantId, {}, s.api).then(
          (st) => rowOf(s.label, s.short, s.subj, st),
          (err: unknown): Row => ({ label: s.label, short: s.short, subj: s.subj, summary: null, running: false, error: err instanceof Error ? err.message : String(err) }),
        ),
      ),
    ).then((list) => {
      if (alive) setRows(list.filter((r): r is Row => r !== null))
    })
    return () => {
      alive = false
    }
  }, [tenantId])

  if (!rows) return null
  const shown = rows.filter((r) => r.summary || r.error)
  if (shown.length === 0) return null

  return (
    <section className="report-search-ai">
      <h3>검색 AI 노출 (참고)</h3>
      <p className="muted">
        구글 · 네이버 검색 결과 맨 위 AI 답변에 이 브랜드가 나오는지 따로 잰 결과입니다. 점수에 세는 이름 없는 질문을 그대로 검색했고, <b>AEO 점수에는 넣지 않습니다</b>. 가장 최근 회차 기준입니다.
      </p>
      {shown.map((r) => (
        <div key={r.label} className="rsa-surface">
          <h4>{r.label}</h4>
          {r.error ? (
            <p className="error">결과를 읽지 못했습니다 — {r.error}</p>
          ) : (
            r.summary && <SurfaceBody row={r} summary={r.summary} brandName={brandName} />
          )}
        </div>
      ))}
    </section>
  )
}

function SurfaceBody({ row, summary: s, brandName }: { row: Row; summary: AioRunSummary; brandName: string }) {
  const rivals = s.rivals ? [{ name: brandName, ...s.mention, own: true }, ...s.rivals.map((r) => ({ ...r, own: false }))].sort((a, b) => b.k - a.k || Number(b.own) - Number(a.own)) : null
  const old = ageDays(s.startedAt) > STALE_DAYS
  return (
    <>
      <p className="rsa-basis">
        {day(s.startedAt)} 회차 · 잰 질문 {s.measured}/{s.planned}
        {row.running ? ' · 지금 새 회차를 재는 중' : ''}
      </p>
      {old && <p className="rsa-stale">이 회차는 {ageDays(s.startedAt)}일 전 결과예요 — 최근 상황과 다를 수 있어요.</p>}
      <dl className="rsa-tiles">
        <div>
          <dt>{row.subj} 뜬 질문</dt>
          <dd>
            {pct(s.exposure)}
            <span>{frac(s.exposure)}</span>
          </dd>
        </div>
        <div>
          <dt>{row.short} 속 우리 언급</dt>
          <dd>
            {pct(s.mention)}
            <span>{frac(s.mention)}</span>
          </dd>
        </div>
        <div>
          <dt>자사 사이트 출처</dt>
          <dd>
            {pct(s.ownSource)}
            <span>{frac(s.ownSource)}</span>
          </dd>
        </div>
      </dl>
      {s.stripped && s.stripped.slots > 0 && (
        <p className="rsa-stale">
          검색 결과에서 이름이 지워진 자리가 {s.stripped.slots}곳({s.stripped.answers}개 답) 있어요 — 지워진 이름은 되살릴 수 없어 언급 수는 최소값이에요.
        </p>
      )}
      {rivals && (
        <div className="table-wrap">
          <table className="rsa-rivals">
            <caption>경쟁사와 견주기 — 판정된 {row.short} {s.judged}개 가운데 이름이 나온 수</caption>
            <thead>
              <tr>
                <th scope="col">브랜드</th>
                <th scope="col">언급</th>
                <th scope="col">비율</th>
              </tr>
            </thead>
            <tbody>
              {rivals.map((r) => (
                <tr key={`${r.own ? 'own' : 'rival'}-${r.name}`} className={r.own ? 'own' : undefined}>
                  <th scope="row">
                    {r.name}
                    {r.own ? ' (우리)' : ''}
                  </th>
                  <td>{r.rate === null ? '—' : `${r.k}/${r.n}`}</td>
                  <td>{pct(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
