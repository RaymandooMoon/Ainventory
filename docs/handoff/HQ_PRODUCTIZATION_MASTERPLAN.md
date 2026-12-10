# Spatial AI HQ 상품화 고도화 마스터플랜 (10주 무료 공개 베타)

> 작성: CEO Julian "Anchor" Vance · 검토: CTO Marcus Han, ARO Claire Seo
> 기준 커밋: `66da39c` (+ 커밋하지 않은 모바일·줌 작업 15개 파일)
> 목표: **"내 AI가 지금 뭘 하는지 캐릭터로 보는 대시보드"** 로 무료 사용자 1만 명을 확보하는 것

---

## 1. 의장님과 합의한 12가지 결정

| # | 항목 | 결정 |
|---|---|---|
| Q1 | 판매 형태 | 하이브리드. 템플릿 사옥은 셀프 가입으로, 맞춤 사옥은 프리미엄 견적 상품으로 판매 |
| Q2 | 분리 | 단계적 분리. 지금은 같은 저장소에서 코드·DB·서브도메인만 나누고, **유료 고객 10곳이 되면 저장소·법인을 분리** |
| Q3 | 대상 | 개발팀 + 비개발 중소기업 + **유료 AI 툴 개인 사용자** (대량 확보가 목적) |
| Q4 | 연결 방식 | **MCP 원클릭 커넥터** + **OpenAI·Anthropic·Gemini 사용량·비용 API** (브라우저 확장·Zapier는 제외) |
| Q5 | 요금 | **무료 전용 베타**. 1만 명 달성 후 요금제 도입. 권한 구조(entitlements)는 지금 만들어 둠 |
| Q6 | 캐릭터 | **파츠 조합 아바타**. AI가 처음 연결될 때 **스스로 마음에 드는 조합을 골라 이유와 함께 사용자에게 제안**. 무료는 변경 불가, 유료는 변경 가능 |
| Q7 | 시장 | 한·영 동시 출시. 영어를 기본으로 Product Hunt·X·Reddit·MCP 디렉토리 공략 |
| Q8 | 가입 | Google + GitHub 로그인. iNVTRY 옷장 앱과 **계정 분리** |
| Q9 | 운영비 | **월 30만 원(약 $200) 상한**. 실시간 연결은 Cloudflare Durable Objects, 무료 Gemini 브리핑은 일일 상한 + 규칙 기반 요약 |
| Q10 | 실행 권한 | 베타는 **상태 보기 + 승인 요청 알림까지**. 실행은 고객 AI가 MCP로 결과를 받아 자기 환경에서 처리. 우리 서버는 고객 저장소 쓰기 권한 없음 |
| Q11 | 일정 | **10주**, 완성도 우선 |
| Q12 | 화면 | Meta **Muse Charm 같은 '캐릭터 한 명이 화면을 채우는' 참(Charm) 뷰** + **Android 홈 화면 위젯·Wear OS 워치** (Capacitor 네이티브 앱, 스토어 심사 포함) |

---

## 2. 코드 기준 현황 진단

### 2-1. 이미 있는 자산 (재사용)

