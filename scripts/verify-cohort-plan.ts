/**
 * 함께 측정할 경쟁사 계획(planCohortTargets)의 규칙을 확인한다 — 5칸, 대기, 중복, 다른 업종 id 겹침(별도 id), 기존 브랜드.
 * 가짜 브랜드만 쓰고 AI는 부르지 않는다.
 *
 * 왜: 경쟁사 편집 서랍의 「함께 측정 5/5 · 대기 N」이 실제 측정 대상과 어긋나면, 화면은 잰다고 하는데
 * 측정은 건너뛰는 경쟁사가 생긴다. 서랍과 측정이 같은 함수를 써야 하고, 그 함수의 칸 계산은 이전과 같아야 한다.
 *
 *   npx tsx scripts/verify-cohort-plan.ts
 */
import { MAX_AUTO_COHORT, planCohortTargets, selectCohortTargets, separateCompetitorId } from '../server/cohortPlan'
import { normalizeTenantDraft } from '../server/tenantRegistry'
import type { TenantConfig } from '../server/types'

const checks: [string, boolean][] = []
const ok = (label: string, cond: boolean) => checks.push([label, cond])

type Comp = { name: string; domains?: string[] }
const customer = (competitors: Comp[], extra: Partial<TenantConfig> = {}): TenantConfig =>
  normalizeTenantDraft({
    tenantId: 'cust',
    brandName: '가상 펜션',
    ownedDomains: ['cust.example'],
    industry: '펜션',
    region: '가상시',
    questionBankSize: 42,
    questionBankVersion: 'v5',
    competitors: competitors.map((c) => ({ name: c.name, domains: c.domains ?? [] })),
    ...extra,
  })
const other = (tenantId: string, brandName: string, industry: string, region: string, ownedDomains: string[] = []): TenantConfig =>
  normalizeTenantDraft({ tenantId, brandName, industry, region, ownedDomains, cohortOnly: true, questionBankVersion: 'v4' })

const six: Comp[] = ['가상 하나', '가상 둘', '가상 셋', '가상 넷', '가상 다섯', '가상 여섯'].map((name) => ({ name }))
const statuses = (t: TenantConfig, runtime: TenantConfig[]) => planCohortTargets(t, runtime).entries.map((e) => e.status).join(',')

// 1) 5칸 + 대기
{
  const t = customer(six)
  const plan = planCohortTargets(t, [t])
  ok('상한은 5칸', plan.cap === 5 && MAX_AUTO_COHORT === 5)
  ok('6곳이면 앞 5곳 함께 측정, 6번째 대기', statuses(t, [t]) === 'measured,measured,measured,measured,measured,waiting')
  ok('대기 줄은 칸을 차지하지 않는다', plan.entries[5].takesSlot === false)
  ok('측정 대상 5곳, 이름 해시 id', plan.targets.length === 5 && plan.targets.every((x) => x.tenantId.startsWith('comp-')))
  ok('새 초안은 고객의 질문지 버전과 업종·지역을 물려받는다', plan.targets.every((x) => x.questionBankVersion === 'v5' && x.industry === '펜션' && x.region === '가상시' && x.cohortOnly === true))
  ok('selectCohortTargets = plan.targets', JSON.stringify(selectCohortTargets(t, [t])) === JSON.stringify(plan.targets))
}

// 2) 같은 이름 두 줄 — 자르기 전에 걸러져 칸을 차지하지 않는다(6번째가 측정에 들어온다)
{
  const t = customer([six[0], six[0], ...six.slice(1)])
  const plan = planCohortTargets(t, [t])
  ok('중복 줄은 duplicate, 칸 안 씀', plan.entries[1].status === 'duplicate' && !plan.entries[1].takesSlot)
  ok('중복이 빠지면 6번째 줄까지 함께 측정, 7번째 대기', plan.targets.length === 5 && plan.entries[5].status === 'measured' && plan.entries[6].status === 'waiting')
}

