import type { EeatAnalysis } from '../src/prompts/b6-eeat.js';
import type { CitationQuestionScope, CitationSourceAnalysis } from '../src/prompts/b7-citation-sources.js';
import { analyzeCitationSources, canonicalUrl, urlHost } from './citationSources.js';
import { computeEeatAnalysis } from './eeat.js';
import { agnosticAnalyses } from './mentionScope.js';
import { previousIsoWeek } from './dateUtil.js';
import type { QuestionBank, ResultStore } from './store.js';
import type { QuestionRepeatAnalysis } from './types.js';
import type { QuestionCategory } from '../src/prompts/types.js';
import { comparableWith } from '../src/lib/comparability.js';
import { ENGINE_LABEL } from '../src/lib/format.js';
import { probeIdsOf, withoutProbes } from '../src/lib/questionScope.js';

/** 인용 집계에 필요한 읽기 메서드만 요구한다 (배포 환경의 읽기 전용 스토어도 그대로 쓸 수 있도록). */
type CitationSource = Pick<ResultStore, 'getQuestionAnalyses' | 'getScorecardHistory' | 'getQuestionBank'>;
type RankingSource = Pick<ResultStore, 'getQuestionAnalyses' | 'getCohortScorecards' | 'getQuestionBank' | 'getScorecardHistory'>;

export interface CitationBreakdownRow {
  /** 정규화된 호스트 — www.·m. 접두를 접고 소문자로. 같은 사이트가 여러 줄로 갈라지지 않게 한다. */
  domain: string;
  /** 이 호스트의 대표 소유권 — 인용별 판정의 다수결. 근거는 ownerTypeCounts. */
  ownerType: string;
  /** 소유권 판정별 인용 수. 화면에서 "왜 이 소유권인가"를 보여 주는 근거. */
  ownerTypeCounts: Record<string, number>;
  /** unknown을 뺀 판정이 둘 이상 갈렸는가 — 같은 사이트를 판정이 경쟁사/제3자로 다르게 봤다는 뜻. */
  mixed: boolean;
  citationCount: number;
  /** 이 주 전체 인용 중 비중(0~1). */
  share: number;
  supportingBrandMentionCount: number;
  /** 이 호스트에서 실제 인용된 URL — 많이 인용된 순 상위 10개. "그 블로그 글이 뭔데?"에 답한다. */
  urls: CitationBreakdownUrl[];
  /** 전주 점유율(0~1). 비교 가능할 때만 값이 있고, 전주에 없던 도메인은 0. 비교 불가면 null. */
  previousShare: number | null;
}

export interface CitationBreakdownUrl {
  /** 해시·추적 파라미터를 뗀 URL(citationSources.canonicalUrl). */
  url: string;
  citationCount: number;
  engines: string[];
  supportingBrandMentionCount: number;
}

export interface CitationBreakdown {
  rows: CitationBreakdownRow[];
  brandOwnedCitationRate: number;
  totalCitations: number;
  /** 이 주에 응답을 낸 수집 엔진(필터 전 기준). 화면의 엔진 필터 선택지. */
  engines: string[];
  /** 적용된 엔진 필터. 있으면 rows·share·totalCitations 전부 그 엔진 응답만으로 낸 값이다. */
  engine: string | null;
  /**
   * 직전 측정 대비. 측정 조건이 같을 때만 비교한다 — 앱 전체 규칙 하나(src/lib/comparability.ts)에 더해, 두 주 판정 파일에
   * 실제로 응답한 수집 엔진도 같아야 한다. 엔진이 다르면 출처 분포가 통째로 바뀌므로
   * (Gemini는 예약 플랫폼, Perplexity는 네이버 블로그를 끌어온다) 변화가 아니라 잡음을 그리게 된다.
   * 엔진 필터가 켜져 있으면 엔진은 두 주가 모두 그 엔진을 썼는지만 본다 — 그래서 다른 점이 엔진 구성뿐이면 필터를 켜서
   * 비교를 살릴 수 있다(filterHelps). null이면 앞 측정 자체가 없다.
   */
  comparison: CitationComparison | null;
}

/** NOTE: 같은 모양이 src/lib/types.ts에도 있다(화면용). 둘을 함께 고쳐야 한다. */
export interface CitationComparison {
  previousWeekOf: string;
  comparable: boolean;
  /** 비교 불가 사유(화면 문구). comparable=true면 없음. */
  reason?: string;
  previousEngines: string[];
  currentEngines: string[];
  /** 엔진 필터로 한 엔진만 고르면 비교가 살아나는가 — 다른 점이 수집 엔진 구성뿐일 때만 true. comparable=true면 없음. */
  filterHelps?: boolean;
}

/**
 * 인용 호스트 정규화 — 도메인별 집계의 키.
 *
 * `www.`와 모바일 `m.` 접두를 접고 소문자로 맞춘다. 이걸 하지 않으면 k-wonjin.co.kr /
 * www.k-wonjin.co.kr / m.k-wonjin.co.kr 이 세 줄로 갈라져, 고객이 "우리 사이트가 몇 번
 * 인용됐나"를 눈으로 더해야 한다(2026-09-18 원진 W38 화면에서 실제로 그랬다).
 * `blog.`·`news.` 같은 의미 있는 서브도메인은 접지 않는다 — 다른 매체다.
 */
