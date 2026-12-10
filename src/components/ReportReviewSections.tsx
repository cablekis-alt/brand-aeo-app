import type { SiteScoreRecord } from '../lib/api'
import { ENGINE_LABEL, formatRankWithCount, weekLabel } from '../lib/format'
import { hostName } from '../lib/hostNames'
import { runLabel, stepScaleTop, type ExplainLine, type RecentRuns, type ScoreExplainData } from '../lib/reportExplain'
import { ownPostsInDomain, type CheckStatus, type CitationRow, type CohortRow, type OwnedCitationSplit, type OwnPostCitations, type SelfReview, type TrustCheck } from '../lib/reviewReport'

/*
 * 정기진단 보고서의 점검 · 비교 절 — 예전 「검토 리포트」 상자와 HTML 파일에 있던 내용을 보고서 본문 자리로 나눠 둔다
 * (계산은 src/lib/reviewReport.ts). 운영자 점검만 화면에서 보고, 나머지는 고객 종이에도 싣는다.
 */

const CHECK_PILL: Record<CheckStatus, { label: string; cls: string }> = {
  ok: { label: '확인', cls: 'st-good' },
  warn: { label: '주의', cls: 'st-warn' },
  review: { label: '사람 확인', cls: 'st-bad' },
}

const pct = (v: number | null) => (v === null ? null : `${(v * 100).toFixed(1)}%`)
const Unknown = () => <span className="muted">확인 불가</span>

/**
 * 측정 신뢰도 점검 — 운영자 상자. 점수 · 순위를 그대로 읽어도 되는지 먼저 본다.
 *
 * 화면에서만 보인다(no-print) — 「고객용 결론은 … 씁니다」 같은 운영 지시와 「사람 확인」 칩이 고객 종이에 찍히면 안 된다. 기본은
 * 접어 두되, 접혀 있어도 제목 줄에 확인 · 주의 · 사람 확인 개수를 보인다.
 */
