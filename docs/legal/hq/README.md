# Mooncrew 법무·신뢰 문서 (베타 게시본)

> **상태: 결정 D12에 따라 초안 그대로 베타에 게시합니다.** `/hq/?view=privacy`, `/hq/?view=terms`가 이 파일들을 그대로 보여 주고, 아직 채우지 않은 `{{...}}` 자리는 "확정 전"으로 표시합니다. 법률 검토는 정식 출시 전에 받습니다.
> 이 문서들은 코드가 실제로 하는 일만 적었습니다. 코드가 바뀌면 아래 "데이터 목록"을 먼저 고치고, 그다음 각 문서를 맞춥니다.

| 문서 | 용도 |
|---|---|
| [PRIVACY_POLICY.ko.md](PRIVACY_POLICY.ko.md) · [PRIVACY_POLICY.en.md](PRIVACY_POLICY.en.md) | 개인정보처리방침 (PIPA·GDPR) |
| [TERMS_OF_SERVICE.ko.md](TERMS_OF_SERVICE.ko.md) · [TERMS_OF_SERVICE.en.md](TERMS_OF_SERVICE.en.md) | 이용약관 (무료 베타) |
| [2027-01-04/](2027-01-04/) | 2027년 1월 4일부터 적용되는 방침과 약관 4개. 그 전까지 `/hq/`에 7일 전 공지를 띄우고 `&version=next`로 미리 보여 준다. 날짜는 `src/shared/hqPolicyDate.js` 한 곳에 있고, 그 시각에 글과 가입 나이 질문이 함께 바뀐다 |
| [PLAY_DATA_SAFETY.md](PLAY_DATA_SAFETY.md) | Google Play Console 데이터 보안 양식 답변 |

## 채워야 할 자리

| 자리 | 뜻 | 정하는 곳 |
|---|---|---|
| ~~제품명~~ | **Mooncrew**로 채움 | 결정 D1 |
| ~~서비스 주소~~ | 문서 본문에는 없음. 게시 위치는 `https://ainvtry.com/hq/` | 결정 D12 |
| ~~실시간 연결 업체~~ | Cloudflare, Inc.로 채움 | 결정 D7 |
| ~~운영자~~ | Raymond Moon(개인 개발자)으로 채움(2027-01-04 문서부터). 법인을 설립하면 바꿈 | 2026-12-27 |
| `{{주소}}` / `{{ADDRESS}}` | 사업장 주소 | 법인 설립 때 |
| ~~연락처~~ | 기존 공개 지원 메일 `raymond@ainvtry.com`으로 채움 (바꿀 경우 4개 문서 동시 수정) | 의장님 확인 |
| ~~보호책임자~~ | Raymond Moon으로 채움(2027-01-04 문서부터) | 2026-12-27 |
| `{{시행일}}` / `{{EFFECTIVE_DATE}}` | 처음 게시본에는 시행일을 적지 않았음. 새 문서는 2027년 1월 4일 | 2026-12-27 |
| `{{관할 법원}}` / `{{COURT}}` | 관할 법원 | 법인 설립 때 |

## 데이터 목록 (코드 기준, 2026-12-12)

