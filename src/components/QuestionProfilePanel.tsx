import { useEffect, useState } from 'react'
import {
  loadQuestionProfile,
  planQuestionRegenerate,
  saveQuestionProfile,
  saveQuestionRegenerate,
  type QuestionProfileState,
  type RegeneratePlan,
} from '../lib/api'
import { questionProfilePreset, splitProfileList } from '../lib/questionProfilePresets'
import type { QuestionProfile } from '../prompts/types'

/**
 * 기본 정보 서랍의 「질문 설계」 칸(server/questionProfileEditor.ts).
 *
 * 1. 설계 정보(질문하는 사람 · 핵심 주제 · 답이 될 조건 · 빼는 주제)를 고친다 — 질문지는 그대로, 다음에 질문을 새로 만들 때부터 쓴다.
 * 2. 지금 질문지의 전용 이름 없는 질문을 핵심 주제 · 빼는 주제 표시와 함께 보이고, 고른 질문만 지금 설계 정보로 다시 만든다.
 *    새 문장은 AI가 만들어 매번 달라서 서버가 미리보기를 들고 있고, 저장은 그 열쇠로만 한다. 저장하면 질문지 판이 오른다.
 * 공통 질문(비교 그룹이 함께 받는 시험지) · 이름 넣은 질문은 여기서 바꾸지 않는다.
 */

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ok'; value: QuestionProfileState }
type Form = { audience: string; focus: string; conditions: string; excluded: string }

const formOf = (p: QuestionProfile | null): Form => ({
  audience: p?.audience ?? '',
  focus: (p?.focusTopics ?? []).join(', '),
  conditions: (p?.answerConditions ?? []).join(', '),
  excluded: (p?.excludedTopics ?? []).join(', '),
})

function profileOf(f: Form): QuestionProfile | null {
  const p: QuestionProfile = {
    ...(f.audience.trim() ? { audience: f.audience.trim() } : {}),
    ...(splitProfileList(f.focus).length ? { focusTopics: splitProfileList(f.focus) } : {}),
    ...(splitProfileList(f.conditions).length ? { answerConditions: splitProfileList(f.conditions) } : {}),
    ...(splitProfileList(f.excluded).length ? { excludedTopics: splitProfileList(f.excluded) } : {}),
  }
  return Object.keys(p).length ? p : null
}

const STAGE_LABEL: Record<string, string> = { learn: '탐색', consider: '비교 · 추천', decide: '결정' }

