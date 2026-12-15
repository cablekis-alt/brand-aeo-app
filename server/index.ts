import 'dotenv/config';
import { execSync } from 'node:child_process';
import path from 'node:path';
import express from 'express';
import { connect as netConnect } from 'node:net';
import { packagedDataMode } from './appPaths.js';
import { seedFirstRunIfEmpty } from './seedFirstRun.js';
import { runBrandUnify } from './brandUnify.js';
import { collectPage } from './aeo/collectPage.js';
import { inferAddressViaSearch, inferAliases, inferBrandFields, inferBrandFromDomain, inferBrandFromName, inferCompetitors, inferIntlAliases, inferMarketScope, inferQuestionProfile } from './brandInference.js';
import { normalizeTenantScope, writeTenantScope } from './tenantScopeStore.js';
import { readPublishSettings, updatePublishSettings } from './publishSettingsStore.js';
import { createExtraArticle, ExtraArticlesError, patchExtraArticle, readExtraArticles } from './extraArticles.js';
import { checkProbeAction, readProbePlan, writerGroupOf } from './probePlanStore.js';
import { normalizePublishSettings } from '../src/lib/publishSettings.js';
import { competitorReachOf, inferMarketOf } from '../src/lib/brandMarket.js';
import { MARKET_SCOPES, type MarketScope } from '../src/prompts/types.js';
import { fetchAiReferrals } from './gaReferrals.js';
import { ciSyncEnabled, describeRepo, syncFromCi } from './ciSync.js';
import { tagJourneyStages } from './journeyStage.js';
import { tagQuestionTopics } from './questionTopic.js';
import { generateBrief, readBriefs } from './contentBrief.js';
import { adaptForChannel, readAdaptations } from './channelAdapt.js';
import { buildPortfolio } from './portfolio.js';
import { describeProfileEditor, planProfileEdit, saveProfileEdit } from './brandProfileEditor.js';
import { describeQuestionProfile, planRegenerate, saveQuestionProfile, saveRegenerate } from './questionProfileEditor.js';
import { describeOwnedDomains, planOwnedDomains, saveOwnedDomains } from './ownedDomainsEditor.js';
import {
  buildEditorState,
  checkEditorIndustry,
  EditorError,
  markEditorIndustry,
  planEdit,
  questionRewriteContext,
  resetEdit,
  saveEdit,
  undoEdit,
} from './competitorEditor.js';
import { draftCompetitorRewrites } from './competitorRewrite.js';
import { readCompetitorOverride } from './tenantCompetitorsStore.js';
import { describeTenantConflict, promoteCompetitor, registerVariant } from './tenantPromote.js';
import {
  DraftChangedError,
  generateDraft,
  readDrafts,
  applyPhotoCredits,
  saveAutoPhotoPicks,
  saveEditedDraft,
  saveEvidence,
  saveGapFills,
  savePhotoPicks,
  samePhotoPlace,
  type AutoPhotoEntry,
  type AutoPhotoReplace,
  type PhotoCreditPatch,
} from './contentDraft.js';
import { createFactGuard } from './factGuard.js';
import { fetchSitePhoto } from './sitePhoto.js';
import { publicCollectorError } from './aeo/networkSafety.js';
import {
  canonicalPhotoSrc,
  cleanPhotoAlt,
  exportPhotoPicks,
  isPhotoMedical,
  MAX_REMOVED_SRCS,
  needsPhotoCredit,
  normSlotAlt,
  PHOTO_LIMITS,
  photoCreditState,
  photosAllowed,
  publicPhotoFields,
  publicPhotosAllowed,
  type PhotoPick,
  type PublicPhotoFields,
} from '../src/lib/articlePhotos.js';
import { AUTO_PICK_RULES, autoCandidateSkip, ownerPickAllowed, ownPhotoExempt, placeKey, productScreenSlotOf } from '../src/lib/photoAutoPick.js';
import {
  findScreenVariant,
  isScreenShotId,
  parseScreenAppSrc,
  photoRepeatKey,
  screenAlt,
  screenAppSrc,
  screenProfileFor,
  screenSaveAllowed,
  screenUrl,
  type ScreenShot,
} from '../src/lib/screenCapture.js';
import {
  captureErrorStatus,
  captureScreenShot,
  readScreenFile,
  readScreenShots,
  ScreenCaptureError,
  screenCaptureAvailable,
  screenFileForPick,
  screenShotView,
} from './screens.js';
import { MAP_CREDIT, isMapImageId, mapAppSrc, parseMapAppSrc } from '../src/lib/mapImage.js';
import { loadMapPoints, MapPointsError, readMapPoints } from './mapPoints.js';
import {
  drawMapVariant,
  MAP_UNAVAILABLE_MESSAGE,
  mapErrorStatus,
  mapFileForPick,
  mapImageView,
  MapRenderError,
  mapRenderAvailable,
  mapTextOf,
  readMapFile,
  readMapImages,
  type MapImageRecord,
} from './maps.js';
import { findRegionTourPhotos, findTourPhotos, scrubTourKey, tourApiConfigured, tourPhotoInfo } from './tourPhotos.js';
import { localRequestProblem, scrubSerpKey, serpApiAccountView, serpApiConfigured } from './serpApi.js';
import { describeLocalPhoto, describePhotoScenes, photoScenesConfigured, SCENE_MAX_NEW, SCENE_MAX_SRCS, scrubSceneKey } from './photoScenes.js';
import {
  addOwnerPhoto,
  OwnerPhotoError,
  ownerPhotoView,
  readOwnerPhotoFile,
  readOwnerPhotos,
  removeOwnerPhoto,
  setOwnerPhotoProductScreen,
  setOwnerPhotoScene,
  updateOwnerPhotoAlt,
} from './ownerPhotos.js';
import {
  cleanProductScreen,
  isOwnerPhotoId,
  OWNER_PHOTO_MAX_BYTES,
  ownerPhotoAppSrc,
  parseOwnerPhotoAppSrc,
  PRODUCT_SCREEN_MAX,
  type OwnerPhotoRecord,
  type OwnerProductScreen,
} from '../src/lib/ownerPhotos.js';
import { buildArticleEvidence, WEEK_OF } from './articleEvidence.js';
import { channelStyleOf } from '../src/prompts/b9d-channel-adapt.js';
import { briefFocusOf } from '../src/prompts/b9b-content-brief.js';
import { extractFactCandidates } from './factExtract.js';
import { normalizeFactGraph, readFactGraphFile, writeFactGraphFile } from './factGraphStore.js';
import { normalizeBrandPageUrl, writeBrandPageUrl } from './brandPageStore.js';
import { readSiteScores, urlBelongsToTenant, writeSiteScore } from './siteScoreStore.js';
import { getCohortTrend } from './cohortTrend.js';
import { getEngineTrend } from './engineTrend.js';
import { getUsageStats } from './usageStats.js';
import { readPricing, writePricing } from './pricingStore.js';
import { getRawAnswers } from './rawCallStore.js';
import { discoverBrands } from './competitorDiscovery.js';
import { normalizeEngineList, writeTenantEngines } from './tenantEnginesStore.js';
import { engineKeyStatus, globalCollectEngines } from './engineKeys.js';
import { findFactsForGaps } from './factForGaps.js';
import { configuredModels, getCheckEngineClient, getJudgeClient, getWriterClient, usedJudgeEngineId } from './engines/index.js';
import { cancelMeasureRun, canTriggerRemoteMeasure, listMeasureRuns, triggerGithubDelete } from './githubMeasure.js';
import { addMeasureRequest, readMeasureRequests, removeMeasureRequest } from './measureRequests.js';
import { addDeleteRequest, DELETE_QUEUE_SENTINEL } from './deleteRequests.js';
import { demoQuestionBank, demoScorecardHistory } from './demoData.js';
import { DemoResultStore } from './demoStore.js';
import { measureAndBake, measurePreview } from './measureAndBake.js';
import { normalizeRefreshWeeks, writeCompetitorRefreshWeeks } from './competitorRefreshStore.js';
import { readLocalMeasures } from './localMeasureLog.js';
import {
  MeasureCancelledError,
  beginMeasureRun,
  endMeasureRun,
  listActiveMeasures,
  listMeasureFailures,
  listRunRecords,
  measureInFlight,
  requestCancelActiveMeasures,
} from './measureTracker.js';
import { deleteTenantOnThisPc, describeTenantDelete, readRemovedTenants, restoreRemovedTenant, TenantRestoreError } from './tenantRemovedStore.js';
import { runWeeklyPipeline } from './pipeline.js';
import { getCitationBreakdown, getCitationSourceAnalysis, getEeatAnalysis, getRankingView } from './queries.js';
import { startScheduler } from './scheduler.js';
import { isActionStatus, readActionStates, sanitizeUrls, writeActionState } from './actionStates.js';
import { queueTenantWrite } from './tenantWriteQueue.js';
import { getPublishedHistory } from './publishedHistory.js';
import { IndexChecksError, setIndexCheck } from './indexChecks.js';
import { IndexAutoError, indexAutoStatus, planIndexAuto, saveIndexAutoSettings, startIndexAuto } from './indexAuto.js';
import { NaverIndexError, naverIndexStatus, startNaverIndex } from './naverIndex.js';
import {
  cancelGoogleAio,
  GoogleAioError,
  googleAioRunDetail,
  googleAioStatus,
  GOOGLE_SURFACE,
  isAioRunId,
  NAVER_SURFACE,
  planGoogleAio,
  rejudgeGoogleAio,
  saveGoogleAioSettings,
  saveAioTarget,
  googleAioUsage,
  startGoogleAio,
} from './googleAio.js';
import { readPublishStatus } from './publishStatus.js';
import { commitPostImport, listBlogPosts, PostImportError, readBlogSources, readPostForImport, saveBlogSources } from './postImport.js';
import { IGNORED_MAX, IgnoredListError, listIgnored, unignoreUrls } from './postImportIgnored.js';
import { parseUnignoreBody } from '../src/lib/postImport.js';
import { getRunHistory, MAX_RUN_WEEKS } from './runHistory.js';
import { previousRunAnswers } from './previousRun.js';
import { questionOpportunity } from './questionOpportunity.js';
import { briefHintsFor, orderByHints, type BriefHint } from '../src/lib/briefHints.js';
import { ContentFixUnreadableError, generateContentFix, hasFixDraft, readContentFixes, setContentFixApplied } from './contentFix.js';
import { contentFixEffects } from './contentFixEffect.js';
import { addExternalPost, ExternalPostsError, getExternalHistory, listExternalPosts, readOtherLedgers, updateExternalPost } from './externalPosts.js';
import {
  addPublishedPost,
  patchPublishedPost,
  PublishedPostsError,
  readPublishedPosts,
  type AddPostInput,
  type PatchPostInput,
} from './publishedPosts.js';
import { FileResultStore } from './store.js';
import {
  blobStoreEnabled,
  isBakedTenant,
  loadRuntimeTenants,
  normalizeTenantDraft,
  persistTenantForRuntime,
  registerTenant,
  removeOverlayTenant,
  toTenantSummary,
} from './tenantRegistry.js';
import type { TenantConfig } from './types.js';
import type { WeeklyScorecard } from '../src/prompts/b8-report.js';

const app = express();
app.use(express.json());
const store = new FileResultStore();
const PORT = process.env.PORT ?? 4000;

async function findTenant(tenantId: string): Promise<TenantConfig | undefined> {
  const tenants = await loadRuntimeTenants();
  return tenants.find((tenant) => tenant.tenantId === tenantId);
}

/**
 * 데모 데이터를 내려줄 때 응답에 표시한다. 화면(src/lib/dataSource.ts)이 이 헤더로 배너를 띄운다.
 *
 * 왜 필요한가. 아래 두 함수는 측정 전 주차를 조용히 데모로 바꿔 준다. 화면은 그걸 몰라서 데모
 * 숫자를 실제처럼 보여 줬고, 하루에 두 번 사람이 그걸 진짜로 읽었다. 오류가 아니라 "그럴듯한
 * 숫자"라서 더 위험하다. 데모 자체는 유지한다(빈 화면보다 낫다) — 대신 정직하게 표시한다.
 */
function markDemo(res: import('express').Response): void {
  res.setHeader('X-Data-Source', 'demo');
}

async function scorecardsFor(tenantId: string, res?: import('express').Response): Promise<WeeklyScorecard[]> {
  const history = await store.getScorecardHistory(tenantId, 12);
  if (history.length > 0) return history;
  if (res) markDemo(res);
  return demoScorecardHistory(tenantId);
}

/**
 * 파이프라인을 아직 돌리지 않은 주차는 파일 스토어가 비어 있다. 그럴 때만 데모 스토어로 넘겨서
 * 화면이 빈 상태로 남지 않게 한다 (배포 환경의 서버리스 함수와 같은 규칙). res를 주면 데모일 때
 * 헤더를 붙인다 — 모든 라우트가 넘기는 게 맞다.
 */
async function sourceFor(tenant: TenantConfig, weekOf: string, res?: import('express').Response) {
  const stored = await store.getQuestionAnalyses(tenant.tenantId, weekOf);
  if (stored.length > 0) return store;
  if (res) markDemo(res);
  return new DemoResultStore([tenant]);
}

// 앱(Electron)이 "이 포트의 서버가 정말 내 인프로세스 서버인가"를 확인하는 서명 엔드포인트.
// servesUi는 ELECTRON_STATIC_DIR이 설정돼 정적 UI를 서빙하는 서버에서만 true다 — 같은 포트를
// 다른 프로세스(개발용 dev 서버 등)가 점유하면 앱이 조용히 그쪽에 붙어 "Cannot GET /"가 뜬다.
app.get('/health', (_req, res) => {
  res.json({ ok: true, servesUi: Boolean(process.env.ELECTRON_STATIC_DIR), pid: process.pid });
});

// 로컬 백엔드 감지용. 배포(Vercel)는 api/health.ts가 같은 계약을 제공한다.
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    backend: 'express',
    canRegister: true,
    canMeasure: true,
    measureVia: 'local',
    servesUi: Boolean(process.env.ELECTRON_STATIC_DIR),
    // 엔진 선택 화면이 쓰는 값. 키는 존재 여부만 나간다 — 값은 절대 싣지 않는다.
    engineKeys: engineKeyStatus(),
    collectEngines: globalCollectEngines(),
    // 관광공사 사진(3단계)을 쓸 수 있는가 — 이 PC에 TourAPI 키가 있는지만(값은 싣지 않는다). 웹(api/health.ts)에는 없어 화면이 건너뛴다.
    tourApi: tourApiConfigured(),
    // SerpAPI(색인 자동 확인 등)를 쓸 수 있는가 — 이 PC에 키가 있는지만(값은 싣지 않는다). 웹(api/health.ts)에는 없어 화면이 숨긴다.
    serpApi: serpApiConfigured(),
    // 사진 장면(비전 모델)을 읽을 수 있는가 — 이 PC에 Claude 키가 있는지만(값은 싣지 않는다). 웹(api/health.ts)에는 없어 화면이 장면 없이 고른다.
    photoScenes: photoScenesConfigured(),
    // 자사 화면을 찍을 수 있는가 — 설치한 데스크톱 앱(서버가 utilityProcess)에서만 true(server/screens.ts). 웹 · dev에는 없거나 false라
    // 화면이 「화면 찍기」를 숨긴다. 찍어 둔 화면은 그래도 쓴다.
    screens: screenCaptureAvailable(),
    // 군산 지도를 그릴 수 있는가 — 설치한 데스크톱 앱(서버가 utilityProcess)에서만 true(server/maps.ts). 웹 · dev에는 없거나 false.
    maps: mapRenderAvailable(),
  });
});

app.get('/api/tenants', async (req, res) => {
  const tenants = await loadRuntimeTenants();
  // 기본은 브랜드 드롭다운용(경쟁사 제외). ?all=1이면 측정 대상 선택용으로 전부 준다.
  const all = req.query.all === '1' || req.query.all === 'true';
  const picked = all ? tenants : tenants.filter((tenant) => !tenant.cohortOnly);
  res.json(picked.map((tenant) => ({ ...toTenantSummary(tenant), cohortOnly: Boolean(tenant.cohortOnly) })));
});

