import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import IndexAutoPanel, { type IndexAutoLoad } from '../components/IndexAutoPanel'
import PostImportPanel from '../components/PostImportPanel'
import {
  commitPostImport,
  loadExternalHistory,
  loadIndexAuto,
  loadNaverIndex,
  loadPublishedHistory,
  loadPublishStatus,
  patchExternalPost,
  runNaverIndex,
  saveIndexCheck,
  type IndexAutoPlan,
  type IndexAutoStatus,
  type NaverIndexStatus,
} from '../lib/api'
import { downloadCsv } from '../lib/fileDownload'
import { safeFileName } from '../lib/markdownFile'
import { repostDayProblem, takenDownBefore } from '../lib/externalPosts'
import { AUTO_NOT_FOUND_NOTE, autoAttemptsText, autoCellNotes, estimateAutoTargets, type AutoCellNote } from '../lib/indexAuto'
import { externalResultText } from '../lib/postImport'
import { todayKst } from '../lib/publishedUrl'
import { monthDay } from '../lib/publishTracking'
import {
  addDays,
  appHolderBrands,
  brandCards,
  dueStageOf,
  emptyStateOf,
  ENGINE_NAME,
  externalTakedowns,
  filterRows,
  livePages,
  googleSearchUrl,
  indexStateLabel,
  markLabel,
  publishTimeline,
  naverSearchUrl,
  publishStatusCsv,
  publishStatusFileName,
  recheckCell,
  recheckOf,
  rowName,
  rowRecheck,
  sameUrlBrands,
  searchLabel,
  SHOWN_WORD,
  sortForList,
  summarizeDue,
  summarizeStatus,
  toggleWriterChip,
  unpostedLabel,
  validFilter,
  withIndexRecord,
  WRITER_UNKNOWN_NOTE,
  writerFilterValue,
  writerGrid,
  writerLabel,
  type CitationFilter,
  type DueStage,
  type IndexCheck,
  type IndexEngine,
  type IndexState,
  type PublishStatus as PublishStatusData,
  type PublishStatusRow,
  type StateFilter,
  type StatusFilter,
} from '../lib/publishStatus'
import {
  CITATION_FILTER_OPTIONS,
  citationCellOf,
  citationFilterMatches,
  citationTargets,
  summarizeCitation,
  type CitationCell,
  type TenantCitationSource,
} from '../lib/statusCitation'

const DEFAULT_FILTER: StatusFilter = {
  tenantId: '',
  writer: '',
  naver: '',
  google: '',
  citation: '',
  dueOnly: false,
  showUnposted: true,
  showRemoved: false,
}

/** 주소 칸에 보일 글자 — http(s)://를 뗀다(누르면 전체 주소로 연다). */
const shortUrl = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/+$/, '')

/** 브랜드 색 — 표 점 · 탭 · 목록 · 올린 시기 막대에 같은 색(경쟁 시계열 색 차례를 빌린다). 브랜드 표 순서대로 돌려 쓴다. */
const BRAND_COLORS = ['var(--accent)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'] as const

/** 글 목록을 한 번에 보이는 편 수 — 더 보려면 「더 보기」. */
const LIST_PAGE = 30

/** 브랜드 표의 「보인 글 / 확인한 글」 칸 — 확인한 글이 없으면 「확인 전」. */
function RatioCell({ shown, checked }: { shown: number; checked: number }) {
  if (checked === 0) return <td className="muted">확인 전</td>
  return (
    <td>
      <span className="ps-bt-num">{shown}</span>
      <span className="ps-bt-of"> / {checked}</span>
      <span className="ps-bt-bar" aria-hidden="true">
        <i style={{ width: `${Math.round((shown / checked) * 100)}%` }} />
      </span>
    </td>
  )
}

type DotState = 'on' | 'no' | 'wait' | ''
/** 확인 기록 → 목록 점 — 보임(on) · 아직(no) · 미확인(빈 점). */
const dotOf = (check: IndexCheck | null): DotState => (check?.state === 'shown' ? 'on' : check ? 'no' : '')
function Dot({ state, label }: { state: DotState; label: string }) {
  return (
    <span className={`ps-d${state ? ` ${state}` : ''}`} aria-hidden="true">
      <i />
      {label}
    </span>
  )
}

/** 올린 시기 막대에서 가장 긴 막대의 높이(px). */
const TIMELINE_BAR_PX = 110

/** 오늘 할 일 줄의 세 단계 — 이름과 풀이. */
const DUE_STAGES: readonly { stage: DueStage; label: string; title: string }[] = [
  { stage: 'today', label: '오늘 차례', title: '오늘이 올린 뒤 3 · 7 · 14일째인 글' },
  { stage: 'late', label: '밀린 확인', title: '지난 다시 볼 날을 놓친 글 — 14일째 전' },
  { stage: 'over', label: '14일 지남', title: '14일째도 지났는데 아직 안 본 글' },
]

type MarkFn = (row: PublishStatusRow, engine: IndexEngine, state: IndexState | null) => void

/** 구글 칸의 자동 확인 덧붙임 — 칸 아래 안내(D10 A · K18)와 칩 툴팁의 자동 확인 기록. */
interface AutoCellExtra {
  notes: AutoCellNote[]
  history: string
}

/**
 * 네이버 노출 · 구글 색인 칸 — 상태와 확인한 날, 검색 창을 여는 링크(데스크톱 앱은 시스템 브라우저로 연다 — electron/main.cjs
 * setWindowOpenHandler), 본 결과를 적는 단추. 같은 상태를 다시 누르면 확인한 날이 오늘로 바뀐다(다시 볼 날에 「아직」을 다시 확인한 것).
 * 단추 · 링크 이름에 브랜드 · 제목을 넣어 화면 읽기 프로그램이 어느 글의 것인지 알게 한다. 색인 자동 확인이 적은 칸은 칩에 「· 자동」을
 * 붙이고(날짜 글자만으로는 표 · 스크린숏 · 화면 읽기에서 사라진다) 날짜를 「자동 확인」으로 쓴다. 자동 「아직」은 site: 검색에서 못 본
 * 것이지 미색인 확정이 아니라 칩 툴팁에 그 뜻과 자동 확인 기록을 둔다.
 */