export function normalizeCitationHost(domainOrRaw: string): string {
  let host = domainOrRaw.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    try {
      host = new URL(host).hostname;
    } catch {
      host = host.split('/')[0] ?? host;
    }
  } else {
    host = host.split('/')[0] ?? host;
  }
  return host
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(?:www|m)\./, '');
}

/**
 * 소유권 다수결. `unknown`은 "판정 없음"이라 판정이 하나라도 있으면 표에서 빼고 센다.
 * 동률이면 더 구체적인 쪽(자사 > 경쟁사 > 제3자 권위 > 제3자 UGC)을 택한다 —
 * "경쟁사 3 · 제3자 권위 3"이면 경쟁사로 보는 게 브랜드 관점에서 안전한 쪽이다.
 *
 * `mixed`는 차순위 판정이 판정 전체의 20% 이상일 때만 켠다. blog.naver.com 이 UGC 68 · 경쟁사 1로
 * 갈렸다고 「혼재」를 붙이면 잡음을 신호처럼 보이게 한다 — 그건 판정 1건이 튄 것이다.
 * sswan.co.kr(경쟁사 5 · 권위 3)처럼 실제로 갈린 경우만 표시한다.
 */
const OWNER_TYPE_PRIORITY = ['brand-owned', 'competitor-owned', 'third-party-authority', 'third-party-ugc', 'unknown'];
const MIXED_RUNNER_UP_SHARE = 0.2;
function majorityOwnerType(counts: Record<string, number>): { ownerType: string; mixed: boolean } {
  const judged = Object.entries(counts).filter(([t, n]) => t !== 'unknown' && n > 0);
  const pool = judged.length > 0 ? judged : Object.entries(counts);
  pool.sort((a, b) => b[1] - a[1] || OWNER_TYPE_PRIORITY.indexOf(a[0]) - OWNER_TYPE_PRIORITY.indexOf(b[0]));
  const judgedTotal = judged.reduce((sum, [, n]) => sum + n, 0);
  const runnerUp = judged.length > 1 ? (pool[1]?.[1] ?? 0) : 0;
  return {
    ownerType: pool[0]?.[0] ?? 'unknown',
    mixed: judged.length > 1 && runnerUp / judgedTotal >= MIXED_RUNNER_UP_SHARE,
  };
}

/**
 * URL 상세 분석 — 주간 응답에 등장한 인용을 **호스트 기준**으로 집계한다.
 *
 * 이전에는 키가 `domain::ownerType`이어서 같은 호스트가 소유권별로 여러 줄이 됐다
 * (sswan.co.kr 이 경쟁사·제3자 권위·알 수 없음 세 줄). 판정이 응답마다 흔들린 것이 그대로
 * 표에 노출돼 "이 사이트는 경쟁사인가요, 언론인가요?"라는 질문을 낳았다. 이제 호스트당
 * 한 줄, 소유권은 다수결로 정하고 갈린 사실(mixed)과 근거(ownerTypeCounts)를 함께 준다.
 * brandOwnedCitationRate는 aggregate.ts와 같은 **인용 단위** 비율 그대로다.
 */
export interface CitationBreakdownOptions {
  /** 수집 엔진 하나로 좁혀 본다(예: 'openai'). */
  engine?: string | null;
  /** 내부용 — 전주 계산 시 재귀를 끊는다. */
  withComparison?: boolean;
}

const distinctEngines = (analyses: QuestionRepeatAnalysis[]): string[] =>
  [...new Set(analyses.map((a) => a.engine))].sort();

const sameEngineSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((e, i) => e === b[i]);

