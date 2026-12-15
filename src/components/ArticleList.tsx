import { useEffect, useState } from 'react'
import {
  loadFactGraph,
  loadQuestionBank,
  type FactNode,
  type PublishedPost,
  type RecordPostInput,
  type StoredDraft,
  type TenantSummary,
} from '../lib/api'
import { articleExport } from '../lib/articleExport'
import { libraryRecordTopic, recordBlockedReason } from '../lib/recordTopic'
import { effectiveDraft } from '../lib/draftGaps'
import type { ExtraArticle } from '../lib/extraArticles'
import { draftTitle } from '../lib/markdownFile'
import type { WriterPlan } from '../lib/probePlan'
import type { PublishArticle } from '../lib/publishPlan'
import type { PublishSettings } from '../lib/publishSettings'
import { todayKst } from '../lib/publishedUrl'
import { screensDroppedText } from '../lib/screenExport'
import type { QuestionBank } from '../lib/types'
import { canSaveToFolder, saveWriterBundle } from '../lib/writerBundle'

/**
 * 콘텐츠 생성의 글 목록 — 한 글이 한 줄(2026-12-15 「글 만들기」 화면을 합침). 줄마다 내보낼지 체크 · 상태 · 올린 주소 적기 · 「열기」(글 서랍)가
 * 있고, 목록 위에 「체크한 글 PC로 내보내기」가 있다(src/lib/articleExport.ts — 빈칸은 「[확인 필요: …]」로 남는다).
 *
 * 주소 적기는 콘텐츠 보관함 「올렸어요」와 같은 기록이다(via direct · 글 id 줄 · 질문 스냅샷 · 집행 완료) — 채널마다 따로 적으려면 서랍의
 * 올리기 줄을 쓴다. 빈칸 채우기 · 사진 · 채널별 복사도 서랍에 있다.
 */

type Posts = {
  list: PublishedPost[]
  busy: boolean
  record: (input: Omit<RecordPostInput, 'viewingWeek'>) => Promise<string | null>
}

