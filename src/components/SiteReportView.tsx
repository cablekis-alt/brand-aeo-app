import { Fragment, useState, type ReactNode } from 'react'
import { plainSummary } from '../lib/aeo/plainSummary'
import type { RobotsAiAccess } from '../lib/aeo/robots'
import type { AeoReport, CategoryResult, CollectionMode, Severity } from '../lib/aeo/types'
import SitePlainSummary from './SitePlainSummary'
import { PAGE_TYPE_KO } from '../lib/aeo/pageType'
import { SEVERITY_KO } from '../lib/aeo/scoreMeta'

function collectionLabel(mode: CollectionMode): string {
  return mode === 'browser' ? '브라우저 렌더 후 분석' : '정적 HTML 분석'
}

function scoreText(c: CategoryResult): string {
  return typeof c.score === 'number' ? String(c.score) : '확인 불가'
}

function sevClass(s: Severity): string {
  return `sev sev-${s}`
}

/** 「미흡」 · 「매우 미흡」(만점의 60% 미만)이고 감점 근거가 있는 영역만 해결 가이드를 단다. */
function needsGuide(c: CategoryResult): boolean {
  return typeof c.score === 'number' && c.maxScore > 0 && c.score / c.maxScore < 0.6 && c.issues.length > 0
}

function FixGuide({ c }: { c: CategoryResult }) {
  return (
    <div className="fix-guide">
      <p className="fix-guide-head">
        <b>{c.name}</b> 해결 가이드 — 감점 {c.issues.length}건
      </p>
      <ol>
        {c.issues.map((i) => (
          <li key={i.title}>
            <div className="fix-guide-title">
              <span className={sevClass(i.severity)}>{SEVERITY_KO[i.severity]}</span>
              <strong>{i.title}</strong>
            </div>
            <p className="muted">무엇이 빠졌나: {i.evidence}</p>
            {i.fix ? (
              <>
                <p>
                  <span className="work-tag">{i.fix.workType === 'dev' ? '개발' : '콘텐츠'}</span> 어떻게 고치나:{' '}
                  {i.fix.task}
                </p>
                <p className="muted">
                  기대 효과: {i.fix.expectedEffect} · 난이도 {i.fix.difficulty}
                </p>
                {i.fix.after ? (
                  <>
                    <p className="muted">예시{/<[가-힣]/.test(i.fix.after) ? ' (꺾쇠 < > 자리는 실제 값으로 바꾸세요)' : ''}:</p>
                    <pre className="fix-guide-code">{i.fix.after}</pre>
                  </>
                ) : null}
              </>
            ) : (
              <p className="muted">AI 답변엔진 관점: {i.aiImpact}</p>
            )}
          </li>
        ))}
      </ol>
      {c.issues.some((i) => i.fix === undefined) && (
        <p className="muted">예전에 저장된 진단이라 고치는 방법이 빠져 있습니다. 다시 진단하면 함께 나옵니다.</p>
      )}
    </div>
  )
}

/**
 * 사이트 진단 결과 — 맨 위는 쉬운 말 요약(「한눈에 보기」), 그 아래 「상세 진단(개발자용)」에 점수표 · 문제 · 개선안 · 한계를 그대로 둔다.
 * 상세는 화면에서 접어 두고(누르면 펼침) 종이에는 늘 싣는다 — 고객에게 요약을, 개발자에게 상세를 같은 PDF로 넘긴다.
 * crawler는 화면이 읽은 AI 출입 규칙 판정 상자(SiteDiagnosis.tsx) — 상세 안 맨 위에 둔다.
 */
