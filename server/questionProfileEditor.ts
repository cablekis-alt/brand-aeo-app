import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { packagedDataMode, PIPELINE_DATA_DIR } from './appPaths.js';
import { rebaseCompetitorOverride } from './brandProfileEditor.js';
import { factLines } from './cohortQuestionBank.js';
import { EditorError } from './competitorEditor.js';
import { getJudgeClient } from './engines/index.js';
import { measureInFlight } from './measureTracker.js';
import { bannedNames, generateBrandUnnamedQuestions } from './probeQuestions.js';
import { nextBankVersion } from './questionHandoff.js';
import { readOverlay } from './tenantOverlay.js';
import { isBakedTenant, loadRuntimeTenants, replaceOverlayTenants } from './tenantRegistry.js';
import { isProbe } from '../src/lib/questionScope.js';
import { coversFocus, excludedTopicIn, focusQuota, normalizeQuestionProfile } from '../src/prompts/b1-question-bank.js';
import type { QuestionProfile, QuestionSpec } from '../src/prompts/types.js';
import type { QuestionBank, ResultStore } from './store.js';
import type { TenantConfig } from './types.js';

/**
 * 질문 설계 정보 고치기 · 전용 질문 골라 다시 만들기 — 기본 정보 서랍의 「질문 설계」 칸(components/QuestionProfilePanel.tsx).
 *
 * 설계 정보만 바꾸면 질문지는 그대로다 — 다음에 질문지를 새로 만들 때(전용 질문 다시 만들기 · 경쟁사 편집의 모두 새로 쓰기 등)부터 쓴다.
 * 다시 만들기는 고른 전용 이름 없는 질문만 바꾼 새 질문지 판을 쓴다(공통 질문 · 이름 넣은 질문 문장은 그대로). 2026-12-01 기가요 ·
 * 동산병원에서 손으로 하던 일(scratchpad gigayo_apply · dsmc_apply)을 화면으로 옮긴 것이다.
 *
 * 판을 올릴 때 지킬 것(손으로 하다 실제로 틀린 것): 앱에서 고친 경쟁사 목록(competitors.json)의 지문에는 질문지 판이 들어 있어, 판만 올리면
 * 목록이 말없이 꺼진다(2026-12-02 기가요 v4 → v6 뒤 경쟁사 12줄로 되돌아감). 기본 정보 저장과 같은 rebaseCompetitorOverride로 다시 적는다.
 * 경쟁사(비교 그룹)는 같은 시험지를 받아야 하므로 다음 측정이 경쟁사 질문지 판을 올린다(pipeline.ts alignCohortExam — v0.4.98).
 *
 * 앱에서 등록한 브랜드(오버레이)만 고친다. 데스크톱 전용(Express) — 영어 질문 브랜드도 고칠 수 있다(설계 정보는 언어와 상관없다).
 */

export interface OwnQuestionView {
  questionId: string;
  text: string;
  topic: string | null;
  stage: QuestionSpec['stage'] | null;
  /** 지금 설계 정보의 핵심 주제를 다루는가. */
  focus: boolean;
  /** 지금 설계 정보의 빼는 주제에 걸리는가(걸린 낱말). */
  excluded: string | null;
}

export interface QuestionProfileState {
  tenantId: string;
  brandName: string;
  profile: QuestionProfile | null;
  editable: boolean;
  reason: string | null;
  measuring: boolean;
  /** 지금 쓰는 질문지 판. */
  bankVersion: string;
  /** 질문지가 아직 없으면(첫 측정 전) false — 다시 만들기를 할 수 없다. */
  bankReady: boolean;
  own: OwnQuestionView[];
  /** 핵심 주제 질문 수 · 하한(설계 정보 기준). */
  focusCount: number;
  focusMin: number;
}

export interface RegenerateReplacement {
  questionId: string;
  from: string;
  to: { text: string; topic: string | null; stage: QuestionSpec['stage'] | null; focus: boolean };
}

export interface RegeneratePlan {
  key: string;
  bankVersion: string;
  nextVersion: string;
  replacements: RegenerateReplacement[];
  notes: string[];
}

export interface RegenerateSaveResult {
  ok: true;
  tenantId: string;
  questionBankVersion: string;
  replaced: number;
  backupDir: string;
}