export async function getCitationBreakdown(
  store: CitationSource,
  tenantId: string,
  weekOf: string,
  options: CitationBreakdownOptions = {},
): Promise<CitationBreakdown> {
  const engine = options.engine?.trim() || null;
  const withComparison = options.withComparison ?? true;
  // 실증 질문의 응답은 뺀다 — 자사 인용률을 카드(aggregate.ts)와 같은 모집단으로 낸다. 전주 점유율도 같은 규칙(아래 재귀).
  const allAnalyses = await withoutWeekProbes(store, tenantId, weekOf, await store.getQuestionAnalyses(tenantId, weekOf));
  const engines = distinctEngines(allAnalyses);
  const analyses = engine ? allAnalyses.filter((a) => a.engine === engine) : allAnalyses;
  type UrlAcc = { citationCount: number; engines: Set<string>; supporting: number };
  type Acc = { counts: Record<string, number>; citationCount: number; supporting: number; urls: Map<string, UrlAcc> };
  const byHost = new Map<string, Acc>();
  let totalCitations = 0;
  let brandOwnedCitations = 0;

  for (const analysis of analyses) {
    for (const citation of analysis.citations) {
      totalCitations += 1;
      if (citation.ownerType === 'brand-owned') brandOwnedCitations += 1;

      // 판정 모델의 domain은 URL이 아닌 인용에만 쓴다(citationSources.ts urlHost 참고).
      const host = normalizeCitationHost(urlHost(citation.raw) ?? citation.domain ?? citation.raw);
      const acc = byHost.get(host) ?? { counts: {}, citationCount: 0, supporting: 0, urls: new Map<string, UrlAcc>() };
      acc.counts[citation.ownerType] = (acc.counts[citation.ownerType] ?? 0) + 1;
      acc.citationCount += 1;
      if (citation.supportsBrandMention) acc.supporting += 1;
      const url = canonicalUrl(citation.raw);
      const u = acc.urls.get(url) ?? { citationCount: 0, engines: new Set<string>(), supporting: 0 };
      u.citationCount += 1;
      u.engines.add(analysis.engine);
      if (citation.supportsBrandMention) u.supporting += 1;
      acc.urls.set(url, u);
      byHost.set(host, acc);
    }
  }

  const rows: CitationBreakdownRow[] = [...byHost.entries()]
    .map(([domain, acc]) => {
      const { ownerType, mixed } = majorityOwnerType(acc.counts);
      return {
        domain,
        ownerType,
        ownerTypeCounts: acc.counts,
        mixed,
        citationCount: acc.citationCount,
        share: totalCitations > 0 ? acc.citationCount / totalCitations : 0,
        supportingBrandMentionCount: acc.supporting,
        urls: [...acc.urls.entries()]
          .map(([url, u]) => ({
            url,
            citationCount: u.citationCount,
            engines: [...u.engines].sort(),
            supportingBrandMentionCount: u.supporting,
          }))
          .sort((a, b) => b.citationCount - a.citationCount || a.url.localeCompare(b.url))
          .slice(0, 10),
        previousShare: null,
      };
    })
    .sort((a, b) => b.citationCount - a.citationCount || a.domain.localeCompare(b.domain));

  let comparison: CitationComparison | null = null;
  if (withComparison) {
    // 앞 측정 = 이력에서 이번 주보다 앞선 가장 최근 주차. 이력이 없거나 이번 주가 첫 주면 비교 대상 없음.
    const history = await store.getScorecardHistory(tenantId, 104);
    const previousWeekOf = history
      .map((c) => c.weekOf)
      .filter((w) => w < weekOf)
      .sort()
      .pop();
    if (previousWeekOf) {
      const prevAll = await store.getQuestionAnalyses(tenantId, previousWeekOf);
      const previousEngines = distinctEngines(prevAll);
      // 견줄 수 있나 — 둘 다 봐야 한다. (1) 두 주 판정 파일에 실제로 응답한 수집 엔진(엔진 필터면 두 주 모두 그 엔진 응답이 있나),
      // (2) 스코어카드의 측정 조건 — 앱 전체 규칙 하나(comparability.ts: 수집 · 판정 엔진, 수집 · 판정 모델, 질문지, 반복 횟수,
      // 한쪽에만 기록이 있으면 확인 불가). 예전에는 (1)만 봐서 질문지 · 판정이 바뀐 주에도 점유율 증감을 그렸다.
      const conditions = comparableWith(history, weekOf, { engine });
      const hasCard = history.some((c) => c.weekOf === weekOf);
      const engineName = (e: string) => ENGINE_LABEL[e] ?? e;
      const engineList = (list: string[]) => list.map(engineName).join('+') || '없음';
      let reason = '';
      if (engine !== null && (!previousEngines.includes(engine) || !engines.includes(engine))) {
        // 엔진 하나로 좁힌 표에서 그 엔진 응답이 한쪽에 없으면 그것이 이유다 — src/lib/citationView.ts와 같은 문구.
        reason = `직전 측정(${previousWeekOf})${previousEngines.includes(engine) ? '과 달리 이번 주' : ''}에 ${engineName(engine)} 응답이 없어 비교하지 않음`;
      } else if (!hasCard) {
        reason = '이번 주 측정 기록을 찾지 못해 비교하지 않음';
      } else if (!conditions.comparable) {
        reason = conditions.reason;
      } else if (engine === null && !sameEngineSet(previousEngines, engines)) {
        reason = `직전 측정(${previousWeekOf})과 응답한 수집 엔진이 달라 비교하지 않음 — ${engineList(previousEngines)} → ${engineList(engines)}`;
      }
      if (!reason) {
        const prev = await getCitationBreakdown(store, tenantId, previousWeekOf, { engine, withComparison: false });
        const prevShare = new Map(prev.rows.map((r) => [r.domain, r.share]));
        for (const row of rows) row.previousShare = prevShare.get(row.domain) ?? 0;
        comparison = { previousWeekOf, comparable: true, previousEngines, currentEngines: engines };
      } else {
        // 「엔진 필터로 한 엔진만 고르면 비교가 살아난다」 안내는 다른 점이 수집 엔진 구성뿐이고 두 주에 함께 응답한 엔진이 있을
        // 때만(src/lib/citationView.ts와 같은 규칙) — 질문지 · 판정이 바뀐 주에는 필터를 골라도 여전히 견줄 수 없다.
        const filterHelps =
          engine === null &&
          hasCard &&
          conditions.diffs.every((d) => d.dimension === '수집 엔진' && d.state === 'changed') &&
          previousEngines.some((e) => engines.includes(e));
        comparison = { previousWeekOf, comparable: false, reason, previousEngines, currentEngines: engines, filterHelps };
      }
    }
  }

  return {
    rows,
    brandOwnedCitationRate: totalCitations > 0 ? brandOwnedCitations / totalCitations : 0,
    totalCitations,
    engines,
    engine,
    comparison,
  };
}