| 데이터 | 저장 위치 (`server/hq/hqSchema.js`) | 어디서 오나 | 보관 |
|---|---|---|---|
| 로그인 제공자, 제공자 사용자 ID, 이메일(제공자가 인증한 경우만), 표시 이름, 언어, 만 14세 이상이라고 확인한 시각(2027-01-04부터) | `hq_users` | Google·GitHub 로그인 | 계정 삭제 시 즉시 삭제 |
| 로그인 세션 (토큰의 SHA-256 해시만) | `hq_sessions` | 로그인 | 30일 후 만료, 만료분은 정리 작업이 삭제 |
| 워크스페이스 이름·템플릿·요금제·지역, 구성원 역할 | `hq_workspaces`, `hq_members` | 사용자 입력 | 계정 삭제 시 즉시 삭제 |
| AI 이름·도구 종류·외형과 고른 이유 | `hq_agents` | 사용자 입력, AI가 MCP로 제안 | 계정 삭제 시 즉시 삭제 |
| AI별 MCP 토큰 (SHA-256 해시만) | `hq_agent_tokens` | 키 발급 | 계정 삭제 시 즉시 삭제 |
| OpenAI·Anthropic 관리자 키 (AES-256-GCM 암호화, 앞자리 마스킹만 표시) | `hq_connector_credentials` | 사용자가 직접 등록 | 사용자가 지우거나 계정 삭제 시 즉시 삭제 |
| 일별 토큰 사용량·비용·오류 수 | `hq_usage_daily` | AI 자가 보고, 등록한 키로 제공자 사용량 API 조회 | 7일 (베타) |
| 승인 요청 제목·내용, 결정 | `hq_approvals` | AI가 MCP로 요청, 사용자가 결정 | 7일 (베타) |
| AI가 마지막으로 알린 상태와 80자 메모 (AI당 한 줄, 새 보고가 덮어씀) | `hq_agent_status` | AI가 MCP `office_set_status`로 보고 (결정 D9) | 계정 삭제 시 즉시 삭제 |
| AI별 지난 일 기록 (작업 메모, 시작·종료 시각, 종료 상태, AI가 직접 적은 결과 200자) | `hq_agent_work_log` | AI가 MCP `office_set_status`로 보고 | 끝난 때부터 90일, 끝을 알리지 않은 일은 시작한 때부터 90일 (소유한 워크스페이스는 계정 삭제 시 즉시 삭제, 내보내기 포함) |
| Mooncrew 사무실에서 AI가 쓰는 캐릭터 (AI당 한 줄, 고르지 않으면 없음) | `hq_agent_character` | 소유자·관리자가 선택 | 계정 삭제 시 즉시 삭제 |
| AI별 누적 활동 수치 (일 누계, 연속 일수, 최고 연속, 마지막 활동 날짜. 내용은 저장하지 않음) | `hq_agent_progress` | 서버가 MCP 도구 호출 때 갱신 | 계정 삭제 시 즉시 삭제 |
| 감사 기록 (행동 종류, 비밀처럼 보이는 키를 뺀 메타 정보) | `hq_audit_log` | 서버 | 7일 (베타) |
| 가입 위험 점수와 사유 코드 | `hq_audit_log` (`user.signup`) | GitHub 계정 생성일, 메일 인증 여부·도메인 | 7일. 계정 생성일 자체는 저장하지 않음 |
| 계정 삭제·가입 거절 기록 (삭제: 사용자 ID의 솔트 해시와 지운 워크스페이스 수. 거절: 제공자 이름, 거절 종류, 위험 점수, 사유 코드) | `hq_audit_log` (워크스페이스 없음) | 서버 | 삭제 90일, 거절 7일 |
| IP 주소 | 요청 제한 카운터 (`rateLimitStore.js`, 키 `hq:ip:<IP>`) | 요청 | 1분 창이 지나면 의미 없음. 별도 저장 안 함 |

- 보관 기간 7일은 `hq_entitlements.retention_days`이며 `POST /api/hq/v1/internal/maintenance` 정리 작업이 지웁니다(`server/hq/hqRetention.js`). 이 작업을 주기적으로 부르는 스케줄러 등록은 아직 하지 않았습니다.
- 내보내기: `GET /api/hq/v1/account/export` (JSON). 암호화된 키는 내보내지 않고 제공자 이름과 마스킹된 앞자리만 넣습니다.
- 삭제: `DELETE /api/hq/v1/account`. 소유 워크스페이스와 그 안의 모든 행을 한 트랜잭션에서 지우고, 실시간 연결도 끊습니다.
- 처리 장소: Google Cloud 서울 리전(`asia-northeast3`). 실시간 워커(Cloudflare)는 아직 배포하지 않았습니다(결정 D7).
- 우리가 하지 않는 것: 광고 SDK, 교차 앱 추적, 사용자 저장소 쓰기 권한(결정 Q10), 제공자 키로 사용량 조회 외의 호출.
