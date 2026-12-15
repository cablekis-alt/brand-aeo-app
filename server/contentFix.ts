import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildNameFirstFixPrompt, type NameFirstFix, type NameFirstFixRequest } from '../src/prompts/b9e-name-first-fix.js';
import { collectPage } from './aeo/collectPage.js';
import { PIPELINE_DATA_DIR } from './appPaths.js';
import type { EngineClient } from './engines/types.js';
import { htmlToText } from './factExtract.js';
import { parseJsonLoose } from './jsonParse.js';
import { queueTenantWrite, writeJsonAtomic } from './tenantWriteQueue.js';

/**
 * 「고칠 글」 첫 문장 수정안(src/lib/fixTargets.ts · b9e-name-first-fix) — 2026-12-15 결정(권장안):
 *   · 제목과 첫 문장(1~2문장)만 고친다. 본문은 다시 쓰지 않는다.
 *   · 수정안은 테넌트 파일 하나(content-fixes.json)에 글 키별로 저장한다 — 다시 열면 그대로, 「다시 만들기」(force)면 덮어쓴다.
 *   · 정적 HTML로 글을 읽지 못하면 수정안을 만들지 않는다 — 원문 없이 쓰면 지어낸 문장이 섞인다.
 *   · 「고쳤어요」(applied)도 같은 파일에 글 키별로 둔다(4단계, 올린 글 원장의 「고쳤어요」와는 따로). 수정안 없이 손으로 고친 글도 기록한다.
 * 데스크톱 · 로컬 전용(Vercel 함수 12/12).
 */
export interface StoredContentFix {
  key: string;
  url: string;
  /** 리다이렉트 뒤 실제로 읽은 주소. */
  fetchedUrl: string;
  generatedAt: string;
  model?: string;
  questions: string[];
  current: { title: string; lead: string };
  fix: NameFirstFix;
  /** 서버 검사가 찾은 것 — 지금 글 · 등록된 사실에 없는 숫자, 과장 표현, 첫 문장에 이름 없음. 고치지 않고 알린다. */
  notes: string[];
  applied?: AppliedContentFix;
}
/** 「고쳤어요」 — 누른 때와 그때 카드의 질문(효과는 이 질문들로만 센다). */
export interface AppliedContentFix {
  at: string;
  questions: string[];
}
/** 수정안 없이 「고쳤어요」만 누른 글. */
export interface AppliedOnlyContentFix {
  key: string;
  url: string;
  applied: AppliedContentFix;
}
export type ContentFixEntry = StoredContentFix | AppliedOnlyContentFix;
export const hasFixDraft = (e: ContentFixEntry): e is StoredContentFix => 'fix' in e;
type FixMap = Record<string, ContentFixEntry>;

/** 사람이 고칠 수 없는 이유(글을 못 읽음 등) — 라우트가 422로 그 문장을 그대로 보낸다. */
export class ContentFixUnreadableError extends Error {}

function filePathFor(tenantId: string): string {
  return path.join(PIPELINE_DATA_DIR, tenantId, 'content-fixes.json');
}

export async function readContentFixes(tenantId: string): Promise<FixMap> {
  let text: string;
  try {
    text = await readFile(filePathFor(tenantId), 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
  const parsed = JSON.parse(text) as FixMap;
  return parsed && typeof parsed === 'object' ? parsed : {};
}


const decode = (s: string) => htmlToText(s).trim();

/** 제목 — og:title → <title> → 첫 <h1>. */
export function pageTitleOf(html: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i)
    ?? html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i);
  if (og?.[1]?.trim()) return decode(og[1]);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title?.[1]?.trim()) return decode(title[1]);
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  return h1?.[1] ? decode(h1[1]) : '';
}

/**
 * 본문 첫 부분 — <article> · <main>이 있으면 그 안에서, 없으면 <body>에서. 메뉴 · 머리말 조각을 건너뛰려고 30자 넘는 첫 서술 조각부터 잡는다.
 * <h1>은 제목과 겹쳐 뺀다.
 */
export function pageLeadOf(html: string, limit = 1200): string {
  const scope =
    html.match(/<article[\s\S]*?<\/article>/i)?.[0] ??
    html.match(/<main[\s\S]*?<\/main>/i)?.[0] ??
    html.match(/<body[\s\S]*?<\/body>/i)?.[0] ??
    html;
  const cleaned = scope
    .replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h1[\s\S]*?<\/h1>/gi, ' ');
  const text = htmlToText(cleaned);
  const segs = text.split(/(?<=[.。!?]|다\.|요\.)\s+/).filter(Boolean);
  const start = segs.findIndex((s) => s.trim().length >= 30);
  return (start >= 0 ? segs.slice(start) : segs).join(' ').slice(0, limit).trim();
}