export interface MentionShare {
  name: string;
  mentionCount: number;
  share: number;
}

/** 한 수집 엔진만 놓고 본 지표. 코호트 순위는 여기 없다 — 아래 byEngine 주석 참고. */
export interface EngineRanking {
  engine: string;
  competitorShareOfMention: MentionShare[];
  topRecommendationRate: number;
  /** 언급 점유를 낸 응답 수(카테고리 무관 모집단). 표본이 작으면 값이 튄다는 걸 알려야 한다. */
  mentionCalls: number;
  /** 순위 판정이 있었던 응답 수. topRecommendationRate의 분모다. */
  rankedCalls: number;
}

export interface RankingView {
  cohort: {
    position: number; // 0이면 해당 주차 코호트 데이터 없음
    totalTenants: number;
    // 지표를 함께 싣는다 — "몇 위인지"가 아니라 "왜 그 자리인지"를 같은 줄에서 읽기 위해서다.
    // 값은 각 브랜드의 스코어카드에 이미 있는 것이라 새로 계산하지 않는다.
    // NOTE: 같은 모양이 src/lib/types.ts에도 있다(화면용). 둘을 함께 고쳐야 한다.
    // 동점인 브랜드 수(이 브랜드 포함). 2 이상이면 화면이 「공동」을 붙인다.
    tiedCount: number;
    peers: {
      tenantId: string;
      brandName: string;
      aeoScore: number;
      // 순위 — 경쟁 순위(동점은 같은 번호, 그 다음 번호를 건너뛴다). 스코어카드 cohortRank와 같은 규칙.
      rank: number;
      tied: boolean;
      mentionRate: number;
      brandOwnedCitationRate: number;
      // 점수 가중치 15인 지표. 순위 응답 수를 함께 실어, 응답 한 건의 1위가 대표값처럼 읽히지 않게 한다.
      avgRecommendationRank: number | null;
      rankedResponses: number | null;
      shareOfMention: number | null;
      // 전주 순위. 전주에 측정이 없거나 그때 없던 브랜드면 null — 0이나 '보합'으로 적지 않는다.
      previousRank: number | null;
      // 그 주에 재지 않아 앞 주 카드를 이어 쓴 브랜드만 — 그 카드의 주차(src/lib/cohortBaseline.ts).
      weekOf?: string;
    }[];
    // 변동 계산에 쓴 전주. null이면 비교할 주차가 없다.
    previousWeekOf: string | null;
  };
  competitorShareOfMention: MentionShare[];
  // 언급 점유를 어느 질문 집합에서 냈는지. 'category-agnostic'이 정상이고, 질문 은행을 못 읽어
  // 분류가 불가능하면 'all'로 폴백한다(그 경우 브랜드명 질문이 자사 점유를 부풀린다).
  mentionScope: 'category-agnostic' | 'all';
  topRecommendationRate: number; // 순위 판정이 있었던 응답 중 자사가 1위로 뽑힌 비율
  /**
   * 수집 엔진별 분해. 같은 브랜드라도 엔진마다 언급·추천이 다르다.
   *
   * **코호트 순위는 나누지 않는다.** 스코어카드가 (브랜드, 주차)당 하나라 "Gemini 기준 코호트
   * 순위"를 내려면 저장 구조를 엔진별로 쪼개야 한다 — 없는 값을 만들어 보여주지 않는다.
   *
   * 엔진이 하나뿐이면 길이 1이다(화면이 그때는 감춘다).
   */
  byEngine: EngineRanking[];
  /**
   * 이름을 대고 물었을 때와 대지 않고 물었을 때의 언급률.
   *
   * 왜 나눠 보여주나: "브랜드명을 넣은 질문에서 나왔다"는 성과가 아니다(엔진이 이름을 받으면
   * 거의 항상 답한다). 우리 점수는 그래서 처음부터 카테고리 무관 질문만 쓴다. 그런데 화면에
   * 그 하나만 있으면 고객은 "왜 이렇게 낮나"만 보고 이유를 모른다. 두 값을 나란히 두면
   * **"이름을 대면 나오는데, 안 대면 안 나온다"**가 한 줄로 읽힌다 — 신규 고객이 들어오는
   * 입구가 막혔다는 뜻이고, 구매 여정 퍼널의 탐색 구간과 같은 이야기다.
   *
   * 분모는 답을 내놓은 응답이다(되물은 응답 제외) — 언급률 정의와 맞춘다.
   * 질문 은행을 못 읽으면 나눌 수 없으므로 null.
   */
  promptedSplit: PromptedSplit | null;
}

export interface PromptedSplit {
  /** 브랜드명이 들어간 질문(brand-direct·comparison 등) */
  named: { answered: number; mentioned: number; rate: number };
  /** 브랜드명이 없는 질문(category-agnostic) — 점수에 쓰는 모집단 */
  unnamed: { answered: number; mentioned: number; rate: number };
}

// 화면 표시 순서 고정(ChatGPT·Gemini·Claude·Perplexity) — aggregate.ts와 같은 순서.
const ENGINE_ORDER = ['openai', 'gemini', 'claude', 'perplexity'];

