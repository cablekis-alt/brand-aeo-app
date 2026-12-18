import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  generateContentFix,
  hasFixDraft,
  loadContentFixEffects,
  loadContentFixes,
  loadQuestionOpportunity,
  setContentFixApplied,
  type ContentFixEntry,
} from '../lib/api'
import { copyRich } from '../lib/clipboard'
import { FIX_VERDICT_LABEL, type FixEffect, type FixVerdict } from '../lib/contentFixEffect'
import { computeFixTargets, type FixTarget } from '../lib/fixTargets'
import { escapeHtml } from '../lib/htmlFile'
import { kstDate } from '../lib/publishedUrl'
import { kstStamp, pct } from '../lib/runTrend'

/**
 * 「고칠 글」 — AI가 출처로 달았는데 답에 우리 이름은 안 나온 우리 글(src/lib/fixTargets.ts). 새 글이 아니라 그 글의 제목 · 첫 문장에
 * 브랜드 이름을 주어로 넣는 수정안을 만든다(server/contentFix.ts). 2026-12-15 결정: 제목 · 첫 문장만 · 저장 · 글을 못 읽으면 만들지 않음.
 * 4단계: 「고쳤어요」를 누르면 그 날과 카드의 질문을 남기고, 고친 날 앞뒤 측정으로 효과를 보인다(src/lib/contentFixEffect.ts).
 * 고친 뒤 이름이 나오기 시작하면 「이름 붙이기」에서 빠져 카드가 사라지므로, 그런 글은 아래 「고친 글」에 남겨 효과를 계속 보인다.
 * 데스크톱 · 로컬 전용 — 웹은 API가 없어(404) 섹션째 그리지 않는다.
 */

/** 처음에 펼쳐 보이는 카드 수 — 나머지는 「더 보기」. */
const FIRST_CARDS = 5

type Loaded = {
  tenantId: string
  targets: FixTarget[] | null
  fixes: Record<string, ContentFixEntry>
  error: string | null
}
type Effects = { tenantId: string; rev: number; effects: Record<string, FixEffect> | null; error: string | null }

const VERDICT_CLASS: Record<FixVerdict, string> = { better: 'st-good', worse: 'st-bad', flat: 'st-info', pending: 'st-info', unknown: 'st-warn' }

