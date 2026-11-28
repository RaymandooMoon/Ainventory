---
trigger: always_on
---
> This file extends [i18n-and-copy.md](i18n-and-copy.md) and [stitch-first-ui.md](stitch-first-ui.md) with the mandatory **Humanizer Pre-Upload & Pre-Share UI Gate**.

# Humanizer UI Copy Gate (필수 법칙)

**앞으로 Ainventory의 모든 UI 수정 작업은 업로드(Git 커밋/푸시, PR, 배포, Stitch 업로드)하거나 사용자에게 결과물(미리보기, 스크린샷, Stitch 시안, 작업 요약)을 공유하기 전에 반드시 `/humanizer`로 교정한다.**

Every UI modification in Ainventory MUST pass a `/humanizer` copy review ([`.agent/skills/humanizer/SKILL.md`](../../skills/humanizer/SKILL.md)) before uploading anywhere (Stitch, Git push/PR, production deploy) or sharing previews, screenshots, variants, or summaries with the user.

## 적용 범위 (Scope)

- **적용 대상**: 사용자에게 보이는 문구나 보조 텍스트가 추가되거나 바뀌는 모든 UI 수정 작업
  - 앱 UI: `src/App.jsx`, `src/components/**`, `src/app/**`, `src/utils/i18n.ts`, `src/minigame/**`
  - 공식 사이트: `site/**`, `src/site/**`, `src/data/content.ts`, `src/site/hud/**`
  - IR 데크 및 웹 문서: `docs/ir-deck/**`, `site/public/ir/**`
  - Stitch 시안 및 프롬프트: `.stitch/**` (시안 생성 및 수정 프롬프트, 추출 HTML, 다운로드된 시안 문구)
  - 대상 요소: 제목, 버튼과 배지, 안내/오류/빈 화면 문구, 모달과 시트 설명, 툴팁, 접근성 라벨(`aria-label`, `alt`, `<title>`, 메타 태그), 한영(KO/EN) 번역 쌍
- **예외 대상**: 사용자에게 보이는 문구나 접근성 텍스트를 전혀 건드리지 않는 순수 백엔드 로직, 빌드 설정, 단순 CSS 여백이나 3D 셰이더 수정

## 필수 실행 절차 (Mandatory Workflow)

1. **UI 수정 직후 Humanizer 교정 실행**
   - 변경된 모든 국문과 영문 문구를 [`.agent/skills/humanizer/SKILL.md`](../../skills/humanizer/SKILL.md)의 **24가지 AI 문체 체크리스트**와 [`.agent/rules/web/i18n-and-copy.md`](i18n-and-copy.md)의 **한국어 카피 5대 기준**으로 점검한다.
   - 번역투, 과장된 홍보 표현, 내부 개발 용어, 엠대시(`—`)나 화살표(`→`) 남발, 어색한 가운뎃점 나열, 챗봇 말투, 오래된 수치, 의미 반전 표현을 자연스러운 사람 말투로 다듬는다.
2. **보호 문구 및 승인 경계 준수**
   - **이번 UI 수정에서 새로 작성하거나 바꾼 문구**: 업로드나 공유 전에 바로 교정해 AI 티가 나는 초안이 외부나 사용자에게 나가지 않게 한다.
   - **기존에 손대지 않은 문구 또는 대표님 직접 작성 카피**(히어로 `"어서 오세요, 당신의 인벤토리에"`, `"손 안의 디지털 옷장"`, `"The CyberTrunk"`, `"Welcome to your"`, `"쇼핑 전엔 내 옷과 비교하고, 날씨에 맞게 미리 입혀보고, 잠든 옷은 현금과 기부로."`, IR 목차와 마무리 슬라이드): 임의로 덮어쓰지 않고 Before / After 제안서(Pass 1)로 먼저 승인을 받는다.
   - Ainventory 고정 가드레일(공개 카피 내 `"누끼"`나 비공개 가격, 제휴사, AI 벤더명 금지 / `src/data/content.ts`와 `architectureTechCatalog.ts` 한글 가운뎃점 띄어쓰기 ` · ` / IR 데크 `Three.js 3D` 병기 및 Slide 08 `96%` 1회 표기)을 반드시 유지한다.
3. **한영 동기화, 소리 내어 읽기 점검, 자동 검증**
   - 국문을 고쳤다면 대응 영문 사전(`src/utils/i18n.ts`, `src/data/content.ts`, `docs/ir-deck/ir-deck-i18n.js`)을 함께 맞춘다.
   - 최종 문장을 소리 내어 읽으며 어색한 호흡이나 중복 표현이 없는지 확인한다.
   - IR 데크를 수정했다면 `npm run ir:sync`와 `npm run ir:sync:check`를 실행하고, 업로드 전 `npm run verify:quick`(단위 테스트 `siteContent.test.ts`, `syncIrDeck.test.ts` 포함) 통과를 확인한다.
4. **교정 완료 후 업로드 및 사용자 공유**
   - 위 1~3단계를 마친 뒤에만 Stitch 업로드, 미리보기와 스크린샷 공유, Git 커밋/푸시, PR 생성, 배포를 진행한다.
   - 사용자에게 결과를 공유할 때는 Humanizer 교정을 마쳤다는 사실과 주요 문구 수정 사항(또는 가드레일로 유지한 항목)을 짧게 함께 알린다.

## 게이트 시점 (Mandatory Gates)

| 시점 | 차단 기준 (Humanizer 교정 완료 전 금지) |
| :--- | :--- |
| **1. Stitch 시안 생성, 업로드, 공유 전** | 프롬프트, 추출 HTML, 생성 시안의 UI 문구를 교정하기 전에 Stitch에 업로드하거나 시안을 사용자에게 공유하지 않는다. |
| **2. 사용자 미리보기, 스크린샷, 결과 공유 전** | 화면 문구, 오류와 빈 상태, 접근성 라벨, 한영 쌍 교정을 끝내기 전에 스크린샷, 프리뷰, 작업 완료 보고를 공유하지 않는다. |
| **3. Git 커밋/푸시, PR, 배포 전** | 카피 교정, 한영 동기화, 관련 동기화 스크립트(`ir:sync`) 및 `npm run verify:quick` 통과를 확인하기 전에 업로드하지 않는다. |

## 예외 (Exceptions)

사용자가 특정 초안이나 빠른 실험을 위해 `"휴머나이저 생략"` 또는 `"skip humanizer"`를 명시한 경우에만 이 게이트를 건너뛴다. 그 외 모든 UI 수정에는 예외 없이 적용한다.
