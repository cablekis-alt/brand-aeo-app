import { lookup } from 'node:dns/promises';
import { GeminiEngineClient } from './engines/geminiEngineClient.js';
import { GeminiJudgeClient } from './engines/geminiJudgeClient.js';
import { OpenAiEngineClient } from './engines/openaiEngineClient.js';
import type { EngineClient } from './engines/types.js';
import { OpenAiJudgeClient } from './engines/openaiJudgeClient.js';
import { parseJsonLoose } from './jsonParse.js';
import { MARKET_SCOPES, type MarketScope, type QuestionProfile } from '../src/prompts/types.js';
import { normalizeQuestionProfile } from '../src/prompts/b1-question-bank.js';
import type { CompetitorReach, InferMarket } from '../src/lib/brandMarket.js';

// 한국 도로명/지번 주소 패턴 (온보딩 폼의 것과 동일) — 그라운딩 응답에서 주소만 검증·추출.
const KR_ADDRESS =
  /((?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청?[남북]?|충[남북]|전라?[남북]?|전[남북]|경상?[남북]?|경[남북]|제주)[가-힣]*(?:특별자치[시도]|특별[시도]|광역시|도)?\s?[가-힣]+(?:시|군|구)\s?[가-힣0-9]+(?:로|길)\s?\d+[-\d]*)/;

export interface InferredBrandFields {
  industry: string;
  region: string;
  address: string;
}

const EMPTY: InferredBrandFields = { industry: '', region: '', address: '' };

/**
 * 온보딩 보조 — 수집된 페이지 텍스트에서 업종·지역·주소를 Gemini로 추론한다.
 * GEMINI_API_KEY가 없거나 실패하면 빈 값으로 강등한다(사용자가 직접 입력).
 */
export async function inferBrandFields(pageText: string, brandName = '', market: InferMarket = 'kr'): Promise<InferredBrandFields> {
  const text = pageText.trim();
  if (!text || !process.env.GEMINI_API_KEY) return EMPTY;
  if (market === 'intl') return inferIntlFieldsFromText(text, brandName);

  const system =
    '당신은 한국 비즈니스 웹페이지에서 업종·지역·주소를 뽑아내는 도우미입니다. 반드시 JSON 객체만 반환하세요.';
  const user = `아래는 ${brandName ? `"${brandName}"의 ` : ''}웹페이지에서 추출한 본문과 위치 단서입니다.
다음 세 가지를 추론해 JSON으로만 답하세요.
- industry: 업종을 짧은 한국어 명사로 (예: "숙박", "성형외과", "카페", "치과"). 알 수 없으면 "".
- region: 시/도 + 시군구 수준 (예: "전북 군산", "서울 강남", "서울 서초"). 푸터·주소·강남역 표기가 있으면 비우지 마세요.
- address: 본문·푸터에 도로명/지번 주소가 있으면 건물명까지 그대로. 없으면 "". 지어내지 마세요.
스키마: {"industry": string, "region": string, "address": string}
설명·마크다운·코드블록 없이 JSON만 반환하세요.

--- 페이지 텍스트 ---
${text.slice(0, 4000)}`;

  // Gemini(gemini-3.7-flash)가 동일 입력에도 간헐적으로 "부분"·빈 응답을 주므로, 각 필드의 첫
  // non-empty 값을 여러 시도에서 누적(merge)한다. 업종이 채워지면 조기 종료(자동채우기 일관성).
  const judge = new GeminiJudgeClient();
  const merged: InferredBrandFields = { industry: '', region: '', address: '' };
  for (let attempt = 1; attempt <= 3 && !merged.industry; attempt += 1) {
    try {
      const result = await judge.call({ system, user });
      const parsed = parseJsonLoose<Partial<InferredBrandFields>>(result.text);
      merged.industry ||= typeof parsed?.industry === 'string' ? parsed.industry.trim() : '';
      merged.region ||= typeof parsed?.region === 'string' ? parsed.region.trim() : '';
      merged.address ||= typeof parsed?.address === 'string' ? parsed.address.trim() : '';
    } catch (err) {
      console.error('[inferBrandFields] Gemini 호출 실패:', err instanceof Error ? err.message : err);
    }
  }
  return merged;
}

/**
 * 온보딩 보조(B) — 페이지에서 주소를 못 찾았을 때 브랜드명+지역으로 도로명 주소를 조회한다.
 * 로컬·CI에선 Gemini 웹검색 그라운딩(정확), Vercel 서버리스에선 그라운딩이 동작하지 않으므로
 * 순수 추론 recall로 폴백한다(모델 지식 기반 — 사용자 확인 전제). 응답은 한국 주소 정규식으로 검증(환각 방지).
 */
export async function inferAddressViaSearch(brandName: string, region = ''): Promise<string> {
  if (!process.env.GEMINI_API_KEY || !brandName.trim()) return '';
  const system =
    '당신은 한국 비즈니스의 실제 도로명 주소를 아는 도우미입니다. 확실하지 않으면 "모름"만 답하고, 주소를 지어내지 마세요.';
  const user = `"${brandName}"${region ? ` (${region})` : ''}의 공식 도로명 주소를 한 줄만 답하세요.
예: "서울 강남구 봉은사로 107". 확실하지 않으면 "모름"이라고만 답하세요.`;

  // 1) 웹검색 그라운딩 — Vercel 서버리스에선 결과를 못 주므로 로컬·CI에서만 시도한다.
  if (!process.env.VERCEL) {
    try {
      const grounded = await new GeminiEngineClient().call({ system, user });
      const m = (grounded.text ?? '').match(KR_ADDRESS);
      if (m) return m[0].trim();
    } catch {
      // 폴백으로 넘어간다.
    }
  }
  // 2) 순수 추론 recall — 모든 환경에서 동작하는 폴백/기본.
  try {
    const reasoned = await new GeminiJudgeClient().call({ system, user });
    const m = (reasoned.text ?? '').match(KR_ADDRESS);
    if (m) return m[0].trim();
  } catch {
    // 무시
  }
  return '';
}

/**
 * 봇 차단 등으로 페이지 텍스트를 못 가져왔을 때 도메인만으로 브랜드명·업종·지역을 추론한다.
 * Gemini 웹검색 그라운딩을 사용하므로 로컬·Vercel 모두 동작한다.
 */
