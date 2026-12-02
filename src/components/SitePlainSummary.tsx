import { PLAIN_STATUS_ICON, PLAIN_STATUS_LABEL, type PlainSummary } from '../lib/aeo/plainSummary'

/**
 * Site AEO 진단 「한눈에 보기」 — 결과 맨 위의 쉬운 말 요약(lib/aeo/plainSummary.ts). 한 줄 결론 · 지금 상태 · 해야 할 일 · 다음 단계.
 * 전문 용어로 된 점수표 · 문제 목록은 아래 「상세 진단(개발자용)」에 그대로 있다.
 */
export default function SitePlainSummary({ summary }: { summary: PlainSummary }) {
  return (
    <section className={`plain-summary tone-${summary.tone}`} aria-labelledby="plain-title">
      <p className="eyebrow" id="plain-title">
        한눈에 보기
      </p>
      <p className="plain-headline">{summary.headline}</p>

      <h3 className="plain-h">지금 상태</h3>
      <ul className="plain-status">
        {summary.rows.map((r) => (
          <li key={r.key} className={`st-${r.status}`}>
            <span className="plain-badge">
              <span aria-hidden="true">{PLAIN_STATUS_ICON[r.status]}</span> {PLAIN_STATUS_LABEL[r.status]}
            </span>
            <div>
              <p className="plain-label">{r.label}</p>
              <p className="plain-text">{r.text}</p>
            </div>
          </li>
        ))}
      </ul>

      {summary.todos.length > 0 && (
        <>
          <h3 className="plain-h">해야 할 일</h3>
          <ol className="plain-todos">
            {summary.todos.map((t) => (
              <li key={t.n}>
                <p className="plain-todo-head">
                  <span className="plain-n">{t.n}</span>
                  <span className="plain-who">{t.who}</span>
                  <span className="plain-time">걸리는 시간 {t.time}</span>
                </p>
                <p className="plain-task">{t.task}</p>
                <p className="plain-effect">효과: {t.effect}</p>
                {t.terms.length > 0 && (
                  <dl className="plain-terms">
                    <dt>쉬운 풀이</dt>
                    {t.terms.map((x) => (
                      <dd key={x.term}>
                        <b>{x.term}</b> = {x.meaning}
                      </dd>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ol>
        </>
      )}

      <p className="plain-next">
        <b>다음 단계</b> {summary.next}
      </p>
    </section>
  )
}