export default function QuestionProfilePanel({
  tenantId,
  industry,
  onSaved,
  onDirtyChange,
  onBusyChange,
}: {
  tenantId: string
  industry: string
  onSaved: () => void
  onDirtyChange?: (dirty: boolean) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [form, setForm] = useState<Form | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [plan, setPlan] = useState<RegeneratePlan | null>(null)
  const [busy, setBusy] = useState<'profile' | 'plan' | 'regen' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    loadQuestionProfile(tenantId).then(
      (value) => {
        if (!alive) return
        setLoad({ status: 'ok', value })
        setForm(formOf(value.profile))
        setPicked([])
        setPlan(null)
      },
      (err: unknown) => {
        console.error('[QuestionProfilePanel] 질문 설계를 불러오지 못했습니다', err)
        if (alive) setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) })
      },
    )
    return () => {
      alive = false
    }
  }, [tenantId, reload])

  const s = load.status === 'ok' ? load.value : null
  const f = form ?? formOf(null)
  // 저장된 값도 같은 칸 모양을 거쳐 비교한다 — 저장 파일의 키 순서 · 낱말 공백이 달라도 바뀐 것이 아니다.
  const dirty = Boolean(s && JSON.stringify(profileOf(f)) !== JSON.stringify(profileOf(formOf(s.profile))))
  const preset = questionProfilePreset(industry)
  const locked = !s?.editable || s.measuring

  useEffect(() => {
    onDirtyChange?.(dirty || plan !== null)
  }, [dirty, plan, onDirtyChange])
  useEffect(() => {
    onBusyChange?.(busy !== null)
  }, [busy, onBusyChange])

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...f, [key]: e.target.value })

  async function saveProfile() {
    setBusy('profile')
    setError(null)
    setMsg(null)
    try {
      await saveQuestionProfile(tenantId, profileOf(f))
      setMsg('설계 정보를 저장했어요. 지금 질문지는 그대로이고, 아래에서 고른 질문을 다시 만들거나 다음에 질문지를 새로 만들 때부터 써요.')
      setReload((n) => n + 1)
      onSaved()
    } catch (err) {
      console.error('[QuestionProfilePanel] 설계 정보를 저장하지 못했습니다', err)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  async function makePlan() {
    setBusy('plan')
    setError(null)
    setMsg(null)
    try {
      setPlan(await planQuestionRegenerate(tenantId, picked))
    } catch (err) {
      console.error('[QuestionProfilePanel] 새 질문을 만들지 못했습니다', err)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  async function savePlan() {
    if (!plan) return
    setBusy('regen')
    setError(null)
    try {
      const r = await saveQuestionRegenerate(tenantId, plan.key)
      setMsg(`질문 ${r.replaced}개를 바꿔 질문지 ${r.questionBankVersion}로 저장했어요. 다음 측정은 「경쟁사도 함께 측정」으로 해 주세요 — 비교 그룹도 같은 질문을 받아요.`)
      setPlan(null)
      setReload((n) => n + 1)
      onSaved()
    } catch (err) {
      console.error('[QuestionProfilePanel] 새 질문을 저장하지 못했습니다', err)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  return (
    <section className="od qp" aria-labelledby="qp-title">
      <h3 id="qp-title" className="od-title">
        질문 설계
      </h3>
      <p className="od-lead">
        전용 질문과 이름 넣은 질문을 이 방향으로 만듭니다. 비교 그룹이 함께 받는 공통 질문에는 쓰지 않아요. 목록 칸은 쉼표로 나눠 적으세요.
      </p>
      {load.status === 'loading' && <p className="muted">불러오는 중…</p>}
      {load.status === 'error' && (
        <p className="error" role="alert">
          {load.message}
        </p>
      )}
      {s && !s.editable && <p className="ce-alert warn">{s.reason}</p>}
      {s && (
        <>
          <fieldset className="ce-fieldset qp-form" disabled={busy !== null || locked}>
            <legend className="sr-only">질문 설계 정보</legend>
            <label className="qp-field">
              <span>질문하는 사람</span>
              <input value={f.audience} onChange={set('audience')} placeholder={preset.audience} maxLength={120} />
            </label>
            <label className="qp-field">
              <span>핵심 주제 (최대 8개)</span>
              <input value={f.focus} onChange={set('focus')} placeholder={preset.focusTopics} />
            </label>
            <label className="qp-field">
              <span>답이 될 조건 — 이 브랜드가 실제로 갖춘 것만</span>
              <input value={f.conditions} onChange={set('conditions')} placeholder={preset.answerConditions} />
            </label>
            <label className="qp-field">
              <span>빼는 주제</span>
              <input value={f.excluded} onChange={set('excluded')} placeholder={preset.excludedTopics} />
            </label>
            <div className="qp-actions">
              <button type="button" className="btn primary" onClick={saveProfile} disabled={!dirty || busy !== null}>
                {busy === 'profile' ? '저장 중…' : '설계 정보 저장'}
              </button>
              {dirty && <span className="hint">저장하지 않은 바뀐 내용이 있어요.</span>}
            </div>
          </fieldset>

          <div className="qp-own">
            <h4 className="qp-own-title">
              전용 질문 {s.own.length}개 <span className="muted">· 질문지 {s.bankVersion}</span>
              {s.profile?.focusTopics?.length ? (
                <span className={s.focusCount >= s.focusMin ? 'qp-count ok' : 'qp-count low'}>
                  핵심 주제 {s.focusCount}/{s.own.length} (기준 {s.focusMin} 이상)
                </span>
              ) : null}
            </h4>
            {!s.bankReady ? (
              <p className="hint">아직 질문지가 없어요 — 첫 측정 때 지금 설계 정보로 만들어요.</p>
            ) : s.own.length === 0 ? (
              <p className="hint">이 브랜드는 전용 이름 없는 질문을 쓰지 않아요.</p>
            ) : (
              <>
                <ul className="qp-list">
                  {s.own.map((q) => (
                    <li key={q.questionId} className={q.excluded ? 'qp-bad' : undefined}>
                      <label>
                        <input
                          type="checkbox"
                          checked={picked.includes(q.questionId)}
                          onChange={() => toggle(q.questionId)}
                          disabled={busy !== null || locked || plan !== null}
                        />
                        <span className="qp-text">{q.text}</span>
                      </label>
                      <span className="qp-tags">
                        {q.focus && <span className="od-tag qp-tag-focus">핵심 주제</span>}
                        {q.excluded && <span className="od-tag qp-tag-bad">빼는 주제: {q.excluded}</span>}
                        {q.topic && <span className="od-tag">{q.topic}</span>}
                        {q.stage && <span className="od-tag">{STAGE_LABEL[q.stage] ?? q.stage}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
                {!plan && (
                  <div className="qp-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={makePlan}
                      disabled={picked.length === 0 || dirty || busy !== null || locked}
                    >
                      {busy === 'plan' ? '새 질문 만드는 중… (30초쯤)' : `고른 질문 ${picked.length}개 다시 만들기`}
                    </button>
                    {dirty && <span className="hint">설계 정보를 먼저 저장하세요 — 저장한 설계 정보로 만들어요.</span>}
                  </div>
                )}
              </>
            )}
          </div>

          {plan && (
            <div className="qp-plan" role="region" aria-label="다시 만든 질문 미리보기">
              <h4 className="qp-own-title">
                바꿀 질문 {plan.replacements.length}개 · 질문지 {plan.bankVersion} → {plan.nextVersion}
              </h4>
              <ol className="qp-swap">
                {plan.replacements.map((r) => (
                  <li key={r.questionId}>
                    <p className="qp-from">{r.from}</p>
                    <p className="qp-to">
                      → {r.to.text}
                      {r.to.focus && <span className="od-tag qp-tag-focus">핵심 주제</span>}
                    </p>
                  </li>
                ))}
              </ol>
              {plan.notes.map((n) => (
                <p key={n} className="hint">
                  {n}
                </p>
              ))}
              <div className="qp-actions">
                <button type="button" className="btn" onClick={() => setPlan(null)} disabled={busy !== null}>
                  취소
                </button>
                <button type="button" className="btn" onClick={makePlan} disabled={busy !== null}>
                  {busy === 'plan' ? '다시 만드는 중…' : '한 번 더 만들기'}
                </button>
                <button type="button" className="btn primary" onClick={savePlan} disabled={busy !== null || locked}>
                  {busy === 'regen' ? '저장 중…' : '이대로 저장'}
                </button>
              </div>
            </div>
          )}
          {s.measuring && <p className="ce-alert">측정이 진행 중이에요. 끝난 뒤에 저장할 수 있어요.</p>}
          {msg && <p className="hint qp-msg">{msg}</p>}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  )
}
