/**
 * 질문 설계 정보(questionProfile) 검사 — AI 없이.
 *
 *   1) normalizeQuestionProfile: 공백 · 빈 칸 · 같은 낱말 빼기, 개수 · 길이 자르기, 남는 것 없으면 undefined.
 *   2) normalizeTenantDraft: 설계 정보를 그대로 담고, 빈 설계 정보는 적지 않음.
 *   3) 프롬프트: 설계 정보가 없으면 「질문 설계 정보」 줄이 없음(예전과 같음), 있으면 전용 · 이름 넣은 질문 프롬프트에만 들어가고
 *      공통 질문 프롬프트에는 없음. 질문하는 사람이 화자를 바꿈.
 *   4) 영어 문체: 의료 업종은 예전 문구, 그 밖 업종은 환자로 묻지 않음, 질문하는 사람이 있으면 그것.
 *   5) coversFocus · excludedTopicIn · focusQuota · conditionQuota.
 *   6) generateBrandUnnamedQuestions(정해진 답): 빼는 주제 후보를 버리고, 넘치면 핵심 주제를 먼저 남김, 프롬프트에 하한이 들어감.
 *
 *   npx tsx scripts/verify-question-profile.ts
 */
const checks: [string, boolean, string | undefined][] = [];
const ok = (label: string, cond: boolean, detail?: string) => checks.push([label, cond, detail]);

const {
  normalizeQuestionProfile,
  buildProbeQuestionPrompt,
  buildBrandQuestionBankPrompt,
  buildCohortQuestionBankPrompt,
  englishAsker,
  coversFocus,
  excludedTopicIn,
  focusQuota,
  conditionQuota,
} = await import('../src/prompts/b1-question-bank');
const { generateBrandUnnamedQuestions, limitWithFocus } = await import('../server/probeQuestions');
const { normalizeTenantDraft } = await import('../server/tenantRegistry');
type PromptMessage = import('../src/prompts/types').PromptMessage;

// ── 1. 정리 ────────────────────────────────────────────────────────────────
{
  const p = normalizeQuestionProfile({
    audience: '  가상 해외 환자와   보호자 ',
    focusTopics: ['암 치료', ' 암 치료 ', '', '로봇수술', 3, '가'.repeat(60), 'a', 'b', 'c', 'd', 'e', 'f'],
    answerConditions: ['가상시', '러시아어 통역'],
    excludedTopics: [],
  });
  ok('정리: 질문하는 사람 공백 접기', p?.audience === '가상 해외 환자와 보호자', p?.audience);
  ok('정리: 같은 낱말 · 빈 칸 · 문자열 아닌 값 빼기, 8개까지', p?.focusTopics?.length === 8 && p.focusTopics[0] === '암 치료' && p.focusTopics[1] === '로봇수술', JSON.stringify(p?.focusTopics));
  ok('정리: 낱말은 40자까지', p?.focusTopics?.[2]?.length === 40);
  ok('정리: 빈 목록은 적지 않음', p !== undefined && !('excludedTopics' in p));
  ok('정리: 남는 것 없으면 undefined', normalizeQuestionProfile({ audience: ' ', focusTopics: [' '] }) === undefined && normalizeQuestionProfile(null) === undefined);
}

// ── 2. 등록 초안 ───────────────────────────────────────────────────────────
{
  const draft = { tenantId: 'fake-hospital', brandName: '가상병원', industry: '상급종합병원', region: '국내', ownedDomains: ['fake.example'] };
  const withProfile = normalizeTenantDraft({ ...draft, questionProfile: { focusTopics: ['암 치료'], excludedTopics: ['난임'] } });
  ok('등록: 설계 정보를 담음', JSON.stringify(withProfile.questionProfile) === JSON.stringify({ focusTopics: ['암 치료'], excludedTopics: ['난임'] }));
  const empty = normalizeTenantDraft({ ...draft, questionProfile: { focusTopics: [] } });
  ok('등록: 빈 설계 정보는 적지 않음', !('questionProfile' in empty));
  ok('등록: 설계 정보 없는 초안은 지금과 같음', !('questionProfile' in normalizeTenantDraft(draft)));
}

