import { useState } from 'react'
import type { WeeklyScorecard } from '../prompts/b8-report'
import { kstStamp } from '../lib/runTrend'
import {
  coverText,
  defaultCoverTitle,
  engineLabel,
  groupLabel,
  groupPageText,
  pctText,
  placeText,
  rankText,
  reportWeekLabel,
  summaryText,
  type CohortPages,
  type GroupKey,
  type GroupStat,
  type PageBrand,
  type QuestionPill,
  type ReportLang,
  type TopicPill,
} from '../lib/reportCohortPages'

/**
 * 정기진단 보고서 앞 다섯 쪽 — 표지 · 한눈에 · 읽는 법 · 공통 질문 · 전용 질문(src/lib/reportCohortPages.ts). 종이에서는 쪽마다 새 장에서
 * 시작한다. 표지 제목은 자동 제안을 운영자가 고칠 수 있고, 고친 문장은 이 PC에 그 주 보고서별 · 언어별로 남는다.
 *
 * 영문판(lang='en', 2026-12-09)은 같은 숫자에 영어 문장을 쓴다. 질문 주제 이름은 질문지에 한국어 자유 문구로 붙어 옮길 수 없어,
 * 영문판은 주제 대신 질문 문장 그대로를 보인다(사용자 결정). 화면 조작(제목 고치기 단추)은 한국어 그대로 둔다 — 종이에 실리지 않는다.
 */

const L = {
  ko: {
    eyebrow: '정기진단 보고서 · 비교 그룹 측정',
    brand: '브랜드',
    mention: '언급',
    avgRank: '평균 순위',
    firstPicks: '1순위 답',
    ownedAnswers: '자사 인용 답',
    prevRun: '직전 측정',
    bank: '질문지',
    read: '읽기',
    byTopic: '어떤 질문에서 불렸나 — 질문 주제별',
    hitTopics: '불린 주제',
    missTopics: '한 번도 불리지 않은 주제 · 대신 가장 많이 불린 곳',
    none: '없음',
    allHit: '없음 — 모든 주제에서 불렸습니다',
    nobody: ' · 아무도',
    scoreRank: '점수 · 순위',
    avgRecRank: '평균 추천 순위',
    engines: '엔진',
    questions: '질문',
    source: 'Web4AI Brand AEO · 출처: 앱 측정 기록',
    glance: '1. 한눈에',
    howTo: '읽는 법',
    howToTitle: '무엇을, 누구와, 어떤 질문으로 쟀나',
    compared: '비교 대상',
    role: '구분',
    site: '공식 사이트',
    names: '언급으로 세는 이름',
    self: '측정 브랜드',
    other: '비교',
    noSite: '등록 없음',
    sets: '질문 묶음',
    set: '묶음',
    count: '개수',
    asks: '무엇을 묻나 (질문 주제)',
    who: '누가 받나',
    noTopic: '주제 기록 없음',
    named: '이름 넣은 질문',
    namedAsks: '브랜드 이름을 넣어 묻는 질문 — 자사 사이트 인용을 봅니다',
    namedNote: '언급 · 순위 점수에는 세지 않음',
    notes: '함께 알아 둘 점',
    conditions: '이번 측정의 조건',
  },
  en: {
    eyebrow: 'AI Visibility Report · Benchmark group',
    brand: 'Brand',
    mention: 'Mentions',
    avgRank: 'Avg. rank',
    firstPicks: 'First picks',
    ownedAnswers: 'Official-site citations',
    prevRun: 'Previous run',
    bank: 'question set',
    read: 'Reading',
    byTopic: 'Where it was not mentioned — by question',
    hitTopics: '',
    missTopics: '',
    none: 'None',
    allHit: '',
    nobody: '',
    scoreRank: 'Score · rank',
    avgRecRank: 'Avg. recommendation rank',
    engines: 'Engines',
    questions: 'Questions',
    source: 'Web4AI Brand AEO · Source: app measurement records',
    glance: '1. At a glance',
    howTo: 'How to read this report',
    howToTitle: 'What was measured, against whom, with which questions',
    compared: 'Brands compared',
    role: 'Role',
    site: 'Official site',
    names: 'Names counted as a mention',
    self: 'Measured brand',
    other: 'Benchmark',
    noSite: 'Not registered',
    sets: 'Question sets',
    set: 'Set',
    count: 'Count',
    asks: 'What it asks (examples)',
    who: 'Asked for',
    noTopic: '—',
    named: 'Branded questions',
    namedAsks: 'Questions that include the brand name — used to check official-site citations',
    namedNote: 'not counted in mention or rank scores',
    notes: 'Good to know',
    conditions: 'Conditions of this run',
  },
} as const

