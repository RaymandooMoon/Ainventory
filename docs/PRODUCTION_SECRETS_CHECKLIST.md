# iNVTRY 운영 환경 시크릿 · 환경변수 설정 체크리스트

> 이 문서는 [`docs/PRODUCTION_SECRETS_CHECKLIST.json`](PRODUCTION_SECRETS_CHECKLIST.json)에서 자동 생성됩니다(`npm run secrets:sync`).
> 새로운 운영 시크릿이 추가되어 `main`에 반영될 때마다 GitHub Actions([`pending-secrets-notify.yml`](../.github/workflows/pending-secrets-notify.yml))가 미등록 항목을 모아 대표님 이메일(`raymond@ainvtry.com`)로 자동 발송합니다.

- **최종 갱신일**: `2026-12-22`
- **미등록(대기) 항목**: **52건** (P0: 8건 · P1: 20건 · P2: 24건)
- **체크리스트 내 완료 항목**: 12건
- **GitHub Secrets 설정 경로**: https://github.com/RaymandooMoon/Ainventory/settings/secrets/actions
- **GCP Secret Manager 경로**: https://console.cloud.google.com/security/secret-manager?project=ainventory-514018

---

## 10초 빠른 시작: 자동 이메일부터 먼저 켜기

현재 Cloud Run에 이미 연결된 **Resend API 키**(`AINVENTORY_RESEND_API_KEY`) 1개만 GitHub Actions Secret에 복사하면, 앞으로 새 시크릿이 생길 때마다 모아서 이메일로 받아보실 수 있고 매일 08:00 KST CBT 브리핑 메일도 활성화됩니다.

```bash
# 1) GitHub Actions Secret에 Resend API 키 등록 (자동 이메일 활성화)
gh secret set RESEND_API_KEY --repo RaymandooMoon/Ainventory

# 2) 등록 직후 체크리스트 이메일 즉시 시험 발송
gh workflow run pending-secrets-notify.yml --repo RaymandooMoon/Ainventory
```

---

## P0 · 자동 이메일 및 CBT 일일 배치 (가장 먼저 등록 추천)

이 항목들을 등록하면 새 시크릿 자동 알림과 매일 08:00 KST CBT 브리핑이 바로 동작합니다.

