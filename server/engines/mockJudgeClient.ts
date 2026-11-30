import type { PromptMessage } from '../../src/prompts/types.js';
import type { EngineCallResult, EngineClient } from './types.js';

/**
 * 실제 심판 모델 연동 전, B1/B5/B8 프롬프트가 파이프라인에 올바르게 배선됐는지 검증하기 위한 목 클라이언트.
 * 프롬프트 종류는 각 b*.ts의 시스템 프롬프트 고유 문구로 구분한다 — 실제 모델 교체 시 이 파일은 통째로 버린다.
 * MOCK_REPORT_DELAY_MS를 주면 주간 리포트(B8) 호출만 그만큼 기다리고, 본문 끝에 「(delay=값)」을 붙인다 — 뒤에서 쓰는
 * 리포트가 다음 측정보다 늦게 끝나는 경우를 만들고, 어느 측정의 리포트가 저장됐는지 가린다(scripts/verify-measure-tail.ts).
 * 호출할 때 읽으므로 측정마다 바꿀 수 있다.
 */
export class MockJudgeClient implements EngineClient {
  async call(prompt: PromptMessage): Promise<EngineCallResult> {
    const reportDelay = process.env.MOCK_REPORT_DELAY_MS;
    const isReport = reportDelay !== undefined && prompt.system.includes('주간 리포트를 작성하는 애널리스트');
    const reportDelayMs = Number(reportDelay) || 0;
    if (isReport && reportDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, reportDelayMs));
    const text = this.respond(prompt) + (isReport ? `\n(delay=${reportDelayMs})` : '');
    return { text, citations: [], usedWebSearch: false, tokenUsage: 50, latencyMs: 10 };
  }

  private respond({ system, user }: PromptMessage): string {
    // 실증 · 브랜드 전용 이름 없는 질문(buildProbeQuestionPrompt) — 질문지 생성보다 먼저 본다(같은 설계자 문구를 쓴다).
    if (system.includes('기존 질문지에 덧붙여 따로 측정')) {
      return JSON.stringify(this.buildUnnamedQuestions(user));
    }
    // 코호트 질문지를 쓰는 브랜드의 브랜드 이름 질문(buildBrandQuestionBankPrompt) — 이름 없는 질문은 만들지 않는다.
    if (system.includes('브랜드를 지목하는 질문만')) {
      return JSON.stringify(this.buildBrandOnlyQuestions(system));
    }
    if (system.includes('AEO(Answer Engine Optimization) 리서치 설계자')) {
      return JSON.stringify(this.buildQuestionBank(user));
    }
    if (system.includes('브랜드 언급을 정확히 탐지하는 분석기')) {
      return JSON.stringify(this.buildBrandMention(user));
    }
    if (system.includes('인용/출처를 브랜드 관점에서 분류하는 분석기')) {
      return JSON.stringify({ citations: [] });
    }
    if (system.includes('추천 우선순위')) {
      return JSON.stringify({ hasExplicitRanking: false, ranking: [], topRecommendation: null });
    }
    if (system.includes('사실 주장만을 검증하는 팩트체커')) {
      return JSON.stringify({ claims: [] });
    }
    if (system.includes('측정 질문지의 문장 편집자')) {
      return JSON.stringify(this.rewriteCompetitorQuestion(user));
    }
    return '## 요약\n(mock) 이번 주 데이터 기준 리포트입니다.';
  }

  private buildQuestionBank(user: string) {
    const countMatch = user.match(/질문\s*(\d+)개를 생성/);
    const count = countMatch ? Number(countMatch[1]) : 5;
    return Array.from({ length: count }, (_, i) => ({
      questionId: `mock-${String(i + 1).padStart(3, '0')}`,
      text: `이 업종에서 뭘 골라야 할지 추천해줄 수 있어? (mock ${i + 1})`,
      category: i % 3 === 0 ? 'brand-direct' : 'category-agnostic',
      containsBrandName: i % 3 === 0,
    }));
  }

  /** B1-브랜드 — 「정확히 N개」만큼 브랜드 직접 질문. */
  private buildBrandOnlyQuestions(system: string) {
    const count = Number(/정확히 (\d+)개를 만든다/.exec(system)?.[1] ?? 5);
    return Array.from({ length: count }, (_, i) => ({
      text: `이 브랜드 이용 시간이 어떻게 돼? (mock 브랜드 ${i + 1})`,
      category: 'brand-direct',
      stage: 'decide',
    }));
  }

  /** B1-실증 · 전용 — 「만들 개수」만큼, 앞쪽 「추천형 최소」개는 추천형(consider · recommend). 문장은 묻는 개수 · 순번으로 서로 다르다. */
  private buildUnnamedQuestions(user: string) {
    const count = Number(/^만들 개수: (\d+)$/m.exec(user)?.[1] ?? 5);
    const recommendMin = Number(/^추천형 최소: (\d+)$/m.exec(user)?.[1] ?? 0);
    return Array.from({ length: count }, (_, i) => ({
      text: `이 업종에서 조건에 맞는 곳을 고르려면 어떻게 해? (mock 전용 ${count}-${i + 1})`,
      stage: i < recommendMin ? 'consider' : 'learn',
      topic: '고르는 기준',
      kind: i < recommendMin ? 'recommend' : 'info',
    }));
  }

  /** B1d(경쟁사 바꾼 질문 고쳐 쓰기) — 원래 질문에서 빼는 경쟁사 이름을 넣는 경쟁사 이름으로 바꾼다. */
  private rewriteCompetitorQuestion(user: string) {
    let text = /^원래 질문: (.*)$/m.exec(user)?.[1] ?? '';
    for (const m of user.matchAll(/^빼는 경쟁사: (.+?)(?: \(별칭: (.+?)\))? → 넣는 경쟁사: (.+)$/gm)) {
      const [, from, aliases, to] = m;
      for (const name of [from!, ...(aliases ? aliases.split(', ') : [])].sort((a, b) => b.length - a.length)) {
        text = text.split(name).join(to!);
      }
    }
    return { text, topic: '경쟁사 비교 (mock)' };
  }

  private buildBrandMention(responseText: string) {
    const mentioned = responseText.includes('뷰성형외과');
    return {
      targetBrand: {
        mentioned,
        mentionCount: mentioned ? 1 : 0,
        mentions: mentioned
          ? [{ mentionOrder: 1, sentence: responseText.slice(0, 40), sentiment: 'positive', matchedAlias: '뷰성형외과' }]
          : [],
      },
      competitorMentions: mentioned
        ? [{ name: '강남성형A', mentionCount: 1, mentions: [{ mentionOrder: 2, sentence: responseText.slice(0, 40), sentiment: 'neutral' }] }]
        : [],
    };
  }
}
