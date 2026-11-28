---
name: humanizer
description: Remove signs of AI-generated writing from Korean and English copy (homepage, IR deck, docs, marketing, and product UI) while preserving founder voice, factual accuracy, and Ainventory project guardrails. Use when the user invokes /humanizer or asks to make text sound more natural and less AI-written.
metadata:
  origin: Ainventory
  based_on: Wikipedia Signs of AI Writing / blader/humanizer
---

# Humanizer — AI 문체 제거 및 창업자 톤 교정 스킬

홈페이지, IR 사업계획서, 제안서, 제품 UI 및 문서에서 **AI가 쓴 티(번역투·버즈워드·기계적 반복·문서 간 불일치)**를 찾아내고, 창업자나 실제 사람이 직접 쓴 것처럼 담백하고 신뢰감 있는 한국어·영어로 다듬습니다.

---

## When to Activate

- 사용자가 `/humanizer`를 호출할 때
- **UI 수정 작업 후 업로드(Git 커밋/푸시, PR, 배포, Stitch 업로드)하거나 사용자에게 결과물(미리보기, 스크린샷, Stitch 시안, 작업 요약)을 공유하기 전** ([`.agent/rules/web/humanizer-ui-gate.md`](../../rules/web/humanizer-ui-gate.md) 필수 법칙)
- 앱 UI(`src/App.jsx`, `src/components/**`, `src/utils/i18n.ts`), 홈페이지(`src/data/content.ts`, `site/index.html`, `src/site/**`), IR 데크(`docs/ir-deck/`), 사업계획서(`docs/*.md`)의 문구가 어색하거나 AI 느낌이 날 때
- 투자자나 고객 대상 문서를 배포하기 전 최종 카피 검수를 할 때

---

## Core Workflow (2-Pass Process)

> **UI 수정 게이트 모드 (`.agent/rules/web/humanizer-ui-gate.md`)**: 사용자가 요청한 UI 수정 작업에서 **새로 추가하거나 바꾼 문구**는 업로드나 결과 공유 전에 바로 교정해 반영합니다. 단, 이번 작업 범위 밖의 기존 문구나 **대표님 직접 작성 보호 카피**는 아래 Pass 1 승인 절차를 거치지 않고 임의로 덮어쓰지 않습니다.

### Pass 1 — 전수 진단 & 수정 제안서 작성 (승인 우선 원칙)
단독 카피 교정 작업에서 사용자가 "바로 수정해줘"라고 명시하지 않는 한, **실제 파일을 덮어쓰기 전에 먼저 Before / After 수정 제안서를 공유해 승인**을 받습니다.

1. 대상 파일(앱 UI, 홈페이지, IR 데크, 문서 등)을 전수 읽고, 자동화 테스트(`tests/unit/siteContent.test.ts`, `tests/unit/syncIrDeck.test.ts`)의 제약 조건을 먼저 확인합니다.
2. 아래 **24대 AI 문체 패턴**과 **문서 간 수치·사실 불일치**를 기준으로 실제 문제가 있는 구간만 선별합니다. (이미 자연스러운 문장은 억지로 고치지 않습니다.)
3. 제안서를 아래 우선순위로 정리해 공유합니다.
   - **A. 불일치·오해 문구 (최우선)**: 문서 간 숫자 불일치, 오독 위험 표현(예: `EXIF 0% 제거`)
   - **B. 제품 UI 및 홈페이지 카피 (KO/EN)**: 번역투, 버즈워드, 내부 용어 정리
   - **C. IR 데크 카피 (KO/EN)**: 슬라이드별 문장 교정 및 영문 사전 연동
   - **D. 기타 문서 (선택)**

