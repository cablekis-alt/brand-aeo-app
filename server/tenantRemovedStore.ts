import { readFile } from 'node:fs/promises';
import { stateFilePath } from './appPaths.js';
import { planCohortTargets } from './cohortPlan.js';
import { removeMeasureRequest } from './measureRequests.js';
import { clearMeasureFailures, measureInFlight } from './measureTracker.js';
import { readOverlay, writeOverlay } from './tenantOverlay.js';
import { deleteTenantLocally, findBakedTenant, isBakedTenant, loadRuntimeTenants, reconcileTenantCohorts, removeOverlayTenant } from './tenantRegistry.js';
import { removeDeletedTenant } from './tenantTombstone.js';
import { queueTenantWrite, writeJsonAtomic } from './tenantWriteQueue.js';
import { sameCohort, sharesSite } from '../src/lib/brandVariant.js';
import type { ResultStore } from './store.js';
import type { TenantConfig } from './types.js';

/**
 * 브랜드 삭제 — 지우기 전 미리보기와, 지운 브랜드를 설정째 되살리기(상용화 UI 3차 U15, 결정 S2-2).
 *
 * 삭제는 툼스톤을 달고 오버레이에서 설정(경쟁사 · 수집 엔진 · 시장 범위)을 뺀다. 측정 기록(data/<id>/)은 남지만 설정은 사라져,
 * 실수로 지우면 다시 등록하고 경쟁사를 다시 넣어야 했다. 지우기 직전의 오버레이 설정을 이 PC의 tenants.removed.json에 남겨 두고,
 * 되살리면 오버레이와 툼스톤을 지우기 전으로 돌리고 같은 코호트 순위를 다시 매긴다. 고객 설정이 들어 있어 저장소에 올리지 않는다.
 */

export interface RemovedTenant {
  tenantId: string;
  brandName: string;
  industry: string;
  region: string;
  removedAt: string;
  /** 지우기 직전의 오버레이 설정 — 없으면 저장소 설정(tenants.config.json)의 브랜드라 툼스톤만 걷으면 된다. */
  overlay: TenantConfig | null;
  /** 지우기 직전 브랜드의 모습(목록에 보이던 설정) — 되살릴 때 같은 홈페이지 · 비교 그룹 검사에 쓴다(옛 백업에는 없다). */
  snapshot?: TenantConfig;
  /** 고객 브랜드를 지울 때 함께 지운 경쟁사면 그 고객 id — 「지운 브랜드」 목록에 따로 보이지 않고, 고객을 되살리면 함께 돌아온다. */
  removedWith?: string;
  /** 이 고객과 함께 지운 경쟁사 id. */
  cascaded?: string[];
}

/** 고객 브랜드를 지울 때 경쟁사를 어떻게 하나 — 그 고객만 재던 곳은 함께 지우고, 다른 고객도 재는 곳은 그 고객 쪽에 남긴다. */
export interface CompetitorCascade {
  remove: { tenantId: string; brandName: string }[];
  keep: { tenantId: string; brandName: string; usedBy: string[] }[];
}