/** 자사 + 경쟁사 언급 수를 세어 점유율로 만든다. 전체 집계와 엔진별 집계가 같이 쓴다. */
function shareOfMentionFrom(analyses: QuestionRepeatAnalysis[], brandName: string): MentionShare[] {
  const totals = new Map<string, number>();
  totals.set(brandName, 0);
  for (const analysis of analyses) {
    totals.set(brandName, (totals.get(brandName) ?? 0) + analysis.mentionSentences.length);
    for (const competitor of analysis.competitorMentions) {
      totals.set(competitor.name, (totals.get(competitor.name) ?? 0) + competitor.mentionCount);
    }
  }
  const sum = [...totals.values()].reduce((acc, count) => acc + count, 0);
  return [...totals.entries()]
    .map(([name, mentionCount]) => ({ name, mentionCount, share: sum > 0 ? mentionCount / sum : 0 }))
    .sort((a, b) => b.mentionCount - a.mentionCount);
}

/**
 * 순위 판정이 있었던 응답 중 자사가 1위로 뽑힌 비율.
 * 모집단은 스코어카드의 avgRecommendationRank와 같이 카테고리 무관 질문 응답이다 — 브랜드명을 넣고
 * 물으면 답이 그 브랜드 중심으로 써져 1위가 질문 때문에 나오기 때문이다(server/aggregate.ts).
 */
function topRecommendationFrom(
  analyses: QuestionRepeatAnalysis[],
  brandName: string,
): { rate: number; ranked: number } {
  const withRanking = analyses.filter((analysis) => analysis.topRecommendation !== null);
  const forBrand = withRanking.filter((analysis) => analysis.topRecommendation === brandName).length;
  return { rate: withRanking.length > 0 ? forBrand / withRanking.length : 0, ranked: withRanking.length };
}

/** 코호트·언급 점유 계산에 필요한 테넌트 속성만 받는다. */
export interface RankingTenant {
  tenantId: string;
  brandName: string;
  industry: string;
  region: string;
  questionBankVersion: string;
}