| 상태 | 키 이름 | 등록 위치 | 용도 및 활성화 기능 | 발급 / 설정 방법 |
| :---: | :--- | :--- | :--- | :--- |
| ✅ 완료 | `RESEND_API_KEY` | GitHub Actions Secret | 이 시크릿 체크리스트 자동 이메일 발송과 매일 오전 8시 CBT 일일 브리핑 이메일을 켭니다. (등록 완료) | 이미 Cloud Run Secret Manager(AINVENTORY_RESEND_API_KEY)에 등록된 Resend API 키를 그대로 복사해 등록하세요. |
| ✅ 완료 | `CBT_BATCH_API_TOKEN` | GitHub Actions Secret, GCP Secret Manager (Cloud Run) | 매일 08:00 KST CBT 피드백 자동 분류·리텐션 브리핑과 07:30 KST 날씨 코디 알림 배치의 API 인증에 사용합니다. (등록 완료) | `./scripts/setup-cbt-batch-sync.sh --enable-scheduler --trigger-triage` 실행 시 무작위 64자 토큰을 자동 생성해 GCP Secret Manager·Cloud Run·GitHub Secrets 양쪽에 동일 등록하고 누적 피드백까지 즉시 동기화합니다. |
| ✅ 완료 | `GITHUB_ACTIONS_DISPATCH_TOKEN` | GCP Secret Manager (Cloud Run) | 대표님이 CBT 브리핑 이메일 또는 관리자 화면에서 [승인 · 안티 개발·배포] 버튼을 누르면 Cloud Run이 GitHub Actions(cbt-approved-dev-deploy.yml)를 즉시 실행하고 이슈 라벨을 기록할 때 사용합니다. (등록 완료) | GitHub Settings -> Developer settings -> Fine-grained personal access tokens에서 RaymandooMoon/Ainventory 리포지토리 전용으로 Actions(Read and write), Issues(Read and write), Contents(Read) 권한 토큰을 발급한 뒤 `./scripts/setup-cbt-approval-dispatch.sh`를 실행해 Cloud Run에 연결하세요. |
| ⬜ 미등록 | `GEMINI_API_KEY` | GitHub Actions Secret | 매일 아침 배치에서 CBT 테스터 피드백을 AI로 자동 분류·요약하고 대표님 확인 항목을 추려냅니다. | Cloud Run(AINVENTORY_GEMINI_API_KEY) 또는 Google AI Studio의 기존 Gemini API 키를 그대로 등록하세요. |
| ⬜ 미등록 | `CBT_FOUNDER_EMAIL` | GitHub Actions Secret | CBT 브리핑 및 미등록 시크릿 체크리스트 수신 이메일을 지정합니다. 미설정 시 기본값(raymond@ainvtry.com)으로 발송됩니다. | 수신 이메일 주소를 그대로 입력하면 됩니다. (여러 주소는 쉼표로 구분) |
| ⬜ 미등록 | `GMAIL_USER / GMAIL_APP_PASSWORD` | GitHub Actions Secret | 코드 푸시 직후 Gmail SMTP로 즉시 알림 메일을 받고 싶을 때 사용합니다. (Resend만 사용한다면 생략 가능) | Google 계정 -> 보안 -> 2단계 인증 -> 앱 비밀번호 16자리 발급 후 등록하세요. |
| ⬜ 미등록 | `POSSESSION_PROOF_SECRET` | GCP Secret Manager (Cloud Run) | 라이브 카메라 실물 촬영 증빙 토큰(pop1 HMAC-SHA256) 서명 및 검증에 사용합니다. 미설정 시 서버 OAuth 상태 시크릿에서 도메인 분리 파생 키로 안전 폴백됩니다. | 터미널에서 무작위 64자 시크릿을 생성해 GCP Secret Manager(AINVENTORY_POSSESSION_PROOF_SECRET)에 등록하세요. |
| ⬜ 미등록 | `AI_CREDENTIAL_ENCRYPTION_KEY` | GCP Secret Manager (Cloud Run) | OpenRouter OAuth PKCE로 연결한 사용자의 API 키를 DB에 AES-256-GCM으로 암호화 저장하는 32바이트 마스터 키입니다. | 터미널에서 32바이트 hex 키(`openssl rand -hex 32`)를 생성해 GCP Secret Manager(AINVENTORY_AI_CREDENTIAL_ENCRYPTION_KEY)에 등록하세요. |
| ⬜ 미등록 | `MCP_OAUTH_SIGNING_SECRET` | GCP Secret Manager (Cloud Run) | ChatGPT·Claude 연동용 Ainventory Remote MCP Server의 OAuth 2.1 인가 코드·리프레시 토큰 서명 및 해시에 사용합니다. | 터미널에서 무작위 64자 시크릿을 생성해 GCP Secret Manager(AINVENTORY_MCP_OAUTH_SIGNING_SECRET)에 등록하세요. |
| ✅ 완료 | `CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID` | GitHub Actions Secret | main 브랜치 푸시 시 GitHub Actions(`deploy-cloudflare-workers.yml`) 단일 파이프라인이 `dist-site`를 빌드해 `https://ainvtry.com` 및 `/app`을 Cloudflare Workers로 자동 배포합니다(중복 방지를 위해 Cloudflare 대시보드 Workers Builds Git 연동은 해제 유지). | Cloudflare Dashboard -> My Profile -> API Tokens -> 'Edit Cloudflare Workers' 템플릿으로 토큰 발급, Account ID는 Workers & Pages 우측 사이드바에서 복사해 GitHub Repository Secrets에 등록하세요. |
| ⬜ 미등록 | `DEV_BOARD_INGEST_TOKEN_SHA256` | Cloudflare Worker Secret | 개발 현황판에 활동을 보낼 때 발신자를 확인합니다. Worker에는 SHA-256 해시만 등록합니다. | 원본 토큰은 라우팅 머신에만 보관하고 그곳에서 SHA-256 해시를 64자리 16진수로 계산하세요. |
| ⬜ 미등록 | `DEV_HQ_WORKER_TOKEN` | GCP Secret Manager (Cloud Run), Local/GCP Worker Env | /dev AIN Talk 채팅 응답과 실개발·ARO 감사·Push를 구독 OAuth 워커(OpenCode Ultra / Codex Business / Claude Pro)로 연결할 때 사용하는 워커 전용 인증 토큰입니다. SoD 준수를 위해 OFFICE_PLATFORM_API_KEY와 분리 운영합니다. | `bash scripts/setup-dev-hq-oauth-worker-local.sh` 또는 `bash scripts/setup-dev-hq-oauth-worker-gcp.sh` 실행 시 64자 무작위 토큰이 자동 생성됩니다. 동일 값을 GCP Secret Manager(`AINVENTORY_DEV_HQ_WORKER_TOKEN`)에 등록하세요. |

---

## P1 · 실서비스 핵심 기능 활성화 (결제 · Apple 로그인 · 푸시 · 지도)

미등록 상태에서도 앱·CBT는 정상 작동하며, 실결제/정식 오픈 시점에 맞춰 차례대로 등록하시면 됩니다.

