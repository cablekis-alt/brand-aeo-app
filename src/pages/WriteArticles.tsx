import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import ExtraArticleForm from '../components/ExtraArticleForm'
import { useTenant } from '../context/useTenant'
import {
  generateContentBrief,
  generateContentDraft,
  loadContentBriefs,
  loadContentDrafts,
  loadFactGraph,
  loadPublishSettings,
  loadQuestionBank,
  type FactNode,
  type StoredBrief,
  type StoredDraft,
} from '../lib/api'
import { articleExport } from '../lib/articleExport'
import { libraryRecordTopic, recordBlockedReason } from '../lib/contentLibraryOrder'
import { briefInputOf, draftRequestOf, effectiveDraft, workMarkdownOf } from '../lib/draftGaps'
import { isExtraArticleId } from '../lib/extraArticles'
import { isOpenAction, type GapAction } from '../lib/gapActions'
import { countGapNotes, draftTitle } from '../lib/markdownFile'
import { writerArticle } from '../lib/probePlan'
import type { PublishSettings } from '../lib/publishSettings'
import { todayKst } from '../lib/publishedUrl'
import { screensDroppedText } from '../lib/screenExport'
import type { QuestionBank } from '../lib/types'
import { useGapActionPlan } from '../lib/useGapActionPlan'
import { useProbePlan } from '../lib/useProbePlan'
import { canSaveToFolder, saveWriterBundle } from '../lib/writerBundle'

/**
 * 글 만들기 — 콘텐츠 생성보다 단순한 화면(2026-12-15 결정). 한 글이 한 줄인 목록 하나와 네 단계만 둔다:
 *   ① 글 고르기(목록 · 「글 하나 더」) → ② 초안 없는 글 한꺼번에 만들기 → ③ 고른 글 PC로 내보내기(.html — src/lib/articleExport.ts) →
 *   ④ 올린 주소 등록(콘텐츠 보관함 「올렸어요」와 같은 기록).
 * 빈칸 채우기 · 사진 고르기 · 채널별 다듬기는 넣지 않는다 — PC에서 고치고, 필요하면 콘텐츠 생성 화면에 그대로 있다. 글 목록 계산은 콘텐츠
 * 생성과 같은 훅(useGapActionPlan)이라 두 화면의 글이 같다. 작성자 배정 기간이면 배정표 글만 보인다. 데스크톱 · 로컬 전용.
 */

type Keyed<T> = { key: string; value: T } | null

/** 이 화면에 둘 글 — 콘텐츠 글 가운데 안 함이 아니고, 할 일이거나 초안 · 올린 기록이 있는 것(올린 글이 목록에서 사라지지 않게). */
function listedArticles(actions: readonly GapAction[], drafts: Record<string, StoredDraft>): GapAction[] {
  return actions.filter(
    (a) => a.kind === 'content' && a.status !== 'skip' && (isOpenAction(a) || Boolean(drafts[a.id]) || a.publishedUrls.length > 0 || a.status === 'done'),
  )
}

