import { useState } from 'react'
import type { WeeklyScorecard } from '../prompts/b8-report'
import { weekLabel } from '../lib/format'
import { kstStamp } from '../lib/runTrend'
import {
  coverText,
  defaultCoverTitle,
  engineLabel,
  groupPageText,
  pctText,
  rankText,
  summaryText,
  type CohortPages,
  type GroupKey,
  type GroupStat,
  type PageBrand,
  type TopicPill,
} from '../lib/reportCohortPages'

/**
 * 정기진단 보고서 앞 다섯 쪽 — 표지 · 한눈에 · 읽는 법 · 공통 질문 · 전용 질문(src/lib/reportCohortPages.ts). 종이에서는 쪽마다 새 장에서
 * 시작한다. 표지 제목은 자동 제안을 운영자가 고칠 수 있고, 고친 문장은 이 PC에 그 주 보고서별로 남는다.
 */

const titleKey = (tenantId: string, weekOf: string) => `report-cover-title:${tenantId}:${weekOf}`

function readTitle(tenantId: string, weekOf: string): string | null {
  try {
    return localStorage.getItem(titleKey(tenantId, weekOf))
  } catch (err) {
    console.warn('표지 제목을 읽지 못했습니다', err)
    return null
  }
}

function CoverTitle({ card }: { card: WeeklyScorecard }) {
  const auto = defaultCoverTitle(card)
  const key = `${card.tenantId}|${card.weekOf}`
  const [saved, setSaved] = useState<{ key: string; value: string | null }>(() => ({ key, value: readTitle(card.tenantId, card.weekOf) }))
  const [draft, setDraft] = useState<string | null>(null)
  // 다른 브랜드 · 주로 바뀌면 그 보고서의 제목을 다시 읽는다(렌더 중 비우기 — set-state-in-effect 대신).
  if (saved.key !== key) {
    setSaved({ key, value: readTitle(card.tenantId, card.weekOf) })
    setDraft(null)
  }
  const title = saved.value?.trim() || auto
  const store = (value: string | null) => {
    try {
      if (value) localStorage.setItem(titleKey(card.tenantId, card.weekOf), value)
      else localStorage.removeItem(titleKey(card.tenantId, card.weekOf))
    } catch (err) {
      console.warn('표지 제목을 저장하지 못했습니다', err)
    }
    setSaved({ key, value })
    setDraft(null)
  }
  if (draft !== null) {
    return (
      <div className="rcp-title-edit no-print">
        <textarea value={draft} rows={2} onChange={(e) => setDraft(e.target.value)} aria-label="표지 제목" />
        <div className="rcp-title-actions">
          <button type="button" className="btn primary" onClick={() => store(draft.trim() || null)}>
            저장
          </button>
          <button type="button" className="btn" onClick={() => setDraft(null)}>
            취소
          </button>
          <button type="button" className="btn ghost" onClick={() => store(null)}>
            자동 제안으로 되돌리기
          </button>
        </div>
      </div>
    )
  }
  return (
    <>
      <h1 className="rcp-cover-title">{title}</h1>
      <button type="button" className="rcp-title-btn no-print" onClick={() => setDraft(title)}>
        {saved.value ? '표지 제목 고치기 (고친 제목)' : '표지 제목 고치기 (자동 제안)'}
      </button>
    </>
  )
}

function Kn({ s }: { s: GroupStat | null }) {
  if (!s) return <span className="muted">—</span>
  return (
    <span className="rcp-kn">
      <b>
        {s.mentioned}/{s.responses}
      </b>
      <span>{pctText(s.mentioned, s.responses)}</span>
    </span>
  )
}

function Pills({ pills }: { pills: TopicPill[] }) {
  const hit = pills.filter((p) => p.hit)
  const miss = pills.filter((p) => !p.hit)
  return (
    <>
      <p className="rcp-pill-head">불린 주제</p>
      <div className="rcp-pills">
        {hit.length ? hit.map((p) => <span key={p.topic} className="rcp-pill hit">{p.topic}</span>) : <span className="muted">없음</span>}
      </div>
      <p className="rcp-pill-head">한 번도 불리지 않은 주제 · 대신 가장 많이 불린 곳</p>
      <div className="rcp-pills">
        {miss.length ? (
          miss.map((p) => (
            <span key={p.topic} className={`rcp-pill ${p.instead ? 'miss' : 'none'}`}>
              {p.topic}
              {p.instead ? ` → ${p.instead}` : ' · 아무도'}
            </span>
          ))
        ) : (
          <span className="muted">없음 — 모든 주제에서 불렸습니다</span>
        )}
      </div>
    </>
  )
}


