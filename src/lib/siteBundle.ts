/**
 * 자사 사이트 묶음 — 고른 글을 사이트 담당자가 그대로 올릴 수 있는 폴더 하나로 만든다(3단계, 2026-12-15).
 *
 * 2026-11-17 · 18에 손으로 한 일(글 HTML · 글 사이트맵 · llms.txt 줄 · 글 모음 쪽 · 안내문)을 앱이 한다. 앱은 사이트에 직접 올리지 않는다 —
 * 호스팅도 접속 정보도 모른다. 올린 기록은 지금처럼 「주소 한꺼번에 등록」으로 남긴다(묶음의 「주소 목록.txt」를 붙여 넣는다).
 *
 * 글 주소: <사이트 주소>/<경로>/<날짜>-<번호>.html — 영문 · 숫자만(한글 주소의 퍼센트 인코딩 문제를 피함), 날짜로 묶음끼리 겹치지 않는다.
 * 사이트 주소가 https가 아니거나 경로에 쓸 수 없는 글자가 있으면 만들지 않는다 — canonical이 틀린 주소를 가리키면 오히려 해가 된다.
 *
 * 글 모음(index.html)은 이 묶음의 글만 담는다 — 이미 글 모음 쪽이 있으면 덮지 말고 목록 줄만 붙이라고 안내문에 적는다. 사이트맵은 날짜를
 * 붙인 이름이라 지난 묶음의 사이트맵을 덮지 않는다.
 */
import type { FactNode, StoredDraft, TenantSummary } from './api'
import { effectiveDraft, workMarkdownOf } from './draftGaps'
import { buildPublishHtml, escapeHtml } from './htmlFile'
import { countGapNotes, draftTitle, safeFileName } from './markdownFile'
import type { PublishSettings } from './publishSettings'
import { articlePhotoFiles } from './sitePhotos'
import { PHOTO_CREDITS_FILE, type WriterBundle, type WriterBundleFile } from './writerBundle'

export const SITE_BUNDLE_DEFAULT_PATH = 'notes/'
export const SITE_GUIDE_FILE = '00-안내.txt'
export const SITE_URLS_FILE = '주소 목록.txt'
export const SITE_LLMS_FILE = 'llms.txt에 붙일 줄.txt'
export const SITE_INDEX_FILE = 'index.html'

/** 사이트 주소 + 경로 → 글이 놓일 폴더 주소(끝은 /). 쓸 수 없으면 이유. */
export function siteBundleBase(siteUrl: string, path: string): { base: string } | { error: string } {
  const raw = siteUrl.trim()
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return { error: '사이트 주소를 https://로 시작하는 주소로 적어 주세요.' }
  }
  if (u.protocol !== 'https:') return { error: '사이트 주소는 https://로 시작해야 해요 — canonical이 틀린 주소를 가리키면 오히려 해가 됩니다.' }
  if (u.search || u.hash) return { error: '사이트 주소에는 ? 나 # 뒤 부분을 빼 주세요.' }
  const segs = path
    .trim()
    .split('/')
    .filter((s) => s.length > 0)
  if (segs.some((s) => !/^[a-z0-9][a-z0-9_-]*$/i.test(s)))
    return { error: '글 경로는 영문 · 숫자 · - · _ 만 쓸 수 있어요(예: notes/).' }
  const head = u.origin + u.pathname.replace(/\/*$/, '/')
  return { base: head + segs.map((s) => `${s}/`).join('') }
}

export interface SiteBundleArticle {
  id: string
  stored: StoredDraft
}

export interface SiteBundleInput {
  siteUrl: string
  path: string
  articles: SiteBundleArticle[]
  brand: TenantSummary
  facts: FactNode[]
  settings: PublishSettings | null
  /** YYYY-MM-DD(KST) — 파일 이름 · 폴더 이름. */
  today: string
}

export interface SiteBundlePage {
  id: string
  title: string
  url: string
  file: string
  lastmod: string
}

export interface SiteBundle extends WriterBundle {
  base: string
  pages: SiteBundlePage[]
}

const two = (n: number) => String(n).padStart(2, '0')

const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

export function sitemapXml(pages: readonly Pick<SiteBundlePage, 'url' | 'lastmod'>[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map((p) => `  <url><loc>${xmlEscape(p.url)}</loc><lastmod>${p.lastmod}</lastmod></url>`),
    '</urlset>',
    '',
  ].join('\n')
}