export async function inferBrandFromDomain(
  domain: string,
  market: InferMarket = 'kr',
): Promise<{ brandName: string; industry: string; region: string; address: string; country?: string }> {
  const EMPTY_DOMAIN = { brandName: '', industry: '', region: '', address: '' };
  if (market === 'intl') {
    if (!domain.trim()) return { ...EMPTY_DOMAIN, country: '' };
    // 사이트가 내세우는 브랜드를 묻는다 — 그냥 「주인」을 물으면 운영 회사가 나왔다(myhelsinki.fi → Helsinki Partners, 2026-12-09).
    const got = await inferIntlBrand(
      `Website domain: "${domain.trim()}"\nIdentify the brand this website presents itself as — the name shown on the site (its site name or logo), not its parent or operating company.`,
      'inferBrandFromDomain',
    );
    return { brandName: got.brandName, industry: got.industry, region: got.region, address: got.address, country: got.country };
  }
  if (!process.env.GEMINI_API_KEY || !domain.trim()) return EMPTY_DOMAIN;

  const system =
    '당신은 웹사이트 도메인에서 한국 브랜드 정보를 찾아주는 도우미입니다. 반드시 JSON만 반환하세요.';
  const user = `도메인: "${domain}"
이 웹사이트의 한국어 브랜드명·업종·지역·주소를 아는 경우 JSON으로 답하세요. 모르면 ""로 두세요.
스키마: {"brandName": string, "industry": string, "region": string, "address": string}
brandName은 공식 한국어 브랜드명(예: "뷰클리닉"), industry는 짧은 명사(예: "성형외과"), region은 시+구(예: "서울 강남"), address는 도로명 주소(예: "서울 서초구 강남대로 419")
설명 없이 JSON만 반환하세요.`;

  const attempt = async (client: GeminiEngineClient | GeminiJudgeClient) => {
    const result = await client.call({ system, user });
    const parsed = parseJsonLoose<Partial<{ brandName: string; industry: string; region: string; address: string }>>(result.text);
    return {
      brandName: typeof parsed?.brandName === 'string' ? parsed.brandName.trim() : '',
      industry: typeof parsed?.industry === 'string' ? parsed.industry.trim() : '',
      region: typeof parsed?.region === 'string' ? parsed.region.trim() : '',
      address: typeof parsed?.address === 'string' ? parsed.address.trim() : '',
    };
  };
  // Gemini가 간헐적으로 "부분" 응답(예: 지역·주소만 주고 업종은 빈값)을 주므로, 각 필드의 첫 non-empty
  // 값을 여러 시도에서 누적(merge)한다. 특히 업종이 빠지기 쉬워 industry가 채워질 때까지 재시도한다.
  const merged = { ...EMPTY_DOMAIN };
  const absorb = (o: typeof EMPTY_DOMAIN) => {
    merged.brandName ||= o.brandName;
    merged.industry ||= o.industry;
    merged.region ||= o.region;
    merged.address ||= o.address;
  };
  // 업종을 핵심으로 본다(자동채우기에서 업종이 비면 경쟁사 추론까지 막힘).
  const enough = () => Boolean(merged.industry && merged.region);
  for (let round = 0; round < 3 && !enough(); round += 1) {
    try {
      absorb(await attempt(new GeminiEngineClient())); // 웹검색 그라운딩(정확)
    } catch (err) {
      console.error('[inferBrandFromDomain] 그라운딩 실패:', err instanceof Error ? err.message : err);
    }
    if (enough()) break;
    try {
      absorb(await attempt(new GeminiJudgeClient())); // 순수 추론 폴백
    } catch (err) {
      console.error('[inferBrandFromDomain] 추론 실패:', err instanceof Error ? err.message : err);
    }
  }
  return merged;
}

/**
 * 온보딩 진입(상호 기반) — 브랜드명(상호)만으로 공식 도메인·업종·지역·주소를 추론한다.
 * 한국 소상공인·병원은 자사 홈페이지가 없거나 약한 경우가 많아, URL보다 상호가 더 자연스러운 씨앗이다.
 * inferBrandFromDomain과 같은 방식(웹검색 그라운딩 + 순수 추론 폴백을 필드별로 누적)이며,
 * 도메인은 DNS로 실재 확인해 환각을 거른다. 주소가 비면 기존 주소 그라운딩으로 한 번 더 보강한다.
 */