| 자산 | 위치 | 상품화에서의 역할 |
|---|---|---|
| 화이트라벨 팩 스키마 | [officePackSchema.ts](file:///home/antigravity/RaymandooMoon/Ainventory/src/office-platform/officePackSchema.ts) | 템플릿 3종의 데이터 형식 |
| 납품 에디터 | [OfficeStudioEditorPage.tsx](file:///home/antigravity/RaymandooMoon/Ainventory/src/office-platform/OfficeStudioEditorPage.tsx) | 템플릿·맞춤 사옥 내부 제작 도구 (고객에게는 비공개) |
| MCP 도구 9종 | [officePlatformRouter.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/officePlatformRouter.js#L1665-L1830) | `office_report_work`, `office_request_approval`, `office_poll_commands` 등 그대로 계승 |
| API 키 암호화 (AES-256-GCM) | [aiCredentialService.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/aiCredentialService.js#L93-L130) | 사용자 OpenAI·Anthropic 관리자 키 보관 |
| Google OAuth | [googleOAuthService.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/googleOAuthService.js) | 로그인에 그대로 사용 |
| 결제 모듈 (Toss·PortOne) | [billingService.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/billingService.js) | 요금제 도입 시 재사용 (베타 기간에는 꺼 둠) |
| 푸시·분석·진행도 | `pushNotificationService.js`, `productAnalyticsService.js`, `progressionService.js` | 승인 알림, 가입 퍼널, 의상 해금 |
| 2D 프리렌더 엔진 + 카메라 수학 | `execSuiteRenderer.ts`, [stageCameraMath.ts](file:///home/antigravity/RaymandooMoon/Ainventory/src/office-platform/stageCameraMath.ts) | 사옥 뷰. 핀치 줌은 이번 모바일 작업에서 완성 |
| Capacitor 8 | `android/`, `@capacitor/haptics` | 네이티브 앱 껍데기 |

### 2-2. 상품화를 막는 공백 (코드로 확인)

| # | 공백 | 근거 | 영향 |
|---|---|---|---|
| G1 | 실시간 스트림이 서버 1대 메모리에서만 동작 | [officePlatformRouter.js L741-748](file:///home/antigravity/RaymandooMoon/Ainventory/server/officePlatformRouter.js#L741-L748) `store.subscribers` | Cloud Run이 서버를 늘리면 일부 사용자에게 이벤트가 오지 않음 |
| G2 | 사용자 가입·워크스페이스 개념 없음 | 팩 발행은 운영자 세션 전용 ([L1120](file:///home/antigravity/RaymandooMoon/Ainventory/server/officePlatformRouter.js#L1120)) | 셀프 가입 불가 |
| G3 | 승인 실행이 우리 `GITHUB_TOKEN`으로 동작 | [officePlatformExecutor.js L148](file:///home/antigravity/RaymandooMoon/Ainventory/server/officePlatformExecutor.js#L148) | 외부 사용자에게 그대로 열면 보안 사고. Q10에 따라 외부에는 끔 |
| G4 | MCP 엔드포인트가 정적 키 헤더 방식 | `x-office-api-key` | Claude·ChatGPT 커스텀 커넥터의 원클릭 연결은 **OAuth 2.1(MCP Authorization 규격)** 이 필요 |
| G5 | 스트림 토큰이 URL `?token=`으로 전달 | [ExecSuiteSlicePage.tsx L523](file:///home/antigravity/RaymandooMoon/Ainventory/src/dev-hq/exec-slice/ExecSuiteSlicePage.tsx#L523) | 접속 로그·Referer로 토큰이 샐 수 있음 |
| G6 | 캐릭터 3명 고정, 사원 최대 6명, 사무실 1곳에 그림 51장 수작업 | `public/assets/dev-hq/exec-slice/` (51장), 스키마 `agents.length > 6` | 사용자 1만 명 규모로 늘릴 수 없음 |
| G7 | 사용량·비용 데이터 수집 기능 없음 | 해당 어댑터 없음 | Q4의 핵심 가치가 비어 있음 |
| G8 | 핵심 파일이 2,100~2,600줄 (규칙 상한 800줄) | `execSuiteRenderer.ts` 2,632줄 · `OfficeStudioEditorPage.tsx` 2,156줄 · `ExecSuiteSlicePage.tsx` 2,107줄 | 참 뷰·위젯을 붙이면 유지보수가 무너짐 |
| G9 | 약관·개인정보처리방침·계정 삭제·데이터 보관 기간 없음 | — | 스토어 심사와 GDPR·PIPA 대응 불가 |
| G10 | 진행 중 작업 미반영 + 텔레메트리 이상 | 모바일·줌 15개 파일 미커밋, `agent-pulse` 응답 `officePlatformOk:false` | 0주차에 먼저 정리 |

---

## 3. 목표 아키텍처

```mermaid
flowchart LR
  subgraph Clients["사용자 화면"]
    WEB["hq.ainvtry.com 웹 / PWA<br/>참 뷰 · 사옥 뷰 · 대시보드"]
    APP["Capacitor 앱 com.ainvtry.hq<br/>Android 위젯 · Wear OS 타일"]
  end
  subgraph AITools["사용자의 AI"]
    MCPC["Claude Desktop · Claude Code · Cursor<br/>ChatGPT 커넥터 · Antigravity"]
  end
  subgraph Edge["Cloudflare"]
    W["Worker: /mcp (OAuth 2.1) · /ws"]
    DO["Durable Object<br/>워크스페이스당 1개<br/>WebSocket 유휴 대기 · 최근 이벤트 SQLite"]
    CDN["CDN: 템플릿·아바타 파츠 WebP"]
  end
  subgraph GCP["GCP Cloud Run (서울)"]
    API["server/hq/* REST<br/>계정 · 워크스페이스 · 권한 · 감사 로그"]
    POLL["사용량·비용 수집기<br/>OpenAI · Anthropic (15분 주기)"]
    DB[("PostgreSQL hq_* 스키마")]
  end
  MCPC -- "MCP 도구 호출" --> W --> DO
  WEB -- "WebSocket" --> DO
  APP -- "WebSocket + FCM 푸시" --> DO
  DO -- "서명된 내부 호출" --> API
  API --> DB
  POLL --> DB
  POLL -- "비용 이벤트" --> DO
  WEB --> CDN
  APP --> CDN
```

**설계 원칙**
- **실시간 = Durable Object.** 워크스페이스마다 DO 1개가 WebSocket을 받습니다. 연결이 쉬는 동안에는 과금이 거의 없어서 G1을 해결하면서 월 상한도 지킬 수 있습니다.
- **MCP 엔드포인트는 Worker로 옮깁니다.** OAuth 2.1과 동적 클라이언트 등록을 지원해서 Claude·ChatGPT에서 URL만 붙여 넣으면 연결되게 합니다(G4).
- **Cloud Run은 상태 원본만 맡습니다.** 계정·권한·감사 로그·사용량 수집처럼 느려도 되는 일만 처리합니다.
- **기존 `/api/office-platform/v1`은 iNVTRY 자사 테넌트용으로 유지**하고, 새 제품은 `/api/hq/v1`과 `hq.ainvtry.com`에서 시작합니다. 자사 테넌트는 6주차에 새 구조로 옮깁니다.

### 3-1. 데이터 모델 (PostgreSQL `hq_*`)

```mermaid
erDiagram
  hq_users ||--o{ hq_members : joins
  hq_workspaces ||--o{ hq_members : has
  hq_workspaces ||--o{ hq_agents : employs
  hq_workspaces ||--o{ hq_connector_credentials : stores
  hq_workspaces ||--|| hq_entitlements : grants
  hq_agents ||--o{ hq_usage_daily : accrues
  hq_workspaces ||--o{ hq_audit_log : records
  hq_users { text id PK; text provider; text email; text locale; timestamptz deleted_at }
  hq_workspaces { text id PK; text template_id; text plan; text region }
  hq_agents { text id PK; text workspace_id FK; text tool_kind; jsonb appearance; text appearance_reason; bool appearance_locked; text oauth_client_id }
  hq_connector_credentials { text id PK; text provider; text ciphertext; text masked_prefix }
  hq_entitlements { text workspace_id PK; int max_agents; bool appearance_change; int gemini_brief_daily; int retention_days }
  hq_usage_daily { text agent_id FK; date day; bigint tokens_in; bigint tokens_out; numeric cost_usd; int errors }
  hq_audit_log { bigint id PK; text actor; text action; jsonb meta; timestamptz at }
```

---

## 4. 워크스트림별 구현 내용

### W0. 진행 중 작업 반영 (0주차, 1~2일)
- 모바일·줌 15개 파일 반영. 검증 사진 11장은 모두 확인했고 결함은 없었습니다. `verify`, E2E 18건 재실행 → 커밋 → 배포 → 실서버 확인 순서로 진행합니다.
- `agent-pulse`의 `officePlatformOk:false` 원인을 확인합니다. 운영 키나 엔드포인트 문제인지 봅니다.
- `.agents/teamwork/`, `test-results/` 임시 폴더를 정리합니다.

### A. 제품 경계 · 계정 · 권한 (1~2주차)
- **[NEW]** `server/hq/` — `hqRouter.js`, `hqAuthService.js`(Google 재사용 + **GitHub OAuth 신규**), `hqWorkspaceService.js`, `hqEntitlements.js`, `hqAuditLog.js`
- **[NEW]** `src/hq/` — 새 제품 프런트엔드(`main.tsx`, 라우트: `/`, `/charm`, `/office`, `/connect`, `/settings`)
- **[NEW]** `site/hq/index.html` + Vite 멀티페이지 엔트리, Cloudflare 라우트 `hq.ainvtry.com`
- **[MODIFY]** [dbAdapter.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/dbAdapter.js) — `hq_*` 7개 테이블 마이그레이션
- 베타 권한 기본값: `max_agents: 6`, `appearance_change: false`, `gemini_brief_daily: 5`, `retention_days: 7`
- 계정 삭제·데이터 내보내기 API (G9, 스토어 심사 필수)

### B. 실시간 계층 → Cloudflare Durable Objects (1~3주차)
- **[NEW]** `workers/hq-realtime/` — `WorkspaceRoom` DO (WebSocket Hibernation API, 최근 이벤트 200건을 DO SQLite에 보관), `wrangler.toml` 바인딩
- WebSocket 접속은 **유효시간 60초짜리 일회용 티켓**(`POST /api/hq/v1/ws-ticket`)으로 받습니다. URL에 영구 토큰을 싣지 않습니다(G5).
- 워크스페이스당 이벤트 상한(분당 120건)과 DO 단위 레이트 리밋을 둡니다.
- 1주차 스파이크로 **동시 접속 1만 시뮬레이션 비용**을 측정합니다(k6 + wrangler tail). 월 상한을 넘을 것 같으면 2주차 초에 보고합니다.

### C. MCP 원클릭 커넥터 + 사용량·비용 (3~4주차)
- **[NEW]** `workers/hq-realtime/mcp.ts` — MCP Streamable HTTP + **OAuth 2.1 (PKCE·동적 클라이언트 등록)**. 에이전트마다 별도 클라이언트를 발급해서 AI 한 명 = 캐릭터 한 명으로 매칭합니다.
- 기존 도구 9종을 계승하고, 신규 도구 3종을 추가합니다.
  - `office_choose_appearance` — 첫 연결 시 파츠 카탈로그를 보고 스스로 외형을 고른 뒤 이유를 남기면 사용자에게 제안 카드가 뜹니다.
  - `office_report_usage` — 사용량 API가 없는 도구(Gemini 개인 키, 로컬 모델)는 AI가 직접 토큰 수를 보고합니다.
  - `office_get_approval` — 승인 결과를 받아 가서 고객 환경에서 실행합니다(Q10).
- `/connect` 화면: Claude Desktop·Cursor 딥링크, Claude Code 명령 한 줄, ChatGPT 커넥터 URL, Antigravity 설정 JSON을 **도구별 복사 버튼 1개**로 제공합니다.
- **[NEW]** `server/hq/usageCollectors/` — `openaiUsage.js`(Usage·Costs API, 관리자 키), `anthropicUsage.js`(Admin Usage·Cost API). 15분 주기로 `hq_usage_daily`에 쌓고, 키는 `encryptCredentialSecret`으로 암호화합니다.
- **[MODIFY]** [officePlatformExecutor.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/officePlatformExecutor.js) — 실행 기능을 iNVTRY 자사 워크스페이스로만 제한합니다(G3).

### D. 파츠 조합 아바타 + AI 자기 선택 (1~2주차 PoC → 5~6주차 양산)
- **가장 위험한 항목입니다. 1~2주차 PoC 결과로 진행 여부를 결정합니다.**
- 구조: 같은 리그(관절 위치 고정) 위에 `몸(피부 4) → 의상 8 → 헤어 8 → 액세서리 6`을 레이어로 겹칩니다. 포즈는 대기·걷기 4방향·타이핑·노트북 들기·참 표정 6종입니다.
- 나노바나나3로 **기준 포즈 시트를 레퍼런스로 고정한 뒤 파츠만 편집 생성**하고, 알파 정렬은 [pngAlphaUtils.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/pngAlphaUtils.js)로 자동 검사합니다(누끼·손 위치 결함 방지).
- **PoC 합격 기준**: 무작위 조합 20개 × 포즈 6종에서 레이어 어긋남 0건, 누끼 잔여물 0건(ARO 시각 QC).
- **불합격 시 대안**: 완성형 프리셋 24종(조합 대신 통짜 캐릭터)으로 출시하고, AI는 24종 중에서 고릅니다.
- **[NEW]** `src/hq/avatar/` — `avatarCatalog.ts`(파츠 메타, AI에게 보여줄 성격 태그), `avatarCompositor.ts`(OffscreenCanvas 합성 + 캐시)

### E. 템플릿 사옥 3종 + 엔진 모듈화 (2~6주차)
- 엔진 분할(G8): `execSuiteRenderer.ts`를 `camera/`, `layers/`, `actors/`, `hud/`, `input/`으로 나눠 파일당 800줄 미만으로 만듭니다. 동작 변경은 없고 E2E 결과가 그대로인지 확인합니다.
- 템플릿: ① **OLED Noir 임원실**(기존 자산 정리) ② **오픈 스튜디오 로프트**(최대 6인) ③ **홈 오피스**(1~2인 개인 사용자용). ②·③은 나노바나나3로 렌더링하고 Studio로 보정합니다.
- 아바타가 파츠 합성으로 바뀌므로 책상 그림은 **사람 없는 버전 + 소품 레이어**로 다시 만듭니다. 사무실당 그림 장수가 51장에서 약 25장으로 줄어듭니다.

### F. 참(Charm) 뷰 — 웹/PWA (4~6주차)
Muse Charm에서 가져올 핵심 경험을 우리 제품에 맞게 바꿉니다.

| Muse Charm | 우리 참 뷰 |
|---|---|
| 캐릭터 한 명이 화면 전체 | AI 한 명이 화면 전체. 좌우 스와이프로 다른 AI 전환 |
| 이름·외형·목소리 선택 | AI가 직접 고른 외형 + 이유 카드 (Q6) |
| 쓸수록 의상·애니메이션 변화 | 작업 완료 수·연속 근무일로 의상·소품 해금 (`progressionService` 재사용) |
| 뒤집으면 구르고, 충전하면 깜짝 반응 | 폰 기울이면 시선 이동, 흔들면 놀람, 길게 누르면 쓰다듬기 반응 (DeviceOrientation + Haptics) |
| 피젯 스피너·미니게임 | 승인 대기 중 미니 피젯 (기존 `/minigame` 자산 활용) |

- 상태 매핑: `WORKING`=타이핑 + 노트북 화면 켜짐, `APPROVAL_REQUEST`=손 들고 말풍선 + 진동, `BREAK`=커피, `ALERT`=걱정 표정 + 빨간 테두리, 비용 급증=지갑 아이콘 반응
- 핀치 아웃 → 사옥 전체 뷰로 줌 전환 (이번 줌 작업 재사용)
- **Stitch-First**: 참 뷰·대시보드·랜딩 시안 각 2종을 3주차에 의장님께 보여드리고, 선택하신 안으로 구현합니다.

### G. 네이티브 앱 · Android 위젯 · Wear OS (6~8주차)
- **[NEW]** 새 앱 ID `com.ainvtry.hq`. 옷장 앱 `com.ainventory.app`과 분리합니다(Q8, 법인 분리 대비).
- Android 홈 화면 위젯(Jetpack Glance): 대표 AI의 표정 + 상태 한 줄 + 승인 대기 수. 탭하면 참 뷰가 열립니다.
- Wear OS 타일 + 컴플리케이션: 상태 아이콘, 승인 알림 진동. **승인 버튼은 넣지 않습니다**(Q10: 결과는 AI가 받아 감).
- FCM 푸시: 승인 요청·오류 급증·비용 상한 도달 시 발송 (`pushNotificationService.js` 확장)
- iOS·Apple Watch는 이번 범위에서 빼고 10주 이후 검토합니다.

### H. 비용·남용 방지 (전 기간)
- 월 상한 $200: Cloud Billing 예산 알림 50%·80%·100%, Cloudflare 사용량 대시보드
- Gemini 브리핑은 워크스페이스당 하루 5회로 제한하고, 넘으면 규칙 기반 요약으로 대체합니다.
- 가입 남용 방지: OAuth 계정 나이·이메일 도메인 기준 점수, 워크스페이스당 에이전트 6명, IP별 레이트 리밋 ([rateLimitStore.js](file:///home/antigravity/RaymandooMoon/Ainventory/server/rateLimitStore.js) 재사용)

### I. 법무·신뢰 (5~7주차)
- 이용약관·개인정보처리방침 한·영 (GDPR·PIPA, 보관 기간 7일, 계정 삭제 즉시 파기)
- Play Console 데이터 보안 양식, 개인정보처리방침 URL
- [PRODUCTION_SECRETS_CHECKLIST.json](file:///home/antigravity/RaymandooMoon/Ainventory/docs/PRODUCTION_SECRETS_CHECKLIST.json)에 `pending`으로 등록: `HQ_GITHUB_OAUTH_CLIENT_ID/SECRET`, `HQ_CREDENTIAL_ENC_KEY`, `HQ_DO_INTERNAL_SIGNING_KEY`, `HQ_FCM_SERVICE_ACCOUNT`, `HQ_PLAY_UPLOAD_KEY`

### J. 출시·성장 (8~10주차)
- 랜딩 `hq.ainvtry.com` (Stitch 시안 → Humanizer 교정, 한·영)
- MCP 디렉토리 등록: 공식 MCP Registry, Smithery, mcp.so
- Product Hunt 공개(10주차), X·Reddit(r/ClaudeAI, r/cursor, r/LocalLLaMA) 데모 영상
- 퍼널 지표: 방문 → 가입 → 첫 AI 연결 → 7일 재방문 (`productAnalyticsService.js`)

### K. 품질 게이트 (각 워크스트림 종료 시)
- UPM: 새 화면·라우트·API를 `userProcessMap.ts`에 등록하고 `upm:sync` 후 pr-test-analyzer 교차 감사
- `npm run verify` + Playwright 모바일 E2E + ARO 시각 QC (사진은 매번 직접 확인)
- 보안 리뷰: OAuth 2.1 흐름, 티켓 재사용 차단, 키 암호화, 테넌트 격리 침투 테스트
- 부하 테스트: DO 동시 접속 1만, MCP 이벤트 초당 500건

---

## 5. 10주 일정과 단계별 통과 조건

```mermaid
flowchart LR
  W0["0주<br/>모바일 작업 반영<br/>텔레메트리 점검"] --> W12["1~2주<br/>계정·워크스페이스<br/>DO 스파이크<br/>아바타 PoC ★"]
  W12 --> W34["3~4주<br/>MCP OAuth 원클릭<br/>사용량·비용 수집<br/>Stitch 시안 선택 ★"]
  W34 --> W56["5~6주<br/>참 뷰 PWA<br/>아바타·템플릿 양산<br/>자사 테넌트 이전"]
  W56 --> W78["7~8주<br/>Capacitor 앱·위젯·워치<br/>Play 비공개 테스트 시작 ★<br/>법무 문서"]
  W78 --> W9["9주<br/>비공개 베타 50명<br/>부하·보안 점검"]
  W9 --> W10["10주<br/>Product Hunt 공개<br/>MCP 디렉토리 등록"]
```

| 주차 | 산출물 | 통과 조건 (★ = 의장님 결정 필요) |
|---|---|---|
| 0 | 모바일·줌 배포 | 실서버 모바일 핀치 줌 동작, 콘솔 오류 0 |
| 1~2 | 가입·워크스페이스·DO 실시간 | Google·GitHub 로그인 → 워크스페이스 생성 → WebSocket 수신 E2E 통과. ★ **아바타 PoC 합격 여부로 파츠 조합/프리셋 24종 결정** |
| 3~4 | MCP 원클릭·사용량 대시보드 | Claude Desktop·Cursor·ChatGPT에서 URL만 붙여 넣어 연결 성공. OpenAI·Anthropic 비용이 24시간 그래프로 표시됨. ★ **Stitch 시안 선택** |
| 5~6 | 참 뷰·템플릿 3종 | AI 첫 연결 → 외형 자기 선택 → 제안 카드 → 참 뷰 반영. 템플릿 3종 시각 QC 통과 |
| 7~8 | 네이티브 앱 | 위젯·워치에 상태가 반영되고 푸시가 30초 안에 도착. ★ **Play 비공개 테스트 시작 (아래 위험 R1)** |
| 9 | 비공개 베타 | 50명 중 첫 AI 연결 성공률 70% 이상, 치명 버그 0 |
| 10 | 공개 | Product Hunt 게시, 월 비용 추정치 $200 이하 |

---

## 6. 위험과 대응

| # | 위험 | 대응 |
|---|---|---|
| R1 | **Google Play 개인 개발자 계정은 테스터 12명이 14일 이상 비공개 테스트를 해야 프로덕션 출시가 가능**합니다. 조직 계정은 이 조건이 없지만 D-U-N-S 번호가 필요합니다. | 7주차 초에 비공개 테스트를 시작해야 10주차 출시가 가능합니다. 계정 종류는 아래 미결 질문 1에서 결정합니다. |
| R2 | 파츠 레이어 정렬 실패 (생성 이미지라 관절이 어긋날 수 있음) | 2주차 PoC 게이트, 불합격 시 프리셋 24종으로 전환 |
| R3 | ChatGPT·Claude 커넥터의 OAuth 요구사항 변경 | 3주차 첫날 최신 규격을 다시 확인하고, 커넥터별 연결 E2E를 매일 실행 |
| R4 | Gemini에는 개인 API 키 기준 사용량 조회 API가 없음 | 베타는 `office_report_usage`(AI 자가 보고)로 대체. GCP 프로젝트 사용자는 Cloud Monitoring 연동을 선택 기능으로 제공 |
| R5 | 무료 사용자 급증으로 비용 초과 | DO 유휴 대기, Gemini 일일 상한, 80% 도달 시 신규 가입 대기열 전환 |
| R6 | 10주 범위 과다 (네이티브 3종 + 아바타 양산) | 우선순위: 웹 참 뷰 > 위젯 > 워치. 워치는 9주차에 미완성이면 공개 후 1차 업데이트로 미룸 |
| R7 | 사용자 API 키 유출 | AES-256-GCM, 마스킹된 앞자리만 표시, 키는 읽기 전용 관리자 키로 안내, 감사 로그 기록 |

---

## 7. 남은 미결 질문 (승인 시 함께 답해 주세요)

> [!IMPORTANT]
> 1. **Play 개발자 계정**: 개인 계정(테스터 12명 × 14일 필요)과 조직 계정(D-U-N-S 필요, 테스트 조건 없음) 중 어느 쪽인가요? 추천은 **기존 계정이 개인이면 7주차 비공개 테스트 일정을 확정**하는 것입니다.
> 2. **제품명·도메인**: 작업명은 `hq.ainvtry.com`으로 두었습니다. 별도 브랜드명이 있으면 2주차 전까지 알려 주세요.
> 3. **베타 기간 외형 변경**: 베타는 전원 무료라 Q6 규칙대로라면 아무도 외형을 바꿀 수 없습니다. 추천은 **"베타 기간에 한 번만 다시 고르기 허용"** 입니다.

> [!WARNING]
> 새 제품의 실행 권한은 Q10 결정에 따라 **외부 워크스페이스에서 꺼 둡니다**. 지금 iNVTRY 자사 `/dev-slice`에서 쓰는 PR 머지·워크플로 실행은 자사 워크스페이스에서만 계속 동작합니다.

---

## 8. 검증 계획

### 자동 테스트
```bash
npm run verify                       # lint + typecheck + unit + build
npm run test:api                     # hq 라우터 · OAuth · 티켓 · 권한
npx playwright test tests/e2e/hq*.spec.ts   # 가입 → 연결 → 참 뷰 (ios-notch, android-foldable)
npm run upm:check && npm run verify:secrets && npm run verify:staged
npx wrangler dev + k6 run tests/load/do-10k.js   # DO 동시 접속 1만
cd android && ./gradlew :app:testDebugUnitTest :app:connectedDebugAndroidTest   # 위젯·워치
```

### 직접 확인 (의장님)
- 3주차: Stitch 시안 2종 비교 후 선택
- 4주차: 본인 Claude Desktop에 URL을 붙여 넣어 AI가 사옥에 나타나는지 확인
- 6주차: 폰에서 참 뷰 기울이기·흔들기·스와이프
- 8주차: Android 위젯과 워치에 승인 알림 도착 확인