const tenantDir = (tenantId: string) => path.join(PIPELINE_DATA_DIR, tenantId);
const isMissing = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
const pad3 = (n: number) => String(n).padStart(3, '0');
/** 다시 만들기 계획은 이 시간만 둔다 — 생성은 AI라 매번 달라 미리보기를 다시 만들 수 없다(그래서 서버가 들고 있는다). */
const PLAN_TTL_MS = 30 * 60 * 1000;

/** 고객 전용 이름 없는 질문 — 공통 · 실증 · 경쟁사가 넘겨받은 질문이 아닌 이름 없는 질문. */
export function ownUnnamed(questions: QuestionSpec[]): QuestionSpec[] {
  return questions.filter((q) => q.category === 'category-agnostic' && !q.cohortShared && !isProbe(q) && !q.examFrom);
}

interface Context {
  runtime: TenantConfig[];
  tenant: TenantConfig;
  entry: TenantConfig | null;
  reason: string | null;
}

async function loadContext(tenantId: string): Promise<Context> {
  const runtime = await loadRuntimeTenants();
  const tenant = runtime.find((t) => t.tenantId === tenantId);
  if (!tenant || tenant.cohortOnly) throw new EditorError(404, `고객 브랜드를 찾을 수 없습니다: ${tenantId}`);
  const entry = (await readOverlay()).find((t) => t.tenantId === tenantId) ?? null;
  let reason: string | null = null;
  if (!process.env.VERCEL && !packagedDataMode()) reason = 'dev 체크아웃에서는 저장소 설정(tenants.config.json)을 직접 고치세요.';
  else if (await isBakedTenant(tenantId)) reason = '저장소 설정에 있는 브랜드라 앱에서 바꿀 수 없어요 — 릴리스로 고칩니다.';
  else if (!entry) reason = '앱에서 등록한 브랜드가 아니라 바꿀 수 없어요.';
  return { runtime, tenant, entry, reason };
}

function viewOf(q: QuestionSpec, profile: QuestionProfile | undefined): OwnQuestionView {
  return {
    questionId: q.questionId,
    text: q.text,
    topic: q.topic ?? null,
    stage: q.stage ?? null,
    focus: coversFocus(q, profile),
    excluded: excludedTopicIn(q, profile),
  };
}

export async function describeQuestionProfile(tenantId: string, store: ResultStore): Promise<QuestionProfileState> {
  const ctx = await loadContext(tenantId);
  const { tenant } = ctx;
  const profile = tenant.questionProfile;
  const bank = await store.getQuestionBank(tenantId, tenant.questionBankVersion);
  const own = bank ? ownUnnamed(bank.questions).map((q) => viewOf(q, profile)) : [];
  return {
    tenantId,
    brandName: tenant.brandName,
    profile: profile ?? null,
    editable: !ctx.reason,
    reason: ctx.reason,
    measuring: measureInFlight(),
    bankVersion: tenant.questionBankVersion,
    bankReady: Boolean(bank),
    own,
    focusCount: own.filter((q) => q.focus).length,
    focusMin: focusQuota(own.length, profile),
  };
}

/** 설계 정보만 저장한다 — 질문지는 그대로. 빈 설계 정보면 칸을 지운다(예전처럼 업종 · 지역으로 만든다). */
export async function saveQuestionProfile(tenantId: string, raw: unknown): Promise<{ ok: true; profile: QuestionProfile | null }> {
  if (measureInFlight()) throw new EditorError(409, '측정이 진행 중이에요. 끝난 뒤에 저장해 주세요.');
  const ctx = await loadContext(tenantId);
  if (ctx.reason || !ctx.entry) throw new EditorError(409, ctx.reason ?? '앱에서 등록한 브랜드가 아니라 바꿀 수 없어요.');
  const profile = normalizeQuestionProfile((raw as { profile?: unknown } | null)?.profile);
  const next: TenantConfig = { ...ctx.entry };
  if (profile) next.questionProfile = profile;
  else delete next.questionProfile;
  await replaceOverlayTenants([next]);
  return { ok: true, profile: profile ?? null };
}

interface StoredPlan extends RegeneratePlan {
  tenantId: string;
  createdAt: number;
}
const plans = new Map<string, StoredPlan>();