export async function inferBrandFromName(
  brandName: string,
  region = '',
  market: InferMarket = 'kr',
): Promise<{ brandName: string; domain: string; industry: string; region: string; address: string; country?: string }> {
  const seed = { brandName: brandName.trim(), domain: '', industry: '', region: region.trim(), address: '' };
  // 엔진이 하나라도 있으면 시도한다. 전에는 GEMINI 키가 없으면 곧바로 포기했다.
  if ((!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) || !brandName.trim()) return market === 'intl' ? { ...seed, country: '' } : seed;
  if (market === 'intl') {
    const got = await inferIntlBrand(
      `Organisation name: "${brandName.trim()}"${region.trim() ? ` (location hint: ${region.trim()})` : ''}\nIdentify this organisation and its official website.`,
      'inferBrandFromName',
      true,
    );
    // 사람이 친 상호가 seed다 — 추론이 이름을 못 주면 친 이름을 그대로 둔다. 지역 힌트도 같다.
    return {
      brandName: got.brandName || seed.brandName,
      domain: got.domain ? await verifiedDomain(got.domain) : '',
      industry: got.industry,
      region: got.region || seed.region,
      address: got.address,
      country: got.country,
    };
  }

  const system =
    '당신은 한국 상호(브랜드명)로 그 사업체의 공식 정보를 찾아주는 도우미입니다. 반드시 JSON만 반환하고, 확실하지 않은 값은 ""로 두세요. 도메인·주소를 지어내지 마세요.';
  const user = `상호(브랜드명): "${brandName}"${region ? ` (${region})` : ''}
이 한국 사업체의 공식 정보를 아는 경우 JSON으로 답하세요. 모르면 각 값을 ""로 두세요.
스키마: {"brandName": string, "domain": string, "industry": string, "region": string, "address": string}
- brandName: 공식 한국어 상호로 정규화 (예: "원진성형외과의원")
- domain: 공식 웹사이트 도메인만 (예: "wonjin.co.kr"). 네이버 블로그·플레이스·인스타 등 자사 도메인이 아니면 "".
- industry: 짧은 한국어 명사 (예: "성형외과", "치과", "카페")
- region: 시/도 + 시군구 (예: "서울 강남")
- address: 도로명 주소 (예: "서울 강남구 강남대로 419"). 없으면 "".
설명·마크다운·코드블록 없이 JSON만 반환하세요.`;

  // call()만 쓰므로 공통 인터페이스로 받는다 — 엔진을 섞어 폴백하려면 Gemini 전용이면 안 된다.
  const attempt = async (client: EngineClient) => {
    const result = await client.call({ system, user });
    const parsed = parseJsonLoose<Partial<typeof seed>>(result.text);
    return {
      brandName: typeof parsed?.brandName === 'string' ? parsed.brandName.trim() : '',
      domain: typeof parsed?.domain === 'string' ? parsed.domain.trim() : '',
      industry: typeof parsed?.industry === 'string' ? parsed.industry.trim() : '',
      region: typeof parsed?.region === 'string' ? parsed.region.trim() : '',
      address: typeof parsed?.address === 'string' ? parsed.address.trim() : '',
    };
  };
  const merged = { ...seed };
  const absorb = (o: typeof seed) => {
    merged.brandName ||= o.brandName;
    merged.domain ||= o.domain;
    merged.industry ||= o.industry;
    merged.region ||= o.region;
    merged.address ||= o.address;
  };
  // 업종·지역이 채워지면 충분(경쟁사 추론까지 이어짐). 도메인·주소는 있으면 좋지만 필수는 아니다.
  const enough = () => Boolean(merged.industry && merged.region);
  /**
   * 정확도 순으로 시도한다. 검색이 붙은 쪽이 먼저고 순수 추론이 마지막이다 — 검색 없이 답한
   * 도메인은 환각일 확률이 높고 어차피 아래 verifiedDomain의 DNS 검증에서 걸린다.
   *
   * 엔진을 섞는 이유: 한 엔진이 막히면 기능이 통째로 멈추기 때문이다. 실제로 Gemini 월 지출
   * 한도에 걸리자 이디야커피 같은 유명 브랜드도 빈 값이 나왔다. 키가 없는 엔진은 건너뛴다 —
   * 없는 키로 만들면 생성자가 throw해 그 라운드가 날아간다.
   */
  const steps: { label: string; make: () => EngineClient }[] = [];
  if (process.env.GEMINI_API_KEY) {
    steps.push({ label: 'Gemini 그라운딩', make: () => new GeminiEngineClient() });
  }
  if (process.env.OPENAI_API_KEY) {
    steps.push({ label: 'ChatGPT 그라운딩', make: () => new OpenAiEngineClient() });
  }
  if (process.env.OPENAI_API_KEY) {
    // 검색 없는 OpenAI. 그라운딩 응답은 인용 표기가 섞여 JSON 파싱이 자주 실패하는데,
    // 이쪽은 순수 텍스트라 스키마를 그대로 지킨다(실측: 그라운딩 3회 연속 파싱 실패).
    steps.push({ label: 'ChatGPT 추론', make: () => new OpenAiJudgeClient() });
  }
  if (process.env.GEMINI_API_KEY) {
    steps.push({ label: 'Gemini 추론', make: () => new GeminiJudgeClient() });
  }

  for (let round = 0; round < 3 && !enough(); round += 1) {
    // 한 라운드 안에서는 중간에 끊지 않는다. enough()는 업종·지역만 보는데, 먼저 답한 엔진이
    // 그 둘만 주고 도메인을 비워 두면 거기서 멈춰 도메인을 영영 못 받는다(실측: ChatGPT가
    // 업종·지역을 채우자 루프가 끝나 domain이 ''로 남았다). 엔진마다 아는 것이 달라서,
    // 한 바퀴는 다 돌려 보고 합치는 편이 낫다.
    for (const step of steps) {
      try {
        absorb(await attempt(step.make()));
      } catch (err) {
        console.error(`[inferBrandFromName] ${step.label} 실패:`, err instanceof Error ? err.message : err);
      }
    }
  }
  // 도메인 환각 방지 — DNS로 실재 확인. 안 뜨면 비운다(사용자가 직접 보완).
  if (merged.domain) merged.domain = await verifiedDomain(merged.domain);
  // 주소가 끝까지 비면 기존 주소 그라운딩으로 한 번 더 시도한다.
  if (!merged.address) {
    const addr = await inferAddressViaSearch(merged.brandName || brandName, merged.region || region);
    if (addr) merged.address = addr;
  }
  return merged;
}

/*
 * ── 해외 브랜드(market 'intl') ──────────────────────────────────────────────
 * 위 한국판 프롬프트는 「공식 한국어 상호」 · 「시/도 + 시군구」 · 한국 도로명 주소를 요구한다. 해외 브랜드를 넣으면 이름이 한국어 음역
 * (visittallinn.ee → 「비짓 탈린」)으로 바뀌고 지역 · 주소가 빈다(2026-12-08~09 실측). 해외판은 이름을 사이트에 쓰인 그대로 받고,
 * 지역은 「나라 도시」(한국어), 주소는 현지 표기 그대로 받는다. 업종은 앱 화면 · 코호트 기준에 맞춰 한국어 명사로 둔다.
 * 한국판은 건드리지 않는다(회귀 위험).
 */
const INTL_SCHEMA = `{"brandName": string, "domain": string, "industry": string, "country": string, "region": string, "address": string}`;
const INTL_RULES = `- brandName: the official name exactly as the organisation writes it on its own website, in its original script (e.g. "Visit Tallinn"). Never a Korean transliteration.
- domain: its official website domain only (e.g. "visittallinn.ee"). "" if unsure. Social media or directory pages are not its domain.
- industry: a short KOREAN noun for WHAT KIND OF ORGANISATION it is — not one of its services, offices or products. A city's or country's official tourism organisation is "관광청" even if it runs a tourist information centre. Other examples: "호텔", "치과", "미술관", "항공사".
- country: ISO 3166-1 alpha-2 code of the country where it is based (e.g. "EE", "GB").
- region: KOREAN "country city" (e.g. "에스토니아 탈린", "영국 런던").
- address: its official street address exactly as written locally (e.g. "Niguliste 2, 10146 Tallinn, Estonia"). "" if unknown.
Use "" for anything you are not sure about. Never invent a domain or an address.`;

type IntlBrand = { brandName: string; domain: string; industry: string; country: string; region: string; address: string };

function intlFields(parsed: Partial<Record<keyof IntlBrand, unknown>> | null | undefined): IntlBrand {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const country = s(parsed?.country).toUpperCase();
  return {
    brandName: s(parsed?.brandName),
    domain: s(parsed?.domain),
    industry: s(parsed?.industry),
    country: /^[A-Z]{2}$/.test(country) ? country : '',
    region: s(parsed?.region),
    address: s(parsed?.address),
  };
}

/**
 * 해외 브랜드 식별 — 검색 붙은 엔진(Gemini · ChatGPT)부터 순수 추론까지 한 바퀴를 다 돌려 칸마다 첫 값을 모은다(inferBrandFromName과 같은 방식).
 * 도메인 경로도 이렇게 한다 — 한 엔진 한 번 실패에 칸이 통째로 비었다(visittallinn.ee: 12-08 모두 빈 값, 12-09 채워짐).
 */