export function TrustChecksBox({ checks, error }: { checks: TrustCheck[] | null; error: string | null }) {
  const count = (s: CheckStatus) => checks?.filter((c) => c.status === s).length ?? 0
  return (
    <details className="trust-box no-print">
      <summary>
        <strong>측정 신뢰도 점검</strong>
        {error ? (
          <span className="muted">코호트 기록을 읽지 못했습니다: {error}</span>
        ) : checks ? (
          <span className="trust-counts">
            {(['review', 'warn', 'ok'] as const)
              .filter((s) => count(s) > 0)
              .map((s) => (
                <span key={s} className={`status-pill ${CHECK_PILL[s].cls}`}>
                  {CHECK_PILL[s].label} {count(s)}
                </span>
              ))}
          </span>
        ) : (
          <span className="muted">코호트 기록을 불러오는 중…</span>
        )}
      </summary>
      <p className="hint">점수 · 순위를 그대로 읽어도 되는지 운영자가 먼저 봅니다. 고객 종이에는 싣지 않습니다.</p>
      {checks && (
        <ul className="trust-checks">
          {checks.map((c) => (
            <li key={c.id}>
              <span className={`status-pill ${CHECK_PILL[c.status].cls}`}>{CHECK_PILL[c.status].label}</span>
              <strong>{c.label}</strong>
              <span className="judgment">{c.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}

/**
 * 같은 주 코호트 비교 — 다른 브랜드 수치가 나오는 유일한 곳. 순위는 저장된 순위 비교 목록에서 내 그래프 아래 순위와 같은 분모다.
 * 이 브랜드 줄은 아래 지표별 진단과 같은 한 주 측정값이라 강조하고 그렇다고 밝힌다(다른 값으로 읽히지 않게). 월간 보기의 위 숫자
 * 칸은 월 평균이라 「같은 값」이라고 하지 않는다.
 *
 * 그 주 기록을 읽지 못한 브랜드는 표에서 빼고 몇 곳 뺐는지만 적는다 — 저장 목록에는 이름이 없어(내부 id뿐) 고객 종이에 id가
 * 찍힌다. 순위는 뺀 곳까지 포함한 저장 목록 기준 그대로다.
 */
export function CohortCompareSection({
  rows,
  weekOf,
  note,
  brief = false,
}: {
  rows: CohortRow[]
  weekOf: string
  note?: string | null
  /** 본문 다섯 쪽(2쪽)에 실을 때 — 설명 글을 한두 줄로 줄인다(2026-12-10). 자세한 셈법은 부록 「읽는 법」 · 점수 풀이에 있다. */
  brief?: boolean
}) {
  const shown = rows.filter((r) => r.loaded)
  const hidden = rows.length - shown.length
  const basis = rows.find((r) => r.isSelf)?.commonBasis
  return (
    <section className="cohort-compare">
      {/* 고객 종이에 실리는 절이라 「코호트」 대신 「비교 그룹」(상용화 UI 3차 결정 D6). */}
      <h3>같은 주 비교 그룹</h3>
      <div className="table-wrap">
        <table>
          {brief ? (
            <caption className="muted">
              {weekLabel(weekOf)} 비교 그룹 {rows.length}곳
              {hidden > 0 && ` · 기록을 읽지 못한 ${hidden}곳 뺌`} · 언급률은 이름 없는 질문, 자사 인용률은 모든 질문 기준
              {basis && ` · 이 브랜드 언급률 · 순위는 공통 질문 ${basis.questions}개 기준`} · 추천 순위 괄호는 순위가 매겨진 답 수
              {rows.some((r) => r.basisWeekOf) && ' · 「○주차 기록」은 이번 주에 재지 않은 곳의 최근 기록'}
            </caption>
          ) : (
          <caption className="muted">
            {weekLabel(weekOf)} 비교 그룹 {rows.length}곳
            {hidden > 0 && ` · 이번 주 기록을 읽지 못한 ${hidden}곳은 표에서 뺐습니다(순위는 ${rows.length}곳 기준)`} · 굵은 줄(이
            브랜드)은 {weekLabel(weekOf)} 한 주의 값
            {basis
              ? `입니다 · 이 브랜드는 공통 질문 ${basis.questions}개에 전용 질문 ${basis.extra}개를 더 받아, 언급률 · 추천 순위는 비교 그룹과 같은 공통 질문 기준으로 맞췄습니다(아래 작은 글씨가 전용 질문까지 센 값으로 지표별 진단과 같음 · Brand AEO Score는 전용 질문까지 센 값)`
              : '으로 아래 지표별 진단과 같습니다'}{' '}
            · 언급률은 이름 없이 물은 질문의 응답 기준, 자사 인용률은 모든 질문 기준 · 추천 순위 괄호는 순위가 매겨진 응답 수(6건
            미만이면 점수에 그만큼만)
            {rows.some((r) => r.basisWeekOf) && ' · 「○주차 기록」이 붙은 곳은 이번 주에 재지 않아 같은 조건으로 잰 가장 최근 기록입니다'}
          </caption>
          )}
          <thead>
            <tr>
              <th>브랜드</th>
              <th>순위</th>
              <th>Brand AEO Score</th>
              <th>언급률</th>
              <th>자사 인용률</th>
              <th>추천 순위</th>
              <th className="no-print">질문지</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.tenantId} className={r.isSelf ? 'self' : undefined}>
                <td>
                  {r.isSelf ? <strong>{r.brandName}</strong> : r.brandName}
                  {r.basisWeekOf && <span className="cohort-basis-week"> {weekLabel(r.basisWeekOf)} 기록</span>}
                </td>
                <td className="num">
                  {r.tied ? '공동 ' : ''}
                  {r.position}
                </td>
                <td className="num">{r.score}</td>
                <td className="num">
                  {pct(r.mentionRate) ?? <Unknown />}
                  {r.commonBasis && <span className="cohort-all-basis">전체 {pct(r.commonBasis.all.mentionRate)}</span>}
                </td>
                <td className="num">{pct(r.ownedRate) ?? <Unknown />}</td>
                <td className="num">
                  {r.loaded ? formatRankWithCount(r.avgRank, r.rankedResponses) : <Unknown />}
                  {r.commonBasis && (
                    <span className="cohort-all-basis">전체 {formatRankWithCount(r.commonBasis.all.avgRank, r.commonBasis.all.rankedResponses)}</span>
                  )}
                </td>
                <td className="no-print">{questionMatchText(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* 이 브랜드 점수가 비교 그룹과 다른 회차(이 브랜드만 다시 잰 회차)면 밝힌다 — 같은 표의 다른 점수는 다른 시각에 잰 값이다. */}
      {note && <p className="hint">※ {note}</p>}
    </section>
  )
}

/** 질문지 칸 — 공통 질문이 같으면 「같음」, 전용 질문이 더 있으면 그 수를 밝힌다(「다름」은 서로 없는 질문이 있을 때만). */
function questionMatchText(r: CohortRow) {
  if (r.isSelf) return r.commonBasis ? `공통 ${r.commonBasis.questions} · 전용 +${r.commonBasis.extra}` : '—'
  const m = r.questionMatch
  if (m === null) return <Unknown />
  if (m.state === 'same') return '같음'
  if (m.state === 'extra') return '공통 같음'
  if (m.state === 'fewer') return `공통 같음 · 그쪽 전용 +${m.count}`
  return <strong>다름</strong>
}

/**
 * 같은 조건으로 잰 최근 측정 — 같은 주에 여러 번 잰 회차까지 한 줄씩(src/lib/reportExplain.ts recentRuns). 표지의 평균이 이 회차들의
 * 평균이다. 회차 기록이 없는 곳(웹)이나 이을 수 있는 회차가 2번 미만이면 절을 뺀다.
 */
export function RunsSection({ recent, weekOf }: { recent: RecentRuns; weekOf: string }) {
  const n = recent.runs.length
  return (
    <section className="runs-section">
      <h3>같은 조건으로 잰 최근 측정</h3>
      <div className="table-wrap">
        <table>
          <caption className="muted">
            {weekLabel(weekOf)}까지 같은 질문 · 같은 AI · 같은 판정 방식으로 잰 {n}번 · 불린 답과 순위는 이름 없이 물은 질문 기준
          </caption>
          <thead>
            <tr>
              <th>측정</th>
              <th>불린 답</th>
              <th>순위가 매겨진 답</th>
              <th>점수</th>
            </tr>
          </thead>
          <tbody>
            {recent.runs.map((p, i) => (
              <tr key={p.runId ?? `${p.weekOf}-${i}`} className={p.isWeekCard && p.weekOf === weekOf ? 'self' : undefined}>
                <td>
                  {runLabel(p)}
                  {p.isWeekCard && (
                    <span className="muted"> · {p.weekOf === weekOf ? '이번 보고서 점수' : `${weekLabel(p.weekOf)} 점수`}</span>
                  )}
                </td>
                <td className="num">{p.ranked ? `${p.ranked.mentioned}/${p.ranked.n}` : <Unknown />}</td>
                <td className="num">{p.ranked ? p.ranked.k : <Unknown />}</td>
                <td className="num">{p.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        {recent.min === recent.max ? `점수는 모두 ${recent.min}점이었습니다.` : `점수는 ${recent.min}~${recent.max}점 사이였고 평균은 ${recent.average}점입니다.`}{' '}
        한 번 잰 점수는 답 한두 건에 흔들리므로, 표지의 평균도 이 {n}번으로 냈습니다.
      </p>
    </section>
  )
}

/**
 * AI 답에서 브랜드가 불린 질문 — 이름 없이 물은 질문(점수에 들어감)과 이름을 넣어 물은 질문(유형별 · 참고)을 갈라 보인다. 예전에는 제목이
 * 「이름 없이 물었을 때」인데 표에 이름 넣은 질문 유형(브랜드 직접 9/9 · 비교 12/12 …)이 섞여 「이름 없는 질문에서도 다 불렸나」로
 * 읽혔다(군산각 W47, 2026-11-16). 응답 단위다(표지 문장은 질문 단위 — 두 단위를 이름으로 가른다).
 */
export function MentionSection({ self, weekOf }: { self: SelfReview; weekOf: string }) {
  const g = self.general
  return (
    <section className="mention-section">
      <h3>AI 답에서 브랜드가 불린 질문</h3>
      <h4>이름 없이 물은 질문 — 점수에 들어갑니다</h4>
      <p className="mention-headline">
        AI 응답 <strong>{g.responses}건</strong> 중 <strong>{g.mentioned}건</strong>에서 불림
      </p>
      {self.mentionedQuestions.length > 0 ? (
        <ul className="mention-list">
          {self.mentionedQuestions.map((q) => (
            <li key={q.text}>
              {q.text} <span className="muted">— {q.engines.join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">이번 주 이름 없이 물은 질문에서는 한 번도 불리지 않았습니다.</p>
      )}
      <p className="hint">
        {weekLabel(weekOf)} · 이름 없이 물은 질문 {g.questions}개 · AI 응답 {g.responses}건 중 {g.mentioned}건에서 불림 · 답 대신 조건을
        되물은 응답 {g.clarifying}건
      </p>
      {self.categories.length > 0 && (
        <>
          <h4>이름을 넣어 물은 질문 — 참고</h4>
          <p className="hint">질문에 브랜드 이름이 들어 있어 불리는 것이 보통입니다. 점수에는 넣지 않고, 답 내용이 맞는지 볼 때 씁니다.</p>
          <div className="table-wrap">
            <table>
              <caption className="muted">이름을 넣어 물은 질문 — 유형별 · 응답 수 기준</caption>
              <thead>
                <tr>
                  <th>질문 유형</th>
                  <th>불린 응답 / 응답</th>
                </tr>
              </thead>
              <tbody>
                {self.categories.map((c) => (
                  <tr key={c.category}>
                    <td>{c.label}</td>
                    <td className="num">
                      {c.mentioned}/{c.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

/** 출처 칸 — 아는 플랫폼은 이름과 주소를 함께(「여기어때 yeogi.com」), 모르는 주소는 주소만. 블로그를 묶었으면 몇 곳인지(「블로그 17곳」). */
function SourceName({ domain, hosts = 1 }: { domain: string; hosts?: number }) {
  // 자사로 판정돼 떼어 낸 줄은 「blog.naver.com/아이디」처럼 경로가 붙는다 — 이름은 도메인으로 찾는다.
  const name = hostName(domain.split('/')[0]!)
  return (
    <>
      {name && <>{name} </>}
      <code>{domain}</code>
      {hosts > 1 && <span className="muted"> · 블로그 {hosts}곳</span>}
    </>
  )
}

/**
 * AI가 근거로 쓴 출처 — 그 주 상위 출처와 자사 출처. 건수는 위 「인용 건수」 칸과 같은 인용 분석에서 나온다.
 *
 * 이름 없이 물은 질문(브랜드 이름이 없는 질문 — 점수의 언급률 · 순위는 그 가운데 업종 · 지역 일반 질문만 센다)의 출처를 먼저 둔다 — 모든
 * 질문 표만 보면 브랜드 이름을 넣은 질문에서 AI가 찾아간
 * 홈페이지가 섞여, 이름 없이 물을 때 AI가 무엇을 근거로 쓰는지 읽을 수 없었다(스테이,머뭄 W44 — 홈페이지 인용 25건 중 24건이 이름 넣은
 * 질문). 등록된 자사 주소는 한 번도 인용되지 않았어도 0건으로 적는다(새로 옮긴 주소가 아직 인용되지 않는 것을 보이게).
 */
export function CitationSourcesSection({
  top,
  total,
  owned,
  weekOf,
  unnamedTop,
  homepage,
  ownPosts,
  ownedSplit,
  ownPostsTiers,
}: {
  top: CitationRow[]
  total: number
  owned: number
  weekOf: string
  unnamedTop?: { domain: string; count: number; engines: string[]; hosts: number }[]
  homepage?: { domain: string; named: number; unnamed: number; total: number }[] | null
  /** 우리가 올린 글(블로그 등)이 그 주 출처로 쓰인 횟수 — 기록을 못 읽었거나 웹이면 null(줄을 싣지 않는다). */
  ownPosts?: OwnPostCitations | null
  /** 자사 출처를 질문 종류로 나눈 값(reviewReport.ts ownedCitationSplit) — 그 주 질문지를 못 찾았으면 null(표를 싣지 않는다). */
  ownedSplit?: OwnedCitationSplit | null
  /** 그 주 인용된 우리 글의 집행 표 판단(「여러 주 인용 9 · 한 주 인용 1」) — 집행 표가 없으면 null. */
  ownPostsTiers?: string | null
}) {
  // 나눈 합이 위 표의 자사 건수와 다르면(모집단이 어긋남) 싣지 않는다 — 두 표가 서로 다른 숫자를 말하지 않게.
  const split = ownedSplit && ownedSplit.total === owned && ownedSplit.rows.length > 0 ? ownedSplit : null
  return (
    <section className="citation-top">
      <h3>AI가 근거로 쓴 출처</h3>
      {unnamedTop && unnamedTop.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption className="muted">{weekLabel(weekOf)} · 이름 없이 물은 질문의 답에 붙은 출처 상위</caption>
            <thead>
              <tr>
                <th>출처</th>
                <th>인용</th>
                {ownPosts && <th>그 가운데 우리 글</th>}
                <th>인용한 AI</th>
              </tr>
            </thead>
            <tbody>
              {unnamedTop.map((c) => (
                <tr key={c.domain}>
                  <td className="cell-text">
                    <SourceName domain={c.domain} hosts={c.hosts} />
                  </td>
                  <td className="num">{c.count.toLocaleString()}</td>
                  {ownPosts && <td className="num">{ownPostsInDomain(ownPosts, c.domain) || '—'}</td>}
                  <td>{c.engines.map((e) => ENGINE_LABEL[e] ?? e).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <caption className="muted">
            {weekLabel(weekOf)} · 모든 질문 · 인용 {total.toLocaleString()}건 중 자사 {owned.toLocaleString()}건 · 상위 출처와 자사 출처
          </caption>
          <thead>
            <tr>
              <th>출처</th>
              <th>인용</th>
              <th>성격</th>
            </tr>
          </thead>
          <tbody>
            {top.map((c) => (
              <tr key={c.domain} className={c.isOwned ? 'self' : undefined}>
                <td className="cell-text">
                  <SourceName domain={c.domain} />
                </td>
                <td className="num">{c.count.toLocaleString()}</td>
                <td>{c.isOwned ? <strong>{c.owner}</strong> : c.owner}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {split && (
        <div className="table-wrap">
          <table className="owned-split">
            <caption className="muted">
              {weekLabel(weekOf)} · 자사 출처 {split.total.toLocaleString()}건 — 어떤 질문의 답에서 쓰였나: 이름을 넣어 물은 질문{' '}
              {split.named.toLocaleString()}건 · 이름 없이 물은 질문 {split.unnamed.toLocaleString()}건
            </caption>
            <thead>
              <tr>
                <th>자사 출처</th>
                <th>합계</th>
                <th>이름을 넣어 물은 질문</th>
                <th>이름 없이 물은 질문</th>
                <th>이름 없이 물은 질문에서 인용한 AI</th>
              </tr>
            </thead>
            <tbody>
              {split.rows.map((r) => (
                <tr key={r.domain}>
                  <td className="cell-text">
                    <SourceName domain={r.domain} />
                  </td>
                  <td className="num">{r.total.toLocaleString()}</td>
                  <td className="num">{r.named.toLocaleString()}</td>
                  <td className="num">{r.unnamed > 0 ? <strong>{r.unnamed.toLocaleString()}</strong> : '0'}</td>
                  <td>{r.unnamedEngines.length > 0 ? r.unnamedEngines.map((e) => `${ENGINE_LABEL[e.engine] ?? e.engine} ${e.count}`).join(' · ') : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">합계</th>
                <td className="num">{split.total.toLocaleString()}</td>
                <td className="num">{split.named.toLocaleString()}</td>
                <td className="num">
                  <strong>{split.unnamed.toLocaleString()}</strong>
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {ownPosts && (
        <p className="hint">
          우리가 올린 글이 출처로 쓰인 인용: {ownPosts.all.toLocaleString()}건
          {ownPosts.named !== null && ownPosts.unnamed !== null && `(이름을 넣어 물은 질문 ${ownPosts.named} · 이름 없이 물은 질문 ${ownPosts.unnamed})`}
          {ownPosts.posts > 0 && ` · 글 ${ownPosts.posts}편${ownPostsTiers ? `(아래 집행 표 판단: ${ownPostsTiers})` : ''}`} — 블로그 등에 올린 글은 자사 주소가 아니라 위 「자사」 칸에는 들어가지 않습니다.
        </p>
      )}
      {split && homepage && homepage.some((h) => h.total === 0) && (
        <p className="hint">
          아직 인용되지 않은 등록 자사 주소:{' '}
          {homepage
            .filter((h) => h.total === 0)
            .map((h) => h.domain)
            .join(' · ')}
        </p>
      )}
      {!split && homepage && homepage.length > 0 && (
        <p className="hint">
          등록된 자사 주소로 연결된 인용:{' '}
          {homepage
            .map((h) =>
              h.total > 0
                ? `${h.domain} ${h.total.toLocaleString()}건(이름을 넣어 물은 질문 ${h.named} · 이름 없이 물은 질문 ${h.unnamed})`
                : `${h.domain} 0건`,
            )
            .join(' · ')}
        </p>
      )}
    </section>
  )
}

/** Site AEO 영역별 점수 — 총점은 위 숫자 칸에 있어 영역만 보인다. 어느 주의 진단인지 함께 적는다. */
export function SiteBreakdownSection({ site }: { site: SiteScoreRecord }) {
  return (
    <section className="site-breakdown">
      <h3>Site AEO 영역별 점수</h3>
      <div className="table-wrap">
        <table>
          <caption className="muted">
            {weekLabel(site.weekOf)} 진단 · 총점 {site.score}점 · <code>{site.url}</code>
          </caption>
          <thead>
            <tr>
              <th>진단 영역</th>
              <th>점수</th>
            </tr>
          </thead>
          <tbody>
            {site.categories.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td className="num">{c.score === null ? <Unknown /> : `${c.score} / ${c.maxScore}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/**
 * 점수 풀이 — 이번 주 점수가 어디서 나왔고 무엇이 점수를 움직이는지(문장은 src/lib/reportExplain.ts). 고객 종이에도 싣는다.
 * 월간 보기에서도 판정 주차 한 주의 풀이라 주차를 함께 적는다.
 */
export function ScoreExplainSection({ lines, weekOf, data }: { lines: ExplainLine[]; weekOf: string; data?: ScoreExplainData | null }) {
  return (
    <section className="score-explain">
      <h3>점수 풀이</h3>
      <dl className="explain-list">
        {lines.map((l) => (
          <div key={l.key}>
            <dt>{l.label}</dt>
            <dd>
              {l.text}
              {data && <ExplainFigure line={l.key} data={data} />}
            </dd>
          </div>
        ))}
      </dl>
      <p className="hint">
        {weekLabel(weekOf)} 측정값으로 셈했습니다.
        {/* 고객 종이에는 앱 화면이 없다 — 점수 식 안내는 화면에서만. */}
        <span className="no-print"> 점수 식은 화면의 Brand AEO Score와 같습니다.</span>
      </p>
    </section>
  )
}

/**
 * 점수 풀이 줄 아래 그림(디자인 A) — 구성 · 몰림 막대와 1위 답 수별 점수(계단). 개요 점수 판과 같은 숫자 · 같은 그림(scoreExplainData,
 * 막대 클래스도 개요와 같다). 문장이 숫자를 이미 다 말하므로 그림은 화면 읽기 도구에서 감춘다(같은 숫자를 두 번 읽히지 않게).
 * 문장이 있는 줄에만 붙는다 — explainScore가 그 줄을 쓰지 않는 주(옛 카드 · 기록 없음)에는 그림도 없다.
 */
function ExplainFigure({ line, data }: { line: ExplainLine['key']; data: ScoreExplainData }) {
  if (line === 'parts' && data.parts) {
    return (
      <div className="explain-figure" aria-hidden="true">
        <div className="ov-bar">
          {data.parts
            .filter((p) => p.points > 0)
            .map((p) => (
              <span key={p.key} className={`ov-seg part-${p.key}`} style={{ flexGrow: p.points }} />
            ))}
        </div>
        <div className="explain-legend">
          {data.parts.map((p) => (
            <span key={p.key}>
              <span className={`ov-swatch part-${p.key}`} />
              {p.label} 약 {p.points.toFixed(1)}점
            </span>
          ))}
          <span className="explain-legend-scale">막대 길이 = {data.score}점</span>
        </div>
      </div>
    )
  }
  if (line === 'concentration' && data.concentration) {
    const c = data.concentration
    return (
      <div className="explain-figure" aria-hidden="true">
        <div className="ov-bar">
          <span className="ov-seg conc" style={{ flexGrow: c.fromRanked }}>
            답 {c.answers}건에서 약 {c.fromRanked}점
          </span>
          {c.without > 0 && <span className="ov-seg rest" style={{ flexGrow: c.without }} />}
        </div>
      </div>
    )
  }
  if (line === 'steps' && data.steps) {
    const top = stepScaleTop(data.steps)
    return (
      <div className="explain-figure explain-steps" aria-hidden="true">
        <div className="ov-step-bars">
          {data.steps.map((s) => (
            <div key={s.firstAnswers} className={`ov-step${s.current ? ' current' : ''}`}>
              <span className="ov-step-bar" style={{ height: `${Math.max(2, Math.round((s.score / top) * 100))}%` }}>
                <span className="mono">{s.score}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="ov-step-axis">
          {data.steps.map((s) => (
            <span key={s.firstAnswers} className={s.current ? 'current' : undefined}>
              {s.firstAnswers}건{s.current ? ' · 이번 주' : ''}
            </span>
          ))}
        </div>
      </div>
    )
  }
  return null
}

/** 사실성 「틀림」 원문 — 운영자가 판정 오류인지 가린다(화면에서만). */
export function ContradictedList({ items }: { items: SelfReview['contradicted'] }) {
  return (
    <ul className="contradicted-list no-print">
      {items.map((c, i) => (
        <li key={i}>
          {c.question} <span className="muted">— {c.engine}</span>
          <div className="doc-meta">
            AI: “{c.said}” · 등록: “{c.registered}”
          </div>
        </li>
      ))}
    </ul>
  )
}
