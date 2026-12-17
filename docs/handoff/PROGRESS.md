# HQ 상품화 진행 기록 (PROGRESS)

> 압축 후 이어갈 때: 이 파일 → [CLAUDE_CODE_HANDOFF.md](CLAUDE_CODE_HANDOFF.md) → [../HQ_PRODUCTIZATION_MASTERPLAN.md](../HQ_PRODUCTIZATION_MASTERPLAN.md) 순서로 읽습니다.
> 브랜치 `claude/sleepy-mccarthy-yflmur` · PR https://github.com/RaymandooMoon/Ainventory/pull/83 (머지는 의장님 승인 후)

## 밤사이 요약 (2026-12-10 밤, 아침 검토용)

**완료** (모두 PR #83 브랜치에 push, 머지는 하지 않았습니다)
- W0 마무리: CI가 `dist-site`를 만들지 않던 문제와 2D·3D 비가 겹치던 문제를 고쳤습니다. 20분 타임아웃은 더 이상 나지 않습니다.
- 제품명 제안서: 후보 5개, 추천 Deskling.
- A: 계정·워크스페이스·권한·감사 API (`/api/hq/v1`, `HQ_ENABLED=1`일 때만 동작).
- C: MCP 신규 도구 4종, AI별 토큰, 승인 큐, 사용량 수집기(OpenAI·Anthropic), `/hq/` 연결 화면(시안 A), 기존 실행기는 자사 테넌트만 실행.
- B: Durable Object 실시간 방과 60초 일회용 티켓. 코드와 테스트만 있고 배포는 하지 않았습니다.
- E: 800줄 넘던 3개 파일을 동작 변경 없이 나눴습니다. 가장 큰 파일이 이제 764줄이고, officePlatform E2E 18/18이 매번 통과했습니다.
- D: 파츠 아바타 합성 PoC. 무작위 20조합 × 포즈 6종에서 레이어 어긋남 0건입니다. 실제 그림은 아직 없습니다.
- 검증: verify:quick 845/845, upm:check PASS(43 여정). security-reviewer는 A·B·C 모두 PASS, pr-test-analyzer는 HQ-01·02·03 모두 PASS.

**진행 중 / 못 한 것**
- F·H·I 준비는 시간이 모자라 시작하지 못했습니다.
- B 배포와 1만 동시 접속 비용 측정은 배포 승인이 필요해 하지 않았습니다.

**막힘**
- CI E2E `mobile-flows` 4번이 실패합니다. 원인은 이 PR이 아니라 main과 같은 테스트·코드 충돌입니다: 플랫레이 모드 야외 무대에서 비가 올 때 2D 비 레이어를 보여 줄지가 정해져 있지 않습니다. PR에 설명 댓글 1개를 남겼습니다. → D6
- 로컬 환경에서는 Open-Meteo가 막혀 있어 날씨 E2E 2건이 늘 실패합니다(CI에서는 Open-Meteo에 접속 가능).

**의장님 결정 필요** → [MORNING_DECISIONS.md](MORNING_DECISIONS.md)
- D1 제품명 · D2 PR #83 머지 · D3 /connect 시안 A/B · D4 ChatGPT 연결 시점 · D5 실행기 테넌트 제한
- D6 플랫레이 야외 비 레이어 · D7 실시간 워커 배포 · D8 아바타 그림 생성 착수

## 단계별 기록

### W0 — 모바일 줌·텔레메트리 (완료)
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

### E — 800줄 초과 파일 분할 (완료, 동작 변경 없음)
| 원래 파일 | 줄 수 | 나눈 결과 | 커밋 |
|---|---|---|---|
| `execSuiteRenderer.ts` | 2,766 | 장면 상태·입력·프레임·그리기·렌더·컨트롤러 9개 파일 (최대 764줄) | `39bd642` |
| `OfficeStudioEditorPage.tsx` | 2,029 | 상태 훅·핸들러·화면 조각 10개 파일 (최대 521줄) | `964488b` |
| `ExecSuiteSlicePage.tsx` | 3,266 | 상태 훅 3개·핸들러·화면 조각 9개 파일 (최대 564줄) | `45c5e4b` |
- 방법: TypeScript 이름 변경 도구로 옮겼습니다. 렌더러의 클로저 `let`은 상태 객체 `st` 하나로 모았고, React 화면 조각은 컴포넌트가 아니라 그 자리에서 호출하는 함수로 바꿔 DOM·훅 순서가 그대로입니다.
- 검증: typecheck 통과, 단위 테스트 통과, officePlatform E2E 18/18(ios-notch·android-foldable)을 분할마다 확인했습니다.
- 알려진 점: `execSliceLiveEffects.ts`에 `exhaustive-deps` 경고 13건이 새로 생겼습니다. 상태 setter와 ref가 매개변수로 넘어와 린터가 안정 값임을 모르기 때문입니다. 동작을 바꾸지 않으려고 의존성 배열은 그대로 뒀습니다.

### D — 파츠 아바타 PoC (완료, 코드만)
- `src/hq/avatar/avatarCatalog.ts`(서버 MCP 검증과 같은 카탈로그 사용), `avatarCompositor.ts`(포즈 6종 고정 리그, 레이어별 기준점, 정수 좌표 그리기 계획, 조합별 캐시).
- 테스트: 무작위 20조합 × 포즈 6종에서 모든 레이어 기준점이 관절과 정확히 일치하고 셀 안에 들어옵니다. 알 수 없는 파츠·포즈는 거절합니다.
- 남은 일: 실제 파츠 그림 생성(기준 포즈 시트 고정)과 그림에 대한 누끼 잔여물 검사(ARO 시각 QC). → D8

### F — 참 뷰 (진행 중, `VITE_HQ_CHARM=1` 플래그 뒤, 기본 꺼짐)
- 시안: HTML 시안 2종(A 전신 초상, B 책상 디오라마, `docs/handoff/mockups/charm-*`). 의장님 선택(12/11): **섞어서** → A를 기본으로 B의 위쪽 AI 목록과 활동 기록을 더했습니다.
- 화면: `/hq/?view=charm`. 플래그가 없는 기본 빌드는 지금처럼 /connect만 엽니다. 참 뷰는 별도 청크라 /connect가 받는 코드는 그대로입니다.
- 상태 결정: 대기 승인 → 손 들기·말풍선·진동, 오늘 오류 → 걱정 얼굴·빨간 테두리, 15분 안 자기 활동 → 노트북, 그 외 → 커피. 오늘 비용이 $1 이상이고 이전 평균의 2배를 넘으면 지갑을 보여 줍니다.
- 해금: 기존 `progressionEngine`의 레벨 계산을 그대로 씁니다(일 1건 10XP, 연속 1일 5XP).
- 조작: 좌우 스와이프로 AI 바꾸기, 길게 눌러 인사, 흔들면 놀람, 기울이면 시선 이동(iOS는 버튼으로 권한 요청), 두 손가락을 모으면 사무실 전체 그리드, 승인을 기다리는 동안 방울 터뜨리기.
- 승인 카드: 승인·거절은 서버에 기록하고, 나중에는 이 화면에서만 숨깁니다(QC 지적 반영).
- 서버 변경은 없습니다. 기존 API 6개만 씁니다.
- 테스트: 단위 22건(`hqCharmModel`, `hqView`), E2E 2건(플래그 꺼짐 확인, 두 뷰포트). 플래그를 켠 화면은 목업 API로 폰·데스크톱·한영을 직접 확인했고 콘솔 오류는 0건입니다.
- pr-test-analyzer UPM-HQ-04: PASS.
- 남은 일: 실제 파츠 그림(D8) 연결, 실시간 이벤트 연결(B 배포 후), AI가 직접 상태를 알리는 도구(D9).

### H — 비용·남용 방지 (코드 완료, 운영 설정은 안 함)
- 가입 관문: 신규 가입마다 0~100점(인증 메일 없음 −40, 일회용 메일 −60, GitHub 계정 7일 미만 −40·30일 미만 −20)을 감사 로그에 남깁니다. 기본은 기록만 합니다. → D10
- 가입 중지 스위치 `HQ_SIGNUPS_PAUSED=1`: 새 가입만 막고 기존 사용자는 그대로 로그인합니다(위험 R5, 예산 80% 대응). 돌려보낸 사용자에게는 /connect에 한·영 안내가 뜹니다.
- IP당 분당 300건 제한(/health 제외). IPv6는 /64 단위로 묶습니다.
- 보관 기간 정리: `POST /api/hq/v1/internal/maintenance`가 워크스페이스별 보관 기간(베타 7일)이 지난 감사·사용량·승인과 만료 세션을 지우고, 사용량 수집을 한 번 돌립니다. OPS_CRON_TOKEN이나 Cloud Scheduler OIDC로만 부를 수 있고, CBT 배치 토큰으로는 안 됩니다. → D11
- 이미 있던 것: AI 6명 제한, 로그인 분당 20건, 쓰기 분당 60건, MCP 제한.
- 하지 않은 것: Cloud Billing 예산 알림(50·80·100%)과 Cloudflare 대시보드는 운영 설정이라 손대지 않았습니다. Gemini 브리핑은 아직 기능이 없어서 하루 5회 제한도 붙일 곳이 없습니다(권한 값 `geminiBriefDaily`만 있음).
- 운영 변수 7개를 시크릿 체크리스트에 pending으로 올렸습니다(HQ GitHub·Google OAuth 4개, 가입 스위치 2개, `VITE_HQ_CHARM`).
- 검증: verify:quick 876/876, HQ API·단위 49/49. security-reviewer PASS(MEDIUM 2·LOW 4 중 5건 반영, 1건 수용), pr-test-analyzer UPM-HQ-01 PASS(빠진 테스트 보강).
- 주의: 참 뷰의 해금·연속 일수는 감사 로그로 계산하므로, 보관 기간 7일이 지나면 줄어듭니다. 공개 전에 AI별 누적 카운터를 따로 두어야 합니다.
  → 2026-12-17 해결: AI별 누적 카운터 `hq_agent_progress`(일 누계·연속·최고 연속)를 MCP 도구 호출 때 갱신하고, 참 뷰는 감사 로그 값과 큰 쪽을 씁니다. 내보내기·계정 삭제에 포함.

### I — 법무·신뢰 (초안 완료, 게시 안 함)
- `docs/legal/hq/`: 개인정보처리방침 한·영, 이용약관 한·영, Play 데이터 보안 양식 답변, 코드 기준 데이터 목록(README).
- 코드가 실제로 하는 일만 적었습니다: 보관 7일, 계정 삭제 즉시 파기, 키 AES-256-GCM, 토큰 해시, 서울 리전, 저장소 쓰기 권한 없음, 가입 위험 점수(자동 결정 고지 포함).
- 운영자 이름·주소·연락처·보호책임자·시행일·관할 법원은 `{{...}}` 자리로 비워 두었습니다. → D12
- 시크릿 체크리스트의 마스터플랜 I 목록은 H 커밋에서 모두 pending으로 올렸습니다(GitHub OAuth 2개 포함).

### 의장님 결정 반영 (12/12)
- D11 `5859e9e`: 15분 정리 스케줄러(HQ_ENABLED=1일 때만), HQ IP 한도의 Worker 경유 방문자 IP(`HQ_CLIENT_IP_HOPS`).
- D1·D12 `66dc58e`: 제품명 Mooncrew, 법무 페이지 `/hq/?view=privacy|terms`(UPM-HQ-05, E2E 2개 뷰포트 통과).
- D9: MCP `office_set_status`, 참 뷰가 보고된 상태 우선. 보안 검토 PASS.
- D7: 미리보기 수동 배포 워크플로(머지 뒤 실행).
- D3·D8: Stitch 키 대기. D4·D5·D10: 이미 기본값.

### 의장님 결정 반영 (12/17)
- D3 시안 2: `/hq/` 연결 화면을 퀘스트 3단계(도구 고르기 → 붙여넣기 → AI 출근 인사)로. 단위 7개, E2E 2개 뷰포트 통과.
- D8 시안 3+4: `src/hq/avatar/pixel*.ts`가 카탈로그 파츠(피부 4·의상 8·헤어 8·소품 6 × 포즈 6)를 32×48 레이어로 그리고, 참 뷰 캐릭터를 `PixelAvatar`로 교체.

## 다음 할 일
1. PR #83 리뷰 후 머지(D2) → 완료 (PR #85까지 `main` 머지)
2. Stitch 키가 생기면 /connect 시안 비교(D3)와 파츠 그림(D8) → 완료 (12/17 D3=시안 2 퀘스트형 /connect, D8=3+4 코드로 그린 32×48 픽셀 아바타)
3. F 남은 일: 실시간 연결 (누적 카운터·픽셀 파츠 그림은 2026-12-17 완료)
4. Mooncrew 실시간 워커(`workers/hq-realtime`) 배포 및 `HQ_REALTIME_ORIGIN` · `HQ_DO_INTERNAL_SIGNING_KEY` 양쪽 동기화 (Cloud Run 측 `HQ_ENABLED=1` · `HQ_CLIENT_IP_HOPS=2` · `HQ_PUBLIC_ORIGIN` 및 시크릿 4종은 2026-12-12 활성화 완료)
5. GitHub Actions Variables에 `HQ_ENABLED=1` 등록(15분 정리 스케줄러 자동 생성용) 및 Google OAuth 리디렉션 URI(`https://ainvtry.com/api/hq/v1/auth/google/callback`) 확인

## 나중에 할 일 (2026-12-12 의장님 지시로 보류)
- **법무 문서(`docs/legal/hq/`) 빈칸 채우기**: `{{운영자}}`, `{{주소}}`, `{{보호책임자}}`, `{{시행일}}`, `{{관할 법원}}` 및 GDPR 적용 국가 연령 기준 확인(한·영 문서)
- **Mooncrew 헤더 이름 최종 확정**: 현재 `src/dev-hq/exec-slice/execSliceTopBarsView.tsx`에서 `"Mooncrew AI HQ"`로 표시되는 문구 유지 중 — 추후 확정
- **실시간 워커 비용 측정**: `ainvtry-hq-realtime-preview`(및 운영 전환 후 `ainvtry-hq-realtime`)의 Cloudflare 대시보드 요청 수 · CPU · DO SQLite 사용량 1주일 추적