/** 글 모음 쪽 — 정적 HTML 링크(자바스크립트 없이 AI 크롤러가 읽는다). */
export function indexHtml(brandName: string, base: string, pages: readonly SiteBundlePage[]): string {
  const title = `${brandName} 글 모음`
  return [
    '<!doctype html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<link rel="canonical" href="${escapeHtml(base)}">`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${escapeHtml(title)}</h1>`,
    '<ul>',
    ...pages.map((p) => `<li><a href="${escapeHtml(p.url)}">${escapeHtml(p.title)}</a> <small>${p.lastmod}</small></li>`),
    '</ul>',
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/** llms.txt에 붙일 줄 — 기존 파일을 덮지 않도록 줄만 준다. */
export function llmsLines(pages: readonly SiteBundlePage[]): string {
  return [...pages.map((p) => `- [${p.title.replace(/[[\]]/g, '')}](${p.url})`), ''].join('\r\n')
}

export function siteGuideText(brandName: string, base: string, pages: readonly SiteBundlePage[], sitemapName: string, today: string): string {
  return [
    `${brandName} 자사 사이트 글 ${pages.length}편 — ${today}`,
    '',
    '1. 글 올리기',
    `   이 폴더의 ${pages.length > 0 ? `${pages[0]!.file} 등 ` : ''}.html 파일을 아래 주소 그대로 열리게 올려 주세요(파일 이름을 바꾸지 마세요 — 글 안의 canonical 주소와 같아야 합니다).`,
    `   글 폴더 주소: ${base}`,
    '   서버가 HTML을 그대로 보내야 합니다(자바스크립트로 그리는 방식이면 AI 검색이 본문을 읽지 못합니다).',
    '   사진 파일은 글 안에서 원래 주소로 불러옵니다 — 사이트에 함께 두려면 같은 폴더에 올리고 글 안 사진 주소를 바꿔 주세요.',
    '',
    `2. 글 모음 쪽(${SITE_INDEX_FILE})`,
    `   ${base} 에 글 모음 쪽이 아직 없으면 ${SITE_INDEX_FILE}을 올려 주세요.`,
    '   이미 있으면 덮지 말고, 이 파일의 <li> 줄만 기존 목록에 붙여 주세요.',
    '   홈 화면이나 메뉴에서 글 모음 쪽으로 가는 링크를 하나 달아 주세요(크롤러가 글을 찾는 길입니다).',
    '',
    `3. 사이트맵(${sitemapName})`,
    `   사이트 맨 위나 글 폴더에 올리고, 구글 서치 콘솔 · 네이버 서치어드바이저 · 빙 웹마스터 도구에 이 사이트맵 주소를 등록해 주세요.`,
    '   robots.txt에 「Sitemap: <사이트맵 주소>」 줄을 더해도 됩니다.',
    '',
    `4. llms.txt(${SITE_LLMS_FILE})`,
    '   사이트 맨 위의 llms.txt에 이 줄들을 붙여 주세요. 파일이 없으면 맨 위에 「# 사이트 이름」 한 줄을 두고 만들어 주세요.',
    '',
    '5. 올린 뒤',
    `   글 주소가 열리는지 확인하고, ${SITE_URLS_FILE}을 운영자에게 보내 주세요(앱의 「주소 한꺼번에 등록」에 붙여 넣어 기록합니다).`,
    '',
  ].join('\r\n')
}

/** 묶음 계산 — 화면 없이(scripts/verify-site-bundle.ts). 주소를 쓸 수 없으면 error. */
export function siteBundle(input: SiteBundleInput): SiteBundle | { error: string } {
  const at = siteBundleBase(input.siteUrl, input.path)
  if ('error' in at) return at
  if (input.articles.length === 0) return { error: '담을 글을 하나 이상 골라 주세요.' }
  const { base } = at
  const files: WriterBundleFile[] = []
  const pages: SiteBundlePage[] = []
  let photos = 0
  let withGaps = 0
  input.articles.forEach((a, i) => {
    const nn = two(i + 1)
    const file = `${input.today}-${nn}.html`
    const url = base + file
    const stored = a.stored
    if (countGapNotes(workMarkdownOf(stored)) > 0) withGaps += 1
    pages.push({ id: a.id, title: draftTitle(effectiveDraft(stored)), url, file, lastmod: (stored.editedAt ?? stored.generatedAt).slice(0, 10) })
    files.push({
      kind: 'html',
      name: file,
      text: buildPublishHtml({ stored, brand: input.brand, facts: input.facts, settings: input.settings, canonicalUrl: url }),
    })
    articlePhotoFiles(stored, { settings: input.settings, industry: input.brand.industry }).forEach((photo, j) => {
      photos += 1
      files.push({ kind: 'photo', prefix: `${input.today}-${nn}`, k: j + 1, photo, actionId: stored.actionId, generatedAt: stored.generatedAt })
    })
  })
  const credited = files.filter((f): f is Extract<WriterBundleFile, { kind: 'photo' }> => f.kind === 'photo' && Boolean(f.photo.credit || f.photo.map))
  if (credited.length) files.push({ kind: 'credits', name: PHOTO_CREDITS_FILE, photos: credited, today: input.today })
  const sitemapName = `sitemap-${input.today}.xml`
  const text = (name: string, body: string, type: string): WriterBundleFile => ({ kind: 'text', name, text: body, type })
  files.push(
    text(SITE_GUIDE_FILE, siteGuideText(input.brand.brandName, base, pages, sitemapName, input.today), 'text/plain;charset=utf-8'),
    text(SITE_URLS_FILE, [...pages.map((p) => p.url), ''].join('\r\n'), 'text/plain;charset=utf-8'),
    text(SITE_LLMS_FILE, llmsLines(pages), 'text/plain;charset=utf-8'),
    text(sitemapName, sitemapXml(pages), 'application/xml;charset=utf-8'),
    text(SITE_INDEX_FILE, indexHtml(input.brand.brandName, base, pages), 'text/html;charset=utf-8'),
  )
  return {
    folder: [safeFileName(input.brand.brandName), '자사사이트', input.today].join('-'),
    files,
    articles: pages.length,
    photos,
    missing: [],
    withGaps,
    base,
    pages,
  }
}
