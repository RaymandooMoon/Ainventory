# Spatial AI HQ 법무·신뢰 문서 (초안)

> **상태: 초안. 법률 검토 전에는 게시하지 않습니다.** 변호사 검토를 거친 뒤 `{{...}}` 자리를 채우고 서비스 주소에 올립니다.
> 이 문서들은 코드가 실제로 하는 일만 적었습니다. 코드가 바뀌면 아래 "데이터 목록"을 먼저 고치고, 그다음 각 문서를 맞춥니다.

| 문서 | 용도 |
|---|---|
| [PRIVACY_POLICY.ko.md](PRIVACY_POLICY.ko.md) · [PRIVACY_POLICY.en.md](PRIVACY_POLICY.en.md) | 개인정보처리방침 (PIPA·GDPR) |
| [TERMS_OF_SERVICE.ko.md](TERMS_OF_SERVICE.ko.md) · [TERMS_OF_SERVICE.en.md](TERMS_OF_SERVICE.en.md) | 이용약관 (무료 베타) |
| [PLAY_DATA_SAFETY.md](PLAY_DATA_SAFETY.md) | Google Play Console 데이터 보안 양식 답변 |

## 채워야 할 자리

| 자리 | 뜻 | 정하는 곳 |
|---|---|---|
| `{{제품명}}` / `{{PRODUCT}}` | 확정 제품명 | 결정 D1 |
| `{{서비스 주소}}` / `{{SERVICE_URL}}` | 서비스 도메인 (임시 `hq.ainvtry.com`) | 결정 D1 |
| `{{운영자}}` / `{{OPERATOR}}` | 운영 주체(개인사업자 또는 법인) 이름 | 의장님 |
| `{{주소}}` / `{{ADDRESS}}` | 사업장 주소 | 의장님 |
| `{{연락처}}` / `{{CONTACT}}` | 개인정보 문의 메일 | 의장님 |
| `{{보호책임자}}` / `{{DPO}}` | 개인정보 보호책임자 이름·직책 | 의장님 |
| `{{시행일}}` / `{{EFFECTIVE_DATE}}` | 시행일 | 공개 시 |

## 데이터 목록 (코드 기준, 2026-12-12)

| 데이터 | 저장 위치 (`server/hq/hqSchema.js`) | 어디서 오나 | 보관 |
|---|---|---|---|
| 로그인 제공자, 제공자 사용자 ID, 이메일(제공자가 인증한 경우만), 표시 이름, 언어 | `hq_users` | Google·GitHub 로그인 | 계정 삭제 시 즉시 삭제 |
| 로그인 세션 (토큰의 SHA-256 해시만) | `hq_sessions` | 로그인 | 30일 후 만료, 만료분은 정리 작업이 삭제 |
| 워크스페이스 이름·템플릿·요금제·지역, 구성원 역할 | `hq_workspaces`, `hq_members` | 사용자 입력 | 계정 삭제 시 즉시 삭제 |
| AI 이름·도구 종류·외형과 고른 이유 | `hq_agents` | 사용자 입력, AI가 MCP로 제안 | 계정 삭제 시 즉시 삭제 |
| AI별 MCP 토큰 (SHA-256 해시만) | `hq_agent_tokens` | 키 발급 | 계정 삭제 시 즉시 삭제 |
| OpenAI·Anthropic 관리자 키 (AES-256-GCM 암호화, 앞자리 마스킹만 표시) | `hq_connector_credentials` | 사용자가 직접 등록 | 사용자가 지우거나 계정 삭제 시 즉시 삭제 |
| 일별 토큰 사용량·비용·오류 수 | `hq_usage_daily` | AI 자가 보고, 등록한 키로 제공자 사용량 API 조회 | 7일 (베타) |
| 승인 요청 제목·내용, 결정 | `hq_approvals` | AI가 MCP로 요청, 사용자가 결정 | 7일 (베타) |
| 감사 기록 (행동 종류, 비밀처럼 보이는 키를 뺀 메타 정보) | `hq_audit_log` | 서버 | 7일 (베타) |
| 가입 위험 점수와 사유 코드 | `hq_audit_log` (`user.signup`) | GitHub 계정 생성일, 메일 인증 여부·도메인 | 7일. 계정 생성일 자체는 저장하지 않음 |
| 계정 삭제·가입 거절 기록 (사용자 ID의 솔트 해시 또는 제공자 이름만) | `hq_audit_log` (워크스페이스 없음) | 서버 | 90일 |
| IP 주소 | 요청 제한 카운터 (`rateLimitStore.js`, 키 `hq:ip:<IP>`) | 요청 | 1분 창이 지나면 의미 없음. 별도 저장 안 함 |

- 보관 기간 7일은 `hq_entitlements.retention_days`이며 `POST /api/hq/v1/internal/maintenance` 정리 작업이 지웁니다(`server/hq/hqRetention.js`). 이 작업을 주기적으로 부르는 스케줄러 등록은 아직 하지 않았습니다.
- 내보내기: `GET /api/hq/v1/account/export` (JSON). 암호화된 키는 내보내지 않고 제공자 이름과 마스킹된 앞자리만 넣습니다.
- 삭제: `DELETE /api/hq/v1/account`. 소유 워크스페이스와 그 안의 모든 행을 한 트랜잭션에서 지우고, 실시간 연결도 끊습니다.
- 처리 장소: Google Cloud 서울 리전(`asia-northeast3`). 실시간 워커(Cloudflare)는 아직 배포하지 않았습니다(결정 D7).
- 우리가 하지 않는 것: 광고 SDK, 교차 앱 추적, 사용자 저장소 쓰기 권한(결정 Q10), 제공자 키로 사용량 조회 외의 호출.