export default function SiteReportView({ report, robots, crawler }: { report: AeoReport; robots?: RobotsAiAccess | null; crawler?: ReactNode }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [detailOpen, setDetailOpen] = useState(false)
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <article className="site-report">
      <SitePlainSummary summary={plainSummary(report, robots)} />

      <div className="site-details" data-open={detailOpen ? 'true' : 'false'}>
        <div className="site-details-head">
          <h2 className="site-details-title">상세 진단 (개발자용)</h2>
          <button type="button" className="btn no-print" aria-expanded={detailOpen} aria-controls="site-details-body" onClick={() => setDetailOpen((v) => !v)}>
            {detailOpen ? '상세 접기' : '상세 보기'}
          </button>
        </div>
        <p className="site-details-lead">점수표 · 문제 근거 · 개선안 원문 · AI 로봇 목록입니다. 홈페이지 개발자에게 그대로 전달하세요.</p>
        <div className="site-details-body" id="site-details-body">
          {crawler}
          <section className="hero-card">
            <p className="eyebrow">사이트 종합 진단 · {report.source === 'llm' ? '모델 채점' : '휴리스틱 채점'}</p>
            <p className="total">
              총점{' '}
              {report.overallScore === null ? (
                // 「—」를 큰 숫자 글꼴로 쓰면 검은 막대로 보였다(2026-12-02 aiem.co PDF) — 글자로 쓴다.
                <span className="total-unknown">확인 불가</span>
              ) : (
                <>
                  <strong>{report.overallScore}</strong>
                  <span className="delta flat"> / 100</span>
                </>
              )}
            </p>
            <p className="lead">{report.oneLiner}</p>
            <dl className="meta">
              <div>
                <dt>분석 URL</dt>
                <dd className="truncate">
                  <a href={report.url} target="_blank" rel="noreferrer">
                    {report.url}
                  </a>
                </dd>
              </div>
              <div>
                <dt>등급</dt>
                <dd>{report.grade ?? '본문 미확인'}</dd>
              </div>
              <div>
                <dt>추정 핵심 주제</dt>
                <dd>
                  {report.coreTopic}
                  {report.topicInferred ? ' (추론)' : ''}
                </dd>
              </div>
              <div>
                <dt>페이지 유형</dt>
                <dd>{PAGE_TYPE_KO[report.pageType]}</dd>
              </div>
              {report.bodyWordCount !== null && (
                <div>
                  <dt>추출 본문</dt>
                  <dd>약 {report.bodyWordCount}단어</dd>
                </div>
              )}
              <div>
                <dt>수집 방식</dt>
                <dd>{collectionLabel(report.collectionMode)}</dd>
              </div>
            </dl>
          </section>

          {report.accessFailure && (
            <section className="panel warn">
              <h3>접근 실패</h3>
              <ul>
                <li>접근 상태: {report.accessFailure.status}</li>
                <li>실패 원인: {report.accessFailure.cause}</li>
                <li>제공할 자료: {report.accessFailure.neededFromUser}</li>
                <li>재분석: {report.accessFailure.howToRetry}</li>
              </ul>
            </section>
          )}

          <section>
            <h3>영역별 점수</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>평가 영역</th>
                    <th>점수</th>
                    <th>만점</th>
                    <th>핵심 판단</th>
                  </tr>
                </thead>
                <tbody>
                  {report.categories.map((c) => {
                    const guide = needsGuide(c)
                    const isOpen = open.has(c.id)
                    return (
                      <Fragment key={c.id}>
                        <tr className={guide ? 'has-guide' : undefined}>
                          <td>{c.name}</td>
                          <td>{scoreText(c)}</td>
                          <td>{c.maxScore}</td>
                          <td className="judgment">
                            {c.judgment}
                            {guide && (
                              <button
                                type="button"
                                className="fix-guide-toggle"
                                aria-expanded={isOpen}
                                aria-controls={`fix-guide-${c.id}`}
                                onClick={() => toggle(c.id)}
                              >
                                {isOpen ? '해결 가이드 접기' : '해결 가이드 보기'}
                              </button>
                            )}
                          </td>
                        </tr>
                        {guide && (
                          <tr id={`fix-guide-${c.id}`} className="fix-guide-row" data-open={isOpen ? 'true' : 'false'}>
                            <td colSpan={4} className="cell-text">
                              <FixGuide c={c} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                  <tr className="selected">
                    <td>합계</td>
                    <td>{report.overallScore ?? '—'}</td>
                    <td>100</td>
                    <td className="judgment">{report.grade ?? '본문 미확인'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {report.overallScore === 0 && report.categories.some((c) => c.score === 'unknown') && (
              <p className="muted" style={{ marginTop: '12px' }}>
                콘텐츠 영역은 크롤러가 본문에 접근하지 못해 <b>확인 불가</b>입니다 — 못 본 콘텐츠의 품질은 판정하지
                않습니다. 총점 <b>0</b>은 개별 점수의 합이 아니라, <b>AI가 이 페이지를 활용할 수 없다</b>는 결과를
                나타내는 하한값입니다.
              </p>
            )}
          </section>

          {report.problems.length > 0 && (
            <section>
              <h3>주요 문제</h3>
              <ol className="issue-list">
                {report.problems.map((p) => (
                  <li key={p.rank}>
                    <span className={sevClass(p.severity)}>{SEVERITY_KO[p.severity]}</span>
                    <div>
                      <strong>{p.title}</strong>
                      <p className="muted">확인 근거: {p.evidence}</p>
                      <p className="muted">AI 답변엔진 관점: {p.aiImpact}</p>
                      {p.quote ? <q>{p.quote}</q> : null}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {report.recommendations.length > 0 && (
            <section>
              <h3>우선순위 개선안</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th className="cell-text">개선 작업</th>
                      <th>기대 효과</th>
                      <th>난이도</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.recommendations.map((r) => (
                      <tr key={r.priority}>
                        <td>{r.priority}</td>
                        <td className="cell-text">
                          <span className="work-tag">{r.workType === 'dev' ? '개발' : '콘텐츠'}</span> {r.task}
                        </td>
                        <td className="judgment">{r.expectedEffect}</td>
                        <td>{r.difficulty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {report.citableSentences.length > 0 && (
            <section>
              <h3>인용 가능 문장 예시</h3>
              <ol className="cite-list">
                {report.citableSentences.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </section>
          )}

          {report.verdict && (
            <section>
              <h3>최종 판단</h3>
              <dl className="meta">
                <div>
                  <dt>현재 준비도</dt>
                  <dd>{report.verdict.readiness}</dd>
                </div>
                <div>
                  <dt>가장 큰 강점</dt>
                  <dd>{report.verdict.biggestStrength}</dd>
                </div>
                <div>
                  <dt>가장 큰 장애물</dt>
                  <dd>{report.verdict.biggestBlocker}</dd>
                </div>
                <div>
                  <dt>먼저 실행할 작업</dt>
                  <dd>{report.verdict.firstAction}</dd>
                </div>
                <div>
                  <dt>점수 상승 예상</dt>
                  <dd>{report.verdict.scoreRangeIfFixed}</dd>
                </div>
              </dl>
            </section>
          )}

          {report.limitations.length > 0 && (
            <section>
              <h3>확인 불가 · 한계</h3>
              <ul className="muted">
                {report.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </section>
          )}

        </div>
      </div>

      <p className="disclaimer">{report.disclaimer}</p>
    </article>
  )
}
