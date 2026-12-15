import { topicParticle } from '../lib/korean.js';
import type { FactGraphNode, PromptMessage, QuestionLanguage } from './types';

/**
 * B9-E — 「고칠 글」 첫 문장 수정안(2026-12-15 결정).
 *
 * AI가 우리 글을 출처로 달았는데 답에 우리 이름이 안 나온 질문들이 있다(질문별 기회의 「이름 붙이기」). 원인은 글의 제목 · 첫 문장에
 * 브랜드가 주어로 서 있지 않아서, AI가 내용만 가져가고 누가 말했는지는 버리는 것이다. 그래서 고치는 곳은 **제목과 첫 문장(1~2문장)뿐**이다 —
 * 본문을 다시 쓰면 이미 출처로 쓰이고 있는 내용을 흔든다.
 *
 * 사실은 지금 글(제목 · 첫 부분)과 팩트 그래프에 있는 것만 쓴다. 숫자 · 가격 · 수상 · 「최고 · 유일 · 1위」를 새로 만들지 않는다.
 */
export interface NameFirstFixRequest {
  brandName: string;
  aliases: string[];
  industry: string;
  region: string;
  page: {
    url: string;
    title: string;
    /** 본문 첫 부분(정적 HTML에서 뽑은 리드 산문). */
    lead: string;
  };
  /** 이 글을 출처로 썼지만 우리 이름은 안 나온 질문들. */
  questions: string[];
  factGraph: FactGraphNode[];
  language?: QuestionLanguage;
}

export interface NameFirstFix {
  title: string;
  lead: string;
  /** 무엇을 왜 바꿨는지 한두 문장. */
  why: string;
}

/** 프롬프트에 싣는 길이 상한 — 리드는 첫 부분만 있으면 된다. */
export const NAME_FIRST_LIMITS = { lead: 1200, questions: 12, facts: 40 } as const;

export function buildNameFirstFixPrompt(req: NameFirstFixRequest): PromptMessage {
  const en = req.language === 'en';
  const facts = req.factGraph
    .slice(0, NAME_FIRST_LIMITS.facts)
    .map((f) => `- ${f.claim}: ${f.value}`)
    .join('\n');
  const questions = req.questions
    .slice(0, NAME_FIRST_LIMITS.questions)
    .map((q) => `- ${q}`)
    .join('\n');

  const system = `당신은 이미 AI 답변의 출처로 쓰이고 있는 글을, AI가 출처와 함께 브랜드 이름까지 말하게 고치는 편집자입니다.

브랜드: ${req.brandName}
다른 표기: ${req.aliases.join(', ') || '없음'}
업종: ${req.industry}
지역: ${req.region}

상황: AI는 아래 질문들에 답하면서 이 글을 출처로 달았지만, 답에 「${req.brandName}」이라는 이름은 쓰지 않았습니다.
글의 제목과 첫 문장에 브랜드가 주어로 서 있지 않아, 내용만 가져가고 누가 말했는지는 버린 것입니다.

할 일: 제목과 첫 문장(1~2문장)만 고쳐 쓰세요. 본문은 고치지 않습니다.

규칙:
1. 첫 문장의 주어는 브랜드 이름입니다(예: "${topicParticle(req.brandName)} …"). 대명사 · "저희" · "이곳"으로 시작하지 않습니다.
2. 제목에도 브랜드 이름을 넣되, 질문에 답하는 말(무엇 · 어디 · 얼마)을 살립니다. 제목은 40자 안팎으로 씁니다.
3. 지금 글이 말하는 내용과 뜻을 바꾸지 않습니다. 지금 제목 · 첫 부분이나 아래 등록된 사실에 없는 숫자 · 가격 · 날짜 · 수상 · 인증을 새로 쓰지 않습니다.
4. "최고", "유일", "1위", "가장" 같은 최상급 · 과장 표현을 쓰지 않습니다.
5. 첫 문장은 위 질문 가운데 하나에 바로 답이 되는 문장이면 좋습니다 — 다만 규칙 3을 어기면서까지 답하지 않습니다.
6. ${en ? 'Write the title, lead and why in English.' : '한국어로 씁니다. 지금 글의 문체(합니다체 · 해요체)를 따릅니다.'}

등록된 사실(팩트 그래프):
${facts || '없음'}

출력은 JSON만 반환합니다(설명 · 마크다운 금지):
{ "title": string, "lead": string, "why": string }
- lead: 고친 첫 문장(1~2문장)
- why: 무엇을 바꿨는지 한두 문장`;

  const user = `글 주소: ${req.page.url}

지금 제목:
${req.page.title || '(제목을 찾지 못함)'}

지금 본문 첫 부분:
"""
${req.page.lead.slice(0, NAME_FIRST_LIMITS.lead)}
"""

이 글을 출처로 썼지만 이름은 안 나온 질문:
${questions}`;

  return { system, user };
}
