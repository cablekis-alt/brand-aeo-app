/**
 * 자사 사이트 묶음(src/lib/siteBundle.ts)과 .html의 canonical(src/lib/htmlFile.ts canonicalUrl)을 확인한다. 가짜 브랜드 · 가짜 초안만 쓰고
 * 서버 · AI · 디스크는 쓰지 않는다.
 *
 * 무엇을 보나: 주소 규칙(https만 · ? # 거절 · 경로 글자 · 끝 / 정리) · 글 파일 이름(날짜-번호) · canonical · og:url · JSON-LD url ·
 * canonical 없으면 예전 출력과 같음 · 사진 파일 · 사이트맵 XML(이스케이프 · lastmod) · 글 모음 링크 · llms 줄 · 주소 목록 · 안내문 · 글 없음 거절.
 *
 *   npx tsx scripts/verify-site-bundle.ts
 */
import type { StoredDraft, TenantSummary } from '../src/lib/api'
import type { PhotoPick } from '../src/lib/articlePhotos'
import { buildPublishHtml } from '../src/lib/htmlFile'
import {
  indexHtml,
  llmsLines,
  SITE_GUIDE_FILE,
  SITE_INDEX_FILE,
  SITE_LLMS_FILE,
  SITE_URLS_FILE,
  siteBundle,
  siteBundleBase,
  sitemapXml,
} from '../src/lib/siteBundle'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const brand: TenantSummary = {
  tenantId: 'vstay', brandName: '가상 스테이', aliases: ['가상 스테이'], ownedDomains: ['vstay.example'],
  industry: '숙박', region: '가상시', engines: [], questionBankSize: 40, competitors: [],
}
const rights = { photoRights: { confirmedAt: '2026-10-20T10:00:00.000Z' } }
const draftOf = (actionId: string, title: string, over: Partial<StoredDraft> = {}): StoredDraft => ({
  actionId,
  generatedAt: '2026-11-02T09:00:00.000Z',
  draft: {
    format: 'article',
    title,
    lead: `${title}에 바로 답합니다.`,
    sections: [
      { heading: '무엇부터 보나요?', answers: 'c1-001', blocks: [{ kind: 'text', role: 'key', body: '목적지에 가까운 곳이 편합니다.' }], image: { alt: '가상 골목 풍경', caption: '골목 입구' } },
      { heading: '사례: 가상 스테이', answers: 'c1-051', blocks: [{ kind: 'text', body: '가상 스테이는 독채 두 동입니다.' }, { kind: 'gap', need: '가격 — 항목 없음' }] },
    ],
    gapCount: 1,
    usedFacts: [],
  },
  ...over,
})
const photo: PhotoPick = {
  slot: '가상 골목 풍경', nth: 1, same: 1, heading: '무엇부터 보나요?', src: 'https://vstay.example/img/alley.jpg',
  alt: '골목 입구의 돌담', pageUrl: 'https://vstay.example/', confirmedAt: '2026-10-20T10:00:00.000Z',
}
const d1 = draftOf('content:a', '가상시 숙소 & 독채 <고르기>', { photos: [photo] })
const d2 = draftOf('topic:b', '가상시 야경', { editedAt: '2026-12-01T03:00:00.000Z' })

// ── 주소 규칙 ──
const base = (u: string, p: string) => {
  const r = siteBundleBase(u, p)
  return 'base' in r ? r.base : `ERR:${r.error}`
}
check('주소: 기본', base('https://vstay.example', 'notes/') === 'https://vstay.example/notes/')
check('주소: 하위 경로 · 끝 / 정리', base('https://co.example/s/stay//', '/img/html') === 'https://co.example/s/stay/img/html/')
check('주소: 경로 없음', base('https://vstay.example/', '') === 'https://vstay.example/')
check('주소: http 거절', base('http://vstay.example/', 'notes/').startsWith('ERR:'))
check('주소: 주소 아님 거절', base('vstay.example', 'notes/').startsWith('ERR:'))
check('주소: ? # 거절', base('https://vstay.example/?a=1', 'notes/').startsWith('ERR:') && base('https://vstay.example/#x', '').startsWith('ERR:'))
check('주소: 한글 경로 거절', base('https://vstay.example/', '글/').startsWith('ERR:'))
check('주소: .. 거절', base('https://vstay.example/', '../x').startsWith('ERR:'))