| 상태 | 키 이름 | 등록 위치 | 용도 및 활성화 기능 | 발급 / 설정 방법 |
| :---: | :--- | :--- | :--- | :--- |
| ⬜ 미등록 | `TOSS_CLIENT_KEY / TOSS_SECRET_KEY` | GCP Secret Manager (Cloud Run), Render Env | Pro 멤버십(월 ₩6,900 / 연 ₩59,000) 토스페이먼츠 실결제 승인 및 정기결제를 활성화합니다. | 토스페이먼츠 개발자센터 -> 내 개발정보에서 클라이언트 키와 시크릿 키를 확인하세요. |
| ⬜ 미등록 | `PORTONE_STORE_ID / PORTONE_API_SECRET / PORTONE_WEBHOOK_SECRET` | GCP Secret Manager (Cloud Run), Render Env | 포트원 v2 통합 결제 검증 및 멱등 웹훅(`POST /api/billing/webhook/portone`) 서명 검증을 활성화합니다. | 포트원 관리자 콘솔 -> 결제 연동 -> 식별코드/API Keys에서 Store ID, V2 API Secret, Webhook Secret을 발급하세요. |
| ⬜ 미등록 | `APPLE_CLIENT_ID / VITE_APPLE_CLIENT_ID` | GCP Secret Manager (Cloud Run), Cloudflare Build Env | 웹과 iOS 앱에서 Sign in with Apple 버튼을 정식 활성화하고 Apple JWKS 서명을 검증합니다. | Apple Developer Portal -> Certificates, Identifiers & Profiles -> Identifiers에서 Services ID(예: com.ainventory.web)를 생성하세요. |
| ⬜ 미등록 | `APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_PRIVATE_KEY` | GCP Secret Manager (Cloud Run) | 회원 탈퇴 시 Sign in with Apple 토큰을 자동 철회합니다(App Store 5.1.1(v)). 로그인 때 받은 Apple 인증 코드를 갱신 토큰으로 바꿔 암호화해 두고, 탈퇴할 때 Apple에 철회 요청을 보냅니다. 값이 없으면 이 단계만 건너뜁니다. | Apple Developer -> Certificates, Identifiers & Profiles -> Keys에서 Sign in with Apple을 켠 키를 만들고 .p8 파일 내용(APPLE_PRIVATE_KEY)과 Key ID(APPLE_KEY_ID)를 받으세요. Team ID(APPLE_TEAM_ID)는 Membership 화면에 있습니다. APPLE_CLIENT_ID와 같은 앱 그룹의 키여야 합니다. |
| ⬜ 미등록 | `VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY` | GCP Secret Manager (Cloud Run), GitHub Actions Secret | 매일 07:30 KST 날씨 코디 추천 및 주간 잠자는 옷 리마인더 브라우저 푸시 알림을 실발송합니다. 저장소 변수 `PUSH_SCHEDULE_ENABLED`가 `'true'`가 되기 전에는 예약 발송이 꺼져 있고, 시험 발송은 비밀값 `PUSH_TEST_RECIPIENT_EMAIL`에 적은 계정 하나로만 가요. | 터미널에서 `npx web-push generate-vapid-keys` 실행 후 공개키/비밀키 쌍을 Cloud Run과 GitHub Secrets에 등록하세요. |
| ⬜ 미등록 | `VITE_GOOGLE_MAPS_MAP_ID` | Cloudflare Build Env, GitHub Actions Variable | 세탁·수선 매장 지도와 스트리트뷰 배경에 커스텀 무채색 Apple HIG 지도 스타일을 적용합니다. | Google Cloud Console -> Google Maps Platform -> Map Management에서 Vector Map ID를 생성하세요. |
| ⬜ 미등록 | `CBT_INVITE_GATE_ENABLED` | Cloud Run Env | 초대코드가 있는 CBT 테스터만 가입할 수 있도록 게이트를 켤 때 `1`로 설정합니다. (미설정 시 오픈 가입) | 별도 발급 없이 `1`(초대제 켜기) 또는 `0`(오픈 가입)으로 설정하세요. |
| ⬜ 미등록 | `LEGITGRAILS_API_KEY / LEGITGRAILS_WEBHOOK_SECRET` | GCP Secret Manager (Cloud Run) | 글로벌 1순위 정가품 감정 파트너(LegitGrails API v1) 주문 접수 및 웹훅 HMAC 서명 검증을 활성화합니다. | LegitGrails B2B Partner Portal에서 API Key와 Webhook Signing Secret을 발급받아 Cloud Run Secret Manager에 등록하세요. |
| ⬜ 미등록 | `KR_AUTH_PARTNER_ENABLED / KR_AUTH_PARTNER_API_URL / KR_AUTH_PARTNER_API_KEY / KR_AUTH_PARTNER_WEBHOOK_SECRET` | GCP Secret Manager (Cloud Run), Cloud Run Env | 국내 정가품 감정 제휴사 API 연동 시 활성화하며, 등록 즉시 유저 감정기관 선택 화면에 국내 제휴사가 노출됩니다. | 국내 감정 제휴사 B2B 연동 승인 후 발급받은 Endpoint URL, API Key, Webhook Secret을 등록하세요. |
| ✅ 완료 | `DEV_HQ_AGENT_TELEMETRY_TOKEN` | GCP Secret Manager (Cloud Run), Cloud Run Env, Local .env.local | 로컬 에이전트 및 Google Stitch MCP(`scripts/stitch-mcp.mjs`, `scripts/agent-pulse.mjs`)가 작업 시작·종료 펄스를 `POST /api/dev-hq/agent-telemetry`로 송신해 `/dev` 사옥의 담당 캐릭터(Prism 등)를 5초 이내 실시간 가동합니다. | 무작위 32자 이상 영문·숫자 문자열(`openssl rand -hex 32`)을 생성해 Cloud Run 환경변수와 로컬 `.env.local` 양쪽에 동일하게 등록하세요. |
| ⬜ 미등록 | `OFFICE_PLATFORM_API_KEY / OFFICE_PLATFORM_HMAC_SECRET / OFFICE_PLATFORM_READ_TOKEN` | GCP Secret Manager (Cloud Run), Cloud Run Env, Local .env.local | 프로덕션에서 외부 AI 에이전트 및 프로젝트가 `/api/office-platform/v1/tenants/:id/{events,mcp,commands,adapters/*}`를 호출할 때 API 키·HMAC-SHA256 서명을 Fail-Closed로 강제 검증하고, `OFFICE_PLATFORM_READ_TOKEN`(또는 `OFFICE_PLATFORM_TENANT_TOKENS`)으로 테넌트별 상태/SSE 읽기를 격리합니다. | 무작위 32바이트 시크릿 3종(`openssl rand -hex 32`)을 생성해 Cloud Run 환경변수에 등록하세요. |
| ⬜ 미등록 | `DEV_HQ_APPROVAL_SIGNING_SECRET` | GCP Secret Manager (Cloud Run), Cloud Run Env | AIN Talk 이메일 1클릭 개발 승인 링크(`GET/POST /api/dev-hq/ain-talk/directives/:id/approve`)의 HMAC-SHA256 서명 및 검증 전용 시크릿입니다. 텔레메트리 토큰과 키를 분리하며, 프로덕션 미설정 시 안전하게 승인 링크 발급·검증을 차단(fail-closed)합니다. | 무작위 32자 이상 문자열(`openssl rand -hex 32`)을 새로 생성해 Cloud Run 환경변수에 등록하세요. |
| ⬜ 미등록 | `HQ_GITHUB_OAUTH_CLIENT_ID / HQ_GITHUB_OAUTH_CLIENT_SECRET` | GCP Secret Manager (Cloud Run), Cloud Run Env | HQ 전용 GitHub OAuth 앱입니다. 콜백 URL은 `https://hq.ainvtry.com/api/hq/v1/auth/github/callback`(제품명 확정 시 변경)입니다. 옷장 앱과 계정을 분리하므로 별도 앱으로 만듭니다. | GitHub → Settings → Developer settings → OAuth Apps → New OAuth App |
| ⬜ 미등록 | `HQ_GOOGLE_OAUTH_CLIENT_ID / HQ_GOOGLE_OAUTH_CLIENT_SECRET` | GCP Secret Manager (Cloud Run), Cloud Run Env | HQ 전용 Google OAuth 클라이언트입니다. 비워 두면 기존 `GOOGLE_CLIENT_ID/SECRET`을 씁니다. 동의 화면 브랜드를 분리하려면 새 클라이언트를 만듭니다. | Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID(웹) |
| ✅ 완료 | `HQ_OAUTH_STATE_SECRET` | GCP Secret Manager (Cloud Run), Cloud Run Env | 로그인 중 PKCE verifier·nonce를 담은 `hq_oauth` 쿠키의 HMAC 서명 키입니다. GCP Secret Manager(`AINVENTORY_HQ_OAUTH_STATE_SECRET`) 생성 및 Cloud Run 마운트 완료(2026-12-12). | 새 무작위 값을 생성합니다. |
| ✅ 완료 | `HQ_CREDENTIAL_ENC_KEY` | GCP Secret Manager (Cloud Run), Cloud Run Env | 사용자가 등록한 OpenAI·Anthropic 관리자 키를 `hq_connector_credentials`에 암호화해 저장하는 키입니다. GCP Secret Manager(`AINVENTORY_HQ_CREDENTIAL_ENC_KEY`) 생성 및 Cloud Run 마운트 완료(2026-12-12). | 새 32바이트 키를 생성합니다. |
| ⬜ 미등록 | `HQ_DO_INTERNAL_SIGNING_KEY` | GCP Secret Manager (Cloud Run), Cloud Run Env, Cloudflare Worker Secret, GitHub Actions Secret | Durable Object가 Cloud Run 내부 API를 부를 때, 그리고 Cloud Run이 WebSocket 티켓을 발급할 때 쓰는 HMAC 키입니다. GCP Secret Manager(`AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY`) 및 Cloud Run 마운트는 완료되었으며, Cloudflare `workers/hq-realtime` 배포 시 동일 값으로 동기화해야 합니다. 수동 운영 배포 워크플로 `deploy-hq-realtime-production.yml`은 같은 이름의 GitHub Actions 시크릿에서 이 키를 읽습니다. | 새 무작위 값을 생성해 `wrangler secret put`과 Secret Manager에 같이 등록합니다. |
| ⬜ 미등록 | `HQ_REALTIME_ORIGIN` | Cloud Run Env, Cloudflare Worker Var (ainventory edge, wrangler.jsonc) | hq-realtime 워커의 https 주소입니다. ainventory 에지 워커는 같은 값으로 CSP의 connect-src에 WebSocket 연결 주소를 추가합니다. 비어 있으면 WebSocket 티켓 발급이 503을 돌려주고 이벤트 발송을 건너뜁니다. 비밀 값은 아닙니다. | 운영 주소는 https://hq-realtime.ainvtry.com 으로 확정했습니다(2026-12-22 의장 결정). 실시간 워커를 배포한 뒤에 등록합니다. |
| ⬜ 미등록 | `HQ_GITHUB_OAUTH_CLIENT_ID` | Cloud Run Env | HQ GitHub 로그인용 OAuth 앱 Client ID입니다. 없으면 GitHub 로그인 시작이 503을 돌려줍니다. 비밀 값은 아닙니다. | GitHub Settings → Developer settings → OAuth Apps에서 HQ 전용 앱 생성 (콜백: <HQ 주소>/api/hq/v1/auth/github/callback) |
| ⬜ 미등록 | `HQ_GITHUB_OAUTH_CLIENT_SECRET` | Secret Manager, Cloud Run Env | HQ GitHub OAuth 앱의 Client Secret입니다. 코드 교환에만 쓰고 기록하지 않습니다. | 위 OAuth 앱의 Generate a new client secret |
| ⬜ 미등록 | `HQ_GOOGLE_OAUTH_CLIENT_ID` | Cloud Run Env | HQ Google 로그인용 OAuth Client ID입니다. 비우면 옷장 앱의 GOOGLE_CLIENT_ID를 대신 씁니다(계정 분리 원칙상 HQ 전용을 권장). 비밀 값은 아닙니다. | Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID(웹) |
| ⬜ 미등록 | `HQ_GOOGLE_OAUTH_CLIENT_SECRET` | Secret Manager, Cloud Run Env | HQ Google OAuth 클라이언트 보안 비밀입니다. | 위 OAuth 클라이언트 상세 화면 |
| ⬜ 미등록 | `GEMINI_MONTHLY_CAP_USD` | Cloud Run Env, Render Env | 서버가 부르는 Gemini 호출의 이번 달 추정 비용(가격표 추정치)을 감시하는 월 상한(USD)입니다. 80%에서 경고, 100%에서 알림 메일을 한 번씩 보냅니다(RESEND_API_KEY 필요). 비워 두면 기본값 200이 적용됩니다. 호출을 막지는 않고 알림만 합니다. | 발급할 값이 아니라 숫자 설정입니다. 예: 200. 실제 청구액은 Google Cloud Billing에서 확인하고, 추정 가격은 server/geminiCostPriceTable.js에서 고칩니다. |