/** 고친 날 앞뒤 — 기준(고치기 전 4주) 한 칸 + 고친 뒤 회차마다 한 칸. */
function EffectBlock({ effect, error }: { effect: FixEffect | undefined; error: string | null }) {
  if (error) return <p className="error">효과를 읽지 못했습니다: {error}</p>
  if (!effect) return <p className="hint">효과를 세는 중…</p>
  const cell = { whiteSpace: 'nowrap' } as const
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div>
        <span className={`status-pill no-glyph ${VERDICT_CLASS[effect.verdict]}`}>효과 · {FIX_VERDICT_LABEL[effect.verdict]}</span>{' '}
        <span className="muted">{effect.reason}</span>
      </div>
      {(effect.before || effect.after.length > 0) && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={cell}>측정</th>
                <th style={cell}>답</th>
                <th style={cell}>언급률</th>
                <th style={cell}>이 글 인용</th>
                <th style={cell} title="이 글이 출처로 쓰였는데 답에 이름은 안 나온 비율 — 고치려던 문제">
                  인용 · 이름 없음
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" style={cell}>
                  고치기 전 4주{effect.before ? ` · ${effect.beforeRuns}회` : ''}
                </th>
                {effect.before ? (
                  <>
                    <td>{effect.before.answers}</td>
                    <td>{pct(effect.before.mention)}</td>
                    <td>{pct(effect.before.cited)}</td>
                    <td>{pct(effect.before.citedNoName)}</td>
                  </>
                ) : (
                  <td colSpan={4}>확인 불가</td>
                )}
              </tr>
              {effect.after.map((r) => (
                <tr key={r.at}>
                  <th scope="row" style={cell}>
                    고친 뒤 {kstStamp(r.at)}
                  </th>
                  <td>{r.answers}</td>
                  <td>{pct(r.mention)}</td>
                  <td>{pct(r.cited)}</td>
                  <td>{pct(r.citedNoName)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function FixArticleCards({ tenantId, locked = false }: { tenantId: string; locked?: boolean }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [effects, setEffects] = useState<Effects | null>(null)
  const [effectsRev, setEffectsRev] = useState(0)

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

  // 효과는 따로 읽는다 — 못 읽어도 카드와 「고쳤어요」는 쓸 수 있게. 「고쳤어요」를 누르거나 되돌리면 다시 읽는다(effectsRev).
  useEffect(() => {
    if (!tenantId) return
    let alive = true
    loadContentFixEffects(tenantId).then(
      (r) => {
        if (alive) setEffects({ tenantId, rev: effectsRev, effects: r?.effects ?? null, error: null })
      },
      (err: unknown) => {
        if (alive) setEffects({ tenantId, rev: effectsRev, effects: null, error: err instanceof Error ? err.message : String(err) })
      },
    )
    return () => {
      alive = false
    }
  }, [tenantId, effectsRev])

  const current = loaded?.tenantId === tenantId ? loaded : null
  const targets = useMemo(() => current?.targets ?? [], [current])
  // 「고쳤어요」를 눌렀는데 지금은 카드가 아닌 글(이름이 나오기 시작했거나 질문이 바뀜).
  const fixedOthers = useMemo(() => {
    if (!current) return []
    const keys = new Set(targets.map((t) => t.key))
    return Object.values(current.fixes)
      .filter((e) => e.applied && !keys.has(e.key))
      .sort((a, b) => (b.applied?.at ?? '').localeCompare(a.applied?.at ?? ''))
  }, [current, targets])
  if (!current || current.targets === null) return null
  if (!current.error && targets.length === 0 && fixedOthers.length === 0) return null
  const effectNow = effects?.tenantId === tenantId && effects.rev === effectsRev ? effects : null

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

  const markApplied = async (input: { key: string; url: string; questions: string[] }, applied: boolean) => {
    setBusy((b) => ({ ...b, [`${input.key}:applied`]: true }))
    setErrors((e) => {
      const next = { ...e }
      delete next[input.key]
      return next
    })
    try {
      const entry = await setContentFixApplied(tenantId, input, applied)
      setLoaded((l) => {
        if (!l || l.tenantId !== tenantId) return l
        const fixes = { ...l.fixes }
        if (entry) fixes[input.key] = entry
        else delete fixes[input.key]
        return { ...l, fixes }
      })
      setEffectsRev((r) => r + 1)
    } catch (err) {
      setErrors((e) => ({ ...e, [input.key]: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy((b) => ({ ...b, [`${input.key}:applied`]: false }))
    }
  }

  const appliedLine = (key: string, url: string, entry: ContentFixEntry | undefined, questions: string[]) => {
    const working = busy[`${key}:applied`] === true
    if (entry?.applied) {
      return (
        <div className="draft-audit" style={{ display: 'grid', gap: 6 }}>
          <div>
            <b>{kstDate(entry.applied.at) ?? entry.applied.at} 고쳤어요</b>{' '}
            <span className="muted">— 이 글이 겨냥한 질문 {entry.applied.questions.length}개로 앞뒤를 셉니다.</span>{' '}
            <button type="button" disabled={working || locked} onClick={() => void markApplied({ key, url, questions: entry.applied!.questions }, false)}>
              {working ? '되돌리는 중…' : '기록 되돌리기'}
            </button>
          </div>
          <EffectBlock effect={effectNow?.effects?.[key]} error={effectNow?.error ?? null} />
        </div>
      )
    }
    return (
      <button
        type="button"
        disabled={working || locked}
        title="글을 고쳐 사이트에 반영했으면 누르세요 — 오늘 날짜로 기록하고, 다음 측정부터 고치기 전과 비교합니다."
        onClick={() => void markApplied({ key, url, questions }, true)}
      >
        {working ? '기록 중…' : '고쳤어요'}
      </button>
    )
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
    // 첫 화면에 두되 기본은 접는다(2026-12-18 사용자 요청) — 카드가 길어 올리기 목록을 밀어낸다. 몇 편인지는 접힌 줄에서 보인다.
    <details className="gap-more">
      <summary>
        <b>고칠 글</b> <span className="muted">— AI가 출처로 썼는데 우리 이름은 안 나온 우리 글 {targets.length}편</span>
      </summary>
      <p className="hint" style={{ marginTop: 0 }}>
        새 글을 쓰기보다, 이미 근거로 쓰이는 글의 <b>제목과 첫 문장에 브랜드 이름을 주어로</b> 넣는 편이 빠릅니다. 최근 4주 측정의 「이름 붙이기」
        질문에서 모았습니다 — 점수와 질문 전체는 <Link to="/question-opportunity">질문별 기회</Link>에 있습니다.
      </p>
      {current.error && <p className="error">고칠 글을 읽지 못했습니다: {current.error}</p>}
      <div className="gap-grid">
        {shown.map((t) => {
          const entry = current.fixes[t.key]
          const fix = hasFixDraft(entry) ? entry : null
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
                {!entry?.applied && appliedLine(t.key, t.url, entry, t.questions.map((q) => q.text))}
              </div>
              {entry?.applied && appliedLine(t.key, t.url, entry, t.questions.map((q) => q.text))}
            </article>
          )
        })}
      </div>
      {targets.length > FIRST_CARDS && (
        <button type="button" className="btn" onClick={() => setShowAll((v) => !v)}>
          {showAll ? '접기' : `${targets.length - FIRST_CARDS}편 더 보기`}
        </button>
      )}
      {fixedOthers.length > 0 && (
        <>
          <h4 style={{ marginBottom: 4 }}>
            고친 글 <span className="muted">— 지금은 「고칠 글」에 없는 글 {fixedOthers.length}편(이름이 나오기 시작했거나 질문이 바뀜)</span>
          </h4>
          <div className="gap-grid">
            {fixedOthers.map((e) => (
              <article key={e.key} className="gap-card" inert={locked || undefined}>
                <div className="gap-card-head">
                  <span className="gap-name">
                    <a href={e.url} target="_blank" rel="noreferrer">
                      {e.key}
                    </a>
                  </span>
                </div>
                {errors[e.key] && <p className="error">{errors[e.key]}</p>}
                {appliedLine(e.key, e.url, e, e.applied?.questions ?? [])}
              </article>
            ))}
          </div>
        </>
      )}
    </details>
  )
}