// ── 3. 프롬프트 ────────────────────────────────────────────────────────────
const profile = {
  audience: '가상시로 치료받으러 오는 해외 환자와 보호자',
  focusTopics: ['암 치료', '로봇수술'],
  answerConditions: ['가상시', '러시아어 통역'],
  excludedTopics: ['난임'],
};
const probeBase = { industry: '상급종합병원', region: '국내', marketScope: 'national' as const, bannedNames: ['가상병원'], existingTexts: [], count: 10, recommendMin: 4 };
{
  const plain = buildProbeQuestionPrompt(probeBase);
  ok('프롬프트: 설계 정보 없으면 「질문 설계 정보」 없음', !plain.user.includes('질문 설계 정보') && !plain.system.includes('질문 설계 정보'));
  ok('프롬프트: 설계 정보 없으면 화자는 시장 범위 기본값', plain.system.includes('전국의 소비자'));

  const withP = buildProbeQuestionPrompt({ ...probeBase, profile, facts: ['로봇수술기: 다빈치 SP 도입'], focusMin: 7, conditionMin: 3 });
  ok('프롬프트(전용): 핵심 주제 하한', withP.user.includes('최소 7개는 핵심 주제') && withP.user.includes('암 치료, 로봇수술'));
  ok('프롬프트(전용): 답이 될 조건 하한', withP.user.includes('최소 3개는 이 조건') && withP.user.includes('러시아어 통역'));
  ok('프롬프트(전용): 빼는 주제', withP.user.includes('빼는 주제: 난임'));
  ok('프롬프트(전용): 참고 사실', withP.user.includes('다빈치 SP 도입'));
  ok('프롬프트(전용): 질문하는 사람이 화자를 바꿈', withP.system.includes('가상시로 치료받으러 오는 해외 환자와 보호자') && !withP.system.includes('전국의 소비자'));
  ok('프롬프트(전용): 주제 규칙이 핵심 주제 위주', withP.system.includes('핵심 주제를 위주로'));

  const brand = buildBrandQuestionBankPrompt({ industry: '상급종합병원', region: '국내', brandName: '가상병원', competitorNames: ['가상대병원'], count: 14, version: 'v9', profile });
  ok('프롬프트(이름 넣은): 핵심 주제 위주 · 하한 없음', brand.user.includes('핵심 주제를 위주로') && !brand.user.includes('최소 '));
  const brandPlain = buildBrandQuestionBankPrompt({ industry: '상급종합병원', region: '국내', brandName: '가상병원', competitorNames: [], count: 14, version: 'v9' });
  ok('프롬프트(이름 넣은): 설계 정보 없으면 예전과 같음', !brandPlain.user.includes('질문 설계 정보'));

  const cohort = buildCohortQuestionBankPrompt({ industry: '상급종합병원', region: '국내', excludedNames: [], count: 22, learnMin: 8, version: 'c1', marketScope: 'national' });
  ok('프롬프트(공통): 설계 정보 자리 없음', !cohort.user.includes('질문 설계 정보'));
}

// ── 4. 영어 문체 ───────────────────────────────────────────────────────────
{
  ok('영어: 의료 업종은 예전 문구', englishAsker('성형외과') === '한국에서 시술·수술을 알아보는 외국인 환자' && englishAsker('상급종합병원').includes('환자'));
  ok('영어: 의료 아닌 업종은 환자로 묻지 않음', !englishAsker('통신대리점').includes('환자') && englishAsker('통신대리점').includes('통신대리점'));
  ok('영어: 질문하는 사람이 있으면 그것', englishAsker('통신대리점', 'Expats in Seoul') === 'Expats in Seoul');
  const en = buildProbeQuestionPrompt({ ...probeBase, industry: '관광숙박', language: 'en' });
  ok('영어: 프롬프트 문체 줄이 업종 화자', en.system.includes('관광숙박 서비스를 알아보는 외국인') && !en.system.includes('시술·수술'));
}

// ── 5. 판별 · 하한 ─────────────────────────────────────────────────────────
{
  ok('판별: 주제 이름으로 핵심 주제', coversFocus({ text: 'Which hospitals are good?', topic: '암 치료' }, profile));
  ok('판별: 문장 낱말로 핵심 주제(띄어쓰기 무시)', coversFocus({ text: '가상시 로봇 수술 잘하는 곳', topic: '수술' }, profile));
  ok('판별: 핵심 주제 아님', !coversFocus({ text: '건강검진 비용', topic: '검진 비용' }, profile));
  ok('판별: 핵심 주제가 없으면 늘 아님', !coversFocus({ text: '암 치료', topic: '암 치료' }, undefined));
  ok('판별: 빼는 주제', excludedTopicIn({ text: '난임 치료 잘하는 곳', topic: '난임' }, profile) === '난임' && excludedTopicIn({ text: '암 치료' }, profile) === null);
  ok('하한: 핵심 주제 70%(26 → 19)', focusQuota(26, profile) === 19 && focusQuota(26, undefined) === 0);
  ok('하한: 답이 될 조건 30%이되 추천형 하한까지(26, 10 → 8 · 26, 5 → 5)', conditionQuota(26, 10, profile) === 8 && conditionQuota(26, 5, profile) === 5 && conditionQuota(26, 10, undefined) === 0);
}