---

## P2 · 네이티브 스토어 배포 · 글로벌 결제 · 운영 튜닝

iOS TestFlight 자동 업로드, 해외 Stripe 결제, AI 쿼터 커스터마이징 등 확장 시점에 등록하는 선택 키입니다.

| 상태 | 키 이름 | 등록 위치 | 용도 및 활성화 기능 | 발급 / 설정 방법 |
| :---: | :--- | :--- | :--- | :--- |
| ⬜ 미등록 | `GITHUB_DEV_BOARD_TOKEN` | GCP Secret Manager (Cloud Run) | /dev 개발 현황판이 비공개 저장소(케미, 그리고 비공개로 바꾼 뒤의 iNVTRY)의 PR·검사·배포를 읽을 때 사용하는 읽기 전용 토큰입니다. 없으면 기존 GITHUB_ACTIONS_DISPATCH_TOKEN으로 읽고, 읽지 못한 저장소는 화면에 이유를 표시합니다. | GitHub Settings -> Developer settings -> Fine-grained personal access tokens에서 RaymandooMoon/Ainventory와 RaymandooMoon/chemai 두 저장소에 Actions·Contents·Deployments·Pull requests를 모두 Read-only로 발급한 뒤, GCP Secret Manager에 AINVENTORY_GITHUB_DEV_BOARD_TOKEN 이름으로 직접 등록하세요. 다음 배포 때 자동으로 연결됩니다. |
| ⬜ 미등록 | `APPLE_CERTIFICATE_BASE64 / APPLE_PROVISIONING_PROFILE_BASE64 / APP_STORE_CONNECT_API_KEY` | GitHub Actions Secret | GitHub Actions(`ios-testflight.yml`)에서 서명된 iOS IPA를 빌드해 Apple TestFlight로 자동 업로드합니다. | Apple Developer Program 가입 후 Distribution 인증서(.p12), Provisioning Profile(.mobileprovision), App Store Connect API Key(.p8)를 Base64 인코딩해 등록하세요. |
| ⬜ 미등록 | `STRIPE_PUBLISHABLE_KEY / STRIPE_SECRET_KEY` | GCP Secret Manager (Cloud Run), Render Env | 해외 사용자 대상 달러 결제(Stripe)를 열 때 사용합니다. 국내 CBT·초기 런칭 단계에서는 토스/포트원만으로 충분합니다. | Stripe Dashboard -> Developers -> API keys에서 발급하세요. |
| ⬜ 미등록 | `FREE_DAILY_VTON_LIMIT / PRO_MONTHLY_VTON_LIMIT / PRO_MONTHLY_VISION_LIMIT` | Cloud Run Env, Render Env | 기본 한도(Free VTON 일 3회·비전 24시간 15회, 첫 등록 분석은 별도 / Pro VTON 월 60회·비전 월 300회)를 운영 상황에 맞게 조정할 때만 설정합니다. | 숫자 값으로 직접 지정 (예: FREE_DAILY_VTON_LIMIT=3, PRO_MONTHLY_VTON_LIMIT=60) |
| ⬜ 미등록 | `MULTI_ADD_ENABLED` | Cloud Run Env, Render Env | 착장 사진과 주문 화면 캡처로 옷을 등록하는 기능을 켭니다. 기본값은 꺼짐입니다. 얼굴과 신체, 이름과 주소 및 전화번호 전송을 알리는 동의 문구와 개인정보 처리방침을 먼저 공개해야 합니다. | 선택 설정입니다. 값을 비워 두면 꺼지고 1, true, on 중 하나로 설정하면 켜집니다. |
| ⬜ 미등록 | `FREE_VISION_START_ALLOWANCE` | Cloud Run Env, Render Env | 선택 설정입니다. 이메일 인증을 마친 무료 계정에서 처음 옷을 등록할 때 24시간 한도에서 제외할 분석 횟수입니다. 계정당 기본 40회이며 0으로 설정하면 꺼집니다. | 0 이상의 정수로 지정합니다. |
| ⬜ 미등록 | `NEWSLETTER_WEBHOOK_URL / NEWSLETTER_WEBHOOK_SECRET / NEWSLETTER_SYNC_SECRET` | GCP Secret Manager (Cloud Run), Render Env | 공식 홈페이지 뉴스레터 구독자를 외부 CRM(Notion/Slack/Zapier 등)으로 자동 동기화할 때 설정합니다. | 연동할 외부 웹훅 URL과 서명 검증용 무작위 시크릿을 생성해 등록하세요. |
| ⬜ 미등록 | `APPLE_TEAM_ID / ANDROID_SHA256_CERT_FINGERPRINT` | Cloudflare Workers Variable | https://ainvtry.com/.well-known/apple-app-site-association 및 assetlinks.json에 정식 앱 서명 ID를 주입해 iOS Universal Links와 Android App Links를 활성화합니다. | Apple Developer Membership Team ID(10자리)와 Google Play App Signing SHA-256 지문을 Cloudflare Workers 환경변수에 등록하세요. |
| ⬜ 미등록 | `PRO_MONTHLY_AI_CREDITS / PRO_MONTHLY_AUTH_INCLUDED_CREDITS` | Cloud Run Env | Pro 멤버십 기본 포함 Managed AI 월간 크레딧(기본 200)과 정가품 검사 월간 우대 크레딧(기본 1)을 운영 상황에 맞게 조정합니다. | 숫자 값으로 직접 지정 (예: PRO_MONTHLY_AI_CREDITS=200, PRO_MONTHLY_AUTH_INCLUDED_CREDITS=1) |
| ⬜ 미등록 | `DEV_HQ_CHAIRMAN_TOKEN` | GCP Secret Manager (Cloud Run), Cloud Run Env | ainvtry.com/dev에서 Google OAuth(raymond@ainvtry.com) 로그인 외에 별도 의장 비상 토큰으로도 Tier 2 의장 관제 콘솔을 열고 싶을 때 선택적으로 사용합니다. | 무작위 32자 이상 영문·숫자 문자열(`openssl rand -hex 32`)을 생성해 등록하세요. (미등록 시 Google OAuth 의장 로그인만 허용되어 안전하게 동작합니다) |
| ⬜ 미등록 | `GITHUB_WEBHOOK_SECRET / CLOUDFLARE_WEBHOOK_SECRET / GCP_MONITORING_WEBHOOK_TOKEN` | GCP Secret Manager (Cloud Run), GitHub Repo Webhooks, Cloudflare Notifications, GCP Cloud Monitoring | GitHub(`X-Hub-Signature-256`), Cloudflare(`cf-webhook-auth`), GCP Cloud Monitoring(`x-gcp-webhook-token`) 실시간 알림 웹훅을 검증해 가상 사옥 임원·책상·대회의실 OLED에 즉시 반영합니다. | 각 콘솔(GitHub Repo Settings → Webhooks, Cloudflare Notifications, GCP Alerting)에서 웹훅 시크릿을 생성해 Cloud Run 환경변수에 동일하게 등록하세요. |
| ✅ 완료 | `HQ_ENABLED` | Cloud Run Env, GitHub Variables | `/api/hq/v1` 전체를 켜는 플래그입니다. Cloud Run에 `HQ_ENABLED=1` 적용 완료(2026-12-12, 의장님 승인). GitHub Variables에도 `HQ_ENABLED=1`을 추가하면 배포 시 15분 정리 스케줄러(ainventory-hq-maintenance)가 자동 생성됩니다(결정 D11). | 시크릿이 아닌 일반 환경변수입니다. Cloud Run 적용 완료; GitHub Variables에 `HQ_ENABLED=1` 추가 권장. |
| ✅ 완료 | `HQ_PUBLIC_ORIGIN` | Cloud Run Env | OAuth 콜백 URL을 만들 때 쓰는 공개 origin입니다. 현재 Cloud Run에 `https://ainvtry.com`으로 설정 완료(전용 서브도메인 확정 시 변경). | 시크릿이 아닌 일반 환경변수입니다. |
| ✅ 완료 | `HQ_AUDIT_HASH_SALT` | GCP Secret Manager (Cloud Run), Cloud Run Env | 계정 삭제 시 감사 로그에 남기는 사용자 ID 해시의 솔트입니다. GCP Secret Manager(`AINVENTORY_HQ_AUDIT_HASH_SALT`) 생성 및 Cloud Run 마운트 완료(2026-12-12). | 새 무작위 값을 생성합니다. |
| ⬜ 미등록 | `HQ_REALTIME_ALLOWED_ORIGINS` | Cloudflare Worker Var | WebSocket을 열 수 있는 브라우저 출처 목록입니다. wrangler.toml 기본값은 HQ 웹 주소 하나입니다. 비밀 값은 아닙니다. | 제품명·도메인이 정해지면 그 주소로 바꿉니다. |
| ⬜ 미등록 | `OFFICE_PLATFORM_EXECUTOR_TENANTS` | Cloud Run Env | github_merge·github_workflow·cbt_approve를 서버가 대신 실행해도 되는 테넌트 목록입니다. 비우면 기본값 invtry-hq만 허용됩니다. 비밀 값은 아닙니다. | 자사 테넌트 ID |
| ⬜ 미등록 | `HQ_FCM_SERVICE_ACCOUNT` | GCP Secret Manager (Cloud Run), Cloud Run Env | 승인 요청·비용 상한 알림 푸시를 보내는 Firebase 서비스 계정 JSON입니다. | Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 |
| ⬜ 미등록 | `HQ_PLAY_UPLOAD_KEY` | GitHub Secret | `com.ainvtry.hq` 앱 서명용 업로드 키스토어입니다. 옷장 앱과 분리합니다. | keytool로 새 키스토어를 만들고 base64로 등록합니다. |
| ⬜ 미등록 | `HQ_SIGNUPS_PAUSED` | Cloud Run Env | 1이면 새 가입만 막고 기존 사용자는 계속 로그인합니다. 운영비가 월 상한의 80%에 닿을 때 켭니다(위험 R5). 비밀 값은 아닙니다. | 평소에는 비워 둡니다 |
| ⬜ 미등록 | `HQ_OPS_ALERT_EMAIL` | GitHub Actions Secret, Cloud Run Env | 15분 정리 작업(보관 기간 정리·사용량 수집) 실패·복구 알림과 Gemini 월 비용 알림을 받을 주소입니다. 의장님 결정(12/22): 의장님 개인 Gmail로 받습니다. 저장소가 공개라 주소는 코드에 넣지 않고 GitHub Actions 시크릿 `HQ_OPS_ALERT_EMAIL`에 두면 Cloud Run 배포 때 환경변수로 들어갑니다. 비워 두면 기존 운영 알림 주소(NEWSLETTER_NOTIFY_EMAIL)로 갑니다. 메일 발송에는 기존 RESEND_API_KEY를 씁니다. | GitHub 저장소 Settings → Secrets and variables → Actions → New repository secret |
| ⬜ 미등록 | `HQ_SIGNUP_RISK_BLOCK` | Cloud Run Env | 1이면 위험 점수 50 미만 신규 가입(일회용 메일, 인증 메일 없음+새 계정 등)을 막습니다. 비우면 점수를 감사 로그에만 남깁니다. 비밀 값은 아닙니다. | 의장님 결정 D10에 따라 설정 |
| ✅ 완료 | `VITE_HQ_CHARM` | Build Env | 1로 빌드하면 /hq/?view=charm에서 참 뷰가 열립니다. 비우면 /connect만 열립니다. 비밀 값은 아닙니다. GitHub Variables에 `VITE_HQ_CHARM=1` 등록 및 Workers 배포 연결 완료(2026-12-20). | 공개 시점에 빌드 환경에 설정 |
| ✅ 완료 | `HQ_CLIENT_IP_HOPS` | Cloud Run Env | HQ IP 한도(분당 300회)가 방문자 IP를 읽을 X-Forwarded-For 위치입니다. Cloud Run에 `HQ_CLIENT_IP_HOPS=2` 적용 완료(2026-12-12). | HQ_ENABLED=1과 함께 설정 |
| ⬜ 미등록 | `MEANFLOW_PREVIEW_ENABLED / MEANFLOW_PREVIEW_URL / MEANFLOW_PREVIEW_API_KEY / MEANFLOW_PREVIEW_CANARY_PCT` | GCP Secret Manager (Cloud Run), Render Env | 2-Tier VTON 탐색 프리뷰(2-4 NFE Serverless GPU) 카나리 라우팅을 켭니다. 미설정 시 기존 Gemini Fast Preview / Flat-Lay 경로로 100% 무중단 폴백합니다. | Phase 0 월간 호출 3만 건 이상 및 Phase 1 FastGen PoC 게이트 통과 후 Modal/RunPod Serverless GPU HTTPS 엔드포인트와 베어러 키를 발급해 등록하세요. |
| ⬜ 미등록 | `MEANFLOW_TURNAROUND_ENABLED / MEANFLOW_TURNAROUND_URL / MEANFLOW_TURNAROUND_API_KEY` | GCP Secret Manager (Cloud Run), Render Env | 0도/180도 마스터 앵커로 나머지 6각도를 RETA-MeanFlow 4-NFE 보간할 때 사용합니다. 미설정 시 현행 4x2 Gemini 시트 경로로 자동 동작합니다. | Phase 3 Track B RETA-MeanFlow 추론 컨테이너 배포 후 공개 HTTPS 엔드포인트와 베어러 키를 발급해 등록하세요. |
| ⬜ 미등록 | `ALLOW_BILLING_SANDBOX` | Cloud Run Env, Render Env | 운영(NODE_ENV=production) 환경에서는 실결제 PG 시크릿 미설정 시 결제 검증이 자동 차단(fail-closed)됩니다. [주의] 운영에서 `ALLOW_BILLING_SANDBOX=true`를 켜면 실결제 검증 없이 Pro 승인이 가능해지므로(C-02 완화), 제한된 CBT 테스트 기간에만 임시 사용하고 상용 결제 오픈 전 반드시 제거하세요. (PortOne 웹훅 서명은 운영 환경에서 항상 시크릿 필수) | 별도 발급 없이 CBT 샌드박스 결제가 필요한 운영 환경에만 `true`로 설정하고, 정식 결제 개시 시 제거하세요. |
| ⬜ 미등록 | `PARTNER_API_ENABLED` | Cloud Run Env, Render Env | 브랜드 VTON 파트너 샌드박스 API(`/api/partner/v1`)를 켜는 일반 설정값입니다. 기본값은 꺼짐이며 `true`가 아니면 모든 경로가 404를 반환합니다. 비밀 값이 아닙니다. | 발급할 시크릿이 아니라 일반 환경변수 설정입니다. 샌드박스 개방 시에만 `true`로 설정하세요(기본 꺼짐). |
| ⬜ 미등록 | `PARTNER_SANDBOX_LIVE_AI` | Cloud Run Env, Render Env | 파트너 샌드박스 `POST /api/partner/v1/sandbox/tryon`에서 샘플 마네킹 대상 실제 VTON AI 파이프라인 실행을 켜는 일반 설정값입니다. 기본값은 꺼짐이며 꺼져 있으면 고정 쇼케이스 시뮬레이션 결과를 반환합니다. 비밀 값이 아닙니다. | 발급할 시크릿이 아니라 일반 환경변수 설정입니다. 실제 AI 합성을 시험할 때만 `true`로 설정하세요(기본 꺼짐). |
| ⬜ 미등록 | `SANDBOX_COST_KRW` | Cloud Run Env, Render Env | 파트너 샌드박스 try-on 호출 1건당 작업 전 선예약하는 추정 AI 비용(원, KRW) 설정값입니다. 비워 두면 기본값 150이 적용됩니다. 비밀 값이 아닙니다. | 발급할 시크릿이 아니라 정수 설정값입니다(예: 150). |