// 브랜드 삭제 미리보기 — 측정 기록이 든 비교 그룹과 주 수, 이 브랜드를 경쟁사로 재는 고객, 지금 측정 중인가. 읽기만 한다(Express 전용).
app.get('/api/tenants/:tenantId/delete-preview', async (req, res) => {
  try {
    const preview = await describeTenantDelete(req.params.tenantId, store);
    if (!preview) {
      res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
      return;
    }
    res.json(preview);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 지운 브랜드 — 되살릴 수 있는 목록(tenants.removed.json). Express 전용.
app.get('/api/tenants/removed', async (_req, res) => {
  try {
    // 설정 본문(overlay)은 내보내지 않는다 — 목록에는 이름 · 업종 · 지역 · 뺀 날만 보인다.
    // 같은 ID가 다시 생긴 것(다시 등록 · 경쟁사로 다시 잼 · 멈춘 삭제)은 되살릴 것이 없어 보이지 않는다(되살리기를 누르면 목록에서도 뺀다).
    const live = new Set((await loadRuntimeTenants()).map((t) => t.tenantId));
    // 고객과 함께 지운 경쟁사(removedWith)는 따로 보이지 않는다 — 그 고객을 되살리면 함께 돌아온다.
    res.json((await readRemovedTenants())
      .filter((r) => !live.has(r.tenantId) && !r.removedWith)
      .map((r) => ({ tenantId: r.tenantId, brandName: r.brandName, industry: r.industry, region: r.region, removedAt: r.removedAt })));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 지운 브랜드를 설정째 되살린다 — 같은 ID · 같은 홈페이지가 이미 있거나 측정 중이면 409.
app.post('/api/tenants/:tenantId/restore', async (req, res) => {
  try {
    const entry = await restoreRemovedTenant(req.params.tenantId, store);
    res.json({ ok: true, tenantId: entry.tenantId, brandName: entry.brandName });
  } catch (err) {
    if (err instanceof TenantRestoreError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 브랜드 삭제 — 오버레이·대기열에서 빼고, 로컬/패키징이면 되살리기 백업 + 툼스톤 + 남은 코호트 순위 재계산(deleteTenantOnThisPc).
// 배포(Vercel)의 베이크된 브랜드는 GitHub Actions(delete-tenant.ts)로 커밋 데이터까지 지운다.
app.delete('/api/tenants', async (req, res) => {
  const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : '';
  if (!tenantId) {
    res.status(400).json({ error: 'tenantId 쿼리가 필요합니다.' });
    return;
  }
  // 측정 중에 지우면 그 측정이 지운 브랜드의 카드 · 순위를 다시 쓴다 — 끝난 뒤에 지운다.
  if (measureInFlight()) {
    res.status(409).json({ error: '측정이 진행 중이에요. 끝난 뒤에 빼 주세요.', busy: true });
    return;
  }
  if (!process.env.VERCEL) {
    // 로컬/패키징(Electron) — 되살리기 백업을 남긴 뒤 툼스톤으로 즉시 삭제(GitHub Actions 불필요, tenantRemovedStore.ts
    // deleteTenantOnThisPc). v0.4.49 시작 때 한 번 하는 군산각 전국형 지우기(brandUnify.ts)도 같은 함수를 쓴다.
    try {
      // 고객이면 그 고객만 재던 경쟁사도 함께 지운다(다른 고객도 재는 경쟁사는 그쪽에 남는다 — 2026-12-02 결정).
      const { removedFromOverlay, cascaded } = await deleteTenantOnThisPc(tenantId, store, { cascade: true });
      res.json({ ok: true, tenantId, removedFromOverlay, stillBaked: false, dispatched: false, locallyDeleted: true, cascaded });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  // 배포(Vercel) — 되살리기 백업은 남기지 않는다.
  try {
    const { removed } = await removeOverlayTenant(tenantId);
    await removeMeasureRequest(tenantId);
    const baked = await isBakedTenant(tenantId);
    let dispatched = false;
    let htmlUrl: string | undefined;
    if (baked && canTriggerRemoteMeasure()) {
      try {
        // 커밋 데이터까지 지우려면 GitHub Actions. 큐에 누적하고 큐 모드로 트리거.
        await addDeleteRequest(tenantId);
        ({ htmlUrl } = await triggerGithubDelete(DELETE_QUEUE_SENTINEL));
        dispatched = true;
      } catch {
        dispatched = false;
      }
    }
    res.json({ ok: true, tenantId, removedFromOverlay: removed, stillBaked: baked, dispatched, htmlUrl, locallyDeleted: false });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 브랜드 현황 — 고객 브랜드마다 마지막 측정·코호트 순위·질문지 일치 상태(portfolio.ts). 읽기만 한다.
app.get('/api/portfolio', async (_req, res) => {
  try {
    res.json(await buildPortfolio(await loadRuntimeTenants(), store));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 측정 상태 — 앱이 직접 돌린 로컬 측정의 진행 중(measureAndBake가 브랜드마다 추적) + 완료 기록 + 최근 실패
// + 회차 기록(runs — 화면 아래 결과 띠 · 알림이 새로 끝난 회차를 가려낸다).
app.get('/api/measure-status', async (_req, res) => {
  // 최근 실패는 지금 목록에 있는 브랜드 것만 — 경쟁사에서 뺐거나 지운 브랜드는 다시 잴 길이 없어 남겨 두면 늘 보인다.
  let failed = listMeasureFailures();
  try {
    const live = new Set((await loadRuntimeTenants()).map((t) => t.tenantId));
    failed = failed.filter((f) => live.has(f.tenantId));
  } catch (err) {
    console.error('[measure-status] 브랜드 목록을 읽지 못해 실패 줄을 거르지 않았습니다:', err);
  }
  res.json({ active: listActiveMeasures(), completed: readLocalMeasures(), failed, runs: listRunRecords() });
});

// "테넌트 골라 측정" — 지정 테넌트 하나(+본 브랜드면 경쟁사·코호트)를 측정하고 baking까지 한다 (로컬).
// 진행중/완료 추적·로깅은 measureAndBake 내부에서 브랜드마다 처리한다.
app.post('/api/tenants/:tenantId/measure', async (req, res) => {
  // 앱은 한 번에 하나씩 잰다 — 두 측정이 같은 경쟁사 · 같은 주 카드를 함께 쓰면 순위 · 회차 기록이 엉킨다. 화면도 막지만 서버가 마지막으로 막는다.
  if (measureInFlight()) {
    res.status(409).json({ error: '이미 측정 중입니다 — 측정 상태에서 진행을 보세요.', busy: true });
    return;
  }
  // 경쟁사 목록을 읽기 전부터 「측정 중」으로 센다 — 읽은 뒤 경쟁사 편집이 저장되면 측정은 옛 목록으로 돈다.
  beginMeasureRun();
  try {
    const tenant = await findTenant(req.params.tenantId);
    if (!tenant) {
      res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
      return;
    }
    // reuseCohort=true면 이번 주 카드가 이미 있는(같은 엔진으로 잰) 경쟁사는 다시 재지 않는다. selfOnly=true면 이 브랜드만 잰다.
    // 화면은 리포트(report.md)를 기다리지 않는다 — 점수 · 카드가 저장되면 끝낸다(measureAndBake backgroundReport).
    // skipOwnUnnamed=true면 이번 측정만 전용 이름 없는 질문을 빼고 묻는다(함께 재는 경쟁사도).
    const body = (req.body ?? {}) as { reuseCohort?: unknown; selfOnly?: unknown; skipOwnUnnamed?: unknown };
    const result = await measureAndBake(tenant, store, {
      reuseCohort: body.reuseCohort === true,
      selfOnly: body.selfOnly === true,
      skipOwnUnnamed: body.skipOwnUnnamed === true,
      backgroundReport: true,
    });
    res.json(result);
  } catch (err) {
    // 사용자가 멈춘 측정은 실패가 아니다 — 화면이 "중단했습니다"로 알리게 409로 구분한다.
    if (err instanceof MeasureCancelledError) {
      res.status(409).json({ error: err.message, cancelled: true });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    endMeasureRun();
  }
});

// 측정 전 계획 — 「건너뛰기」 때 다시 잴 경쟁사와 까닭, 「이 브랜드만」 때 함께 순위를 매길 이번 주 경쟁사 카드의 도구(measurePreview).
// 읽기만 한다. Express 전용(웹은 GitHub 측정이라 쓰지 않는다).
app.get('/api/tenants/:tenantId/measure-preview', async (req, res) => {
  try {
    const tenant = await findTenant(req.params.tenantId);
    if (!tenant) {
      res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
      return;
    }
    // skipOwnUnnamed=1이면 「전용 질문 포함」을 끈 측정의 계획(다시 쓸 경쟁사 카드 · 권장 방식이 달라진다).
    res.json(await measurePreview(tenant, store, req.query.skipOwnUnnamed === '1'));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 경쟁사 다시 재는 주기(competitorRefreshStore.ts) — 측정 화면이 고친다. 고객 브랜드만. Express 전용(측정 화면은 데스크톱).
app.put('/api/tenants/:tenantId/competitor-refresh', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant || tenant.cohortOnly) {
    res.status(404).json({ error: `고객 브랜드가 아닙니다: ${req.params.tenantId}` });
    return;
  }
  let weeks: number | null;
  try {
    weeks = normalizeRefreshWeeks((req.body as { weeks?: unknown } | undefined)?.weeks ?? null);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  try {
    await writeCompetitorRefreshWeeks(tenant.tenantId, weeks);
    res.json({ tenantId: tenant.tenantId, weeks });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 진행 중인 로컬 측정 중단 — 수집 단계까지인 브랜드는 곧 멈추고(이번 주 데이터를 쓰지 않는다),
// 이미 저장을 시작한 브랜드는 섞인 주차가 남지 않게 마무리한다(measureTracker.ts 참고).
app.post('/api/measure-cancel', (_req, res) => {
  res.json(requestCancelActiveMeasures());
});

// 브랜드 추가 — 온보딩 초안을 등록한다. 이미 있는 tenantId면 409와 함께 무엇과 부딪혔는지(conflict) 돌려준다 —
// 경쟁사로만 재던 같은 곳이면 화면이 「고객 브랜드로 전환」을 제안한다(tenantPromote.ts).
app.post('/api/tenants', async (req, res) => {
  let tenant: TenantConfig | null = null;
  try {
    tenant = normalizeTenantDraft(req.body);
    await registerTenant(tenant);
    res.status(201).json({ ok: true, tenantId: tenant.tenantId, brandName: tenant.brandName });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.includes('필수 항목') ? 400 : message.includes('이미 존재') ? 409 : 500;
    let conflict = null;
    if (status === 409 && tenant) {
      try {
        conflict = await describeTenantConflict(tenant, store);
      } catch (inner) {
        console.error('[tenants] 부딪힌 브랜드를 가려내지 못했습니다:', inner);
      }
    }
    res.status(status).json({ error: message, ...(conflict ? { conflict } : {}) });
  }
});

// 경쟁사로만 재던 브랜드를 고객 브랜드로 전환 — id를 그대로 두어 지난 기록을 잇는다. 같은 홈페이지일 때만(tenantPromote.ts).
// 본문: { draft: 온보딩 초안, removeFrom: 이 브랜드를 경쟁사 목록에서 뺄 고객 브랜드 id[] }. Express 전용(데스크톱).
app.post('/api/tenants/:tenantId/promote', async (req, res) => {
  const body = (req.body ?? {}) as { draft?: unknown; removeFrom?: unknown };
  let draft: TenantConfig;
  try {
    draft = normalizeTenantDraft(body.draft);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (draft.tenantId !== req.params.tenantId) {
    res.status(400).json({ error: `초안의 tenantId(${draft.tenantId})가 주소(${req.params.tenantId})와 다릅니다.` });
    return;
  }
  const removeFrom = Array.isArray(body.removeFrom) ? body.removeFrom.filter((x): x is string => typeof x === 'string') : [];
  try {
    res.json(await promoteCompetitor(draft, removeFrom, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 같은 홈페이지를 다른 시장 범위로 하나 더 등록 — 부딪힌 고객 브랜드는 그대로 두고 id에 범위 꼬리를 붙인 새 브랜드를 만든다
// (tenantPromote.ts registerVariant, lib/brandVariant.ts). 본문: { draft: 온보딩 초안(부딪힌 id 그대로), copyBusinessFiles }. Express 전용.
app.post('/api/tenants/:tenantId/variant', async (req, res) => {
  const body = (req.body ?? {}) as { draft?: unknown; copyBusinessFiles?: unknown };
  let draft: TenantConfig;
  try {
    draft = normalizeTenantDraft(body.draft);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (draft.tenantId !== req.params.tenantId) {
    res.status(400).json({ error: `초안의 tenantId(${draft.tenantId})가 주소(${req.params.tenantId})와 다릅니다.` });
    return;
  }
  try {
    res.status(201).json(await registerVariant(draft, store, { copyBusinessFiles: body.copyBusinessFiles !== false }));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// — 등록된 테넌트를 즉시 측정한다 (수 분 소요). /api 프리픽스라 vite 프록시로 전달된다.
app.post('/api/tenants/:tenantId/run', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    const result = await runWeeklyPipeline(tenant, store);
    res.json({ ok: true, tenantId: tenant.tenantId, aeoScore: result.scorecard.aeoScore.current });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/scorecards/:tenantId', async (req, res) => {
  res.json(await scorecardsFor(req.params.tenantId, res));
});

app.get('/scorecards/:tenantId', async (req, res) => {
  res.json(await scorecardsFor(req.params.tenantId, res));
});

// 브랜드 종합 진단 — 해당 주차의 문장 단위 판정 원본(언급/인용/순위/사실성)을 그대로 내려준다.
app.get('/api/question-analyses/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const source = await sourceFor(tenant, req.params.weekOf, res);
  res.json(await source.getQuestionAnalyses(tenant.tenantId, req.params.weekOf));
});

// 질문 프롬프트 빌더 — ?version 없이 호출하면 테넌트에 설정된 현재 버전을 반환한다.
app.get('/api/question-bank/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const requested = typeof req.query.version === 'string' ? req.query.version : null;
  const version = requested ?? tenant.questionBankVersion;
  const bank = await store.getQuestionBank(tenant.tenantId, version);
  const history = await scorecardsFor(tenant.tenantId);
  // 설정의 새 버전 은행은 다음 측정이 만든다. 그 전에는 마지막으로 잰 은행을 보여 주고 다음 버전을 알린다
  // — 예시 은행(12문항)으로 떨어지면 실제 질문 목록인 것처럼 보인다(v0.2.63에서 전 브랜드 v4 전환 직후).
  // 경쟁사 편집이 고쳐 만든 은행(derivedFrom)도 재기 전까지는 같다 — 지난 주 판정을 아직 묻지 않은 질문과 맞추지 않게.
  // 버전을 지정한 요청은 그 버전만 본다.
  if ((!bank || bank.derivedFrom) && !requested) {
    const measured = history.at(-1)?.questionBankVersion;
    const last = measured && measured !== version ? await store.getQuestionBank(tenant.tenantId, measured) : null;
    if (last) {
      // 마지막으로 잰 은행과 견줘 센다 — 재기 전에 두 번 고쳐 저장하면(v5 → v6 → v7) 마지막 단계만으로는 모자란다.
      // 고친 질문은 새 id를 달고(v7-004) 원래 질문 하나를 대신하므로, 남은 원래 질문 수에서 고친 수를 빼면 뺀 수다.
      const lastIds = new Set(last.questions.map((q) => q.questionId));
      const kept = bank ? bank.questions.filter((q) => lastIds.has(q.questionId)).length : 0;
      const replaced = bank ? bank.questions.length - kept : 0;
      // 「브랜드 질문 모두 새로 쓰기」로 올린 버전이면(경쟁사 편집, 아직 은행 없음) 새로 쓸 브랜드 질문 수를 알린다.
      const qb = !bank ? (await readCompetitorOverride(tenant.tenantId))?.current?.questionBank : undefined;
      const regenerate = qb?.regenerate && qb.version === version ? { brandCount: Math.max(0, qb.size - last.questions.filter((q) => q.cohortShared).length) } : null;
      res.json({
        ...last,
        upcomingVersion: version,
        ...(bank?.derivedFrom ? { upcomingDerived: { replaced, removed: Math.max(0, last.questions.length - kept - replaced) } } : {}),
        ...(regenerate ? { upcomingRegenerate: regenerate } : {}),
      });
      return;
    }
  }
  if (!bank) markDemo(res);
  // 측정 전 브랜드는 예시 은행을 준다 — demo를 실어, 화면이 그 판 번호를 「이 글이 겨냥한 질문의 판」으로 기록하지 않게 한다.
  res.json(bank ?? { ...demoQuestionBank(tenant, history.at(-1)?.weekOf ?? '2026-W36', requested ?? undefined), demo: true });
});

// URL 상세 분석 — 도메인×소유권 기준 인용 집계.
app.get('/api/citations/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const source = await sourceFor(tenant, req.params.weekOf, res);
  const engine = typeof req.query.engine === 'string' ? req.query.engine : null;
  res.json(await getCitationBreakdown(source, tenant.tenantId, req.params.weekOf, { engine }));
});

// EEAT 분석 — 답변에서 브랜드가 경험·전문성·권위·신뢰로 어떻게 그려지는지.
app.get('/api/eeat/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const source = await sourceFor(tenant, req.params.weekOf, res);
  res.json(await getEeatAnalysis(source, tenant.tenantId, req.params.weekOf));
});

// AI 인용출처 분석 — 출처 유형·엔진 치우침·합의 도메인.
app.get('/api/citation-sources/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const source = await sourceFor(tenant, req.params.weekOf, res);
  const engine = typeof req.query.engine === 'string' ? req.query.engine : null;
  const questions =
    req.query.questions === 'unnamed' || req.query.questions === 'named' || req.query.questions === 'probe' ? req.query.questions : null;
  const competitorDomains = tenant.competitors.flatMap((c) => c.domains ?? []);
  res.json(
    await getCitationSourceAnalysis(source, tenant.tenantId, req.params.weekOf, {
      engine,
      competitorDomains,
      questions,
      currentBankVersion: tenant.questionBankVersion,
    }),
  );
});

// CI 측정 결과 동기화 — GitHub repo의 src/data(measure.yml이 굽는 곳)에서 로컬에 없는 (브랜드, 주차)만
// 채운다. 데스크톱 전용(웹은 번들이 곧 src/data다). 비공개 repo라 GH_MEASURE_TOKEN이 있어야 한다.
app.get('/api/ci-sync', (_req, res) => {
  res.json({ enabled: ciSyncEnabled(), repo: describeRepo() });
});

app.post('/api/ci-sync', async (_req, res) => {
  try {
    const tenants = await loadRuntimeTenants();
    res.json(await syncFromCi(store, tenants));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 질문 은행 구매 여정 단계 보정 — stage가 없는 옛 은행(v1·v2·초기 v3)에 한 번의 판정 호출로 매긴다.
// 이미 stage가 있는 문항은 건드리지 않는다. 데스크톱·로컬 전용.
app.post('/api/question-bank/:tenantId/tag-stages', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const version = typeof req.query.version === 'string' ? req.query.version : tenant.questionBankVersion;
  const bank = await store.getQuestionBank(tenant.tenantId, version);
  if (!bank) {
    res.status(404).json({ error: `question bank not found: ${tenant.tenantId}/${version}` });
    return;
  }
  try {
    const before = bank.questions.filter((q) => q.stage).length;
    const questions = await tagJourneyStages(bank.questions, getJudgeClient());
    const after = questions.filter((q) => q.stage).length;
    if (after > before) await store.saveQuestionBank(tenant.tenantId, { ...bank, questions });
    res.json({ tenantId: tenant.tenantId, version, total: questions.length, taggedBefore: before, taggedAfter: after });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 질문 은행 주제 배정 — 주제가 없는 문항에 한 번의 판정 호출로 콘텐츠 주제를 매긴다.
// 이미 있는 주제는 그대로 두고 재사용하게 한다(주차 간 비교). 데스크톱·로컬 전용.
app.post('/api/question-bank/:tenantId/tag-topics', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const version = typeof req.query.version === 'string' ? req.query.version : tenant.questionBankVersion;
  const bank = await store.getQuestionBank(tenant.tenantId, version);
  if (!bank) {
    res.status(404).json({ error: `question bank not found: ${tenant.tenantId}/${version}` });
    return;
  }
  try {
    // 상호가 주제 이름이 되지 않게 브랜드·별칭·경쟁사명을 판정기에 넘긴다(코드로도 막는다).
    const names = [
      tenant.brandName,
      ...(tenant.aliases ?? []),
      ...tenant.competitors.flatMap((c) => [c.name, ...(c.aliases ?? [])]),
    ].filter((n): n is string => Boolean(n));
    const before = bank.questions.filter((q) => q.topic).length;
    const { questions, brandTopicsDropped } = await tagQuestionTopics(
      bank.questions,
      getJudgeClient(),
      tenant.industry,
      names,
    );
    const after = questions.filter((q) => q.topic).length;
    // 상호 주제를 걷어냈으면 개수가 늘지 않아도 저장해야 한다(그 자체가 고침이다).
    if (after > before || brandTopicsDropped > 0) await store.saveQuestionBank(tenant.tenantId, { ...bank, questions });
    const topics = [...new Set(questions.map((q) => q.topic).filter(Boolean))];
    res.json({
      tenantId: tenant.tenantId,
      version,
      total: questions.length,
      taggedBefore: before,
      taggedAfter: after,
      brandTopicsDropped,
      topics,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 콘텐츠 브리프 — 실행 항목 하나를 "무엇을 써야 하나"로. 본문은 만들지 않는다(b9b-content-brief).
// 데스크톱·로컬 전용. GET은 저장된 브리프, POST는 생성(있으면 재사용, force=1이면 다시 만든다).
app.get('/api/content-brief/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  res.json(await readBriefs(tenant.tenantId));
});

app.post('/api/content-brief/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actionId = typeof b.actionId === 'string' ? b.actionId : '';
  const kind = b.kind === 'listing' || b.kind === 'content' ? b.kind : null;
  if (!actionId || !kind || typeof b.title !== 'string') {
    res.status(400).json({ error: 'actionId, kind, title이 필요합니다.' });
    return;
  }
  const force = req.query.force === '1';
  try {
    // 작성자 배정 기간에는 배정표 글만 — 질문 은행 입구(actionFromQuestions)와 직접 요청까지 닫는다(server/probePlanStore.ts).
    const refused = await checkProbeAction(tenant.tenantId, actionId, b.bankVersion);
    if (refused) {
      res.status(400).json({ error: refused });
      return;
    }
    if (!force) {
      const existing = (await readBriefs(tenant.tenantId))[actionId];
      if (existing) {
        res.json({ ...existing, reused: true });
        return;
      }
    }
    const questionTexts = Array.isArray(b.questionTexts)
      ? (b.questionTexts as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    // 질문별 근거(src/lib/briefHints.ts) — 최근 측정의 유형 · 답 형식 · 출처 · 경쟁사. 못 세면 근거 없이 예전처럼 만든다.
    let hints: BriefHint[] = [];
    try {
      hints = briefHintsFor(questionTexts, (await questionOpportunity(store, tenant.tenantId)).rows);
    } catch (err) {
      console.warn(`[content-brief] 질문별 근거를 붙이지 못했습니다(${tenant.tenantId}): ${err instanceof Error ? err.message : String(err)}`);
    }
    const stored = await generateBrief(
      tenant.tenantId,
      actionId,
      {
        brandName: tenant.brandName,
        industry: tenant.industry,
        region: tenant.region,
        competitorNames: tenant.competitors.map((c) => c.name),
        factGraph: tenant.factGraph ?? [],
        action: {
          kind,
          title: b.title,
          targetDomain: typeof b.targetDomain === 'string' ? b.targetDomain : undefined,
          // 근거가 있는 질문을 기회 점수 순으로 앞에. 정기진단 보고서가 쓰는 항목 순서(computeGapActions)는 그대로 둔다.
          questionTexts: orderByHints(questionTexts, hints),
          evidence: typeof b.evidence === 'string' ? b.evidence : '',
          // 추가 글만 보낸다 — 다룰 각도와 이미 쓴 본 글의 제목 · 소제목. 길이를 자르고, 모양이 틀리면 버린다(없이도 브리프는 된다).
          ...briefFocusOf(b.angle, b.avoid),
        },
        language: tenant.questionLanguage,
        ...(hints.length ? { hints } : {}),
      },
      getWriterClient(),
      getJudgeClient(),
    );
    res.json({ ...stored, reused: false });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 브랜드 사실(팩트 그래프) — 데스크톱·로컬 전용. 파일이 있으면 베이스·오버레이보다 우선한다.
// 채널 다듬기 — 완성된 글을 올릴 채널 문체로(b9d-channel-adapt). 다듬은 글도 사실 대조를 거친다
// (channelAdapt.ts). 데스크톱·로컬 전용 — 웹에는 초안 기능이 없다.
app.get('/api/channel-adapt/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  res.json(await readAdaptations(tenant.tenantId));
});
app.post('/api/channel-adapt/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const contentActionId = str(b.contentActionId);
  const channelActionId = str(b.channelActionId);
  const channelDomain = str(b.channelDomain);
  const sourceMarkdown = typeof b.sourceMarkdown === 'string' ? b.sourceMarkdown : '';
  if (!contentActionId || !channelActionId || !channelDomain || !sourceMarkdown.trim()) {
    res.status(400).json({ error: 'contentActionId·channelActionId·channelDomain·sourceMarkdown이 필요합니다.' });
    return;
  }
  if (sourceMarkdown.length > 40000) {
    res.status(400).json({ error: '원문이 너무 깁니다(4만 자 초과).' });
    return;
  }
  try {
    res.json(
      await adaptForChannel(
        tenant.tenantId,
        { contentActionId, channelActionId },
        {
          brandName: tenant.brandName,
          channelDomain,
          style: channelStyleOf(str(b.channelBadge)),
          ...(b.format === 'article' ? { format: 'article' as const } : {}),
          sourceMarkdown,
          factGraph: tenant.factGraph ?? [],
          language: tenant.questionLanguage,
        },
        getWriterClient(),
        getJudgeClient(),
      ),
    );
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 빈칸 기록 저장(채운 값·뺌·찾아 둔 후보) — 판정 호출 없음. 초안을 다시 쓰지 않는다(contentDraft.ts gapFills).
app.put('/api/content-draft/:tenantId/gaps', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actionId = typeof b.actionId === 'string' ? b.actionId : '';
  const fills = b.gapFills && typeof b.gapFills === 'object' ? (b.gapFills as Record<string, unknown>) : null;
  if (!actionId || !fills) {
    res.status(400).json({ error: 'actionId와 gapFills가 필요합니다.' });
    return;
  }
  try {
    res.json(await saveGapFills(tenant.tenantId, actionId, fills));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 글의 실측 사례(src/lib/answerEvidence.ts) — 저장된 측정 기록에서 코드가 고르고, 사람이 원문과 대조해 확인한다.
// 판정 · 글쓰기 호출이 없다. op: build(찾기) · confirm(원문과 맞음) · include · exclude(발행본에 넣기 켜고 끄기) · clear.
app.put('/api/content-draft/:tenantId/evidence', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actionId = typeof b.actionId === 'string' ? b.actionId : '';
  const op = typeof b.op === 'string' ? b.op : '';
  if (!actionId || !['build', 'confirm', 'include', 'exclude', 'clear'].includes(op)) {
    res.status(400).json({ error: 'actionId와 op(build · confirm · include · exclude · clear)가 필요합니다.' });
    return;
  }
  try {
    if (op === 'build') {
      const questionIds = Array.isArray(b.questionIds)
        ? b.questionIds.filter((q): q is string => typeof q === 'string' && q.length <= 60).slice(0, 200)
        : [];
      const weekOf = typeof b.weekOf === 'string' && WEEK_OF.test(b.weekOf) ? b.weekOf : undefined;
      if (!questionIds.length) {
        res.status(400).json({ error: 'questionIds가 필요합니다.' });
        return;
      }
      const evidence = await buildArticleEvidence(store, tenant, questionIds, weekOf, await loadRuntimeTenants());
      // 새로 고르면 사람 확인은 다시 받는다. 넣기를 끈 선택은 지킨다.
      res.json(await saveEvidence(tenant.tenantId, actionId, (cur) => ({ ...evidence, include: cur ? cur.include : evidence.include })));
      return;
    }
    const now = new Date().toISOString();
    res.json(
      await saveEvidence(tenant.tenantId, actionId, (cur) => {
        if (op === 'clear') return undefined;
        if (!cur) throw new Error('먼저 실측 사례를 찾으세요.');
        if (op === 'confirm') {
          if (!cur.items.length) throw new Error('확인할 실측 사례가 없습니다.');
          return { ...cur, confirmedAt: now };
        }
        return { ...cur, include: op === 'include' };
      }),
    );
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 글 사진 자리에 고른 홈페이지 사진(src/lib/articlePhotos.ts) — op pick(넣기 · 옮기기) · remove(빼기) · auto(자동 채우기 저장 —
// src/lib/photoAutoPick.ts가 고르고 운영자가 미리보기를 본 뒤 여러 글을 한 번에). 판정 · 글쓰기 호출이 없고 페이지 · 사진을 다시 받지
// 않는다. 사진 사용 확인(photo-rights)이 없으면 409, 화면이 본 초안이 그사이 다시 만들어졌으면 409(auto는 그 글만 건너뛰고 알린다).
// 사이트가 단 사진 설명에 브랜드 사실에 없는 숫자가 있으면 설명을 비운다 — 내보낼 때 사실 확인을 거친 사진 자리 글자를 쓴다.
// 빼기는 그 자리를 「사람이 뺀 자리」로 적어 자동 채우기가 다시 채우지 않게 하고, 넣기는 그 기록을 지운다.
// op auto는 장면으로 다시 본 자동 사진(auto)을 바꾸거나 뺄 수도 있다(replaces — 쓰는 때에 그 자리에 화면이 본 그 자동 사진이 있을 때만,
// 아니면 stale로 알린다). 그렇게 뺀 자리는 사람이 뺀 자리로 적지 않는다(다음 자동 채우기가 다시 채운다).
// 공공 사진(origin public — 자사 사이트 장소 페이지의 공공누리 제1유형 사진)은 공공 사진 사용 확인(photoRights.publicAt)이 없으면 409,
// 유형 · 출처 · 이용 허락 주소가 맞지 않으면 400(publicPhotoFields). 공공 사진 호스트의 사진을 출처 없이 고르면 400(브랜드 자사 사이트
// 주소의 사진은 홈페이지 사진 — origin site로 저장). op credit은 이미 고른
// 출처 없는 공공 사진에 출처를 붙인다(「출처 붙이기」 — 자리 · 주소가 같은 사진만, 확인 시각 · 자동 표시는 그대로).
// 자사 화면(origin screen — { slot, nth, same, heading, origin: 'screen', screenId, variantId, shotId })은 이 PC에 찍어 둔 화면 목록에서
// 서버가 찾아 저장한다(앱 주소 · 찍은 주소 · 찍은 때 · 화면 이름 대체 텍스트). 지도 화면은 넣지 않는다(SCREEN_AUTO_SAVE_KINDS). 자동
// 채우기의 같은 화면 상한은 「화면 + 변형」 단위로 글 하나에 한 번 · 작성자에게 한 번, 브랜드 상한은 받지 않는다(saveAutoPhotoPicks).
// 앱이 그린 군산 지도(origin osm-map — { slot, nth, same, heading, origin: 'osm-map', mapId })도 같다 — 서버가 maps.json에서 찾아 앱 주소 ·
// 대체 텍스트 · 위치 문장 · OSM 출처 줄 · 장소 묶음을 단다. 반복 상한은 「장소 묶음」 단위(브랜드 상한 없음).
app.put('/api/content-draft/:tenantId/photos', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actionId = typeof b.actionId === 'string' ? b.actionId : '';
  const generatedAt = typeof b.generatedAt === 'string' ? b.generatedAt : '';
  const op = b.op === 'pick' || b.op === 'remove' || b.op === 'drop' || b.op === 'undrop' || b.op === 'auto' || b.op === 'credit' ? b.op : null;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? normSlotAlt(v).slice(0, max) : '');
  const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 20 ? v : 0);
  // 사진 자리 하나 — 장면 글자 · 몇 번째 · 소제목. 빼기와 옮기기(replaces)가 이것으로 고른 사진을 찾는다.
  const placeOf = (v: unknown) => {
    const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const place = { slot: text(r.slot, 300), nth: count(r.nth), heading: text(r.heading, 300) };
    return place.slot && place.nth ? place : null;
  };
  const samePlace = samePhotoPlace;
  const guard = createFactGuard(tenant.factGraph ?? [], [], 'drop');
  // 자사 사이트가 공공 사진 호스트(korean.visitkorea.or.kr · tour.jb.go.kr)인 브랜드의 자기 홈페이지 사진 — 출처 없이 고르고, 서버가
  // 확인했다는 표시(origin site)를 달아 저장한다(photoCreditState가 「출처 없음」으로 보지 않게). 화면이 보낸 origin site는 믿지 않는다.
  const owned = tenant.ownedDomains ?? [];
  const ownSite = (src: string): { origin?: 'site' } => (needsPhotoCredit(src) && !needsPhotoCredit(src, owned) ? { origin: 'site' } : {});
  // 자사 화면(origin screen — src/lib/screenCapture.ts · server/screens.ts) — 화면이 보낸 src · pageUrl · alt는 쓰지 않는다. 화면 id · 변형 id ·
  // 찍은 화면 id(shotId)로 이 PC의 screens.json에서 찾아 서버가 앱 주소 · 찍은 주소 · 찍은 때 · 대체 텍스트(화면 이름만)를 단다. 지금 글에
  // 넣지 않는 종류(SCREEN_AUTO_SAVE_KINDS 밖 — 카카오 지도)는 saveAllowed false — 넣기는 400, 자동 채우기는 빼고 센다. 목록은 넣기 ·
  // 자동 채우기 앞에서 읽는다(screenShots).
  const screenProfile = screenProfileFor(owned, tenant.brandPageUrl);
  let screenShots: ScreenShot[] = [];
  const SCREEN_NOT_SAVED = '지도 화면은 카카오 지도 이용 조건을 확인하기 전까지 글에 넣지 않아요 — 미리보기로만 봐 주세요.';
  const screenPickOf = (raw: Record<string, unknown>) => {
    const target = screenProfile ? findScreenVariant(screenProfile, raw.screenId, raw.variantId) : null;
    const shot = target && isScreenShotId(raw.shotId)
      ? screenShots.find((s) => s.sha16 === raw.shotId && s.screenId === target.screen.id && s.variantId === target.variant.id)
      : undefined;
    if (!target || !shot) return null;
    return {
      src: screenAppSrc(tenant.tenantId, shot.sha16),
      pageUrl: shot.url,
      alt: cleanPhotoAlt(screenAlt(tenant.brandName, target.screen, target.variant)),
      screen: {
        fields: { origin: 'screen' as const, screenId: shot.screenId, variantId: shot.variantId, capturedAt: shot.capturedAt },
        saveAllowed: screenSaveAllowed(target.screen.kind),
      },
    };
  };
  // 앱이 그린 군산 지도(origin osm-map — src/lib/mapImage.ts · server/maps.ts) — 화면이 보낸 src · pageUrl · alt · caption · credit은 쓰지
  // 않는다. 지도 id(mapId)로 이 PC의 maps.json에서 찾아 서버가 앱 주소 · 장소 목록 출처 · 대체 텍스트(「군산 지도 — … 위치」) · 위치 문장 ·
  // OSM 출처 줄 · 장소 묶음을 단다. 장소 목록 출처가 있는 프로필(군산각)만. 목록은 넣기 · 자동 채우기 앞에서 읽는다(mapRecords).
  let mapRecords: MapImageRecord[] = [];
  const mapPickOf = (raw: Record<string, unknown>) => {
    const rec = screenProfile?.mapPoints && isMapImageId(raw.mapId) ? mapRecords.find((r) => r.id === raw.mapId) : undefined;
    if (!rec) return null;
    const text = mapTextOf(rec);
    return {
      src: mapAppSrc(tenant.tenantId, rec.id),
      pageUrl: rec.source,
      alt: cleanPhotoAlt(text.alt),
      map: { fields: { origin: 'osm-map' as const, mapId: rec.id, mapVariant: rec.variant, caption: text.caption, credit: MAP_CREDIT } },
    };
  };
  // 업주 사진(origin owner — src/lib/ownerPhotos.ts) — 화면이 보낸 src · pageUrl · alt는 쓰지 않는다. id(ownerPhotoId)로 이 PC의 업주 사진
  // 목록에서 찾아 서버가 앱 주소 · 설명(사실 가드를 거친다) · 브랜드 페이지를 단다. 목록은 넣기 · 자동 채우기 앞에서 읽는다(ownerRecords).
  let ownerRecords: OwnerPhotoRecord[] = [];
  const ownerPageUrl = tenant.brandPageUrl || (owned[0] ? `https://${owned[0].replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/` : '');
  const ownerPickOf = (raw: Record<string, unknown>) => {
    const rec = isOwnerPhotoId(raw.ownerPhotoId) ? ownerRecords.find((r) => r.id === raw.ownerPhotoId) : undefined;
    if (!rec) return null;
    const siteAlt = cleanPhotoAlt(rec.alt);
    const alt = siteAlt && guard.guardSentence(siteAlt) ? siteAlt : '';
    return {
      src: ownerPhotoAppSrc(tenant.tenantId, rec.id, rec.ext),
      pageUrl: ownerPageUrl,
      siteAlt,
      alt,
      owner: { fields: { origin: 'owner' as const, ownerPhotoId: rec.id }, record: rec },
    };
  };
  // 고른 사진 하나 — 자리 · https 사진 주소 · 페이지 주소가 맞지 않으면 null. 설명은 사실 가드를 거친다(걸리면 '' — siteAlt로 알린다).
  // 자사 화면이면 screenPickOf로, 앱이 그린 지도면 mapPickOf로 찾고(못 찾으면 null), screen · map에 저장할 표시를 싣는다.
  const pickOf = (v: unknown) => {
    const raw = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const place = placeOf(raw);
    const same = count(raw.same);
    if (!place || !same || same < place.nth) return null;
    if (raw.origin === 'screen') {
      const found = screenPickOf(raw);
      return found ? { place, same, siteAlt: '', pub: null, map: null, owner: null, ...found } : null;
    }
    if (raw.origin === 'osm-map') {
      const found = mapPickOf(raw);
      return found ? { place, same, siteAlt: '', pub: null, screen: null, owner: null, ...found } : null;
    }
    if (raw.origin === 'owner') {
      const found = ownerPickOf(raw);
      return found ? { place, same, pub: null, screen: null, map: null, ...found } : null;
    }
    const src = typeof raw.src === 'string' ? canonicalPhotoSrc(raw.src) : null;
    const pageUrl = typeof raw.pageUrl === 'string' && /^https?:\/\/\S+$/i.test(raw.pageUrl) && raw.pageUrl.length <= PHOTO_LIMITS.src ? raw.pageUrl : null;
    if (!src || !pageUrl) return null;
    const siteAlt = cleanPhotoAlt(typeof raw.alt === 'string' ? raw.alt : '');
    const alt = siteAlt && guard.guardSentence(siteAlt) ? siteAlt : '';
    return { place, same, src, pageUrl, siteAlt, alt, pub: publicOf(raw), screen: null, map: null, owner: null };
  };
  // 공공 사진 표시 — 홈페이지 사진이면 null, 맞지 않으면 이유(글자). 출처 글자도 사실 가드를 거친다(브랜드 사실에 없는 숫자).
  function publicOf(raw: Record<string, unknown>): PublicPhotoFields | string | null {
    const f = publicPhotoFields(raw);
    if (f && typeof f === 'object' && !guard.guardSentence(f.credit)) return '공공 사진의 출처 글자를 쓸 수 없어요.';
    return f;
  }
  const TOUR_NOT_TYPE1 = '공공누리 제1유형이 아닌 관광공사 사진이에요 — 제1유형 사진만 쓸 수 있어요.';
  // 출처 붙이기 하나 — 자리 · 사진 주소 · 공공 사진 표시 · 찾은 페이지. 맞지 않으면 이유(글자). 사진 넣기처럼, 받은 적 있는 관광공사
  // 사진이면 서버의 제1유형 색인을 다시 본다(화면 · 사이트가 단 「제1유형」 표시를 믿지 않는다).
  const creditOf = (v: unknown): PhotoCreditPatch | string => {
    const raw = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const place = placeOf(raw.place);
    const src = typeof raw.src === 'string' ? canonicalPhotoSrc(raw.src) : null;
    const pageUrl = typeof raw.pageUrl === 'string' && /^https?:\/\/\S+$/i.test(raw.pageUrl) && raw.pageUrl.length <= PHOTO_LIMITS.src ? raw.pageUrl : null;
    const pub = publicOf(raw);
    if (!place || !src || !pageUrl) return '출처를 붙일 사진 자리(place) · 사진 주소(src) · 찾은 페이지(pageUrl)가 필요합니다.';
    if (!pub || typeof pub === 'string') return pub ?? '공공 사진 표시(origin public)가 필요합니다.';
    if (tourPhotoInfo(src)?.type1 === false) return TOUR_NOT_TYPE1;
    return { place, src, fields: pub, pageUrl };
  };
  if (!op || (op !== 'auto' && (!actionId || !generatedAt))) {
    res.status(400).json({ error: 'actionId · generatedAt · op(pick · remove · drop · undrop · credit)가 필요합니다(op auto는 articles).' });
    return;
  }
  try {
    // 「이 자리 빼기」(drop) — 사진 없이 내보낼 자리로 적는다(본문은 고치지 않는다 — 2026-11-05 결정 D5(d)). 그 자리의 사진도 뺀다(뺀 사진
    // 주소를 removed에 더한다). 「다시 넣기」(undrop)는 표시만 지운다 — 뺀 사진 기록이 있으면 사람이 뺀 자리로 남고, 없으면 기록을 지운다.
    if (op === 'drop' || op === 'undrop') {
      const place = placeOf(b.place);
      if (!place) {
        res.status(400).json({ error: '뺄 사진 자리(place)가 필요합니다.' });
        return;
      }
      res.json(
        await savePhotoPicks(
          tenant.tenantId,
          actionId,
          generatedAt,
          (cur) => (op === 'drop' ? cur.filter((p) => !samePlace(p, place)) : cur),
          (cleared, before) => {
            const had = cleared.find((c) => samePlace(c, place));
            const rest = cleared.filter((c) => !samePlace(c, place));
            if (op === 'undrop') {
              const removed = had?.removed ?? [];
              return removed.length ? [...rest, { ...place, removed }] : rest;
            }
            const gone = before.filter((p) => samePlace(p, place)).map(photoRepeatKey);
            const removed = [...new Set([...(had?.removed ?? []).filter((s) => !gone.includes(s)), ...gone])].slice(-MAX_REMOVED_SRCS);
            return [...rest, { ...place, ...(removed.length ? { removed } : {}), drop: true as const }];
          },
        ),
      );
      return;
    }
    if (op === 'remove') {
      const place = placeOf(b.place);
      if (!place) {
        res.status(400).json({ error: '뺄 사진 자리(place)가 필요합니다.' });
        return;
      }
      // 뺀 사진 주소도 적는다 — 「사람이 뺀 자리도 다시 채우기」가 그 사진을 다시 고르지 않게(앞서 뺀 사진에 더해, 오래된 것부터 버린다).
      // 자사 화면은 「화면 + 변형」 열쇠(photoRepeatKey)를 적는다 — 다른 날 다시 찍은 같은 화면도 막게.
      res.json(
        await savePhotoPicks(
          tenant.tenantId,
          actionId,
          generatedAt,
          (cur) => cur.filter((p) => !samePlace(p, place)),
          (cleared, before) => {
            const prev = cleared.find((c) => samePlace(c, place))?.removed ?? [];
            const gone = before.filter((p) => samePlace(p, place)).map(photoRepeatKey);
            const removed = [...new Set([...prev.filter((s) => !gone.includes(s)), ...gone])].slice(-MAX_REMOVED_SRCS);
            return [...cleared.filter((c) => !samePlace(c, place)), { ...place, ...(removed.length ? { removed } : {}) }];
          },
        ),
      );
      return;
    }
    const settings = await readPublishSettings(tenant.tenantId);
    if (!settings?.photoRights) {
      res.status(409).json({ error: '먼저 이 브랜드의 홈페이지 사진을 글에 써도 되는지 확인해 주세요.' });
      return;
    }
    if (isPhotoMedical(tenant.industry) && !settings.photoRights.medical) {
      res.status(409).json({ error: '의료 업종은 의료광고 확인까지 받아야 사진을 쓸 수 있어요.' });
      return;
    }
    const publicAt = settings.photoRights.publicAt;
    const PUBLIC_NEEDED = '먼저 이 브랜드의 공공 사진(공공누리) 사용 확인을 해 주세요 — 글의 「홈페이지 사진」 칸에 있습니다.';
    if (screenProfile && (op === 'pick' || op === 'auto')) screenShots = await readScreenShots(tenant.tenantId);
    if (screenProfile?.mapPoints && (op === 'pick' || op === 'auto')) mapRecords = await readMapImages(tenant.tenantId);
    if (op === 'pick' || op === 'auto') ownerRecords = await readOwnerPhotos(tenant.tenantId);
    if (op === 'credit') {
      const patch = creditOf(b);
      if (typeof patch === 'string') {
        res.status(400).json({ error: patch });
        return;
      }
      if (!publicAt) {
        res.status(409).json({ error: PUBLIC_NEEDED });
        return;
      }
      res.json(
        await savePhotoPicks(tenant.tenantId, actionId, generatedAt, (cur) => {
          const fixed = applyPhotoCredits(cur, [patch]);
          if (!fixed.credited) throw new RangeError('그 자리에 출처가 없는 그 공공 사진이 없어요 — 화면을 새로 고친 뒤 다시 해 주세요.');
          return fixed.photos;
        }),
      );
      return;
    }
    if (op === 'auto') {
      // 자동 채우기 저장 — 한 번에 AUTO_ARTICLES편까지(화면이 나눠 보낸다 — JSON 본문 한도). 사진마다 넣기와 같은 검사를 하고, 자동
      // 후보 검사(일러스트 · 사람 · 출처 표시가 필요한 공공 사진)를 서버에서도 다시 한다. 걸린 사진은 빼고 그 수를 알린다.
      // replaces(장면으로 다시 본 자동 사진 — 바꾸기 · 빼기)의 바꿀 사진도 같은 검사를 하고, 걸리면 그 자동 사진을 그대로 둔다.
      const AUTO_ARTICLES = 20;
      const list = Array.isArray(b.articles) ? b.articles : null;
      if (!list || !list.length || list.length > AUTO_ARTICLES) {
        res.status(400).json({ error: `articles(글 1~${AUTO_ARTICLES}편)가 필요합니다.` });
        return;
      }
      const now = new Date().toISOString();
      const entries: AutoPhotoEntry[] = [];
      let rejected = 0;
      let needPublic = false;
      // 「제품 화면」으로 표시한 제품들 — 그 제품의 화면 자리(productScreenSlotOf)는 화면 몫이라 실제 사진(표시 없는 업주 사진 · 홈페이지 · 공공
      // 사진)을 받지 않는다(2026-11-07 검토 2차 — 화면의 미리보기가 오래됐거나 표시를 뺀 뒤 저장해도). 자사 화면 · 앱이 그린 지도는 그대로.
      const brandNames = [tenant.brandName, ...(tenant.aliases ?? [])];
      const markedProducts = [...new Set(ownerRecords.flatMap((r) => (r.productScreen ? [r.productScreen.product] : [])))];
      const productSlot = (slot: string) => productScreenSlotOf(slot, markedProducts, brandNames) !== null;
      // 자동으로 넣을 사진 하나 — 맞지 않으면 null(rejected로 센다). 공공 사진인데 공공 사진 사용 확인이 없으면 needPublic.
      const autoPickOf = (raw: unknown): PhotoPick | null => {
        const p = pickOf(raw);
        // 자사 화면 — 사진 후보 검사(일러스트 · 사람 · 출처)는 보지 않는다(자사 사이트 화면이고 대체 텍스트는 화면 이름뿐이다). 지도는 뺀다.
        if (p?.screen) {
          if (!p.screen.saveAllowed) {
            rejected += 1;
            return null;
          }
          return { ...p.place, same: p.same, src: p.src, alt: p.alt, pageUrl: p.pageUrl, confirmedAt: now, auto: true, ...p.screen.fields };
        }
        // 앱이 그린 지도 — 사진 후보 검사는 보지 않는다(서버가 그린 그림이고 대체 텍스트 · 위치 문장 · 출처 줄은 서버가 단다).
        if (p?.map) return { ...p.place, same: p.same, src: p.src, alt: p.alt, pageUrl: p.pageUrl, confirmedAt: now, auto: true, ...p.map.fields };
        // 업주 사진 — 이 PC에 올린 사진(권리 확인을 받고 올렸다). 사진 후보 검사(사람 낱말 · 일러스트)는 화면이 설명으로 한다. 종류는 다시 본다
        // (2026-11-07 설계 · 검토 2차) — 「제품 화면」으로 표시한 사진은 그 자리에 맞는 종류일 때만, 표시하지 않은 사진은 화면 캡처가 아니고 표시한
        // 제품의 화면 자리도 아닐 때만(ownerPickAllowed).
        if (p?.owner) {
          if (!ownerPickAllowed(p.place.slot, p.owner.record, brandNames, markedProducts)) {
            rejected += 1;
            return null;
          }
          return { ...p.place, same: p.same, src: p.src, alt: p.alt, pageUrl: p.pageUrl, confirmedAt: now, auto: true, ...p.owner.fields };
        }
        const pub = p?.pub && typeof p.pub === 'object' ? p.pub : null;
        if (pub && !publicAt) {
          needPublic = true;
          return null;
        }
        // 받은 적 있는 관광공사 사진이면 그 장소 제목으로 사람 낱말을 보고(장소 이름을 뗀다), 제1유형이 아니면 뺀다.
        const tour = p ? tourPhotoInfo(p.src) : null;
        const candidate = p
          ? {
              src: p.src,
              alt: p.siteAlt,
              pageUrl: p.pageUrl,
              ...(pub ? { origin: 'public' as const, license: pub.license, creditText: pub.credit, ...(tour ? { place: tour.title } : {}) } : {}),
            }
          : null;
        if (!p || typeof p.pub === 'string' || !candidate || (tour && !tour.type1) || autoCandidateSkip(candidate, owned) || productSlot(p.place.slot)) {
          rejected += 1;
          return null;
        }
        return { ...p.place, same: p.same, src: p.src, alt: p.alt, pageUrl: p.pageUrl, confirmedAt: now, auto: true, ...(pub ?? ownSite(p.src)) };
      };
      // 바꾸거나 뺄 자동 사진의 주소 — https 사진, 또는 이 브랜드의 앱 주소(업주 사진 · 자사 화면 · 앱이 그린 지도 — 저장된 모양 그대로, 검토
      // 3차: 업주 사진을 바꾸거나 빼는 묶음이 통째로 400이었다). 쓰는 때에 그 자리의 자동 사진 주소와 같아야 바꾼다(saveAutoPhotoPicks).
      const replaceSrcOf = (v: unknown): string | null => {
        if (typeof v !== 'string') return null;
        const app = parseOwnerPhotoAppSrc(v) ?? parseScreenAppSrc(v) ?? parseMapAppSrc(v);
        return app ? (app.tenantId === tenant.tenantId ? v : null) : canonicalPhotoSrc(v);
      };
      for (const item of list) {
        const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const id = typeof r.actionId === 'string' ? r.actionId : '';
        const at = typeof r.generatedAt === 'string' ? r.generatedAt : '';
        const picks = Array.isArray(r.picks) ? r.picks : [];
        const creditList = Array.isArray(r.credits) ? r.credits : [];
        const replaceList = Array.isArray(r.replaces) ? r.replaces : [];
        if (
          !id ||
          !at ||
          (!picks.length && !creditList.length && !replaceList.length) ||
          picks.length > PHOTO_LIMITS.picks ||
          creditList.length > PHOTO_LIMITS.picks * 2 ||
          replaceList.length > PHOTO_LIMITS.picks
        ) {
          res.status(400).json({ error: `글마다 actionId · generatedAt과 사진 1~${PHOTO_LIMITS.picks}장(또는 붙일 출처 · 바꾸거나 뺄 자동 사진)이 필요합니다.` });
          return;
        }
        const clean: PhotoPick[] = [];
        for (const raw of picks) {
          const pick = autoPickOf(raw);
          if (needPublic) {
            res.status(409).json({ error: PUBLIC_NEEDED });
            return;
          }
          if (pick) clean.push(pick);
        }
        // 바꾸거나 뺄 자동 사진 — 자리 열쇠 · 화면이 본 주소가 맞지 않으면 400. 바꿀 사진이 검사에 걸리면 그 자리는 그대로(rejected).
        const replaces: AutoPhotoReplace[] = [];
        for (const raw of replaceList) {
          const x = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
          const place = placeOf(x.place);
          const src = replaceSrcOf(x.src);
          if (!place || !src) {
            res.status(400).json({ error: '바꾸거나 뺄 자동 사진의 자리(place)와 사진 주소(src)가 필요합니다.' });
            return;
          }
          if (x.pick === undefined) {
            replaces.push({ place, src });
            continue;
          }
          const pick = autoPickOf(x.pick);
          if (needPublic) {
            res.status(409).json({ error: PUBLIC_NEEDED });
            return;
          }
          if (pick && samePlace(pick, place)) replaces.push({ place, src, pick });
          else if (pick) rejected += 1;
        }
        const credits: PhotoCreditPatch[] = [];
        for (const raw of creditList) {
          const patch = creditOf(raw);
          if (typeof patch === 'string') {
            rejected += 1;
            continue;
          }
          if (!publicAt) {
            res.status(409).json({ error: PUBLIC_NEEDED });
            return;
          }
          credits.push(patch);
        }
        if (clean.length || credits.length || replaces.length) {
          entries.push({ actionId: id, generatedAt: at, picks: clean, ...(credits.length ? { credits } : {}), ...(replaces.length ? { replaces } : {}) });
        }
      }
      // 같은 작성자의 글 사이에 같은 사진 한 번 — 화면의 미리보기가 오래됐어도 쓰기 안에서 다시 본다(작성자 배정 기간에만).
      // refillCleared(「사람이 뺀 자리도 다시 채우기」)면 사람이 뺀 자리에도 넣되, 그 자리에서 뺀 사진은 넣지 않는다. 자기 시설 사진(B2B 브랜드는
      // 브랜드 이름 자리만)과 「제품 화면」으로 표시한 업주 사진은 브랜드 상한을 받지 않는다(2026-11-07 설계 D4).
      const productScreens = new Set(ownerRecords.filter((r) => r.productScreen).map((r) => r.id));
      const saved = await saveAutoPhotoPicks(tenant.tenantId, entries, AUTO_PICK_RULES.brandRepeat, await writerGroupOf(tenant.tenantId), {
        refillCleared: b.refillCleared === true,
        ownExempt: (p) =>
          ownPhotoExempt(p, tenant.brandName, tenant.marketScope) || (p.origin === 'owner' && p.ownerPhotoId !== undefined && productScreens.has(p.ownerPhotoId)),
      });
      res.json({ ...saved, skipped: saved.skipped + rejected });
      return;
    }
    const p = pickOf(b.pick);
    if (!p) {
      const asked = b.pick && typeof b.pick === 'object' ? (b.pick as Record<string, unknown>).origin : undefined;
      res.status(400).json({
        error:
          asked === 'screen'
            ? '화면 자리(slot · nth · same · heading)와 이 PC에 찍어 둔 자사 화면(screenId · variantId · shotId)이 필요합니다.'
            : asked === 'osm-map'
              ? '지도 자리(slot · nth · same · heading)와 이 PC에 그려 둔 지도(mapId)가 필요합니다.'
              : asked === 'owner'
                ? '사진 자리(slot · nth · same · heading)와 이 PC의 업주 사진(ownerPhotoId)이 필요합니다.'
              : '사진 자리(slot · nth · same · heading)와 https 사진 주소 · http(s) 페이지 주소가 필요합니다.',
      });
      return;
    }
    if (p.screen && !p.screen.saveAllowed) {
      res.status(400).json({ error: SCREEN_NOT_SAVED });
      return;
    }
    const { place, same, src, pageUrl, siteAlt, alt, pub } = p;
    if (typeof pub === 'string') {
      res.status(400).json({ error: pub });
      return;
    }
    if (pub && !publicAt) {
      res.status(409).json({ error: PUBLIC_NEEDED });
      return;
    }
    if (pub && tourPhotoInfo(src)?.type1 === false) {
      res.status(400).json({ error: TOUR_NOT_TYPE1 });
      return;
    }
    if (!pub && needsPhotoCredit(src, owned)) {
      res.status(400).json({ error: '출처 표시가 필요한 공공 사진이에요 — 「공공 사진」에서 출처와 함께 골라 주세요.' });
      return;
    }
    const replaces = placeOf(b.replaces);
    const pick: PhotoPick = { ...place, same, src, alt, pageUrl, confirmedAt: new Date().toISOString(), ...(p.screen?.fields ?? p.map?.fields ?? p.owner?.fields ?? pub ?? ownSite(src)) };
    const stored = await savePhotoPicks(
      tenant.tenantId,
      actionId,
      generatedAt,
      (cur) => {
        const rest = cur.filter((x) => !samePlace(x, place) && !(replaces && samePlace(x, replaces)));
        if (rest.length >= PHOTO_LIMITS.picks) {
          throw new RangeError(`사진은 글 하나에 ${PHOTO_LIMITS.picks}장까지예요 — 자리를 찾지 못한 사진을 먼저 빼 주세요.`);
        }
        return [...rest, pick];
      },
      (cleared) => cleared.filter((c) => !samePlace(c, place)),
    );
    res.json(siteAlt && !alt ? { ...stored, photoNote: '사이트의 사진 설명에 브랜드 사실에 없는 숫자가 있어, 사진 자리 글자를 설명으로 씁니다.' } : stored);
  } catch (err) {
    const status = err instanceof DraftChangedError ? 409 : err instanceof RangeError ? 400 : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 관광공사 사진(3단계) — 사이트 장소 하나(이름 · 다른 이름 · 주소 · 좌표)에 맞는 한국관광공사 TourAPI의 공공누리 제1유형 사진 후보.
// 공공 사진 사용 확인(photoRights.publicAt)이 있어야 하고, 키는 이 PC의 TOURAPI_SERVICE_KEY(server/tourPhotos.ts — 응답 7일 캐시).
// 한 번에 장소 하나. 서비스 오류는 200의 note · error로 알린다(키 값은 어디에도 싣지 않는다). Express 전용(Vercel 함수 12/12 —
// 웹은 /api/health에 tourApi가 없어 화면이 이 단계를 건너뛴다).
// mode=region이면 장소 없는 자리에 견줄 지역 사진 — 브랜드 도시 이름으로 찾은 관광사진(지역형 브랜드만, server/tourPhotos.ts
// findRegionTourPhotos). 같은 공공 사진 사용 확인 · 키 · 캐시 · 하루 상한을 쓴다.
app.get('/api/tourapi/photos/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  if (!tourApiConfigured()) {
    res.status(503).json({ error: '이 PC에 관광공사 TourAPI 키가 없어요.' });
    return;
  }
  const settings = await readPublishSettings(tenant.tenantId);
  if (!publicPhotosAllowed(settings, tenant.industry)) {
    res.status(409).json({ error: '먼저 이 브랜드의 공공 사진(공공누리) 사용 확인을 해 주세요 — 글의 「홈페이지 사진」 칸에 있습니다.' });
    return;
  }
  const q = req.query as Record<string, unknown>;
  if (q.mode === 'region') {
    try {
      res.json(await findRegionTourPhotos(tenant.region, tenant.marketScope));
    } catch (err) {
      const message = scrubTourKey(err instanceof Error ? err.message : String(err));
      console.warn(`[tourapi] ${tenant.tenantId} 지역 사진을 찾지 못했습니다: ${message}`);
      res.status(502).json({ error: `지역 사진을 찾지 못했어요 — ${message.slice(0, 160)}` });
    }
    return;
  }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? normSlotAlt(v).slice(0, max) : '');
  const place = text(q.place, 60);
  const names = (Array.isArray(q.name) ? q.name : [q.name]).map((n) => text(n, 60)).filter(Boolean).slice(0, 3);
  const address = text(q.address, 120);
  const num = (v: unknown, lo: number, hi: number) => {
    const n = typeof v === 'string' && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
  };
  // 좌표는 한국 안(대략)만 받는다 — 둘 다 있어야 쓴다.
  const lat = num(q.lat, 33, 39);
  const lng = num(q.lng, 124, 132);
  if (placeKey(place).length < 3) {
    res.status(400).json({ error: '장소 이름(place, 3글자 이상)이 필요합니다.' });
    return;
  }
  try {
    res.json(
      await findTourPhotos(
        { place, ...(names.length ? { names } : {}), ...(address ? { address } : {}), ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}) },
        tenant.region,
      ),
    );
  } catch (err) {
    const message = scrubTourKey(err instanceof Error ? err.message : String(err));
    console.warn(`[tourapi] ${tenant.tenantId} 「${place}」 관광공사 사진을 찾지 못했습니다: ${message}`);
    res.status(502).json({ error: `관광공사 사진을 찾지 못했어요 — ${message.slice(0, 160)}` });
  }
});

// 사진 장면(server/photoScenes.ts) — 자동 채우기 후보 사진의 장면 설명. 읽어 둔 장면은 그대로 주고(디스크 캐시, 모델이 바뀌기 전까지),
// 아직 없는 사진은 비전 모델(기본 Claude Sonnet 5.5)로 limit장까지(한 번에 SCENE_MAX_NEW장) 읽는다 — limit 0은 읽어 둔 것만. 남은 사진은
// pending · missing으로 알려 화면이 이어서 묻는다. 키가 없으면 읽어 둔 장면만 주고 알림(available false) — 화면은 장면 없이 지금처럼 고른다.
// 키 값 · 키가 든 주소는 어디에도 싣지 않는다. Express 전용(Vercel 함수 12/12 — 웹은 /api/health에 photoScenes가 없어 묻지 않는다).
app.post('/api/photo-scenes', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const list = Array.isArray(b.srcs) ? b.srcs : null;
  if (!list || !list.length || list.length > SCENE_MAX_SRCS || list.some((s) => typeof s !== 'string')) {
    res.status(400).json({ error: `srcs(사진 주소 1~${SCENE_MAX_SRCS}개)가 필요합니다.` });
    return;
  }
  const srcs = list.map((s) => canonicalPhotoSrc(s as string));
  if (srcs.some((s) => !s)) {
    res.status(400).json({ error: 'https 사진 주소만 받습니다.' });
    return;
  }
  const limit = b.limit === undefined ? SCENE_MAX_NEW : typeof b.limit === 'number' && Number.isInteger(b.limit) && b.limit >= 0 ? Math.min(b.limit, SCENE_MAX_NEW) : -1;
  if (limit < 0) {
    res.status(400).json({ error: `limit(0~${SCENE_MAX_NEW})이 맞지 않습니다.` });
    return;
  }
  // 화면이 요청을 버리면(시간 초과 · 창 닫힘) 새 사진을 읽기 시작하지 않는다 — 받을 쪽이 없는 호출은 비용 안내에도 잡히지 않는다.
  const gone = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) gone.abort();
  });
  try {
    res.json(await describePhotoScenes([...new Set(srcs as string[])], { limit, signal: gone.signal }));
  } catch (err) {
    const message = scrubSceneKey(err instanceof Error ? err.message : String(err));
    console.warn(`[photo-scenes] 사진 장면을 읽지 못했습니다: ${message}`);
    res.status(500).json({ error: `사진 장면을 읽지 못했어요 — ${message.slice(0, 160)}` });
  }
});

// 「사진 N장 받기」 — 저장된 고른 사진 하나의 파일(server/sitePhoto.ts). 화면이 보낸 주소가 아니라 그 자리에 고른 사진만 받는다.
// 사진 사용 확인이 없거나(의료 업종은 의료광고 확인까지) 화면이 본 초안이 다시 만들어졌으면 409. Express 전용(Vercel 함수 12/12).
app.get('/api/content-draft/:tenantId/photo-file', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const q = req.query as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? normSlotAlt(v) : '');
  const actionId = typeof q.actionId === 'string' ? q.actionId : '';
  const generatedAt = typeof q.generatedAt === 'string' ? q.generatedAt : '';
  const nth = typeof q.nth === 'string' && /^[1-9]\d?$/.test(q.nth) ? Number(q.nth) : 0;
  const slot = str(q.slot);
  const heading = str(q.heading);
  if (!actionId || !generatedAt || !slot || !nth) {
    res.status(400).json({ error: 'actionId · generatedAt · slot · nth가 필요합니다.' });
    return;
  }
  const stored = (await readDrafts(tenant.tenantId))[actionId];
  if (!stored || stored.generatedAt !== generatedAt) {
    res.status(409).json({ error: '그사이 초안이 다시 만들어졌어요. 초안을 다시 불러온 뒤 받아 주세요.' });
    return;
  }
  const pick = stored.photos?.find((p) => p.slot === slot && p.nth === nth && p.heading === heading && p.confirmedAt);
  if (!pick) {
    res.status(404).json({ error: '그 자리에 고른 사진이 없어요.' });
    return;
  }
  const settings = await readPublishSettings(tenant.tenantId);
  if (!photosAllowed(settings, tenant.industry)) {
    res.status(409).json({ error: '이 브랜드의 홈페이지 사진 사용 확인이 없어요.' });
    return;
  }
  // 내보내기와 같은 기준(exportPhotoPicks) — 출처 없는 공공 사진 · 공공 사진 사용 확인 전의 공공 사진은 받지 않는다. 받은 파일은 바이트 그대로 보낸다.
  if (!exportPhotoPicks(settings, tenant.industry, [pick]).length) {
    res.status(409).json({
      error:
        photoCreditState(pick) === 'missing'
          ? '출처가 없는 공공 사진이라 받지 않아요 — 글의 「홈페이지 사진」 칸에서 「출처 붙이기」를 하거나 사진을 바꿔 주세요.'
          : '이 브랜드의 공공 사진(공공누리) 사용 확인이 없어요.',
    });
    return;
  }
  // 자사 화면 — 이 PC에 찍어 둔 파일을 그대로 보낸다(바깥에서 받지 않는다). 지금 글에 넣지 않는 종류(지도)면 409.
  if (pick.origin === 'screen') {
    try {
      const png = await screenFileForPick(tenant.tenantId, tenant.ownedDomains, pick);
      if (png === 'not-allowed') {
        res.status(409).json({ error: '지도 화면은 카카오 지도 이용 조건을 확인하기 전까지 내보내지 않아요.' });
        return;
      }
      if (png === 'gone') {
        res.status(404).json({ error: '그 화면 파일이 이 PC에 없어요 — 화면을 다시 찍어 넣어 주세요.' });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', 'attachment; filename="photo.png"');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(png);
    } catch (err) {
      console.warn(`[photo-file] ${tenant.tenantId} 화면 ${pick.src} 읽기 실패:`, err);
      res.status(500).json({ error: '화면 파일을 읽지 못했어요.' });
    }
    return;
  }
  // 업주 사진 — 이 PC에 올린 파일을 그대로 보낸다.
  if (pick.origin === 'owner') {
    try {
      const file = isOwnerPhotoId(pick.ownerPhotoId) ? await readOwnerPhotoFile(tenant.tenantId, pick.ownerPhotoId) : null;
      if (!file) {
        res.status(404).json({ error: '그 업주 사진 파일이 이 PC에 없어요 — 업주 사진 보관함에 다시 올려 넣어 주세요.' });
        return;
      }
      res.setHeader('Content-Type', file.record.mime);
      res.setHeader('Content-Disposition', `attachment; filename="photo.${file.record.ext}"`);
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(file.bytes);
    } catch (err) {
      console.warn(`[photo-file] ${tenant.tenantId} 업주 사진 ${pick.src} 읽기 실패:`, err);
      res.status(500).json({ error: '업주 사진 파일을 읽지 못했어요.' });
    }
    return;
  }
  // 앱이 그린 지도 — 이 PC에 그려 둔 파일을 그대로 보낸다(출처 줄은 함께 받는 「사진 출처」 파일 · 글의 설명 줄에 있다).
  if (pick.origin === 'osm-map') {
    try {
      const png = await mapFileForPick(tenant.tenantId, pick);
      if (png === 'gone') {
        res.status(404).json({ error: '그 지도 파일이 이 PC에 없어요 — 지도를 다시 그려 넣어 주세요.' });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', 'attachment; filename="photo.png"');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(png);
    } catch (err) {
      console.warn(`[photo-file] ${tenant.tenantId} 지도 ${pick.src} 읽기 실패:`, err);
      res.status(500).json({ error: '지도 파일을 읽지 못했어요.' });
    }
    return;
  }
  try {
    const file = await fetchSitePhoto(pick.src);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="photo.${file.ext}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(file.bytes));
  } catch (err) {
    console.warn(`[photo-file] ${tenant.tenantId} ${pick.src} 받기 실패:`, err);
    res.status(502).json({ error: publicCollectorError(err).message });
  }
});

// 업주 사진 보관함(src/lib/ownerPhotos.ts · server/ownerPhotos.ts, 2026-11-06) — 업주(자기 시설) 사진을 브랜드 홈페이지에 올리지 않고 이 PC에만
// 두고 글의 사진 자리에 쓴다. 올리기는 사진 바이트 그대로(Content-Type image/*), 설명 · 권리는 쿼리(alt · holder · note · confirmed=1). 권리
// 확인(confirmed)이 없으면 400. 올린 뒤 장면을 한 번 읽는다(키가 없으면 sceneError — 설명 글자로만 맞춘다). Express 전용(Vercel 함수 12/12 —
// 웹은 업주 사진이 없다).
const ownerPhotoErrorStatus = (err: unknown) => (err instanceof OwnerPhotoError ? (err.code === 'not-found' ? 404 : 400) : err instanceof RangeError ? 400 : 500);
const PRODUCT_SCREEN_INVALID = `「제품 화면」의 제품 이름은 한 줄 ${PRODUCT_SCREEN_MAX}자까지, 이름마다 2자 이상이어야 해요(쉼표로 다른 이름 — 예: 「NEGOTIUM, 네고시움」). 화면 · 앱 · AI 같은 흔한 낱말과 줄바꿈 · <>는 쓸 수 없어요.`;
async function readOwnerScene(tenantId: string, rec: OwnerPhotoRecord, bytes: Buffer): Promise<{ record: OwnerPhotoRecord; calls: number }> {
  try {
    const { scene, calls } = await describeLocalPhoto(bytes, rec.mime, { id: rec.id });
    return { record: (await setOwnerPhotoScene(tenantId, rec.id, scene)) ?? rec, calls };
  } catch (err) {
    const message = scrubSceneKey(err instanceof Error ? err.message : String(err));
    return { record: (await setOwnerPhotoScene(tenantId, rec.id, null, message)) ?? rec, calls: 0 };
  }
}

app.get('/api/owner-photos/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ photos: (await readOwnerPhotos(tenant.tenantId)).map((r) => ownerPhotoView(tenant.tenantId, r)), scenesAvailable: photoScenesConfigured() });
});

app.post(
  '/api/owner-photos/:tenantId',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'], limit: OWNER_PHOTO_MAX_BYTES }),
  async (req, res) => {
    const tenant = await findTenant(req.params.tenantId);
    if (!tenant) {
      res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
      return;
    }
    const q = req.query as Record<string, unknown>;
    if (q.confirmed !== '1') {
      res.status(400).json({ error: '업주(촬영자)에게 홈페이지 · 블로그 게시 허락을 받았는지 먼저 확인해 주세요.' });
      return;
    }
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // 「제품 화면」 표시(product — 제품 이름, 쉼표로 다른 이름) — 주면 이름이 맞아야 올린다(두 번 주면 — 글자가 아니면 — 400).
    if (q.product !== undefined && typeof q.product !== 'string') {
      res.status(400).json({ error: PRODUCT_SCREEN_INVALID });
      return;
    }
    const asked = typeof q.product === 'string' && q.product.trim() !== '';
    const productScreen = asked ? cleanProductScreen(q.product) : null;
    if (asked && !productScreen) {
      res.status(400).json({ error: PRODUCT_SCREEN_INVALID });
      return;
    }
    try {
      const { record, existed } = await addOwnerPhoto(tenant.tenantId, bytes, {
        alt: typeof q.alt === 'string' ? q.alt : '',
        holder: q.holder,
        note: q.note,
        ...(productScreen ? { productScreen } : {}),
      });
      const read = record.scene ? { record, calls: 0 } : await readOwnerScene(tenant.tenantId, record, bytes);
      res.status(existed ? 200 : 201).json({ photo: ownerPhotoView(tenant.tenantId, read.record), existed, sceneCalls: read.calls });
    } catch (err) {
      res.status(ownerPhotoErrorStatus(err)).json({ error: err instanceof Error ? err.message : String(err) });
    }
  },
);

// 설명(alt)을 고치거나 「제품 화면」 표시(productScreen — { product } 또는 null로 빼기)를 바꾼다(둘 다 한 번에 줄 수 있다).
app.patch('/api/owner-photos/:tenantId/:id', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant || !isOwnerPhotoId(req.params.id)) {
    res.status(404).json({ error: '그 업주 사진이 없어요.' });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const alt = body.alt;
  const hasProduct = Object.hasOwn(body, 'productScreen');
  if (typeof alt !== 'string' && !hasProduct) {
    res.status(400).json({ error: '설명(alt)이나 「제품 화면」 표시(productScreen)가 필요합니다.' });
    return;
  }
  let productScreen: OwnerProductScreen | null = null;
  if (hasProduct && body.productScreen !== null) {
    const raw = body.productScreen && typeof body.productScreen === 'object' ? (body.productScreen as Record<string, unknown>).product : undefined;
    productScreen = cleanProductScreen(raw);
    if (!productScreen) {
      res.status(400).json({ error: PRODUCT_SCREEN_INVALID });
      return;
    }
  }
  try {
    let rec = typeof alt === 'string' ? await updateOwnerPhotoAlt(tenant.tenantId, req.params.id, alt) : null;
    if (hasProduct) rec = await setOwnerPhotoProductScreen(tenant.tenantId, req.params.id, productScreen);
    res.json({ photo: ownerPhotoView(tenant.tenantId, rec!) });
  } catch (err) {
    res.status(ownerPhotoErrorStatus(err)).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/owner-photos/:tenantId/:id/scene', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  const file = tenant ? await readOwnerPhotoFile(tenant.tenantId, req.params.id) : null;
  if (!tenant || !file) {
    res.status(404).json({ error: '그 업주 사진이 없어요.' });
    return;
  }
  const read = await readOwnerScene(tenant.tenantId, file.record, file.bytes);
  res.json({ photo: ownerPhotoView(tenant.tenantId, read.record), sceneCalls: read.calls });
});

app.delete('/api/owner-photos/:tenantId/:id', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant || !isOwnerPhotoId(req.params.id)) {
    res.status(404).json({ error: '그 업주 사진이 없어요.' });
    return;
  }
  try {
    const removed = await removeOwnerPhoto(tenant.tenantId, req.params.id);
    if (!removed) {
      res.status(404).json({ error: '그 업주 사진이 없어요.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(ownerPhotoErrorStatus(err)).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 업주 사진 파일 — /api/owner-photos/<tenant>/<id>.<ext>(글의 사진 기록에 적는 앱 주소). 목록에 있는 id · 그 확장자만 준다. 내용으로 이름을
// 지었으므로 바뀌지 않는다(오래 캐시).
app.get('/api/owner-photos/:tenantId/:file', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  const m = /^([0-9a-f]{16})\.(jpg|png|webp)$/.exec(req.params.file);
  const file = tenant && m ? await readOwnerPhotoFile(tenant.tenantId, m[1]!) : null;
  if (!tenant || !m || !file || file.record.ext !== m[2]) {
    res.status(404).json({ error: '그 업주 사진이 없어요.' });
    return;
  }
  res.setHeader('Content-Type', file.record.mime);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.send(file.bytes);
});

// 자사 화면 찍기(src/lib/screenCapture.ts · server/screens.ts) — { tenantId, screenId, variantId }. 찍을 주소는 브랜드 자사 사이트
// (ownedDomains)의 화면 프로필에서만 만든다(화면이 주소를 보내지 않는다). 메인 프로세스가 숨긴 창으로 찍고 서버가 이 PC에 저장한다.
// 오늘(KST) 같은 주소로 찍어 둔 것이 있으면 다시 찍지 않는다(reused). 설치한 데스크톱 앱에서만 찍는다 — 아니면 503(/api/health screens).
// 지도도 찍고 미리보기는 하지만 글에 넣지는 않는다(saveAllowed). Express 전용(Vercel 함수 12/12).
app.post('/api/screens/capture', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const tenantId = typeof b.tenantId === 'string' ? b.tenantId : '';
  if (!tenantId) {
    res.status(400).json({ error: 'tenantId · screenId · variantId가 필요합니다.' });
    return;
  }
  const tenant = await findTenant(tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${tenantId}` });
    return;
  }
  const profile = screenProfileFor(tenant.ownedDomains, tenant.brandPageUrl);
  if (!profile) {
    res.status(404).json({ error: '이 브랜드에는 찍을 자사 화면이 없어요.' });
    return;
  }
  const target = findScreenVariant(profile, b.screenId, b.variantId);
  if (!target) {
    res.status(400).json({ error: '화면(screenId) · 변형(variantId)이 이 브랜드의 화면 목록에 없어요.' });
    return;
  }
  try {
    const { shot, reused } = await captureScreenShot(tenant.tenantId, { profile, ...target });
    res.json({ shot: screenShotView(tenant.tenantId, shot), reused, saveAllowed: screenSaveAllowed(target.screen.kind) });
  } catch (err) {
    if (err instanceof ScreenCaptureError) {
      if (err.code !== 'unavailable') console.warn(`[screens] ${tenant.tenantId} ${target.screen.id}/${target.variant.id} 찍기 실패(${err.code}): ${err.message}`);
      res.status(captureErrorStatus(err.code)).json({ error: err.message, code: err.code });
      return;
    }
    console.warn(`[screens] ${tenant.tenantId} ${target.screen.id}/${target.variant.id} 저장 실패:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 자사 화면 목록 — 이 브랜드의 화면 · 변형(프로필, 지금 글에 넣을 수 있는지 saveAllowed)과 이 PC에 찍어 둔 화면(늦게 찍은 것부터).
// 프로필이 없는 브랜드는 screens가 비어 있다. available은 이 실행에서 찍을 수 있는지(/api/health screens와 같다). 장소 안내(placePages)는
// 변형이 사이트 장소마다라 variants가 비어 있다 — 화면이 장소 사전에서 고르고, 찍기는 서버가 장소 목록으로 다시 본다.
app.get('/api/screens/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const profile = screenProfileFor(tenant.ownedDomains, tenant.brandPageUrl);
  const shots = (await readScreenShots(tenant.tenantId)).sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    available: screenCaptureAvailable(),
    host: profile?.host ?? null,
    screens: profile
      ? profile.screens.filter((s) => !s.drawOnly).map((s) => ({
          id: s.id,
          kind: s.kind,
          label: s.label,
          saveAllowed: screenSaveAllowed(s.kind),
          ...(s.placePages ? { placePages: true } : {}),
          variants: s.variants.map((v) => ({ id: v.id, label: v.label, url: screenUrl(profile, v) })),
        }))
      : [],
    shots: shots.map((s) => screenShotView(tenant.tenantId, s)),
  });
});

// 자사 화면 파일 — /api/screens/<tenant>/<id>.png(글의 사진 기록에 적는 앱 주소). id는 PNG sha256 앞 16자(소문자 16진수)이고 그 브랜드의
// 목록(screens.json)에 있는 것만 준다 — 다른 경로 글자는 받지 않는다. 내용으로 이름을 지었으므로 바뀌지 않는다(오래 캐시).
app.get('/api/screens/:tenantId/:file', async (req, res) => {
  const m = /^([0-9a-f]{16})\.png$/.exec(req.params.file);
  const tenant = m ? await findTenant(req.params.tenantId) : undefined;
  if (!m || !tenant) {
    res.status(404).json({ error: '그 화면 파일이 없어요.' });
    return;
  }
  try {
    const png = await readScreenFile(tenant.tenantId, m[1]!);
    if (!png) {
      res.status(404).json({ error: '그 화면 파일이 없어요.' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(png);
  } catch (err) {
    console.warn(`[screens] ${tenant.tenantId} 화면 파일 ${m[1]} 읽기 실패:`, err);
    res.status(500).json({ error: '화면 파일을 읽지 못했어요.' });
  }
});

// 군산 지도 그림(src/lib/mapImage.ts · server/maps.ts · server/mapPoints.ts) — 카카오 · 네이버 지도 대신 앱이 동봉한 OSM 데이터로 그린 지도.
// 장소 목록 출처가 있는 프로필(군산각 — ScreenProfile.mapPoints)만. 그리기는 설치한 데스크톱 앱(서버가 utilityProcess)에서만 — 웹 · dev는
// 그려 둔 지도만 쓴다(그리기 요청은 503). Express 전용(Vercel 함수 12/12 — 웹에는 이 라우트가 없다).
const mapProfileOf = (tenant: TenantConfig) => {
  const profile = screenProfileFor(tenant.ownedDomains, tenant.brandPageUrl);
  return profile?.mapPoints ? profile : null;
};

// 지도 목록 — 그릴 수 있는지(available — /api/health maps와 같다), 장소 목록 출처가 있는지(source), 저장한 장소 목록의 판 · 받은 때(없으면 null —
// 받지 않는다), 이 PC에 그려 둔 지도(늦게 그린 것부터 — 앱 주소 · 대체 텍스트 · 위치 문장).
app.get('/api/maps/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const profile = mapProfileOf(tenant);
  const saved = profile ? await readMapPoints(tenant.tenantId) : null;
  const records = profile ? (await readMapImages(tenant.tenantId)).sort((a, b) => Date.parse(b.drawnAt) - Date.parse(a.drawnAt)) : [];
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    available: mapRenderAvailable(),
    source: Boolean(profile),
    points: saved ? { fetchedAt: saved.fetchedAt, source: saved.source, version: saved.version, count: saved.points.length } : null,
    maps: records.map((r) => mapImageView(tenant.tenantId, r)),
  });
});

// 지도 장소 목록 — 저장한 목록이 기한 안이면 그것, 아니면 자사 사이트 /map/을 GET으로 받아 점만 저장한다(server/mapPoints.ts — 페이지 HTML은
// 저장하지 않는다). 받지 못하면 저장한 목록(stale · warning), 그것도 없으면 502.
app.get('/api/maps/:tenantId/points', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const profile = mapProfileOf(tenant);
  if (!profile) {
    res.status(404).json({ error: '이 브랜드에는 지도 장소 목록 출처가 없어요.' });
    return;
  }
  try {
    const got = await loadMapPoints(tenant.tenantId, profile);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...got.file, fetched: got.fetched, stale: got.stale, ...(got.warning ? { warning: got.warning } : {}) });
  } catch (err) {
    if (err instanceof MapPointsError) {
      res.status(err.code === 'no-source' ? 404 : 502).json({ error: err.message, code: err.code });
      return;
    }
    console.warn(`[maps] ${tenant.tenantId} 장소 목록 실패:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 지도 그리기 — { maps: [{ ids: [장소 id …] }] }(한 번에 8장까지, 장소 1~12곳). 좌표 · 이름은 서버의 장소 목록에서만 찾고, 틀은 서버가 정해
// (공군기지 상자를 피한다) 메인 프로세스가 그린다. 같은 장소 묶음 · 같은 판으로 그려 둔 것은 다시 그리지 않는다(reused — 그릴 수 없어도 준다).
// 결과는 장마다(ok · map 또는 code · message). 그릴 수 없는 실행에서 아무것도 주지 못하면 503(설치한 데스크톱 앱에서만 그린다).
app.post('/api/maps/:tenantId/render', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const profile = mapProfileOf(tenant);
  if (!profile) {
    res.status(404).json({ error: '이 브랜드에는 지도 장소 목록 출처가 없어요.' });
    return;
  }
  const MAX_MAPS = 8;
  const list = (req.body ?? {}) as { maps?: unknown };
  const wanted = Array.isArray(list.maps) ? list.maps.map((m) => (m && typeof m === 'object' ? (m as { ids?: unknown }).ids : null)) : null;
  if (!wanted || !wanted.length || wanted.length > MAX_MAPS || !wanted.every((ids) => Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === 'string'))) {
    res.status(400).json({ error: `maps(지도 1~${MAX_MAPS}장, 장마다 장소 id 목록 ids)가 필요합니다.` });
    return;
  }
  let points: Awaited<ReturnType<typeof loadMapPoints>>;
  try {
    points = await loadMapPoints(tenant.tenantId, profile);
  } catch (err) {
    if (err instanceof MapPointsError) {
      res.status(err.code === 'no-source' ? 404 : 502).json({ error: err.message, code: err.code });
      return;
    }
    console.warn(`[maps] ${tenant.tenantId} 장소 목록 실패:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  const results: Record<string, unknown>[] = [];
  for (const ids of wanted as string[][]) {
    try {
      const { record, reused } = await drawMapVariant(tenant.tenantId, profile, points.file, ids);
      results.push({ ids, ok: true, reused, map: mapImageView(tenant.tenantId, record) });
    } catch (err) {
      if (err instanceof MapRenderError) {
        if (err.code !== 'unavailable') console.warn(`[maps] ${tenant.tenantId} 지도 그리기 실패(${err.code}): ${err.message}`);
        results.push({ ids, ok: false, code: err.code, status: mapErrorStatus(err.code), message: err.message });
        continue;
      }
      console.warn(`[maps] ${tenant.tenantId} 지도 저장 실패:`, err);
      results.push({ ids, ok: false, code: 'failed', status: 500, message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (results.every((r) => r.code === 'unavailable')) {
    res.status(503).json({ error: MAP_UNAVAILABLE_MESSAGE, code: 'unavailable', results });
    return;
  }
  res.json({ available: mapRenderAvailable(), results, points: { version: points.file.version, fetchedAt: points.file.fetchedAt, ...(points.warning ? { warning: points.warning } : {}) } });
});

// 그린 지도 파일 — /api/maps/<tenant>/<id>.png(글의 사진 기록에 적는 앱 주소). id는 그림 이름(sha256 앞 16자)이고 그 브랜드의 목록(maps.json)에
// 있는 것만 준다 — 다른 경로 글자는 받지 않는다. 같은 이름이면 같은 그림이다(오래 캐시).
app.get('/api/maps/:tenantId/:file', async (req, res) => {
  const m = /^([0-9a-f]{16})\.png$/.exec(req.params.file);
  const tenant = m ? await findTenant(req.params.tenantId) : undefined;
  if (!m || !tenant) {
    res.status(404).json({ error: '그 지도 파일이 없어요.' });
    return;
  }
  try {
    const png = await readMapFile(tenant.tenantId, m[1]!);
    if (!png) {
      res.status(404).json({ error: '그 지도 파일이 없어요.' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(png);
  } catch (err) {
    console.warn(`[maps] ${tenant.tenantId} 지도 파일 ${m[1]} 읽기 실패:`, err);
    res.status(500).json({ error: '지도 파일을 읽지 못했어요.' });
  }
});

// 사람이 고친 초안 저장. 사실 가드를 돌려 경고만 남기고 저장은 막지 않는다 — 사람이 확인한
// 사실일 수 있다. 다만 우리가 판정 엔진에 요구하는 기준을 사람에게만 면제하지는 않는다.
app.put('/api/content-draft/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actionId = typeof b.actionId === 'string' ? b.actionId : '';
  const markdown = typeof b.markdown === 'string' ? b.markdown : '';
  if (!actionId || !markdown.trim()) {
    res.status(400).json({ error: 'actionId와 markdown이 필요합니다.' });
    return;
  }
  const brief = (await readBriefs(tenant.tenantId))[actionId];
  try {
    const stored = await saveEditedDraft(
      tenant.tenantId,
      actionId,
      markdown,
      tenant.factGraph ?? [],
      brief?.brief.questionsToAnswer ?? [],
      getJudgeClient(),
    );
    res.json(stored);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 콘텐츠 초안 — 브리프에서 한 걸음. 팩트 그래프로 쓸 수 있는 문단만 채우고, 사실이 없는
// 자리는 문장을 지어내지 않고 gap으로 비운다(b9c-content-draft). 데스크톱·로컬 전용.
app.get('/api/content-draft/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  res.json(await readDrafts(tenant.tenantId));
});
app.post('/api/content-draft/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actionId = typeof b.actionId === 'string' ? b.actionId : '';
  if (!actionId) {
    res.status(400).json({ error: 'actionId가 필요합니다.' });
    return;
  }
  // 작성자 배정 기간에는 배정표 글만 — 브리프가 이미 있어도 초안은 만들지 않는다(server/probePlanStore.ts).
  const refused = await checkProbeAction(tenant.tenantId, actionId, b.bankVersion);
  if (refused) {
    res.status(400).json({ error: refused });
    return;
  }
  // 초안은 브리프에서 한 걸음이다 — 브리프 없이 만들면 구조도 사실 목록도 없는 맨글이 된다.
  const brief = (await readBriefs(tenant.tenantId))[actionId];
  if (!brief) {
    res.status(409).json({ error: '이 항목의 브리프가 먼저 있어야 합니다. "브리프 만들기"를 실행하세요.' });
    return;
  }
  const force = req.query.force === '1';
  try {
    if (!force) {
      const existing = (await readDrafts(tenant.tenantId))[actionId];
      if (existing) {
        res.json({ ...existing, reused: true });
        return;
      }
    }
    const stored = await generateDraft(
      tenant.tenantId,
      actionId,
      {
        brandName: tenant.brandName,
        industry: tenant.industry,
        region: tenant.region,
        factGraph: tenant.factGraph ?? [],
        questionTexts: brief.brief.questionsToAnswer,
        brief: brief.brief,
        targetDomain: typeof b.targetDomain === 'string' ? b.targetDomain : undefined,
        language: tenant.questionLanguage,
        // 블로그 글 형식 — 영어 테넌트에는 프롬프트 · 정규화가 쓰지 않는다(articleFormatOf).
        format: b.format === 'article' ? 'article' : undefined,
      },
      getWriterClient(),
      getJudgeClient(),
    );
    res.json({ ...stored, reused: false });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/tenants/:tenantId/fact-graph', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const file = await readFactGraphFile(tenant.tenantId);
  res.json({ tenantId: tenant.tenantId, source: file ? 'file' : 'config', factGraph: file ?? tenant.factGraph ?? [] });
});

// 브랜드 페이지에서 팩트 그래프 후보를 뽑는다. **저장하지 않는다** — 사람이 골라 넣는다.
// 값이 페이지에 글자 그대로 없으면 버린다(factExtract 참고).
// 등록 **전** 브랜드에서 사실 후보를 뽑는다 — 온보딩용. 테넌트가 아직 없으므로 url·brandName을 직접 받는다.
// 저장하지 않는 것은 위와 같다. 온보딩 화면이 고른 것만 테넌트 초안의 factGraph에 담아 등록한다.
app.post('/api/fact-candidates', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const url = typeof b.url === 'string' ? b.url.trim() : '';
  const brandName = typeof b.brandName === 'string' ? b.brandName.trim() : '';
  if (!url || !brandName) {
    res.status(400).json({ error: 'url과 brandName이 필요합니다.' });
    return;
  }
  const industry = typeof b.industry === 'string' ? b.industry.trim() : '';
  // 온보딩 화면은 사람이 친 값을 그대로 보낸다("example.com/a"). 스킴을 붙이고 http(s)인지 본다 —
  // 브랜드 페이지 저장과 같은 규칙(ftp://·javascript: 거절, 점 없는 호스트 거절).
  // **정규화 실패는 입력 잘못이므로 400이다.** try 안에 두면 서버 오류(500)로 나가 원인이 가려진다.
  let normalized: string | null;
  try {
    normalized = normalizeBrandPageUrl(url);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (!normalized) {
    res.status(400).json({ error: '읽을 주소가 없습니다.' });
    return;
  }
  try {
    res.json(await extractFactCandidates(normalized, brandName, industry, getJudgeClient()));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/tenants/:tenantId/fact-candidates', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const given = typeof body.url === 'string' ? body.url.trim() : '';
  // 등록된 브랜드 페이지 → 소유 도메인 루트 순. 루트는 회사 소개만 있거나(스테이,머뭄은 아예
  // 콘솔 껍데기) 사실이 없는 경우가 많아, 브랜드 페이지가 있으면 그쪽이 먼저다.
  const domain = (tenant.ownedDomains ?? [])[0] ?? '';
  const url = given || tenant.brandPageUrl || (domain ? `https://${domain.replace(/^https?:\/\//, '')}` : '');
  if (!url) {
    res.status(400).json({ error: '읽을 주소가 없습니다. 브랜드 페이지 주소를 등록하거나 url을 넘기세요.' });
    return;
  }
  try {
    const file = await readFactGraphFile(tenant.tenantId);
    const existing = file ?? tenant.factGraph ?? [];
    res.json(await extractFactCandidates(url, tenant.brandName, tenant.industry, getJudgeClient(), existing));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 초안의 빈칸 → 브랜드 페이지에서 그 값 찾기. 사실 추출과 같은 가드를 쓰고, 저장하지 않는다.
app.post('/api/tenants/:tenantId/fact-for-gaps', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const needs = Array.isArray(body.needs)
    ? body.needs.filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map((n) => n.trim())
    : [];
  if (!needs.length) {
    res.status(400).json({ error: '찾을 항목(needs)이 비어 있습니다.' });
    return;
  }
  const given = typeof body.url === 'string' ? body.url.trim() : '';
  const domain = (tenant.ownedDomains ?? [])[0] ?? '';
  const url = given || tenant.brandPageUrl || (domain ? `https://${domain.replace(/^https?:\/\//, '')}` : '');
  if (!url) {
    res.status(400).json({ error: '읽을 주소가 없습니다. 브랜드 페이지 주소를 등록해 주세요.' });
    return;
  }
  try {
    const file = await readFactGraphFile(tenant.tenantId);
    const existing = file ?? tenant.factGraph ?? [];
    res.json(await findFactsForGaps(url, tenant.brandName, tenant.industry, needs, getJudgeClient(), existing));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put('/api/tenants/:tenantId/brand-page', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    const url = normalizeBrandPageUrl((req.body as { url?: unknown } | undefined)?.url);
    await writeBrandPageUrl(tenant.tenantId, url);
    res.json({ ok: true, brandPageUrl: url ?? '' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Site AEO Score의 주차별 기록. 진단 자체는 화면(브라우저)에서 채점하므로 여기서는 받아 적기만 한다.
app.get('/api/site-scores/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  res.json(await readSiteScores(tenant.tenantId));
});

app.put('/api/site-scores/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const body = (req.body ?? {}) as {
    score?: unknown;
    grade?: unknown;
    url?: unknown;
    pageTitle?: unknown;
    collectionMode?: unknown;
    categories?: unknown;
  };
  // 총점이 없는 진단(수집 실패 등)은 기록하지 않는다. 0점으로도, 중간값으로도 적지 않는다 —
  // 읽지 못한 주는 "그 주에 값이 없다"로 남아야 추이가 거짓말을 하지 않는다.
  if (typeof body.score !== 'number' || !Number.isFinite(body.score)) {
    res.status(400).json({ error: '총점이 없는 진단은 기록하지 않습니다.' });
    return;
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!urlBelongsToTenant(url, tenant)) {
    res.status(400).json({ error: `${tenant.brandName}의 소유 주소가 아닙니다: ${url || '(빈 주소)'}` });
    return;
  }
  const categories = Array.isArray(body.categories)
    ? body.categories.map((c) => {
        const r = (c ?? {}) as Record<string, unknown>;
        return {
          id: String(r.id ?? ''),
          name: String(r.name ?? ''),
          score: typeof r.score === 'number' ? r.score : null,
          maxScore: typeof r.maxScore === 'number' ? r.maxScore : 0,
        };
      })
    : [];
  try {
    const saved = await writeSiteScore(tenant.tenantId, {
      score: body.score,
      grade: typeof body.grade === 'string' ? body.grade : null,
      url,
      pageTitle: typeof body.pageTitle === 'string' ? body.pageTitle : '',
      collectionMode: typeof body.collectionMode === 'string' ? body.collectionMode : 'static',
      categories,
    });
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 브랜드별 시장 범위(지역형 · 전국형 · B2B형) — data/<tenant>/market-scope.json(tenantScopeStore.ts).
// 질문지는 다음에 새로 만들 때부터 따른다. 이미 만든 질문지는 그대로라 측정 결과도 그대로다.
app.put('/api/tenants/:tenantId/market-scope', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  let scope;
  try {
    scope = normalizeTenantScope(req.body);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  try {
    await writeTenantScope(tenant.tenantId, scope);
    res.json({ tenantId: tenant.tenantId, ...scope });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 브랜드별 발행 설정(글 끝 상담 안내 · 문의 링크 · 태그 · 카테고리 · 블로그 주소) — data/<tenant>/publish-settings.json.
// Express 전용이다(Vercel 함수는 12/12). 웹은 콘텐츠 생성이 없어 이 설정도 쓰지 않는다.
app.get('/api/tenants/:tenantId/publish-settings', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json((await readPublishSettings(tenant.tenantId)) ?? {});
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put('/api/tenants/:tenantId/publish-settings', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  let settings;
  try {
    settings = normalizePublishSettings(req.body);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  // 사진 사용 확인은 이 화면이 보내지 않는다(서버만 찍는다) — 보낸 값은 버리고 저장된 값을 이어받는다.
  delete settings.photoRights;
  try {
    res.json(await updatePublishSettings(tenant.tenantId, (cur) => ({ ...settings, ...(cur?.photoRights ? { photoRights: cur.photoRights } : {}) })));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 홈페이지 사진을 글에 써도 된다는 확인(브랜드별 한 번, src/lib/articlePhotos.ts) — 확인 시각은 서버가 찍는다. 의료 업종은
// 의료광고(환자 · 시술 전후 사진) 확인(medical)까지 받아야 한다. public: true는 공공 사진(공공누리 제1유형) 사용 확인(publicAt)이고
// 홈페이지 사진 확인이 먼저 있어야 한다(409). 홈페이지 사진을 다시 확인해도 공공 사진 확인은 남는다. Express 전용이다(Vercel 함수 12/12 —
// 웹은 사진을 고르지 않는다).
app.put('/api/tenants/:tenantId/photo-rights', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const body = (req.body ?? {}) as { medical?: unknown; public?: unknown };
  const now = new Date().toISOString();
  if (body.public === true) {
    try {
      res.json(
        await updatePublishSettings(tenant.tenantId, (cur) => {
          if (!cur?.photoRights) throw new RangeError('먼저 이 브랜드의 홈페이지 사진 사용 확인을 해 주세요.');
          return { ...cur, photoRights: { ...cur.photoRights, publicAt: now } };
        }),
      );
    } catch (err) {
      res.status(err instanceof RangeError ? 409 : 500).json({ error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  const medical = body.medical === true;
  if (isPhotoMedical(tenant.industry) && !medical) {
    res.status(400).json({ error: '의료 업종은 환자 · 시술 전후 사진이 아닌지 확인(의료광고)까지 받아야 사진을 쓸 수 있어요.' });
    return;
  }
  try {
    res.json(
      await updatePublishSettings(tenant.tenantId, (cur) => ({
        ...cur,
        photoRights: {
          confirmedAt: now,
          ...(medical ? { medical: true as const } : {}),
          ...(cur?.photoRights?.publicAt ? { publicAt: cur.photoRights.publicAt } : {}),
        },
      })),
    );
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 추가 글 — 본 글에서 질문 몇 개를 떼어 따로 쓰는 글의 정의(server/extraArticles.ts · src/lib/extraArticles.ts). 데스크톱·로컬 전용이다
// (Vercel 함수는 12/12 — 웹은 404를 「기능 없음」으로 읽고 칸을 숨긴다). 오류는 이유와 함께 돌려준다(400 잘못된 값 · 409 다른 글과
// 부딪힘 · 500 파일이 깨짐 — 쓰지 않는다).
function sendExtraArticlesError(res: import('express').Response, err: unknown) {
  res.status(err instanceof ExtraArticlesError ? err.status : 500).json({ error: err instanceof Error ? err.message : String(err) });
}

app.get('/api/extra-articles/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await readExtraArticles(tenant.tenantId));
  } catch (err) {
    sendExtraArticlesError(res, err);
  }
});

app.post('/api/extra-articles/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await createExtraArticle(tenant.tenantId, req.body ?? {}));
  } catch (err) {
    sendExtraArticlesError(res, err);
  }
});

app.patch('/api/extra-articles/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await patchExtraArticle(tenant.tenantId, req.body ?? {}));
  } catch (err) {
    sendExtraArticlesError(res, err);
  }
});

// 작성자 배정 — data/<tenant>/probe-plan.json을 읽기만 한다(server/probePlanStore.ts · src/lib/probePlan.ts). 데스크톱·로컬 전용이다
// (Vercel 함수는 12/12 — 웹은 404를 「배정 없음」으로 읽는다). 파일이 없으면 plan null, 깨졌으면 corrupt(글 만들기는 서버가 막는다).
app.get('/api/probe-plan/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await readProbePlan(tenant.tenantId));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 경쟁사 편집 서랍의 처음 상태 — 함께 측정·대기, 경쟁사별 최근 점수·비교 질문, 예전 경쟁사(competitorEditor.ts).
// 읽기만 한다. Express 전용이다(Vercel 함수는 12/12이고, 웹은 이 서랍을 띄우지 않는다).
app.get('/api/tenants/:tenantId/competitors', async (req, res) => {
  try {
    const runtime = await loadRuntimeTenants();
    const tenant = runtime.find((t) => t.tenantId === req.params.tenantId);
    if (!tenant || tenant.cohortOnly) {
      res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
      return;
    }
    res.json(await buildEditorState(tenant, runtime, store));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

function sendEditorError(res: import('express').Response, err: unknown): void {
  const status = err instanceof EditorError ? err.status : 500;
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

// 바꾼 경쟁사 목록 미리 계산 — 함께 측정·대기, 빠지는 경쟁사의 질문을 누가 넘겨받는지(handoff: 바꿈 · 측정에 넣기 힌트),
// 저장을 막는 문제, 「지난 기록에서도 빼기」의 주차별 순위(pastOut). 쓰지 않는다.
app.post('/api/tenants/:tenantId/competitors/plan', async (req, res) => {
  try {
    const runtime = await loadRuntimeTenants();
    const tenant = runtime.find((t) => t.tenantId === req.params.tenantId);
    if (!tenant || tenant.cohortOnly) {
      res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
      return;
    }
    const body = (req.body ?? {}) as { competitors?: unknown; pastOut?: unknown; handoff?: unknown };
    res.json(await planEdit(tenant, runtime, store, body.competitors, body.pastOut, body.handoff));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 경쟁사 「업종 다름」 확인 — 경쟁사를 추가하거나 새 이름으로 바꿀 때 서랍이 부른다(검색이 붙은 Gemini 1회, 이미 본 이름이면 다시
// 묻지 않음). 확인하지 못하면 verdict null · error로 답한다(칩 없음). Express 전용이다(Vercel 리전에서는 한국 지역 업체 판단이 틀린다).
app.post('/api/tenants/:tenantId/competitors/industry', async (req, res) => {
  try {
    res.json(await checkEditorIndustry(req.params.tenantId, req.body, () => getCheckEngineClient('gemini')));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 사람이 정한 업종(「펜션 맞음」 · 「업종 다름으로 표시」 · 표시 지우기) — 바로 쓴다(목록 저장과 따로).
app.post('/api/tenants/:tenantId/competitors/industry/mark', async (req, res) => {
  try {
    res.json(await markEditorIndustry(req.params.tenantId, req.body));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 넘겨받은 비교 질문 고쳐 쓰기(미리보기) — 판정 엔진을 부른다. 쓰지 않는다(저장은 PUT이 이 문장을 받아 다시 검사한다).
// 계획(key)이 미리 본 것과 다르거나 측정 중이면 409, 판정 엔진 키가 없으면 503.
app.post('/api/tenants/:tenantId/competitors/questions', async (req, res) => {
  try {
    const ctx = await questionRewriteContext(req.params.tenantId, store, req.body);
    let judge;
    try {
      judge = getJudgeClient();
    } catch (err) {
      throw new EditorError(503, `판정 엔진 키가 없어요 — ${err instanceof Error ? err.message : String(err)}`);
    }
    const fresh = (req.body as { fresh?: unknown } | undefined)?.fresh === true;
    res.json({ ...(await draftCompetitorRewrites(ctx, judge, { fresh })), engine: usedJudgeEngineId() });
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 저장 — data/<tenant>/competitors.json(tenantCompetitorsStore.ts). 다음 측정부터 이 목록으로 잰다. 측정 중이면 409.
app.put('/api/tenants/:tenantId/competitors', async (req, res) => {
  try {
    res.json(await saveEdit(req.params.tenantId, store, req.body));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 마지막 저장 되돌리기 — 그 뒤 이 브랜드를 쟀으면 409.
app.post('/api/tenants/:tenantId/competitors/undo', async (req, res) => {
  try {
    res.json(await undoEdit(req.params.tenantId, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 앱에서 고친 목록을 버리고 저장소 설정을 따른다(되돌릴 수 있다).
app.delete('/api/tenants/:tenantId/competitors', async (req, res) => {
  try {
    res.json(await resetEdit(req.params.tenantId, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 기본 정보(업종 · 지역 · 시장 범위) 서랍 — 처음 상태 · 미리 계산 · 저장(brandProfileEditor.ts). 앱에서 등록한 브랜드만 고친다.
// Express 전용이다(Vercel 함수는 12/12이고, 웹은 브랜드 현황 화면을 띄우지 않는다).
app.get('/api/tenants/:tenantId/profile', async (req, res) => {
  try {
    res.json(await describeProfileEditor(req.params.tenantId));
  } catch (err) {
    sendEditorError(res, err);
  }
});

app.post('/api/tenants/:tenantId/profile/plan', async (req, res) => {
  try {
    res.json(await planProfileEdit(req.params.tenantId, req.body, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 저장 — 미리보기와 같은 계획(previewKey)일 때만. 측정 중이면 409.
app.put('/api/tenants/:tenantId/profile', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { input?: unknown; previewKey?: unknown };
    res.json(await saveProfileEdit(req.params.tenantId, body.input, body.previewKey, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 질문 설계 정보 · 전용 질문 골라 다시 만들기(questionProfileEditor.ts) — 기본 정보 서랍의 「질문 설계」. Express 전용이다(Vercel 함수 12/12).
app.get('/api/tenants/:tenantId/question-profile', async (req, res) => {
  try {
    res.json(await describeQuestionProfile(req.params.tenantId, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 설계 정보만 저장 — 질문지는 그대로(다음에 질문을 새로 만들 때부터 쓴다).
app.put('/api/tenants/:tenantId/question-profile', async (req, res) => {
  try {
    res.json(await saveQuestionProfile(req.params.tenantId, req.body));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 고른 전용 질문의 새 문장 미리보기(AI로 만든다 — 서버가 30분 들고 있다). 쓰지 않는다.
app.post('/api/tenants/:tenantId/question-profile/regenerate/plan', async (req, res) => {
  try {
    res.json(await planRegenerate(req.params.tenantId, req.body, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 미리보기 열쇠로 저장 — 새 판 질문지 · 오버레이 판 · 경쟁사 목록 지문. 측정 중이면 409.
app.put('/api/tenants/:tenantId/question-profile/regenerate', async (req, res) => {
  try {
    res.json(await saveRegenerate(req.params.tenantId, req.body, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 자사 사이트 주소 더하기 · 빼기(ownedDomainsEditor.ts) — 저장소 설정 브랜드도 고친다. 「지난 측정에도 적용」은 저장 때 판정 · 점수 · 순위를
// 다시 쓴다. Express 전용이다(Vercel 함수 12/12).
app.get('/api/tenants/:tenantId/owned-domains', async (req, res) => {
  try {
    res.json(await describeOwnedDomains(req.params.tenantId));
  } catch (err) {
    sendEditorError(res, err);
  }
});

app.post('/api/tenants/:tenantId/owned-domains/plan', async (req, res) => {
  try {
    res.json(await planOwnedDomains(req.params.tenantId, req.body, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 저장 — 미리보기와 같은 계획(previewKey)일 때만. 측정 중이면 409.
app.put('/api/tenants/:tenantId/owned-domains', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { input?: unknown; previewKey?: unknown };
    res.json(await saveOwnedDomains(req.params.tenantId, body.input, body.previewKey, store));
  } catch (err) {
    sendEditorError(res, err);
  }
});

// 브랜드별 수집 엔진. 전역 지정(COLLECT_ENGINES)이 있으면 그쪽이 이긴다 —
// 여기 저장한 값은 "전역 지정을 안 쓸 때" 쓰인다(resolveCollectionEngines 한 곳에서 판단).
app.put('/api/tenants/:tenantId/engines', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  // 정규화를 try 밖에서 한다 — 입력 잘못은 400이지 500이 아니다.
  let engines;
  try {
    engines = normalizeEngineList((req.body as { engines?: unknown } | undefined)?.engines);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  try {
    await writeTenantEngines(tenant.tenantId, engines);
    res.json({ tenantId: tenant.tenantId, engines });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put('/api/tenants/:tenantId/fact-graph', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { nodes, dropped } = normalizeFactGraph(body.factGraph);
  try {
    await writeFactGraphFile(tenant.tenantId, nodes);
    res.json({ tenantId: tenant.tenantId, source: 'file', factGraph: nodes, dropped });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 실행 항목의 집행 상태 — 데스크톱·로컬 전용(Vercel 함수를 새로 만들지 않는다).
// 여기 저장하는 건 '집행함'이지 '충족'이 아니다. 충족은 인용 데이터에서 매번 계산한다.
app.get('/api/action-states/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  // 쓰기 줄에 세워 읽는다 — 윈도우에서 읽는 중인 파일 위로 쓰기(rename)가 실패하지 않게(server/tenantWriteQueue.ts).
  res.json(await queueTenantWrite(tenant.tenantId, () => readActionStates(tenant.tenantId)));
});

app.put('/api/action-states/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const { actionId, status, markedWeek, note, publishedUrls } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof actionId !== 'string' || actionId.length === 0) {
    res.status(400).json({ error: 'actionId가 필요합니다.' });
    return;
  }
  if (!isActionStatus(status)) {
    res.status(400).json({ error: `status가 올바르지 않습니다: ${String(status)}` });
    return;
  }
  const next = await writeActionState(tenant.tenantId, actionId, {
    status,
    markedWeek: typeof markedWeek === 'string' ? markedWeek : undefined,
    note: typeof note === 'string' ? note : undefined,
    // 키가 아예 없으면 건드리지 않는다(상태만 바꾸는 호출). 있으면 그 목록으로 갈아끼운다.
    publishedUrls: publishedUrls === undefined ? undefined : sanitizeUrls(publishedUrls),
  });
  res.json(next);
});

// 집행 원장 — 올린 글 주소를 주소 한 줄 = 기록 한 줄로 남긴다(server/publishedPosts.ts). 데스크톱·로컬 전용.
// 오류는 이유와 함께 돌려준다(409: 다른 글에 적힌 주소, 400: 첫 화면·단축 주소 등, 500: 파일이 깨짐 — 쓰지 않는다).
function sendPostsError(res: import('express').Response, err: unknown) {
  const status = err instanceof PublishedPostsError ? err.status : 500;
  res.status(status).json({ error: err instanceof Error ? err.message : String(err), ...(err instanceof PublishedPostsError ? err.detail : {}) });
}

app.get('/api/published-posts/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json({ posts: await readPublishedPosts(tenant.tenantId) });
  } catch (err) {
    sendPostsError(res, err);
  }
});

app.post('/api/published-posts/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await addPublishedPost(tenant.tenantId, (req.body ?? {}) as AddPostInput));
  } catch (err) {
    sendPostsError(res, err);
  }
});

// 올린 글 인용 이력 — 주소 × 측정 주차(server/publishedHistory.ts). 저장하지 않고 요청마다 계산한다. 데모로 대신하지 않는다.
app.get('/api/published-history/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const weeks = Number(req.query.weeks);
  try {
    const posts = await readPublishedPosts(tenant.tenantId);
    res.json(await getPublishedHistory(store, tenant, posts, Number.isFinite(weeks) && weeks > 0 ? weeks : 12));
  } catch (err) {
    sendPostsError(res, err);
  }
});

// 측정 회차별 보기(server/runHistory.ts) — 같은 주에 여러 번 잰 회차와 올린 글의 회차별 인용. Express 전용(웹은 404 → 화면이 숨긴다).
app.get('/api/run-history/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const weeks = Number(req.query.weeks);
  try {
    const posts = await readPublishedPosts(tenant.tenantId);
    res.json(await getRunHistory(store, tenant, posts, Number.isFinite(weeks) && weeks > 0 ? Math.min(weeks, MAX_RUN_WEEKS) : 6));
  } catch (err) {
    sendPostsError(res, err);
  }
});

// 정기진단 보고서 「직전 측정」 칸(server/previousRun.ts) — 그 주 카드 회차와 바로 앞 회차의 질문별 언급. Express 전용(웹은 404 → 칸을 뺀다).
app.get('/api/previous-run/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await previousRunAnswers(store, tenant.tenantId, req.params.weekOf));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 질문별 기회 점수(server/questionOpportunity.ts) — 최근 4주 · 마지막 판 회차의 판정으로 이름 없는 질문마다 점수 · 유형. Express 전용(웹은 404 → 화면이 숨긴다).
app.get('/api/question-opportunity/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await questionOpportunity(store, tenant.tenantId));
  } catch (err) {
    console.error(`[question-opportunity] ${tenant.tenantId}:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 「고칠 글」 첫 문장 수정안(server/contentFix.ts) — 이름 붙이기 질문의 근거로 쓰인 우리 글을 브랜드 주어로. Express 전용(웹은 404 → 화면이 숨긴다).
// GET은 저장된 수정안, POST는 생성(있으면 재사용, force=1이면 다시 만든다). 글을 읽지 못하면 422와 그 이유.
app.get('/api/content-fix/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await readContentFixes(tenant.tenantId));
  } catch (err) {
    console.error(`[content-fix] ${tenant.tenantId}:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/content-fix/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const key = typeof b.key === 'string' ? b.key.trim() : '';
  const url = typeof b.url === 'string' ? b.url.trim() : '';
  const questions = Array.isArray(b.questions) ? b.questions.filter((q): q is string => typeof q === 'string' && q.trim() !== '') : [];
  if (!key || !/^https?:\/\//i.test(url) || questions.length === 0) {
    res.status(400).json({ error: 'key, url(http · https), questions가 필요합니다.' });
    return;
  }
  try {
    if (req.query.force !== '1') {
      const existing = (await readContentFixes(tenant.tenantId))[key];
      if (existing && hasFixDraft(existing)) {
        res.json({ ...existing, reused: true });
        return;
      }
    }
    const stored = await generateContentFix(
      tenant.tenantId,
      { key, url, questions },
      {
        brandName: tenant.brandName,
        aliases: tenant.aliases ?? [],
        industry: tenant.industry,
        region: tenant.region,
        factGraph: tenant.factGraph ?? [],
        language: tenant.questionLanguage,
      },
      getWriterClient(),
    );
    res.json({ ...stored, reused: false });
  } catch (err) {
    if (err instanceof ContentFixUnreadableError) {
      res.status(422).json({ error: err.message });
      return;
    }
    console.error(`[content-fix] ${tenant.tenantId}:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 「고쳤어요」 기록 · 되돌리기(server/contentFix.ts setContentFixApplied) — body { key, url, questions, applied }. 돌려주는 값은 그 글 항목(없어지면 null).
app.patch('/api/content-fix/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const key = typeof b.key === 'string' ? b.key.trim() : '';
  const url = typeof b.url === 'string' ? b.url.trim() : '';
  const questions = Array.isArray(b.questions) ? b.questions.filter((q): q is string => typeof q === 'string' && q.trim() !== '') : [];
  if (!key || !/^https?:\/\//i.test(url) || typeof b.applied !== 'boolean' || (b.applied && questions.length === 0)) {
    res.status(400).json({ error: 'key, url(http · https), applied(true · false)가 필요하고, 기록할 때는 questions도 필요합니다.' });
    return;
  }
  try {
    res.json({ entry: await setContentFixApplied(tenant.tenantId, { key, url, questions }, b.applied) });
  } catch (err) {
    console.error(`[content-fix] ${tenant.tenantId}:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 「고쳤어요」 누른 글의 효과(server/contentFixEffect.ts) — 고친 날 앞뒤 측정을 그 글의 질문들로만. Express 전용(웹은 404 → 화면이 숨긴다).
app.get('/api/content-fix-effect/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await contentFixEffects(store, tenant.tenantId));
  } catch (err) {
    console.error(`[content-fix-effect] ${tenant.tenantId}:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.patch('/api/published-posts/:tenantId/:postId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await patchPublishedPost(tenant.tenantId, req.params.postId, (req.body ?? {}) as PatchPostInput));
  } catch (err) {
    sendPostsError(res, err);
  }
});

// 발행 현황 — 고객 브랜드 모두의 올린 글 · 작성자 배정 · 색인 확인(server/publishStatus.ts). 데스크톱·로컬 전용이다(Vercel 함수는
// 12/12 — 웹은 404를 「데스크톱 앱에서만」으로 읽는다). 한 브랜드의 파일이 깨지면 그 브랜드만 issues로 알린다.
app.get('/api/publish-status', async (_req, res) => {
  try {
    res.json(await readPublishStatus(await loadRuntimeTenants()));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 색인 확인 표시 — { engine: 'naver' | 'google', state: 'shown' | 'not-yet' | null }(server/indexChecks.ts). null은 미확인으로 되돌린다.
// 고객 브랜드의 원장에 있는 기록 · 살아 있는 앱 밖 글 줄(x- id)만 받는다(경쟁사 · 없는 기록은 404, 본문이 틀리면 400, 내린 · 뺀 · 앱 글로
// 옮긴 줄은 409, 파일이 깨졌으면 500 — 쓰지 않는다). 같은 주소를 적은 다른 고객 브랜드의 기록도 이어받는다(범위 변형 두 브랜드에 같은 글 ·
// 같은 주소의 앱 글 줄과 앱 밖 줄).
app.put('/api/index-checks/:tenantId/:postId', async (req, res) => {
  const tenants = await loadRuntimeTenants();
  const tenant = tenants.find((t) => t.tenantId === req.params.tenantId);
  if (!tenant || tenant.cohortOnly) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const others = tenants.filter((t) => !t.cohortOnly && t.tenantId !== tenant.tenantId).map((t) => t.tenantId);
  try {
    res.json(await setIndexCheck(tenant.tenantId, req.params.postId, req.body, others));
  } catch (err) {
    const status = err instanceof IndexChecksError || err instanceof PublishedPostsError || err instanceof ExternalPostsError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// SerpAPI를 쓰는 라우트(계정 · 색인 자동 확인 · 구글 AI 개요 시범 — 검색 한 번마다 돈이 든다)는 이 PC의 앱 화면에서 온 요청만 받는다: Host가 127.0.0.1 · localhost ·
// [::1]이고 Origin이 있으면 그것도 같아야 한다(server/serpApi.ts localRequestProblem). DNS 리바인딩 페이지는 브라우저가 보기에 같은 출처라 CORS
// 사전 요청으로는 막히지 않는다 — Host · Origin에 남는 그 페이지 이름으로 막는다(403, 계정 · 검색 0). dev는 vite 프록시가 Host를 localhost:5173
// 그대로 넘기고, 설치본 창은 http://localhost:<포트>에서 연다.
app.use(['/api/serpapi', '/api/index-auto', '/api/google-aio', '/api/naver-aib'], (req, res, next) => {
  const problem = localRequestProblem(req.headers.host, typeof req.headers.origin === 'string' ? req.headers.origin : undefined);
  if (problem) {
    res.status(403).json({ error: problem });
    return;
  }
  next();
});

// SerpAPI 공용 연결(server/serpApi.ts) — 계정(무료 account.json, 허용 칸만 · 60초 캐시) · 몫(요금제 월 검색 수의 비율) · 이 PC 장부의 이번
// 결제 주기 사용(기능별). 검색은 하지 않는다. 키 · 계정 이메일 · 계정 id는 싣지 않는다. 키가 없거나 연결 주소 설정이 틀렸으면 아무 데도
// 부르지 않고 configured · configError로 알린다. Express 전용(Vercel 함수 12/12 — 웹은 404를 「이 환경에는 없음」으로 읽는다).
app.get('/api/serpapi/account', async (_req, res) => {
  try {
    res.json(await serpApiAccountView());
  } catch (err) {
    res.status(500).json({ error: scrubSerpKey(err instanceof Error ? err.message : String(err)) });
  }
});

// 색인 자동 확인(server/indexAuto.ts · 규칙 src/lib/indexAuto.ts) — 발행 현황의 구글 색인 칸을 SerpAPI site: 검색으로 대신 본다. 사람이 단추를
// 눌러야 돈다: POST plan(계획 — 검색 0, 계정만 무료로 읽어 대상 · 검색 수 · 이번 결제 주기 몫을 보인다) → POST run(그 계획 id로만 — 검색이 든다,
// 202 뒤 GET으로 진행을 묻는다). 돈이 드는 길(plan · run · settings)은 Content-Type application/json만 받는다 — 다른 사이트가 보내는 text/plain ·
// form 단순 요청은 415로 막히고, JSON 요청은 서버에 CORS가 없어 사전 요청에서 막힌다(같은 출처로 보이는 DNS 리바인딩 페이지는 위 Host · Origin
// 검사가 403으로 막는다). 오류: 400 본문 모양, 409 도는 중(앱을 두 번 켠 다른 창 포함) · 계획이 바뀜 · 오늘 이미
// 함, 502 계정을 못 읽음, 503 키 없음 · 연결 설정 틀림, 500 기록 파일이 깨짐(덮어쓰지 않는다). Express 전용(Vercel 함수 12/12 — 웹은 404).
function sendIndexAutoError(res: import('express').Response, err: unknown) {
  if (!(err instanceof IndexAutoError)) console.error('[index-auto]', err);
  const code = err instanceof IndexAutoError ? err.code : null;
  res.status(err instanceof IndexAutoError ? err.status : 500).json({ error: scrubSerpKey(err instanceof Error ? err.message : String(err)), ...(code ? { code } : {}) });
}

/** 본문이 JSON이 아니면 415로 끝낸다(검색 0). */
function requireJson(req: import('express').Request, res: import('express').Response): boolean {
  if (req.is('application/json')) return true;
  res.status(415).json({ error: '본문은 JSON(Content-Type: application/json)만 받아요.' });
  return false;
}

app.get('/api/index-auto', async (_req, res) => {
  try {
    res.json(await indexAutoStatus());
  } catch (err) {
    sendIndexAutoError(res, err);
  }
});

app.post('/api/index-auto/plan', async (req, res) => {
  if (!requireJson(req, res)) return;
  try {
    res.json(await planIndexAuto(await loadRuntimeTenants(), req.body));
  } catch (err) {
    sendIndexAutoError(res, err);
  }
});

app.post('/api/index-auto/run', async (req, res) => {
  if (!requireJson(req, res)) return;
  try {
    res.status(202).json(await startIndexAuto(await loadRuntimeTenants(), req.body));
  } catch (err) {
    sendIndexAutoError(res, err);
  }
});

app.put('/api/index-auto/settings', async (req, res) => {
  if (!requireJson(req, res)) return;
  try {
    res.json(await saveIndexAutoSettings(req.body));
  } catch (err) {
    sendIndexAutoError(res, err);
  }
});

// 네이버 자동 확인(server/naverIndex.ts) — 발행 현황 네이버 노출 칸을 NAVER API HUB 검색으로 대신 본다. 무료라 계획 · 몫 없이 단추로 바로 돈다.
// 구글 자동 확인과 같은 Host · Origin 검사 뒤에 둔다.
app.get('/api/naver-index', (_req, res) => {
  res.json(naverIndexStatus());
});

app.post('/api/naver-index/run', async (req, res) => {
  if (!requireJson(req, res)) return;
  try {
    res.status(202).json(await startNaverIndex(await loadRuntimeTenants()));
  } catch (err) {
    if (err instanceof NaverIndexError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error('[naverIndex] 시작하지 못했습니다:', err);
    res.status(500).json({ error: `네이버 자동 확인을 시작하지 못했어요 — ${err instanceof Error ? err.message : String(err)}` });
  }
});

// 구글 AI 개요 시범(server/googleAio.ts · 규칙 src/lib/googleAio.ts) — 점수에 세는 이름 없는 질문을 SerpAPI 구글 검색으로 물어 AI 개요에 이 브랜드가
// 나오는지 따로 잰다(점수 · 정기진단 보고서 · 전주 비교에 넣지 않는다). 위 Host · Origin 검사 뒤에 둔다(그 앞에 두면 검사를 지나지 않는다).
// 이 PC 스위치(PUT settings — { enabled }만)가 켜져 있고 시범 브랜드일 때만, 사람이 단추를 눌러야 돈다: POST plan(검색 0 — 계정만 무료로 읽음,
// { resume? }) → POST run({ planId } — 202, 진행은 GET 상태). 돈 · 판정이 드는 길(plan · run · cancel · rejudge · settings)은 JSON만(415). 회차 id는
// 파일에 닿기 전에 꼴을 본다(400). 고객 브랜드만(경쟁사 · 없는 브랜드 404). 오류: 409 code(plan-changed · busy · busy-elsewhere · limit ·
// pilot-off · not-pilot · measuring · judge · resume · not-running), 502 계정을 못 읽음, 503 키 없음 · 연결 설정 틀림, 500 설정 · 회차 파일이 깨짐
// (덮어쓰지 않는다). Express 전용(Vercel 함수 12/12 — 웹은 404를 「데스크톱 앱에서 볼 수 있습니다」로 읽는다).
function sendGoogleAioError(res: import('express').Response, err: unknown) {
  if (!(err instanceof GoogleAioError)) console.error('[google-aio]', scrubSerpKey(err instanceof Error ? (err.stack ?? err.message) : String(err)));
  const code = err instanceof GoogleAioError ? err.code : null;
  res.status(err instanceof GoogleAioError ? err.status : 500).json({ error: scrubSerpKey(err instanceof Error ? err.message : String(err)), ...(code ? { code } : {}) });
}

/** 고객 브랜드 — 경쟁사(비교용) · 지운 · 없는 브랜드면 404로 끝낸다. */
async function googleAioTenant(req: import('express').Request, res: import('express').Response): Promise<TenantConfig | null> {
  const tenant = (await loadRuntimeTenants()).find((t) => t.tenantId === req.params.tenantId);
  if (!tenant || tenant.cohortOnly) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return null;
  }
  return tenant;
}

/** 회차 id — 꼴이 아니면(경로 · 인코딩된 구분자) 파일에 닿기 전에 400으로 끝낸다. */
function googleAioRunParam(req: import('express').Request, res: import('express').Response): string | null {
  const runId = req.params.runId;
  if (isAioRunId(runId)) return runId;
  res.status(400).json({ error: '회차 id가 올바르지 않아요.' });
  return null;
}

// 검색 면마다 같은 라우트 — /api/google-aio(구글 AI 개요) · /api/naver-aib(네이버 AI 브리핑, 2026-11-23). 면은 마지막 인자로 넘긴다.
for (const sf of [GOOGLE_SURFACE, NAVER_SURFACE]) {
  const base = `/api/${sf.apiPath}`;

  app.put(`${base}/settings`, async (req, res) => {
    if (!requireJson(req, res)) return;
    try {
      res.json(await saveGoogleAioSettings(req.body, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  // 측정 대상에 넣기 · 빼기(본문 { include }) — 이 PC 설정 파일의 tenants만 고친다. 검색 0.
  app.put(`${base}/:tenantId/target`, async (req, res) => {
    if (!requireJson(req, res)) return;
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.json(await saveAioTarget(tenant, req.body, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  // 사용량 — 이번 결제 주기 몫 · 이 브랜드 한 회차 최대 검색 · 측정 대상 수. 계정 읽기만(검색 0).
  app.get(`${base}/:tenantId/usage`, async (req, res) => {
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.json(await googleAioUsage(tenant, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  app.get(`${base}/:tenantId`, async (req, res) => {
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.json(await googleAioStatus(tenant, { view: req.query.view === '1' }, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  app.get(`${base}/:tenantId/runs/:runId`, async (req, res) => {
    const runId = googleAioRunParam(req, res);
    if (!runId) return;
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.json(await googleAioRunDetail(tenant, runId, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  app.post(`${base}/:tenantId/plan`, async (req, res) => {
    if (!requireJson(req, res)) return;
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.json(await planGoogleAio(tenant, req.body, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  app.post(`${base}/:tenantId/run`, async (req, res) => {
    if (!requireJson(req, res)) return;
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.status(202).json(await startGoogleAio(tenant, req.body, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  app.post(`${base}/:tenantId/runs/:runId/cancel`, async (req, res) => {
    if (!requireJson(req, res)) return;
    const runId = googleAioRunParam(req, res);
    if (!runId) return;
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.json(await cancelGoogleAio(tenant, runId, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  app.post(`${base}/:tenantId/runs/:runId/rejudge`, async (req, res) => {
    if (!requireJson(req, res)) return;
    const runId = googleAioRunParam(req, res);
    if (!runId) return;
    const tenant = await googleAioTenant(req, res);
    if (!tenant) return;
    try {
      res.status(202).json(await rejudgeGoogleAio(tenant, runId, req.body, sf));
    } catch (err) {
      sendGoogleAioError(res, err);
    }
  });

  // 본문 JSON이 깨졌으면 express.json()이 Host · Origin 검사보다 먼저 실패하고, Express 기본 처리기는 스택(설치 경로가 든 HTML)을 싣는다 — 이
  // 접두어는 Host · Origin을 먼저 보고(403) 아니면 400 { error }만 준다(스택 없음 · 검색 0). 다른 접두어의 같은 동작은 이 기능 전부터 있던 것이라 그대로 둔다.
  app.use(base, (err: unknown, req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const problem = localRequestProblem(req.headers.host, typeof req.headers.origin === 'string' ? req.headers.origin : undefined);
    if (problem) {
      res.status(403).json({ error: problem });
      return;
    }
    const status = typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error('[google-aio]', scrubSerpKey(err instanceof Error ? (err.stack ?? err.message) : String(err)));
    res.status(status).json({ error: status === 500 ? '앱 오류로 요청을 처리하지 못했어요.' : status === 413 ? '본문이 너무 커요.' : '본문 JSON을 읽지 못했어요.' });
  });
}

// 앱 밖 글(server/externalPosts.ts) — 앱에서 만들지 않은 글의 주소를 브랜드마다 따로 적어 인용을 추적한다(data/<tenant>/external-posts.json).
// 원장 · 집행 상태는 읽기만 한다. 데스크톱·로컬 전용이다(Vercel 함수는 12/12 — 웹은 404를 「이 환경에는 없음」으로 읽고 절을 숨긴다). 쓰기는
// 고객 브랜드만 받는다(경쟁사 · 지운 · 없는 브랜드는 404). 오류: 400 요청 모양 · 글 주소 아님, 409 같은 브랜드 원장이 이김 · 되살릴 수 없음,
// 500 파일이 깨짐(쓰지 않는다).
function sendExternalError(res: import('express').Response, err: unknown) {
  const known = err instanceof ExternalPostsError || err instanceof PublishedPostsError;
  res.status(known ? err.status : 500).json({ error: err instanceof Error ? err.message : String(err), ...(known ? err.detail : {}) });
}

/** 앱 밖 글을 쓸 수 있는 고객 브랜드와 다른 고객 브랜드 id들 — 경쟁사(비교용) · 지운 · 없는 브랜드면 null. */
async function externalWriteTarget(tenantId: string): Promise<{ tenant: TenantConfig; others: string[] } | null> {
  const tenants = await loadRuntimeTenants();
  const tenant = tenants.find((t) => t.tenantId === tenantId);
  if (!tenant || tenant.cohortOnly) return null;
  return { tenant, others: tenants.filter((t) => !t.cohortOnly && t.tenantId !== tenantId).map((t) => t.tenantId) };
}

app.get('/api/external-posts/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json({ posts: await listExternalPosts(tenant.tenantId) });
  } catch (err) {
    sendExternalError(res, err);
  }
});

app.post('/api/external-posts/:tenantId', async (req, res) => {
  const target = await externalWriteTarget(req.params.tenantId);
  if (!target) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    // 다른 브랜드 원장은 이 브랜드의 쓰기 줄에 들어가기 전에 읽는다(줄 안에서 다른 줄을 기다리지 않는다).
    const others = await readOtherLedgers(target.others);
    res.json(await addExternalPost(target.tenant.tenantId, req.body ?? {}, others));
  } catch (err) {
    sendExternalError(res, err);
  }
});

app.patch('/api/external-posts/:tenantId/:postId', async (req, res) => {
  const target = await externalWriteTarget(req.params.tenantId);
  if (!target) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    res.json(await updateExternalPost(target.tenant.tenantId, req.params.postId, req.body ?? {}));
  } catch (err) {
    sendExternalError(res, err);
  }
});

// 앱 밖 글 인용 이력 — 앱 글 이력과 같은 계산(그 브랜드 측정 답변 · 정확 일치 · 판정 없는 주는 확인 불가). 저장하지 않고 요청마다 계산한다.
app.get('/api/external-history/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const weeks = Number(req.query.weeks);
  try {
    res.json(await getExternalHistory(store, tenant, Number.isFinite(weeks) && weeks > 0 ? weeks : 12));
  } catch (err) {
    sendExternalError(res, err);
  }
});

// 주소 한꺼번에 등록(server/postImport.ts) — 작성자들이 보낸 글 주소 · 저장한 블로그의 새 글을 읽어 고객 브랜드의 앱 글과 짝짓고, 사람이
// 확인한 줄을 원장에 적는다(「올렸어요」와 같은 길). 앱에서 만들지 않은 글은 앱 밖 글 목록(server/externalPosts.ts)이나 무시 목록
// (server/postImportIgnored.ts)에 적는다 — 원장은 바꾸지 않는다. 데스크톱·로컬 전용이다(Vercel 함수는 12/12 — 웹은 404를 「데스크톱
// 앱에서만」으로 읽는다). 바깥 페이지는 내부 주소를 막은 읽기로만 받는다. 오류: 400 요청 모양 · 글 주소 아님 · 저장하지 않은 블로그, 500 파일이
// 깨짐.
function sendImportError(res: import('express').Response, err: unknown) {
  const status = err instanceof PostImportError || err instanceof IgnoredListError ? err.status : 500;
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

/**
 * 콘텐츠 보관함 「올렸어요」가 질문 은행 글(추가 글 정의가 없는 topic:)의 판을 볼 때 쓰는 은행 — GET /api/question-bank(판 지정 없음)가
 * 주는 것과 같다: 설정한 판의 은행, 그 은행이 없거나 경쟁사 편집이 고쳐 만든 것이면 마지막으로 잰 은행. 둘 다 없으면 null(판 없음).
 */
async function shownQuestionBank(tenant: TenantConfig) {
  const bank = await store.getQuestionBank(tenant.tenantId, tenant.questionBankVersion);
  if (bank && !bank.derivedFrom) return bank;
  const measured = (await scorecardsFor(tenant.tenantId)).at(-1)?.questionBankVersion;
  const last = measured && measured !== tenant.questionBankVersion ? await store.getQuestionBank(tenant.tenantId, measured) : null;
  return last ?? bank;
}

app.get('/api/blog-sources', async (_req, res) => {
  try {
    res.json({ sources: await readBlogSources() });
  } catch (err) {
    sendImportError(res, err);
  }
});

app.put('/api/blog-sources', async (req, res) => {
  try {
    res.json({ sources: await saveBlogSources(req.body) });
  } catch (err) {
    sendImportError(res, err);
  }
});

app.post('/api/post-import/list', async (req, res) => {
  try {
    res.json(await listBlogPosts((req.body ?? {}).source, await loadRuntimeTenants()));
  } catch (err) {
    sendImportError(res, err);
  }
});

app.post('/api/post-import/read', async (req, res) => {
  try {
    res.json(await readPostForImport((req.body ?? {}).url, await loadRuntimeTenants()));
  } catch (err) {
    sendImportError(res, err);
  }
});

app.post('/api/post-import/commit', async (req, res) => {
  try {
    res.json(await commitPostImport(req.body, await loadRuntimeTenants(), shownQuestionBank));
  } catch (err) {
    sendImportError(res, err);
  }
});

// 무시한 글 보기 · 되돌리기 — 앱 전체 무시 목록(server/postImportIgnored.ts)만 읽고 쓴다(원장 · 앱 밖 글 파일과 상관없다). 되돌리면 다음 「새 글
// 찾기」에 다시 나온다. 깨진 목록은 500(덮어쓰지 않는다).
app.get('/api/post-import/ignored', async (_req, res) => {
  try {
    res.json({ ignored: await listIgnored(), max: IGNORED_MAX });
  } catch (err) {
    sendImportError(res, err);
  }
});

app.post('/api/post-import/unignore', async (req, res) => {
  const parsed = parseUnignoreBody(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    res.json(await unignoreUrls(parsed.urls));
  } catch (err) {
    sendImportError(res, err);
  }
});

// 랭킹 분석 — 업종·지역 코호트 순위 + 경쟁사 언급 점유율.
// AI 리퍼럴 트래픽(GA4) — 로컬/데스크톱 전용. Vercel은 Hobby 함수 한도(12개) 여유가 1개뿐이라
// 별도 서버리스 함수를 만들지 않았다(웹에서도 필요해지면 api/ga-referrals.ts로 승격).
app.get('/api/ga-referrals/:tenantId', async (req, res) => {
  try {
    const tenants = await loadRuntimeTenants();
    const tenant = tenants.find((t) => t.tenantId === req.params.tenantId);
    if (!tenant) {
      res.status(404).json({ error: '테넌트를 찾을 수 없습니다.' });
      return;
    }
    const daysRaw = Number(req.query.days);
    const days = Number.isFinite(daysRaw) && daysRaw >= 1 && daysRaw <= 365 ? Math.floor(daysRaw) : 28;
    res.json(await fetchAiReferrals(tenant, days));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 답변에 함께 나온 브랜드 — 코호트에 없는 곳을 사람이 발견하도록 후보를 준다(판정이 아니다).
app.get('/api/discovered-brands/:tenantId/:weekOf', async (req, res) => {
  const tenants = await loadRuntimeTenants();
  const tenant = tenants.find((t) => t.tenantId === req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const known = tenants.map((t) => ({ name: t.brandName, aliases: t.aliases ?? [] }));
  res.json(
    await discoverBrands(
      tenant.tenantId,
      req.params.weekOf,
      { brandName: tenant.brandName, aliases: tenant.aliases ?? [], industry: tenant.industry },
      known,
    ),
  );
});

// AI 답변 원문 — 질문 하나의 엔진별 응답. 한 주차 전체는 크므로 질문 단위로만 내려준다.
app.get('/api/raw-answers/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const questionId = typeof req.query.questionId === 'string' ? req.query.questionId : '';
  if (!questionId) {
    res.status(400).json({ error: 'questionId 쿼리가 필요합니다.' });
    return;
  }
  res.json(await getRawAnswers(tenant.tenantId, req.params.weekOf, questionId));
});

// 엔진 단가 — 코드에 박지 않고 파일에 둔다(pricingStore.ts). 기본값 없음 = 미설정.
app.get('/api/engine-pricing', async (_req, res) => {
  // 지금 실제로 호출하는 모델을 함께 준다 — 단가가 어느 모델 기준인지 사람이 맞출 수 있어야 한다.
  res.json({ ...(await readPricing()), currentModels: configuredModels() });
});

app.put('/api/engine-pricing', async (req, res) => {
  try {
    // GET과 같은 모양으로 돌려준다 — 화면이 응답을 그대로 상태에 넣으므로, 여기서 빠뜨리면
    // 저장 직후 모델 안내가 사라진다(GET에서 다시 받기 전까지).
    res.json({ ...(await writePricing(req.body)), currentModels: configuredModels() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 엔진 사용량 — 호출·토큰·시간. 전체 브랜드 합산이다(API 키를 같이 쓰므로).
app.get('/api/usage', async (req, res) => {
  const weeks = Number(req.query.weeks);
  res.json(await getUsageStats(Number.isFinite(weeks) && weeks > 0 ? weeks : 4));
});

// 엔진별 언급률 추이 — 엔진별 종합 점수는 재정규화 분모가 달라 비교가 안 된다(engineTrend.ts).
app.get('/api/engine-trend/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const weeks = Number(req.query.weeks);
  res.json(await getEngineTrend(store, tenant, Number.isFinite(weeks) && weeks > 0 ? Math.min(weeks, 52) : 12));
});

// 주차별 코호트 평균 — 추이 그래프의 비교선. 자사는 평균에서 빠진다(cohortTrend.ts).
app.get('/api/cohort-trend/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const weeks = Number(req.query.weeks);
  res.json(await getCohortTrend(store, tenant, Number.isFinite(weeks) && weeks > 0 ? Math.min(weeks, 52) : 12));
});

app.get('/api/ranking/:tenantId/:weekOf', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  const source = await sourceFor(tenant, req.params.weekOf, res);
  res.json(await getRankingView(source, tenant, req.params.weekOf));
});

// 사이트 종합 진단 — 단일 URL의 공개 HTML을 수집한다 (SSRF 가드, 정적 수집). probes=0이면 robots · sitemap · llms 조사를 건너뛴다(사진 후보 · 장소 페이지).
app.get('/api/fetch', async (req, res) => {
  const target = typeof req.query.url === 'string' ? req.query.url : '';
  if (!target) {
    res.status(400).json({ error: 'url 쿼리가 필요합니다.' });
    return;
  }
  res.set('Cache-Control', 'no-store');
  res.json(await collectPage(target, { probes: req.query.probes !== '0' }));
});

// 브랜드 추가 — Gemini 추론. ?kind=brand(업종·지역·주소) | competitors(경쟁사).
// 배포와 동일하게 한 라우트로 합친다(Vercel Hobby 함수 개수 제한 대응).
app.post('/api/infer', async (req, res) => {
  const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
  try {
    if (kind === 'competitors') {
      const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName : '';
      const industry = typeof req.body?.industry === 'string' ? req.body.industry : '';
      const region = typeof req.body?.region === 'string' ? req.body.region : '';
      if (!brandName.trim() || !industry.trim()) {
        res.status(400).json({ error: 'brandName, industry가 필요합니다.' });
        return;
      }
      const scopeRaw = typeof req.body?.marketScope === 'string' ? req.body.marketScope : '';
      const marketScope: MarketScope = (MARKET_SCOPES as string[]).includes(scopeRaw) ? (scopeRaw as MarketScope) : 'local';
      const buyer = typeof req.body?.buyer === 'string' ? req.body.buyer : '';
      const market = inferMarketOf(req.body?.market);
      const domain = typeof req.body?.domain === 'string' ? req.body.domain : '';
      res.json(await inferCompetitors(brandName, industry, region, marketScope, buyer, market, competitorReachOf(req.body?.reach), domain));
      return;
    }
    if (kind === 'scope') {
      // 시장 범위(지역형 · 전국형 · B2B형) + B2B 구매자. 배포 api/infer.ts와 같은 계약.
      const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName : '';
      const industry = typeof req.body?.industry === 'string' ? req.body.industry : '';
      if (!brandName.trim() || !industry.trim()) {
        res.status(400).json({ error: 'brandName, industry가 필요합니다.' });
        return;
      }
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      res.json(await inferMarketScope(brandName, industry, text));
      return;
    }
    if (kind === 'question-profile') {
      // 질문 설계 정보 추천(등록 화면 「질문 설계」). 배포 api/infer.ts와 같은 계약 — 실패하면 {profile: null}.
      const s = (v: unknown) => (typeof v === 'string' ? v : '');
      const brandName = s(req.body?.brandName);
      const industry = s(req.body?.industry);
      if (!brandName.trim() || !industry.trim()) {
        res.status(400).json({ error: 'brandName, industry가 필요합니다.' });
        return;
      }
      const scopeRaw = s(req.body?.marketScope);
      const marketScope: MarketScope = (MARKET_SCOPES as string[]).includes(scopeRaw) ? (scopeRaw as MarketScope) : 'local';
      const facts = Array.isArray(req.body?.facts) ? (req.body.facts as unknown[]).filter((f): f is string => typeof f === 'string') : [];
      const profile = await inferQuestionProfile({
        brandName,
        industry,
        region: s(req.body?.region),
        marketScope,
        buyer: s(req.body?.buyer),
        domain: s(req.body?.domain),
        facts,
        language: s(req.body?.language),
      });
      res.json({ profile: profile ?? null });
      return;
    }
    if (kind === 'address') {
      const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName : '';
      const region = typeof req.body?.region === 'string' ? req.body.region : '';
      if (!brandName.trim()) {
        res.status(400).json({ error: 'brandName이 필요합니다.' });
        return;
      }
      res.json({ address: await inferAddressViaSearch(brandName, region) });
      return;
    }
    if (kind === 'domain') {
      // 도메인만으로 브랜드명·업종·지역·주소 추론(그라운딩). 배포 api/infer.ts와 동일 계약.
      const domain = typeof req.body?.domain === 'string' ? req.body.domain : '';
      if (!domain.trim()) {
        res.status(400).json({ error: 'domain이 필요합니다.' });
        return;
      }
      res.json(await inferBrandFromDomain(domain, inferMarketOf(req.body?.market)));
      return;
    }
    if (kind === 'aliases') {
      // 상호의 표기 변형. 언급 판정이 이 목록을 그대로 쓰므로, 여기가 비면 한국어 답변의
      // 다른 표기를 통째로 놓친다(실측: 가온그룹이 "KAONGROUP.COM"이라 3/72였다).
      const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName : '';
      if (!brandName.trim()) {
        res.status(400).json({ error: 'brandName이 필요합니다.' });
        return;
      }
      const industry = typeof req.body?.industry === 'string' ? req.body.industry : '';
      const region = typeof req.body?.region === 'string' ? req.body.region : '';
      const domain = typeof req.body?.domain === 'string' ? req.body.domain : '';
      // 해외 브랜드는 영어 답변의 표기와 도시 이름(placeNames — 별칭에 넣을지는 화면 체크 칸)을 따로 돌려준다.
      if (inferMarketOf(req.body?.market) === 'intl') {
        res.json(await inferIntlAliases(brandName, industry, region, domain));
        return;
      }
      res.json({ aliases: await inferAliases(brandName, industry, region, domain) });
      return;
    }
    if (kind === 'identify') {
      // 상호(브랜드명)만으로 도메인·업종·지역·주소 역추론. 배포 api/infer.ts와 동일 계약.
      const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName : '';
      const region = typeof req.body?.region === 'string' ? req.body.region : '';
      if (!brandName.trim()) {
        res.status(400).json({ error: 'brandName이 필요합니다.' });
        return;
      }
      res.json(await inferBrandFromName(brandName, region, inferMarketOf(req.body?.market)));
      return;
    }
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName : '';
    if (!text.trim()) {
      res.status(400).json({ error: 'text가 필요합니다.' });
      return;
    }
    res.json(await inferBrandFields(text, brandName, inferMarketOf(req.body?.market)));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 측정 요청 대기열. 로컬 백엔드엔 Blob 토큰이 없으므로, 배포(Blob)의 큐를 프록시로 읽어
// 로컬 대기열 처리가 실제 대기열을 보게 한다.
const MEASURE_API_BASE = process.env.MEASURE_API_BASE ?? 'https://brand-aeo-app.vercel.app';

async function fetchQueue(): Promise<import('./measureRequests.js').MeasureRequest[]> {
  if (blobStoreEnabled()) return readMeasureRequests();
  const r = await fetch(`${MEASURE_API_BASE}/api/measure-requests`);
  return r.ok ? ((await r.json()) as import('./measureRequests.js').MeasureRequest[]) : [];
}

async function clearQueue(tenantId: string): Promise<void> {
  if (blobStoreEnabled()) {
    await removeMeasureRequest(tenantId);
    return;
  }
  await fetch(`${MEASURE_API_BASE}/api/measure-requests?tenantId=${encodeURIComponent(tenantId)}`, {
    method: 'DELETE',
  });
}

app.get('/api/measure-requests', async (req, res) => {
  try {
    if (req.query.view === 'runs') {
      res.json(await listMeasureRuns());
      return;
    }
    res.json(await fetchQueue());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// "측정 실행" — 대기열의 브랜드를 config 등록 + 측정 + publish + 대기열 정리까지 처리한다(로컬 전용).
app.post('/api/measure-requests/process', async (_req, res) => {
  try {
    const pending = await fetchQueue();
    const results: { tenantId: string; brandName: string; aeoScore?: number; ok: boolean; error?: string }[] = [];
    for (const item of pending) {
      try {
        // 큐에 저장된 시점의 정규화가 오래됐을 수 있으니 측정 직전 한 번 더 정규화한다.
        const t = normalizeTenantDraft(item.tenant);
        await persistTenantForRuntime(t);
        const { scorecard } = await runWeeklyPipeline(t, store);
        // dev 체크아웃에서만 src/data baking(웹 배포용). 패키징 설치본은 store가 곧 데이터.
        if (!packagedDataMode()) execSync(`npx tsx scripts/publish-tenant.ts ${t.tenantId}`, { stdio: 'inherit' });
        await clearQueue(t.tenantId);
        results.push({ tenantId: t.tenantId, brandName: t.brandName, aeoScore: scorecard.aeoScore.current, ok: true });
      } catch (err) {
        results.push({
          tenantId: item.tenant?.tenantId ?? '(unknown)',
          brandName: item.tenant?.brandName ?? '(unknown)',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    res.json({ processed: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/measure-requests', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { action?: string; runId?: number };
    if (body.action === 'cancel') {
      const runId = Number(body.runId);
      if (!runId) {
        res.status(400).json({ error: 'runId가 필요합니다.' });
        return;
      }
      await cancelMeasureRun(runId);
      res.status(202).json({ ok: true, cancelled: runId });
      return;
    }
    const tenant = normalizeTenantDraft(req.body);
    const list = await addMeasureRequest(tenant);
    res.status(201).json({ ok: true, pending: list.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(message.includes('필수 항목') ? 400 : 500).json({ error: message });
  }
});
app.delete('/api/measure-requests', async (req, res) => {
  const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : '';
  if (!tenantId.trim()) {
    res.status(400).json({ error: 'tenantId 쿼리가 필요합니다.' });
    return;
  }
  const list = await removeMeasureRequest(tenantId);
  res.json({ ok: true, pending: list.length });
});

app.post('/pipeline/run/:tenantId', async (req, res) => {
  const tenant = await findTenant(req.params.tenantId);
  if (!tenant) {
    res.status(404).json({ error: `tenant not found: ${req.params.tenantId}` });
    return;
  }
  try {
    const result = await runWeeklyPipeline(tenant, store);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Electron 패키징 모드: vite 없이 빌드된 정적 UI(dist)를 같은 오리진에서 서빙한다.
// 웹(Vercel)·dev에서는 ELECTRON_STATIC_DIR 미설정이라 아래 블록은 실행되지 않는다(공유 코드 안전).
const STATIC_DIR = process.env.ELECTRON_STATIC_DIR;
if (STATIC_DIR) {
  const staticRoot = path.resolve(STATIC_DIR); // sendFile은 절대경로 필요
  app.use(express.static(staticRoot));
  // SPA 폴백 — API/데이터 라우트가 아닌 GET은 index.html로 넘겨 클라이언트 라우팅이 처리하게 한다.
  const NON_SPA = ['/api', '/scorecards', '/pipeline', '/health'];
  app.use((req, res, next) => {
    if (req.method !== 'GET' || NON_SPA.some((p) => req.path === p || req.path.startsWith(p + '/'))) {
      return next();
    }
    res.sendFile(path.join(staticRoot, 'index.html'));
  });
}

// 이 PC 안(루프백)에서만 받는다 — 인증이 없는 서버라 모든 인터페이스에서 받으면 같은 와이파이의 다른 기기가 브랜드 데이터 ·
// 측정 실행 · 페이지 수집 프록시(/api/fetch)에 닿는다. 앱 창 · 개발용 프록시 · 스크립트는 모두 localhost로 부른다. localhost가
// IPv6(::1)로 먼저 풀리는 환경(윈도우)이 있어 ::1에도 연다(IPv6가 꺼진 PC면 건너뛴다). 다른 기기에서 일부러 열어야 하면
// AEO_SERVER_HOST로 바꾼다(예: AEO_SERVER_HOST=0.0.0.0). 흔한 이름인 HOST는 읽지 않는다 — PC 전체에 HOST가 설정돼 있으면(다른
// 개발 도구용) 앱이 그 주소로 열려 창이 서버에 닿지 못한다. 검증: scripts/verify-server-bind.ts
const HOSTS = process.env.AEO_SERVER_HOST?.trim() ? [process.env.AEO_SERVER_HOST.trim()] : ['127.0.0.1', '::1'];

/** 그 주소 · 포트에 이미 받는 소켓이 있는가 — 연결해 본다(electron/main.cjs isPortOccupied와 같은 방식). */
function portAnswers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = netConnect({ host, port });
    const done = (answered: boolean) => {
      sock.destroy();
      resolve(answered);
    };
    sock.setTimeout(1000);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false)); // ECONNREFUSED = 비어 있음 · IPv6가 꺼진 PC의 ::1
  });
}

/**
 * 연다. 윈도우는 다른 프로세스가 모든 인터페이스(0.0.0.0 · ::)에 연 포트에도 특정 주소(127.0.0.1)로 또 열게 해 주고, 그러면 루프백
 * 접속을 이쪽이 조용히 가로챈다(예전 설치본이 4000을 잡고 있을 때 개발 서버를 띄우면 앱 창의 요청이 개발 서버로 간다). 그래서 열기
 * 전에 그 포트에 이미 받는 곳이 있으면 멈춘다. 첫 주소를 열지 못해도 멈춘다 — 「listening」이라 적고 아무것도 받지 않는 서버가
 * 남지 않게. 둘째 주소(::1)는 첫 주소를 연 뒤에만 연다.
 */
async function startListening(): Promise<void> {
  const port = Number(PORT);
  const probe = HOSTS.flatMap((h) => (h === '0.0.0.0' ? ['127.0.0.1'] : h === '::' ? ['::1', '127.0.0.1'] : [h]));
  for (const host of new Set(HOSTS.length > 1 ? [...probe, '127.0.0.1', '::1'] : probe)) {
    if (await portAnswers(host, port)) {
      console.error(`[server] ${host}:${port}에 이미 다른 프로그램이 받고 있어 열지 않습니다 — 그 프로그램(데스크톱 앱 등)을 끄거나 PORT를 바꾸세요.`);
      process.exit(1);
    }
  }
  app.listen(port, HOSTS[0]!, (err?: Error) => {
    if (err) {
      console.error(`[server] ${HOSTS[0]}:${port}에 열지 못했습니다`, err);
      process.exit(1);
    }
    seedFirstRunIfEmpty(); // 패키징 첫 실행 시 커밋 데이터를 userData로 시드(그 외엔 no-op)
    // v0.4.49 브랜드 통일 — 한 번만 하는 PC별 파일 정리 · 군산각 전국형(gunsan-national) 지우기와 점검(userData/unify-check.json).
    // 시드 뒤에 둬야 빈 PC의 첫 실행 시드를 막지 않는다.
    runBrandUnify(store).catch((err: unknown) => console.warn('[unify] 브랜드 통일 점검에 실패했습니다', err));
    console.log(`[server] listening on ${HOSTS[0]} :${port}`);
    startScheduler(store);
    for (const host of HOSTS.slice(1)) {
      app
        .listen(port, host)
        .on('listening', () => console.log(`[server] listening on ${host} :${port}`))
        .on('error', (e: NodeJS.ErrnoException) => {
          console.warn(`[server] ${host}:${port}에는 열지 못했습니다(${e.code ?? e.message}) — ${HOSTS[0]}로만 받습니다.`);
        });
    }
  });
}
void startListening();
