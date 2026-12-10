import type { ReactNode } from 'react'
import type { WeeklyScorecard } from '../prompts/b8-report'
import { engineLabel, pctText, placeText, rankText, reportWeekLabel, type GroupKey, type GroupStat, type ReportLang } from '../lib/reportCohortPages'
import {
  compactGroupName,
  compactPositionTitle,
  compactRisks,
  compactSources,
  compactSummary,
  compactTopicsTitle,
  missedQuestions,
  postCounts,
  topicSplit,
  type CompactInput,
} from '../lib/reportCompact'

/**
 * 정기진단 보고서 본문 다섯 쪽(압축판 — src/lib/reportCompact.ts). 종이에서는 쪽마다 새 장. 나머지 절은 보고서 아래 「부록」으로 가고,
 * 「상세 포함」을 켜고 인쇄할 때만 종이에 붙는다. 영문판은 이 다섯 쪽만 영어로 인쇄한다.
 */

const MISSED_SHOWN = 5

/** 쪽 머리 — 종이에서는 첫 쪽에만 보인다(2쪽부터는 인쇄 머리말이 브랜드 · 주차 · 쪽 번호를 찍는다). */
function RunHead({ card, lang }: { card: WeeklyScorecard; lang: ReportLang }) {
  const en = lang === 'en'
  return (
    <p className="rcx-run">
      <span>
        <b>{card.brandName}</b>
        {!en && ` · ${card.industry} · ${card.region}`}
      </span>
      <span>
        {en ? 'AI Visibility Report' : '정기진단 보고서'} · {reportWeekLabel(card.weekOf, lang)}
      </span>
    </p>
  )
}