function IndexBody({ row, engine, busy, onMark, auto }: { row: PublishStatusRow; engine: IndexEngine; busy: boolean; onMark: MarkFn; auto?: AutoCellExtra }) {
  if (row.kind === 'unposted') return <div className="ps-index muted">—</div>
  const check = row[engine]
  const tone = check?.state === 'shown' ? ' good' : check ? ' warn' : ''
  const searchUrl = engine === 'naver' ? naverSearchUrl(row) : row.url ? googleSearchUrl(row.url) : null
  const name = ENGINE_NAME[engine]
  const isAuto = check?.source === 'auto'
  const chipTitle = [isAuto && check?.state === 'not-yet' ? AUTO_NOT_FOUND_NOTE : '', auto?.history ?? ''].filter(Boolean).join('\n')
  return (
    <div className="ps-index">
      <span className={`chip${tone}`} title={chipTitle || undefined}>
        {indexStateLabel(engine, check)}
        {isAuto && <span className="ps-auto-tag"> · 자동</span>}
      </span>
      {check && (
        <span className="ps-date" title={`${isAuto ? '자동 확인' : '직접 확인'} · ${check.checkedAt}`}>
          {monthDay(check.checkedOn)} {isAuto ? '자동 확인' : '확인'}
          {row.checkFrom ? ` · ${row.checkFrom} 줄에서` : ''}
        </span>
      )}
      {auto?.notes.map((note) => (
        <span key={note.text} className="ps-auto-note" title={note.title}>
          {note.text}
        </span>
      ))}
      {!row.removed && (
        <div className="ps-index-actions">
          {searchUrl && (
            <a className="ps-search" href={searchUrl} target="_blank" rel="noreferrer" aria-label={searchLabel(row, engine)}>
              {name}에서 확인
            </a>
          )}
          <button
            type="button"
            className="ps-mark"
            aria-pressed={check?.state === 'shown'}
            aria-label={markLabel(row, engine, 'shown', check)}
            disabled={busy}
            onClick={() => onMark(row, engine, 'shown')}
          >
            {SHOWN_WORD[engine]}
          </button>
          <button
            type="button"
            className="ps-mark"
            aria-pressed={check?.state === 'not-yet'}
            aria-label={markLabel(row, engine, 'not-yet', check)}
            disabled={busy}
            onClick={() => onMark(row, engine, 'not-yet')}
          >
            아직
          </button>
          {check && (
            <button type="button" className="ps-mark ps-clear" aria-label={markLabel(row, engine, null, check)} disabled={busy} onClick={() => onMark(row, engine, null)}>
              지우기
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** 다시 볼 날 칸 — 오늘 다시 볼 글이면 어느 엔진인지(CSV와 같은 글자), 아니면 다음 날 · 14일 지남 · 확인 끝 · 모름. */
function RecheckBody({ row, today }: { row: PublishStatusRow; today: string }) {
  if (row.kind === 'unposted') return <span className="muted">—</span>
  if (row.removed) return <span className="muted">{recheckCell(row, today)}</span>
  const r = rowRecheck(row, today)
  if (r.due) {
    return (
      <>
        <span className="chip warn">{r.label}</span>
        <span className="ps-date">{r.note}</span>
      </>
    )
  }
  if (r.nextOn) {
    return (
      <span title={r.nextOn}>
        <span className="mono">{monthDay(r.nextOn)}</span>
        <span className="ps-date">다음에 볼 날</span>
      </span>
    )
  }
  return <span className="muted">{r.label}</span>
}

/** 「AI 인용」 — 측정한 AI 답변에 인용됐는지(src/lib/statusCitation.ts). 여러 주 · 한 주 인용만 칩, 나머지는 글자. */
function CitationBody({ cell }: { cell: CitationCell }) {
  if (cell.kind === 'na') return <span className="muted" title={cell.sub[0]}>{cell.label}</span>
  const quiet = cell.kind === 'loading' || cell.kind === 'unknown' || cell.kind === 'moved'
  return (
    <div className="ps-cite">
      {cell.tone ? <span className={`chip ${cell.tone}`}>{cell.label}</span> : <span className={quiet ? 'muted' : undefined}>{cell.label}</span>}
      {cell.sub.map((s) => (
        <span key={s} className="ps-date">
          {s}
        </span>
      ))}
    </div>
  )
}

/** 인용 이력은 퍼포먼스 「올린 글 인용 추적」과 같은 창(12주)으로 읽는다 — 두 화면이 같은 글을 다르게 말하지 않게. */
const CITATION_WEEKS = 12

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const validDay = (day: string, limit: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= limit && day >= '2020-01-01'

/** 「관리」 동작의 결과 문구 — alert면 걸린 것이 있어 오류 모양(role=alert)으로 보인다. */
interface ManageNote {
  text: string
  alert: boolean
}

/**
 * 앱 밖 글 줄의 「관리」(server/externalPosts.ts) — 올린 날 고치기(「모름」 포함 — 살아 있는 줄 · 「글을 내림」으로 뺀 줄), 다른 브랜드에도 추적,
 * 빼기(잘못 적음 · 글을 내림 — 이 브랜드 줄에만), 되살리기(잘못 적음으로 뺀 줄만 — 내린 글을 다시 올렸으면 새로 적어 내린 기간을 남긴다).
 * 빼면서 「새 글 찾기에서도 숨김」을 고르면 빼기를 먼저 하고 무시 목록에 적는다 — 무시가 걸리면 뺀 것은 그대로 두고 알린다(C17). 같은 주소를
 * 다른 브랜드가 아직 추적하거나 앱 글로 가졌으면 새 글 찾기에는 이미 나오지 않으므로 그렇게 알린다. 다른 브랜드에 적어도 되는지는 등록
 * 패널 · 서버와 같은 함수로 가린다 — 그 브랜드의 앱 글이면 고를 수 없다(D13 — appHolderBrands). 올린 날은 추적을 시작한 날까지, 다시 올린
 * 줄이면 그 앞에 내린 날 뒤로(서버와 같은 trackedDayProblem · repostDayProblem 기준).
 */
function ExternalManage({
  row,
  rows,
  brands,
  today,
  onStart,
  onChanged,
}: {
  row: PublishStatusRow
  rows: readonly PublishStatusRow[]
  brands: readonly { tenantId: string; brand: string }[]
  today: string
  onStart: () => void
  onChanged: (note: ManageNote) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [date, setDate] = useState(row.publishedOn ?? '')
  const [dateUnknown, setDateUnknown] = useState(row.publishedOn === null)
  const [more, setMore] = useState<string[]>([])
  const [reason, setReason] = useState<'mistake' | 'taken-down'>('mistake')
  const [hide, setHide] = useState(false)
  if (!row.postId || !row.url || !row.key) return null
  const postId = row.postId
  const url = row.url
  const key = row.key
  const live = !row.removed
  const takenDown = row.removed?.reason === 'taken-down'
  // 같은 주소를 아직 다른 브랜드가 앱 밖 글로 추적하거나 어느 브랜드든 앱 글로 가졌다 — 새 글 찾기에서 이미 빠진다.
  const stillHidden = [
    ...new Set(
      rows
        .filter((r) => r.key === row.key && r.kind === 'posted' && !r.removed && r.rowKey !== row.rowKey && (r.origin === 'app' || r.tenantId !== row.tenantId))
        .map((r) => (r.origin === 'app' ? `${r.brand}의 앱 글` : r.brand)),
    ),
  ]
  const trackingIn = new Set(rows.filter((r) => r.key === row.key && r.origin === 'external' && !r.removed).map((r) => r.tenantId))
  const holders = new Set(appHolderBrands(rows, key))
  const others = brands.filter((b) => b.tenantId !== row.tenantId && !trackingIn.has(b.tenantId))
  // 올린 날 — 추적을 시작한 날까지(서버 trackedDayProblem), 다시 올린 줄이면 그 앞에 내린 날 뒤부터(repostDayProblem).
  const dateMax = row.trackedOn && row.trackedOn < today ? row.trackedOn : today
  const downOn = takenDownBefore(externalTakedowns(rows, row.tenantId), { id: postId, key, ...(takenDown && row.removed ? { removedAt: row.removed.at } : {}) })
  const dateMin = downOn ? addDays(downOn, 1) : '2020-01-01'
  const run = async (work: () => Promise<ManageNote>) => {
    setBusy(true)
    setError(null)
    onStart()
    try {
      onChanged(await work())
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  const saveDate = () => {
    if (!dateUnknown && !validDay(date, dateMax)) {
      setError(`올린 날을 2020-01-01부터 ${dateMax === today ? `오늘(${today})` : `추적을 시작한 날(${dateMax})`}까지에서 고르거나 「모름」을 체크해 주세요.`)
      return
    }
    const reposted = repostDayProblem(dateUnknown ? null : date, downOn)
    if (reposted) {
      setError(reposted)
      return
    }
    void run(async () => {
      await patchExternalPost(row.tenantId, postId, { publishedOn: dateUnknown ? null : date })
      return { text: `「${row.title ?? '제목 미확인'}」(${row.brand}) 올린 날을 ${dateUnknown ? '모름으로' : `${date}로`} 고쳤습니다.`, alert: false }
    })
  }
  const track = () =>
    void run(async () => {
      const { results } = await commitPostImport([
        { kind: 'external', tenantIds: more, url, title: row.title, publishedOn: row.publishedOn, publishedOnSource: row.publishedOn ? 'user' : 'unknown' },
      ])
      const r = results[0]
      if (!r || r.kind !== 'external') throw new Error('서버 응답을 읽지 못했습니다.')
      setMore([])
      return { text: `「${row.title ?? '제목 미확인'}」 — ${externalResultText(r)}`, alert: r.status === 'error' || r.status === 'partial' }
    })
  const remove = () =>
    void run(async () => {
      await patchExternalPost(row.tenantId, postId, { remove: reason })
      const done = `「${row.title ?? '제목 미확인'}」을(를) ${row.brand}에서 뺐습니다(${reason === 'mistake' ? '잘못 적음' : '글을 내림'}).`
      const note = (text: string) => ({ text, alert: false })
      if (!hide) return note(done)
      if (stillHidden.length > 0) return note(`${done} ${stillHidden.join(', ')}에 남아 있어 새 글 찾기에는 이미 나오지 않습니다.`)
      try {
        const { results } = await commitPostImport([{ kind: 'ignore', url }])
        const r = results[0]
        if (r && r.status !== 'error') return note(`${done} 새 글 찾기에서도 숨깁니다.`)
        return note(`${done} 다만 새 글 찾기에서 숨기지 못했습니다 — ${r?.error ?? '서버 응답을 읽지 못했습니다.'}`)
      } catch (err) {
        return note(`${done} 다만 새 글 찾기에서 숨기지 못했습니다 — ${message(err)}`)
      }
    })
  const restore = () =>
    void run(async () => {
      await patchExternalPost(row.tenantId, postId, { restore: true })
      return { text: `「${row.title ?? '제목 미확인'}」을(를) ${row.brand}에서 다시 추적합니다.`, alert: false }
    })
  const name = rowName(row)
  return (
    <details className="ps-manage">
      <summary aria-label={`${name} 앱 밖 글 관리`} data-row-key={row.rowKey}>
        관리
      </summary>
      <div className="ps-manage-body">
        {(live || takenDown) && (
          <fieldset disabled={busy}>
            <legend>올린 날</legend>
            <div className="ps-manage-row">
              <input
                type="date"
                className="pi-date"
                value={date}
                min={dateMin}
                max={dateMax}
                disabled={dateUnknown}
                onChange={(e) => setDate(e.target.value)}
                aria-label={`${name} 올린 날`}
              />
              <label className="ps-toggle">
                <input type="checkbox" checked={dateUnknown} onChange={(e) => setDateUnknown(e.target.checked)} aria-label={`${name} 올린 날 모름`} />
                모름
              </label>
              <button type="button" className="ps-mark" onClick={saveDate}>
                저장
              </button>
            </div>
            <p className="ps-date">
              {dateMax === today ? '오늘' : `추적을 시작한 날(${dateMax})`}까지{downOn ? ` · ${downOn}에 내린 뒤 다시 올린 글이라 그 뒤 날짜만` : ''}
            </p>
          </fieldset>
        )}
        {live && (
          <>
            <fieldset disabled={busy}>
              <legend>다른 브랜드에도 추적</legend>
              {others.length === 0 ? (
                <p className="ps-date">더 고를 고객 브랜드가 없습니다.</p>
              ) : (
                <ul className="ps-manage-brands">
                  {others.map((b) => {
                    const blocked = holders.has(b.tenantId)
                    return (
                      <li key={b.tenantId}>
                        <label title={blocked ? '그 브랜드에 앱 글로 적힌 주소라 앱 밖 글로 적지 않습니다' : undefined}>
                          <input
                            type="checkbox"
                            checked={!blocked && more.includes(b.tenantId)}
                            disabled={blocked}
                            onChange={(e) => setMore((m) => (e.target.checked ? [...m, b.tenantId] : m.filter((t) => t !== b.tenantId)))}
                          />
                          {b.brand}
                          {blocked && <span className="pi-brand-note"> · 그 브랜드의 앱 글</span>}
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
              <button type="button" className="ps-mark" onClick={track} disabled={more.length === 0}>
                추적 시작
              </button>
              <p className="ps-date">그 브랜드의 측정 답변으로 따로 셉니다. 그 브랜드에 앱 글로 적힌 주소는 적지 않습니다.</p>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>빼기 — 이 브랜드 줄만</legend>
              <div className="ps-manage-row">
                <label className="ps-toggle">
                  <input type="radio" name={`ps-remove-${row.rowKey}`} checked={reason === 'mistake'} onChange={() => setReason('mistake')} />
                  잘못 적음
                </label>
                <label className="ps-toggle">
                  <input type="radio" name={`ps-remove-${row.rowKey}`} checked={reason === 'taken-down'} onChange={() => setReason('taken-down')} />
                  글을 내림
                </label>
              </div>
              <label className="ps-toggle">
                <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} disabled={stillHidden.length > 0} />
                새 글 찾기에서도 숨김
              </label>
              {stillHidden.length > 0 && <p className="ps-date">같은 주소가 {stillHidden.join(', ')}에 남아 있어 새 글 찾기에는 이미 나오지 않습니다.</p>}
              <button type="button" className="ps-mark" onClick={remove}>
                빼기
              </button>
            </fieldset>
          </>
        )}
        {row.removed?.reason === 'mistake' && (
          <button type="button" className="ps-mark" onClick={restore} disabled={busy}>
            되살리기
          </button>
        )}
        {takenDown && <p className="ps-date">다시 올렸으면 「주소 한꺼번에 등록」에서 새로 적어 주세요(내린 기간이 남습니다).</p>}
        {row.removed?.reason === 'moved' && (
          <p className="ps-date">같은 브랜드에 앱 글로 적혀 쉬고 있습니다 — 그 앱 글 기록을 콘텐츠 보관함에서 「잘못 적음」으로 빼면 다시 추적합니다.</p>
        )}
        {error && (
          <p className="error ps-date" role="alert">
            {error}
          </p>
        )}
      </div>
    </details>
  )
}

/**
 * 발행 현황 — 고객 브랜드 모두의 올린 글을 한 표로(server/publishStatus.ts · src/lib/publishStatus.ts). 작성자별 진행(올림 n/배정 수)과
 * 아직 안 올린 배정 글, 네이버 노출 · 구글 색인 확인, 다시 볼 날(올린 뒤 3 · 7 · 14일째)을 함께 본다.
 *
 * 색인 확인 — 네이버는 사람이 「네이버에서 확인」으로 검색 창을 연 뒤 본 결과를 누른다. 구글은 사람이 「구글에서 확인」으로 보고 누르거나,
 * 이 PC에 SerpAPI 키가 있으면 「구글 자동 확인」(src/components/IndexAutoPanel.tsx — 단추를 눌러야 검색한다)이 14일째 차례에 대신 보고 적는다.
 * 누르지 않은 글은 「미확인」이다. 데스크톱 앱 전용(웹에는 라우트가 없다).
 */
export default function PublishStatus() {
  const [state, setState] = useState<{ loaded: boolean; value: PublishStatusData | null; error: string | null }>({ loaded: false, value: null, error: null })
  const [reloadKey, setReloadKey] = useState(0)
  // 색인 자동 확인 상태(검색 · 계정 읽기 없음) — 표를 다시 읽을 때 함께 다시 읽는다. 패널 펼침은 머리 단추와 함께 쓴다.
  const [autoLoad, setAutoLoad] = useState<IndexAutoLoad>({ kind: 'loading' })
  const [autoOpen, setAutoOpen] = useState(false)
  // 패널이 받은 마지막 계획 — 받은 뒤에는 머리 단추가 이 편 수를 쓴다(화면 어림은 원본 확인 기록 · 몫을 모른다).
  const [autoPlan, setAutoPlan] = useState<IndexAutoPlan | null>(null)
  const setAutoStatus = useCallback((status: IndexAutoStatus) => setAutoLoad({ kind: 'ready', status }), [])
  const reload = useCallback(() => setReloadKey((k) => k + 1), [])
  const [filterState, setFilter] = useState<StatusFilter>(DEFAULT_FILTER)
  // 작성자 칩으로 거르기를 켜기 전의 브랜드 거르기 — 칩을 끄면 여기로 돌아간다. 손으로 고르면 null.
  const [chipBefore, setChipBefore] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [markError, setMarkError] = useState<string | null>(null)
  // 앱 밖 글 「관리」에서 바꾼 결과 — 표를 다시 읽은 뒤에도 남긴다(무시를 못 했으면 그 까닭까지). 새 관리 동작 · 주소 등록을 시작하면 지운다.
  const [manageNote, setManageNote] = useState<ManageNote | null>(null)
  // 「관리」 동작 뒤 표를 다시 읽으면 메뉴가 닫히며 다시 그려진다 — 같은 줄의 「관리」로(줄이 숨었으면 결과 문구로) 포커스를 돌려준다.
  const focusAfterReload = useRef<string | null>(null)
  const manageNoteRef = useRef<HTMLParagraphElement | null>(null)
  // 도구 메뉴 · 연 도구 칸(주소 등록 · 보는 법) · 목록 「더 보기」(거르기가 바뀌면 처음 묶음) · 연 글 서랍.
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolsRef = useRef<HTMLDivElement | null>(null)
  const [tool, setTool] = useState<'import' | 'howto' | null>(null)
  const [more, setMore] = useState<{ key: string; n: number }>({ key: '', n: LIST_PAGE })
  const [openKey, setOpenKey] = useState<string | null>(null)
  const drawerFrom = useRef<HTMLElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const closeDrawer = useCallback(() => {
    setOpenKey(null)
    drawerFrom.current?.focus()
  }, [])

  useEffect(() => {
    if (!toolsOpen) return
    const onDown = (e: MouseEvent) => {
      if (!toolsRef.current?.contains(e.target as Node)) setToolsOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setToolsOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [toolsOpen])

  // 서랍을 열면 닫기 단추로 포커스, Esc로 닫는다(닫으면 연 줄로 돌아간다).
  useEffect(() => {
    if (!openKey) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openKey, closeDrawer])

  useEffect(() => {
    const rowKey = focusAfterReload.current
    if (rowKey === null || !state.loaded || !state.value) return
    focusAfterReload.current = null
    const summary = [...document.querySelectorAll<HTMLElement>('summary[data-row-key]')].find((el) => el.dataset.rowKey === rowKey)
    ;(summary ?? manageNoteRef.current)?.focus()
  }, [state])

  useEffect(() => {
    let alive = true
    void loadPublishStatus().then(
      (value) => {
        if (!alive) return
        setState({ loaded: true, value, error: null })
        // 고른 브랜드 · 작성자가 새 줄에 없으면(브랜드 파일이 깨졌다 · 지웠다 · 배정이 바뀌었다) 모두로 되돌린다.
        if (value) setFilter((f) => validFilter(f, value.rows))
      },
      (err: unknown) => {
        if (alive) setState((s) => ({ ...s, loaded: true, error: err instanceof Error ? err.message : String(err) }))
      },
    )
    return () => {
      alive = false
    }
  }, [reloadKey])

  useEffect(() => {
    let alive = true
    loadIndexAuto().then(
      (status) => {
        if (alive) setAutoLoad(status ? { kind: 'ready', status } : { kind: 'off' })
      },
      (err: unknown) => {
        if (alive) setAutoLoad({ kind: 'error', error: err instanceof Error ? err.message : String(err) })
      },
    )
    return () => {
      alive = false
    }
  }, [reloadKey])

  // 네이버 자동 확인(NAVER API HUB) — 키가 있으면 오늘 할 일 줄에 단추를 보인다. 도는 동안 1.5초마다 진행을 묻고, 끝나면 표를 다시 읽는다.
  const [naver, setNaver] = useState<NaverIndexStatus | null>(null)
  const [naverError, setNaverError] = useState<string | null>(null)
  // 이 화면에서 시작한 실행만 결과 문구를 보인다(앱을 켠 뒤 다른 때 돌린 실행은 보이지 않는다).
  const [naverShowResult, setNaverShowResult] = useState(false)
  useEffect(() => {
    let alive = true
    loadNaverIndex().then(
      (s) => {
        if (alive) setNaver(s)
      },
      (err: unknown) => {
        if (alive) setNaverError(message(err))
      },
    )
    return () => {
      alive = false
    }
  }, [reloadKey])
  const naverRunning = naver?.running ?? false
  useEffect(() => {
    if (!naverRunning) return
    const timer = setInterval(() => {
      loadNaverIndex().then(
        (s) => {
          setNaver(s)
          // 끝났다 — 적은 칸을 보이게 표를 다시 읽는다.
          if (s && !s.running) setReloadKey((k) => k + 1)
        },
        (err: unknown) => setNaverError(message(err)),
      )
    }, 1500)
    return () => clearInterval(timer)
  }, [naverRunning])
  const startNaver = () => {
    setNaverError(null)
    setNaverShowResult(true)
    runNaverIndex().then(
      () => loadNaverIndex().then((s) => setNaver(s)),
      (err: unknown) => setNaverError(message(err)),
    )
  }

  const data = state.value
  const today = data?.today ?? ''
  const rows = data?.rows ?? []

  // 「AI 인용」 칸 — 올린 줄이 있는 브랜드마다 인용 이력(앱 글 · 앱 밖 글)을 읽는다. 색인 표시는 줄을 바꾸지만 읽을 브랜드는 그대로라
  // 다시 읽지 않는다(표 「다시 읽기」 때만). 읽는 중 · 못 읽음은 칸이 「읽는 중」 · 「확인 불가」로 보인다.
  const targetJson = JSON.stringify(citationTargets(rows))
  const targets = useMemo(() => JSON.parse(targetJson) as ReturnType<typeof citationTargets>, [targetJson])
  const citeKey = `${reloadKey}|${targetJson}`
  const [cite, setCite] = useState<{ key: string; by: Record<string, Partial<TenantCitationSource>> }>({ key: '', by: {} })
  useEffect(() => {
    let alive = true
    const key = `${reloadKey}|${JSON.stringify(targets)}`
    const put = (tenantId: string, part: Partial<TenantCitationSource>) => {
      if (!alive) return
      setCite((c) => {
        const by = c.key === key ? c.by : {}
        return { key, by: { ...by, [tenantId]: { ...by[tenantId], ...part } } }
      })
    }
    for (const t of targets) {
      if (t.app) {
        loadPublishedHistory(t.tenantId, CITATION_WEEKS).then(
          (value) => put(t.tenantId, { app: { state: 'ok', value } }),
          (err: unknown) => put(t.tenantId, { app: { state: 'error', error: message(err) } }),
        )
      }
      if (t.external) {
        loadExternalHistory(t.tenantId, CITATION_WEEKS).then(
          (value) => put(t.tenantId, { external: { state: 'ok', value } }),
          (err: unknown) => put(t.tenantId, { external: { state: 'error', error: message(err) } }),
        )
      }
    }
    return () => {
      alive = false
    }
  }, [targets, reloadKey])
  const citationOf = (r: PublishStatusRow): CitationCell => {
    const got = cite.key === citeKey ? cite.by[r.tenantId] : undefined
    return citationCellOf(r, got ? { app: got.app ?? { state: 'loading' }, external: got.external ?? { state: 'loading' } } : undefined)
  }
  // 거르기는 늘 지금 줄에 있는 브랜드 · 작성자로 본다(읽은 직후에도 되돌리지만, 그 사이 한 번 그리는 값도 어긋나지 않게).
  const filter = validFilter(filterState, rows)
  const patchFilter = (patch: Partial<StatusFilter>) => setFilter((f) => ({ ...validFilter(f, rows), ...patch }))
  const pickFilter = (patch: Partial<StatusFilter>) => {
    patchFilter(patch)
    setChipBefore(null)
  }

  const mark: MarkFn = (row, engine, next) => {
    if (!row.postId) return
    const cell = `${row.rowKey}|${engine}`
    setBusy(cell)
    setMarkError(null)
    saveIndexCheck(row.tenantId, row.postId, engine, next)
      .then((record) => {
        // 같은 주소의 줄 모두(다른 고객 브랜드 포함) — 다시 읽은 것과 같은 값이 된다.
        setState((s) => (s.value ? { ...s, value: { ...s.value, rows: withIndexRecord(s.value.rows, row, record) } } : s))
      })
      .catch((err: unknown) => setMarkError(`「${row.title ?? '제목 미확인'}」 ${ENGINE_NAME[engine]} 표시를 저장하지 못했습니다 — ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => setBusy((b) => (b === cell ? null : b)))
  }

  // 브랜드 · 작성자로 고른 범위 — 요약과 작성자 거르기 목록이 이 범위를 따른다(상태 거르기는 요약에 넣지 않는다).
  const inBrand = rows.filter((r) => !filter.tenantId || r.tenantId === filter.tenantId)
  const writerOptions = [...new Map(inBrand.map((r) => [writerFilterValue(r), writerLabel(r)])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'ko'))
  const scope = inBrand.filter((r) => !filter.writer || writerFilterValue(r) === filter.writer)
  const sum = summarizeStatus(scope, today)
  const citeMatches = (r: PublishStatusRow) => citationFilterMatches(filter.citation, citationOf(r).kind)
  const shown = filterRows(rows, filter, today, citeMatches)
  // AI 인용 거르기를 켰는데 아직 이력을 읽는 줄이 있다 — 빈 표를 「맞는 글 없음」으로 말하지 않고, 덜 찬 표에는 그렇다고 밝힌다.
  const citeLoading = filter.citation !== '' && filterRows(rows, { ...filter, citation: '' }, today).some((r) => citationOf(r).kind === 'loading')
  const sameUrl = sameUrlBrands(rows)
  const empty = data ? emptyStateOf(data) : null

  // 색인 자동 확인 — 키 · 연결 설정이 맞을 때만 머리 단추 · 구글 자동 문장 · 칸 아래 시도 안내를 보인다(웹 · 키 없음이면 지금처럼 직접만).
  const autoStatus = autoLoad.kind === 'ready' ? autoLoad.status : null
  const autoOn = Boolean(autoStatus?.configured && !autoStatus.configError)
  const autoRunning = autoStatus?.running ?? null
  const attemptsByKey = autoStatus?.attemptsByKey ?? {}
  const autoCount = autoOn && data ? estimateAutoTargets(rows, today, attemptsByKey) : 0
  // 머리 단추 — 계획을 받기 전에는 화면 어림, 받은 뒤에는 계획의 검색 수(볼 글은 있는데 몫 · 바닥 · 계정 때문에 검색하지 않으면 그렇게).
  const headCount = autoPlan ? autoPlan.searches : autoCount
  const headLabel = autoRunning
    ? `확인하는 중… ${autoRunning.done}/${autoRunning.total}`
    : autoPlan && autoPlan.searches <= 0 && autoPlan.candidates > 0
      ? `구글 자동 확인(${autoPlan.candidates}편 · 지금은 검색 안 함)`
      : headCount > 0
        ? `구글 자동 확인(${headCount}편)`
        : '구글 자동 확인(오늘 볼 글 없음)'
  const googleAuto = (r: PublishStatusRow): AutoCellExtra => {
    const attempts = r.key ? attemptsByKey[r.key] : undefined
    return { notes: autoCellNotes(r, today, attempts, autoOn), history: autoAttemptsText(attempts) }
  }
  const openAuto = () => {
    setAutoOpen(true)
    document.getElementById('iap-toggle')?.focus()
  }

  // CSV 끝에 「네이버/구글 확인 방법」(직접 · 자동) 두 열 — 자동 「아직」을 사람이 본 「아직」과 가른다(D9 A).
  // 「다시 볼 날」 뒤에 「AI 인용」(확인 방법 두 열은 끝 그대로) — 이력을 읽는 중인 줄은 빈칸.
  const exportCsv = () =>
    downloadCsv(safeFileName(publishStatusFileName(today)), publishStatusCsv(shown, today, { checkMethods: true, citation: (r) => citationOf(r).csv }))

  // 오늘 할 일 — 다시 볼 글을 오늘 차례 · 밀림 · 14일 지남으로 나눈다(누르면 그 단계만 목록에).
  const dueSum = summarizeDue(scope, today)
  const pickDue = (stage: DueStage | 'all') => {
    if (stage === 'all') patchFilter({ dueOnly: !(filter.dueOnly && !filter.dueStage), dueStage: '' })
    else patchFilter(filter.dueStage === stage ? { dueStage: '', dueOnly: false } : { dueStage: stage, dueOnly: true })
  }

  // 네이버 자동 확인 대상 — 모든 브랜드에서 오늘 네이버 차례인 주소(서버 planNaverTargets와 같은 셈, 제목 없는 글은 서버가 뺀다).
  const naverDue = new Set(
    rows
      .filter((r) => r.kind === 'posted' && !r.removed && r.key && r.postId && recheckOf(r.recheckFrom === undefined ? r.publishedOn : r.recheckFrom, r.naver, today).kind === 'due')
      .map((r) => r.key),
  ).size
  const naverRun = naver?.run ?? null
  const naverLabel = naverRunning && naverRun ? `네이버 확인하는 중… ${naverRun.done}/${naverRun.total}` : `네이버 자동 확인(${naverDue}편)`

  // 브랜드 표(2026-12-08) — 카드 대신 브랜드 한 줄씩. 브랜드가 늘어도 줄만 는다. 맨 위 「전체」 줄은 모든 브랜드를 같은 주소 한 번으로 센다.
  const cards = brandCards(rows, data?.writers ?? [])
  const colorOf = (tenantId: string) => BRAND_COLORS[Math.max(0, cards.findIndex((c) => c.tenantId === tenantId)) % BRAND_COLORS.length]!
  const statsOf = (rs: PublishStatusRow[]) => {
    const pages = livePages(rs)
    const cs = summarizeCitation(rs, citationOf)
    return {
      sum: summarizeStatus(rs, today),
      naverChecked: pages.filter((same) => same.some((r) => r.naver !== null)).length,
      googleChecked: pages.filter((same) => same.some((r) => r.google !== null)).length,
      cite: cs.loading ? null : cs,
      pending: cs.loading ? null : pages.filter((same) => same.some((r) => citationFilterMatches('pending', citationOf(r).kind))).length,
    }
  }
  const allStats = statsOf(rows)
  const citeLoadingAll = allStats.cite === null
  const brandTable = [
    { tenantId: '', brand: '전체', color: null as string | null, assigned: 0, assignedPosted: 0, stats: allStats },
    ...cards.map((c) => ({ tenantId: c.tenantId, brand: c.brand, color: colorOf(c.tenantId), assigned: c.assigned, assignedPosted: c.assignedPosted, stats: statsOf(rows.filter((r) => r.tenantId === c.tenantId)) })),
  ]
  const naverNote = rows.some((r) => r.naver?.source === 'auto') ? '노출됨인 글(자동 확인 포함)' : '노출됨으로 표시한 글'
  const googleNote = autoOn || rows.some((r) => r.google?.source === 'auto') ? '색인됨인 글(자동 확인 포함)' : '색인됨으로 표시한 글'
  const pickBrand = (tenantId: string) => pickFilter({ tenantId, writer: '' })

  // 작성자별 진행 — 브랜드를 골랐을 때 그 브랜드 작성자만(배정이 없는 브랜드는 앱 밖 글 수만).
  const grid = writerGrid(data?.writers ?? [], cards.map((c) => c.tenantId))
  const externalOf = (tenantId: string) => {
    const ext = rows.filter((r) => r.tenantId === tenantId && r.origin === 'external' && r.kind === 'posted' && !r.removed)
    const cited = citeLoadingAll ? null : ext.filter((r) => ['repeated', 'once'].includes(citationOf(r).kind)).length
    return { n: ext.length, cited }
  }
  const selCard = filter.tenantId ? (cards.find((c) => c.tenantId === filter.tenantId) ?? null) : null
  const selWriters = selCard ? grid.keys.map((k) => grid.cell(selCard.tenantId, k)).filter((w): w is NonNullable<typeof w> => w !== null) : []
  const selExternal = selCard ? externalOf(selCard.tenantId) : null
  const writerHint = !selCard
    ? '브랜드를 고르면 그 브랜드 작성자만 보여요'
    : selWriters.length === 0
      ? '배정 없이 올리는 브랜드'
      : `${selCard.brand} · ${selWriters.length}명 · 올림 ${selWriters.reduce((n, w) => n + w.posted, 0)}/${selWriters.reduce((n, w) => n + w.assigned, 0)}`
  const toggleWriter = (tenantId: string, writer: string) => {
    const next = toggleWriterChip(filter, { tenantId, writer }, chipBefore)
    setFilter(next.filter)
    setChipBefore(next.before)
  }

  // 올린 시기 — 보름 묶음마다 브랜드별로 쌓는다(고른 브랜드가 있으면 그 브랜드만). 숫자는 같은 주소를 한 번으로 센 합.
  const pageCited = (same: readonly PublishStatusRow[]): boolean | null => {
    const kinds = same.map((r) => citationOf(r).kind)
    if (kinds.includes('repeated') || kinds.includes('once')) return true
    return kinds.includes('loading') ? null : false
  }
  const timeline = publishTimeline(scope, pageCited)
  const tlBrands = cards.filter((c) => !filter.tenantId || c.tenantId === filter.tenantId)
  const tlByBrand = new Map(tlBrands.map((c) => [c.tenantId, new Map(publishTimeline(scope.filter((r) => r.tenantId === c.tenantId), () => false).bars.map((b) => [b.period, b.posted]))]))
  const segOf = (period: string) => tlBrands.map((c) => ({ c, n: tlByBrand.get(c.tenantId)?.get(period) ?? 0 })).filter((x) => x.n > 0)
  const timelineMax = Math.max(1, ...timeline.bars.map((b) => segOf(b.period).reduce((n, x) => n + x.n, 0)))

  const filtered =
    Boolean(filter.tenantId || filter.writer || filter.naver || filter.google || filter.citation || filter.dueOnly || filter.dueStage || filter.period) ||
    !filter.showUnposted ||
    filter.showRemoved
  const clearFilter = () => {
    setFilter(DEFAULT_FILTER)
    setChipBefore(null)
  }

  // 글 목록 — 할 일 먼저 · 최근 올린 순으로 한 줄씩, LIST_PAGE편씩 보인다(거르기를 바꾸면 처음 묶음으로).
  const ordered = sortForList(shown, today)
  const listKey = JSON.stringify(filter)
  const limit = more.key === listKey ? more.n : LIST_PAGE
  const visible = ordered.slice(0, limit)
  const openRow = openKey ? (rows.find((r) => r.rowKey === openKey) ?? null) : null
  const openDrawer = (r: PublishStatusRow, from: HTMLElement) => {
    drawerFrom.current = from
    setOpenKey(r.rowKey)
  }

  // 도구 — 가끔 쓰는 일(네이버 자동 확인 · 주소 한꺼번에 등록 · CSV · 보는 법)을 단추 하나에 모은다. 메뉴는 늘 그려 두고 숨긴다.
  const showTool = (next: 'import' | 'howto') => {
    setToolsOpen(false)
    setTool(next)
    if (next === 'import') {
      setTimeout(() => {
        const panel = document.querySelector<HTMLDetailsElement>('.ps-toolpanel .pi-panel')
        if (panel) panel.open = true
        panel?.querySelector('summary')?.focus()
      }, 0)
    }
  }

  return (
    <>
      <header className="page-head">
        <div className="page-title">
          <p className="page-eyebrow">전체 브랜드{today ? ` · ${today}` : ''}</p>
          <h1>발행 현황</h1>
        </div>
        <div className="page-actions">
          {/* 누르면 패널을 펼치고 포커스를 옮기기만 한다(접지 않는다) — 펼침 단추가 아니라 aria-expanded는 패널 머리에만 둔다. */}
          {autoOn && (
            <button type="button" className="btn" aria-controls="iap-body" disabled={!autoRunning && headCount === 0} onClick={openAuto}>
              {headLabel}
            </button>
          )}
          <div className="ps-tools-menu" ref={toolsRef}>
            <button type="button" className="btn" aria-haspopup="menu" aria-expanded={toolsOpen} aria-controls="ps-tools-list" onClick={() => setToolsOpen((o) => !o)}>
              도구 ▾
            </button>
            <div className="ps-menu" id="ps-tools-list" role="menu" hidden={!toolsOpen}>
              {naver?.configured && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={naverRunning || naverDue === 0}
                  onClick={() => {
                    setToolsOpen(false)
                    startNaver()
                  }}
                >
                  <b>{naverLabel}</b>
                  <span>네이버 검색으로 노출 여부를 대신 확인해요</span>
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => showTool('import')}>
                <b>주소 한꺼번에 등록</b>
                <span>작성자가 보낸 글 주소를 앱 글과 맞춰 올린 글로 적어요</span>
              </button>
              {/* AI 인용 거르기를 켠 채 이력을 읽는 중이면 아직 목록에 들지 않은 글이 빠진 파일이 된다 — 다 읽은 뒤 받는다. */}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setToolsOpen(false)
                  exportCsv()
                }}
                disabled={!data || shown.length === 0 || citeLoading}
                title={citeLoading ? 'AI 인용 이력을 다 읽은 뒤 받을 수 있습니다' : undefined}
              >
                <b>CSV로 받기</b>
                <span>지금 거른 목록 그대로</span>
              </button>
              <button type="button" role="menuitem" onClick={() => showTool('howto')}>
                <b>이 화면 보는 법</b>
                <span>숫자 · 점 표시 뜻, 다시 볼 날</span>
              </button>
            </div>
          </div>
          <button type="button" className="btn" onClick={reload}>
            다시 읽기
          </button>
        </div>
      </header>
      {/* 풀이 — 「도구 → 이 화면 보는 법」으로 연다. */}
      <div className="ps-howto" hidden={tool !== 'howto'}>
        {autoOn ? (
          <p className="page-lead">
            고객 브랜드에 올린 글을 한 화면에서 봅니다. 네이버는 직접 검색해 확인합니다 — 글 줄을 눌러 연 칸에서 「네이버에서 확인」으로 검색 창을 연 뒤 본
            결과대로 「노출됨」 또는 「아직」을 누르세요. 구글은 14일째 차례에 「구글 자동 확인」으로 앱이 대신 검색할 수 있고(검색 한 번마다 SerpAPI 사용량이
            듭니다), 「구글에서 확인」으로 직접 보고 눌러도 됩니다. 누르지 않은 글은 「미확인」입니다. 올린 뒤 3 · 7 · 14일째에 다시 봅니다. 「앱 밖 글」은 앱에서
            만들지 않은 글입니다 — 작성자 진행 · 점수 · 보고서에는 넣지 않고, 다시 볼 날은 추적을 시작한 날부터 셉니다.
          </p>
        ) : (
          <p className="page-lead">
            고객 브랜드에 올린 글을 한 화면에서 봅니다. 네이버 · 구글은 지금 직접 검색해 확인합니다 — 글 줄을 눌러 연 칸에서 「네이버에서 확인」 · 「구글에서
            확인」으로 검색 창을 연 뒤 본 결과대로 「노출됨 · 색인됨」 또는 「아직」을 누르세요. 누르지 않은 글은 「미확인」입니다. 올린 뒤 3 · 7 · 14일째에 다시
            봅니다. 「앱 밖 글」은 앱에서 만들지 않은 글입니다 — 작성자 진행 · 점수 · 보고서에는 넣지 않고, 다시 볼 날은 추적을 시작한 날부터 셉니다.
          </p>
        )}
        <button type="button" className="ghost" onClick={() => setTool(null)}>
          닫기
        </button>
      </div>
      <IndexAutoPanel load={autoLoad} open={autoOpen} onOpenChange={setAutoOpen} onStatus={setAutoStatus} onRunEnd={reload} onRetry={reload} onPlan={setAutoPlan} />
      {/* 작성자들이 보낸 주소를 한꺼번에 적는다 — 「도구 → 주소 한꺼번에 등록」으로 연다. 숨겨도 그려 두어 적던 내용이 남는다. */}
      <div className="ps-toolpanel" hidden={tool !== 'import'}>
        <PostImportPanel
          today={today || todayKst()}
          brands={data?.brands ?? []}
          onRegistered={() => {
            // 등록으로 표가 바뀌었다 — 앞선 「관리」 결과 문구는 지금 상태와 어긋날 수 있어 지운다.
            setManageNote(null)
            setReloadKey((k) => k + 1)
          }}
        />
        <button type="button" className="ghost" onClick={() => setTool(null)}>
          주소 등록 닫기
        </button>
      </div>

      {!state.loaded && <p className="muted">발행 현황을 불러오는 중…</p>}
      {state.error && (
        <p className="error" role="alert">
          {state.error}{' '}
          <button type="button" className="ghost" onClick={() => setReloadKey((k) => k + 1)}>
            다시 시도
          </button>
        </p>
      )}
      {state.loaded && !state.error && data === null && (
        <p className="muted">발행 현황은 데스크톱 앱에서 볼 수 있습니다(웹에는 이 기능이 없습니다).</p>
      )}

      {data && (
        <>
          {data.issues.length > 0 && (
            <div className="error" role="alert">
              {data.issues.map((i) => (
                <p key={`${i.tenantId}|${i.error}`} className="ps-issue">
                  <b>{i.brand}</b> — {i.error}
                  {!rows.some((r) => r.tenantId === i.tenantId) && ' 이 브랜드의 줄은 표에 보이지 않습니다.'}
                </p>
              ))}
            </div>
          )}
          {markError && (
            <p className="error" role="alert">
              {markError}
            </p>
          )}
          {manageNote &&
            (manageNote.alert ? (
              <p className="error" role="alert" tabIndex={-1} ref={manageNoteRef}>
                {manageNote.text}
              </p>
            ) : (
              <p className="pi-note" role="status" tabIndex={-1} ref={manageNoteRef}>
                {manageNote.text}
              </p>
            ))}
          {naverError && (
            <p className="error" role="alert">
              네이버 자동 확인: {naverError}
            </p>
          )}
          {naverShowResult && naverRun && naverRun.endedAt && (
            <p className={naverRun.stoppedBy ? 'error' : 'pi-note'} role={naverRun.stoppedBy ? 'alert' : 'status'}>
              네이버 자동 확인 {naverRun.stoppedBy ? '멈춤' : '끝'} — 노출됨 {naverRun.shown} · 아직 {naverRun.notYet}
              {naverRun.skipped > 0 && ` · 건너뜀 ${naverRun.skipped}`}
              {naverRun.unknown > 0 && ` · 못 가림 ${naverRun.unknown}`}
              {naverRun.untitled > 0 && ` · 제목 몰라 직접 볼 글 ${naverRun.untitled}`}
              {naverRun.stoppedBy && ` · ${naverRun.stoppedBy}`}
              {naverRun.notYet > 0 && ' (「아직 · 자동」은 확정이 아니에요 — 다음 다시 볼 날에 또 찾아요)'}
            </p>
          )}

          {empty === 'issues' ? (
            <p className="muted">파일을 읽지 못한 브랜드가 있어 보일 줄이 없습니다. 위 오류의 파일을 고친 뒤 「다시 읽기」를 누르세요.</p>
          ) : empty === 'empty' ? (
            <p className="muted">
              아직 올린 글도 작성자 배정도 없습니다. <Link to="/content-library">콘텐츠 보관함</Link>에서 올린 주소를 적으면 여기에 모입니다.
            </p>
          ) : (
            <>
              {/* 브랜드 표 — 줄의 브랜드 이름을 누르면 아래 전체가 그 브랜드로 걸러진다. */}
              <section className="ps-summary ps-bt" aria-label="브랜드별 요약">
                <div className="table-wrap">
                  <table className="ps-bt-table">
                    <thead>
                      <tr>
                        <th scope="col">브랜드</th>
                        <th scope="col">올린 글</th>
                        <th scope="col">배정</th>
                        <th scope="col" title={naverNote}>
                          네이버 노출
                        </th>
                        <th scope="col" title={googleNote}>
                          구글 색인
                        </th>
                        <th scope="col" title="측정한 AI 답변이 글 주소를 출처로 단 글 — 구글 색인과는 다릅니다">
                          AI 인용
                        </th>
                        <th scope="col" title="오늘 다시 볼 글(오늘 차례 · 밀린 확인 · 14일 지남)">
                          할 일
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {brandTable.map((b) => {
                        const on = filter.tenantId === b.tenantId
                        const st = b.stats
                        return (
                          <tr key={b.tenantId || 'all'} className={`${b.tenantId ? '' : 'ps-bt-total'}${on ? ' on' : ''}`}>
                            <th scope="row">
                              <button type="button" className="ps-bt-name" aria-pressed={on} onClick={() => pickBrand(b.tenantId)}>
                                {b.color && <span className="ps-bdot" style={{ background: b.color }} aria-hidden="true" />}
                                {b.brand}
                              </button>
                            </th>
                            <td>
                              <span className="ps-bt-num">{st.sum.posted}</span>
                              {st.sum.external > 0 && (
                                <span className="ps-bt-sub">
                                  앱 {st.sum.app} · 밖 {st.sum.external}
                                </span>
                              )}
                            </td>
                            <td>
                              {!b.tenantId ? null : b.assigned > 0 ? (
                                <span className="ps-bt-num">
                                  {b.assignedPosted}/{b.assigned}
                                </span>
                              ) : (
                                <span className="muted">배정 없음</span>
                              )}
                            </td>
                            <RatioCell shown={st.sum.naverShown} checked={st.naverChecked} />
                            <RatioCell shown={st.sum.googleShown} checked={st.googleChecked} />
                            <td>
                              {st.cite === null ? (
                                <span className="muted">…</span>
                              ) : st.cite.posts > 0 && st.cite.unknown === st.cite.posts ? (
                                <span className="muted">확인 불가</span>
                              ) : (
                                <span className="ps-bt-num">{st.cite.cited}</span>
                              )}
                              {st.pending !== null && st.pending > 0 && <span className="ps-bt-sub">판단 전 {st.pending}</span>}
                            </td>
                            <td>
                              <span className={`ps-bt-todo${st.sum.due === 0 ? ' zero' : ''}`}>{st.sum.due}</span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="ps-bt-note">
                  네이버 — {naverNote} · 구글 — {googleNote} · 「/ n」은 한 번이라도 확인한 글 · 같은 주소는 한 번만 셉니다
                </p>
              </section>

              {/* 브랜드 고르기 — 위에 붙어 따라온다. 할 일 · 목록 · 작성자 · 올린 시기가 모두 이 브랜드를 따른다. */}
              <nav className="ps-tabs" aria-label="브랜드 고르기">
                {brandTable.map((b) => (
                  <button key={b.tenantId || 'all'} type="button" className="ps-tab" aria-pressed={filter.tenantId === b.tenantId} onClick={() => pickBrand(b.tenantId)}>
                    {b.color && <span className="ps-bdot" style={{ background: b.color }} aria-hidden="true" />}
                    {b.brand}
                    <span className="ps-tab-n">{b.stats.sum.posted}</span>
                  </button>
                ))}
              </nav>

              {/* 오늘 할 일 — 다시 볼 글을 세 단계로. 누르면 그 단계만 목록에 남는다. */}
              <section className="ps-todo" aria-label="오늘 할 일">
                <span className="ps-todo-head">할 일</span>
                {sum.due === 0 ? (
                  <span className="muted">오늘 다시 볼 글이 없습니다.</span>
                ) : (
                  <>
                    {DUE_STAGES.map(({ stage, label, title }) => (
                      <button
                        key={stage}
                        type="button"
                        className={`ps-todo-item ps-todo-${stage}${filter.dueStage === stage ? ' on' : ''}`}
                        aria-pressed={filter.dueStage === stage}
                        title={title}
                        disabled={dueSum[stage] === 0}
                        onClick={() => pickDue(stage)}
                      >
                        {label} <b>{dueSum[stage]}</b>
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`ps-todo-item${filter.dueOnly && !filter.dueStage ? ' on' : ''}`}
                      aria-pressed={filter.dueOnly && !filter.dueStage}
                      onClick={() => pickDue('all')}
                    >
                      모두 <b>{sum.due}</b>
                    </button>
                  </>
                )}
                <span className="ps-todo-sort">할 일 먼저 · 최근 올린 순</span>
              </section>

              <div className="ps-tools">
                <label className="ps-field">
                  <span>작성자</span>
                  <select value={filter.writer} onChange={(e) => pickFilter({ writer: e.target.value })}>
                    <option value="">모든 작성자</option>
                    {writerOptions.map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
                {(['naver', 'google'] as const).map((engine) => (
                  <label key={engine} className="ps-field">
                    <span>{engine === 'naver' ? '네이버 노출' : '구글 색인'}</span>
                    <select
                      value={filter[engine]}
                      onChange={(e) => {
                        const value = e.target.value as StateFilter
                        patchFilter(engine === 'naver' ? { naver: value } : { google: value })
                      }}
                    >
                      <option value="">전체</option>
                      <option value="shown">{SHOWN_WORD[engine]}</option>
                      <option value="not-yet">아직</option>
                      <option value="unknown">미확인</option>
                    </select>
                  </label>
                ))}
                <label className="ps-field">
                  <span>AI 인용</span>
                  <select value={filter.citation} onChange={(e) => patchFilter({ citation: e.target.value as CitationFilter })}>
                    {CITATION_FILTER_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ps-toggle">
                  <input type="checkbox" checked={filter.showUnposted} onChange={(e) => patchFilter({ showUnposted: e.target.checked })} />
                  아직 안 올린 글
                </label>
                <label className="ps-toggle">
                  <input type="checkbox" checked={filter.showRemoved} onChange={(e) => patchFilter({ showRemoved: e.target.checked })} />
                  내린 · 뺀 글
                </label>
                {filtered && (
                  <button type="button" className="ghost ps-clear-filter" onClick={clearFilter}>
                    거르기 모두 풀기
                  </button>
                )}
              </div>

              {/* 점 범례 — 목록 위에 늘 보인다(베이지 「아직」과 빈 점 「미확인」을 헷갈리지 않게). */}
              <p className="ps-legend" aria-label="목록 점 표시 뜻">
                <span className="ps-legend-item">
                  <span className="ps-d on" aria-hidden="true">
                    <i />
                  </span>
                  노출 · 색인 · 인용됨
                </span>
                <span className="ps-legend-item">
                  <span className="ps-d no" aria-hidden="true">
                    <i />
                  </span>
                  확인했지만 아직 안 나옴
                </span>
                <span className="ps-legend-item">
                  <span className="ps-d" aria-hidden="true">
                    <i />
                  </span>
                  아직 확인 안 함 · 인용 없음
                </span>
              </p>
              {citeLoading && shown.length > 0 && (
                <p className="muted" role="status">
                  AI 인용 이력을 읽는 중이라 아직 목록에 들지 않은 글이 있습니다.
                </p>
              )}
              {shown.length === 0 ? (
                <p className="muted" role="status">
                  {citeLoading ? 'AI 인용 이력을 읽는 중입니다…' : '고른 조건에 맞는 글이 없습니다.'}
                </p>
              ) : (
                <div className="table-wrap ps-table-wrap">
                  <table className="ps-table ps-list">
                    <thead>
                      <tr>
                        <th scope="col">올린 날</th>
                        <th scope="col">제목</th>
                        {!filter.tenantId && <th scope="col">브랜드</th>}
                        <th scope="col">플랫폼</th>
                        <th scope="col" title="네이버 노출 · 구글 색인 · AI 인용">
                          네 · 구 · AI
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((r) => {
                        const stage = dueStageOf(r, today)
                        const cite = citationOf(r)
                        return (
                          <tr
                            key={r.rowKey}
                            data-row-key={r.rowKey}
                            data-url={r.url ?? undefined}
                            className={`${r.removed ? 'ps-removed' : r.kind === 'unposted' ? 'ps-unposted' : ''}${openKey === r.rowKey ? ' open' : ''}`}
                            onClick={(e) => openDrawer(r, e.currentTarget.querySelector<HTMLElement>('.ps-row-open') ?? e.currentTarget)}
                          >
                            <td className="mono ps-list-day">{r.kind === 'unposted' ? '—' : r.publishedOn ? monthDay(r.publishedOn) : '모름'}</td>
                            <td className="ps-list-title">
                              <button
                                type="button"
                                className="ps-row-open"
                                title={r.title ?? undefined}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  openDrawer(r, e.currentTarget)
                                }}
                              >
                                {r.title ?? <span className="muted">제목 미확인</span>}
                              </button>
                              {stage && <span className={`ps-flag ps-flag-${stage}`}>{DUE_STAGES.find((d) => d.stage === stage)?.label}</span>}
                              {r.origin === 'external' && <span className="chip info ps-tag">앱 밖</span>}
                              {r.kind === 'unposted' && <span className="chip ps-tag">{unpostedLabel(r)}</span>}
                              {r.removed && <span className="chip ps-tag">{recheckCell(r, today)}</span>}
                            </td>
                            {!filter.tenantId && (
                              <td className="ps-nowrap">
                                <span className="ps-bdot" style={{ background: colorOf(r.tenantId) }} aria-hidden="true" />
                                {r.brand}
                              </td>
                            )}
                            <td className="ps-nowrap">{r.platform?.label ?? '—'}</td>
                            <td className="ps-nowrap">
                              {r.kind === 'unposted' ? (
                                <span className="muted">—</span>
                              ) : (
                                <span
                                  className="ps-dots"
                                  aria-label={`네이버 ${indexStateLabel('naver', r.naver)} · 구글 ${indexStateLabel('google', r.google)} · AI 인용 ${cite.label}`}
                                >
                                  <Dot state={dotOf(r.naver)} label="네" />
                                  <Dot state={dotOf(r.google)} label="구" />
                                  <Dot state={cite.kind === 'repeated' || cite.kind === 'once' ? 'on' : cite.kind === 'loading' ? 'wait' : ''} label="AI" />
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {ordered.length > visible.length && (
                    <button type="button" className="ps-more" onClick={() => setMore({ key: listKey, n: limit + LIST_PAGE })}>
                      {Math.min(LIST_PAGE, ordered.length - visible.length)}편 더 보기 <span className="muted">({visible.length}/{ordered.length})</span>
                    </button>
                  )}
                </div>
              )}

              {/* 작성자별 진행 — 브랜드를 골랐을 때만 칸이 나온다. 칸을 누르면 그 작성자 글로 거른다. */}
              <details className="ps-fold">
                <summary>
                  작성자별 진행 <span className="ps-fold-hint">{writerHint}</span>
                </summary>
                <div className="ps-fold-body">
                  {!selCard ? (
                    <p className="muted">위에서 브랜드를 고르세요.</p>
                  ) : (
                    <>
                      {selWriters.length === 0 && <p className="muted">{selCard.brand}는 작성자 배정 없이 올리는 브랜드예요.</p>}
                      <div className="ps-writers">
                        {selWriters.map((w) => {
                          const value = `${w.key}\n${w.name}`
                          const on = filter.writer === value && filter.tenantId === selCard.tenantId
                          const cls = w.posted >= w.assigned ? 'done' : w.posted === 0 ? 'zero' : 'part'
                          return (
                            <button
                              key={w.key}
                              type="button"
                              className={`ps-grid-cell ps-writer ${cls}${on ? ' on' : ''}`}
                              aria-pressed={on}
                              aria-label={`${selCard.brand} ${w.key} · ${w.name} — 배정 ${w.assigned}편 중 ${w.posted}편 올림`}
                              title={`${w.key} · ${w.name} — 배정 ${w.assigned}편 중 ${w.posted}편 올림${w.unsure ? ` · ${w.unsure}편은 올렸는지 미확인(글을 쓴 질문지 판을 모름)` : ''}`}
                              onClick={() => toggleWriter(selCard.tenantId, value)}
                            >
                              <span className="ps-writer-key">{w.key}</span>
                              {w.posted}/{w.assigned}
                              {w.unsure ? '?' : ''}
                            </button>
                          )
                        })}
                        {selExternal && selExternal.n > 0 && (
                          <button
                            type="button"
                            className={`ps-grid-cell ps-writer ext${filter.writer === 'external' ? ' on' : ''}`}
                            aria-pressed={filter.writer === 'external'}
                            title={`앱에서 만들지 않은 글 ${selExternal.n}편(배정 없음)${selExternal.cited === null ? '' : ` · AI 인용 ${selExternal.cited}편`}`}
                            onClick={() => toggleWriter(selCard.tenantId, 'external')}
                          >
                            <span className="ps-writer-key">앱 밖</span>
                            {selExternal.n}편
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </details>

              {/* 올린 시기 — 보름 묶음마다 브랜드별로 쌓은 막대. 누르면 그 묶음으로 거른다. */}
              {timeline.bars.length > 0 && (
                <details className="ps-fold">
                  <summary>
                    올린 시기 <span className="ps-fold-hint">보름 단위 · 브랜드별 쌓기</span>
                  </summary>
                  <div className="ps-fold-body">
                    <div className="ps-tl">
                      {timeline.bars.map((b) => {
                        const on = filter.period === b.period
                        const segs = segOf(b.period)
                        return (
                          <button
                            key={b.period}
                            type="button"
                            className={`ps-tl-col${on ? ' on' : ''}`}
                            aria-pressed={on}
                            aria-label={`${b.label} 올린 글 ${b.posted}편${b.cited === null ? '' : ` · AI 인용 ${b.cited}편`} — ${segs.map((x) => `${x.c.brand} ${x.n}`).join(', ')}`}
                            onClick={() => patchFilter({ period: on ? '' : b.period })}
                          >
                            <span className="ps-tl-n">
                              {b.posted}
                              <span className="ps-tl-cite">{b.cited === null ? ' · …' : b.cited > 0 ? ` · 인용 ${b.cited}` : ''}</span>
                            </span>
                            <span className="ps-tl-stack">
                              {segs.map((x) => (
                                <span
                                  key={x.c.tenantId}
                                  className="ps-tl-seg"
                                  title={`${x.c.brand} ${x.n}편`}
                                  style={{ height: `${Math.max(3, Math.round((x.n / timelineMax) * TIMELINE_BAR_PX))}px`, background: colorOf(x.c.tenantId) }}
                                />
                              ))}
                            </span>
                            <span className="ps-tl-label">{b.label}</span>
                          </button>
                        )
                      })}
                    </div>
                    <p className="ps-panel-note">
                      {tlBrands.map((c) => (
                        <span key={c.tenantId} className="ps-tl-legend">
                          <span className="ps-bdot" style={{ background: colorOf(c.tenantId) }} aria-hidden="true" />
                          {c.brand}
                        </span>
                      ))}
                      {tlBrands.length > 1 && ' · 숫자는 같은 주소를 한 번으로 센 합(두 브랜드에 적힌 글은 막대 조각이 양쪽에 있어요)'}
                      {timeline.undated > 0 && ` · 올린 날 모름 ${timeline.undated}편 빠짐`}
                    </p>
                  </div>
                </details>
              )}
            </>
          )}

          {/* 글 자세히 — 목록 줄을 누르면 오른쪽에서 열린다. 확인 표시 · 고쳤어요 · 관리는 여기서 한다. */}
          {openRow && (
            <>
              <div className="ps-scrim" aria-hidden="true" onClick={closeDrawer} />
              <aside className="ps-drawer" aria-labelledby="ps-drawer-title">
                <button type="button" className="ps-drawer-x" ref={closeRef} aria-label="글 자세히 닫기" onClick={closeDrawer}>
                  ×
                </button>
                <p className="ps-drawer-meta">
                  <span className="ps-bdot" style={{ background: colorOf(openRow.tenantId) }} aria-hidden="true" />
                  {openRow.brand} · {openRow.platform?.label ?? '플랫폼 모름'} ·{' '}
                  <span title={openRow.writerUnknown ? WRITER_UNKNOWN_NOTE[openRow.writerUnknown] : undefined}>{writerLabel(openRow)}</span>
                </p>
                <h2 id="ps-drawer-title">{openRow.title ?? '제목 미확인'}</h2>
                <p className="ps-drawer-tags">
                  {openRow.origin === 'external' && (
                    <span className="chip info ps-tag" title="앱에서 만들지 않은 글 — 작성자 진행 · 점수 · 보고서에 넣지 않습니다">
                      앱 밖 글
                    </span>
                  )}
                  {openRow.kind === 'unposted' && <span className="chip ps-tag">{unpostedLabel(openRow)}</span>}
                  {openRow.removed && <span className="chip ps-tag">{recheckCell(openRow, today)}</span>}
                </p>
                <dl className="ps-drawer-dl">
                  <dt>주소</dt>
                  <dd className="ps-url">
                    {openRow.url ? (
                      <a href={openRow.url} target="_blank" rel="noreferrer" title={openRow.url}>
                        {shortUrl(openRow.url)}
                      </a>
                    ) : (
                      '—'
                    )}
                    {openRow.key && !openRow.removed && sameUrl.has(openRow.key) && (
                      <span className="ps-date">같은 주소: {sameUrl.get(openRow.key)!.filter((b) => b !== openRow.brand).join(', ')}</span>
                    )}
                  </dd>
                  <dt>발행일</dt>
                  <dd className="mono">{openRow.kind === 'unposted' ? '—' : (openRow.publishedOn ?? '모름')}</dd>
                  <dt>네이버 노출</dt>
                  <dd>
                    <IndexBody row={openRow} engine="naver" busy={busy === `${openRow.rowKey}|naver`} onMark={mark} />
                  </dd>
                  <dt>구글 색인</dt>
                  <dd>
                    <IndexBody row={openRow} engine="google" busy={busy === `${openRow.rowKey}|google`} onMark={mark} auto={googleAuto(openRow)} />
                  </dd>
                  <dt title="측정한 AI 답변이 이 글 주소를 출처로 달았는지 — 측정마다 셉니다. 구글 색인(검색엔진이 글을 아는가)과는 다릅니다.">AI 인용</dt>
                  <dd>
                    <CitationBody cell={citationOf(openRow)} />
                  </dd>
                  <dt>다시 볼 날</dt>
                  <dd>
                    <RecheckBody row={openRow} today={today} />
                  </dd>
                </dl>
                {openRow.origin === 'external' && (
                  <ExternalManage
                    key={`${openRow.rowKey}|${openRow.publishedOn ?? ''}|${openRow.removed?.reason ?? ''}`}
                    row={openRow}
                    rows={rows}
                    brands={data.brands ?? []}
                    today={today}
                    onStart={() => setManageNote(null)}
                    onChanged={(note) => {
                      setManageNote(note)
                      focusAfterReload.current = openRow.rowKey
                      setReloadKey((k) => k + 1)
                    }}
                  />
                )}
              </aside>
            </>
          )}
        </>
      )}
    </>
  )
}
