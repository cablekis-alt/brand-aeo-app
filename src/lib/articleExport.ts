/**
 * 글 만들기 「PC로 내보내기」 — 고른 글을 PC에서 고칠 폴더 하나로 만든다(2026-12-15 결정: .html · 올린 주소만 앱에 등록).
 *
 * 글마다 .html 하나 — 「홈페이지용 .html」과 같은 문서(사진 · 글 끝 · JSON-LD)인데, 남은 빈칸은 지우지 않고 그 자리에 「[확인 필요: …]」로
 * 남긴다(PC에서 채운다). Word로 열어 고쳐 그대로 저장하거나, 브라우저로 열어 서식째 복사해 블로그에 붙인다. 고친 본문은 앱에 다시
 * 넣지 않는다 — 올린 뒤 주소만 앱에 등록해 인용을 추적한다.
 *
 * 파일 이름은 「<번호>-<제목>.html」 — 글 목록.txt의 번호와 같다. 순서는 화면 목록 순서(받은 순서) 그대로다.
 */
import type { FactNode, StoredDraft, TenantSummary } from './api'
import { effectiveDraft, workMarkdownOf } from './draftGaps'
import { buildPublishHtml } from './htmlFile'
import { countGapNotes, draftTitle, safeFileName } from './markdownFile'
import type { PublishSettings } from './publishSettings'
import { articlePhotoFiles } from './sitePhotos'
import { PHOTO_CREDITS_FILE, type WriterBundle, type WriterBundleFile } from './writerBundle'

export const EXPORT_GUIDE_FILE = '00-안내.txt'
export const EXPORT_LIST_FILE = '글 목록.txt'

export interface ExportArticle {
  id: string
  stored: StoredDraft
}

export interface ExportItem {
  id: string
  no: string
  title: string
  file: string
  gaps: number
}

export interface ArticleExport extends WriterBundle {
  items: ExportItem[]
}

const two = (n: number) => String(n).padStart(2, '0')

/** 파일 이름에 쓸 제목 — 너무 길면 자른다(Windows 경로 길이). */
const fileTitle = (title: string) => safeFileName(title).slice(0, 60).replace(/[-\s.]+$/, '') || '글'

export function exportListText(brandName: string, today: string, items: readonly ExportItem[]): string {
  return [
    `${brandName} 글 ${items.length}편 — ${today}`,
    '',
    ...items.map((x) => `${x.no}. ${x.title}${x.gaps > 0 ? `  [확인 필요 ${x.gaps}곳]` : ''}\r\n    파일: ${x.file}`),
    '',
  ].join('\r\n')
}

export function exportGuideText(brandName: string, today: string, items: readonly ExportItem[], photos: number): string {
  const gaps = items.filter((x) => x.gaps > 0).length
  return [
    `${brandName} 글 ${items.length}편 — ${today}`,
    '',
    '1. 고치기',
    '   .html 파일을 Word로 열면(파일 우클릭 → 연결 프로그램 → Word) 문서처럼 고칠 수 있습니다. 고친 뒤 그대로 저장하세요.',
    gaps > 0
      ? `   「[확인 필요: …]」 표시가 남은 글이 ${gaps}편 있습니다 — 실제 값으로 바꾸거나 그 문장을 지우세요(${EXPORT_LIST_FILE}에 곳 수가 있습니다).`
      : '   빈칸이 남은 글은 없습니다.',
    '   숫자 · 가격 · 연락처처럼 확인이 필요한 사실은 올리기 전에 한 번 더 확인하세요.',
    '',
    '2. 올리기',
    '   블로그: .html을 브라우저(크롬 · 엣지)로 열어 본문을 모두 골라 복사한 뒤 글쓰기 칸에 붙이면 제목 · 굵은 글씨 · 표 · 사진이 함께 들어갑니다.',
    '   홈페이지 · CMS: .html을 그대로 올리거나, 본문을 붙여 넣으세요.',
    photos > 0 ? `   사진 ${photos}장은 글 번호가 붙은 파일로 함께 들어 있습니다 — 블로그에는 이 파일을 직접 올려야 합니다.` : '',
    '',
    '3. 올린 뒤',
    '   앱의 「글 만들기」 ④에서 글마다 올린 주소를 적으세요. 여러 편이면 발행 현황의 「주소 한꺼번에 등록」에 붙여 넣어도 됩니다.',
    '   주소를 적어야 다음 측정부터 AI가 이 글을 출처로 쓰는지 셉니다.',
    '',
  ]
    .filter((l, i, all) => !(l === '' && all[i - 1] === ''))
    .join('\r\n')
}

/** 묶음 계산 — 화면 없이(scripts/verify-article-export.ts). 글이 없으면 error. */
export function articleExport(input: {
  articles: ExportArticle[]
  brand: TenantSummary
  facts: FactNode[]
  settings: PublishSettings | null
  /** YYYY-MM-DD(KST) — 폴더 이름 · 안내문. */
  today: string
}): ArticleExport | { error: string } {
  if (input.articles.length === 0) return { error: '내보낼 글을 하나 이상 골라 주세요.' }
  const files: WriterBundleFile[] = []
  const items: ExportItem[] = []
  let photos = 0
  input.articles.forEach((a, i) => {
    const no = two(i + 1)
    const stored = a.stored
    const title = draftTitle(effectiveDraft(stored))
    const file = `${no}-${fileTitle(title)}.html`
    const gaps = countGapNotes(workMarkdownOf(stored))
    items.push({ id: a.id, no, title, file, gaps })
    files.push({ kind: 'html', name: file, text: buildPublishHtml({ stored, brand: input.brand, facts: input.facts, settings: input.settings, keepGaps: true }) })
    articlePhotoFiles(stored, { settings: input.settings, industry: input.brand.industry }).forEach((photo, j) => {
      photos += 1
      files.push({ kind: 'photo', prefix: no, k: j + 1, photo, actionId: stored.actionId, generatedAt: stored.generatedAt })
    })
  })
  const credited = files.filter((f): f is Extract<WriterBundleFile, { kind: 'photo' }> => f.kind === 'photo' && Boolean(f.photo.credit || f.photo.map))
  if (credited.length) files.push({ kind: 'credits', name: PHOTO_CREDITS_FILE, photos: credited, today: input.today })
  files.push(
    { kind: 'text', name: EXPORT_GUIDE_FILE, text: exportGuideText(input.brand.brandName, input.today, items, photos), type: 'text/plain;charset=utf-8' },
    { kind: 'text', name: EXPORT_LIST_FILE, text: exportListText(input.brand.brandName, input.today, items), type: 'text/plain;charset=utf-8' },
  )
  return {
    folder: [safeFileName(input.brand.brandName), '글', input.today].join('-'),
    files,
    articles: items.length,
    photos,
    missing: [],
    withGaps: items.filter((x) => x.gaps > 0).length,
    items,
  }
}