function Delta({ prev, now }: { prev: { mentioned: number; responses: number } | null; now: GroupStat | null }) {
  if (!prev || !now || prev.responses !== now.responses) return null
  const d = now.mentioned - prev.mentioned
  if (d === 0) return null
  return <span className={`rcx-delta ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? `▲${d}` : `▼${-d}`}</span>
}

function Count({ s }: { s: GroupStat | null }) {
  if (!s) return <span className="muted">—</span>
  return (
    <>
      <b className="num">{s.mentioned}</b>
      <span className="rcx-pct">{pctText(s.mentioned, s.responses)}</span>
    </>
  )
}

export default function ReportCompactPages({
  input,
  card,
  lang = 'ko',
  detail,
  scoreBasis = null,
}: {
  input: CompactInput
  card: WeeklyScorecard
  lang?: ReportLang
  /** 「상세 포함」 인쇄 — 5쪽 부록 목록의 안내 문장만 바뀐다. */
  detail: boolean
  /** 2쪽 경쟁 위치 아래에 싣는 점수 근거 절(같은 주 비교 그룹) — 없으면 null. */
  scoreBasis?: ReactNode
}) {
  const en = lang === 'en'
  const { pages } = input
  const summary = compactSummary(input, lang)
  const sources = compactSources(input, lang)
  const risks = compactRisks(input, lang)
  const split = topicSplit(pages)
  const missed = missedQuestions(pages)
  const hasDed = Boolean(pages.groups.dedicated)
  const brands = [...pages.brands].sort((a, b) => a.position - b.position || Number(b.isSelf) - Number(a.isSelf))
  const top = Math.max(0, ...brands.map((b) => (b.unnamed && b.unnamed.responses ? b.unnamed.mentioned / b.unnamed.responses : 0)))
  const trendMax = Math.max(1, ...input.trend.map((t) => t.score))
  const someDiff = input.trend.some((t) => !t.same)
  const counts = input.posts ? postCounts(input.posts.tiers) : null
  const L = (ko: string, eng: string) => (en ? eng : ko)

  return (
    <div className="rcp rcx" lang={lang}>
      {/* 1쪽 · 요약 */}
      <section className="rcp-page rcx-page">
        <RunHead card={card} lang={lang} />
        <p className="rcp-eyebrow">{L('요약', 'Summary')}</p>
        <h1 className="rcx-h1">{summary.title}</h1>
        <p className="rcx-lede">{summary.lede}</p>
        <div className="rcx-tiles">
          {summary.tiles.map((t) => (
            <div key={t.label} className={`rcx-tile${t.lead ? ' lead' : ''}`}>
              <p className="rcx-tile-k">{t.label}</p>
              <p className="rcx-tile-v">
                {t.value}
                {t.small && <small>{t.small}</small>}
              </p>
              {t.note && <p className="rcx-tile-d">{t.note}</p>}
            </div>
          ))}
        </div>
        <div className="rcx-three">
          {summary.lines.map((l) => (
            <div key={l.tag}>
              <span className={`rcx-tag ${l.tone}`}>{l.tag}</span>
              <p>{l.text}</p>
            </div>
          ))}
        </div>
        {summary.todos.length > 0 && (
          <>
            <h3 className="rcx-h3">{L('다음 2주 할 일', 'Next two weeks')}</h3>
            <ol className="rcx-todo">
              {summary.todos.map((t) => (
                <li key={t.title}>
                  <div>
                    <b>{t.title}</b>
                    <span>{t.detail}</span>
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
        <p className="rcx-foot">
          {L(
            '한 번 잰 결과는 흔들립니다. 같은 방향이 두 번 나올 때 결론으로 봅니다. 측정 조건과 셈법은 부록에 있습니다.',
            'Single runs vary; a change counts as a finding only when it goes the same way twice.',
          )}
        </p>
      </section>

      {/* 2쪽 · 경쟁 위치 */}
      <section className="rcp-page rcx-page">
        <RunHead card={card} lang={lang} />
        <p className="rcp-eyebrow">{L('경쟁 위치', 'Competitive position')}</p>
        <h2 className="rcp-h2">{compactPositionTitle(pages, lang)}</h2>
        <p className="rcx-lede">
          {hasDed
            ? L(
                `같은 질문을 같은 엔진으로 물어 이름이 나온 답의 수입니다. 공정하게 견주려면 「${compactGroupName(pages, 'common')}」 칸을 봅니다.`,
                `Answers that mention each brand, same questions and engines for all. For a fair comparison, read the “${compactGroupName(pages, 'common', 'en')}” column.`,
              )
            : L('같은 질문을 같은 엔진으로 물어 이름이 나온 답의 수입니다.', 'Answers that mention each brand, same questions and engines for all.')}
        </p>
        <div className="table-wrap">
          <table className="rcp-table rcx-table rcx-pos">
            <thead>
              <tr>
                <th>{L('브랜드', 'Brand')}</th>
                <th className="c rcx-score">{L('점수 · 순위', 'Score · rank')}</th>
                {hasDed && (
                  <th className="rcx-wide">
                    {L(`이름 없는 질문 ${pages.self.unnamed!.questions}`, `Unbranded (${pages.self.unnamed!.questions})`)}
                    {/* 이름 없는 질문 = 모두가 받는 질문 + 맞춤 질문 — 뒤 두 칸이 이 칸을 나눈 것임을 밝힌다(2026-12-10). */}
                    <span className="rcp-th-sub">
                      {L(
                        `= 모두가 받는 ${pages.groups.common!.questions} + 맞춤 ${pages.groups.dedicated!.questions}`,
                        `= ${pages.groups.common!.questions} same for all + ${pages.groups.dedicated!.questions} tailored`,
                      )}
                    </span>
                  </th>
                )}
                <th className="r">
                  {hasDed && '└ '}
                  {compactGroupName(pages, 'common', lang)}
                </th>
                {hasDed && <th className="r">└ {compactGroupName(pages, 'dedicated', lang)}</th>}
                <th className="r">{L('불릴 때 순위', 'Rank when mentioned')}</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((b) => {
                const r = b.unnamed && b.unnamed.responses ? b.unnamed.mentioned / b.unnamed.responses : 0
                return (
                  <tr key={b.tenantId} className={b.isSelf ? 'self' : undefined}>
                    <td>{b.brandName}</td>
                    <td className="c num rcx-score">
                      {b.score} · {placeText({ rank: b.position, tied: b.tied }, lang)}
                    </td>
                    {hasDed && (
                      <td className="rcx-wide">
                        {b.unnamed ? (
                          <span className="rcx-barcell">
                            <span className="rcx-bar">
                              <i
                                style={{
                                  width: `${top > 0 ? Math.round((r / top) * 100) : 0}%`,
                                }}
                              />
                            </span>
                            <Count s={b.unnamed} />
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    )}
                    {(['common', 'dedicated'] as GroupKey[])
                      .filter((k) => k === 'common' || hasDed)
                      .map((k) => (
                        <td key={k} className="r">
                          <Count s={b.groups[k]} />
                          <Delta prev={b.prev[k]} now={b.groups[k]} />
                        </td>
                      ))}
                    <td className="r num">{b.unnamed ? rankText(b.unnamed.avgRank, lang) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="rcx-foot">
          {L(
            `답 수 = 질문 × 엔진 ${pages.engines.length}곳.${pages.prevRun ? ' ▲▼ = 같은 조건으로 잰 직전 측정 대비 불린 답 수.' : ''} 순위는 작을수록 앞.`,
            `Answers = questions × ${pages.engines.length} engines.${pages.prevRun ? ' ▲▼ = change since the previous run under the same conditions.' : ''} Lower rank is earlier.`,
          )}
        </p>
        {scoreBasis && <div className="rcx-basis">{scoreBasis}</div>}
        {input.trend.length > 1 && (
          <>
            <h3 className="rcx-h3">
              {L('점수 추이', 'Score trend')}
              {someDiff && (
                <span className="rcx-h3-sub">{L(' — 진한 막대만 지금과 같은 측정 조건', ' — only dark bars share this run’s conditions')}</span>
              )}
            </h3>
            <div className="rcx-spark">
              {input.trend.map((t) => (
                <div key={t.weekOf} className={t.same ? 'same' : undefined}>
                  <i
                    style={{
                      height: `${Math.max(2, Math.round((t.score / trendMax) * 100))}%`,
                    }}
                  />
                  <span>{t.weekOf.replace(/^\d{4}-/, '')}</span>
                  <b>{t.score}</b>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* 3쪽 · 놓친 질문 → 할 일 */}
      <section className="rcp-page rcx-page">
        <RunHead card={card} lang={lang} />
        <p className="rcp-eyebrow">{L('놓친 질문 → 할 일', 'Missed questions → actions')}</p>
        <h2 className="rcp-h2">{compactTopicsTitle(pages, lang)}</h2>
        {!en && split.total > 0 && (
          <>
            <p className="rcx-lede">
              질문을 주제로 묶어, 대신 누가 불렸는지 봅니다. 점선 칩은 먼저 쓰면 되는 빈자리입니다. 「공통 · 맞춤」은 두 묶음에 모두 있는 주제를
              하나로 센 것입니다.
            </p>
            <div className="rcx-gap">
              <div className="rcx-box">
                <h4>불린 주제 {split.hit.length}</h4>
                <div className="rcp-pills">
                  {split.hit.length ? (
                    split.hit.map((t) => (
                      <span key={t.topic} className="rcp-pill hit">
                        {t.topic}
                        {t.keys.length > 1 && <small className="rcx-both"> 공통 · 맞춤</small>}
                      </span>
                    ))
                  ) : (
                    <span className="muted">없음</span>
                  )}
                </div>
                {split.open.length > 0 && (
                  <>
                    <h4 className="rcx-h4-gap">아무도 못 가진 주제 {split.open.length} — 먼저 쓰면 됨</h4>
                    <div className="rcp-pills">
                      {split.open.map((t) => (
                        <span key={t.topic} className="rcp-pill open">
                          {t.topic}
                          {t.keys.length > 1 && <small className="rcx-both"> 공통 · 맞춤</small>}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div className="rcx-box">
                <h4>경쟁사가 가져간 주제 {split.taken.reduce((n, t) => n + t.topics.length, 0)}</h4>
                {split.taken.length === 0 && <span className="muted">없음</span>}
                {split.taken.map((t) => (
                  <div key={t.brand} className="rcx-taken">
                    <p>
                      <b>
                        {t.brand} {t.topics.length}
                      </b>
                      {hasDed && t.topics.some((x) => x.keys.includes('common')) && (
                        <span className="rcx-who"> · 모두가 받는 질문 쪽 {t.topics.filter((x) => x.keys.includes('common')).length}개 포함</span>
                      )}
                    </p>
                    <div className="rcp-pills">
                      {t.topics.map((x) => (
                        <span key={x.topic} className="rcp-pill">
                          {x.topic}
                          {x.keys.length > 1 && <small className="rcx-both"> 공통 · 맞춤</small>}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
        {missed.length > 0 && (
          <>
            <h3 className="rcx-h3">
              {L(
                `한 번도 안 불린 질문 ${missed.length}개${missed.length > MISSED_SHOWN ? ` 중 먼저 볼 ${MISSED_SHOWN}개` : ''}`,
                `${missed.length} questions where the brand was not mentioned${missed.length > MISSED_SHOWN ? ` — top ${MISSED_SHOWN}` : ''}`,
              )}
            </h3>
            <div className="rcx-box">
              {missed.slice(0, MISSED_SHOWN).map((q) => (
                <div key={q.text} className="rcx-q">
                  <span>{q.text}</span>
                  <span className="rcx-q-r">
                    {q.instead ? `${L('대신', 'Instead')}: ${q.instead} (${q.insteadCount})` : L('아무도 불리지 않음', 'No brand mentioned')}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        <p className="rcx-foot">
          {L(`나머지 질문은 부록 「전용 질문 · 공통 질문」 표에 있습니다.`, 'Full question tables are in the Korean edition appendix.')}
          <span className="no-print"> 「실행 계획」에서 이 질문들로 바로 글을 만들 수 있습니다.</span>
        </p>
      </section>

      {/* 4쪽 · 출처와 우리 글 */}
      <section className="rcp-page rcx-page">
        <RunHead card={card} lang={lang} />
        <p className="rcp-eyebrow">{L('AI가 근거로 쓴 출처 · 우리 글 효과', 'Sources AI relied on · our posts')}</p>
        <h2 className="rcp-h2">{sources.title}</h2>
        {sources.rows.length > 0 && (
          <>
            <p className="rcx-lede">{L('이름 없이 물은 질문의 답에 붙은 출처입니다.', 'Sources attached to answers for unbranded questions.')}</p>
            <div className="table-wrap">
              <table className="rcp-table rcx-table">
                <thead>
                  <tr>
                    <th>{L('출처', 'Source')}</th>
                    <th className="r">{L('인용', 'Citations')}</th>
                    <th>{L('쓴 AI', 'Cited by')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.rows.map((s) => (
                    <tr key={s.domain} className={s.owned ? 'self' : undefined}>
                      <td>
                        {s.domain}
                        {s.owned && <span className="rcx-who"> {L('· 자사', '· official')}</span>}
                      </td>
                      <td className="r num">{s.count.toLocaleString()}</td>
                      <td className="wrap">
                        {s.engines.map(engineLabel).join(' · ')}
                        {s.missing.length > 0 && <span className="rcx-miss"> · {s.missing.map((e) => `${engineLabel(e)} 0`).join(' · ')}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {input.citations && input.citations.total > 0 && (
          <p className="rcx-foot">
            {L(
              `모든 질문 기준으로는 인용 ${input.citations.total.toLocaleString()}건 중 자사 ${input.citations.owned.toLocaleString()}건(${pctText(input.citations.owned, input.citations.total)})입니다.`,
              `Across all questions: ${input.citations.owned.toLocaleString()} of ${input.citations.total.toLocaleString()} citations point to the official site (${pctText(input.citations.owned, input.citations.total)}).`,
            )}
          </p>
        )}
        {counts && counts.all > 0 && (
          <>
            <h3 className="rcx-h3">
              {L(
                `올린 글 ${counts.all}편 — 여러 주 인용 ${counts.repeated} · 한 주 ${counts.once} · 아직 없음 ${counts.none}`,
                `${counts.all} published posts — cited in several weeks ${counts.repeated} · one week ${counts.once} · not yet ${counts.none}`,
              )}
            </h3>
            {input.posts!.repeated.length > 0 && (
              <div className="table-wrap">
                <table className="rcp-table rcx-table">
                  <thead>
                    <tr>
                      <th>{L(`여러 주 인용된 글 상위 ${Math.min(5, input.posts!.repeated.length)}`, 'Top posts cited in several weeks')}</th>
                      <th className="r">{L('인용된 주', 'Weeks cited')}</th>
                      <th className="r">{L('첫 인용', 'First cited')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {input.posts!.repeated.slice(0, 5).map((p) => (
                      <tr key={p.url}>
                        <td className="wrap">{p.title}</td>
                        <td className="r num">{L(`${p.measuredAfter}주 중 ${p.citedWeeks}`, `${p.citedWeeks} of ${p.measuredAfter}`)}</td>
                        <td className="r num">{p.firstCitedDays === null ? '—' : `D+${p.firstCitedDays}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="rcx-foot">
              {L(
                '인용은 점수 변화의 원인으로 단정하지 않습니다. 글별 주간 인용은 「올린 글 인용 추적」에서 봅니다.',
                'Citations are not read as the cause of score changes.',
              )}
            </p>
          </>
        )}
      </section>

      {/* 5쪽 · 틀린 답 · 부록 목록 */}
      <section className="rcp-page rcx-page">
        <RunHead card={card} lang={lang} />
        <p className="rcp-eyebrow">{L('틀린 답', 'Incorrect answers')}</p>
        <h2 className="rcp-h2">{risks.title}</h2>
        {risks.lede && <p className="rcx-lede">{risks.lede}</p>}
        {risks.rows && (
          <>
            <div className="table-wrap">
              <table className="rcp-table rcx-table">
                <thead>
                  <tr>
                    <th>{L('AI가 한 말', 'What AI said')}</th>
                    <th>{L('등록된 사실', 'Registered fact')}</th>
                    <th className="r">{L('건수', 'Count')}</th>
                  </tr>
                </thead>
                <tbody>
                  {risks.rows.map((g) => (
                    <tr key={g.registered}>
                      <td className="wrap">“{g.said}”</td>
                      <td className="wrap">{g.registered}</td>
                      <td className="r num">
                        {g.count}
                        <span className="rcx-who"> {g.engines.map(engineLabel).join(' · ')}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {risks.more > 0 && <p className="rcx-foot">{L(`외 ${risks.more}가지는 부록에 있습니다.`, `${risks.more} more in the appendix.`)}</p>}
          </>
        )}
        {input.hallucinations > 0 && !input.factsReviewed && (
          <p className="hint no-print">
            부록 「리스크 · 사실성」 상자에서 원문을 견주어 보고 「원문을 확인했어요」를 누르면 이 쪽에 AI가 한 말과 등록된 사실 표가 실립니다.
          </p>
        )}
        {!en && (
          <>
            <h3 className="rcx-h3">
              부록{' '}
              <span className="rcx-h3-sub">
                {detail ? '— 이 쪽 뒤에 이어서 인쇄됩니다' : '— 화면에서 볼 수 있고, 「상세 포함」을 켜고 인쇄하면 붙습니다'}
              </span>
            </h3>
            <ul className="rcx-appendix">
              <li>
                읽는 법 · 측정 조건 <span>비교 대상과 언급으로 세는 이름 · 질문 묶음 · 엔진 · 흔들림</span>
              </li>
              <li>
                점수 풀이 · 지표별 진단 <span>점수 구성 · 같은 조건 최근 측정 · 점수 밖 지표(언급 점유율 · 사실성 · EEAT)</span>
              </li>
              <li>
                질문 전체 <span>모두가 받는 질문 · 맞춤 질문 표 · 불린 질문 · 이름 넣은 질문</span>
              </li>
              <li>
                출처 전체 · 집행한 글 <span>모든 질문 기준 출처 · 자사 출처의 질문 종류별 인용</span>
              </li>
              <li>
                Site AEO · 검색 AI 노출(참고) · 개선제안 <span>페이지 준비도 영역 · 구글 AI 개요 · 네이버 AI 브리핑</span>
              </li>
            </ul>
          </>
        )}
      </section>
    </div>
  )
}