/** 랭킹 분석 — 업종·지역 코호트 순위 + 테넌트 내부 경쟁사 언급 점유율을 한 번에 내려준다. */
export async function getRankingView(
  store: RankingSource,
  tenant: RankingTenant,
  weekOf: string,
): Promise<RankingView> {
  /*
   * 전주 코호트도 함께 읽는다 — 리더보드의 순위 변동(▲▼) 때문이다.
   *
   * 스코어카드에 박제된 aeoScore.previousWeek로 줄을 세울 수도 있지만 그 값은 측정 시점에
   * 굳어서, 지난 주를 다시 재면 어긋난다(대시보드에서 +2와 -7이 한 화면에 나온 적이 있다).
   * 그 주의 카드를 직접 읽어 다시 줄 세우는 편이 정확하다. 전주에 측정이 없으면 변동은
   * 그냥 없다 — 0으로도 "보합"으로도 적지 않는다.
   */
  /*
   * 그 주를 보여 줄 때는 **그 주의 자기 카드**를 기준으로 삼는다 — 코호트(업종·지역)도 질문지도 그 카드에
   * 적힌 값이다. 지금 설정으로 고르면 측정 뒤 설정이 바뀐 브랜드의 지난 주차가 틀린다:
   *   - 질문지만 바뀌면 질문 id가 겹치지 않아 이름 없는 질문을 하나도 못 골라 전체 응답으로 폴백했다
   *     (2026-10-04 SK하이닉스 W37: v3로 측정, 설정 v4 → SoM 51.3%가 53.1%로).
   *   - 코호트가 바뀌면 그 주 리더보드에서 자기 줄이 빠지거나 아예 비었다(같은 날 SK하이닉스를 「메모리
   *     반도체 · 국내」로, 홈캐스트를 가온그룹 코호트로 옮긴 뒤).
   * 엔진별 추이(engineTrend.ts)·브랜드 현황(portfolio.ts)과 같은 규칙. 그 주 카드가 없으면(측정 전·데모)
   * 지금 설정을 쓴다. 확인: scripts/verify-ranking-bank-version.ts
   */
  const history = await store.getScorecardHistory(tenant.tenantId, Number.MAX_SAFE_INTEGER);
  const weekCard = history.find((card) => card.weekOf === weekOf);
  const industry = weekCard?.industry ?? tenant.industry;
  const region = weekCard?.region ?? tenant.region;
  const prevWeek = previousIsoWeek(weekOf);
  const [cohortScorecards, prevCohort, allAnalyses] = await Promise.all([
    // 그 주에 재지 않은 경쟁사는 같은 조건의 앞 주 카드를 이어 쓴다(src/lib/cohortBaseline.ts) — 줄마다 기준 주차(weekOf)를 싣는다.
    store.getCohortScorecards(industry, region, weekOf, { carry: true }),
    prevWeek ? store.getCohortScorecards(industry, region, prevWeek, { carry: true }).catch(() => []) : Promise.resolve([]),
    store.getQuestionAnalyses(tenant.tenantId, weekOf),
  ]);
  // 그 주 카드의 은행이 판정과 맞지 않으면 지금 설정의 은행도 본다(matchingBank 주석 — 배포 환경의 데모 주차). 둘 다 안 맞으면
  // 예전처럼 카드의 은행을 쓴다.
  const bank = await matchingBank(
    store,
    tenant.tenantId,
    allAnalyses,
    [weekCard?.questionBankVersion ?? tenant.questionBankVersion, tenant.questionBankVersion],
    true,
  );

  // 언급 점유는 스코어카드 SoM과 같은 모집단(카테고리 무관 질문)에서 낸다 — server/mentionScope.ts.
  // 두 화면이 같은 개념을 다른 모집단으로 보여주면 사용자가 값을 대조할 수 없다.
  const scoped = bank ? agnosticAnalyses(allAnalyses, bank.questions) : [];
  const useScoped = bank !== null && scoped.length > 0;
  const analyses = useScoped ? scoped : allAnalyses;

  /*
   * 순위는 경쟁 순위다 — 동점은 같은 번호, 그 다음 번호를 건너뛴다(1-1-3). 스코어카드의 cohortRank
   * (server/scoring.ts computeCohortRank)·대시보드·정기진단 보고서와 같은 규칙이다. 예전에는 정렬한
   * 자리 번호(i + 1)를 써서, 같은 8점인 스테이,머뭄이 대시보드에선 공동 1위인데 여기선 2위였다.
   * 전주 순위도 같은 규칙으로 세워야 변동(▲▼)이 동점 때문에 생기지 않는다.
   */
  const competitionRank = (score: number, scores: number[]) => scores.filter((s) => s > score).length + 1;
  const prevScores = prevCohort.map((c) => c.aeoScore.current);
  const prevRank = new Map<string, number>(
    prevCohort.map((card) => [card.tenantId, competitionRank(card.aeoScore.current, prevScores)]),
  );
  const scores = cohortScorecards.map((c) => c.aeoScore.current);

  /*
   * 리더보드에 언급률·인용률을 함께 싣는다.
   *
   * Brand AEO Score만 있으면 "우리가 몇 위인지"는 알아도 "왜 그 자리인지"를 모른다. 같은 줄에 지표를
   * 두면 상위권의 공통점(예: 인용률이 높다)이 눈에 들어와 순위표가 진단이 된다.
   * 값은 그 브랜드의 스코어카드에 이미 있으므로 새로 계산하지 않는다.
   */
  const peers = cohortScorecards
    .map((card) => ({
      tenantId: card.tenantId,
      brandName: card.brandName,
      aeoScore: card.aeoScore.current,
      rank: competitionRank(card.aeoScore.current, scores),
      tied: scores.filter((s) => s === card.aeoScore.current).length > 1,
      mentionRate: card.mentionRate,
      brandOwnedCitationRate: card.brandOwnedCitationRate,
      avgRecommendationRank: card.avgRecommendationRank,
      rankedResponses: card.rankedResponses ?? null,
      shareOfMention: card.shareOfMention,
      previousRank: prevRank.get(card.tenantId) ?? null,
      ...(card.weekOf !== weekOf ? { weekOf: card.weekOf } : {}),
    }))
    // 동점이면 우리 브랜드를 위로 — 같은 번호 안에서 자기 줄을 먼저 찾게 한다.
    .sort((a, b) => b.aeoScore - a.aeoScore || Number(b.tenantId === tenant.tenantId) - Number(a.tenantId === tenant.tenantId));
  const self = peers.find((peer) => peer.tenantId === tenant.tenantId);
  const position = self ? self.rank : 0;
  const tiedCount = self ? scores.filter((s) => s === self.aeoScore).length : 1;

  const competitorShareOfMention = shareOfMentionFrom(analyses, tenant.brandName);
  const top = topRecommendationFrom(analyses, tenant.brandName);

  // 엔진별 분해 — 전체와 **같은 함수**, 같은 모집단으로 계산한다. 규칙을 복제하면 "합계는 맞는데
  // 엔진별 합이 안 맞는" 상태가 조용히 생긴다.
  const engines = [...new Set(allAnalyses.map((a) => a.engine))].sort((a, b) =>
    ENGINE_ORDER.indexOf(a) - ENGINE_ORDER.indexOf(b),
  );
  const byEngine: EngineRanking[] = engines.map((engine) => {
    const scopedForEngine = analyses.filter((a) => a.engine === engine);
    const engineTop = topRecommendationFrom(scopedForEngine, tenant.brandName);
    return {
      engine,
      competitorShareOfMention: shareOfMentionFrom(scopedForEngine, tenant.brandName),
      topRecommendationRate: engineTop.rate,
      mentionCalls: scopedForEngine.length,
      rankedCalls: engineTop.ranked,
    };
  });

  return {
    cohort: { position, tiedCount, totalTenants: peers.length, peers, previousWeekOf: prevCohort.length > 0 ? prevWeek : null },
    competitorShareOfMention,
    mentionScope: useScoped ? 'category-agnostic' : 'all',
    topRecommendationRate: top.rate,
    byEngine,
    promptedSplit: bank ? promptedSplitFrom(allAnalyses, bank.questions) : null,
  };
}

