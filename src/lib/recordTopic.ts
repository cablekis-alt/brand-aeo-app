import type { TopicSnapshot } from './api'
import { extraTopicSnapshot, type ExtraArticle } from './extraArticles'
import { topicSnapshotFor } from './gapActions'
import { writerArticle, type WriterPlan, type WriterPlanArticle } from './probePlan'
import type { QuestionBank } from './types'

/**
 * 「올렸어요」 기록의 질문 스냅샷 · 적지 않는 까닭 · 배정 글 가르기 — 콘텐츠 보관함 · 질문 은행 · 콘텐츠 생성 글 목록 · 주소 한꺼번에 등록이 함께 쓴다.
 * 콘텐츠 생성(실행 계획)도 불러오므로 발행 현황 · 앱 밖 글 모듈(publishStatus · externalPosts)을 불러오지 않는다(verify-external-posts 정적 검사).
 * 2026-12-15 contentLibraryOrder.ts에서 떼어 냈다 — 그 파일이 같은 이름으로 다시 내보낸다.
 */

type TopicDef = Pick<ExtraArticle, 'id' | 'bankVersion' | 'questionIds' | 'questionTexts'>

/**
 * 배정 글의 기록에 싣는 질문 스냅샷 — 추가 글 정의가 있으면 그 정의의 판 · 문장, 없으면(판 미확인 — 질문 은행에서 만든 글) 배정 파일의
 * 판 · 문장. 작성자 기록(src/lib/postRegistration.ts writerRecordInput — CLI · 주소 한꺼번에 등록)과 보관함 「올렸어요」가 이 한 식을 쓴다.
 */
export function writerTopicSnapshot(article: WriterPlanArticle, plan: WriterPlan, extras: readonly TopicDef[]): TopicSnapshot {
  const def = extras.find((x) => x.id === article.id)
  return def ? extraTopicSnapshot(def) : { bankVersion: plan.bankVersion, questionIds: [...article.questionIds], questionTexts: [...article.questionTexts] }
}

/**
 * 배정 글(assignedArticle — 배정 판으로 만든 글 · 판 미확인 글)이면 작성자 기록과 같은 스냅샷(writerTopicSnapshot), 아니면(배정에 없음 · 다른
 * 판으로 만든 글 · 배정이나 추가 글 목록이 없음) null. 보관함 「올렸어요」(libraryRecordTopic) · 질문 은행 「올렸어요」
 * (src/pages/QuestionBank.tsx — null이면 지금처럼 질문 은행 판)가 이 식으로 배정 글을 가른다.
 */
export function assignedTopicSnapshot(plan: WriterPlan | null, extras: readonly TopicDef[] | null, articleId: string): TopicSnapshot | null {
  if (!plan || !extras) return null
  const assigned = assignedArticle(plan, new Map(extras.map((e) => [e.id, e])), articleId)
  return assigned ? writerTopicSnapshot(assigned.article, plan, extras) : null
}

/**
 * 보관함 「올렸어요」가 기록에 싣는 질문 스냅샷 — 배정 글(작성자 칸의 초안)은 주소 한꺼번에 등록 · CLI가 같은 글에 적는 작성자 기록과 같은
 * 스냅샷(assignedTopicSnapshot — 추가 글 정의의 판 · 문장, 정의가 없으면(판 미확인) 배정 파일의 판 · 문장). 질문 은행 판을 실으면 같은 글이
 * 적은 길에 따라 발행 현황 · 보관함 칸에서 올림 · 미확인 · 배정 밖으로 갈라진다. 그 밖에는 추가 글 정의가 있으면 그 정의의 판 · 문장(콘텐츠
 * 생성 recordInputOf와 같다 — 다른 판으로 만든 글도), 없으면 지금처럼 질문 은행으로 본다(topicSnapshotFor — 은행이 초안보다 나중이면 판
 * 없음). 추가 글 목록을 읽지 못했거나(null) 배정이 없거나 읽지 못했으면(null — 작성자 칸이 없다) · 초안이 없는 기록(주소만 남은 기록)이면
 * 배정 글로 가르지 않는다.
 */
export function libraryRecordTopic(
  articleId: string,
  extras: readonly TopicDef[] | null,
  bank: QuestionBank | null,
  draftGeneratedAt: string | undefined,
  plan: WriterPlan | null,
): TopicSnapshot | undefined {
  const assigned = draftGeneratedAt ? assignedTopicSnapshot(plan, extras, articleId) : null
  if (assigned) return assigned
  const def = extras?.find((e) => e.id === articleId)
  return def ? extraTopicSnapshot(def) : topicSnapshotFor(articleId, bank, draftGeneratedAt)
}

/**
 * 보관함 · 질문 은행 「올렸어요」가 초안 있는 글을 적지 않는 까닭 — 질문 글(topic:)이 배정 글인지 · 어느 판인지 가를 수 없으면 어느 스냅샷을
 * 실을지 몰라 적지 않는다(주소 한꺼번에 등록 src/lib/postRegistration.ts writerUnknownOf와 같이 짐작하지 않는다). 배정 파일을 읽지
 * 못했으면(깨짐 · 읽기 실패) 모든 질문 글, 배정 글 id인데 추가 글 목록을 읽지 못했으면(null) 그 글. 배정에 없는 글 · 배정 파일이 없는
 * 브랜드는 지금처럼 적는다. 적어도 되면 null.
 */
export function recordBlockedReason(
  articleId: string,
  plan: WriterPlan | null,
  planUnreadable: boolean,
  extras: readonly unknown[] | null,
): string | null {
  if (!articleId.startsWith('topic:')) return null
  if (planUnreadable) return '작성자 배정 파일(probe-plan.json)을 읽지 못해 누구 글인지 확인하지 못했습니다 — 적지 않았습니다.'
  if (writerArticle(plan, articleId) && !extras) return '추가 글 목록을 읽지 못해 이 글의 질문지 판을 확인하지 못했습니다 — 적지 않았습니다.'
  return null
}

export interface AssignedArticle {
  article: WriterPlanArticle
  /** 판 미확인 — 추가 글 정의가 없어(질문 은행 화면에서 만든 글) 어느 질문지 판으로 썼는지 모른다. */
  bankUnknown: boolean
}

/**
 * 이 글의 배정 — 글 id가 배정에 있고, 그 추가 글을 배정 판으로 만들었거나(판을 앎) 추가 글 정의가 없을 때(판 미확인). 다른 판으로 만든 추가
 * 글 · 배정에 없는 글이면 null.
 */
export function assignedArticle(
  plan: WriterPlan | null,
  defs: ReadonlyMap<string, Pick<ExtraArticle, 'bankVersion'>>,
  articleId: string,
): AssignedArticle | null {
  const article = writerArticle(plan, articleId)
  if (!plan || !article) return null
  const def = defs.get(articleId)
  if (!def) return { article, bankUnknown: true }
  return def.bankVersion === plan.bankVersion ? { article, bankUnknown: false } : null
}
