/**
 * 「고쳤어요」 효과(src/lib/contentFixEffect.ts)와 기록(server/contentFix.ts setContentFixApplied)을 확인한다. 데이터는 손으로 쓴 가짜,
 * 파일은 임시 폴더에만 쓴다. 네트워크 · LLM 없음.
 *
 * 무엇을 보나: 고친 때 앞뒤 나누기 · 기준은 직전 4주만 · 고친 뒤 2회 규칙 · 매 회 같은 방향일 때만 좋아짐/나빠짐 · 질문 문장(공백 접음)으로
 * 맞추기 · 판이 바뀌어 문장이 없으면 확인 불가 · 주소 변형(https · www · 끝 / · utm)도 이 글 인용 · 인용됐는데 이름 없음 비율 ·
 * 기록 · 되돌리기(수정안은 남김, 기록만 있던 글은 지움).
 *
 *   npx tsx scripts/verify-content-fix-effect.ts
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { computeFixEffect, type EffectAnswer, type EffectRun } from '../src/lib/contentFixEffect'

let failed = 0
let passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const KEY = 'vstay.example/notes/a'
const Q1 = '가상시 독채 숙소 어디가 좋아요?'
const Q2 = '가상시 야경 보기 좋은 숙소는?'
const ans = (q: string, mentioned: boolean, cites: string[] = []): EffectAnswer => ({ questionText: q, mentioned, citations: cites })
/** n개 답 중 m개 언급 — 언급 안 된 답은 이 글을 인용. */
const run = (at: string, n: number, m: number, q = Q1): EffectRun => ({
  at,
  answers: Array.from({ length: n }, (_, i) => (i < m ? ans(q, true) : ans(q, false, ['https://www.vstay.example/notes/a/?utm_source=x']))),
})
const APPLIED = '2026-12-10T03:00:00.000Z'
const before = [run('2026-11-01T00:00:00.000Z', 10, 9), run('2026-11-20T00:00:00.000Z', 10, 2), run('2026-12-03T00:00:00.000Z', 10, 3)]

// 기준: 11-01은 28일 밖 — 11-20 · 12-03 두 회차만(답 20, 언급 5).
const pending = computeFixEffect({ key: KEY, appliedAt: APPLIED, questions: [Q1], runs: [...before, run('2026-12-11T00:00:00.000Z', 10, 5)] })
check('기준은 직전 4주만', pending.beforeRuns === 2 && pending.before?.answers === 20, JSON.stringify(pending.before))
check('기준 언급률', pending.before?.mention === 0.25)
check('기준 이 글 인용률 · 주소 변형', pending.before?.cited === 0.75 && pending.before?.citedNoName === 0.75)
check('고친 뒤 1회 → 판단 전', pending.verdict === 'pending' && pending.after.length === 1 && pending.reason.includes('1/2'))

const better = computeFixEffect({
  key: KEY,
  appliedAt: APPLIED,
  questions: [Q1],
  runs: [...before, run('2026-12-11T00:00:00.000Z', 10, 5), run('2026-12-14T00:00:00.000Z', 10, 4)],
})
check('매 회 높음 → 좋아짐', better.verdict === 'better', better.verdict)
check('고친 뒤 회차 순서', better.after.map((r) => r.at.slice(5, 10)).join(',') === '12-11,12-14')

const flat = computeFixEffect({
  key: KEY,
  appliedAt: APPLIED,
  questions: [Q1],
  runs: [...before, run('2026-12-11T00:00:00.000Z', 10, 5), run('2026-12-14T00:00:00.000Z', 10, 2)],
})
check('한 번 같으면 변화 없음', flat.verdict === 'flat', flat.verdict)
const worse = computeFixEffect({
  key: KEY,
  appliedAt: APPLIED,
  questions: [Q1],
  runs: [...before, run('2026-12-11T00:00:00.000Z', 10, 1), run('2026-12-14T00:00:00.000Z', 10, 0)],
})
check('매 회 낮음 → 나빠짐', worse.verdict === 'worse', worse.verdict)

const none = computeFixEffect({ key: KEY, appliedAt: APPLIED, questions: [Q1], runs: [before[0]!, run('2026-12-11T00:00:00.000Z', 10, 5), run('2026-12-14T00:00:00.000Z', 10, 5)] })
check('직전 4주 측정 없음 → 확인 불가', none.verdict === 'unknown' && none.before === null)