// 3) 다른 업종 브랜드와 id가 겹치면 — 그 브랜드는 건드리지 않고 업종을 붙인 별도 id로 따로 잰다(2026-12-10 kt HCN)
{
  const t = customer([{ name: '가상 통신', domains: ['kt.example'] }, ...six.slice(1)])
  const telecom = other('kt', '가상 테이블오더', '테이블오더', '국내', ['kt.co.example'])
  const plan = planCohortTargets(t, [t, telecom])
  const first = plan.entries[0]
  const sepId = separateCompetitorId('kt', t)
  ok('별도 id는 원래 id + 업종 꼬리표', sepId.startsWith('kt-x') && sepId !== 'kt')
  ok('별도 id는 업종이 같으면 늘 같고, 업종이 다르면 다르다', sepId === separateCompetitorId('kt', customer([])) && sepId !== separateCompetitorId('kt', customer([], { industry: '호텔' })))
  ok('겹친 줄은 별도 id로 measured, 칸 씀', first.status === 'measured' && first.takesSlot && first.targetTenantId === sepId)
  ok('겹친 상대는 separateFrom에 기록, collision 아님', first.separateFrom?.tenantId === 'kt' && first.separateFrom.industry === '테이블오더' && !first.collidesWith)
  const target = plan.targets.find((x) => x.tenantId === sepId)
  ok('별도 초안은 고객 업종 · 지역 · 시험지 · 경쟁사 전용, 홈페이지 그대로', target?.industry === '펜션' && target.region === '가상시' && target.questionBankVersion === 'v5' && target.cohortOnly === true && target.ownedDomains[0] === 'kt.example')
  ok('겹친 기존 브랜드는 측정 대상에 없다', !plan.targets.some((x) => x.tenantId === 'kt'))
  ok('5곳 함께 측정, 6번째 대기', plan.targets.length === 5 && plan.entries[5].status === 'waiting')

  // 다음 측정 — 지난번 만든 별도 브랜드를 홈페이지로 다시 찾아 이어 잰다
  const made = { ...other(sepId, '가상 통신', '펜션', '가상시', ['kt.example']) } as TenantConfig
  const again = planCohortTargets(t, [t, telecom, made]).entries[0]
  ok('다음 측정은 같은 별도 브랜드로 이어 잰다', again.status === 'measured' && again.targetTenantId === sepId && again.existing?.tenantId === sepId)
  ok('다음 측정에도 겹친 상대를 알린다', again.separateFrom?.tenantId === 'kt')

  // 별도 id마저 다른 업종 브랜드가 쓰고 있으면 예전처럼 재지 않는다(칸은 차지)
  const taken = other(sepId, '가상 다른 곳', '세탁', '국내')
  const blocked = planCohortTargets(t, [t, telecom, taken])
  ok('별도 id도 겹치면 collision, 칸 씀', blocked.entries[0].status === 'collision' && blocked.entries[0].takesSlot && blocked.entries[0].collidesWith?.tenantId === 'kt')
  ok('그때는 4곳만 함께 측정하고 6번째는 대기', blocked.targets.length === 4 && blocked.entries[5].status === 'waiting')
}

// 3-1) 영어 측정 고객 — -en id가 다른 업종 영어 브랜드와 겹치면 별도 id도 -en 뒤에 붙는다
{
  const t = customer([{ name: 'Fake Clinic', domains: ['clinic.example'] }], { questionLanguage: 'en' })
  const clash = { ...other('clinic-en', 'Fake Hotel', '호텔', '서울 (영어 질문)'), questionLanguage: 'en' } as TenantConfig
  const e = planCohortTargets(t, [t, clash]).entries[0]
  ok('영어 별도 id', e.status === 'measured' && e.targetTenantId?.startsWith('clinic-en-x') === true && e.separateFrom?.tenantId === 'clinic-en')
  ok('언어가 다르면 별도 id도 다르다', separateCompetitorId('clinic', t) !== separateCompetitorId('clinic', customer([])))
}

// 4) 같은 업종 다른 지역 기존 브랜드(도메인 일치) — 그 브랜드 설정으로 재고 다른 지역이라고 표시한다
{
  const t = customer([{ name: '가상 하나', domains: ['far.example'] }, ...six.slice(1, 5)])
  const far = other('far', '가상 원정', '펜션', '먼 곳', ['far.example'])
  const plan = planCohortTargets(t, [t, far])
  const first = plan.entries[0]
  ok('기존 브랜드로 측정', first.status === 'measured' && first.targetTenantId === 'far' && first.existing?.tenantId === 'far')
  ok('다른 지역이면 otherRegion', first.otherRegion === true)
  ok('기존 브랜드는 자기 설정(v4)·autoCohort false로 잰다', plan.targets[0].questionBankVersion === 'v4' && plan.targets[0].autoCohort === false)
}

