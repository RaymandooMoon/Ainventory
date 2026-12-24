# Claude Code 인계 지시서 (Spatial AI HQ 상품화)

RaymandooMoon/Ainventory에서 "Spatial AI HQ" 상품화 마스터플랜을 이어서 실행해 주세요. 저는 의장 Raymond Moon입니다. 보고는 간결한 한국어로 해 주세요. 큰 단계 하나를 끝낼 때마다 멈추고 저에게 보고한 뒤 다음 단계로 넘어갑니다.

## 0. 먼저 읽을 것 (코드 수정 전)
1. 루트 AGENTS.md를 끝까지 읽고 지키세요. 이 저장소에는 CLAUDE.md가 없고 AGENTS.md가 정본입니다. 세부 규칙은 .agent/rules/{common,typescript,react,web}/*.md에 있으니 필요할 때 열어 보세요. AGENTS.md의 "Antigravity 전용" 표현(run_command IsDaemon, lookup_skill, invoke_subagent 등)은 Claude Code의 해당 기능으로 바꿔 적용합니다. 개발 서버는 백그라운드로 띄우고, 스킬 문서는 .agent/skills/<name>/SKILL.md를 직접 읽고, 역할 에이전트는 .agent/agents/*.md 지침을 Task 서브에이전트 프롬프트로 씁니다.
2. 마스터플랜 원문은 원격 브랜치에 있습니다:
   git fetch origin backup/w0-mobile-zoom
   git show origin/backup/w0-mobile-zoom:docs/handoff/HQ_PRODUCTIZATION_MASTERPLAN.md
   읽은 뒤 main에 docs/HQ_PRODUCTIZATION_MASTERPLAN.md로 옮겨 커밋하세요(npm run verify:docs 통과).
3. docs/SPATIAL_AI_HQ_DECISIONS_BACKLOG.md(2026-12-09)의 "SaaS 결정 보류" 항목은 아래 "확정 결정 15가지"로 대체됐습니다. 이 문서도 그렇게 갱신하세요.

## 1. 현재 상태 (2026-12-10)
- origin/main(11ee065)에는 제가 직접 올린 "2b2ec65 Dev 개선" 커밋이 있습니다. 여기에 이미 /dev-slice 모바일 CSS(src/dev-hq/exec-slice/execSuiteSlice.css), 핀치·팬 줌(src/dev-hq/exec-slice/stageCameraMath.ts, tests/unit/stageCameraMath.test.ts), 독립 의자 엔티티, LiveProjectMonitorDrawer, 조명·그림자, 슬래시 명령 등이 들어 있습니다.
- 이전 세션의 모바일·줌 작업(W0)은 main과 6개 파일에서 충돌해 원격 브랜치 backup/w0-mobile-zoom(커밋 a097bfd)에 보관돼 있습니다. 여기에는 /office-studio 줌·모바일(src/office-platform/officeStudio.css, src/office-platform/stageCameraMath.ts, OfficeStudioEditorPage.tsx 수정), Playwright E2E 확장(tests/e2e/officePlatform.spec.ts +270줄), tests/unit/execSuiteSlice.test.ts +162줄, UPM 갱신(src/contracts/userProcessMap.ts, docs/user-process-map.html), scripts/office-platform-qc.mjs가 들어 있습니다.
- 이 브랜치를 통째로 머지하거나 rebase하지 마세요. main이 더 최신입니다.

## 2. W0 — 먼저 할 일
a. main 기준으로 /dev-slice와 /office-studio의 모바일 동작(두 손가락 핀치 줌, +/- 버튼 줌, 팬, 390px·852×393 가로 레이아웃 겹침 없음)을 점검하세요. npm run dev를 백그라운드로 띄우고 Playwright 모바일 프로젝트(ios-notch, android-foldable)로 스크린샷을 찍어 Read 도구로 직접 눈으로 확인합니다. 라이브 사이트는 https://ainvtry.com/dev-slice/ 와 /office-studio/ 입니다.
b. 부족한 부분, 특히 /office-studio 줌과 E2E·단위 테스트만 backup/w0-mobile-zoom에서 골라 main 구조에 맞게 옮기세요(git show / git diff로 참고). 줌 수학은 main의 src/dev-hq/exec-slice/stageCameraMath.ts 하나로 통일합니다(중복 모듈 금지). viewport meta에 user-scalable=no는 넣지 마세요.
c. 게이트: npm run verify:quick, npm run upm:drift → 필요 시 npm run upm:sync, npm run upm:check, npm run verify:secrets, npm run verify:console, npm run build, npm run build:site, npx playwright test tests/e2e/officePlatform.spec.ts.
d. node scripts/agent-pulse.mjs 응답이 {"ok":true,...,"officePlatformOk":false}로 나오는 원인(오피스 플랫폼 텔레메트리 싱크 실패)을 scripts/agent-pulse.mjs와 server/officePlatformRouter.js에서 조사해 고치세요. 이 세션에 토큰이 없으면 NO_TOKEN_OR_SESSION으로 건너뛰어도 됩니다. 토큰 값은 절대 출력하지 마세요.
e. 작업 브랜치(예: feat/hq-w0-mobile-zoom)에서 커밋하고 gh pr create로 PR을 올리세요. CI(gh pr checks) 녹색을 확인한 뒤 저에게 보고합니다. main 직접 push나 force push는 하지 마세요.

## 3. 확정 결정 15가지
1. 하이브리드: 템플릿 HQ 3종 셀프서브 + 커스텀 HQ 프리미엄 견적
2. 단계적 분리: 지금은 같은 저장소에서 코드·DB·서브도메인 경계만 나눔. 유료 고객 10곳이 되면 저장소·법인 분리
3. 타깃: 개발팀 + 비개발 중소기업 + 유료 AI 도구 사용자("내 AI 상태 확인" 대시보드로 대중 유입)
4. 커넥터: MCP 원클릭(Claude Desktop/Code, Cursor, ChatGPT 커넥터, Antigravity) + OpenAI/Anthropic/Gemini 사용량·비용 API. 브라우저 확장·Zapier 없음
5. 사용자 1만 명까지 무료 베타, 그 뒤 가격 책정. 엔타이틀먼트는 지금 구축
6. 파츠 조합 아바타. 각 AI가 첫 연결 때 스스로 프리셋을 고르고 이유와 함께 제안. 유료는 자유 변경, 무료는 변경 불가
7. 한국어+영어 동시 출시, 영어 기본(Product Hunt, X, Reddit, MCP 디렉터리)
8. Google + GitHub 로그인, iNVTRY 옷장 앱과 계정 분리
9. 인프라 월 $200 상한: 실시간은 Cloudflare Durable Objects, Gemini 브리프는 일일 상한 + 규칙 기반 폴백
10. 베타는 상태 + 승인 알림만. 실행은 고객의 AI가 MCP로 함. 우리 서버는 고객 저장소 쓰기 권한 없음
11. 10주, 품질 우선
12. Meta Muse Charm 스타일 전체화면 캐릭터 "Charm 뷰" + Android 홈 위젯 + Wear OS(Capacitor 네이티브, 스토어 심사 포함)
13. Google Play는 개인 개발자 계정으로 시작. 테스터 12명 × 14일 비공개 테스트가 필요하므로 7주 차까지 비공개 테스트 시작
14. 제품명: "창의력을 보겠다"며 작명을 위임하셨음. 후보 3~5개 + 추천 1개를 근거와 함께 제안(한·영 발음, 웹 검색으로 상표·도메인·앱스토어 충돌 확인, 서브도메인·앱 ID 포함). 제가 고르기 전까지는 임시명 hq.ainvtry.com / com.ainvtry.hq / /api/hq/v1로 진행. 기존 /api/office-platform/v1은 iNVTRY 자체 테넌트용으로 유지
15. 무료 사용자도 베타 동안 외형 재선택 1회 허용

## 4. 실행 순서 (W0 → 제품명 제안 → A~K, 마스터플랜의 게이트 준수)
- A: server/hq/*(GitHub·Google OAuth, 워크스페이스, 엔타이틀먼트, 감사 로그, 계정 삭제·내보내기), src/hq/*, site/hq/, server/dbAdapter.js에 hq_* 테이블
- B: Cloudflare Worker + Durable Object WorkspaceRoom(기존 worker/, wrangler.jsonc 참고), 60초 WebSocket 티켓, 1만 연결 비용 추정. server/officePlatformRouter.js L741–748의 인메모리 SSE와 ExecSuiteSlicePage의 ?token= URL 토큰을 대체
- C: Worker에서 OAuth 2.1 기반 원격 MCP, 신규 도구 office_choose_appearance / office_report_usage / office_get_approval, /connect 페이지, server/hq/usageCollectors/{openaiUsage,anthropicUsage}.js. server/officePlatformExecutor.js(우리 GITHUB_TOKEN 사용)는 자체 테넌트 전용으로 제한
- D: 아바타 PoC(2주 차 게이트: 랜덤 조합 20개 × 포즈 6개에서 정렬 오류 0, 실패하면 완성형 프리셋 24종으로 폴백), src/hq/avatar/
- E: 800줄 넘는 파일 분할(execSuiteRenderer.ts, OfficeStudioEditorPage.tsx, ExecSuiteSlicePage.tsx — 현재 줄 수는 wc -l로 확인), 템플릿 3종(OLED Noir, 스튜디오 로프트, 홈 오피스)
- F: Charm 뷰 PWA
- G: Capacitor 새 앱(com.ainvtry.hq 또는 새 브랜드 ID, 기존 com.ainventory.app과 분리), Glance 홈 위젯, Wear OS 타일, FCM 푸시
- H: 비용 가드레일 / I: 약관·개인정보처리방침 + 시크릿 체크리스트 / J: 출시(MCP Registry, Smithery, mcp.so, 10주 차 Product Hunt) / K: UPM·QC·보안·부하 게이트
재사용할 모듈: server/aiCredentialService.js(AES-256-GCM), server/googleOAuthService.js, pushNotificationService.js, productAnalyticsService.js, rateLimitStore.js, progressionService.js.

## 5. 필수 규칙 (AGENTS.md 요약 — 원문 우선)
- .oxlintrc.json 규칙을 완화하지 말고 코드를 고칩니다. 파일 800줄·함수 50줄 미만, 불변성, 커버리지 80%, TDD(RED→GREEN→REFACTOR). GitHub 작업은 gh CLI.
- 새 UI 디자인은 시작 전에 시안 도구(Stitch / apple-design 빌드 모드 / 둘 다)를 저에게 물어보세요. 시안은 2종을 보여주고 제가 고른 뒤 구현합니다. Stitch를 쓰려면 STITCH_API_KEY 환경변수가 필요하니, 없으면 저에게 알려 주세요. 키는 절대 출력·커밋하지 않습니다(.agent/rules/web/stitch-first-ui.md).
- 모든 UI 카피는 .agent/skills/humanizer/SKILL.md로 교정하고 한영 쌍을 맞춥니다. 무채색 미니멀 디자인 계약(src/contracts/carbonDesignContract.ts, src/styles/atelierTokens.css)을 따릅니다.
- 새 화면·라우트·API·권한·이벤트가 생기면 npm run upm:drift → src/contracts/userProcessMap.ts 갱신 + npm run upm:sync + UPM-ID 테스트 앵커. 그 뒤 .agent/agents/pr-test-analyzer.md 지침으로 별도 서브에이전트가 교차 감사해 "UPM QC VERDICT: PASS"를 받아야 합니다.
- 새 운영 시크릿은 docs/PRODUCTION_SECRETS_CHECKLIST.json에 status "pending"으로 등록하고 npm run secrets:sync를 실행합니다. 값은 절대 기록하지 않습니다. 예정: HQ_GITHUB_OAUTH_CLIENT_ID/SECRET, HQ_CREDENTIAL_ENC_KEY, HQ_DO_INTERNAL_SIGNING_KEY, HQ_FCM_SERVICE_ACCOUNT, HQ_PLAY_UPLOAD_KEY.
- 텔레메트리: 작업 시작·완료 때 node scripts/agent-pulse.mjs --status START|COMPLETE --actors <담당> --task "<작업>"(--source 생략). 토큰이 없으면 건너뜁니다.
- 커밋 전 npm run verify:quick과 npm run verify:staged를 통과해야 합니다. Conventional Commits를 씁니다. QC 스크린샷은 커밋 전에 전부 직접 열어 확인합니다. test-results/, dist*/, .env*는 커밋하지 마세요. 루트에 .agents -> .agent 심볼릭 링크를 만들지 마세요.
- 코드 변경 후에는 .agent/agents/{code-reviewer,react-reviewer,typescript-reviewer,security-reviewer}.md 지침으로 리뷰 서브에이전트를 돌리세요. 인증·토큰·MCP·DB 변경은 security-reviewer가 필수입니다.

## 6. 저에게 요청할 일 (그 단계가 되면 바로 멈추고 알려주세요)
시안 도구 선택과 시안 선택, 제품명 선택, Google Play 개인 계정 개설과 테스터 12명 모집(7주 차까지), 새 도메인 구매, OAuth 앱 등록, 실제 키 값 입력, PR 머지 승인.

첫 응답으로는 0번과 W0 점검 결과를 보고해 주세요. 그 뒤 코드 수정 계획을 짧게 제시해 주세요.
