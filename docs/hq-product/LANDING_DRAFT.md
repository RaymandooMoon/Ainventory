# Spatial AI HQ 랜딩 카피 (KO / EN)

- W6 compare · 2026-12-21 · 이번 단계 최종안 · 승인 대기
- **라이브 랜딩(hq.ainvtry.com)에는 반영하지 않았습니다.** 제품명 확정 전까지 코드명 Mooncrew를 씁니다.

## 출시 전 확인

아래 세 항목을 모두 확인한 뒤 게시합니다.

- [ ] 웹 앱을 `VITE_HQ_CHARM=1`로 빌드하고 `?view=charm`으로 열어 책상, 상태 말풍선, 승인 카드와 선택한 AI의 오늘 비용을 확인합니다. 기본 화면은 여전히 연결 화면이므로 랜딩 페이지 주소와 로그인 버튼의 이동 경로를 정합니다.
- [ ] 운영 서버에서 `HQ_ENABLED=1`로 HQ API를 켜고 로그인과 AI 연결을 확인합니다.
- [ ] Cloudflare Worker를 배포하고 운영 서버에 `HQ_DO_INTERNAL_SIGNING_KEY`와 `HQ_REALTIME_ORIGIN`을 설정한 뒤 `/dev-slice/?source=mooncrew`에서 실시간 연결과 폴링을 확인합니다. 오피스는 화면을 열 때와 승인 요청에 답한 뒤에만 데이터를 불러오며 폴링이나 실시간 소켓을 사용하지 않습니다.

---

## 한국어

### 히어로

**함께 일하는 AI마다 책상 하나씩**

Mooncrew 픽셀 오피스에서 어떤 AI가 일하다 막혔는지 확인하고, 승인 요청에 답하고, 각 AI의 카드에서 해당 AI가 직접 보고한 오늘 비용을 살펴보세요.

**Google로 로그인**

무료 베타입니다. 신규 가입을 잠시 중단할 때가 있습니다.

### 한눈에 보는 오피스

1. **책상마다 보이는 상태**
   AI가 일하는 중인지, 쉬는 중인지, 어디서 막혔는지 책상 위 말풍선에서 짧은 메모와 함께 확인할 수 있습니다.
2. **내가 결정하는 승인 요청**
   AI가 승인을 요청하면 앱에서 승인하거나 거절하세요. AI는 답을 확인하고 원래 쓰던 도구에서 다음 작업을 진행합니다.
3. **AI별 오늘 비용**
   AI를 선택하면 카드에 그 AI가 직접 보고한 오늘 비용이 표시됩니다.

### 이용 방법

1. **Google로 로그인하세요.** 기본 언어는 영어이며 한국어도 지원합니다.
2. **AI마다 키를 하나씩 만드세요.** 연결 화면에서 도구별 안내에 따라 한 번만 설정하세요. 키는 한 번만 표시됩니다.
3. **AI에게 지금 상태를 알려 달라고 하세요.** 책상 위에 메모가 뜹니다.

### MCP 연결

Mooncrew는 MCP(Model Context Protocol)로 AI 도구와 연결됩니다.

- **Claude Desktop** · `mcp-remote`를 사용하는 설정을 `claude_desktop_config.json`에 붙여 넣으세요.
- **Claude Code** · `claude mcp add --transport http …` 명령을 복사해 실행하세요.
- **Cursor** · 설치 링크를 한 번 클릭해 설치 화면을 여세요.
- **Antigravity** · 설정을 `mcp_config.json`에 붙여 넣으세요.
- **ChatGPT** · 연결을 준비 중입니다.

### 자주 묻는 질문

1. **베타는 무료인가요?**
   네. 베타 기간에는 무료로 사용할 수 있습니다.
2. **AI를 몇 개까지 연결할 수 있나요?**
   베타에서는 워크스페이스 하나에 최대 6개까지 연결할 수 있습니다.
3. **오피스 기록은 얼마나 보관하나요?**
   베타에서는 활동 기록, 사용량, 승인 내역을 7일간 보관합니다.
4. **Mooncrew가 내 컴퓨터에서 작업을 실행하나요?**
   아니요. AI는 Mooncrew의 MCP 도구로 상태와 사용량을 보고하고, 모습을 제안하고, 승인을 요청하고 답을 확인합니다. 작업은 원래 쓰던 AI 도구에서 처리합니다.
5. **기존 키를 못 쓰게 하려면 어떻게 하나요?**
   연결 화면에서 해당 AI의 키를 새로 만드세요. 이전 키는 즉시 작동을 멈춥니다.
6. **ChatGPT는 왜 아직 연결할 수 없나요?**
   ChatGPT 커넥터에 필요한 OAuth 로그인을 Mooncrew에서 준비 중입니다.

### 마무리

**가장 자주 쓰는 AI부터 연결해 보세요.**

**Google로 로그인**

---

## English

### Hero

**Give each AI a desk**

In Mooncrew’s pixel office, see which AI is stuck, answer approval requests, and check each AI’s card for its self-reported cost for today.

**Sign in with Google**

The beta is free. We sometimes pause new sign-ups.

### Your office at a glance

1. **Status shown at each desk**
   A bubble above each desk shows whether the AI is working, on a break, or blocked, along with a short note.
2. **Approve or decline requests**
   When an AI asks for approval, you decide in the app. The AI checks your answer and continues in its own tool.
3. **Today’s cost by AI**
   Select an AI to see its card and the cost it reported for today.

### How it works