const titleKey = (tenantId: string, weekOf: string, lang: ReportLang) => `report-cover-title:${lang === 'en' ? 'en:' : ''}${tenantId}:${weekOf}`

function readTitle(tenantId: string, weekOf: string, lang: ReportLang): string | null {
  try {
    return localStorage.getItem(titleKey(tenantId, weekOf, lang))
  } catch (err) {
    console.warn('표지 제목을 읽지 못했습니다', err)
    return null
  }
}

function CoverTitle({ card, lang }: { card: WeeklyScorecard; lang: ReportLang }) {
  const auto = defaultCoverTitle(card, lang)
  const key = `${card.tenantId}|${card.weekOf}|${lang}`
  const [saved, setSaved] = useState<{ key: string; value: string | null }>(() => ({ key, value: readTitle(card.tenantId, card.weekOf, lang) }))
  const [draft, setDraft] = useState<string | null>(null)
  // 다른 브랜드 · 주 · 언어로 바뀌면 그 보고서의 제목을 다시 읽는다(렌더 중 비우기 — set-state-in-effect 대신).
  if (saved.key !== key) {
    setSaved({ key, value: readTitle(card.tenantId, card.weekOf, lang) })
    setDraft(null)
  }
  const title = saved.value?.trim() || auto
  const store = (value: string | null) => {
    try {
      if (value) localStorage.setItem(titleKey(card.tenantId, card.weekOf, lang), value)
      else localStorage.removeItem(titleKey(card.tenantId, card.weekOf, lang))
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
        {lang === 'en' ? ' · 영문판' : ''}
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
  const t = L.ko
  const hit = pills.filter((p) => p.hit)
  const miss = pills.filter((p) => !p.hit)
  return (
    <>
      <p className="rcp-pill-head">{t.hitTopics}</p>
      <div className="rcp-pills">
        {hit.length ? hit.map((p) => <span key={p.topic} className="rcp-pill hit">{p.topic}</span>) : <span className="muted">{t.none}</span>}
      </div>
      <p className="rcp-pill-head">{t.missTopics}</p>
      <div className="rcp-pills">
        {miss.length ? (
          miss.map((p) => (
            <span key={p.topic} className={`rcp-pill ${p.instead ? 'miss' : 'none'}`}>
              {p.topic}
              {p.instead ? ` → ${p.instead}` : t.nobody}
            </span>
          ))
        ) : (
          <span className="muted">{t.allHit}</span>
        )}
      </div>
    </>
  )
}

/** 영문판 — 주제 대신 질문 문장. 한 번도 불리지 않은 질문을 대신 많이 불린 순으로 다섯 개까지. */
const MISSED_SHOWN = 5

function MissedQuestions({ pills, brandName }: { pills: QuestionPill[]; brandName: string }) {
  const hit = pills.filter((p) => p.hit).length
  const miss = pills.filter((p) => !p.hit).sort((a, b) => b.insteadCount - a.insteadCount)
  return (
    <>
      <p className="rcp-pill-head">
        {brandName} was mentioned in {hit} of {pills.length} questions.
        {miss.length > 0 && ` Never mentioned in ${miss.length}${miss.length > MISSED_SHOWN ? ` — the ${MISSED_SHOWN} where others were mentioned most` : ''}:`}
      </p>
      {miss.length > 0 ? (
        <ul className="rcp-qlist">
          {miss.slice(0, MISSED_SHOWN).map((p) => (
            <li key={p.text}>
              <q>{p.text}</q>
              <span className="rcp-q-instead">{p.instead ? `→ ${p.instead} (${p.insteadCount})` : '→ no brand mentioned'}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Mentioned in every question.</p>
      )}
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

function GroupPage({
  pages,
  card,
  gkey,
  eyebrow,
  lang,
  appendix,
}: {
  pages: CohortPages
  card: WeeklyScorecard
  gkey: GroupKey
  eyebrow: string
  lang: ReportLang
  appendix: boolean
}) {
  const t = L[lang]
  const en = lang === 'en'
  const g = pages.groups[gkey]!
  const showPrev = pages.self.prev[gkey] !== null && pages.prevRun !== null
  const prevBank = pages.prevRun?.bankVersion && pages.prevRun.bankVersion !== card.questionBankVersion ? pages.prevRun.bankVersion : null
  const text = groupPageText(pages, gkey, lang)
  const pick = (b: PageBrand) => b.groups[gkey]
  const rows = [...pages.brands].sort((a, b) => {
    const sa = pick(a)
    const sb = pick(b)
    if (!sa || !sb) return Number(!sa) - Number(!sb)
    return sb.mentioned / (sb.responses || 1) - sa.mentioned / (sa.responses || 1) || Number(b.isSelf) - Number(a.isSelf)
  })
  return (
    <section className="rcp-page">
      {/* 부록에서는 번호를 글자로 쓰지 않고 부록 번호(CSS 카운터 apx)로 — 묶음이 하나뿐이어도 뒤 절 번호가 이어진다. */}
      <p className={appendix ? 'rcp-eyebrow apx-num' : 'rcp-eyebrow'}>{appendix ? eyebrow.replace(/^\d+\. /, '') : eyebrow}</p>
      <h2 className="rcp-h2">{text.title}</h2>
      <div className="table-wrap">
        <table className="rcp-table">
          <thead>
            <tr>
              <th>{t.brand}</th>
              <th>{t.mention}</th>
              {pages.engines.map((e) => (
                <th key={e} className="c">
                  {engineLabel(e)}
                </th>
              ))}
              <th className="r">{t.avgRank}</th>
              <th className="r">{t.firstPicks}</th>
              <th className="r">{t.ownedAnswers}</th>
              {showPrev && (
                <th className="r">
                  {t.prevRun}
                  <span className="rcp-th-sub">
                    {pages.prevRun!.at ? kstStamp(pages.prevRun!.at) : reportWeekLabel(pages.prevRun!.weekOf, lang)}
                    {prevBank ? ` · ${t.bank} ${prevBank}` : ''}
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
                  <td className="r num">{s ? rankText(s.avgRank, 'en') : '—'}</td>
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
      {en ? (
        <p className="rcp-legend">
          {g.questions} questions × {pages.engines.length} engines. Engine columns = answers from that engine that mention the brand. First picks = answers
          that recommend it first. Official-site citations = answers that cite the brand&apos;s own site as a source. — = the brand did not receive these
          questions, or the record could not be read.
          {showPrev &&
            ` Previous run = mentions on the same ${g.questions} questions in the run just before, with the same engines, judge and models (▲▼ = change since then${prevBank ? '; the question set version differs, but these questions are identical' : ''}). — where there is no record or the conditions differ.`}
        </p>
      ) : (
        <p className="rcp-legend">
          {g.questions}문항 × 엔진 {pages.engines.length}곳. 엔진 칸 = 엔진별 불린 답 수. 1순위 답 = 첫 추천으로 나온 답. 자사 인용 답 = 그 곳 공식 사이트를
          출처로 단 답. — = 이 질문을 받지 않았거나 기록을 읽지 못함.
          {showPrev &&
            ` 직전 측정 = 같은 ${g.questions}문항을 같은 엔진 · 판정 · 모델로 잰 바로 앞 회차의 불린 답 수(▲▼ = 이번과의 차${prevBank ? ', 질문지 판은 달라도 이 묶음 문장은 같음' : ''}) — 기록이 없거나 조건이 다른 곳은 —.`}
        </p>
      )}
      <div className="rcp-cards two">
        <div className="rcp-card info">
          <h4>{t.read}</h4>
          <ul>
            {text.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
        <div className="rcp-card info">
          <h4>{t.byTopic}</h4>
          {en ? <MissedQuestions pills={pages.questions[gkey]} brandName={pages.self.brandName} /> : <Pills pills={pages.topics[gkey]} />}
        </div>
      </div>
    </section>
  )
}

export default function ReportCohortPages({
  pages,
  card,
  prevBankVersion,
  lang = 'ko',
  appendix = false,
}: {
  pages: CohortPages
  card: WeeklyScorecard
  prevBankVersion: string | null
  lang?: ReportLang
  /** 부록으로 쓸 때 — 표지 · 한눈에는 본문 다섯 쪽(ReportCompactPages)이 대신해 빼고, 읽는 법 · 묶음 쪽만 싣는다. */
  appendix?: boolean
}) {
  const t = L[lang]
  const en = lang === 'en'
  const cover = coverText(pages, lang)
  const summary = summaryText(pages, lang)
  const { self, groups, engines, named } = pages
  const englishQuestions = /영어/.test(card.region ?? '')
  const repeats = card.repeatsPerQuestion ?? 1
  const bankChanged = prevBankVersion && card.questionBankVersion && prevBankVersion !== card.questionBankVersion
  const aliasText = (b: PageBrand) => {
    const names = b.aliases.filter((a) => a !== b.brandName)
    if (names.length === 0) return b.brandName
    const shown = [b.brandName, ...names.slice(0, 3)]
    return `${shown.join(' · ')}${names.length > 3 ? (en ? ` +${names.length - 3} more` : ` 외 ${names.length - 3}`) : ''}`
  }
  const scoreRank = (b: PageBrand) => (en ? `${b.score} pts · ${placeText({ rank: b.position, tied: b.tied }, 'en')}` : `${b.score}점 · ${placeText({ rank: b.position, tied: b.tied })}`)
  const groupList = [groups.common, groups.dedicated].filter(Boolean) as NonNullable<typeof groups.common>[]
  const receivers = (key: GroupKey) => {
    const k = pages.brands.filter((b) => b.groups[key] !== null).length
    if (k === pages.brands.length) return en ? `All ${k} brands` : `${k}곳 모두`
    return en ? `${k} brands` : `${k}곳`
  }
  return (
    <div className={appendix ? 'rcp rcp-appendix' : 'rcp'} lang={lang}>
      {/* 1쪽 · 표지 */}
      {!appendix && (
      <section className="rcp-page rcp-cover">
        <div className="rcp-band">
          <p className="rcp-band-eyebrow">
            <span>{t.eyebrow}</span>
            <span>{reportWeekLabel(card.weekOf, lang)}</span>
          </p>
          <CoverTitle card={card} lang={lang} />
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
            <dd>{scoreRank(self)}</dd>
          </div>
          <div>
            <dt>{t.avgRecRank}</dt>
            <dd>{rankText(self.unnamed!.avgRank, lang)}</dd>
          </div>
          <div>
            <dt>{t.engines}</dt>
            <dd>
              {engines.map(engineLabel).join(' · ')} · {en ? `${repeats}× per question` : `질문마다 ${repeats}번`}
            </dd>
          </div>
          <div>
            <dt>{t.questions}</dt>
            <dd>
              {en ? `${self.unnamed!.questions} unbranded` : `이름 없는 ${self.unnamed!.questions}`}
              {named ? (en ? ` · ${named.questions} branded` : ` · 이름 넣은 ${named.questions}`) : ''}
              {card.questionBankVersion ? ` · ${en ? 'set' : '질문지'} ${card.questionBankVersion}` : ''}
            </dd>
          </div>
        </dl>
        <p className="rcp-cover-foot">
          <span className="rcp-logo">AI O2O</span>
          <span>{t.source}</span>
        </p>
      </section>
      )}

      {/* 2쪽 · 한눈에 */}
      {!appendix && (
      <section className="rcp-page">
        <p className="rcp-eyebrow">{t.glance}</p>
        <h2 className="rcp-h2">{summary.title}</h2>
        <div className="table-wrap">
          <table className="rcp-table">
            <thead>
              <tr>
                <th>{t.brand}</th>
                <th className="r">{t.scoreRank}</th>
                <th className="rcp-wide">
                  {en ? `Unbranded questions (${self.unnamed!.questions})` : `이름 없는 질문 ${self.unnamed!.questions}`}
                  {groups.dedicated && (
                    <span className="rcp-th-sub">
                      {en
                        ? `= ${groups.common!.questions} shared + ${groups.dedicated.questions} dedicated`
                        : `= 공통 ${groups.common!.questions} + 전용 ${groups.dedicated.questions}`}
                    </span>
                  )}
                </th>
                {groups.dedicated && <th className="r">{en ? `└ Shared ${groups.common!.questions}` : `└ 공통 ${groups.common!.questions}`}</th>}
                {groups.dedicated && <th className="r">{en ? `└ Dedicated ${groups.dedicated.questions}` : `└ 전용 ${groups.dedicated.questions}`}</th>}
                <th className="r">{t.avgRecRank}</th>
              </tr>
            </thead>
            <tbody>
              {pages.brands.map((b) => {
                const top = Math.max(...pages.brands.map((x) => (x.unnamed && x.unnamed.responses ? x.unnamed.mentioned / x.unnamed.responses : 0)))
                const rate = b.unnamed && b.unnamed.responses ? b.unnamed.mentioned / b.unnamed.responses : 0
                return (
                  <tr key={b.tenantId} className={b.isSelf ? 'self' : undefined}>
                    <td>{b.brandName}</td>
                    <td className="r num">{en ? `${b.score} · ${placeText({ rank: b.position, tied: b.tied }, 'en')}` : `${b.score} · ${placeText({ rank: b.position, tied: b.tied })}`}</td>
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
                    <td className="r num">{b.unnamed ? rankText(b.unnamed.avgRank, lang) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {en ? (
          <p className="rcp-legend">
            Mentions = answers in which the brand name, or another registered name for it, appears / all answers (questions × {engines.length} engines).
            {groups.dedicated && ' The third column is the sum of the next two.'} Bars are relative to the most-mentioned brand. Average recommendation
            rank = where the brand appears among the recommendations when it is mentioned (lower is earlier). Score · rank = Brand AEO Score and position
            within the benchmark group.
          </p>
        ) : (
          <p className="rcp-legend">
            언급 = 그 브랜드 이름이나 등록된 다른 이름이 답에 나온 수 / 답 수(질문 × 엔진 {engines.length}곳).
            {groups.dedicated && ' 셋째 칸 = 뒤 두 칸의 합.'} 막대는 가장 많이 불린 곳 대비. 평균 추천 순위 = 불린 답에서 몇 번째로 추천됐는지(작을수록 앞).
            점수 · 순위는 Brand AEO Score와 비교 그룹 안 순위입니다.
          </p>
        )}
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
      )}

      {/* 3쪽 · 읽는 법 */}
      <section className="rcp-page">
        {/* 부록에서는 부록 번호(1. 읽는 법 — CSS 카운터 apx)를 붙여 뒤 절과 번호를 잇는다. */}
        <p className={appendix ? 'rcp-eyebrow apx-num' : 'rcp-eyebrow'}>{t.howTo}</p>
        <h2 className="rcp-h2">{t.howToTitle}</h2>
        <h3 className="rcp-h3">{t.compared}</h3>
        <div className="table-wrap">
          <table className="rcp-table">
            <thead>
              <tr>
                <th>{t.role}</th>
                <th>{t.brand}</th>
                <th>{t.site}</th>
                <th>{t.names}</th>
              </tr>
            </thead>
            <tbody>
              {[self, ...pages.brands.filter((b) => !b.isSelf)].map((b) => (
                <tr key={b.tenantId} className={b.isSelf ? 'self' : undefined}>
                  <td>{b.isSelf ? t.self : t.other}</td>
                  <td>{b.brandName}</td>
                  <td className="wrap">{b.ownedDomains.length ? b.ownedDomains.join(' · ') : <span className="muted">{t.noSite}</span>}</td>
                  <td className="wrap">{aliasText(b)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="rcp-h3">{t.sets}</h3>
        <div className="table-wrap">
          <table className="rcp-table">
            <thead>
              <tr>
                <th>{t.set}</th>
                <th className="r">{t.count}</th>
                <th>{t.asks}</th>
                <th className="r">{t.who}</th>
              </tr>
            </thead>
            <tbody>
              {groupList.map((g) => (
                <tr key={g.key}>
                  <td>
                    <b>{groupLabel(g, lang)}</b>
                  </td>
                  <td className="r num">{g.questions}</td>
                  <td className="wrap">
                    {en ? (
                      g.examples.length ? (
                        <span className="rcp-examples">
                          {g.examples.map((q) => (
                            <q key={q}>{q}</q>
                          ))}
                        </span>
                      ) : (
                        <span className="muted">{t.noTopic}</span>
                      )
                    ) : (
                      g.topics.join(' · ') || <span className="muted">{t.noTopic}</span>
                    )}
                  </td>
                  <td className="r">{receivers(g.key)}</td>
                </tr>
              ))}
              {named && (
                <tr>
                  <td>
                    <b>{t.named}</b>
                  </td>
                  <td className="r num">{named.questions}</td>
                  <td className="wrap">{t.namedAsks}</td>
                  <td className="r wrap">
                    {en ? `${self.brandName} only` : `${self.brandName}만`}
                    <span className="rcp-th-sub">{t.namedNote}</span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="rcp-cards two">
          <div className="rcp-card info">
            <h4>{t.notes}</h4>
            {en ? (
              <ul>
                <li>
                  <b>What counts as a mention</b> — besides the brand name, any of the names in the table above counts. The same rule applies to every brand
                  in the group.
                </li>
                <li>
                  <b>Questions · engines</b> — {englishQuestions ? 'Questions are asked in English. ' : ''}
                  Each question is asked {repeats}× on {engines.map(engineLabel).join(' · ')}.
                </li>
              </ul>
            ) : (
              <ul>
                <li>
                  <b>언급 기준</b> — 브랜드 이름뿐 아니라 위 표의 「언급으로 세는 이름」이 답에 나와도 언급으로 셉니다. 비교 그룹 모든 곳에 같은 규칙입니다.
                </li>
                <li>
                  <b>질문 · 엔진</b> — {englishQuestions ? '질문은 영어로 묻습니다. ' : ''}
                  {engines.map(engineLabel).join(' · ')}에 질문마다 {repeats}번씩 묻습니다.
                </li>
              </ul>
            )}
          </div>
          <div className="rcp-card info">
            <h4>{t.conditions}</h4>
            {en ? (
              <ul>
                {bankChanged && (
                  <li>
                    <b>Question set changed</b> — the set differs from the previous measurement ({prevBankVersion} → {card.questionBankVersion}), so score
                    changes are not compared directly.
                  </li>
                )}
                <li>
                  <b>Run-to-run variation</b> — AI answers vary slightly even under identical conditions. A difference of a few points is treated as a finding
                  only when it goes the same way twice.
                </li>
              </ul>
            ) : (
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
            )}
          </div>
        </div>
      </section>

      {/* 4쪽 · 공통 질문, 5쪽 · 전용 질문 */}
      <GroupPage
        pages={pages}
        card={card}
        lang={lang}
        appendix={appendix}
        gkey="common"
        eyebrow={
          groups.dedicated
            ? en
              ? `2. Shared questions · ${groups.common!.questions} for the whole group`
              : `2. 공통 질문 · 비교 그룹 ${groups.common!.questions}문항`
            : en
              ? '2. Unbranded questions'
              : '2. 이름 없는 질문'
        }
      />
      {groups.dedicated && (
        <GroupPage
          pages={pages}
          card={card}
          lang={lang}
          appendix={appendix}
          gkey="dedicated"
          eyebrow={en ? `3. Dedicated questions · ${groups.dedicated.questions}` : `3. 전용 질문 · ${groups.dedicated.questions}문항`}
        />
      )}
    </div>
  )
}
