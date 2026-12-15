/**
 * 판정 모델이 경쟁사 · 다른 등록 브랜드 주소를 자사로 적은 지난 기록을 브랜드마다 바로잡는다(server/ownedDomainsEditor.ts fixForeignOwned).
 * 기본은 미리보기(쓰지 않음) — 브랜드 · 주차 · 바꿀 인용 수 · 점수 변화를 보여 준다. --apply를 붙이면 백업한 뒤 쓴다.
 * 앱(설치본)을 끈 뒤 APP_DATA_DIR를 앱 데이터 폴더로 두고 돌린다 — 앱이 켜져 있으면 캐시가 옛 값을 다시 쓸 수 있다.
 *
 *   APP_DATA_DIR=<앱 데이터 폴더> npx tsx scripts/fix-foreign-owned.ts [--apply] [--tenant id,id]
 */
if (!process.env.APP_DATA_DIR) {
  console.error('APP_DATA_DIR(앱 데이터 폴더)를 지정하세요.')
  process.exit(1)
}
process.env.BLOB_READ_WRITE_TOKEN = ''
process.env.BLOB_STORE_ID = ''

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const only = args.includes('--tenant') ? (args[args.indexOf('--tenant') + 1] ?? '').split(',').filter(Boolean) : null

const { loadRuntimeTenants } = await import('../server/tenantRegistry')
const { fixForeignOwned } = await import('../server/ownedDomainsEditor')
const { FileResultStore } = await import('../server/store')
const store = new FileResultStore()

const tenants = (await loadRuntimeTenants()).filter((t) => !only || only.includes(t.tenantId))
let brands = 0
for (const t of tenants) {
  const r = await fixForeignOwned(t.tenantId, store, apply)
  if (r.changed + r.runChanged === 0) continue
  brands += 1
  const weeks = r.weeks
    .filter((w) => w.promoted > 0 || w.runPromoted > 0 || w.scoreBefore !== w.scoreAfter)
    .map((w) => `${w.weekOf} ${w.promoted}건 · 자사 인용률 ${(w.rateBefore * 100).toFixed(1)}→${(w.rateAfter * 100).toFixed(1)}% · 점수 ${w.scoreBefore}→${w.scoreAfter}`)
  console.log(`${t.brandName} (${t.tenantId}) — 주 파일 ${r.changed}건 · 회차 ${r.runs}개 ${r.runChanged}건 · 순위 다시 셀 주 ${r.cohortWeeks}`)
  for (const w of weeks) console.log(`  ${w}`)
  for (const s of r.skipped) console.log(`  (점수 그대로) ${s}`)
  if (r.backupDir) console.log(`  백업 ${r.backupDir} · 순위 다시 셈 ${r.ranksUpdated}`)
}
console.log(`\n${apply ? '적용' : '미리보기'} — 바뀌는 브랜드 ${brands}곳 / ${tenants.length}곳`)