// ── canonical ──
const plain = buildPublishHtml({ stored: d1, brand, facts: [], settings: rights })
const withUrl = buildPublishHtml({ stored: d1, brand, facts: [], settings: rights, canonicalUrl: 'https://vstay.example/notes/2026-12-15-01.html' })
check('canonical 없으면 link · og:url · url 없음', !plain.includes('rel="canonical"') && !plain.includes('og:url') && !plain.includes('mainEntityOfPage'))
check('canonical 있으면 link', withUrl.includes('<link rel="canonical" href="https://vstay.example/notes/2026-12-15-01.html">'))
check('og:url', withUrl.includes('<meta property="og:url" content="https://vstay.example/notes/2026-12-15-01.html">'))
const ldOf = (html: string) => JSON.parse(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/.exec(html)![1]!) as Record<string, unknown>
const ld = ldOf(withUrl)
check(
  'JSON-LD url · mainEntityOfPage',
  ld.url === 'https://vstay.example/notes/2026-12-15-01.html' &&
    JSON.stringify(ld.mainEntityOfPage) === JSON.stringify({ '@type': 'WebPage', '@id': 'https://vstay.example/notes/2026-12-15-01.html' }),
)
const stripLd = (html: string) => html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')
delete ld.url
delete ld.mainEntityOfPage
check('JSON-LD는 url · mainEntityOfPage만 다르다', JSON.stringify(ld) === JSON.stringify(ldOf(plain)))
check(
  '나머지는 canonical · og:url 줄만 다르다',
  stripLd(withUrl)
    .replace('<link rel="canonical" href="https://vstay.example/notes/2026-12-15-01.html">\n', '')
    .replace('<meta property="og:url" content="https://vstay.example/notes/2026-12-15-01.html">\n', '') === stripLd(plain),
)

// ── 묶음 ──
const b = siteBundle({
  siteUrl: 'https://vstay.example/',
  path: 'notes/',
  articles: [
    { id: 'content:a', stored: d1 },
    { id: 'topic:b', stored: d2 },
  ],
  brand,
  facts: [],
  settings: rights,
  today: '2026-12-15',
})
if ('error' in b) {
  check('묶음 만들기', false, b.error)
} else {
  const names = b.files.map((f) => ('name' in f ? f.name : `photo:${f.prefix}-${f.k}`))
  check('폴더 이름', b.folder === '가상-스테이-자사사이트-2026-12-15', b.folder)
  check('글 파일 이름 날짜-번호', names.includes('2026-12-15-01.html') && names.includes('2026-12-15-02.html'))
  check('사진 파일', names.includes('photo:2026-12-15-01-1') && b.photos === 1)
  check('글자 파일 다섯', [SITE_GUIDE_FILE, SITE_URLS_FILE, SITE_LLMS_FILE, 'sitemap-2026-12-15.xml', SITE_INDEX_FILE].every((n) => names.includes(n)))
  check('빈칸 남은 글 수', b.withGaps === 2)
  const html1 = b.files.find((f) => f.kind === 'html' && f.name === '2026-12-15-01.html')
  check('글 .html에 자기 주소 canonical', html1?.kind === 'html' && html1.text.includes('href="https://vstay.example/notes/2026-12-15-01.html"'))
  const text = (n: string) => {
    const f = b.files.find((x) => x.kind === 'text' && x.name === n)
    return f?.kind === 'text' ? f.text : ''
  }
  check('주소 목록', text(SITE_URLS_FILE) === 'https://vstay.example/notes/2026-12-15-01.html\r\nhttps://vstay.example/notes/2026-12-15-02.html\r\n')
  check('사이트맵 lastmod(고친 날)', text('sitemap-2026-12-15.xml').includes('<lastmod>2026-12-01</lastmod>') && text('sitemap-2026-12-15.xml').includes('<lastmod>2026-11-02</lastmod>'))
  check('글 모음 링크', text(SITE_INDEX_FILE).includes('<a href="https://vstay.example/notes/2026-12-15-02.html">가상시 야경</a>'))
  check('글 모음 제목 이스케이프', text(SITE_INDEX_FILE).includes('가상시 숙소 &amp; 독채 &lt;고르기&gt;'))
  check('글 모음 canonical은 폴더', text(SITE_INDEX_FILE).includes('<link rel="canonical" href="https://vstay.example/notes/">'))
  check('안내문에 폴더 주소 · 사이트맵 이름', text(SITE_GUIDE_FILE).includes('https://vstay.example/notes/') && text(SITE_GUIDE_FILE).includes('sitemap-2026-12-15.xml'))
  check('pages', b.pages.length === 2 && b.pages[1]!.title === '가상시 야경')
}
check('사이트맵 이스케이프', sitemapXml([{ url: 'https://x.example/a?b=1&c=2', lastmod: '2026-12-15' }]).includes('<loc>https://x.example/a?b=1&amp;c=2</loc>'))
check('llms 줄', llmsLines([{ id: 'a', title: '[가상] 제목', url: 'https://x.example/1.html', file: '1.html', lastmod: '' }]) === '- [가상 제목](https://x.example/1.html)\r\n')
check('글 모음 빈 목록도 문서', indexHtml('가상', 'https://x.example/', []).includes('<ul>\n</ul>'))
const none = siteBundle({ siteUrl: 'https://vstay.example/', path: '', articles: [], brand, facts: [], settings: rights, today: '2026-12-15' })
check('글 없음 거절', 'error' in none)
const bad = siteBundle({ siteUrl: 'http://vstay.example/', path: '', articles: [{ id: 'a', stored: d1 }], brand, facts: [], settings: rights, today: '2026-12-15' })
check('http 사이트 거절', 'error' in bad)

console.log(`${failed === 0 ? '✓' : '✗'} verify-site-bundle: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