// ── 6. 생성 ────────────────────────────────────────────────────────────────
{
  const row = (text: string, topic: string, kind: 'recommend' | 'info' = 'info') => ({ text, stage: kind === 'recommend' ? 'consider' : 'learn', topic, kind });
  const prompts: PromptMessage[] = [];
  const answer = [
    row('가상시 난임 시술 잘하는 병원', '난임', 'recommend'), // 빼는 주제 → 버림
    row('외국인 피부과 추천해줘', '피부', 'recommend'), // 핵심 아님(추천형)
    row('외국인 안과 진료 절차', '안과'), // 핵심 아님
    row('가상시 암 수술 잘하는 병원', '암 치료', 'recommend'),
    row('로봇수술 회복 기간', '로봇수술'),
    row('암 치료 세컨드 오피니언 절차', '암 치료'),
    row('외국인 건강검진 비용', '검진'), // 핵심 아님
  ];
  const got = await generateBrandUnnamedQuestions({
    industry: '상급종합병원',
    region: '국내',
    banned: ['가상병원'],
    cohortTexts: [],
    version: 'v9',
    count: 4,
    recommendMin: 1,
    profile,
    facts: ['국제의료센터: 러시아어 · 몽골어 상담'],
    call: async (p) => {
      prompts.push(p);
      return JSON.stringify(answer);
    },
  });
  const texts = got.map((q) => q.text);
  ok('생성: 빼는 주제 후보는 버림', !texts.some((t) => t.includes('난임')), texts.join(' / '));
  ok('생성: 넘치면 핵심 주제를 먼저 남김(4개 중 3개 핵심 = 하한 3)', got.length === 4 && got.filter((q) => coversFocus(q, profile)).length >= 3, texts.join(' / '));
  ok('생성: 한 번 물음', prompts.length === 1);
  ok('생성: 프롬프트에 핵심 주제 하한 · 조건 하한 · 사실', prompts[0]!.user.includes('최소 3개는 핵심 주제') && prompts[0]!.user.includes('최소 1개는 이 조건') && prompts[0]!.user.includes('러시아어 · 몽골어 상담'));

  const plainPrompts: PromptMessage[] = [];
  await generateBrandUnnamedQuestions({
    industry: '상급종합병원',
    region: '국내',
    banned: [],
    cohortTexts: [],
    version: 'v9',
    count: 2,
    recommendMin: 0,
    call: async (p) => {
      plainPrompts.push(p);
      return JSON.stringify([row('질문 하나', '주제'), row('질문 둘', '주제')]);
    },
  });
  ok('생성: 설계 정보 없으면 프롬프트에 설계 정보 없음', !plainPrompts[0]!.user.includes('질문 설계 정보'));

  const pick = limitWithFocus(
    [row('a', '기타', 'recommend'), row('b', '기타'), row('c 암 치료', '암 치료'), row('d', '기타')] as never,
    2,
    1,
    1,
    (c) => coversFocus(c, profile),
  );
  ok('남기기: 추천형 하한 → 핵심 주제 하한 순서, 원래 순서 유지', pick.map((c) => c.text).join(',') === 'a,c 암 치료', pick.map((c) => c.text).join(','));
}

// ── 7. 등록 화면 도우미 · 추천(2단계) ─────────────────────────────────────
{
  const { questionProfilePreset, splitProfileList } = await import('../src/lib/questionProfilePresets');
  ok('프리셋: 의료 업종은 의료 예시', questionProfilePreset('상급종합병원').focusTopics.includes('암 치료'));
  ok('프리셋: 통신 업종은 통신 예시', questionProfilePreset('통신대리점').focusTopics.includes('당일 설치'));
  ok('프리셋: 모르는 업종은 일반 예시', questionProfilePreset('가상업종').focusTopics.includes('주력 서비스'));
  ok('프리셋: 예시는 「예:」로 시작(값이 아니라 안내)', Object.values(questionProfilePreset('상급종합병원')).every((v) => v.startsWith('예:')));
  ok('나누기: 쉼표 · 전각 쉼표 · 줄바꿈, 빈 칸 · 같은 낱말 빼기', JSON.stringify(splitProfileList(' 암 치료,로봇수술，\n암 치료, ,정밀검진 ')) === JSON.stringify(['암 치료', '로봇수술', '정밀검진']));
  ok('나누기: 빈 칸은 빈 목록', splitProfileList('  ').length === 0);

  const key = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  const { inferQuestionProfile } = await import('../server/brandInference');
  const none = await inferQuestionProfile({ brandName: '가상병원', industry: '상급종합병원', region: '국내', marketScope: 'national' });
  ok('추천: 키가 없으면 빈 값(질문은 예전처럼)', none === undefined);
  if (key === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = key;
}

let failed = 0;
for (const [label, cond, detail] of checks) {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`);
  if (!cond) failed += 1;
}
if (failed > 0) {
  console.error(`\n${failed}건 실패`);
  process.exit(1);
}
console.log(`\n모두 통과 (${checks.length}건)`);