async function inferIntlBrand(subject: string, label: string, wantDomain = false): Promise<IntlBrand> {
  const merged: IntlBrand = { brandName: '', domain: '', industry: '', country: '', region: '', address: '' };
  const system = 'You identify organisations worldwide for a brand-visibility tool. Return only a JSON object. Never invent values.';
  const user = `${subject}
Answer in JSON with this schema: ${INTL_SCHEMA}
${INTL_RULES}
Return JSON only — no explanation, markdown or code fences.`;
  const steps: { label: string; make: () => EngineClient }[] = [];
  if (process.env.GEMINI_API_KEY) steps.push({ label: 'Gemini 그라운딩', make: () => new GeminiEngineClient() });
  if (process.env.OPENAI_API_KEY) steps.push({ label: 'ChatGPT 그라운딩', make: () => new OpenAiEngineClient() });
  if (process.env.OPENAI_API_KEY) steps.push({ label: 'ChatGPT 추론', make: () => new OpenAiJudgeClient() });
  if (process.env.GEMINI_API_KEY) steps.push({ label: 'Gemini 추론', make: () => new GeminiJudgeClient() });
  const enough = () => Boolean(merged.brandName && merged.industry && merged.region && merged.country && (!wantDomain || merged.domain));
  for (let round = 0; round < 2 && !enough(); round += 1) {
    for (const step of steps) {
      try {
        const got = intlFields(parseJsonLoose<Partial<Record<keyof IntlBrand, unknown>>>((await step.make().call({ system, user })).text));
        for (const k of Object.keys(merged) as (keyof IntlBrand)[]) merged[k] ||= got[k];
      } catch (err) {
        console.error(`[${label}] ${step.label} 실패:`, err instanceof Error ? err.message : err);
      }
      if (enough()) break;
    }
  }
  return merged;
}

/** 해외 브랜드 페이지 본문 → 업종 · 지역 · 주소. 한국판(inferBrandFields)처럼 추론만 쓰고(본문이 근거), 칸마다 첫 값을 모은다. */
async function inferIntlFieldsFromText(text: string, brandName: string): Promise<InferredBrandFields> {
  const system = 'You read an organisation\'s web page and extract facts for a brand-visibility tool. Return only a JSON object. Never invent values.';
  const user = `Below is text from the website of ${brandName ? `"${brandName}"` : 'an organisation'}.
Answer in JSON with this schema: {"industry": string, "region": string, "address": string}
- industry: a short KOREAN noun for WHAT KIND OF ORGANISATION it is — not one of its services, offices or products. A city's or country's official tourism organisation is "관광청" even if it runs a tourist information centre. Other examples: "호텔", "치과", "미술관", "항공사".
- region: KOREAN "country city" where it is based (e.g. "에스토니아 탈린", "영국 런던").
- address: its street address exactly as written on the page. "" if the page has none.
Return JSON only.

--- page text ---
${text.slice(0, 4000)}`;
  const merged: InferredBrandFields = { industry: '', region: '', address: '' };
  const judge = new GeminiJudgeClient();
  for (let attempt = 1; attempt <= 3 && !(merged.industry && merged.region); attempt += 1) {
    try {
      const got = intlFields(parseJsonLoose<Partial<Record<keyof IntlBrand, unknown>>>((await judge.call({ system, user })).text));
      merged.industry ||= got.industry;
      merged.region ||= got.region;
      merged.address ||= got.address;
    } catch (err) {
      console.error('[inferBrandFields:intl] Gemini 호출 실패:', err instanceof Error ? err.message : err);
    }
  }
  return merged;
}

export interface InferredCompetitor {
  name: string;
  domain: string;
  /** 해외판만 — 경쟁사가 있는 도시(로마자, 예: Riga). 등록 화면의 「도시 이름도 언급으로 보기」를 켜면 경쟁사 별칭에도 넣는다. */
  city?: string;
}

/** 도메인을 정규화하고(스킴·www·경로 제거) 실제로 DNS 해석되는지 확인한다. 안 뜨면 환각으로 보고 비운다. */
async function verifiedDomain(raw: string): Promise<string> {
  const domain = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return '';
  try {
    // 매달린 DNS 조회가 서버리스 시간 예산을 다 먹지 않도록 3초로 제한한다.
    await Promise.race([
      lookup(domain),
      new Promise((_, reject) => setTimeout(() => reject(new Error('dns timeout')), 3000)),
    ]);
    return domain;
  } catch {
    return '';
  }
}

export interface InferredScope {
  marketScope: MarketScope;
  /** B2B형일 때만 — 이 브랜드의 고객 중 실제로 구매를 정하는 사람. */
  buyer: string;
}

/**
 * 온보딩 보조 — 시장 범위(지역형 · 전국형 · B2B형)와 B2B 구매자를 추론한다. 업종을 안 뒤에 부른다.
 *
 * 경쟁사 추론 · 질문지가 이 값을 따른다(src/prompts/b1-question-bank.ts scopeGuide). 모르거나 실패하면
 * 지역형 — 시장 범위가 생기기 전의 기본 동작이다. 사람이 브랜드 추가 화면에서 고칠 수 있다.
 *
 * 기준은 매출 구조가 아니라 AI에 묻는 사람이다. 「기업에 납품하면 b2b」로만 정의했더니 SK하이닉스가 B2B로
 * 추론됐다 — 고객이 넓고 일반인 · 투자자도 HBM · DDR5 · 점유율을 묻는 대형 브랜드라 전국형이 맞다(2026-10-05).
 */
