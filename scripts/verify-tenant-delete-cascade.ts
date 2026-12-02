/**
 * 고객 브랜드를 지울 때 경쟁사도 함께 정리하는지(server/tenantRemovedStore.ts competitorCascade · deleteTenantOnThisPc · restoreRemovedTenant).
 * 임시 폴더를 APP_DATA_DIR로 쓰고 가짜 브랜드만 만든다. AI는 부르지 않는다.
 *
 * 2026-12-02 사용자 결정: 브랜드를 지우면 그 브랜드만 재던 경쟁사도 지우고, 다른 브랜드도 재는 경쟁사는 그쪽 경쟁사로 남긴다.
 *   1) 미리보기: 함께 지울 경쟁사 · 남길 경쟁사(쓰는 브랜드) · 고객 브랜드를 경쟁사로 재던 줄은 어느 쪽에도 없음.
 *   2) 지우기(cascade): 고객 · 혼자 쓰던 경쟁사는 목록에서 빠지고, 함께 쓰는 경쟁사 · 다른 고객은 남음. 백업에 removedWith · cascaded.
 *   3) cascade 없이 지우면 예전처럼 고객만.
 *   4) 되살리기: 고객을 되살리면 함께 지운 경쟁사도 돌아옴.
 *
 *   npx tsx scripts/verify-tenant-delete-cascade.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const dir = mkdtempSync(path.join(tmpdir(), 'verify-delete-cascade-'))
process.env.APP_DATA_DIR = dir
process.env.BLOB_READ_WRITE_TOKEN = ''
process.env.BLOB_STORE_ID = ''
process.env.USE_MOCK_ENGINES = 'true'

const checks: [string, boolean, string?][] = []
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail])
const writeJson = (rel: string, value: unknown) => {
  const file = path.join(dir, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value))
}

try {
  const removedStore = await import('../server/tenantRemovedStore')
  const reg = await import('../server/tenantRegistry')
  const { FileResultStore } = await import('../server/store')
  const store = new FileResultStore()

  const base = { engines: ['gemini'], questionBankSize: 1, questionBankVersion: 'v3', repeatsPerQuestion: 1, factGraph: [], cohortQuestionBank: 'c1', industry: '가상업', region: '가상시' }
  const line = (name: string, domain: string) => ({ name, aliases: [name], domains: [domain] })
  const t = (tenantId: string, brandName: string, extra: Record<string, unknown> = {}) => ({ ...base, tenantId, brandName, aliases: [brandName], ownedDomains: [`${tenantId}.example`], competitors: [], ...extra })
  const overlay = [
    // 고객 ca: 혼자 쓰는 경쟁사 solo · 함께 쓰는 경쟁사 shared · 고객 브랜드 cb를 경쟁사로 잰다.
    t('ca', '가상 고객', { competitors: [line('혼자 쓰는 곳', 'solo.example'), line('함께 쓰는 곳', 'shared.example'), line('다른 고객', 'cb.example')] }),
    t('cb', '다른 고객', { competitors: [line('함께 쓰는 곳', 'shared.example')] }),
    t('solo', '혼자 쓰는 곳', { cohortOnly: true }),
    t('shared', '함께 쓰는 곳', { cohortOnly: true }),
    // 고객 cc: 경쟁사 solo2만 — cascade 없이 지우는 경우.
    t('cc', '셋째 고객', { competitors: [line('셋째 경쟁사', 'solo2.example')] }),
    t('solo2', '셋째 경쟁사', { cohortOnly: true }),
  ]
  writeJson('tenants.overlay.json', overlay)
  // 저장소 설정(tenants.config.json) 브랜드도 목록에 들어온다 — 이 검사의 가짜 브랜드만 본다.
  const mine = new Set(overlay.map((x) => x.tenantId))
  const ids = async () => (await reg.loadRuntimeTenants()).map((x) => x.tenantId).filter((id) => mine.has(id)).sort().join(',')

  // ── 1. 미리보기 ──
  const preview = await removedStore.describeTenantDelete('ca', store)
  ok('미리보기: 함께 지울 경쟁사 = 혼자 쓰는 곳', JSON.stringify(preview?.competitors.remove.map((c) => c.tenantId)) === '["solo"]', JSON.stringify(preview?.competitors))
  ok('미리보기: 남길 경쟁사 = 함께 쓰는 곳(다른 고객)', preview?.competitors.keep.length === 1 && preview.competitors.keep[0]!.tenantId === 'shared' && preview.competitors.keep[0]!.usedBy.join() === '다른 고객')
  ok('미리보기: 고객 브랜드(cb)는 어느 쪽에도 없음', ![...(preview?.competitors.remove ?? []), ...(preview?.competitors.keep ?? [])].some((c) => c.tenantId === 'cb'))
  const compPreview = await removedStore.describeTenantDelete('solo', store)
  ok('미리보기: 경쟁사를 지울 때는 함께 지울 것 없음', compPreview?.competitors.remove.length === 0 && compPreview.competitors.keep.length === 0)

  // ── 2. 지우기(cascade) ──
  const r = await removedStore.deleteTenantOnThisPc('ca', store, { cascade: true })
  ok('지우기: 함께 지운 경쟁사 결과', r.cascaded.map((c) => c.tenantId).join() === 'solo')
  ok('지우기: 고객 · 혼자 쓰던 경쟁사만 빠짐', (await ids()) === 'cb,cc,shared,solo2', await ids())
  const removed = await removedStore.readRemovedTenants()
  const ca = removed.find((x) => x.tenantId === 'ca')
  const solo = removed.find((x) => x.tenantId === 'solo')
  ok('지우기: 백업 — 고객에 cascaded, 경쟁사에 removedWith', ca?.cascaded?.join() === 'solo' && solo?.removedWith === 'ca')

  // ── 3. cascade 없이 ──
  await removedStore.deleteTenantOnThisPc('cc', store)
  ok('cascade 없이: 고객만 빠짐(경쟁사 남음)', (await ids()) === 'cb,shared,solo2', await ids())

  // ── 4. 되살리기 ──
  await removedStore.restoreRemovedTenant('ca', store)
  ok('되살리기: 고객과 함께 지운 경쟁사도 돌아옴', (await ids()) === 'ca,cb,shared,solo,solo2', await ids())
  const after = await removedStore.readRemovedTenants()
  ok('되살리기: 백업 목록에서 둘 다 빠짐', !after.some((x) => x.tenantId === 'ca' || x.tenantId === 'solo'))
  const overlayNow = JSON.parse(readFileSync(path.join(dir, 'tenants.overlay.json'), 'utf-8')) as { tenantId: string }[]
  ok('되살리기: 오버레이에 설정이 돌아옴', ['ca', 'solo'].every((id) => overlayNow.some((x) => x.tenantId === id)))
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