/**
 * 브랜드명 포함 여부로 언급률을 가른다.
 *
 * 기준은 질문의 **카테고리**다(category-agnostic = 이름 없음). 본문에서 상호를 찾는 방식도
 * 생각할 수 있지만, 카테고리는 은행이 이미 강제하는 값이고(enforceAgnosticQuota) 점수가 쓰는
 * 모집단과 정확히 같은 기준이라 화면과 점수가 어긋나지 않는다.
 *
 * 되물은 응답(clarifying)은 답을 내놓지 않은 것이라 분모에서 뺀다 — questionWinLoss의
 * mentionedRate와 같은 규칙이다. 실증 질문은 어느 쪽에도 세지 않는다(점수 모집단 밖 — src/lib/questionScope.ts).
 */
function promptedSplitFrom(
  analyses: QuestionRepeatAnalysis[],
  questions: { questionId: string; category: QuestionCategory; probe?: boolean }[],
): PromptedSplit {
  const categoryOf = new Map(questions.map((q) => [q.questionId, q.category]));
  const probes = probeIdsOf(questions);
  const tally = { named: { answered: 0, mentioned: 0 }, unnamed: { answered: 0, mentioned: 0 } };
  for (const a of analyses) {
    if (probes.has(a.questionId)) continue;
    const category = categoryOf.get(a.questionId);
    if (category === undefined) continue; // 은행에 없는 옛 질문 id — 어느 쪽인지 알 수 없다
    if (a.clarifying) continue;
    const bucket = category === 'category-agnostic' ? tally.unnamed : tally.named;
    bucket.answered += 1;
    if (a.mentioned) bucket.mentioned += 1;
  }
  const rate = (t: { answered: number; mentioned: number }) => (t.answered > 0 ? t.mentioned / t.answered : 0);
  return {
    named: { ...tally.named, rate: rate(tally.named) },
    unnamed: { ...tally.unnamed, rate: rate(tally.unnamed) },
  };
}

/** EEAT 분석 — B5 판정에서 Experience/Expertise/Authoritativeness/Trustworthiness를 집계한다. */
export async function getEeatAnalysis(
  store: CitationSource,
  tenantId: string,
  weekOf: string,
): Promise<EeatAnalysis> {
  // 실증 질문의 응답은 뺀다 — 주간 리포트(pipeline.ts writeWeeklyReport)와 같은 모집단.
  const analyses = await withoutWeekProbes(store, tenantId, weekOf, await store.getQuestionAnalyses(tenantId, weekOf));
  return computeEeatAnalysis(analyses);
}

/**
 * 그 주 판정에서 실증 질문의 응답을 뺀다. 은행은 weekQuestionBank와 같은 순서(그 주 카드 → 질문 id 접두)로 찾고, 못 찾으면
 * 전체를 그대로 쓴다 — 은행을 읽기 전의 동작이다(실증을 덧붙이기 전 주차 · 은행 없는 데모 주차).
 */
async function withoutWeekProbes<T extends { questionId: string }>(
  store: CitationSource,
  tenantId: string,
  weekOf: string,
  analyses: T[],
): Promise<T[]> {
  if (analyses.length === 0) return analyses;
  const history = await store.getScorecardHistory(tenantId, Number.MAX_SAFE_INTEGER);
  const recorded = history.find((card) => card.weekOf === weekOf)?.questionBankVersion;
  const bank = await weekQuestionBank(store, tenantId, analyses, recorded, undefined);
  return bank ? withoutProbes(analyses, bank.questions) : analyses;
}

/**
 * 후보 버전을 차례로 불러, 판정의 질문 id가 하나라도 맞는 첫 은행을 고른다(요청한 버전과 다른 버전이 오면 맞지 않는 것으로 본다).
 *
 * 카드에 적힌 버전만으로는 모자라다 — 배포 환경의 데모 주차는 실측 판정(그때 쓴 v1·v3 은행의 id)과 합성 판정(예시 은행의 id)이
 * 섞여 있고, 합성 주차의 카드에도 실측 은행 버전이 적혀 있다. 실데이터에서는 첫 후보(그 주 카드의 은행)가 맞으므로 결과가 같다.
 * 하나도 맞지 않으면 keepFirst일 때 첫 후보로 받은 은행(예전 동작), 아니면 null.
 */
async function matchingBank(
  store: Pick<ResultStore, 'getQuestionBank'>,
  tenantId: string,
  analyses: { questionId: string }[],
  versions: (string | undefined)[],
  keepFirst: boolean,
): Promise<QuestionBank | null> {
  const ids = new Set(analyses.map((a) => a.questionId));
  let first: QuestionBank | null = null;
  for (const version of [...new Set(versions.filter((v): v is string => Boolean(v)))]) {
    const bank = await store.getQuestionBank(tenantId, version);
    if (!bank) continue;
    first ??= bank;
    if (bank.version === version && (ids.size === 0 || bank.questions.some((q) => ids.has(q.questionId)))) return bank;
  }
  return keepFirst ? first : null;
}

/**
 * 그 주 판정을 나눌 질문 은행 — 인용 출처 집계와 같은 후보 순서(그 주 카드 → 질문 id 접두 → 지금 설정)로, 판정의 질문 id가 맞는
 * 은행만 쓴다. 하나도 맞지 않으면 null(이름 없는/이름 댄 질문을 나누지 않는다). 올린 글 인용 이력(publishedHistory.ts)이 쓴다.
 */
