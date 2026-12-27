# iNVTRY (Ainvtry) IR 사업계획서 데크 (`docs/ir-deck/`) — v5.4 (Live App 5종 · Official Site 3D · Stitch Infographic · KO/EN · Light/Dark · 24장)

## v5.4 주요 특징
- **실구동 앱 5종 + 공식 홈페이지 콘텐츠 전면 통합 (48종 라이브 캡처 자동 스왑)**: `www.ainvtry.com/app` 5개 전 화면(360° 7겹 피팅 · 270벌 옷장 · OOTD 캘린더 출석 스트릭 · 100% 활용률 CPW 통계 · 0B 얼굴 볼트)과 `www.ainvtry.com` 공식 홈페이지 7개 스테이지(Three.js 3D 히어로 · 라이브 스튜디오 · 4대 보안 3D 스택 · 실시간 기상 Google API × Three.js 3D · 6대 벤치마크 3D 필라 · Three.js 3D 마네킹 케어 · 3D `iNVTRY LOOP` 비즈니스 모델), 4겹 배경 제거 의류 에셋, 6컷 여정 말풍선 및 FAQ까지 전 슬라이드에 걸쳐 언어(`KO/EN`) × 테마(`Light/Dark`)로 실시간 전환됩니다.
- **인포그래픽 중심 전면 개편 (24장 맞춤형 SVG)**: 5-Node 순환 오빗, 4-Act 비주얼 로드맵, 라디얼 KPI 게이지, 6대 단절 게이지, 6→1 라이브 앱 허브 수렴도, `-96%` 4겹 압축 랩, 3-Zone 방화벽 도식, 동심원 TAM/SAM/SOM + 성장 차트, 2×2 백색지대 + 도트 매트릭스, 실화면 내장 4단 수익 스택, `iNVTRY LOOP` + `70%+` 마진 게이지, 6-Layer 스택, 3→1 퍼널, 단독 구축 증거 갤러리, `18M Runway` 도넛 + 가치 변곡 계단을 순수 CSS 변수 SVG로 구현했습니다.
- **완전한 한/영 (`KO | EN`) 실시간 전환 (`ir-deck-i18n.js`)**: 24장 전체 텍스트, 인라인 SVG `<text>`, 36개 `data-ir-bind` 실시간 동기화 수치, 툴바·목차·PDF 제목까지 한국어/영어로 즉시 전환합니다.
- **OLED Noir Dark ↔ Atelier Paper Light 트윈 테마**: `#050507` OLED Noir + `#D6B889` Champagne Gold와 `#F6F3EC` Atelier Linen + `#9E7B46` Champagne Bronze를 View Transitions 원형 확산과 함께 즉시 전환하며, 단축키(`←`/`→`, `L` 한/영, `T` 라이트/다크, `R` 16:9·4:3) 및 URL 쿼리(`?lang=ko|en&theme=light|dark&mood=luxury|aurora&ratio=16-9|4-3&view=deck|scroll&slide=1..24`)를 지원합니다.
- **정확한 기술 용어 정책 (`Three.js` 전용 3D 표기)**:
  - 실제 포토리얼 가상 피팅 모델은 **8방향 멀티앵글 2D VTON**으로, 플랫폼은 **디지털 순환 옷장 OS**로 정직하게 표기합니다.
  - **`3D` 표기는 `Three.js`를 실제 사용하는 영역**(Three.js 3D 아바타·SpringBone 물리, Three.js 3D 우산·바람 기상 스테이지, Three.js 3D 공식 웹/실크 셰이더)에만 엄격히 사용합니다.
- **앱 · 홈페이지 자동 배치 동기화 (Living IR Deck)**:
  - [`scripts/sync-ir-deck.mjs`](../../scripts/sync-ir-deck.mjs)가 실제 코드베이스(`package.json`, `src/data/content.ts`, `tests/**`, `site/public/assets/**`)를 읽어 [`ir-deck.data.json`](./ir-deck.data.json)과 [`index.html`](./index.html)의 `data-ir-bind` 슬롯을 비파괴 자동 갱신하고 `site/public/ir/`에 미러링합니다.
  - 로컬 수동 배치: `npm run ir:sync` (동기화 실행) / `npm run ir:sync:check` (드리프트 검증)
  - 자동 CI 배치([`.github/workflows/ir-deck-sync.yml`](../../.github/workflows/ir-deck-sync.yml)): `main` 브랜치에 앱/웹 변경사항 푸시 시 자동 실행 + 매주 월요일 09:00 KST 정기 배치 + GitHub Actions 수동 1클릭 실행 지원