/** 고객이 재는(또는 칸이 나면 잴) 경쟁사 브랜드 id — 측정 계획(cohortPlan.ts)의 measured 줄과 대기 줄을 한 줄씩 다시 계획해 찾는다. */
function targetIds(customer: TenantConfig, runtime: TenantConfig[]): string[] {
  if (customer.autoCohort === false) return [];
  const out: string[] = [];
  for (const e of planCohortTargets(customer, runtime).entries) {
    const line = customer.competitors[e.index];
    const resolved = e.status === 'waiting' && line ? planCohortTargets({ ...customer, competitors: [line] }, runtime).entries[0] : e;
    const id = resolved?.targetTenantId;
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * 고객 브랜드를 지울 때 함께 지울 경쟁사와 남길 경쟁사(2026-12-02 사용자 결정). 경쟁사 측정 브랜드(cohortOnly)만 지운다 — 다른 고객 브랜드를
 * 경쟁사로 재던 줄(예: 삼성서울병원)은 그 브랜드를 지우지 않는다. 다른 고객도 재는 경쟁사는 그 고객의 경쟁사로 남긴다.
 */
export function competitorCascade(tenant: TenantConfig, runtime: TenantConfig[]): CompetitorCascade {
  const out: CompetitorCascade = { remove: [], keep: [] };
  if (tenant.cohortOnly) return out;
  const others = runtime.filter((t) => !t.cohortOnly && t.tenantId !== tenant.tenantId);
  const usedBy = new Map<string, string[]>();
  for (const o of others) for (const id of targetIds(o, runtime)) usedBy.set(id, [...(usedBy.get(id) ?? []), o.brandName]);
  for (const id of targetIds(tenant, runtime)) {
    const t = runtime.find((x) => x.tenantId === id);
    if (!t?.cohortOnly) continue;
    const users = usedBy.get(id);
    if (users?.length) out.keep.push({ tenantId: id, brandName: t.brandName, usedBy: [...new Set(users)] });
    else out.remove.push({ tenantId: id, brandName: t.brandName });
  }
  return out;
}

const FILE = stateFilePath('tenants.removed.json');
const MAX_REMOVED = 50;
const QUEUE = '__tenants.removed__';

export class TenantRestoreError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TenantRestoreError';
    this.status = status;
  }
}