export default function ArticleList({
  tenantId,
  brand,
  articles,
  drafts,
  settings,
  writerOf,
  roleOf,
  isPosted,
  openId,
  onOpen,
  posts,
  probePlan,
  planUnreadable,
  extras,
  locked,
}: {
  tenantId: string
  brand: TenantSummary
  /** 보이는 글 — 서랍의 이전/다음과 같은 차례. */
  articles: PublishArticle[]
  drafts: Record<string, StoredDraft>
  settings: PublishSettings | null
  writerOf: (id: string) => string | null
  /** 글 이름 옆 작은 설명(본 글 · 추가 글 주제 · 채널). */
  roleOf: (x: PublishArticle) => string
  isPosted: (id: string) => boolean
  openId: string
  onOpen: (id: string) => void
  /** 올린 기록을 쓸 수 없는 환경이면 null — 주소 칸을 그리지 않는다. */
  posts: Posts | null
  probePlan: WriterPlan | null
  planUnreadable: boolean
  /** 추가 글 정의 — 못 읽었으면 null(질문 스냅샷 없이 적는다). */
  extras: readonly ExtraArticle[] | null
  locked: boolean
}) {
  // 질문 은행 — 본 글 주소 기록에 질문 문장을 싣는다(콘텐츠 보관함과 같다). 브랜드마다 따로 둔다.
  const [bankState, setBankState] = useState<{ key: string; value: QuestionBank | null } | null>(null)
  useEffect(() => {
    if (!tenantId) return
    let alive = true
    loadQuestionBank(tenantId).then(
      (b) => alive && setBankState({ key: tenantId, value: b }),
      (e: unknown) => {
        console.warn('[ArticleList] 질문 은행을 읽지 못해 주소 기록에 질문 문장을 싣지 못합니다', e)
        if (alive) setBankState({ key: tenantId, value: null })
      },
    )
    return () => {
      alive = false
    }
  }, [tenantId])
  const bank = bankState?.key === tenantId ? bankState.value : null

  // 내보낼 글 — 사람이 건드리기 전에는 기본(초안 있고 안 올린 글)을 따른다. 브랜드마다 따로 둔다.
  const [pickedState, setPickedState] = useState<{ key: string; value: Set<string> } | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportNote, setExportNote] = useState<{ text: string; error: boolean } | null>(null)
  const [urlInput, setUrlInput] = useState<Record<string, string>>({})
  const [rowError, setRowError] = useState<Record<string, string>>({})

  const draftOf = (x: PublishArticle) => (x.action.kind === 'content' ? drafts[x.action.id] : undefined)
  const titleOf = (x: PublishArticle) => (x.draft ? draftTitle(effectiveDraft(x.draft)) : (x.action.extra?.name ?? x.action.title))
  const defaultPick = new Set(articles.filter((x) => draftOf(x) && !isPosted(x.action.id)).map((x) => x.action.id))
  const picked = pickedState?.key === tenantId ? pickedState.value : defaultPick
  const toExport = articles.filter((x) => draftOf(x) && picked.has(x.action.id))

  const toggle = (id: string) => {
    setExportNote(null)
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPickedState({ key: tenantId, value: next })
  }

  const exportPicked = async () => {
    setExportBusy(true)
    setExportNote(null)
    try {
      const facts = await loadFactGraph(tenantId)
        .then((fg) => fg?.factGraph ?? [])
        .catch((e: unknown) => {
          console.error('[ArticleList] 브랜드 사실을 읽지 못해 Organization 없이 만듭니다', e)
          return [] as FactNode[]
        })
      const bundle = articleExport({
        articles: toExport.map((x) => ({ id: x.action.id, stored: draftOf(x)! })),
        brand,
        facts,
        settings,
        today: todayKst(),
      })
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

  const register = async (x: PublishArticle) => {
    if (!posts) return
    const id = x.action.id
    const url = (urlInput[id] ?? '').trim()
    const stored = draftOf(x)
    const fail = (text: string) => setRowError((e) => ({ ...e, [id]: text }))
    setRowError((e) => {
      const next = { ...e }
      delete next[id]
      return next
    })
    if (!/^https?:\/\//i.test(url)) return fail('올린 글 주소를 http(s)://로 시작하게 붙여 넣어 주세요.')
    // 콘텐츠 보관함 「올렸어요」와 같은 기록 — 두 화면이 같은 글에 다른 기록을 남기지 않게.
    const blocked = recordBlockedReason(id, probePlan, planUnreadable, extras)
    if (blocked) return fail(blocked)
    const topic = libraryRecordTopic(id, extras, bank, stored?.generatedAt, probePlan)
    const err = await posts.record({
      url,
      articleId: id,
      targetActionId: id,
      via: 'direct',
      articleTitle: titleOf(x),
      ...(stored ? { draftGeneratedAt: stored.generatedAt } : {}),
      publishedOn: todayKst(),
      publishedOnChosen: false,
      markDone: true,
      ...(topic ? { topic } : {}),
    })
    if (err) return fail(err)
    setUrlInput((m) => ({ ...m, [id]: '' }))
  }

  const statusOf = (x: PublishArticle): { label: string; tone: string } => {
    if (isPosted(x.action.id)) return { label: '올림', tone: 'st-good' }
    if (!x.draft) return { label: '초안 없음', tone: 'st-warn' }
    if (x.gapsLeft > 0) return { label: `초안 · 확인 ${x.gapsLeft}곳`, tone: 'st-info' }
    return { label: '초안 · 확인됨', tone: 'st-info' }
  }

  return (
    <>
      <div className="brief-bar" style={{ marginBottom: 8 }}>
        <button type="button" className="primary" disabled={locked || exportBusy || toExport.length === 0} onClick={() => void exportPicked()}>
          {exportBusy ? '저장하는 중…' : `체크한 글 ${toExport.length}편 PC로 내보내기`}
        </button>
        <span className="doc-meta">
          .html을 Word로 열어 고치고, 채울 곳은 「[확인 필요]」로 남아요.
          {!canSaveToFolder() && ' 이 환경에서는 폴더를 고를 수 없어 파일마다 내려받아요.'}
        </span>
      </div>
      {exportNote && (
        <p className={exportNote.error ? 'error' : 'hint'} role={exportNote.error ? 'alert' : 'status'}>
          {exportNote.text}
        </p>
      )}
      <div className="table-wrap">
        <table className="article-list">
          <thead>
            <tr>
              <th style={{ width: 32 }}>
                <span className="sr-only">내보낼 글</span>
              </th>
              <th style={{ textAlign: 'left' }}>글</th>
              <th style={{ whiteSpace: 'nowrap' }}>상태</th>
              <th style={{ textAlign: 'left' }}>올린 주소</th>
              <th style={{ width: 56 }}>
                <span className="sr-only">글 열기</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {articles.map((x) => {
              const id = x.action.id
              const stored = draftOf(x)
              const live = posts ? posts.list.filter((p) => p.articleId === id && !p.removedAt) : []
              const state = statusOf(x)
              const writer = writerOf(id)
              return (
                <tr key={id} className={openId === id ? 'is-open' : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      style={{ width: 'auto' }}
                      aria-label={`${titleOf(x)} 내보내기`}
                      disabled={!stored || exportBusy}
                      checked={Boolean(stored) && picked.has(id)}
                      onChange={() => toggle(id)}
                    />
                  </td>
                  <td style={{ minWidth: 240, textAlign: 'left', whiteSpace: 'normal' }}>
                    {writer && <span className="article-check-writer">{writer}</span>} {titleOf(x)}
                    <span className="muted"> · {roleOf(x)}</span>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span className={`status-pill no-glyph ${state.tone}`}>{state.label}</span>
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
                    {posts && stored && (
                      <div style={{ display: 'flex', gap: 6, marginTop: live.length ? 4 : 0 }}>
                        <input
                          value={urlInput[id] ?? ''}
                          placeholder={live.length ? '다른 곳에도 올렸으면 주소' : 'https://… 올린 글 주소'}
                          aria-label={`${titleOf(x)} 올린 주소`}
                          onChange={(e) => setUrlInput((m) => ({ ...m, [id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          style={{ whiteSpace: 'nowrap' }}
                          disabled={locked || posts.busy || !(urlInput[id] ?? '').trim()}
                          onClick={() => void register(x)}
                        >
                          올렸어요
                        </button>
                      </div>
                    )}
                    {rowError[id] && (
                      <p className="error" style={{ margin: '4px 0 0' }}>
                        {rowError[id]}
                      </p>
                    )}
                  </td>
                  <td>
                    <button type="button" style={{ whiteSpace: 'nowrap' }} onClick={() => onOpen(id)}>
                      열기
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
