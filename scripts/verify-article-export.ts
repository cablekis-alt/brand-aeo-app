/**
 * 글 만들기 「PC로 내보내기」(src/lib/articleExport.ts)와 PC에서 고칠 원고(markdownFile.ts editingMarkdown · buildPublishHtml keepGaps)를
 * 확인한다. 가짜 브랜드 · 가짜 초안만 쓰고 서버 · AI · 디스크는 쓰지 않는다.
 *
 * 무엇을 보나: 파일 이름(번호-제목, 금지 글자 · 길이) · 받은 순서 · 사진 파일 접두(번호) · 빈칸이 「[확인 필요: …]」로 남음 · 「이 글이 쓴
 * 사실」은 빠짐 · keepGaps 없으면 예전 .html 그대로 · 글 목록(번호 · 제목 · 곳 수) · 안내문(빈칸 글 수 · 사진) · 폴더 이름 · 글 없음 거절.
 *
 *   npx tsx scripts/verify-article-export.ts
 */
import type { StoredDraft, TenantSummary } from '../src/lib/api'
import type { PhotoPick } from '../src/lib/articlePhotos'
import { articleExport, EXPORT_GUIDE_FILE, EXPORT_LIST_FILE } from '../src/lib/articleExport'
import { buildPublishHtml } from '../src/lib/htmlFile'
import { editingMarkdown } from '../src/lib/markdownFile'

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
const draftOf = (actionId: string, title: string, over: Partial<StoredDraft> = {}, gap = true): StoredDraft => ({
  actionId,
  generatedAt: '2026-12-15T09:00:00.000Z',
  draft: {
    format: 'article',
    title,
    lead: `${title}에 바로 답합니다.`,
    sections: [
      { heading: '무엇부터 보나요?', answers: 'c1-001', blocks: [{ kind: 'text', role: 'key', body: '목적지에 가까운 곳이 편합니다.' }], image: { alt: '가상 골목 풍경', caption: '골목 입구' } },
      {
        heading: '사례: 가상 스테이',
        answers: 'c1-051',
        blocks: [{ kind: 'text', body: '가상 스테이는 독채 두 동입니다.' }, ...(gap ? [{ kind: 'gap' as const, need: '가격 — 항목 없음' }] : [])],
      },
    ],
    gapCount: gap ? 1 : 0,
    usedFacts: ['독채 두 동'],
  },
  ...over,
})
const photo: PhotoPick = {
  slot: '가상 골목 풍경', nth: 1, same: 1, heading: '무엇부터 보나요?', src: 'https://vstay.example/img/alley.jpg',
  alt: '골목 입구의 돌담', pageUrl: 'https://vstay.example/', confirmedAt: '2026-10-20T10:00:00.000Z',
}
const d1 = draftOf('content:a', '가상시 독채: 고르는 기준 <정리>', { photos: [photo] })
const d2 = draftOf('topic:b', '가상시 야경 '.repeat(12).trim(), {}, false)

// ── 고칠 원고 ──
const md = editingMarkdown('# 제목\n\n본문\n\n> **채워야 함:** 가격 — 항목 없음\n\n---\n\n**이 글이 쓴 사실**\n- 사실 하나\n')
check('빈칸 줄 → 확인 필요 표시', md.includes('**[확인 필요: 가격 — 항목 없음]**') && !md.includes('채워야 함'))
check('앱 안 검증 기록 안내는 뺌', editingMarkdown('> **채워야 함:** 이 문단이 빠졌습니다 — 아래 검증 기록 참고\n').includes('**[확인 필요: 이 문단이 빠졌습니다]**'))
check('이 글이 쓴 사실 뺌', !md.includes('이 글이 쓴 사실') && !md.includes('사실 하나'))

const plain = buildPublishHtml({ stored: d1, brand, facts: [], settings: rights })
const editing = buildPublishHtml({ stored: d1, brand, facts: [], settings: rights, keepGaps: true })
check('keepGaps 없으면 빈칸 없음(예전 그대로)', !plain.includes('확인 필요') && !plain.includes('채워야 함'))
check('keepGaps면 본문에 확인 필요', editing.includes('[확인 필요: 가격 — 항목 없음]'))
check('keepGaps도 이 글이 쓴 사실은 없음', !editing.includes('이 글이 쓴 사실'))
check('keepGaps도 사진 들어감', editing.includes('https://vstay.example/img/alley.jpg'))

// ── 묶음 ──
const b = articleExport({ articles: [{ id: 'content:a', stored: d1 }, { id: 'topic:b', stored: d2 }], brand, facts: [], settings: rights, today: '2026-12-15' })
if ('error' in b) {
  check('묶음 만들기', false, b.error)
} else {
  const names = b.files.map((f) => ('name' in f ? f.name : `photo:${f.prefix}-${f.k}`))
  check('폴더 이름', b.folder === '가상-스테이-글-2026-12-15', b.folder)
  check('번호-제목 파일 · 금지 글자 뺌', b.items[0]!.file.startsWith('01-') && !/[:<>]/.test(b.items[0]!.file) && b.items[0]!.file.endsWith('.html'), b.items[0]!.file)
  check('긴 제목 잘림', b.items[1]!.file.length <= 3 + 60 + 5, b.items[1]!.file)
  check('받은 순서', b.items.map((x) => x.id).join(',') === 'content:a,topic:b')
  check('사진 접두 = 글 번호', names.includes('photo:01-1') && b.photos === 1)
  check('빈칸 곳 수', b.items[0]!.gaps === 1 && b.items[1]!.gaps === 0 && b.withGaps === 1)
  const html1 = b.files.find((f) => f.kind === 'html' && f.name === b.items[0]!.file)
  check('글 .html은 고칠 원고', html1?.kind === 'html' && html1.text.includes('[확인 필요: 가격 — 항목 없음]') && !html1.text.includes('rel="canonical"'))
  const text = (n: string) => {
    const f = b.files.find((x) => x.kind === 'text' && x.name === n)
    return f?.kind === 'text' ? f.text : ''
  }
  check('글 목록 — 번호 · 제목 · 곳 수 · 파일', text(EXPORT_LIST_FILE).includes('01. 가상시 독채') && text(EXPORT_LIST_FILE).includes('[확인 필요 1곳]') && text(EXPORT_LIST_FILE).includes(`파일: ${b.items[1]!.file}`))
  check('안내문 — 빈칸 글 수 · 사진 · 등록 안내', text(EXPORT_GUIDE_FILE).includes('1편 있습니다') && text(EXPORT_GUIDE_FILE).includes('사진 1장') && text(EXPORT_GUIDE_FILE).includes('글 만들기'))
  check('안내문 빈 줄 두 번 겹침 없음', !text(EXPORT_GUIDE_FILE).includes('\r\n\r\n\r\n'))
}
const noPhoto = articleExport({ articles: [{ id: 'topic:b', stored: d2 }], brand, facts: [], settings: rights, today: '2026-12-15' })
check('사진 없으면 안내문에 사진 줄 없음 · 빈칸 없음 문구', !('error' in noPhoto) && !noPhoto.files.some((f) => f.kind === 'text' && f.text.includes('사진 0장')) && noPhoto.files.some((f) => f.kind === 'text' && f.text.includes('빈칸이 남은 글은 없습니다')))
check('글 없음 거절', 'error' in articleExport({ articles: [], brand, facts: [], settings: rights, today: '2026-12-15' }))

console.log(`${failed === 0 ? '✓' : '✗'} verify-article-export: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
