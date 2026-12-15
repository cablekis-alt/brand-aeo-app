import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { generateContentFix, loadContentFixes, loadQuestionOpportunity, type StoredContentFix } from '../lib/api'
import { copyRich } from '../lib/clipboard'
import { computeFixTargets, type FixTarget } from '../lib/fixTargets'
import { escapeHtml } from '../lib/htmlFile'

/**
 * 「고칠 글」 — AI가 출처로 달았는데 답에 우리 이름은 안 나온 우리 글(src/lib/fixTargets.ts). 새 글이 아니라 그 글의 제목 · 첫 문장에
 * 브랜드 이름을 주어로 넣는 수정안을 만든다(server/contentFix.ts). 2026-12-15 결정: 제목 · 첫 문장만 · 저장 · 글을 못 읽으면 만들지 않음 ·
 * 「고쳤어요」 기록은 4단계에서. 데스크톱 · 로컬 전용 — 웹은 API가 없어(404) 섹션째 그리지 않는다.
 */

/** 처음에 펼쳐 보이는 카드 수 — 나머지는 「더 보기」. */
const FIRST_CARDS = 5

type Loaded = {
  tenantId: string
  targets: FixTarget[] | null
  fixes: Record<string, StoredContentFix>
  error: string | null
}

export default function FixArticleCards({ tenantId, locked = false }: { tenantId: string; locked?: boolean }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    if (!tenantId) return
    let alive = true
    Promise.all([loadQuestionOpportunity(tenantId), loadContentFixes(tenantId)]).then(
      ([opp, fixes]) => {
        if (!alive) return
        // 어느 쪽이든 라우트가 없으면(웹) 기능이 없는 환경이다.
        const targets = opp && fixes ? computeFixTargets(opp.rows) : null
        setLoaded({ tenantId, targets, fixes: fixes ?? {}, error: null })
      },
      (err: unknown) => {
        if (alive) setLoaded({ tenantId, targets: [], fixes: {}, error: err instanceof Error ? err.message : String(err) })
      },
    )
    return () => {
      alive = false
    }
  }, [tenantId])

  const current = loaded?.tenantId === tenantId ? loaded : null
  const targets = useMemo(() => current?.targets ?? [], [current])
  if (!current || current.targets === null) return null
  if (!current.error && targets.length === 0) return null

  const make = async (t: FixTarget, force: boolean) => {
    setBusy((b) => ({ ...b, [t.key]: true }))
    setErrors((e) => {
      const next = { ...e }
      delete next[t.key]
      return next
    })
    try {
      const stored = await generateContentFix(tenantId, { key: t.key, url: t.url, questions: t.questions.map((q) => q.text) }, force)
      setLoaded((l) => (l && l.tenantId === tenantId ? { ...l, fixes: { ...l.fixes, [t.key]: stored } } : l))
    } catch (err) {
      setErrors((e) => ({ ...e, [t.key]: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy((b) => ({ ...b, [t.key]: false }))
    }
  }

  const copy = async (id: string, text: string) => {
    if (!(await copyRich(text, escapeHtml(text)))) {
      setErrors((e) => ({ ...e, [id]: '클립보드에 복사하지 못했습니다.' }))
      return
    }
    setCopied(id)
    window.setTimeout(() => setCopied((k) => (k === id ? null : k)), 1800)
  }

  const shown = showAll ? targets : targets.slice(0, FIRST_CARDS)

  return (
    <section>
      <h3 className="step-head">
        고칠 글 <span className="muted">— AI가 출처로 썼는데 우리 이름은 안 나온 우리 글 {targets.length}편</span>
      </h3>
      <p className="hint" style={{ marginTop: 0 }}>
        새 글을 쓰기보다, 이미 근거로 쓰이는 글의 <b>제목과 첫 문장에 브랜드 이름을 주어로</b> 넣는 편이 빠릅니다. 최근 4주 측정의 「이름 붙이기」
        질문에서 모았습니다 — 점수와 질문 전체는 <Link to="/question-opportunity">질문별 기회</Link>에 있습니다.
      </p>
      {current.error && <p className="error">고칠 글을 읽지 못했습니다: {current.error}</p>}
      <div className="gap-grid">
        {shown.map((t) => {
          const fix = current.fixes[t.key]
          const err = errors[t.key]
          const working = busy[t.key] === true
          return (
            <article key={t.key} className="gap-card" inert={locked || undefined}>
              <div className="gap-card-head">
                <span className="gap-name">
                  <a href={t.url} target="_blank" rel="noreferrer">
                    {t.key}
                  </a>
                </span>
                <span className="status-pill no-glyph st-info">이름 붙이기</span>
                <span className="gap-rate">출처로 {t.cited}번</span>
              </div>
              <p className="gap-tally">이 글을 출처로 썼지만 이름은 안 나온 질문 {t.questions.length}개</p>
              <ul className="gap-worst">
                {t.questions.map((q) => (
                  <li key={q.questionId}>
                    <span className="gap-q">{q.text}</span> <span className="muted">· 출처 {q.cited}번 · 기회 {q.score}</span>
                  </li>
                ))}
              </ul>

              {fix && (
                <div className="draft-audit" style={{ display: 'grid', gap: 8 }}>
                  <div>
                    <div className="muted">지금 제목</div>
                    <div>{fix.current.title || '(제목 없음)'}</div>
                    <div className="muted" style={{ marginTop: 4 }}>
                      지금 첫 부분
                    </div>
                    <div>{fix.current.lead.slice(0, 160)}{fix.current.lead.length > 160 ? '…' : ''}</div>
                  </div>
                  <div>
                    <div className="muted">
                      수정안 제목{' '}
                      <button type="button" onClick={() => void copy(`${t.key}:title`, fix.fix.title)}>
                        {copied === `${t.key}:title` ? '복사함' : '복사'}
                      </button>
                    </div>
                    <div>
                      <b>{fix.fix.title}</b>
                    </div>
                    <div className="muted" style={{ marginTop: 4 }}>
                      수정안 첫 문장{' '}
                      <button type="button" onClick={() => void copy(`${t.key}:lead`, fix.fix.lead)}>
                        {copied === `${t.key}:lead` ? '복사함' : '복사'}
                      </button>
                    </div>
                    <div>
                      <b>{fix.fix.lead}</b>
                    </div>
                    {fix.fix.why && <p className="hint" style={{ margin: '4px 0 0' }}>{fix.fix.why}</p>}
                  </div>
                  {fix.notes.length > 0 && (
                    <ul className="hint" style={{ margin: 0, color: 'var(--warn, inherit)' }}>
                      {fix.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                  <p className="muted" style={{ margin: 0 }}>
                    {fix.generatedAt.slice(0, 10)} 만듦{fix.model ? ` · ${fix.model}` : ''} — 글에 붙인 뒤 본문 첫 문단과 이어지는지 한 번 읽어 보세요.
                  </p>
                </div>
              )}
              {err && <p className="error">{err}</p>}
              <div className="action-status">
                <button type="button" disabled={working || locked} onClick={() => void make(t, Boolean(fix))}>
                  {working ? '만드는 중…' : fix ? '수정안 다시 만들기' : '첫 문장 수정안 만들기'}
                </button>
              </div>
            </article>
          )
        })}
      </div>
      {targets.length > FIRST_CARDS && (
        <button type="button" className="btn" onClick={() => setShowAll((v) => !v)}>
          {showAll ? '접기' : `${targets.length - FIRST_CARDS}편 더 보기`}
        </button>
      )}
    </section>
  )
}