const SUPERLATIVE = /(최고|유일|1위|가장|최초|No\.?\s?1|best|only|#1)/i;

/** 수정안 검사 — 고치지 않고 이유만 적는다. 사람이 복사하기 전에 본다. */
export function fixNotes(fix: NameFirstFix, current: { title: string; lead: string }, req: Pick<NameFirstFixRequest, 'brandName' | 'aliases' | 'factGraph'>): string[] {
  const notes: string[] = [];
  const source = `${current.title} ${current.lead} ${req.factGraph.map((f) => f.value).join(' ')}`.replace(/\s+/g, '');
  const numbers = new Set(`${fix.title} ${fix.lead}`.match(/\d[\d,.]*/g) ?? []);
  for (const n of numbers) {
    if (!source.includes(n)) notes.push(`숫자 「${n}」는 지금 글과 등록된 사실에 없습니다 — 맞는지 확인하세요.`);
  }
  for (const [part, text] of [['제목', fix.title], ['첫 문장', fix.lead]] as const) {
    const hit = text.match(SUPERLATIVE);
    if (hit && !`${current.title} ${current.lead}`.includes(hit[0])) notes.push(`${part}에 「${hit[0]}」 표현이 있습니다 — 근거가 없으면 빼세요.`);
  }
  const names = [req.brandName, ...req.aliases].filter(Boolean).map((n) => n.replace(/\s+/g, '').toLowerCase());
  const leadSquashed = fix.lead.replace(/\s+/g, '').toLowerCase();
  if (!names.some((n) => leadSquashed.includes(n))) notes.push('첫 문장에 브랜드 이름이 없습니다 — 다시 만들어 보세요.');
  return notes;
}

function normalizeFix(raw: unknown): NameFirstFix | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === 'string' ? r.title.trim() : '';
  const lead = typeof r.lead === 'string' ? r.lead.trim() : '';
  if (!title || !lead) return null;
  return { title, lead, why: typeof r.why === 'string' ? r.why.trim() : '' };
}

export interface ContentFixInput {
  key: string;
  url: string;
  questions: string[];
}

export async function generateContentFix(
  tenantId: string,
  input: ContentFixInput,
  brand: Omit<NameFirstFixRequest, 'page' | 'questions'>,
  writer: EngineClient,
): Promise<StoredContentFix> {
  const page = await collectPage(input.url, { probes: false });
  if (page.fetchError) throw new ContentFixUnreadableError(`글을 읽지 못했습니다: ${page.fetchError}`);
  if (page.status >= 400) throw new ContentFixUnreadableError(`글을 읽지 못했습니다(HTTP ${page.status}).`);
  const current = { title: pageTitleOf(page.html), lead: pageLeadOf(page.html) };
  if (current.lead.length < 80) {
    throw new ContentFixUnreadableError(
      '글 본문을 읽지 못했습니다 — 자바스크립트로 그리는 페이지(네이버 블로그 등)는 정적 HTML에 본문이 없습니다. 지어낸 문장이 섞이지 않게 수정안을 만들지 않았습니다.',
    );
  }
  const req: NameFirstFixRequest = { ...brand, page: { url: page.finalUrl || input.url, ...current }, questions: input.questions };
  const result = await writer.call(buildNameFirstFixPrompt(req));
  const fix = normalizeFix(parseJsonLoose<unknown>(result.text));
  if (!fix) throw new Error('수정안 응답을 해석할 수 없습니다(JSON 아님). 다시 시도하세요.');
  const stored: StoredContentFix = {
    key: input.key,
    url: input.url,
    fetchedUrl: page.finalUrl || input.url,
    generatedAt: new Date().toISOString(),
    ...(result.model ? { model: result.model } : {}),
    questions: input.questions,
    current,
    fix,
    notes: fixNotes(fix, current, req),
  };
  // 두 카드를 잇달아 누르면 읽고-고치고-쓰기가 겹친다 — 테넌트 쓰기 줄에 세워 앞 수정안을 덮지 않게.
  await queueTenantWrite(tenantId, async () => {
    const map = await readContentFixes(tenantId);
    // 다시 만들어도 「고쳤어요」 기록은 남긴다.
    const applied = map[input.key]?.applied;
    map[input.key] = applied ? { ...stored, applied } : stored;
    await writeJsonAtomic(filePathFor(tenantId), map);
  });
  return stored;
}

/**
 * 「고쳤어요」 기록 · 되돌리기. 수정안이 있는 글이면 거기에 붙이고, 없으면 기록만 남긴다. 되돌리면 기록만 지운다(수정안은 둔다).
 * 돌려주는 값은 그 글의 항목 — 기록만 있던 글을 되돌리면 null.
 */
export async function setContentFixApplied(
  tenantId: string,
  input: { key: string; url: string; questions: string[] },
  applied: boolean,
  now = new Date(),
): Promise<ContentFixEntry | null> {
  return queueTenantWrite(tenantId, async () => {
    const map = await readContentFixes(tenantId);
    const entry = map[input.key];
    let next: ContentFixEntry | null;
    if (applied) {
      const record: AppliedContentFix = { at: now.toISOString(), questions: input.questions };
      next = entry ? { ...entry, applied: record } : { key: input.key, url: input.url, applied: record };
    } else if (entry && hasFixDraft(entry)) {
      const rest: StoredContentFix = { ...entry };
      delete rest.applied;
      next = rest;
    } else {
      next = null;
    }
    if (next) map[input.key] = next;
    else delete map[input.key];
    await writeJsonAtomic(filePathFor(tenantId), map);
    return next;
  });
}