export async function readRemovedTenants(): Promise<RemovedTenant[]> {
  let text: string;
  try {
    text = await readFile(FILE, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  try {
    const data: unknown = JSON.parse(text);
    return Array.isArray(data) ? (data as RemovedTenant[]).filter((r) => typeof r?.tenantId === 'string') : [];
  } catch (err) {
    console.error('[tenantRemovedStore] tenants.removed.json이 깨져 지운 브랜드 목록을 비운 채로 보입니다:', err);
    return [];
  }
}

/** 지우기 직전에 남긴다 — 같은 브랜드는 가장 최근 것 하나만, 최근 50곳까지. */
export function addRemovedTenant(entry: RemovedTenant): Promise<void> {
  return queueTenantWrite(QUEUE, async () => {
    const list = (await readRemovedTenants()).filter((r) => r.tenantId !== entry.tenantId);
    await writeJsonAtomic(FILE, [entry, ...list].slice(0, MAX_REMOVED));
  });
}

/**
 * 이 PC(로컬 · 패키징)에서 브랜드를 지운다 — 화면의 「빼기」(DELETE /api/tenants)와 v0.4.49 시작 때 한 번 하는 군산각 전국형 지우기
 * (brandUnify.ts removeNationalOnce)가 같이 쓴다. 측정 중인지는 부르는 쪽이 먼저 본다.
 *
 * 1. 되살리기용으로 지우기 **전에** 설정(오버레이)과 지우기 직전 모습을 남긴다. 남기지 못하면 지우지 않는다(지운 뒤에 남기다 실패하면
 *    경쟁사 · 엔진 설정을 되돌릴 길이 없다).
 * 2. 오버레이 · 측정 대기열에서 빼고, 툼스톤을 달고 그 브랜드가 든 코호트 순위를 다시 매기고(deleteTenantLocally), 「최근 실패」 줄을
 *    지운다(다시 잴 길이 없어 남겨 두면 늘 보인다). 측정 기록(data/<id>/)은 지우지 않는다 — 「되살리기」로 돌아온다.
 * 중간에 멈추면 브랜드가 아직 목록에 있을 때 남긴 백업을 거두고 던진다(설정이 이미 빠졌으면 되살리기용으로 둔다).
 */
export async function deleteTenantOnThisPc(
  tenantId: string,
  store: ResultStore,
  /** cascade: 고객이면 그 고객만 재던 경쟁사도 함께 지운다(화면의 「삭제」). removedWith: 함께 지우는 경쟁사의 고객 id. */
  opts: { cascade?: boolean; removedWith?: string } = {},
): Promise<{ removedFromOverlay: boolean; ranksUpdated: number; cascaded: { tenantId: string; brandName: string }[] }> {
  const findTenant = async () => (await loadRuntimeTenants()).find((t) => t.tenantId === tenantId);
  let before: TenantConfig | undefined;
  let cascade: CompetitorCascade = { remove: [], keep: [] };
  try {
    const runtime = await loadRuntimeTenants();
    before = runtime.find((t) => t.tenantId === tenantId);
    if (before && opts.cascade) cascade = competitorCascade(before, runtime);
    if (before) {
      const overlayEntry = (await readOverlay()).find((t) => t.tenantId === tenantId) ?? null;
      await addRemovedTenant({
        tenantId,
        brandName: before.brandName,
        industry: before.industry,
        region: before.region,
        removedAt: new Date().toISOString(),
        overlay: overlayEntry,
        snapshot: before,
        ...(opts.removedWith ? { removedWith: opts.removedWith } : {}),
        ...(cascade.remove.length ? { cascaded: cascade.remove.map((c) => c.tenantId) } : {}),
      });
    }
  } catch (err) {
    throw new Error(`되살릴 수 있게 설정을 남기지 못해 지우지 않았습니다: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  try {
    const { removed } = await removeOverlayTenant(tenantId);
    await removeMeasureRequest(tenantId);
    // 베이크 여부와 관계없이 툼스톤으로 즉시 삭제 — 앱에서 등록한 브랜드도 측정 데이터가 남으므로 툼스톤이 없으면 코호트 순위에 계속 낀다.
    const { ranksUpdated } = await deleteTenantLocally(tenantId, store);
    clearMeasureFailures(tenantId);
    // 그 고객만 재던 경쟁사도 지운다 — 하나가 실패해도 고객 삭제는 끝난 것이라 나머지를 이어 지우고 남긴다(되살리기로 함께 돌아온다).
    const cascaded: { tenantId: string; brandName: string }[] = [];
    for (const c of cascade.remove) {
      try {
        await deleteTenantOnThisPc(c.tenantId, store, { removedWith: tenantId });
        cascaded.push(c);
      } catch (err) {
        console.error(`[tenants] ${tenantId}와 함께 지울 경쟁사 ${c.tenantId}를 지우지 못했습니다:`, err);
      }
    }
    return { removedFromOverlay: removed, ranksUpdated, cascaded };
  } catch (err) {
    if (before) {
      await findTenant()
        .then((still) => (still ? dropRemovedTenant(tenantId) : undefined))
        .catch((dropErr: unknown) => console.error(`[tenants] 멈춘 삭제의 백업을 거두지 못했습니다 ${tenantId}:`, dropErr));
    }
    throw err;
  }
}

/** 지우기 전 미리보기 — 측정 기록이 든 코호트와 주 수, 이 브랜드를 경쟁사로 재는 고객, 지금 측정 중인가. */
export interface TenantDeletePreview {
  tenantId: string;
  brandName: string;
  /** 저장소 설정의 브랜드(오버레이가 아닌) — 이 PC에서는 툼스톤으로 숨긴다. */
  baked: boolean;
  cohorts: { industry: string; region: string; weeks: number; firstWeekOf: string; lastWeekOf: string }[];
  competitorOf: { tenantId: string; brandName: string }[];
  /** 고객 브랜드면 함께 지울 경쟁사 · 다른 고객이 써서 남길 경쟁사. */
  competitors: CompetitorCascade;
  measuring: boolean;
}

export async function describeTenantDelete(tenantId: string, store: ResultStore): Promise<TenantDeletePreview | null> {
  const runtime = await loadRuntimeTenants();
  const tenant = runtime.find((t) => t.tenantId === tenantId);
  if (!tenant) return null;
  const history = await store.getScorecardHistory(tenantId, Number.MAX_SAFE_INTEGER);
  const byCohort = new Map<string, TenantDeletePreview['cohorts'][number]>();
  for (const card of history) {
    const key = `${card.industry}|${card.region}`;
    const cur = byCohort.get(key);
    if (!cur) byCohort.set(key, { industry: card.industry, region: card.region, weeks: 1, firstWeekOf: card.weekOf, lastWeekOf: card.weekOf });
    else {
      cur.weeks += 1;
      if (card.weekOf < cur.firstWeekOf) cur.firstWeekOf = card.weekOf;
      if (card.weekOf > cur.lastWeekOf) cur.lastWeekOf = card.weekOf;
    }
  }
  const competitorOf = runtime
    .filter((t) => !t.cohortOnly && t.tenantId !== tenantId && t.autoCohort !== false && t.competitors.length > 0)
    .filter((t) => planCohortTargets(t, runtime).entries.some((e) => e.targetTenantId === tenantId))
    .map((t) => ({ tenantId: t.tenantId, brandName: t.brandName }));
  return {
    tenantId,
    brandName: tenant.brandName,
    baked: await isBakedTenant(tenantId),
    cohorts: [...byCohort.values()],
    competitorOf,
    competitors: competitorCascade(tenant, runtime),
    measuring: measureInFlight(),
  };
}

/**
 * 지운 브랜드를 되살린다 — 오버레이 설정을 되돌리고 툼스톤을 걷은 뒤, 그 브랜드가 든 코호트 순위를 다시 매긴다. 같은 id가 이미 있거나
 * 같은 홈페이지 · 코호트의 고객 브랜드가 다시 등록돼 있으면(registerTenant와 같은 규칙) 409, 측정 중이면 409.
 */
export async function restoreRemovedTenant(tenantId: string, store: ResultStore): Promise<RemovedTenant> {
  if (measureInFlight()) throw new TenantRestoreError(409, '측정이 진행 중이에요. 끝난 뒤에 되살려 주세요.');
  const entry = (await readRemovedTenants()).find((r) => r.tenantId === tenantId);
  if (!entry) throw new TenantRestoreError(404, '지운 브랜드 목록에 없습니다.');
  const runtime = await loadRuntimeTenants();
  if (runtime.some((t) => t.tenantId === tenantId)) {
    // 같은 ID로 다시 등록했거나 다른 고객의 경쟁사로 다시 잰 뒤다 — 되살릴 것이 없으니 목록에서 뺀다(남겨 두면 늘 409).
    await dropRemovedTenant(tenantId);
    throw new TenantRestoreError(409, `같은 ID의 브랜드가 이미 다시 있어 「지운 브랜드」에서 뺐습니다: ${tenantId}`);
  }
  // 같은 홈페이지 · 비교 그룹 검사는 지우기 직전 모습으로 — 저장소 설정 브랜드(오버레이가 없음)도 같은 규칙을 탄다. 모습을 남기기
  // 전의 백업이면 저장소 설정에서 찾는다.
  const shape = entry.overlay ?? entry.snapshot ?? (await findBakedTenant(tenantId)) ?? null;
  if (!shape) throw new TenantRestoreError(409, '이 백업에는 브랜드 설정이 없어 되살릴 수 없습니다.');
  if (!shape.cohortOnly) {
    const twin = runtime.find((t) => !t.cohortOnly && sharesSite(t, shape) && sameCohort(t, shape));
    if (twin) {
      throw new TenantRestoreError(409, `같은 홈페이지 · 비교 그룹의 브랜드가 이미 있습니다: ${twin.brandName}(${twin.industry} · ${twin.region})`);
    }
  }
  if (entry.overlay) {
    const overlay = await readOverlay();
    if (!overlay.some((t) => t.tenantId === tenantId)) await writeOverlay([...overlay, entry.overlay]);
  }
  await removeDeletedTenant(tenantId);
  await reconcileTenantCohorts(tenantId, store);
  await dropRemovedTenant(tenantId);
  // 함께 지운 경쟁사도 되살린다 — 이미 다시 있거나(다른 고객이 다시 잼) 되살릴 수 없으면 건너뛴다(고객은 이미 돌아왔다).
  for (const c of (await readRemovedTenants()).filter((r) => r.removedWith === tenantId)) {
    try {
      await restoreRemovedTenant(c.tenantId, store);
    } catch (err) {
      console.error(`[tenants] ${tenantId}와 함께 지운 경쟁사 ${c.tenantId}를 되살리지 못했습니다:`, err);
    }
  }
  return entry;
}

/** 지운 브랜드 목록에서 뺀다 — 되살렸거나, 같은 ID가 다시 생겼거나, 지우기가 끝나지 못했을 때. */
export function dropRemovedTenant(tenantId: string): Promise<void> {
  return queueTenantWrite(QUEUE, async () => {
    const list = await readRemovedTenants();
    if (list.some((r) => r.tenantId === tenantId)) await writeJsonAtomic(FILE, list.filter((r) => r.tenantId !== tenantId));
  });
}