### Pass 2 — 승인 항목 반영, 리듬 검수 & 자동 검증
1. 사용자가 **보존을 요청한 문구는 단 한 글자도 건드리지 않고**, 승인된 항목만 반영합니다.
2. **소리 내어 읽기 점검(Founder Voice Pass)**: *"창업자가 투자자나 고객 앞에서 직접 이렇게 말할까?"*를 기준으로 문장 길이와 호흡을 다양화합니다.
3. 앱 UI 또는 홈페이지를 수정했다면 `src/utils/i18n.ts` 및 `src/data/content.ts`의 한영 번역 쌍을 맞추고, IR 데크를 수정했다면 반드시:
   - `docs/ir-deck/ir-deck-i18n.js`의 `TEXT_EN` · `RICH_HTML_EN`에 변경된 모든 국문 키를 1:1 반영 (누락 키 0건 확인)
   - `npm run ir:sync` 및 `npm run ir:sync:check` 실행 (호스팅 `site/public/ir/` 무드리프트 동기화)
   - `node --experimental-strip-types --test tests/unit/siteContent.test.ts tests/unit/syncIrDeck.test.ts` 및 `npm run verify:quick` 검증

---

## 24 AI Writing Patterns Checklist (KO & EN)

### 1. 내용·과장 패턴 (Content & Puffery)
1. **과도한 의미 부여**: `~로 부상하고 있습니다`, `패러다임을 바꾸는`, `pivotal`, `testament`, `transformative` → 구체적 사실과 근거로 대체
2. **검증 없는 최상급 과장**: `유일한`, `압도적인`, `업계 최초`, `revolutionary` → 비교 범위와 근거를 명시 (`비교 대상 10개 앱 중...`)
3. **기계적 논문 요약 템플릿**: `[저자(연도)]은/는 ~함을 입증/지적/규명/증명했습니다` 반복 → 결론·숫자를 먼저 쓰고 출처를 짧게 괄호로 표기
4. **홍보성 버즈워드**: `4중 수익 엔진`, `케어 인텔리전스`, `플라이휠`, `생태계`, `effortlessly`, `seamless`, `cutting-edge` → 평범하고 명확한 단어(`4가지 수익 모델`, `세탁 · 관리 안내`)로 치환
5. **모호한 출처 인용**: `전문가들은`, `다수의 연구가`, `industry observers note` → 실제 연구명·수치로 구체화하거나 삭제
6. **상투적 결론·병목 마무리**: `단 하나의 OS로 모든 문제를 한 번에 해결합니다` → 구체적 연결 방식 서술

### 2. 어휘·문법 패턴 (Language & Grammar)
7. **AI 빈출 어휘**:
   - KO: `파편화된`, `고착화`, `증폭`, `원천 차단`, `최상위 설계 제약`, `전수 감사`, `핵심 결핍률`, `침해감`, `처분 마찰`, `인지 부하`, `미인지율`
   - EN: `delve`, `tapestry`, `leverage`, `foster`, `vibrant`, `underscore`, `effortlessly`, `siloed`, `high-intent demand`
8. **동사 부풀리기 (Copula Avoidance)**: `~의 역할을 담당하고 ~를 구동합니다`, `serves as`, `stands as` → `~를 맡고`, `~입니다`, `is`
9. **부정 병렬 상투구**: `단순한 ~가 아니라 ~입니다`, `Not just X — it's Y` → 핵심 주장만 직설적으로 표현
10. **억지 3단 대칭 (Rule of Three)**: 리듬을 맞추려고 무리하게 3개 항목을 끼워 넣거나 어색하게 명사 종결
11. **불필요한 동의어 돌려쓰기**: 같은 대상을 한 문단에서 3~4개 다른 용어로 바꿔 부르는 습관 제거
12. **가짜 범위 표현**: `from X to Y`가 실제 연속 범위가 아닌데 장식으로 쓰인 경우 정리