---

## 이미 등록 완료되어 동작 중인 운영 설정 (참고)

- **GitHub Actions Secrets (3개)**: `RESEND_API_KEY`, `STITCH_API_KEY`, `VITE_GEMINI_API_KEY`
- **GitHub Actions Variables (11개)**: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_ARTIFACT_REGISTRY_REPO`, `GCP_CLOUD_RUN_DEPLOY_SA`, `GCP_CLOUD_RUN_RUNTIME_SA`, `GCP_CLOUD_RUN_SERVICE`, `GCP_CLOUD_SQL_CONNECTION`, `GCP_GCS_PRIVATE_BUCKET`, `GCP_GCS_SCRATCH_BUCKET`, `GCP_WORKLOAD_IDENTITY_PROVIDER`, `VITE_API_BASE_URL`
- **GCP Cloud Run Secret Manager (9개)**: `DATABASE_URL (AINVENTORY_DATABASE_URL)`, `GOOGLE_CLIENT_ID (AINVENTORY_GOOGLE_CLIENT_ID)`, `GOOGLE_CLIENT_SECRET (AINVENTORY_GOOGLE_CLIENT_SECRET)`, `OAUTH_STATE_SECRET (AINVENTORY_OAUTH_STATE_SECRET)`, `GEMINI_API_KEY (AINVENTORY_GEMINI_API_KEY)`, `GOOGLE_MAPS_API_KEY (AINVENTORY_GOOGLE_MAPS_API_KEY)`, `RESEND_API_KEY (AINVENTORY_RESEND_API_KEY)`, `SITE_DEMO_PASSWORD (AINVENTORY_SITE_DEMO_PASSWORD)`, `ADMIN_INITIAL_PASSWORD (AINVENTORY_ADMIN_INITIAL_PASSWORD)`

---

## 등록 완료 처리 방법

시크릿을 등록하신 뒤 [`docs/PRODUCTION_SECRETS_CHECKLIST.json`](PRODUCTION_SECRETS_CHECKLIST.json)에서 해당 항목의 `"status"`를 `"registered"`로 바꾸고 `npm run secrets:sync`를 실행하거나, Antigravity에게 "방금 OO 키 등록했어"라고 말씀해 주시면 즉시 완료 처리해 드립니다.