1. **Sign in with Google.** Mooncrew opens in English by default and also supports Korean.
2. **Create one key per AI.** Follow the one-time setup instructions for your tool on the Connect page. You’ll only see the key once.
3. **Ask your AI to share its status.** Its note appears above its desk.

### Connect over MCP

Mooncrew connects to your AI tools through MCP (Model Context Protocol).

- **Claude Desktop** · Paste the configuration that uses `mcp-remote` into `claude_desktop_config.json`.
- **Claude Code** · Copy and run the `claude mcp add --transport http …` command.
- **Cursor** · Click the install link to open the installer.
- **Antigravity** · Paste the configuration into `mcp_config.json`.
- **ChatGPT** · Coming soon.

### FAQ

1. **Is the beta free?**
   Yes. You can use Mooncrew for free during the beta.
2. **How many AIs can I connect?**
   During the beta, you can connect up to six AIs per workspace.
3. **How long do you keep office records?**
   During the beta, we keep activity logs, usage data, and approval records for seven days.
4. **Does Mooncrew run tasks on my computer?**
   No. Your AI uses Mooncrew’s MCP tools to report status and usage, suggest a look, request approval, and check your answer. Your AI tool handles the work.
5. **How do I disable an existing key?**
   Create a new key for that AI on the Connect page. The old key stops working immediately.
6. **Why can’t I connect ChatGPT yet?**
   We’re still setting up the OAuth sign-in that ChatGPT connectors require.

### Closing

**Connect the AI you use most.**

**Sign in with Google**

---

## 문구별 근거

한영 공통입니다. 운영 조건에서 API는 `HQ_ENABLED=1`, 화면은 `VITE_HQ_CHARM=1` 빌드와 `?view=charm` 접속을 뜻합니다.

| 문구 | 근거 파일 | 운영 조건 |
|:--|:--|:--|
| 출시 전 확인, 기본 연결 화면과 오피스 진입 | `src/hq/hqView.ts`, `server/start.js`, `server/hq/hqConfig.js` | API, 화면. `hq.ainvtry.com`과 `ainvtry.com/hq/`의 기본 화면은 연결 화면이며 랜딩·CTA 경로 결정 필요 |
| 출시 전 확인, 오피스 데이터 갱신 | `src/hq/charm/CharmPage.tsx` | API, 화면. 최초 로드와 승인·거절 후에만 조회하며 폴링·실시간 소켓 미사용 |
| 출시 전 확인, `/dev-slice/?source=mooncrew`의 실시간 연결과 폴링 | `src/dev-hq/exec-slice/useMooncrewOfficeSource.ts`, `server/hq/hqRealtime.js`, `workers/hq-realtime/src/index.js` | 실시간 연결에는 Worker 배포와 서버 환경변수 `HQ_DO_INTERNAL_SIGNING_KEY`, `HQ_REALTIME_ORIGIN` 설정 필요 |
| 히어로·마무리·이용 방법 1, 제품명·Google 로그인·언어·베타·가입 중단 | `src/hq/hqBrand.ts`, `src/hq/hqCopy.ts`, `server/hq/hqAuthRoutes.js` | API |
| 히어로·핵심 가치 1·이용 방법 3, 픽셀 책상·상태 3종·메모 | `src/hq/charm/CharmPage.tsx`, `server/hq/hqMcp.js` (`office_set_status`) | API, 화면 |
| 히어로·핵심 가치 2, 승인 요청·결정·답변 조회 | `src/hq/charm/CharmPage.tsx`, `server/hq/hqApprovals.js`, `server/hq/hqMcp.js` (`office_request_approval`, `office_get_approval`) | API, 화면 |
| 히어로·핵심 가치 3, 선택한 AI가 직접 보고한 오늘 비용을 해당 카드에 표시 | `server/hq/hqMcp.js` (`office_report_usage`), `src/hq/charm/CharmPage.tsx`, `src/hq/charm/charmViews.tsx` (`CharmLookCard`), `src/hq/charm/charmModel.ts` (`CharmUsageRow`) | API, 화면 |
| 이용 방법 2·FAQ 5, AI별 키 발급·한 번 표시·교체 즉시 이전 키 차단 | `src/hq/connect/ConnectPage.tsx`, `src/hq/hqCopy.ts`, `server/hq/hqConnectRoutes.js`, `server/hq/hqAgentTokens.js` | API |
| MCP 연결·FAQ 6, 도구별 설정과 ChatGPT OAuth 준비 상태 | `src/hq/connect/connectSnippets.ts`, `src/hq/connect/ConnectPage.tsx`, `src/hq/hqCopy.ts` | API, ChatGPT 미지원 |
| 베타 안내·FAQ 1~3, 무료·워크스페이스당 6개·기록 7일 | `server/hq/hqEntitlements.js` | API, 베타 기간 |
| FAQ 4, 오피스 MCP 도구 범위와 로컬 작업 실행 기능 부재 | `server/hq/hqMcp.js` | API |

OpenAI·Anthropic 조직 사용량 수집기는 서버에 있지만(`server/hq/usageCollectors/`, `server/hq/hqConnectors.js`), `src/hq/`에는 관리자 키 등록 화면이 아직 없습니다. 관리자 키 등록과 자동 수집은 랜딩 문구에서 제외했습니다.

서버는 외형 제안과 수락을 지원하지만 `src/hq/`에는 아직 제안을 수락하는 화면이 없습니다. `CharmLookCard`는 이미 수락한 외형의 선택 이유만 보여 주므로 외형 수락은 랜딩 문구에서 제외했습니다.
