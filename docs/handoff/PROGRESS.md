# HQ 상품화 진행 기록 (PROGRESS)

> 압축 후 이어갈 때: 이 파일 → [CLAUDE_CODE_HANDOFF.md](CLAUDE_CODE_HANDOFF.md) → [../HQ_PRODUCTIZATION_MASTERPLAN.md](../HQ_PRODUCTIZATION_MASTERPLAN.md) 순서로 읽습니다.
> 브랜치 `claude/sleepy-mccarthy-yflmur` · PR https://github.com/RaymandooMoon/Ainventory/pull/83 (머지는 의장님 승인 후)

## 밤사이 요약
(마지막에 정리합니다)

## 단계별 기록

### W0 — 모바일 줌·텔레메트리 (완료, CI 확인 중)
- 한 일: /office-studio 폰 첫 화면 개요 줌(154%), 버튼·핀치 줌 E2E, viewport `user-scalable=no` 제거, agent-pulse 오피스 동기화 실패 원인 보고(`reason`)·HMAC 서명·타임아웃 4초, AGENTS 예산 테스트 복구.
- CI 조사 중 발견한 기존 결함 3건을 고쳤습니다.
  1. 맑은 날에도 날씨 캔버스가 붙던 문제 (`c9544e3`)
  2. CI가 `dist-site`를 만들지 않아 `/dev-slice`·`/office-studio` E2E가 전부 옷장 앱으로 떨어지던 문제 (`c913c53`)
  3. three.js 무대가 있는데도 2D 비 레이어가 겹치던 문제 (3D가 없을 때만 2D 폴백)
- 테스트: verify:quick 통과, officePlatform E2E 로컬 18/18.
- 로컬에서만 실패하는 테스트: `mobile-flows` 4번(Open-Meteo 차단), `cbtAuthAndFeedback` 7번. 둘 다 main에서도 똑같이 실패합니다.

### 제품명 제안 (완료)
- [PRODUCT_NAME_PROPOSAL.md](PRODUCT_NAME_PROPOSAL.md): 후보 5개, 추천 Deskling. 결정은 [MORNING_DECISIONS.md](MORNING_DECISIONS.md) D1.

### A — 계정·워크스페이스·권한·감사 (완료, `7f60cf3`)
- `server/hq/*` 11개 파일, `/api/hq/v1` (HQ_ENABLED=1일 때만 동작, 기본 404).
- 테스트: API 15건, 단위 7건. security-reviewer PASS(MEDIUM 2건과 LOW 6건 반영), pr-test-analyzer `UPM QC VERDICT: PASS`(1차 FAIL → 누락 테스트 보강 후 PASS).
- 남은 일: `api.js`를 거친 32KB 본문 제한(413) 통합 테스트, 쓰기 60/분 레이트 리밋 테스트, `/hq/` 화면(시안 필요).

### C — MCP 신규 도구·/connect·사용량 수집기·실행 제한 (완료)
- 기존 실행기: 자사 테넌트(`OFFICE_PLATFORM_EXECUTOR_TENANTS`, 기본 `invtry-hq`) 외에는 github_merge·github_workflow·cbt_approve를 네트워크 호출 전에 거절.
- `POST /api/hq/v1/mcp` (JSON-RPC, Bearer `hqa_` 토큰): office_choose_appearance(제안만 저장, 사용자가 수락), office_report_usage, office_request_approval, office_get_approval(자기 요청만 조회).
- AI별 토큰 발급·재발급(이전 토큰 폐기), 승인 큐(에이전트당 대기 20건), 사용량 일별 집계, OpenAI·Anthropic 관리자 키 커넥터(AES-256-GCM 암호화, 목록은 마스킹), 사용량 수집기(Anthropic 금액은 센트 단위 → /100).
- 아바타 파츠 카탈로그 `src/shared/hqAvatarCatalog.js` (몸 4·옷 8·머리 8·소품 6).
- `/hq/` 연결 화면: 시안 A 구현(D3), 5개 도구 스니펫. 로컬 서버 스크린샷 모바일·데스크톱 가로 넘침 없음, 콘솔 오류 0.
- 테스트: API 8건(hqConnect), 단위 15건(수집기 5·카탈로그 3·스니펫 4·실행기 가드 3). verify:quick 820/820, upm:check PASS(42 여정).
- security-reviewer: 1차 FAIL(사용량 PK에 workspace_id 없음 → 테넌트 간 덮어쓰기) → 수정 후 PASS. 지적 LOW: 기존 DB는 옛 PK를 유지함 → HQ DB가 아직 없으므로(플래그 미사용) 영향 없음, 운영 켜기 전 확인.
- 남은 일: 수집기 스케줄러·내부 트리거, ChatGPT용 OAuth 2.1(F), /connect E2E.

### B — 실시간 계층: WorkspaceRoom Durable Object (완료, 배포 안 함, `2ee73f9`)
- `workers/hq-realtime/` 워커 + `WorkspaceRoom` DO. 워크스페이스마다 방 하나, 최근 이벤트 200건을 DO SQLite에 보관하고 접속(hello)·재접속(resume) 때 다시 보냄.
- 접속: `POST /api/hq/v1/workspaces/:workspaceId/ws-ticket` → 60초 일회용 티켓. 티켓은 URL이 아니라 `Sec-WebSocket-Protocol`로만 전달(G5). 방이 티켓 ID를 소모해 재사용 불가.
- 서버 → 방: 에이전트 생성, 외형 제안·확정, 승인 요청·결정, 사용량 보고 때 서명 이벤트 발송(실패해도 요청은 성공, 리다이렉트 안 따라감). 계정 삭제 시 그 사용자 소켓을 닫음(4003).
- 제한: 워크스페이스당 이벤트 분당 120건(재전송 ID 10분 기억), 소켓당 메시지 분당 120건·1KB·resume 분당 6회, 방당 소켓 50개, 소켓 수명 1시간, 허용 출처 미설정 시 전부 거절.
- 테스트: 단위 22건(티켓 7·방/라우터 15), API 7건. verify:quick 842/842, upm:check PASS(43 여정).
- security-reviewer: PASS. MEDIUM 3건(탈퇴자 소켓 유지, resume 대량 전송, 서명 요청 재전송으로 한도 소진)과 LOW 5건 반영. pr-test-analyzer: `UPM QC VERDICT: PASS`, 지적 사항(외형 이벤트·방 정원·뷰어 티켓 테스트) 보강.
- 남은 일: 실제 배포와 1만 동시 접속 비용 측정(배포 승인 필요), Cloudflare 레이트 리밋 규칙, 멤버 제거·역할 변경 시 소켓 회수(해당 API가 아직 없음), 프런트엔드 연결 코드.

## 다음 할 일
E → D → F·H·I 준비