const renamed = computeFixEffect({
  key: KEY,
  appliedAt: APPLIED,
  questions: [Q1],
  runs: [...before, run('2026-12-11T00:00:00.000Z', 10, 9, '가상시 독채 추천해 줘'), run('2026-12-14T00:00:00.000Z', 10, 9, '가상시 독채 추천해 줘')],
})
check('판이 바뀌어 문장 없음 → 고친 뒤 0회', renamed.after.length === 0 && renamed.verdict === 'pending')

const spaced = computeFixEffect({ key: KEY, appliedAt: APPLIED, questions: [`  ${Q1.replace(/ /g, '  ')} `], runs: before })
check('공백만 다른 문장은 같은 질문', spaced.beforeRuns === 2)

const other = computeFixEffect({ key: KEY, appliedAt: APPLIED, questions: [Q2], runs: [...before, run('2026-12-11T00:00:00.000Z', 4, 1, Q2)] })
check('다른 질문 답은 세지 않음', other.before === null && other.after.length === 1)

const otherUrl = computeFixEffect({
  key: KEY,
  appliedAt: APPLIED,
  questions: [Q1],
  runs: [{ at: '2026-12-01T00:00:00.000Z', answers: [ans(Q1, false, ['https://vstay.example/notes/ab']), ans(Q1, true, ['https://vstay.example/notes/a'])] }],
})
check('다른 주소는 이 글 아님 · 이름 나온 답은 이름 없음 아님', otherUrl.before?.cited === 0.5 && otherUrl.before?.citedNoName === 0)

const sameTime = computeFixEffect({ key: KEY, appliedAt: APPLIED, questions: [Q1], runs: [run(APPLIED, 10, 5)] })
check('고친 때와 같은 시각 회차는 어느 쪽에도 안 넣음', sameTime.before === null && sameTime.after.length === 0)

// ── 기록 · 되돌리기(임시 폴더) ──
const dir = await mkdtemp(path.join(tmpdir(), 'fix-effect-'))
process.env.APP_DATA_DIR = dir
try {
  const { readContentFixes, setContentFixApplied } = await import('../server/contentFix')
  const { PIPELINE_DATA_DIR } = await import('../server/appPaths')
  const file = path.join(PIPELINE_DATA_DIR, 'vt', 'content-fixes.json')
  await import('node:fs/promises').then((fs) => fs.mkdir(path.dirname(file), { recursive: true }))
  const draft = {
    key: KEY, url: 'https://vstay.example/notes/a', fetchedUrl: 'https://vstay.example/notes/a', generatedAt: '2026-12-01T00:00:00.000Z',
    questions: [Q1], current: { title: 't', lead: 'l' }, fix: { title: 'T', lead: 'L', why: '' }, notes: [],
  }
  await writeFile(file, JSON.stringify({ [KEY]: draft }))
  const now = new Date('2026-12-10T03:00:00.000Z')
  const a = await setContentFixApplied('vt', { key: KEY, url: draft.url, questions: [Q1, Q2] }, true, now)
  check('수정안 있는 글에 기록', a !== null && 'fix' in a && a.applied?.at === now.toISOString() && a.applied.questions.length === 2)
  const manual = await setContentFixApplied('vt', { key: 'vstay.example/b', url: 'https://vstay.example/b', questions: [Q2] }, true, now)
  check('수정안 없는 글도 기록', manual !== null && !('fix' in manual) && manual.applied?.questions[0] === Q2)
  const undo = await setContentFixApplied('vt', { key: KEY, url: draft.url, questions: [] }, false)
  check('되돌리면 기록만 지우고 수정안은 남김', undo !== null && 'fix' in undo && !undo.applied)
  const undoManual = await setContentFixApplied('vt', { key: 'vstay.example/b', url: 'https://vstay.example/b', questions: [] }, false)
  const map = await readContentFixes('vt')
  check('기록만 있던 글을 되돌리면 항목째 지움', undoManual === null && !map['vstay.example/b'] && Boolean(map[KEY]))
  const raw = JSON.parse(await readFile(file, 'utf-8')) as Record<string, unknown>
  check('파일에 두 글 중 한 글만', Object.keys(raw).length === 1)
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log(`${failed === 0 ? '✓' : '✗'} verify-content-fix-effect: ${passed} 통과 · ${failed} 실패`)
if (failed > 0) process.exit(1)