export async function inferMarketScope(brandName: string, industry: string, context = ''): Promise<InferredScope> {
  const fallback: InferredScope = { marketScope: 'local', buyer: '' };
  if (!process.env.GEMINI_API_KEY || !brandName.trim() || !industry.trim()) return fallback;

  const system = '당신은 한국 기업의 사업 형태를 분류하는 도우미입니다. 반드시 JSON 객체만 반환하세요.';
  const user = `브랜드: "${brandName}" · 업종: "${industry}"
${context.trim() ? `참고(홈페이지 본문 일부):\n${context.trim().slice(0, 1500)}\n` : ''}
AI 검색(ChatGPT 등)에서 이 브랜드가 속한 시장을 **누가 주로 묻는지** 기준으로 하나를 고르세요. 매출 구조가 아니라 질문하는 사람이 기준입니다.
- "local": 동네 · 지역 손님이 직접 찾아오는 사업(병원 · 치과 · 성형외과 · 펜션 · 학원 · 음식점 · 미용실 등)
- "national": 전국의 일반 소비자가 고르는 브랜드(보험 · 통신사 · 가전 · 식품 · 온라인 서비스 · 전국 언론 등).
  또 **일반인 · 투자자 · 구직자도 널리 아는 대형 브랜드**는 기업 거래가 주력이어도 national입니다
  (예: 반도체 · 배터리 · 화학 대기업 — 기술 · 산업 동향 · 소비자 제품 질문에서 이름이 불린다).
- "b2b": 구매자를 한 줄로 특정할 수 있는 납품 · 공급 사업이고, 일반인은 그 회사를 AI에 거의 묻지 않는 경우
  (중견 · 중소 부품 · 소재 · 장비 · 단말 제조, 기업용 소프트웨어, 컨설팅 등).
b2b이면 buyer에 실제로 구매를 정하는 사람을 한 줄로 적으세요(예: "통신사 IPTV 셋톱박스 구매 · 조달 담당자"). 아니면 "".
스키마: {"marketScope": "local" | "national" | "b2b", "buyer": string}
설명 없이 JSON만 반환하세요.`;

  // 그라운딩(검색) 쪽이 회사의 실제 고객을 더 잘 안다. 실패하면 순수 추론으로 한 번 더.
  for (const client of [new GeminiEngineClient(), new GeminiJudgeClient()]) {
    try {
      const parsed = parseJsonLoose<Partial<{ marketScope: string; buyer: string }>>((await client.call({ system, user })).text);
      const scope = typeof parsed?.marketScope === 'string' ? parsed.marketScope.trim() : '';
      if ((MARKET_SCOPES as string[]).includes(scope)) {
        const buyer = scope === 'b2b' && typeof parsed?.buyer === 'string' ? parsed.buyer.trim().slice(0, 120) : '';
        return { marketScope: scope as MarketScope, buyer };
      }
    } catch (err) {
      console.error('[inferMarketScope] 추론 실패:', err instanceof Error ? err.message : err);
    }
  }
  return fallback;
}

export interface QuestionProfileInput {
  brandName: string;
  industry: string;
  region: string;
  marketScope: MarketScope;
  buyer?: string;
  domain?: string;
  /** 등록 화면에서 고른 사실(「claim: value」). */
  facts?: string[];
  /** 영어 질문 측정이면 'en' — 질문하는 사람을 해외 고객으로 본다. */
  language?: string;
}

/**
 * 질문 설계 정보 추천 — 등록 화면 「질문 설계」 칸의 처음 값. 사람이 고쳐서 쓴다(그대로 저장하지 않는다).
 * 「답이 될 조건」은 이 브랜드가 **실제로** 갖춘 것만 고르게 한다 — 지어낸 조건으로 질문을 만들면 측정이 그 브랜드에 유리한 척만 한다.
 * 실패하면 빈 값(undefined) — 그 브랜드는 예전처럼 업종 · 지역 · 시장 범위로만 질문을 만든다.
 */
export async function inferQuestionProfile(input: QuestionProfileInput): Promise<QuestionProfile | undefined> {
  const { brandName, industry, region, marketScope } = input;
  if (!process.env.GEMINI_API_KEY || !brandName.trim() || !industry.trim()) return undefined;
  const facts = (input.facts ?? []).map((f) => f.trim()).filter(Boolean).slice(0, 15);
  const system = '당신은 AI 검색 가시성(AEO) 측정 질문을 설계하는 도우미입니다. 반드시 JSON 객체만 반환하세요.';
  const user = `브랜드: "${brandName}"${input.domain ? ` (홈페이지 ${input.domain})` : ''} · 업종: "${industry}" · 지역: "${region}"
시장 범위: ${marketScope === 'b2b' ? `B2B형(구매자: ${input.buyer || '기업 고객'})` : marketScope === 'national' ? '전국형' : '지역형'}${input.language === 'en' ? ' · 질문은 영어(해외 고객이 묻는다)' : ''}
${facts.length ? `등록 때 확인한 사실:\n${facts.map((f) => `- ${f}`).join('\n')}\n` : ''}
이 브랜드를 AI 답변 속에서 측정할 「브랜드 이름 없는 질문」을 만들기 위한 설계 정보를 채우세요. 홈페이지 · 검색으로 이 브랜드가 실제로 하는 일을 확인하고 쓰세요.
- audience: AI에 이 업종 질문을 실제로 입력하는 사람 한 줄(예: "대구 · 경북으로 치료받으러 오는 해외 환자와 보호자"). 60자 이내.
- focusTopics: 이 브랜드의 주력 서비스 · 상품 3~6개(한국어 명사구, 각 12자 이내. 예: "암 치료", "로봇수술").
- answerConditions: 이 브랜드가 실제로 답이 되는 조건 2~5개(지역 · 언어 · 서비스 방식 · 대상 등, 각 20자 이내. 예: "대구 · 서울 밖", "러시아어 통역").
  확인되지 않은 조건은 넣지 마세요.
- excludedTopics: 이 업종에서 흔히 묻지만 이 브랜드는 하지 않는 주제 0~4개(각 12자 이내). 모르면 빈 배열.
스키마: {"audience": string, "focusTopics": string[], "answerConditions": string[], "excludedTopics": string[]}
설명 없이 JSON만 반환하세요.`;
  // 그라운딩(검색) 쪽이 브랜드의 실제 서비스를 더 잘 안다. 실패하면 순수 추론으로 한 번 더.
  for (const client of [new GeminiEngineClient(), new GeminiJudgeClient()]) {
    try {
      const profile = normalizeQuestionProfile(parseJsonLoose<unknown>((await client.call({ system, user })).text));
      if (profile) return profile;
    } catch (err) {
      console.error('[inferQuestionProfile] 추론 실패:', err instanceof Error ? err.message : err);
    }
  }
  return undefined;
}

/** 시장 범위별 경쟁사 요청 문장 — 지역형만 지역으로 좁힌다. */
function competitorAsk(brandName: string, industry: string, region: string, scope: MarketScope, buyer: string): string {
  if (scope === 'b2b') {
    const to = buyer.trim() || '같은 기업 고객';
    return `"${brandName}"와 같은 고객(${to})에게 납품 · 공급하며 직접 경쟁하는 같은 "${industry}" 업종 기업 3~5곳을 추천하세요(본사 지역은 따지지 않습니다).`;
  }
  if (scope === 'national') {
    return `"${brandName}"와 국내 시장에서 직접 경쟁하는 같은 "${industry}" 업종의 전국 규모 브랜드 3~5곳을 추천하세요(본사 지역은 따지지 않습니다).`;
  }
  return `"${brandName}"와 직접 경쟁하는 ${region ? `${region} 지역의 ` : ''}같은 "${industry}" 업종 브랜드 3~5곳을 추천하세요.`;
}