export default function WriteArticles() {
  const { tenant } = useTenant()
  const tenantId = tenant?.tenantId ?? ''
  const { plan, loading, neverMeasured, canRecordPosts, posts, extras } = useGapActionPlan(tenantId)
  const probe = useProbePlan(tenantId)
  const planUnreadable = probe.corrupt || probe.error !== null

  const [briefsState, setBriefsState] = useState<Keyed<Record<string, StoredBrief> | null>>(null)
  const [draftsState, setDraftsState] = useState<Keyed<Record<string, StoredDraft> | null>>(null)
  const [settingsState, setSettingsState] = useState<Keyed<PublishSettings | null>>(null)
  const [bankState, setBankState] = useState<Keyed<QuestionBank | null>>(null)
  useEffect(() => {
    if (!tenantId) return
    let alive = true
    void loadContentBriefs(tenantId).then((m) => alive && setBriefsState({ key: tenantId, value: m }))
    void loadContentDrafts(tenantId).then((m) => alive && setDraftsState({ key: tenantId, value: m }))
    void loadPublishSettings(tenantId).then((s) => alive && setSettingsState({ key: tenantId, value: s }))
    loadQuestionBank(tenantId).then(
      (b) => alive && setBankState({ key: tenantId, value: b }),
      (e: unknown) => {
        console.warn('[WriteArticles] 질문 은행을 읽지 못해 질문 글 등록에 질문 문장을 싣지 못합니다', e)
        if (alive) setBankState({ key: tenantId, value: null })
      },
    )
    return () => {
      alive = false
    }
  }, [tenantId])
  const briefs = briefsState?.key === tenantId ? briefsState.value : null
  const drafts = draftsState?.key === tenantId ? draftsState.value : null
  const settings = settingsState?.key === tenantId ? settingsState.value : null
  const bank = bankState?.key === tenantId ? bankState.value : null
  const onBrief = (s: StoredBrief) => setBriefsState((st) => (st && st.key === tenantId ? { key: tenantId, value: { ...(st.value ?? {}), [s.actionId]: s } } : st))
  const onDraft = (s: StoredDraft) => setDraftsState((st) => (st && st.key === tenantId ? { key: tenantId, value: { ...(st.value ?? {}), [s.actionId]: s } } : st))

  // 내보낼 글 — 사람이 건드리기 전에는 기본(초안 있고 안 올린 글)을 따른다. 브랜드마다 따로 둔다.
  const [pickedState, setPickedState] = useState<Keyed<Set<string>>>(null)
  const [genBusy, setGenBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [genNote, setGenNote] = useState<{ text: string; error: boolean } | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportNote, setExportNote] = useState<{ text: string; error: boolean } | null>(null)
  const [urlInput, setUrlInput] = useState<Record<string, string>>({})
  const [rowError, setRowError] = useState<Record<string, string>>({})

  if (!tenant) return null
  const head = (
    <header className="page-head">
      <h1>글 만들기</h1>
      <p className="muted" style={{ margin: 0 }}>
        글을 고르고 → 한꺼번에 만들고 → PC로 내보내 고친 뒤 → 올린 주소만 여기에 적습니다. 빈칸 · 사진 · 채널별 다듬기는{' '}
        <Link to="/gap-actions">콘텐츠 생성</Link>에 그대로 있습니다.
      </p>
    </header>
  )
  if (loading || (drafts === null && draftsState?.key !== tenantId)) {
    return (
      <>
        {head}
        <p className="muted">불러오는 중…</p>
      </>
    )
  }
  if (neverMeasured) {
    return (
      <>
        {head}
        <p className="hint">아직 측정한 적이 없어 쓸 글이 없습니다. 먼저 측정을 돌려 주세요.</p>
      </>
    )
  }
  if (drafts === null || briefs === null) {
    return (
      <>
        {head}
        <p className="muted">이 환경에서는 글을 만들 수 없습니다 (데스크톱 앱 전용).</p>
      </>
    )
  }

  const active = probe.active
  const extraDefs = new Map(extras.list.map((d) => [d.id, d]))
  const extraOrder = new Map(extras.list.map((d, i) => [d.id, i]))
  const rank = (a: GapAction) => (isExtraArticleId(a.id) ? 1 : 0)
  let articles = listedArticles(plan.actions, drafts).sort((a, b) => rank(a) - rank(b) || (extraOrder.get(a.id) ?? 0) - (extraOrder.get(b.id) ?? 0))
  // 작성자 배정 기간 — 배정표 글만(콘텐츠 생성과 같은 규칙: 배정 판으로 만든 추가 글).
  if (active) articles = articles.filter((a) => extraDefs.get(a.id)?.bankVersion === active.bankVersion && writerArticle(active, a.id) !== null)
  const mainAction = plan.actions.find((a) => a.kind === 'content' && !isExtraArticleId(a.id) && isOpenAction(a)) ?? null
  const mainId = plan.actions.find((a) => a.kind === 'content' && !isExtraArticleId(a.id))?.id

  const postsOf = (id: string) => posts.list.filter((p) => p.articleId === id && !p.removedAt)
  const isPosted = (a: GapAction) => postsOf(a.id).length > 0 || a.status === 'done'
  const titleOf = (a: GapAction) => (drafts[a.id] ? draftTitle(effectiveDraft(drafts[a.id]!)) : (a.extra?.name ?? a.title))
  const defaultPick = new Set(articles.filter((a) => drafts[a.id] && !isPosted(a)).map((a) => a.id))
  const picked = pickedState?.key === tenantId ? pickedState.value : defaultPick
  const toExport = articles.filter((a) => drafts[a.id] && picked.has(a.id))
  const toMake = articles.filter((a) => !drafts[a.id])
  const busyAny = genBusy || exportBusy

  const toggle = (id: string) => {
    setExportNote(null)
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPickedState({ key: tenantId, value: next })
  }

  const makeAll = async () => {
    setGenBusy(true)
    setGenNote(null)
    const failed: string[] = []
    let ok = 0
    // 본 글이 먼저 돈다(목록 순서) — 이번에 만든 본 글 초안도 뒤의 추가 글 브리프가 피할 글로 쓴다(콘텐츠 생성과 같다).
    let mainDraft = mainId ? drafts[mainId] : undefined
    for (const [i, a] of toMake.entries()) {
      const name = a.extra?.name ?? a.title
      try {
        if (!briefs[a.id]) {
          setProgress(`${i + 1}/${toMake.length} · ${name} · 설계`)
          onBrief(await generateContentBrief(tenantId, briefInputOf(a, mainDraft)))
        }
        setProgress(`${i + 1}/${toMake.length} · ${name} · 초안`)
        const d = await generateContentDraft(tenantId, draftRequestOf(a))
        onDraft(d)
        if (a.id === mainId) mainDraft = d
        ok += 1
      } catch (e) {
        failed.push(`${name} — ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    setProgress('')
    setGenBusy(false)
    setGenNote(
      failed.length === 0
        ? { text: `초안 ${ok}편을 만들었습니다. ③에서 PC로 내보내세요.`, error: false }
        : { text: `${ok}편 성공 · ${failed.length}편 실패 — 다시 누르면 남은 글만 만듭니다.\n${failed.join('\n')}`, error: true },
    )
  }

  const exportPicked = async () => {
    setExportBusy(true)
    setExportNote(null)
    try {
      const facts = await loadFactGraph(tenantId)
        .then((fg) => fg?.factGraph ?? [])
        .catch((e: unknown) => {
          console.error('[WriteArticles] 브랜드 사실을 읽지 못해 Organization 없이 만듭니다', e)
          return [] as FactNode[]
        })
      const bundle = articleExport({ articles: toExport.map((a) => ({ id: a.id, stored: drafts[a.id]! })), brand: tenant, facts, settings, today: todayKst() })
      if ('error' in bundle) {
        setExportNote({ text: bundle.error, error: true })
        return
      }
      const saved = await saveWriterBundle(tenantId, bundle)
      if (!saved) return
      const parts = [`「${saved.where}」에 글 ${bundle.articles}편${bundle.photos > 0 ? ` · 사진 ${bundle.photos}장` : ''}과 글 목록 · 안내문을 저장했어요.`]
      if (bundle.withGaps > 0) parts.push(`「[확인 필요]」가 남은 글 ${bundle.withGaps}편 — PC에서 채우세요.`)
      if (saved.screensDropped + saved.mapsDropped > 0) {
        parts.push(`.html — ${screensDroppedText(saved.screensDropped + saved.mapsDropped, saved.mapsDropped, '같은 폴더의')}`)
      }
      setExportNote({ text: parts.join(' '), error: false })
    } catch (e) {
      setExportNote({ text: `다 저장하지 못했어요 — ${e instanceof Error ? e.message : String(e)}`, error: true })
    } finally {
      setExportBusy(false)
    }
  }

  const register = async (a: GapAction) => {
    const url = (urlInput[a.id] ?? '').trim()
    const stored = drafts[a.id]
    const fail = (text: string) => setRowError((e) => ({ ...e, [a.id]: text }))
    setRowError((e) => {
      const next = { ...e }
      delete next[a.id]
      return next
    })
    if (!/^https?:\/\//i.test(url)) return fail('올린 글 주소를 http(s)://로 시작하게 붙여 넣어 주세요.')
    // 콘텐츠 보관함 「올렸어요」와 같은 기록(via direct · 글 id 줄 · 질문 스냅샷) — 두 화면이 같은 글에 다른 기록을 남기지 않게.
    const blocked = recordBlockedReason(a.id, probe.plan, planUnreadable, extras.available ? extras.list : null)
    if (blocked) return fail(blocked)
    const topic = libraryRecordTopic(a.id, extras.available ? extras.list : null, bank, stored?.generatedAt, probe.plan)
    const err = await posts.record({
      url,
      articleId: a.id,
      targetActionId: a.id,
      via: 'direct',
      articleTitle: titleOf(a),
      ...(stored ? { draftGeneratedAt: stored.generatedAt } : {}),
      publishedOn: todayKst(),
      publishedOnChosen: false,
      markDone: true,
      ...(topic ? { topic } : {}),
    })
    if (err) return fail(err)
    setUrlInput((m) => ({ ...m, [a.id]: '' }))
  }

  const made = articles.filter((a) => drafts[a.id]).length
  const posted = articles.filter(isPosted).length

  return (
    <>
      {head}
      <ol className="hint" style={{ margin: '0 0 12px', paddingLeft: 20 }}>
        <li>
          <b>글 고르기</b> — 아래 목록이 쓸 글입니다. 질문을 골라 글을 더하려면 「글 하나 더」.
        </li>
        <li>
          <b>한꺼번에 만들기</b> — 초안 없는 글을 차례로 만듭니다(한 편 1~2분, 한 편씩 저장).
        </li>
        <li>
          <b>PC로 내보내기</b> — 체크한 글을 폴더 하나로 저장합니다. .html을 Word로 열어 고치고, 빈칸은 「[확인 필요]」로 남아 있습니다.
        </li>
        <li>
          <b>올린 주소 등록</b> — 올린 뒤 줄마다 주소를 적습니다. 여러 편이면 <Link to="/publish-status">발행 현황</Link>의 「주소 한꺼번에 등록」.
        </li>
      </ol>
      {active && (
        <p className="hint warn">작성자 배정 기간이라 배정표 글만 보입니다. 작성자별 진행은 콘텐츠 생성 화면에서 보세요.</p>
      )}

      <div className="brief-bar" style={{ marginBottom: 8 }}>
        <span className="doc-meta">
          글 {articles.length}편 · 초안 {made}편 · 올림 {posted}편
        </span>
        <button type="button" disabled={busyAny || toMake.length === 0} onClick={() => void makeAll()} title="초안 없는 글마다 설계(없으면)와 초안을 차례로 만듭니다 — 한 편에 판정 2~4회">
          {genBusy ? `만드는 중… ${progress}` : `② 초안 없는 글 ${toMake.length}편 만들기`}
        </button>
        <button type="button" className="primary" disabled={busyAny || toExport.length === 0} onClick={() => void exportPicked()}>
          {exportBusy ? '저장하는 중…' : `③ 체크한 글 ${toExport.length}편 PC로 내보내기`}
        </button>
        {!canSaveToFolder() && <span className="doc-meta">이 환경에서는 폴더를 고를 수 없어 파일마다 내려받아요.</span>}
      </div>
      {genBusy && <p className="doc-meta">한 편씩 저장되므로 화면을 떠나도 끝난 글은 남습니다.</p>}
      {genNote && (
        <p className={genNote.error ? 'error' : 'hint'} style={{ whiteSpace: 'pre-line' }} role={genNote.error ? 'alert' : 'status'}>
          {genNote.text}
        </p>
      )}
      {exportNote && (
        <p className={exportNote.error ? 'error' : 'hint'} role={exportNote.error ? 'alert' : 'status'}>
          {exportNote.text}
        </p>
      )}
      {posts.error && <p className="error">올린 기록을 읽지 못했습니다: {posts.error}</p>}

      {articles.length === 0 ? (
        <p className="hint">지금 쓸 글이 없습니다. 아래 「글 하나 더」로 질문을 골라 글을 정하세요.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <span className="sr-only">내보낼 글</span>
                </th>
                <th style={{ textAlign: 'left' }}>글</th>
                <th style={{ whiteSpace: 'nowrap' }}>질문</th>
                <th style={{ whiteSpace: 'nowrap' }}>상태</th>
                <th style={{ textAlign: 'left' }}>④ 올린 주소</th>
              </tr>
            </thead>
            <tbody>
              {articles.map((a) => {
                const stored = drafts[a.id]
                const gaps = stored ? countGapNotes(workMarkdownOf(stored)) : 0
                const live = postsOf(a.id)
                return (
                  <tr key={a.id}>
                    <td>
                      <input
                        type="checkbox"
                        style={{ width: 'auto' }}
                        aria-label={`${titleOf(a)} 내보내기`}
                        disabled={!stored || busyAny}
                        checked={Boolean(stored) && picked.has(a.id)}
                        onChange={() => toggle(a.id)}
                      />
                    </td>
                    <td style={{ minWidth: 240, textAlign: 'left', whiteSpace: 'normal' }}>
                      {titleOf(a)}
                      {!isExtraArticleId(a.id) && <span className="muted"> · 본 글</span>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{a.questionIds.length}개</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {isPosted(a) ? (
                        <span className="status-pill no-glyph st-good">올림</span>
                      ) : stored ? (
                        <span className="status-pill no-glyph st-info">초안{gaps > 0 ? ` · 확인 ${gaps}곳` : ''}</span>
                      ) : (
                        <span className="status-pill no-glyph st-warn">초안 없음</span>
                      )}
                    </td>
                    <td style={{ minWidth: 220, maxWidth: 340, overflowWrap: 'anywhere', textAlign: 'left', whiteSpace: 'normal' }}>
                      {live.map((p) => (
                        <div key={p.id}>
                          <a href={p.url} target="_blank" rel="noreferrer">
                            {p.key}
                          </a>{' '}
                          <span className="muted">{p.publishedOn ?? ''}</span>
                        </div>
                      ))}
                      {canRecordPosts && stored && (
                        <div style={{ display: 'flex', gap: 6, marginTop: live.length ? 4 : 0 }}>
                          <input
                            value={urlInput[a.id] ?? ''}
                            placeholder={live.length ? '다른 곳에도 올렸으면 주소' : 'https://… 올린 글 주소'}
                            aria-label={`${titleOf(a)} 올린 주소`}
                            onChange={(e) => setUrlInput((m) => ({ ...m, [a.id]: e.target.value }))}
                          />
                          <button type="button" style={{ whiteSpace: 'nowrap' }} disabled={posts.busy || !(urlInput[a.id] ?? '').trim()} onClick={() => void register(a)}>
                            올렸어요
                          </button>
                        </div>
                      )}
                      {rowError[a.id] && <p className="error" style={{ margin: '4px 0 0' }}>{rowError[a.id]}</p>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {extras.available && (mainAction || plan.probes.length > 0) && (
        <details style={{ marginTop: 16 }}>
          <summary>
            <b>글 하나 더</b> <span className="muted">— 질문을 골라 새 글을 정합니다(만든 뒤 ②로 초안을 만드세요)</span>
          </summary>
          <div className="gap-grid" style={{ marginTop: 8 }}>
            <ExtraArticleForm
              tenantId={tenantId}
              main={mainAction}
              probes={plan.probes}
              extraActions={plan.actions.filter((a) => a.extra)}
              bankVersion={extras.bankVersion}
              corrupt={extras.corrupt}
              loadError={extras.error}
              onCreate={extras.create}
              probePlan={active}
              locked={busyAny}
            />
          </div>
        </details>
      )}
    </>
  )
}
