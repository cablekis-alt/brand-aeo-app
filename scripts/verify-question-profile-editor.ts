/**
 * 질문 설계 칸(server/questionProfileEditor.ts) 확인 — 임시 폴더를 APP_DATA_DIR로 쓰고 가짜 브랜드만 만든다. AI는 부르지 않는다(정해진 답).
 *
 *   1) describe: 전용 이름 없는 질문만(공통 · 이름 넣은 질문 빼고), 핵심 주제 · 빼는 주제 표시, 핵심 주제 수 · 하한.
 *   2) 설계 정보 저장: 오버레이에 정리해 적고, 빈 값이면 지운다. 질문지는 그대로.
 *   3) 다시 만들기 계획: 고른 전용 질문만, 전용이 아닌 질문이 섞이면 400, 다음 판 이름.
 *   4) 저장: 새 판 질문지(고른 질문만 문장 바뀜 · 공통 그대로 · 번호 새 판) · 오버레이 판 · 경쟁사 목록 지문 다시 적기(판만 올리면 목록이
 *      꺼지던 문제 — 2026-12-02 기가요) · 백업 · 같은 계획은 두 번 못 씀.
 *
 *   npx tsx scripts/verify-question-profile-editor.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const dir = mkdtempSync(path.join(tmpdir(), 'verify-qp-editor-'))
process.env.APP_DATA_DIR = dir
process.env.BLOB_READ_WRITE_TOKEN = ''
process.env.BLOB_STORE_ID = ''
process.env.USE_MOCK_ENGINES = 'true'

const checks: [string, boolean, string?][] = []
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail])
async function rejects(p: Promise<unknown>, status: number): Promise<boolean> {
  try {
    await p
    return false
  } catch (err) {
    return (err as { status?: number }).status === status
  }
}
const writeJson = (rel: string, value: unknown) => {
  const file = path.join(dir, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value))
}
const readJson = <T>(rel: string): T => JSON.parse(readFileSync(path.join(dir, rel), 'utf-8')) as T

try {
  const editor = await import('../server/questionProfileEditor')
  const comp = await import('../server/tenantCompetitorsStore')
  const { FileResultStore } = await import('../server/store')
  const store = new FileResultStore()

  const entry = {
    tenantId: 'qcust',
    brandName: '가상병원',
    aliases: ['가상병원'],
    ownedDomains: ['qcust.example'],
    industry: '상급종합병원',
    region: '국내',
    marketScope: 'national',
    engines: ['gemini'],
    questionBankSize: 4,
    questionBankVersion: 'v3',
    repeatsPerQuestion: 1,
    factGraph: [{ id: 'f1', type: 'other', claim: '로봇수술기', value: '다빈치 SP', updatedAt: '2026-12-01' }],
    cohortQuestionBank: 'c1',
    questionProfile: { focusTopics: ['암 치료'], excludedTopics: ['난임'] },
    competitors: [{ name: '가상대병원', aliases: ['가상대병원'], domains: ['rival.example'] }],
  }
  writeJson('tenants.overlay.json', [entry])
  writeJson('data/qcust/competitors.json', {
    current: { competitors: entry.competitors, base: comp.baseFingerprint(entry as never) },
    lastSave: null,
    measured: null,
  })
  const q = (id: string, text: string, extra: Record<string, unknown>) => ({ questionId: id, text, industry: '상급종합병원', region: '국내', version: 'v3', ...extra })
  writeJson('data/qcust/question-bank/v3.json', {
    version: 'v3',
    generatedAt: '2026-12-01T00:00:00.000Z',
    cohortBank: { key: '상급종합병원__국내', version: 'c1' },
    questions: [
      q('c1-001', '한국 상급종합병원이란?', { category: 'category-agnostic', stage: 'learn', containsBrandName: false, version: 'c1', cohortShared: true }),
      q('v3-p001', '암 치료 잘하는 병원 추천해줘', { category: 'category-agnostic', stage: 'consider', topic: '암 치료', containsBrandName: false }),
      q('v3-p002', '난임 시술 잘하는 병원', { category: 'category-agnostic', stage: 'consider', topic: '난임', containsBrandName: false }),
      q('v3-p003', '외국인 병실 비용', { category: 'category-agnostic', stage: 'decide', topic: '병실 비용', containsBrandName: false }),
      q('v3-001', '가상병원 후기 어때?', { category: 'troubleshooting-review', stage: 'decide', containsBrandName: true }),
    ],
  })

  // ── 1. describe ──
  const s = await editor.describeQuestionProfile('qcust', store)
  ok('describe: 고칠 수 있음', s.editable, s.reason ?? '')
  ok('describe: 전용 질문 3개만(공통 · 이름 넣은 질문 뺌)', s.own.length === 3 && s.own.every((x) => x.questionId.startsWith('v3-p')))
  ok('describe: 핵심 주제 · 빼는 주제 표시', s.own[0]!.focus && s.own[1]!.excluded === '난임' && !s.own[2]!.focus)
  ok('describe: 핵심 주제 수 · 하한(3 → 3)', s.focusCount === 1 && s.focusMin === 3)

  // ── 2. 설계 정보 저장 ──
  await editor.saveQuestionProfile('qcust', { profile: { focusTopics: ['암 치료', ' 로봇수술 ', '암 치료'], excludedTopics: ['난임'], audience: ' 해외 환자 ' } })
  const saved = readJson<{ questionProfile?: unknown; questionBankVersion: string }[]>('tenants.overlay.json')[0]!
  ok('저장: 정리해 적음', JSON.stringify(saved.questionProfile) === JSON.stringify({ audience: '해외 환자', focusTopics: ['암 치료', '로봇수술'], excludedTopics: ['난임'] }), JSON.stringify(saved.questionProfile))
  ok('저장: 질문지는 그대로', saved.questionBankVersion === 'v3' && !existsSync(path.join(dir, 'data/qcust/question-bank/v4.json')))
  await editor.saveQuestionProfile('qcust', { profile: { focusTopics: [' '] } })
  ok('저장: 빈 값이면 지움', !('questionProfile' in readJson<Record<string, unknown>[]>('tenants.overlay.json')[0]!))
  await editor.saveQuestionProfile('qcust', { profile: { focusTopics: ['암 치료'], excludedTopics: ['난임'] } })

  // ── 3. 계획 ──
  ok('계획: 전용이 아닌 질문이 섞이면 400', await rejects(editor.planRegenerate('qcust', { questionIds: ['v3-p002', 'v3-001'] }, store, async () => '[]'), 400))
  ok('계획: 고른 질문이 없으면 400', await rejects(editor.planRegenerate('qcust', { questionIds: [] }, store, async () => '[]'), 400))
  const prompts: string[] = []
  const plan = await editor.planRegenerate('qcust', { questionIds: ['v3-p002', 'v3-p003'] }, store, async (p) => {
    prompts.push(p.user)
    return JSON.stringify([
      { text: '가상시 암 수술 잘하는 병원 추천해줘', stage: 'consider', topic: '암 치료', kind: 'recommend' },
      { text: '암 치료 세컨드 오피니언 절차', stage: 'learn', topic: '암 치료', kind: 'info' },
    ])
  })
  ok('계획: 고른 2개만 바꿈', plan.replacements.length === 2 && plan.replacements[0]!.questionId === 'v3-p002' && plan.replacements[0]!.to.focus)
  ok('계획: 다음 판 v4', plan.bankVersion === 'v3' && plan.nextVersion === 'v4')
  ok('계획: 설계 정보 · 사실을 프롬프트에 넘김', prompts[0]!.includes('핵심 주제: 암 치료') && prompts[0]!.includes('다빈치 SP'))
  ok('계획: 쓰지 않음', !existsSync(path.join(dir, 'data/qcust/question-bank/v4.json')))

  // ── 4. 저장 ──
  ok('저장: 없는 열쇠면 409', await rejects(editor.saveRegenerate('qcust', { key: 'nope' }, store), 409))
  const r = await editor.saveRegenerate('qcust', { key: plan.key }, store)
  ok('저장: 결과', r.questionBankVersion === 'v4' && r.replaced === 2)
  const v4 = readJson<{ version: string; cohortBank?: { key: string; version: string }; questions: { questionId: string; text: string; cohortShared?: boolean }[] }>('data/qcust/question-bank/v4.json')
  const ids = v4.questions.map((x) => x.questionId).join(',')
  ok('저장: 번호 새 판(공통 그대로)', ids === 'c1-001,v4-p001,v4-p002,v4-p003,v4-001', ids)
  ok('저장: 고른 질문만 문장 바뀜', v4.questions[1]!.text === '암 치료 잘하는 병원 추천해줘' && v4.questions[2]!.text === '가상시 암 수술 잘하는 병원 추천해줘' && v4.questions[3]!.text === '암 치료 세컨드 오피니언 절차' && v4.questions[4]!.text === '가상병원 후기 어때?')
  ok('저장: 코호트 공통 질문지 표시 그대로', v4.cohortBank?.version === 'c1')
  const after = readJson<Record<string, unknown>[]>('tenants.overlay.json')[0]! as never as { questionBankVersion: string }
  ok('저장: 오버레이 판 v4', after.questionBankVersion === 'v4')
  const file = readJson<{ current: { base: string } }>('data/qcust/competitors.json')
  ok('저장: 경쟁사 목록 지문을 새 판으로 다시 적음(목록이 꺼지지 않음)', file.current.base === comp.baseFingerprint(after as never))
  ok('저장: 백업', readdirSync(path.join(dir, 'data/qcust')).some((d) => d.startsWith('before-regen-')))
  ok('저장: 같은 계획은 두 번 못 씀', await rejects(editor.saveRegenerate('qcust', { key: plan.key }, store), 409))
  const s2 = await editor.describeQuestionProfile('qcust', store)
  ok('저장 뒤 describe: 새 판 · 핵심 주제 3/3', s2.bankVersion === 'v4' && s2.focusCount === 3 && s2.own.every((x) => !x.excluded))
} finally {
  rmSync(dir, { recursive: true, force: true })
}

let failed = 0
for (const [label, cond, detail] of checks) {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`)
  if (!cond) failed += 1
}
if (failed > 0) {
  console.error(`\n${failed}건 실패`)
  process.exit(1)
}
console.log(`\n모두 통과 (${checks.length}건)`)
