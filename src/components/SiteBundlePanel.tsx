import { useState } from 'react'
import { loadFactGraph, type FactNode, type StoredDraft, type TenantSummary } from '../lib/api'
import { effectiveDraft } from '../lib/draftGaps'
import { draftTitle } from '../lib/markdownFile'
import { brandSiteUrl } from '../lib/publishArticle'
import type { PublishSettings } from '../lib/publishSettings'
import { todayKst } from '../lib/publishedUrl'
import { screensDroppedText } from '../lib/screenExport'
import { SITE_BUNDLE_DEFAULT_PATH, siteBundle, siteBundleBase } from '../lib/siteBundle'
import { canSaveToFolder, saveWriterBundle } from '../lib/writerBundle'

/**
 * 「자사 사이트 묶음 만들기」(src/lib/siteBundle.ts) — 고른 글을 사이트 담당자가 올릴 폴더 하나로 저장한다.
 *
 * 앱은 사이트에 직접 올리지 않는다. 묶음에는 글 .html(실제 주소 canonical) · 사진 · 사이트맵 · 글 모음 · llms.txt 줄 · 주소 목록 · 안내문이 든다.
 * 기본으로 고르는 글은 초안이 있고 아직 어디에도 올리지 않은 글. 올린 기록은 묶음의 주소 목록을 「주소 한꺼번에 등록」에 붙여 남긴다.
 */
export default function SiteBundlePanel({
  tenantId,
  brand,
  settings,
  articles,
  postedIds,
}: {
  tenantId: string
  brand: TenantSummary
  settings: PublishSettings | null
  /** 초안이 있는 글(올리기 목록 순서). */
  articles: { id: string; draft: StoredDraft }[]
  /** 어느 채널에든 이미 올린 글 id. */
  postedIds: ReadonlySet<string>
}) {
  const [siteUrl, setSiteUrl] = useState(brandSiteUrl(brand, settings) ?? '')
  const [path, setPath] = useState(SITE_BUNDLE_DEFAULT_PATH)
  // 고른 글 — 사람이 건드리기 전에는 기본(안 올린 글)을 따른다. 건드린 뒤에는 그 선택을 쓴다.
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)

  const selected = picked ?? new Set(articles.filter((a) => !postedIds.has(a.id)).map((a) => a.id))
  const chosen = articles.filter((a) => selected.has(a.id))
  const at = siteBundleBase(siteUrl, path)
  const today = todayKst()

  const toggle = (id: string) => {
    setNote(null)
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPicked(next)
  }

  const save = async () => {
    setBusy(true)
    setNote(null)
    try {
      const facts = await loadFactGraph(tenantId)
        .then((fg) => fg?.factGraph ?? [])
        .catch((e: unknown) => {
          console.error('[SiteBundlePanel] 브랜드 사실을 읽지 못해 Organization 없이 만듭니다', e)
          return [] as FactNode[]
        })
      const bundle = siteBundle({ siteUrl, path, articles: chosen.map((a) => ({ id: a.id, stored: a.draft })), brand, facts, settings, today })
      if ('error' in bundle) {
        setNote({ text: bundle.error, error: true })
        return
      }
      const saved = await saveWriterBundle(tenantId, bundle)
      if (!saved) return
      const parts = [`「${saved.where}」에 글 ${bundle.articles}편${bundle.photos > 0 ? ` · 사진 ${bundle.photos}장` : ''}과 사이트맵 · 글 모음 · 안내문을 저장했어요.`]
      if (bundle.withGaps > 0) parts.push(`빈칸이 남은 글 ${bundle.withGaps}편 — 빈칸 줄은 빠졌어요.`)
      if (saved.screensDropped + saved.mapsDropped > 0) {
        parts.push(`.html — ${screensDroppedText(saved.screensDropped + saved.mapsDropped, saved.mapsDropped, '같은 폴더의')}`)
      }
      parts.push('담당자가 올린 뒤 「주소 목록.txt」를 「주소 한꺼번에 등록」에 붙여 기록하세요.')
      setNote({ text: parts.join(' '), error: false })
    } catch (e) {
      setNote({ text: `묶음을 다 저장하지 못했어요 — ${e instanceof Error ? e.message : String(e)}`, error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="publish-settings">
      <summary>
        자사 사이트 묶음 만들기 <span className="muted">— 사이트 담당자에게 넘길 글 · 사이트맵 · 글 모음 폴더</span>
      </summary>
      <div className="publish-settings-body">
        <p className="hint" style={{ margin: 0 }}>
          앱은 사이트에 직접 올리지 않아요. 저장한 폴더를 담당자에게 보내면 안내문대로 올립니다. 글 주소는 「사이트 주소/경로/날짜-번호.html」이고,
          글 안의 canonical이 이 주소를 가리킵니다.
          {!canSaveToFolder() && ' 이 환경에서는 폴더를 고를 수 없어 파일마다 내려받아요.'}
        </p>
        <label>
          사이트 주소 <span className="muted">(https)</span>
          <input
            value={siteUrl}
            onChange={(e) => {
              setSiteUrl(e.target.value)
              setNote(null)
            }}
            placeholder="https://example.com/"
          />
        </label>
        <label>
          글 경로 <span className="muted">(영문 · 숫자)</span>
          <input
            value={path}
            onChange={(e) => {
              setPath(e.target.value)
              setNote(null)
            }}
            placeholder={SITE_BUNDLE_DEFAULT_PATH}
          />
        </label>
        <p className={'error' in at ? 'hint warn' : 'hint'} style={{ margin: 0 }}>
          {'error' in at ? at.error : `글 주소 예: ${at.base}${today}-01.html`}
        </p>
        {articles.length === 0 ? (
          <p className="hint" style={{ margin: 0 }}>
            초안이 있는 글이 없어요. 위 「① 글 확인」에서 초안을 먼저 만드세요.
          </p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }} aria-label="묶음에 담을 글">
            {articles.map((a) => (
              <li key={a.id}>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <input type="checkbox" style={{ width: 'auto', marginTop: 3 }} checked={selected.has(a.id)} onChange={() => toggle(a.id)} />
                  <span>
                    {draftTitle(effectiveDraft(a.draft))}
                    {postedIds.has(a.id) && <span className="muted"> · 이미 올림</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="brief-bar">
          <button type="button" className="primary" disabled={busy || chosen.length === 0 || 'error' in at} onClick={() => void save()}>
            {busy ? '저장하는 중…' : `묶음 저장 · 글 ${chosen.length}편`}
          </button>
          {note && (
            <span className={note.error ? 'error' : 'hint'} role={note.error ? 'alert' : 'status'}>
              {note.text}
            </span>
          )}
        </div>
      </div>
    </details>
  )
}