/** 직전 측정 칸 — 불린 응답 수와 이번과의 차(응답 수가 같을 때만). */
function PrevCell({ prev, now }: { prev: { mentioned: number; responses: number } | null; now: GroupStat | null }) {
  if (!prev || !now) return <span className="muted">—</span>
  if (prev.responses !== now.responses) {
    return (
      <span className="num">
        {prev.mentioned}/{prev.responses}
      </span>
    )
  }
  const d = now.mentioned - prev.mentioned
  return (
    <span className="num">
      {prev.mentioned}
      <span className={`rcp-delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'same'}`}>{d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : '='}</span>
    </span>
  )
}

function GroupPage({ pages, card, gkey, eyebrow }: { pages: CohortPages; card: WeeklyScorecard; gkey: GroupKey; eyebrow: string }) {
  const g = pages.groups[gkey]!
  const showPrev = pages.self.prev[gkey] !== null && pages.prevRun !== null
  const prevBank = pages.prevRun?.bankVersion && pages.prevRun.bankVersion !== card.questionBankVersion ? pages.prevRun.bankVersion : null
  const text = groupPageText(pages, gkey)
  const pick = (b: PageBrand) => b.groups[gkey]
  const rows = [...pages.brands].sort((a, b) => {
    const sa = pick(a)
    const sb = pick(b)
    if (!sa || !sb) return Number(!sa) - Number(!sb)
    return sb.mentioned / (sb.responses || 1) - sa.mentioned / (sa.responses || 1) || Number(b.isSelf) - Number(a.isSelf)
  })
  return (
    <section className="rcp-page">
      <p className="rcp-eyebrow">{eyebrow}</p>
      <h2 className="rcp-h2">{text.title}</h2>
      <div className="table-wrap">
        <table className="rcp-table">
          <thead>
            <tr>
              <th>브랜드</th>
              <th>언급</th>
              {pages.engines.map((e) => (
                <th key={e} className="c">
                  {engineLabel(e)}
                </th>
              ))}
              <th className="r">평균 순위</th>
              <th className="r">1순위 답</th>
              <th className="r">자사 인용 답</th>
              {showPrev && (
                <th className="r">
                  직전 측정
                  <span className="rcp-th-sub">
                    {pages.prevRun!.at ? kstStamp(pages.prevRun!.at) : weekLabel(pages.prevRun!.weekOf)}
                    {prevBank ? ` · 질문지 ${prevBank}` : ''}
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => {
              const s = pick(b)
              return (
                <tr key={b.tenantId} className={b.isSelf ? 'self' : undefined}>
                  <td>{b.brandName}</td>
                  <td>
                    <Kn s={s} />
                  </td>
                  {pages.engines.map((e) => (
                    <td key={e} className="c num">
                      {s ? (s.byEngine[e] ?? 0) : '—'}
                    </td>
                  ))}
                  <td className="r num">{s ? rankText(s.avgRank).replace('위', '') : '—'}</td>
                  <td className="r num">{s ? s.firstRank : '—'}</td>
                  <td className="r num">{s ? s.owned : '—'}</td>
                  {showPrev && (
                    <td className="r">
                      <PrevCell prev={b.prev[gkey]} now={s} />
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="rcp-legend">
        {g.questions}문항 × 엔진 {pages.engines.length}곳. 엔진 칸 = 엔진별 불린 답 수. 1순위 답 = 첫 추천으로 나온 답. 자사 인용 답 = 그 곳 공식 사이트를
        출처로 단 답. — = 이 질문을 받지 않았거나 기록을 읽지 못함.
        {showPrev &&
          ` 직전 측정 = 같은 ${g.questions}문항을 같은 엔진 · 판정 · 모델로 잰 바로 앞 회차의 불린 답 수(▲▼ = 이번과의 차${prevBank ? ', 질문지 판은 달라도 이 묶음 문장은 같음' : ''}) — 기록이 없거나 조건이 다른 곳은 —.`}
      </p>
      <div className="rcp-cards two">
        <div className="rcp-card info">
          <h4>읽기</h4>
          <ul>
            {text.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
        <div className="rcp-card info">
          <h4>어떤 질문에서 불렸나 — 질문 주제별</h4>
          <Pills pills={pages.topics[gkey]} />
        </div>
      </div>
    </section>
  )
}

export default function ReportCohortPages({ pages, card, prevBankVersion }: { pages: CohortPages; card: WeeklyScorecard; prevBankVersion: string | null }) {
  const cover = coverText(pages)
  const summary = summaryText(pages)
  const { self, groups, engines, named } = pages
  const english = /영어/.test(card.region ?? '')
  const repeats = card.repeatsPerQuestion ?? 1
  const bankChanged = prevBankVersion && card.questionBankVersion && prevBankVersion !== card.questionBankVersion
  const aliasText = (b: PageBrand) => {
    const names = b.aliases.filter((a) => a !== b.brandName)
    if (names.length === 0) return b.brandName
    const shown = [b.brandName, ...names.slice(0, 3)]
    return `${shown.join(' · ')}${names.length > 3 ? ` 외 ${names.length - 3}` : ''}`
  }
  return (
    <div className="rcp">
      {/* 1쪽 · 표지 */}
      <section className="rcp-page rcp-cover">
        <div className="rcp-band">
          <p className="rcp-band-eyebrow">
            <span>정기진단 보고서 · 비교 그룹 측정</span>
            <span>{weekLabel(card.weekOf)}</span>
          </p>
          <CoverTitle card={card} />
          <p className="rcp-cover-sub">{cover.sub}</p>
        </div>
        <p className="rcp-verdict">
          <b>{cover.verdict}</b>
          {cover.badges.map((b) => (
            <span key={b.text} className={`rcp-badge ${b.tone}`}>
              {b.text}
            </span>
          ))}
        </p>
        <div className="rcp-kpis">
          {cover.kpis.map((k) => (
            <div key={k.label} className="rcp-kpi">
              <p className="rcp-kpi-label">{k.label}</p>
              <p className="rcp-kpi-value">
                {k.value}
                {k.small && <small>{k.small}</small>}
              </p>
              <p className="rcp-kpi-note">{k.note}</p>
              {k.badge && <span className="rcp-kpi-badge">{k.badge}</span>}
            </div>
          ))}
        </div>
        <dl className="rcp-strip">
          <div>
            <dt>Brand AEO Score</dt>
            <dd>
              {self.score}점 · {self.tied ? '공동 ' : ''}
              {self.position}위
            </dd>
          </div>
          <div>
            <dt>평균 추천 순위</dt>
            <dd>{rankText(self.unnamed!.avgRank)}</dd>
          </div>
          <div>
            <dt>엔진</dt>
            <dd>
              {engines.map(engineLabel).join(' · ')} · 질문마다 {repeats}번
            </dd>
          </div>
          <div>
            <dt>질문</dt>
            <dd>
              이름 없는 {self.unnamed!.questions}
              {named ? ` · 이름 넣은 ${named.questions}` : ''}
              {card.questionBankVersion ? ` · 질문지 ${card.questionBankVersion}` : ''}
            </dd>
          </div>
        </dl>
        <p className="rcp-cover-foot">
          <span className="rcp-logo">AI O2O</span>
          <span>Web4AI Brand AEO · 출처: 앱 측정 기록</span>
        </p>
      </section>

      {/* 2쪽 · 한눈에 */}
      <section className="rcp-page">
        <p className="rcp-eyebrow">1. 한눈에</p>
        <h2 className="rcp-h2">{summary.title}</h2>
        <div className="table-wrap">
          <table className="rcp-table">
            <thead>
              <tr>
                <th>브랜드</th>
                <th className="r">점수 · 순위</th>
                <th className="rcp-wide">
                  이름 없는 질문 {self.unnamed!.questions}
                  {groups.dedicated && (
                    <span className="rcp-th-sub">
                      = 공통 {groups.common!.questions} + 전용 {groups.dedicated.questions}
                    </span>
                  )}
                </th>
                {groups.dedicated && <th className="r">└ 공통 {groups.common!.questions}</th>}
                {groups.dedicated && <th className="r">└ 전용 {groups.dedicated.questions}</th>}
                <th className="r">평균 추천 순위</th>
              </tr>
            </thead>
            <tbody>
              {pages.brands.map((b) => {
                const top = Math.max(...pages.brands.map((x) => (x.unnamed && x.unnamed.responses ? x.unnamed.mentioned / x.unnamed.responses : 0)))
                const rate = b.unnamed && b.unnamed.responses ? b.unnamed.mentioned / b.unnamed.responses : 0
                return (
                  <tr key={b.tenantId} className={b.isSelf ? 'self' : undefined}>
                    <td>{b.brandName}</td>
                    <td className="r num">
                      {b.score} · {b.tied ? '공동 ' : ''}
                      {b.position}위
                    </td>
                    <td>
                      <Kn s={b.unnamed} />
                      {b.unnamed && (
                        <div className="rcp-bar">
                          <i style={{ width: `${top > 0 ? Math.round((rate / top) * 100) : 0}%` }} />
                        </div>
                      )}
                    </td>
                    {groups.dedicated && (
                      <td className="r">
                        <Kn s={b.groups.common} />
                      </td>
                    )}
                    {groups.dedicated && (
                      <td className="r">
                        <Kn s={b.groups.dedicated} />
                      </td>
                    )}
                    <td className="r num">{b.unnamed ? rankText(b.unnamed.avgRank) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="rcp-legend">
          언급 = 그 브랜드 이름이나 등록된 다른 이름이 답에 나온 수 / 답 수(질문 × 엔진 {engines.length}곳).
          {groups.dedicated && ' 셋째 칸 = 뒤 두 칸의 합.'} 막대는 가장 많이 불린 곳 대비. 평균 추천 순위 = 불린 답에서 몇 번째로 추천됐는지(작을수록 앞).
          점수 · 순위는 Brand AEO Score와 비교 그룹 안 순위입니다.
        </p>
        <div className="rcp-cards three">
          {summary.cards.map((c) => (
            <div key={c.title} className={`rcp-card ${c.tone}`}>
              <h4>{c.title}</h4>
              <ul>
                {c.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* 3쪽 · 읽는 법 */}
      <section className="rcp-page">
        <p className="rcp-eyebrow">읽는 법</p>
        <h2 className="rcp-h2">무엇을, 누구와, 어떤 질문으로 쟀나</h2>
        <h3 className="rcp-h3">비교 대상</h3>
        <div className="table-wrap">
          <table className="rcp-table">
            <thead>
              <tr>
                <th>구분</th>
                <th>브랜드</th>
                <th>공식 사이트</th>
                <th>언급으로 세는 이름</th>
              </tr>
            </thead>
            <tbody>
              {[self, ...pages.brands.filter((b) => !b.isSelf)].map((b) => (
                <tr key={b.tenantId} className={b.isSelf ? 'self' : undefined}>
                  <td>{b.isSelf ? '측정 브랜드' : '비교'}</td>
                  <td>{b.brandName}</td>
                  <td>{b.ownedDomains.length ? b.ownedDomains.join(' · ') : <span className="muted">등록 없음</span>}</td>
                  <td>{aliasText(b)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="rcp-h3">질문 묶음</h3>
        <div className="table-wrap">
          <table className="rcp-table">
            <thead>
              <tr>
                <th>묶음</th>
                <th className="r">개수</th>
                <th>무엇을 묻나 (질문 주제)</th>
                <th className="r">누가 받나</th>
              </tr>
            </thead>
            <tbody>
              {([groups.common, groups.dedicated].filter(Boolean) as NonNullable<typeof groups.common>[]).map((g) => (
                <tr key={g.key}>
                  <td>
                    <b>{g.label}</b>
                  </td>
                  <td className="r num">{g.questions}</td>
                  <td>{g.topics.join(' · ') || <span className="muted">주제 기록 없음</span>}</td>
                  <td className="r">
                    {pages.brands.every((b) => b.groups[g.key] !== null)
                      ? `${pages.brands.length}곳 모두`
                      : `${pages.brands.filter((b) => b.groups[g.key] !== null).length}곳`}
                  </td>
                </tr>
              ))}
              {named && (
                <tr>
                  <td>
                    <b>이름 넣은 질문</b>
                  </td>
                  <td className="r num">{named.questions}</td>
                  <td>브랜드 이름을 넣어 묻는 질문 — 자사 사이트 인용을 봅니다</td>
                  <td className="r">
                    {self.brandName}만
                    <span className="rcp-th-sub">언급 · 순위 점수에는 세지 않음</span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="rcp-cards two">
          <div className="rcp-card info">
            <h4>함께 알아 둘 점</h4>
            <ul>
              <li>
                <b>언급 기준</b> — 브랜드 이름뿐 아니라 위 표의 「언급으로 세는 이름」이 답에 나와도 언급으로 셉니다. 비교 그룹 모든 곳에 같은 규칙입니다.
              </li>
              <li>
                <b>질문 · 엔진</b> — {english ? '질문은 영어로 묻습니다. ' : ''}
                {engines.map(engineLabel).join(' · ')}에 질문마다 {repeats}번씩 묻습니다.
              </li>
            </ul>
          </div>
          <div className="rcp-card info">
            <h4>이번 측정의 조건</h4>
            <ul>
              {bankChanged && (
                <li>
                  <b>질문지 바뀜</b> — 지난 측정({prevBankVersion})과 질문지가 달라({card.questionBankVersion}) 점수 변화를 그대로 견주지 않습니다.
                </li>
              )}
              <li>
                <b>흔들림</b> — 같은 조건으로 다시 재도 답이 조금씩 달라집니다. 몇 %p 차이는 같은 방향이 두 번 나올 때 결론으로 봅니다.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 4쪽 · 공통 질문, 5쪽 · 전용 질문 */}
      <GroupPage pages={pages} card={card} gkey="common" eyebrow={groups.dedicated ? `2. 공통 질문 · 비교 그룹 ${groups.common!.questions}문항` : '2. 이름 없는 질문'} />
      {groups.dedicated && <GroupPage pages={pages} card={card} gkey="dedicated" eyebrow={`3. 전용 질문 · ${groups.dedicated.questions}문항`} />}
    </div>
  )
}
