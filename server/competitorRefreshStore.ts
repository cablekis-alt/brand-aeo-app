import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PIPELINE_DATA_DIR } from './appPaths.js';

/**
 * 고객 브랜드별 「경쟁사 다시 재는 주기」 — data/<tenant>/competitor-refresh.json.
 *
 * 2026-11-30 결정: 경쟁사까지 함께 재는 것은 처음과 조건이 바뀔 때뿐이고, 그 사이에는 고객 브랜드만 잰다(src/lib/cohortBaseline.ts).
 * 주기적으로 다시 재는 것(예: 4주마다)도 고려하므로 브랜드마다 주기를 둔다. 없으면(기본) 조건이 바뀔 때만 함께 재기를 권한다.
 * 이 값은 측정 화면의 권장 방식만 바꾼다 — 순위에 쓰는 경쟁사 기록(이어 쓰기)은 주기와 상관없이 같은 조건이면 쓴다.
 *
 * 오버레이가 아니라 별도 파일인 까닭은 수집 엔진(tenantEnginesStore.ts)과 같다 — 저장소 설정에 박힌 브랜드는 오버레이에 써도 무시된다.
 */

/** 고를 수 있는 주기(주). 이 밖의 값은 받지 않는다. */
export const REFRESH_WEEK_CHOICES = [4, 8, 12] as const;

function filePathFor(tenantId: string): string {
  return path.join(PIPELINE_DATA_DIR, tenantId, 'competitor-refresh.json');
}

/** null = 조건이 바뀔 때만. 그 밖에는 REFRESH_WEEK_CHOICES 가운데 하나. 모르는 값은 던진다. */
export function normalizeRefreshWeeks(input: unknown): number | null {
  if (input === null) return null;
  if (typeof input === 'number' && (REFRESH_WEEK_CHOICES as readonly number[]).includes(input)) return input;
  throw new Error(`경쟁사 다시 재는 주기는 없음(null) 또는 ${REFRESH_WEEK_CHOICES.join(' · ')}주 가운데 하나여야 합니다.`);
}

/** 파일이 없으면 null(조건이 바뀔 때만). 파일이 깨졌으면 알리고 null — 측정을 막을 값이 아니다. */
export async function readCompetitorRefreshWeeks(tenantId: string): Promise<number | null> {
  let raw: string;
  try {
    raw = await readFile(filePathFor(tenantId), 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  try {
    return normalizeRefreshWeeks((JSON.parse(raw) as { weeks?: unknown }).weeks ?? null);
  } catch (err) {
    console.error(`[competitorRefresh] ${tenantId} 주기 파일을 읽지 못해 「조건이 바뀔 때만」으로 봅니다:`, err);
    return null;
  }
}

export async function writeCompetitorRefreshWeeks(tenantId: string, weeks: number | null): Promise<void> {
  const file = filePathFor(tenantId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify({ weeks, updatedAt: new Date().toISOString() }, null, 2)}\n`, 'utf-8');
  await rename(tmp, file);
}