- **미리보기 이미지 수동 재촬영 ([`scripts/capture-previews.mjs`](../../scripts/capture-previews.mjs))**:
  - 이미 실행 중인 앱·사이트 서버를 열어 `site/public/assets/previews/*.webp` 및 `/ceo`용 `p-clos-*.webp`, `p-fitt-*.webp`와 동일한 파일명·크기로 `--out` 디렉터리에만 저장합니다(서버는 직접 띄우지 않으며, `--app`·`--site`는 루프백 주소 `127.0.0.1`·`localhost`·`::1`만 허용하고 지정한 두 서버 외 외부 요청·WebSocket 차단, 두 서버의 다른 출처 리다이렉트 시 실행 중단, 서울 맑은 저녁 고정 날씨·위치 응답을 사용합니다).
  - 두 서버는 스크립트가 서버 내부에서 호출하는 외부 요청을 볼 수 없으므로 반드시 실제 API 키(live key) 없이 띄워야 합니다.
  - 전체 촬영: `npm run previews:capture -- --app http://127.0.0.1:4173 --site http://127.0.0.1:4174 --out /tmp/previews`
  - 일부 선택 촬영: `npm run previews:capture -- --app http://127.0.0.1:4173 --site http://127.0.0.1:4174 --out /tmp/previews --only app-closet,site-hero,p-clos`
  - `--only`에는 기본 이름(`app-closet`, `app-fitting-live`, `app-weather`, `app-stats`, `app-calendar`, `app-profile`, `site-hero`, `site-about-loop`, `site-specs-pillars`, `site-live-studio`, `p-clos`, `p-fitt`) 또는 `.webp`를 뺀 전체 파일명을 쉼표로 구분해 넘길 수 있습니다.
  - WebP 인코딩은 설치된 `sharp`를 우선 사용하고, 없을 때만 브라우저 캔버스(`image/webp`, quality `0.82`)로 대체합니다. 파일별 크기(KB)와 해상도를 한 줄씩 출력하며, 촬영 실패 또는 해상도 불일치 시 오류 메시지와 함께 0이 아닌 코드로 종료합니다.
  - 촬영 결과를 실제 경로로 옮기는 작업과 `npm run ir:sync` 실행은 수동으로 확인한 뒤 진행합니다.
- **공식 홈페이지 · 메인페이지 4종 실크 테마(구슬 제외)**: [`src/components/auth/loginThreeScenes.ts`](../../src/components/auth/loginThreeScenes.ts)의 Three.js 3D 실크 셰이더에서 구슬(`uMarbleOpacity=0`)을 제외한 4종 배경(`assets/bg/silk-{luxury,aurora}-{light,dark}.webp`)과 프로스티드 글래스 카드를 적용했습니다.
- **듀얼 비율 네이티브 전환**: 상단 툴바 또는 URL 쿼리(`?ratio=16-9` / `?ratio=4-3`)로 `16:9` (`1280×720`)와 `4:3` (`1024×768`)을 즉시 전환합니다.

## 자동 연동되는 항목 (`data-ir-bind`)
| 항목 | 원본 소스 | IR 데크 반영 슬라이드 |
| :--- | :--- | :--- |
| **패키지 버전** (`React`, `Vite`, `Express`, `Capacitor`, `Three.js`) | `package.json` | Slide 01, 08, 14 |
| **자동화 테스트 수** (스위트·케이스 전수 집계) | `tests/**/*.{test,spec}.*` | Slide 01, 02, 03, 14 |
| **6단계 사용자 여정 상태** (`LIVE` / `LIVE+` / `TO-DO`) | `src/data/content.ts` (`SITE_COPY.ko.journey`) | Slide 06 |
| **로드맵 단계 완료 상태** (`PHASE 01·02·03`) | `src/data/content.ts` (`SITE_COPY.ko.vision`) | Slide 15 |
| **EXIF/배경 -96% 압축 실측 용량** (`KB`) | `site/public/assets/garments/beige-trench.*` | Slide 01, 08, 13 |
| **공식 도메인 · 대표자 · 연락처 · 기준월** | `src/data/content.ts` (`SITE_META`) + `git` | Slide 01, 16, 18 |

> 수동 작성한 IR 문구 및 `[TBD]` 투자자 입력 항목은 동기화 시 절대 덮어쓰지 않습니다.

## 제출 전 기입 항목 (`[TBD]`)
- **Slide 10**: SOM 3개년 목표 MAU / GMV
- **Slide 12–13**: 베타 이후 3개년 손익 수치 (Pro 가격 확정: 월 ₩6,900 · 연 ₩59,000, 결제 테스트 모드)
- **Slide 16**: 대표자 핵심 경력·학력 2~3줄 (사업자 현황: 법인 설립 준비 중으로 기재됨)
- **Slide 17**: 희망 투자 유치 금액(`[TBD] 억원`) 및 18개월 목표 MAU (유치 시점: 2027년 상반기로 기재됨)

## Phase 2 예정 산출물 (HTML 최종 승인 후 생성)
- `16:9` / `4:3` 인쇄용 고해상도 **PDF** 2종 (동일 실크 배경 포함)
- `16:9` / `4:3` 편집 가능한 **PowerPoint (`.pptx`)** 2종 (동일 실크 마스터 배경 포함)