// 5) 같은 코호트 기존 브랜드(id 일치) — 다른 지역 표시가 없다
{
  const t = customer(six.slice(0, 2))
  const id = planCohortTargets(t, [t]).entries[0].draftId!
  const same = other(id, '가상 하나', '펜션', '가상시')
  const first = planCohortTargets(t, [t, same]).entries[0]
  ok('같은 코호트 기존 브랜드', first.existing?.tenantId === id && first.otherRegion === undefined)
}

// 6) 도메인 둘이 같은 기존 브랜드로 이어지면 둘째 줄은 칸을 쓰는 duplicate
{
  const t = customer([{ name: '가상 하나', domains: ['a.example'] }, { name: '가상 하나 별관', domains: ['b.example'] }, ...six.slice(2)])
  const both = other('ab', '가상 하나', '펜션', '가상시', ['a.example', 'b.example'])
  const plan = planCohortTargets(t, [t, both])
  ok('둘째 줄 duplicate, 칸 씀', plan.entries[1].status === 'duplicate' && plan.entries[1].takesSlot)
  ok('측정 대상 4곳, 6번째 대기', plan.targets.length === 4 && plan.entries[5].status === 'waiting')
}

// 7) 영어 측정 고객의 경쟁사는 -en
{
  const t = customer(six.slice(0, 1), { questionLanguage: 'en' })
  ok('영어 측정이면 id에 -en', planCohortTargets(t, [t]).entries[0].draftId!.endsWith('-en'))
}

// 8) 이름 없는 줄(정규화를 거치지 않은 설정)은 unnamed, 칸 안 씀
{
  const t = { ...customer(six.slice(0, 2)), competitors: [{ name: '', aliases: [], domains: [] }, { name: '가상 하나', aliases: ['가상 하나'], domains: [] }] }
  const plan = planCohortTargets(t, [t])
  ok('이름 없는 줄 unnamed', plan.entries[0].status === 'unnamed' && !plan.entries[0].takesSlot && plan.targets.length === 1)
}

// 9) 고객 엔진이 바뀐 뒤 — 같은 코호트의 옛 경쟁사 초안(경쟁사로만 잼)은 고객과 같은 엔진으로 잰다. 고객 브랜드 · 다른 지역 브랜드는 자기 엔진.
{
  const t = customer(six.slice(0, 3), { engines: ['openai', 'gemini', 'perplexity'] })
  const [a, b] = planCohortTargets(t, [t]).entries.map((e) => e.draftId!)
  const stale = { ...other(a, '가상 하나', '펜션', '가상시'), engines: ['openai', 'perplexity'] } as TenantConfig
  const owner = { ...other(b, '가상 둘', '펜션', '가상시'), cohortOnly: false, engines: ['gemini'] } as TenantConfig
  const far = { ...other('far', '가상 셋', '펜션', '먼 곳', ['far.example']), engines: ['perplexity'] } as TenantConfig
  const tt = { ...t, competitors: [...t.competitors.slice(0, 2), { name: '가상 셋', aliases: ['가상 셋'], domains: ['far.example'] }] }
  const targets = planCohortTargets(tt, [tt, stale, owner, far]).targets
  const engines = (id: string) => targets.find((x) => x.tenantId === id)?.engines.join()
  ok('같은 코호트 옛 경쟁사 초안은 고객 엔진(openai · gemini · perplexity)으로', engines(a) === 'openai,gemini,perplexity')
  ok('고객 브랜드는 자기 엔진 그대로', engines(b) === 'gemini')
  ok('다른 지역 브랜드는 자기 엔진 그대로', engines('far') === 'perplexity')
}

let failed = 0
for (const [label, pass] of checks) {
  console.log(`${pass ? '✓' : '✗'} ${label}`)
  if (!pass) failed += 1
}
if (failed > 0) {
  console.error(`\n${failed}건 실패`)
  process.exit(1)
}
console.log(`\n모두 통과 (${checks.length}건)`)
