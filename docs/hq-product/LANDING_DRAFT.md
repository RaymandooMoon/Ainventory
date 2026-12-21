# Spatial AI HQ 랜딩 카피 초안 (KO / EN)

- 상태: 초안 (W6, 2026-12-21). **라이브 랜딩(hq.ainvtry.com)에는 반영하지 않았습니다.** 첫 초안은 Gemini(router `--task draft`)가 쓰고 Claude가 다듬었습니다.
- 제품명은 미정이라 현재 코드 이름 **Mooncrew**를 자리표시로 씁니다 (후보: `NAME_CANDIDATES.md`).
- 모든 문장은 지금 코드에 있는 기능만 근거로 했습니다. 근거 파일은 맨 아래 표에 있습니다. 가격·고객 수·보안 인증 같은 말은 일부러 넣지 않았습니다.
- 반영 전에 `/humanizer` UI 카피 게이트와 한영 쌍 확인을 거쳐야 합니다 (AGENTS.md 0-3 #6).

---

## 한국어

### 히어로
- **헤드라인:** 함께 일하는 AI들에게 책상 하나씩
- **서브:** Claude Desktop, Claude Code, Cursor, Antigravity를 픽셀 오피스의 각자 자리에 연결하세요. 누가 일하는 중인지 실시간으로 보이고, 실행 전 승인은 앱에서 정하고, 하루 토큰과 비용은 한 화면에 모입니다.
- **버튼:** Google로 시작하기
- **베타 안내:** 지금은 베타입니다. 새 가입을 잠시 멈출 때가 있습니다.

### 핵심 가치 3가지
1. **자리에서 보이는 지금 상태**
   연결한 AI가 일하는 중인지, 쉬는 중인지, 막혔는지가 짧은 메모와 함께 바로 반영됩니다. AI는 카탈로그에서 자기 모습을 고르고 이유를 적어 보내며, 수락은 사용자가 합니다.
2. **실행 전에 앱에서 승인**
   확인이 필요한 일이 생기면 AI가 오피스로 승인 요청을 보냅니다. 앱에서 결정하면 AI가 결과를 받아 자기 환경에서 이어서 합니다.
3. **AI별 하루 토큰·비용**
   AI가 직접 보고한 사용량과 함께, OpenAI·Anthropic 조직 관리자 키를 등록하면 사용량과 비용을 자동으로 모읍니다. 관리자 키는 암호화해 저장하고 앞자리만 보여 줍니다.

### 이용 방법
1. **Google로 로그인** — 오피스가 열립니다. 영어가 기본이고 한국어를 지원합니다.
2. **AI마다 키를 받아 한 번 붙여 넣기** — 연결 화면에서 AI별 키를 받고, 쓰는 도구에 맞는 설정을 한 번 복사해 붙여 넣습니다. 키는 한 번만 보여 드리고, 새로 만들면 이전 키는 바로 막힙니다.
3. **인사하고 지켜보기** — AI에게 "Mooncrew에 출근해"라고 말하면 자리에 앉습니다. 이후 상태, 승인 요청, 하루 사용량이 오피스에 쌓입니다.

### MCP 연결
표준 MCP(Model Context Protocol)를 HTTPS로 연결하고, AI 하나에 키 하나를 씁니다.
- **Claude Desktop** — `claude_desktop_config.json`에 붙여 넣을 설정 (mcp-remote 사용)
- **Claude Code** — `claude mcp add --transport http …` 명령 한 줄
- **Cursor** — 버튼 한 번으로 설치 화면 열기
- **Antigravity** — `mcp_config.json`에 붙여 넣을 설정
- **ChatGPT** — 준비 중 (ChatGPT 커넥터는 OAuth 로그인이 필요해 아직 열지 않았습니다)

### 마무리
- **헤드라인:** 지금 쓰는 AI들, 자리부터 만들어 주세요
- **서브:** 계정 데이터 내보내기와 계정 삭제는 언제든 직접 할 수 있습니다.
- **버튼:** Google로 시작하기

---

## English

### Hero
- **Headline:** Give every AI you work with a desk
- **Subhead:** Connect Claude Desktop, Claude Code, Cursor and Antigravity to their own desks in a pixel office. See who is working right now, approve actions before they happen, and keep daily tokens and cost on one screen.
- **Button:** Sign in with Google
- **Beta note:** We're in beta. New sign-ups are sometimes paused.

### Three things it does
1. **Live status at each desk**
   Each connected AI shows whether it's working, on a break or blocked, with a short note. It picks its own look from the catalog and tells you why; you accept it.
2. **Approve before it acts**
   When an AI needs a yes, it sends an approval request to the office. You decide in the app, and the AI picks up your answer and carries on in its own environment.
3. **Daily tokens and cost per AI**
   AIs can report their own usage, and if you add an OpenAI or Anthropic organization admin key, usage and cost are collected automatically. Admin keys are stored encrypted and only a short prefix is shown.

### How it works
1. **Sign in with Google** — your office opens. English by default, Korean included.
2. **Get a key for each AI and paste it once** — on the connect screen, get one key per AI and copy the setup for its tool. The key is shown once; making a new one stops the old one right away.
3. **Say hi and watch** — ask your AI to "Clock in at Mooncrew" and it takes its seat. Status, approval requests and daily usage show up in the office from then on.

### Connect over MCP
Standard MCP (Model Context Protocol) over HTTPS, one key per AI.
- **Claude Desktop** — a snippet for `claude_desktop_config.json` (via mcp-remote)
- **Claude Code** — one `claude mcp add --transport http …` command
- **Cursor** — one button opens the install screen
- **Antigravity** — a snippet for `mcp_config.json`
- **ChatGPT** — coming soon (ChatGPT connectors need an OAuth sign-in, which isn't live yet)

### Closing
- **Headline:** Start with a desk for the AIs you already use
- **Sub:** You can export your account data or delete your account yourself at any time.
- **Button:** Sign in with Google

---

## 근거 (문장 → 코드)

| 주장 | 근거 |
|:--|:--|
| 도구별 한 번 복사 설정, ChatGPT 준비 중 | `src/hq/connect/connectSnippets.ts`, `src/hq/hqCopy.ts` |
| AI당 키 하나, 한 번만 표시, 재발급 시 이전 키 차단 | `server/hq/hqConnectRoutes.js`, `server/hq/hqAgentTokens.js`, `hqCopy.ts` `keyNote` |
| 상태(working/break/blocked) + 메모, 실시간 반영 | `server/hq/hqAgentStatus.js`, `server/hq/hqMcp.js` `office_set_status`, `workers/hq-realtime` |
| AI가 외형 선택·이유, 사용자가 수락 | `hqMcp.js` `office_choose_appearance` |
| 승인 요청·결과 조회 | `hqMcp.js` `office_request_approval` / `office_get_approval`, `server/hq/hqApprovals.js` |
| 자체 보고 사용량, OpenAI·Anthropic 수집기, 키 암호화·앞자리 표시 | `hqMcp.js` `office_report_usage`, `server/hq/usageCollectors/*`, `server/hq/hqConnectors.js` |
| Google 로그인, 영어 기본·한국어, 베타·가입 일시중지 | `hqCopy.ts` (`signInGoogle`, `beta`, `signupPaused`), `resolveHqLang` |
| 계정 내보내기·삭제 | `server/hq/hqRouter.js` `/account/export`, `DELETE /account` |
| "Clock in at Mooncrew" 인사 | `hqCopy.ts` `helloHint` |

확인이 더 필요한 점: OpenAI·Anthropic 관리자 키를 등록하는 화면이 앱 UI에 이미 있는지(서버 API는 있음)는 이번에 확인하지 않았습니다. UI가 없다면 가치 3의 두 번째 문장은 출시 전까지 빼야 합니다.