function prunePlans(now: number): void {
  for (const [key, plan] of plans) if (now - plan.createdAt > PLAN_TTL_MS) plans.delete(key);
}

async function bankVersions(tenantId: string): Promise<string[]> {
  try {
    return (await readdir(path.join(tenantDir(tenantId), 'question-bank'))).flatMap((f) => (/^(.+)\.json$/.exec(f) ? [f.slice(0, -5)] : []));
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
}

/**
 * 고른 전용 질문을 바꿀 새 질문을 만든다(저장하지 않는다). 지금 설계 정보 · 사실 목록으로 만들고, 질문지의 모든 문장과 겹치지 않게 한다.
 * 추천형은 고른 질문 가운데 추천형(consider) 수만큼 — 질문지의 단계 구성이 크게 바뀌지 않게.
 */
export async function planRegenerate(
  tenantId: string,
  raw: unknown,
  store: ResultStore,
  call?: (prompt: import('../src/prompts/types.js').PromptMessage) => Promise<string>,
): Promise<RegeneratePlan> {
  const ctx = await loadContext(tenantId);
  if (ctx.reason) throw new EditorError(409, ctx.reason);
  const { tenant, runtime } = ctx;
  const ids = (raw as { questionIds?: unknown } | null)?.questionIds;
  if (!Array.isArray(ids) || ids.some((v) => typeof v !== 'string') || ids.length === 0) throw new EditorError(400, '다시 만들 질문을 고르세요.');
  const bank = await store.getQuestionBank(tenantId, tenant.questionBankVersion);
  if (!bank) throw new EditorError(409, '아직 질문지가 없어요 — 첫 측정 뒤에 다시 만들 수 있어요.');
  const own = ownUnnamed(bank.questions);
  const picked = own.filter((q) => (ids as string[]).includes(q.questionId));
  if (picked.length !== new Set(ids as string[]).size) throw new EditorError(400, '전용 질문이 아닌 질문이 섞였어요. 목록을 다시 열어 주세요.');

  const profile = tenant.questionProfile;
  const facts = factLines(tenant);
  const judge = call ? null : getJudgeClient();
  const fresh = await generateBrandUnnamedQuestions({
    industry: tenant.industry,
    region: tenant.region,
    marketScope: tenant.marketScope,
    buyer: tenant.buyer,
    language: tenant.questionLanguage,
    banned: bannedNames(tenant, runtime),
    cohortTexts: bank.questions.map((q) => q.text),
    count: picked.length,
    recommendMin: picked.filter((q) => q.stage === 'consider').length,
    version: 'plan',
    call: call ?? (async (prompt) => (await judge!.call(prompt)).text),
    ...(profile ? { profile } : {}),
    ...(facts.length ? { facts } : {}),
  });
  const replacements: RegenerateReplacement[] = picked.map((q, i) => {
    const n = fresh[i]!;
    return {
      questionId: q.questionId,
      from: q.text,
      to: { text: n.text, topic: n.topic ?? null, stage: n.stage ?? null, focus: coversFocus(n, profile) },
    };
  });
  const nextVersion = nextBankVersion(tenant.questionBankVersion, await bankVersions(tenantId));
  const notes: string[] = [];
  if (!profile) notes.push('질문 설계 정보가 없어 업종 · 지역으로만 만들었어요. 설계 정보를 먼저 저장하면 그 방향으로 만듭니다.');
  notes.push(`저장하면 질문지가 ${tenant.questionBankVersion} → ${nextVersion}로 바뀌고, 다음 측정에서 비교 그룹 경쟁사도 같은 질문을 받습니다(경쟁사도 함께 측정 권장).`);
  const key = createHash('sha1')
    .update(JSON.stringify([tenantId, tenant.questionBankVersion, replacements, Date.now()]))
    .digest('hex')
    .slice(0, 16);
  const plan: RegeneratePlan = { key, bankVersion: tenant.questionBankVersion, nextVersion, replacements, notes };
  const now = Date.now();
  prunePlans(now);
  plans.set(key, { ...plan, tenantId, createdAt: now });
  return plan;
}

/** 다시 만들기를 저장한다 — 새 판 질문지를 쓰고, 오버레이 판을 올리고, 경쟁사 목록 지문을 다시 적는다. 실패하면 오버레이를 되돌린다. */
export async function saveRegenerate(tenantId: string, raw: unknown, store: ResultStore): Promise<RegenerateSaveResult> {
  if (measureInFlight()) throw new EditorError(409, '측정이 진행 중이에요. 끝난 뒤에 저장해 주세요.');
  const key = (raw as { key?: unknown } | null)?.key;
  prunePlans(Date.now());
  const plan = typeof key === 'string' ? plans.get(key) : undefined;
  if (!plan || plan.tenantId !== tenantId) throw new EditorError(409, '미리보기가 없거나 오래됐어요. 다시 만들기를 다시 눌러 주세요.');
  const ctx = await loadContext(tenantId);
  if (ctx.reason || !ctx.entry) throw new EditorError(409, ctx.reason ?? '앱에서 등록한 브랜드가 아니라 바꿀 수 없어요.');
  const { tenant, entry } = ctx;
  if (tenant.questionBankVersion !== plan.bankVersion) throw new EditorError(409, '미리보기 뒤에 질문지가 바뀌었어요. 다시 만들기를 다시 눌러 주세요.');
  const bank = await store.getQuestionBank(tenantId, plan.bankVersion);
  if (!bank) throw new EditorError(409, '질문지를 찾을 수 없어요.');
  const versions = await bankVersions(tenantId);
  if (versions.includes(plan.nextVersion)) throw new EditorError(409, `질문지 ${plan.nextVersion}이 이미 있어요. 다시 만들기를 다시 눌러 주세요.`);

  const swap = new Map(plan.replacements.map((r) => [r.questionId, r.to]));
  const next = plan.nextVersion;
  let ownN = 0;
  let namedN = 0;
  const questions: QuestionSpec[] = bank.questions.map((q) => {
    if (q.cohortShared || isProbe(q)) return q;
    if (ownUnnamed([q]).length) {
      ownN += 1;
      const to = swap.get(q.questionId);
      const base: QuestionSpec = { ...q, questionId: `${next}-p${pad3(ownN)}`, version: next };
      if (!to) return base;
      const out: QuestionSpec = { ...base, text: to.text };
      if (to.topic) out.topic = to.topic;
      else delete out.topic;
      if (to.stage) out.stage = to.stage;
      return out;
    }
    namedN += 1;
    return { ...q, questionId: `${next}-${pad3(namedN)}`, version: next };
  });
  const nextBank: QuestionBank = {
    version: next,
    generatedAt: new Date().toISOString(),
    questions,
    ...(bank.cohortBank ? { cohortBank: bank.cohortBank } : {}),
  };

  const backup = `before-regen-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const dir = path.join(tenantDir(tenantId), backup);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'overlay-entry.json'), JSON.stringify(entry, null, 2), 'utf-8');
  try {
    await copyFile(path.join(tenantDir(tenantId), 'competitors.json'), path.join(dir, 'competitors.json'));
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
  await writeFile(path.join(dir, 'replacements.json'), JSON.stringify(plan.replacements, null, 2), 'utf-8');

  await store.saveQuestionBank(tenantId, nextBank);
  const nextEntry: TenantConfig = { ...entry, questionBankVersion: next };
  await replaceOverlayTenants([nextEntry]);
  try {
    await rebaseCompetitorOverride(tenantId, entry, nextEntry);
  } catch (err) {
    console.error(`[questionProfileEditor] ${tenantId} 경쟁사 목록 지문을 다시 적지 못해 되돌립니다:`, err);
    try {
      await replaceOverlayTenants([entry]);
      await copyFile(path.join(dir, 'competitors.json'), path.join(tenantDir(tenantId), 'competitors.json')).catch((e: unknown) => {
        if (!isMissing(e)) throw e;
      });
    } catch (undoErr) {
      console.error(`[questionProfileEditor] ${tenantId} 되돌리기도 실패했습니다 — 백업(${backup})에서 직접 되돌려 주세요:`, undoErr);
    }
    throw err;
  }
  plans.delete(plan.key);
  return { ok: true, tenantId, questionBankVersion: next, replaced: plan.replacements.length, backupDir: backup };
}