export function weekQuestionBank(
  store: Pick<ResultStore, 'getQuestionBank'>,
  tenantId: string,
  analyses: { questionId: string }[],
  recordedVersion: string | undefined,
  currentVersion: string | undefined,
): Promise<QuestionBank | null> {
  const prefixes = new Set(analyses.map((a) => /^(v\d+)-/.exec(a.questionId ?? '')?.[1]).filter((p): p is string => Boolean(p)));
  return matchingBank(store, tenantId, analyses, [recordedVersion, prefixes.size === 1 ? [...prefixes][0] : undefined, currentVersion], false);
}

/** AI 인용출처 분석 — 소유권을 넘어 출처 유형·엔진 치우침·합의 도메인을 집계한다. */
export interface CitationSourceOptions {
  /** 수집 엔진 하나로 좁혀 본다. rows·mix·qualityRate 전부 그 엔진 응답만으로 낸다. */
  engine?: string | null;
  /** 코호트 경쟁사 소유 도메인 — URL 행의 cohortCompetitor 판정용. */
  competitorDomains?: string[];
  /**
   * 질문 유형으로 좁혀 본다 — unnamed는 브랜드 이름이 없는 질문(containsBrandName=false), named는 이름을 댄 질문.
   * 이름을 댄 질문은 AI가 그 이름으로 찾아가 우리 페이지를 인용하기 쉬워서, 섞어 세면 이름 없는 질문에서는 우리가
   * 없는 출처가 「뒷받침함」으로 숨는다. 실행 항목의 「충족」(src/lib/gapActions.ts)과 같은 기준이다.
   * probe는 실증 질문만 — 실증 응답은 기본 보기와 unnamed에서 빠진다.
   */
  questions?: CitationQuestionScope | null;
  /** 그 주 스코어카드에 질문 은행 버전이 없을 때 쓸 지금 버전(테넌트 설정). */
  currentBankVersion?: string;
}

export async function getCitationSourceAnalysis(
  store: CitationSource,
  tenantId: string,
  weekOf: string,
  options: CitationSourceOptions = {},
): Promise<CitationSourceAnalysis> {
  const engine = options.engine?.trim() || null;
  const all = await store.getQuestionAnalyses(tenantId, weekOf);
  const byEngine = engine ? all.filter((a) => a.engine === engine) : all;
  const scope = options.questions ?? null;

  // 그 주차를 측정한 은행으로 가른다 — 지금 은행으로 가르면 옛 주차의 질문 id가 맞지 않는다(src/lib/bankVersion.ts와 같은 순서:
  // 그 주 카드 → 질문 id 접두 → 지금 설정). 후보 중 판정의 질문 id가 맞는 첫 은행을 쓰고, 하나도 안 맞으면 나누지 않는다.
  // 질문 유형으로 좁히지 않는 보기도 은행을 읽는다 — 이름 없는 질문의 「뒷받침」을 언급 있는 답에서만 세어(supportNeedsMention)
  // 실행 항목 카드(gapActions supportingAll)와 같은 수를 낸다.
  const history = await store.getScorecardHistory(tenantId, Number.MAX_SAFE_INTEGER);
  const prefixes = new Set(all.map((a) => /^(v\d+)-/.exec(a.questionId ?? '')?.[1]).filter((p): p is string => Boolean(p)));
  const bank = await matchingBank(
    store,
    tenantId,
    all,
    [history.find((card) => card.weekOf === weekOf)?.questionBankVersion, prefixes.size === 1 ? [...prefixes][0] : undefined, options.currentBankVersion],
    false,
  );
  const named = new Map((bank?.questions ?? []).map((q) => [q.questionId, q.containsBrandName]));
  const supportNeedsMention = (questionId: string) => named.get(questionId) === false;
  // 실증 질문(실험용으로 덧붙인 이름 없는 질문)은 기본 보기와 「이름 없는 질문」에서 뺀다 — 실행 항목의 「충족」 · 인용 갭이 실험
  // 응답으로 부풀지 않게. 실증 응답의 인용 출처는 'probe' 범위로 따로 본다. 은행을 못 찾으면 거르지 않는다(지금까지의 동작).
  const probes = probeIdsOf(bank?.questions ?? []);
  if (!scope) {
    return analyzeCitationSources(withoutProbes(byEngine, bank?.questions ?? []), { competitorDomains: options.competitorDomains, supportNeedsMention });
  }
  // 은행에 없는 질문은 어느 쪽인지 알 수 없다 — 한쪽으로 몰지 않고 빼고 그 수를 밝힌다.
  const kept = byEngine.filter((a) =>
    scope === 'probe' ? probes.has(a.questionId) : !probes.has(a.questionId) && named.get(a.questionId) === (scope === 'named'),
  );
  const unknown = byEngine.filter((a) => !named.has(a.questionId)).length;
  // 응답이 있는데 하나도 은행에서 찾지 못했으면 이 은행으로는 나눌 수 없다(엔진으로 좁힌 뒤에도 같다).
  const split = bank !== null && !(byEngine.length > 0 && unknown === byEngine.length);
  return {
    ...analyzeCitationSources(split ? kept : [], { competitorDomains: options.competitorDomains, supportNeedsMention }),
    questionScope: { scope, bankVersion: split ? bank.version : null, responses: split ? kept.length : 0, unknown },
  };
}
