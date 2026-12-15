/**
 * 「고칠 글」 — 질문별 기회(src/lib/questionOpportunity.ts)의 「이름 붙이기」 질문을 우리 글 주소별로 묶는다(2026-12-15 결정, 2단계 첫 조각).
 *
 * 「이름 붙이기」는 AI가 우리 글을 출처로 달았는데 답에 우리 이름은 안 나온 질문이다. 새 글이 아니라 **이미 쓰인 그 글**의 제목 ·
 * 첫 문장에 브랜드 이름을 주어로 넣는 것이 할 일이라, 질문이 아니라 글을 단위로 카드를 만든다 — 한 글이 여러 질문의 근거면 카드 하나다.
 *
 * 순수 모듈이다(DOM · node 모듈 없음). 화면과 검증 스크립트가 같은 함수를 쓴다.
 */
import type { OpportunityRow } from './questionOpportunity'

export interface FixTargetQuestion {
  questionId: string
  text: string
  /** 그 질문의 기회 점수. */
  score: number
  /** 그 질문의 답에서 이 글이 출처로 쓰인 횟수. */
  cited: number
}

export interface FixTarget {
  /** 저장 키 — 읽기 좋게 바꾼 주소(scheme · www · utm을 뗀 꼴). 같은 글의 주소 변형이 한 카드로 모인다. */
  key: string
  /** 글을 열고 읽을 원래 주소. */
  url: string
  /** 이 글이 「이름 붙이기」 질문들의 답에서 출처로 쓰인 횟수 합. */
  cited: number
  /** 묶인 질문 가운데 가장 높은 기회 점수. */
  topScore: number
  /** 출처로 많이 쓰인 순, 같으면 점수 순. */
  questions: FixTargetQuestion[]
}

/** 원래 주소가 없던 옛 응답이면 읽기 좋은 꼴 앞에 https://를 붙여 연다. */
function openableUrl(key: string, url: string | undefined): string {
  if (url && /^https?:\/\//i.test(url)) return url
  return `https://${key}`
}

/**
 * 「이름 붙이기」 행만 본다. 카드 순서는 출처로 쓰인 횟수 합이 많은 순 → 가장 높은 기회 점수 순 → 주소 순.
 * 행마다 우리 글은 많이 쓰인 셋까지만 실려 있다(OpportunityRow.ownedCited) — 그 밖의 글은 카드가 되지 않는다.
 */
export function computeFixTargets(rows: readonly OpportunityRow[]): FixTarget[] {
  const byKey = new Map<string, FixTarget>()
  for (const r of rows) {
    if (r.type !== 'add-name') continue
    for (const item of r.ownedCited) {
      let t = byKey.get(item.name)
      if (!t) {
        t = { key: item.name, url: openableUrl(item.name, item.url), cited: 0, topScore: 0, questions: [] }
        byKey.set(item.name, t)
      }
      t.cited += item.count
      t.topScore = Math.max(t.topScore, r.score)
      t.questions.push({ questionId: r.questionId, text: r.text, score: r.score, cited: item.count })
    }
  }
  const out = [...byKey.values()]
  for (const t of out) t.questions.sort((a, b) => b.cited - a.cited || b.score - a.score || a.questionId.localeCompare(b.questionId))
  return out.sort((a, b) => b.cited - a.cited || b.topScore - a.topScore || a.key.localeCompare(b.key))
}