/**
 * 온보딩 보조 — 경쟁 브랜드를 Gemini(웹 검색 그라운딩)로 추천한다. 지역형은 같은 업종 · 지역, 전국형은
 * 전국 시장, B2B형은 같은 고객사에 납품하는 회사로 찾는다 — 지역형으로만 찾자 SK하이닉스의 경쟁사가 이천의
 * 소재 · 부품 협력사로 잡히고 삼성전자가 빠졌다(2026-10).
 * 이름은 그대로 쓰되, 도메인은 실재 확인(DNS)에 통과한 것만 채우고 나머지는 빈 값(사용자 보완)으로 둔다.
 */
export async function inferCompetitors(
  brandName: string,
  industry: string,
  region = '',
  marketScope: MarketScope = 'local',
  buyer = '',
  market: InferMarket = 'kr',
  reach: CompetitorReach = 'city',
  domain = '',
): Promise<InferredCompetitor[]> {
  if (market === 'intl') return inferIntlCompetitors(brandName, industry, region, reach, domain);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  // OpenAI는 Vercel 리전(iad1)에서 한국어 브랜드 회상에 헛소리(식당·놀이공원 등)를 내므로 로컬/CI에서만 병합한다.
  // Vercel에선 Gemini 단독 = 검증된 정상 경로. (주소 조회를 로컬 전용으로 게이트한 것과 동일한 이유.)
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY) && !process.env.VERCEL;
  if ((!hasGemini && !hasOpenAi) || !brandName.trim() || !industry.trim()) return [];

  const system =
    '당신은 한국 시장 리서처입니다. 반드시 JSON 배열만 반환하세요. 도메인은 확실할 때만 적고, 모르면 빈 문자열("")로 두세요. 도메인을 지어내지 마세요.';
  const user = `${competitorAsk(brandName, industry, region, marketScope, buyer)}
매우 중요: 반드시 실제 "${industry}" 업종의 업체/브랜드만 포함하세요. "${brandName}"와 이름이 비슷하더라도 다른 업종(예: 화장품·카페·차·식당·쇼핑몰 등)은 절대 포함하지 마세요.
"${brandName}" 자신은 제외합니다.
각 항목: {"name": 브랜드명(한국어), "domain": 공식 웹사이트 도메인(예: "example.com"), 확실하지 않으면 ""}
스키마: [{"name": string, "domain": string}]
설명·마크다운·코드블록 없이 JSON 배열만 반환하세요.`;

  const parseCandidates = (text: string): { name: string; rawDomain: string }[] => {
    const parsed = parseJsonLoose<Array<{ name?: unknown; domain?: unknown }>>(text);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        name: typeof item?.name === 'string' ? item.name.trim() : '',
        rawDomain: typeof item?.domain === 'string' ? item.domain : '',
      }))
      .filter((c) => c.name);
  };

  // ChatGPT + Gemini 병렬 추천(하나 실패해도 다른 결과 사용) — 모델마다 아는 브랜드가 달라 커버리지가 넓어진다.
  const calls: Promise<{ name: string; rawDomain: string }[]>[] = [];
  if (hasGemini) {
    // 구글 검색 그라운딩 — 실제 웹검색 기반이라 정확(과거 정확했던 방식). 순수 추론은 리전 탓 자유연상 오답을 내므로 지양.
    calls.push(
      new GeminiEngineClient()
        .call({ system, user })
        .then((r) => parseCandidates(r.text))
        .catch(() => []),
    );
  }
  if (hasOpenAi) {
    // gpt-4o 순수 추론(chat.completions). web_search는 US 러너(Vercel·GitHub Actions)에서 한국어 질의에
    // 헛소리를 내므로 쓰지 않는다. 업종 혼동은 위 프롬프트의 업종 강제 앵커링으로 줄인다.
    calls.push(
      new OpenAiJudgeClient()
        .call({ system, user })
        .then((r) => parseCandidates(r.text))
        .catch(() => []),
    );
  }
  const lists = await Promise.all(calls);

  // 이름 기준 중복 제거(브랜드 자신 제외). 같은 이름을 여러 엔진이 주면 도메인 있는 값으로 채운다.
  const byName = new Map<string, string>();
  for (const list of lists) {
    for (const c of list) {
      if (c.name === brandName.trim()) continue;
      const existing = byName.get(c.name);
      if (existing === undefined || (!existing && c.rawDomain)) byName.set(c.name, c.rawDomain);
    }
  }
  const candidates = [...byName.entries()].map(([name, rawDomain]) => ({ name, rawDomain }));

  // 도메인 DNS 검증은 병렬로 (순차로 하면 서버리스 시간 제한을 넘기 쉽다).
  const validated = await Promise.all(
    candidates.map(async (c) => ({ name: c.name, domain: c.rawDomain ? await verifiedDomain(c.rawDomain) : '' })),
  );
  // 같은 도메인(같은 병원, 이름만 다른 경우)은 하나만 남기고, 최대 6곳.
  const seenDomain = new Set<string>();
  const out: InferredCompetitor[] = [];
  for (const c of validated) {
    if (c.domain) {
      if (seenDomain.has(c.domain)) continue;
      seenDomain.add(c.domain);
    }
    out.push(c);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * 해외 브랜드 경쟁 범위별 요청 문장(영어). 5~7곳을 받는다 — 3~5곳을 달라고 하면 엔진이 4곳만 주는 날이 있어 함께 측정 5칸이 덜 찼다
 * (Visit Tallinn, 2026-12-09). 넘치는 몫은 화면이 5곳까지만 넣는다.
 */
function intlCompetitorAsk(brandName: string, industry: string, region: string, reach: CompetitorReach, domain: string): string {
  const who = `"${brandName}"${domain ? ` (${domain})` : ''}, a ${industry} based in ${region || 'its home city'} (location given in Korean)`;
  if (reach === 'global') {
    return `${who}.
List 5-7 organisations in OTHER cities or countries that English-speaking customers or travellers actually compare it with when choosing — the same kind of organisation (e.g. a city tourism board is compared with tourism boards of similar cities). Exclude organisations in its own city.`;
  }
  if (reach === 'country') {
    return `${who}.
List 5-7 organisations elsewhere in the same country that compete with it directly — the same kind of organisation.`;
  }
  return `${who}.
List 5-7 organisations in the same city that compete with it directly — the same kind of organisation.`;
}

/**
 * 해외 브랜드 경쟁사 — 한국판은 「한국 시장 리서처」로 한국어 이름을 받아, 탈린 관광청에 한국 지자체 관광공사나 에스토니아 안의
 * 다른 지역이 나왔다(2026-12-08). 해외판은 경쟁 범위(같은 도시 · 같은 나라 · 다른 나라 포함)를 따로 받고 이름을 공식 영어 이름으로 받는다.
 * 도메인 DNS 확인 · 중복 제거 · 6곳 제한은 한국판과 같다. 한국어 회상 문제가 없어 Vercel에서도 OpenAI를 섞는다.
 */
async function inferIntlCompetitors(
  brandName: string,
  industry: string,
  region: string,
  reach: CompetitorReach,
  domain: string,
): Promise<InferredCompetitor[]> {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY);
  if ((!hasGemini && !hasOpenAi) || !brandName.trim() || !industry.trim()) return [];
  const system = 'You are a market researcher. Return only a JSON array. Give a domain only when sure; otherwise "". Never invent domains.';
  const user = `${intlCompetitorAsk(brandName, industry, region, reach, domain)}
Exclude "${brandName}" itself and its parent or sister organisations.
Each item: {"name": its official name exactly as it writes it (Latin script, e.g. "MyHelsinki"), "domain": its official website domain, or "", "city": the bare English name of the city it is based in (e.g. "Helsinki")}
Schema: [{"name": string, "domain": string, "city": string}]
JSON array only — no explanation, markdown or code fences.`;
  const parse = (text: string) => {
    const parsed = parseJsonLoose<Array<{ name?: unknown; domain?: unknown; city?: unknown }>>(text);
    if (!Array.isArray(parsed)) return [];
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return parsed
      .map((item) => ({ name: str(item?.name), rawDomain: str(item?.domain), city: /^[^가-힣]{2,40}$/.test(str(item?.city)) ? str(item?.city) : '' }))
      .filter((c) => c.name && !/[가-힣]/.test(c.name));
  };
  type Cand = { name: string; rawDomain: string; city: string };
  const calls: Promise<Cand[]>[] = [];
  const run = (client: EngineClient, label: string) =>
    client
      .call({ system, user })
      .then((r) => parse(r.text))
      .catch((err: unknown) => {
        console.error(`[inferCompetitors:intl] ${label} 실패:`, err instanceof Error ? err.message : err);
        return [];
      });
  if (hasGemini) calls.push(run(new GeminiEngineClient(), 'Gemini 그라운딩'));
  if (hasOpenAi) calls.push(run(new OpenAiEngineClient(), 'ChatGPT 그라운딩'));
  const lists = await Promise.all(calls);
  const self = brandName.trim().toLowerCase();
  const ownHost = domain.trim().toLowerCase().replace(/^www\./, '');
  const byName = new Map<string, Cand>();
  // 두 엔진 결과를 번갈아 넣는다 — 한 엔진 목록이 앞자리를 다 차지하지 않게.
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i += 1) {
    for (const list of lists) {
      const c = list[i];
      if (!c || c.name.toLowerCase() === self) continue;
      // 띄어쓰기 · 점 · 따옴표 모양(Claridge’s / Claridge's)만 다른 이름은 같은 곳이다.
      const key = c.name.toLowerCase().replace(/[\s\-_.'’‘`]/g, '');
      const prev = byName.get(key);
      if (!prev) byName.set(key, c);
      else byName.set(key, { ...prev, rawDomain: prev.rawDomain || c.rawDomain, city: prev.city || c.city });
    }
  }
  const validated = await Promise.all(
    [...byName.values()].map(async (c) => ({
      name: c.name,
      domain: c.rawDomain ? await verifiedDomain(c.rawDomain) : '',
      ...(c.city ? { city: c.city } : {}),
    })),
  );
  const seen = new Set<string>(ownHost ? [ownHost] : []);
  const out: InferredCompetitor[] = [];
  for (const c of validated) {
    if (c.domain) {
      if (seen.has(c.domain)) continue;
      seen.add(c.domain);
    }
    out.push(c);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * 별칭 추론 — AI 답변이 이 브랜드를 부르는 다른 표기를 찾는다.
 *
 * ── 왜 필요한가 ────────────────────────────────────────────────────────────
 * 브랜드 언급 판정(b5a)은 브랜드명과 별칭을 판정 프롬프트에 그대로 넣는다. 그래서 등록된 이름이
 * 실제 답변의 표기와 어긋나면 언급이 통째로 안 잡힌다. 실측(2026-09-13): 가온그룹이
 * "KAONGROUP.COM"으로 등록돼 있어 한국어 답변의 "가온그룹"을 한 번도 세지 못했고, 언급률이
 * 3/72로 바닥이었다. 가시성이 낮은 게 아니라 이름이 안 맞았던 것이다.
 *
 * 지금까지는 별칭이 브랜드명 하나뿐이었다(온보딩이 [brandName]으로 채운다). 사람이 나중에
 * 채워 넣기를 기대하는 설계였는데, 아무도 채우지 않았다 — 111개 브랜드 중 별칭이 둘 이상인
 * 곳이 손에 꼽는다.
 *
 * ── 무엇을 거르나 ──────────────────────────────────────────────────────────
 * 별칭은 넓을수록 좋은 게 아니다. 너무 일반적인 말이 별칭이 되면 경쟁사 문장까지 우리 언급으로
 * 센다. 그래서 코드로 막는다:
 *   2자 미만          한 글자는 아무 문장에나 걸린다.
 *   업종 이름과 같음   "성형외과"가 별칭이면 모든 경쟁사가 우리가 된다.
 *   지역 이름과 같음   "강남"도 마찬가지다.
 *   중복(대소문자 무시)
 * 브랜드명 자체는 항상 첫 별칭으로 남긴다(기존 데이터 규약).
 */
export async function inferAliases(
  brandName: string,
  industry = '',
  region = '',
  domain = '',
): Promise<string[]> {
  const base = brandName.trim();
  if (!base) return [];
  if (!process.env.GEMINI_API_KEY) return [base];

  const system =
    '당신은 한국 브랜드의 표기 변형을 찾아주는 도우미입니다. 반드시 JSON 배열만 반환하세요.';
  const user = `브랜드: "${base}"${industry ? `\n업종: ${industry}` : ''}${region ? `\n지역: ${region}` : ''}${domain ? `\n도메인: ${domain}` : ''}

AI 챗봇의 한국어 답변이 이 브랜드를 가리킬 때 실제로 쓸 법한 표기를 모두 나열하세요.
- 공식 한국어 상호, 줄임말, 법인 접두/접미를 뗀 형태, 영문 표기, 흔한 약칭
- 예: "WJ 원진성형외과" → ["원진성형외과", "원진", "Wonjin", "WJ원진"]
- 업종명("성형외과")이나 지역명("강남")처럼 **이 브랜드만 가리키지 않는 일반명사는 절대 넣지 마세요.**
- 확실하지 않으면 넣지 마세요. 적게 넣는 편이 낫습니다.
출력: 문자열 배열 JSON만. 설명 금지. 예: ["원진성형외과","원진","Wonjin"]`;

  const attempt = async (client: GeminiEngineClient | GeminiJudgeClient): Promise<string[]> => {
    const result = await client.call({ system, user });
    const parsed = parseJsonLoose<unknown>(result.text);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  };

  let raw: string[] = [];
  try {
    raw = await attempt(new GeminiEngineClient()); // 웹검색 그라운딩
  } catch (err) {
    console.error('[inferAliases] 그라운딩 실패:', err instanceof Error ? err.message : err);
  }
  if (raw.length === 0) {
    try {
      raw = await attempt(new GeminiJudgeClient()); // 순수 추론 폴백
    } catch (err) {
      console.error('[inferAliases] 추론 실패:', err instanceof Error ? err.message : err);
    }
  }
  return sanitizeAliases(base, raw, industry, region);
}

/**
 * 해외 브랜드 별칭 — 영어 AI 답변이 부르는 표기를 찾는다. 한국판은 「한국어 답변」의 표기를 찾아 「비짓탈린」 같은 음역을 넣고
 * 「VisitTallinn」 같은 영어 표기는 놓쳤다(2026-12-09).
 *
 * 도시 · 나라 이름(Tallinn)은 별칭과 따로 돌려준다(placeNames). 그대로 별칭에 넣으면 도시를 말하는 모든 문장을 이 브랜드 언급으로
 * 센다 — 관광청처럼 그렇게 세는 게 맞는 곳도 있어서, 넣을지는 사람이 등록 화면 체크 칸으로 정한다(기본 끔).
 */
export async function inferIntlAliases(
  brandName: string,
  industry = '',
  region = '',
  domain = '',
): Promise<{ aliases: string[]; placeNames: string[] }> {
  const base = brandName.trim();
  if (!base) return { aliases: [], placeNames: [] };
  if (!process.env.GEMINI_API_KEY) return { aliases: [base], placeNames: [] };
  const system = 'You list how AI chatbots refer to an organisation in English answers. Return only a JSON object.';
  const user = `Organisation: "${base}"${industry ? `\nBusiness (Korean label): ${industry}` : ''}${region ? `\nLocation (Korean label): ${region}` : ''}${domain ? `\nWebsite: ${domain}` : ''}

Answer in JSON: {"aliases": string[], "placeNames": string[]}
- aliases: other spellings an ENGLISH AI answer would use for THIS organisation — official name variants, spacing or casing variants (e.g. "VisitTallinn"), the domain-style name, common short names, and its well-known service names (e.g. "Tallinn Tourist Information Centre"). Latin script only. No Korean transliterations.
- Never put a generic word for its business ("tourism board", "hospital") or a bare place name in aliases.
- placeNames: only if this organisation promotes a city or region as a whole (e.g. a tourism board), the bare city or region name answers use for that place (e.g. ["Tallinn"]). Never a country name. [] otherwise.
- If unsure, leave it out — fewer is better.
JSON only.`;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : []);
  for (const client of [new GeminiEngineClient(), new GeminiJudgeClient()]) {
    try {
      const parsed = parseJsonLoose<{ aliases?: unknown; placeNames?: unknown }>((await client.call({ system, user })).text);
      const raw = strings(parsed?.aliases).filter((a) => !/[가-힣]/.test(a));
      const places = [...new Set(strings(parsed?.placeNames).filter((p) => !/[가-힣]/.test(p) && p.length >= 2))].slice(0, 2);
      if (raw.length === 0 && places.length === 0) continue;
      const placeKeys = new Set(places.map((p) => p.toLowerCase()));
      // 업종 · 지역(한국어 표기)은 sanitizeAliases가 막는다. 영어 도시 이름은 placeNames로만 보낸다.
      const aliases = sanitizeAliases(base, raw.filter((a) => !placeKeys.has(a.toLowerCase())), industry, region);
      return { aliases, placeNames: places };
    } catch (err) {
      console.error('[inferIntlAliases] 추론 실패:', err instanceof Error ? err.message : err);
    }
  }
  return { aliases: [base], placeNames: [] };
}

/** 별칭 거르기. inferAliases의 판정 없이도 쓸 수 있게 따로 둔다(시험·클라이언트 재사용). */
export function sanitizeAliases(brandName: string, candidates: string[], industry = '', region = ''): string[] {
  const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  // 지역은 "서울 강남"처럼 붙어 오므로 토막으로도 막는다.
  const banned = new Set(
    [industry, region, ...region.split(/\s+/)].map(squash).filter((s) => s.length > 0),
  );
  const brandSquashed = squash(brandName);
  // 도메인 형태(visittallinn.ee)는 별칭으로 받지 않는다 — 답변이 링크로 인용만 해도 언급으로 셀 수 있다(언급과 인용은 다른 지표).
  // 해외판 별칭 찾기가 내놓았다(2026-12-09). 브랜드명 자체가 도메인 형태(Hotels.com)면 그 표기가 곧 언급이라 막지 않는다.
  // 끝자리는 소문자만 본다 — 「Dr.Kim」 같은 이름 표기를 도메인으로 잘못 거르지 않게.
  const domainLike = (v: string) => /^[^\s/]+\.[a-z]{2,}(?:\.[a-z]{2})?$/.test(v.trim());
  const brandIsDomain = domainLike(brandName);
  const out = [brandName.trim()];
  for (const c of candidates) {
    const t = c.trim();
    if (t.length < 2) continue; // 한 글자는 아무 문장에나 걸린다
    if (!brandIsDomain && domainLike(t)) continue;
    const s = squash(t);
    if (!s || banned.has(s)) continue; // 업종·지역은 우리만 가리키지 않는다
    // 두 글자 한글은 상호명 안에 들어 있을 때만 받는다.
    //
    // 업종·지역을 막아도 다른 지역명이 샌다 — 실측: 서초 소재 병원에 "강남"이 별칭으로 들어왔고,
    // 그대로 두면 강남을 말하는 경쟁사 문장까지 우리 언급으로 센다. 반면 "가온"(가온그룹),
    // "원진"(WJ 원진성형외과)처럼 상호에서 잘라낸 약칭은 살려야 한다.
    // 석 자 이상은 이 규칙을 걸지 않는다 — "티오더", "한국전자기술연구원"처럼 상호와 글자가
    // 겹치지 않는 올바른 표기가 그쪽에 있다.
    if (/^[가-힣]{2}$/.test(t) && !brandSquashed.includes(s)) continue;
    if (out.some((x) => squash(x) === s)) continue;
    out.push(t);
    if (out.length >= 6) break;
  }
  return out;
}
