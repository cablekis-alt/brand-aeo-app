import type { QuestionSpec } from '../prompts/types.js'
import { isScoredAgnostic } from './questionScope.js'

/**
 * 코호트 시험지 — 같은 코호트의 경쟁사(비교용 브랜드)가 고객 브랜드의 전용 이름 없는 질문까지 받아, 고객과 경쟁사의 이름 없는 질문이
 * 문장까지 같아지게 한다(2026-11-30 결정 · 2단계). 그래야 점수 · 순위가 같은 시험지로 매겨진다.
 *
 * 시험지 서명(examKey)은 코호트 공통 질문 밖의 이름 없는 질문(점수에 세는 것) 문장 집합의 지문이다. 고객 카드는 자기 전용 질문,
 * 경쟁사 카드는 넘겨받은 고객 전용 질문으로 내므로 같은 시험지면 같은 값이다. 전용 질문이 없으면 ''(옛 카드의 「없음」과 같다).
 * 고객 전용 질문이 바뀌면 서명이 달라져, 경쟁사 질문지는 새 판으로 오르고(server/pipeline.ts alignCohortExam), 옛 경쟁사 기록은
 * 이어 쓰지 않는다(cohortBaseline.ts sameMeasureConditions).
 *
 * 서버와 화면이 함께 쓴다 — node 모듈을 쓰지 않는다(지문은 FNV-1a 두 벌).
 */

/** 띄어쓰기 · 대소문자만 다른 문장은 같은 문장이다(server/probeQuestions.ts textKey와 같은 규칙). */
export function textKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, '').toLowerCase()
}

function fnv1a(text: string, seed: number): string {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** 고객 브랜드 자신의 전용 이름 없는 질문 — 공통 질문 · 실증 · 넘겨받은 질문(examFrom)이 아닌, 점수에 세는 이름 없는 질문. */
export function ownUnnamedQuestions(questions: QuestionSpec[]): QuestionSpec[] {
  return questions.filter((q) => isScoredAgnostic(q) && !q.cohortShared && !q.examFrom)
}

/**
 * 이번 측정에서 전용 이름 없는 질문을 뺀 질문 — 코호트 공통 질문 밖의 이름 없는 질문(고객 자기 전용 · 경쟁사가 넘겨받은 것)을 뺀다
 * (2026-11-30 결정: 측정 화면에서 26개를 통째로 켜고 끈다). 공통 질문 · 이름 넣은 질문 · 실증 질문은 그대로다. 공통 질문이 없는
 * 질문지(코호트 공통 질문지를 쓰지 않는 브랜드)는 이름 없는 질문을 모두 잃으므로 빼지 않는다 — ownUnnamedSkippable로 먼저 본다.
 */
export function withoutOwnUnnamed(questions: QuestionSpec[]): QuestionSpec[] {
  if (!ownUnnamedSkippable(questions)) return questions
  return questions.filter((q) => !(isScoredAgnostic(q) && !q.cohortShared))
}

/** 전용 이름 없는 질문을 뺄 수 있는가 — 뺄 질문이 있고, 빼도 공통 질문이 남는다. */
export function ownUnnamedSkippable(questions: QuestionSpec[]): boolean {
  const scored = questions.filter(isScoredAgnostic)
  return scored.some((q) => q.cohortShared) && scored.some((q) => !q.cohortShared)
}

/** 시험지 서명 —공통 질문 밖의 이름 없는 질문(자기 전용 + 넘겨받은 것) 문장 집합의 지문. 없으면 ''. */
export function examKeyOf(questions: QuestionSpec[]): string {
  const keys = [...new Set(questions.filter((q) => isScoredAgnostic(q) && !q.cohortShared).map((q) => textKey(q.text)))].sort()
  if (keys.length === 0) return ''
  const joined = keys.join('\n')
  return `${keys.length}-${fnv1a(joined, 0x811c9dc5)}${fnv1a(joined, 0x01000193)}`
}

/**
 * 경쟁사가 받을 고객 전용 질문 — 같은 코호트 고객 브랜드들의 전용 이름 없는 질문을 모은다(고객 id 순 · 질문지 순, 같은 문장은
 * 한 번). 문장 · 단계 · 주제는 그대로 두고 id · 판은 경쟁사 질문지의 것으로 바꾼다(`${판}-x001`부터).
 */
export function examQuestionsFor(
  clients: { tenantId: string; questions: QuestionSpec[] }[],
  target: { version: string; industry: string; region: string },
): QuestionSpec[] {
  const seen = new Set<string>()
  const picked: { from: string; q: QuestionSpec }[] = []
  for (const client of [...clients].sort((a, b) => a.tenantId.localeCompare(b.tenantId))) {
    for (const q of ownUnnamedQuestions(client.questions)) {
      const key = textKey(q.text)
      if (seen.has(key)) continue
      seen.add(key)
      picked.push({ from: client.tenantId, q })
    }
  }
  return picked.map(({ from, q }, i) => ({
    questionId: `${target.version}-x${String(i + 1).padStart(3, '0')}`,
    text: q.text,
    category: 'category-agnostic' as const,
    ...(q.stage ? { stage: q.stage } : {}),
    ...(q.topic ? { topic: q.topic } : {}),
    industry: target.industry,
    region: target.region,
    containsBrandName: false,
    version: target.version,
    examFrom: from,
  }))
}
