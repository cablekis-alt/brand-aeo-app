// 설치본 대신 node로 앱 서버를 띄운다 — 스마트 앱 컨트롤이 설치본 실행 파일(과 .ps1 스크립트)을 막을 때 쓴다(2026-12-04).
// 설치본(electron/main.cjs)과 같은 환경: 데이터는 userData, 키는 실행파일 옆 .env → userData/.env → 설치본 bundled.env 순서(앞이 우선).
// 화면 · 서버는 저장소 빌드(dist/ · dist-electron/server.cjs)를 쓴다 — 먼저 npm run build, npm run electron:server.
// 쓰는 법: node scripts/run-local-app.mjs  → Chrome에서 http://localhost:4000 (끝낼 때 Ctrl+C)
// 데스크톱 창 전용 기능(화면 캡처 · 지도 그림 · 자동 업데이트 · 앱 안 키 입력)은 이 방법으로는 안 된다.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = path.join(process.env.APPDATA ?? '', 'brand-aeo-app')
const installDir = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Web4AI Brand AEO')
const server = path.join(repo, 'dist-electron', 'server.cjs')
const staticDir = path.join(repo, 'dist')

const fail = (msg) => {
  console.error(msg)
  process.exit(1)
}
if (!existsSync(server)) fail(`서버 빌드가 없습니다: ${server} — npm run electron:server 를 먼저 실행하세요.`)
if (!existsSync(path.join(staticDir, 'index.html'))) fail(`화면 빌드가 없습니다: ${staticDir} — npm run build 를 먼저 실행하세요.`)
if (!existsSync(userData)) fail(`앱 데이터 폴더가 없습니다: ${userData}`)

// dotenv는 이미 있는 값을 덮지 않는다 — 앞 파일이 우선(설치본 loadEnvForPackaged와 같은 순서). 값은 찍지 않는다.
for (const file of [path.join(installDir, '.env'), path.join(userData, '.env'), path.join(installDir, 'resources', 'bundled.env')]) {
  if (!existsSync(file)) continue
  const r = dotenv.config({ path: file, quiet: true })
  console.log(`[env] 읽음 ${file} (변수 ${Object.keys(r.parsed ?? {}).length}개)`)
}

// 설치본과 같은 기본값(.env에 있으면 그 값을 쓴다).
process.env.JUDGE_ENGINE ||= 'gemini'
process.env.GEMINI_MODEL ||= 'gemini-3.7-flash'

process.env.PORT = '4000'
process.env.ELECTRON_STATIC_DIR = staticDir
process.env.APP_DATA_DIR = userData
process.env.SEED_DATA_DIR = path.join(repo, 'src', 'data')
process.env.BUNDLED_COHORT_BANK_DIR = path.join(repo, 'cohort-banks')
// 서버 번들 안의 dotenv/config가 저장소 .env를 읽지 않게, 이미 읽은 userData/.env를 가리킨다.
process.env.DOTENV_CONFIG_PATH = path.join(userData, '.env')

console.log(`[data] APP_DATA_DIR = ${userData}`)
console.log('앱 서버를 띄웁니다 — Chrome에서 http://localhost:4000 을 여세요. 끝낼 때는 이 창에서 Ctrl+C.')
process.chdir(repo)
createRequire(import.meta.url)(server)