### 3. 문체·번역투 패턴 (Style & Translationese)
13. **엠대시(`—`) · 화살표(`→`) 남발**: 문장 호흡을 끊는 기호 대신 자연스러운 접속어·마침표 사용
14. **가운뎃점(`·`) 과밀 나열**: 명사 4~5개를 가운뎃점으로만 묶은 개조식 문장을 읽히는 문장으로 풀어쓰기
15. **볼드 소제목 불릿 도배**: 모든 항목이 `**핵심 키워드:** 설명`으로 반복되는 기계적 구조 완화
16. **영문 프롬프트 직역체**: 국문 슬라이드에 `Peer`, `실존 Peer`, `White Space` 등이 어색하게 섞인 표현을 자연스러운 한국어로 정돈
17. **과도한 대문자·Title Case**: 강조할 필요 없는 일반 문구의 남발 자제
18. **장식용 이모지·특수기호 남발**: 애플 HIG 미니멀 톤에 어긋나는 `🚀`, `✨`, `★` 등 자제

### 4. 커뮤니케이션·정합성 패턴 (Artifacts & Consistency)
19. **챗봇 말투 잔재**: `물론입니다`, `좋은 질문입니다`, `아래와 같습니다` 등 대화체 서론 제거
20. **방치된 구버전 수치·플레이스홀더**: 실제 코드/슬라이드 수와 맞지 않는 오래된 숫자 방치 점검
21. **문서 간 불일치**: 홈페이지 vs IR 데크 간 슬라이드 장수, 시장 수치, 테스트 수, 지원 플랫폼 불일치 교정
22. **의미 반전 오기**: `EXIF 0% 제거`(하나도 안 지웠다는 뜻으로 오독) 같은 표현 교정
23. **내부 개발 용어 유출**: 고객/투자자 화면에 `디지털 시드`, `착장 해시 캐시`, `가림 아티팩트` 등 내부 용어 노출 최소화
24. **단조로운 문장 리듬**: 모든 문장이 같은 길이·같은 종결어미로 끝나지 않도록 짧은 문장과 설명 문장을 섞어 자연스러운 호흡 유지

---

## Ainventory (iNVTRY) Project Guardrails (필수 준수)

이 프로젝트에서 `/humanizer`를 실행할 때는 아래 규칙을 **반드시** 지킵니다.

1. **대표님 직접 작성 카피 보호 (명시적 요청 없이 수정 금지)**:
   - 홈페이지 히어로 & IR 표지: `"어서 오세요, 당신의 인벤토리에"`, `"손 안의 디지털 옷장"`, `"The CyberTrunk"`, `"Welcome to your"`, `"쇼핑 전엔 내 옷과 비교하고, 날씨에 맞게 미리 입혀보고, 잠든 옷은 현금과 기부로."`
   - IR 목차(Slide 02) 및 마무리 슬라이드 대표 카피
2. **Three.js 3D 표기 규칙**: `docs/ir-deck/index.html`에서 `3D`는 반드시 같은 줄에 `Three.js`와 함께 표기합니다.
3. **금지어 & 비공개 정보 보호**:
   - 비속어/은어 `"누끼"` 사용 금지
   - 공개 홈페이지(`src/data/content.ts`, `site/index.html`)에 비공개 요금(`6,900`, `5~12%`, `3~8%`, `70%+`), 제휴사/경쟁사(`무신사`, `29CM`), AI 벤더명(`Gemini`) 노출 금지
4. **한국어 가운뎃점 띄어쓰기**: `src/data/content.ts` 및 `src/site/hud/architectureTechCatalog.ts`에서는 줄바꿈 오류 방지를 위해 한글 사이 가운뎃점에 반드시 공백(` · `)을 둡니다.
5. **IR 데크 96% 표기 규칙**: `docs/ir-deck/index.html`에서 `96%`는 Slide 08(핵심 기술)에 단 1회만 등장해야 합니다.
6. **테스트 & 동기화**: 수정 완료 후 `npm run ir:sync` → `npm run ir:sync:check` → `siteContent.test.ts` · `syncIrDeck.test.ts` 통과를 확인합니다.
