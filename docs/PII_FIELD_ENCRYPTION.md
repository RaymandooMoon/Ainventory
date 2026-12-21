# 개인정보 필드 암호화 검토 (비밀번호 · 세션 · 복호화 가능한 암호화)

> 근거 결정: "14. 암호화 신고 ... -> 개인정보 복호화 가능한 암호화를 지원해야 하나 고민이에요. 패스워드는 당연히 복호화 불가능한 암호화로 하세요."
> 이 문서의 수출 규제·법률 관련 내용은 일반적인 안내이며 법률 자문이 아닙니다.

## 1. 결론

- **비밀번호는 이미 복호화 불가능**(scrypt + 비밀번호마다 랜덤 솔트). 그대로 두되, 비용 인자는 다음 단계에서 올립니다(로그인 시 재해시).
- **개인정보 필드 암호화는 "전부"가 아니라 단계적으로**: 1단계 신체 치수·피부톤·아이 프로필 → 2단계 이메일(검색용 블라인드 인덱스 포함). DB 전체는 이미 Cloud SQL 기본 저장 암호화가 적용돼 있으므로, 앱 단 암호화는 "DB 덤프·백업·운영자 조회가 새도 읽히지 않게" 하는 추가 방어입니다.
- **스토어 암호화 신고**: 표준 암호화만 사용 → 면제. `ITSAppUsesNonExemptEncryption = false`. 앱 단 AES-GCM을 추가해도 표준 알고리즘이라 면제 판단은 그대로입니다(아래 6절).

## 2. 현재 상태 (코드로 확인)

| 대상 | 방식 | 위치 |
| :--- | :--- | :--- |
| 비밀번호 | `crypto.scryptSync(pw, salt, 64)`, 솔트 = 랜덤 16바이트(hex), 저장 형식 `salt:hash`, 비교는 `timingSafeEqual`. **단방향, 복호화 불가** | `server/db.js` `hashPassword` / `verifyPassword` |
| 세션 토큰 | 이번 릴리스에서 **SHA-256 해시로 저장**하도록 변경(리드 작업) | `sessions` |
| 이미 해시로 저장 | 뉴스레터 인증 코드·토큰, 공유 옷장 초대 토큰, MCP OAuth 토큰·코드, 이메일 OTP, 비밀번호 재설정 코드 | `*_hash` 컬럼 |
| **평문으로 남은 비밀값** | `users.verification_token`(48자 hex), `users.verification_code`(6자리) — 이메일 인증용 | `authLegacyAndLoginRoutes.js` |
| 사용자 AI 키 | AES-256-GCM, 12바이트 랜덤 IV, 인증 태그, `{v:1, alg}` JSON. 키 = SHA-256(`ainventory:ai-cred:v1:` + `AI_CREDENTIAL_ENCRYPTION_KEY`), 운영에서 32자 미만이면 기동 실패 | `server/aiCredentialService.js` |
| 운영 DB | Cloud Run(서울 `asia-northeast3`) + **Cloud SQL PostgreSQL 16**(ENTERPRISE, zonal, SSD, 매일 백업 7개 보관, 같은 리전). CMEK 옵션 없음 → **Google 관리 키로 저장 암호화**(데이터·백업) | `scripts/setup-gcp-prod.sh`, `.github/workflows/deploy-cloud-run.yml` |
| 파일 | GCS 비공개 버킷(Zone B: 옷·영수증 사진), 임시 버킷(Zone C: 피팅 캐시, 1일 후 자동 삭제). 서명 URL 최대 15분 | `server/storageAdapter.js` |
| 전송 구간 | 앱↔서버 HTTPS(TLS), Cloud Run↔Cloud SQL은 Cloud SQL 커넥터(`--add-cloudsql-instances`) | |
| 기타 | `render.yaml`(싱가포르, free, Docker)에는 `DATABASE_URL`이 없어 컨테이너 안 SQLite 파일로 동작. **실사용자 데이터가 이 경로로 들어가는지 확인 필요** — 들어간다면 위 Cloud SQL 설명이 적용되지 않음 | `render.yaml` |

**빠른 개선(작음)**: `verification_token`·`verification_code`도 다른 토큰처럼 SHA-256 해시로 저장. 이메일 링크·코드 비교만 해시로 바꾸면 됩니다.

### 비밀번호 비용 인자

- Node `scrypt` 기본값은 N=16384(2^14), r=8, p=1. 현재 코드는 옵션을 주지 않아 이 값입니다.
- OWASP Password Storage Cheat Sheet는 scrypt를 쓴다면 **최소 N=2^17, r=8, p=1**을 권장합니다(1순위는 Argon2id). 현재 값은 그 기준의 1/8입니다.
- 올릴 때 주의점:
  - N=2^17·r=8이면 해시 한 번에 메모리 약 128MB → Node 기본 `maxmem`(32MB)을 넘으므로 `maxmem` 지정 필요. Cloud Run 인스턴스 메모리·동시 요청 수와 같이 봐야 합니다.
  - `scryptSync`는 이벤트 루프를 막습니다. 비용을 올리면 비동기 `crypto.scrypt`로 바꿔야 로그인 중 다른 요청이 멈추지 않습니다.
  - 저장 형식에 파라미터가 없으므로 `scrypt$2$N$r$p$salt$hash` 같은 버전 형식을 추가하고, **로그인 성공 시 옛 형식이면 새 형식으로 재해시**합니다. 기존 `salt:hash`는 계속 검증 가능해야 합니다.
- 이번 릴리스에서는 바꾸지 않습니다(로그인 경로 변경은 리드의 세션 변경과 분리).

## 3. 민감 컬럼 목록 (실제 스키마 기준)

| 테이블 | 컬럼 | 검색·정렬에 쓰임 | 비고 |
| :--- | :--- | :--- | :--- |
| `users` | `email` | **예** (로그인, 중복 확인, 초대·CBT 허용 목록 등 수십 곳에서 비교) | 2단계 |
| `users` | `username`, `display_name`, `closet_name` | `username` 예(로그인·UNIQUE) | 표시용 이름은 1.5단계 |
| `users` | `height_cm`, `weight_kg`, `chest_cm`, `waist_cm`, `hip_cm`, `head_cm`, `body_fat_pct`, `body_shape`, `age`, `age_group`, `gender` | 아니오(통계 생성 시 읽기만) | **1단계** |
| `users` | `skin_tone_hex`, `skin_undertone_lab`, `personal_color` | 아니오 | **1단계** |
| `users` | `apple_sub` | 예(레거시 조회) | 2단계 |
| `users` | `verification_token`, `verification_code` | 예 | 암호화 말고 **해시** |
| `user_identities` | `provider_sub`, `provider_email` | `provider_sub` 예(UNIQUE, 로그인) | 2단계 |
| `child_profiles` | `nickname`, `birth_ym`, `age_band`, `height_cm`, `weight_kg` | 아니오 | **1단계**(화면 붙이기 전에 적용하면 이전 작업 없음) |
| `garments` | `receipt_image_url` 외 이미지 경로, `purchase_store`, `purchase_date`, `price` | 일부 | 경로 자체보다 **GCS 객체**가 민감. 1단계 범위는 "경로 참조 유지 + 버킷 접근 통제" |
| `closet_ai_messages` | `content` | 아니오 | 사용자가 무엇이든 적을 수 있음. 3단계 후보 |
| `closet_invitations`, `cbt_allowlist_emails`, `email_otp_codes`, `password_reset_tokens`, `newsletter_subscribers`, `cbt_feedback_reports` | 이메일 계열 | **예**(대부분 이메일이 PK 또는 조회 키) | 2단계에서 `users.email`과 같은 블라인드 인덱스 |
| `push_subscriptions` | `endpoint`, `p256dh`, `native_token` | `endpoint` 예(UNIQUE) | 기기 식별자. 3단계 후보 |
| `user_ai_credentials` | `encrypted_key_json` | 아니오 | **이미 AES-256-GCM** |

## 4. 선택지 비교

| 방식 | 막아 주는 것 | 못 막는 것 | 비용 |
| :--- | :--- | :--- | :--- |
| A. 저장 암호화(현재, Cloud SQL 기본) | 디스크·백업 매체 분실, Google 데이터센터 물리 접근 | DB 접속 권한이 있는 사람·앱 취약점(SQL 인젝션)·DB 덤프 유출 — 다 평문으로 보임 | 0 |
| A+. CMEK(Cloud KMS 고객 관리 키) | A + 키 폐기로 데이터 무력화, 키 접근 감사 로그 | A와 동일(접속하면 평문) | 낮음. 기존 인스턴스는 CMEK로 바꿀 수 없어 **새 인스턴스 생성·이전** 필요 [확인 필요] |
| B. 앱 단 AES-256-GCM + KMS 봉투 암호화 | DB 덤프·백업·읽기 전용 계정·로그로 새는 경우 | 앱 서버 자체 탈취(앱은 키를 쓸 수 있음) | 중간~큼(아래) |
| C. B + 블라인드 인덱스(HMAC) | B + 암호화된 컬럼으로도 "같은 값 찾기" 가능 | 부분 검색·정렬·LIKE, 값이 몇 개 안 되는 컬럼의 빈도 추정 | B보다 큼 |

### B 구성 (권장 형태)

- **봉투 암호화**: 데이터 키(DEK, 32바이트)로 필드를 AES-256-GCM 암호화. DEK는 Cloud KMS의 키(KEK)로 감싸서 DB(`encryption_keys` 테이블) 또는 Secret Manager에 보관. 기동 시 KMS로 한 번 풀어 메모리에 둠 → 요청마다 KMS를 부르지 않아 성능 부담이 작음.
- **저장 형식**: `enc:v1:<keyId>:<iv>:<tag>:<ciphertext>`(base64url). `keyId`가 있어 키 교체 중에도 옛 값 복호화 가능. AAD(추가 인증 데이터)에 `table.column.rowId`를 넣어 다른 행에 붙여 넣는 공격을 막음.
- **기존 헬퍼 재사용**: `aiCredentialService.js`의 GCM 코드를 공용 `server/fieldCrypto.js`로 옮기고 키 공급만 KMS로 바꿈. AI 키도 같은 체계로 이전 가능.
- **키 교체**: 새 DEK 추가 → 새 쓰기는 새 키 → 배치 작업이 옛 행을 다시 암호화 → 옛 DEK 폐기. KEK는 KMS 자동 교체(감싸기만 다시).
- **백업**: 백업에도 암호문만 남음. 단 **DEK가 사라지면 백업도 복구 불가** → 감싼 DEK를 DB 밖(Secret Manager)에도 보관하고 복구 훈련을 한 번 할 것.

### 블라인드 인덱스 (C)

- `email_bidx = HMAC-SHA256(인덱스 키, lower(trim(email)))`을 별도 컬럼에 저장하고 UNIQUE·조회는 이 컬럼으로. 인덱스 키는 암호화 키와 분리.
- 되는 것: 정확히 같은 값 찾기(로그인, 중복 가입 확인, 허용 목록 확인).
- **안 되는 것**: `LIKE` 부분 검색(관리자 사용자 검색), 이메일 정렬, DB에서 바로 `lower(email) = ?` 비교, SQL 콘솔에서 눈으로 확인, 이메일을 PK로 쓰는 테이블(`email_otp_codes` 등) — PK를 `email_bidx`로 바꿔야 함.
- 메일 발송·화면 표시는 복호화 후에만 가능하므로 관련 코드(수십 곳)를 모두 서비스 함수 경유로 바꿔야 합니다.

## 5. 권장안과 단계별 계획

**권장: A는 유지, B를 1단계 범위부터. C(이메일)는 CBT 이후.** CMEK(A+)는 Cloud SQL 이전이 필요하므로 이번 출시 범위에서 빼고 별도 결정.

| 단계 | 범위 | 하는 일 | 깨지는 것 | 노력(대략) |
| :--- | :--- | :--- | :--- | :--- |
| 0 (이번) | 비밀 | 세션 토큰 해시(리드), `verification_token`·`verification_code` 해시 | 없음 | 0.5일 |
| 1 | 신체 치수·피부톤·성별·나이, `child_profiles` 측정값 | `fieldCrypto` 모듈, KMS 봉투 키, 쓰기 시 암호화·읽기 시 복호화(사용자 정보 응답 생성부), 기존 행 일괄 암호화 스크립트, 내보내기·삭제 경로 확인 | 통계 생성이 DB에서 평균 등을 직접 계산한다면 앱에서 계산하도록 변경 필요 [확인 필요], 숫자 컬럼(`REAL`)을 `TEXT`로 바꾸거나 새 `*_enc` 컬럼 추가 | 3~5일 + 테스트 |
| 1.5 | `display_name`, `closet_name`, `provider_email` | 1단계와 같은 방식 | 관리자 화면 이름 검색 | 1~2일 |
| 2 | `users.email` 및 이메일 키 테이블, `provider_sub`, `apple_sub` | 블라인드 인덱스 컬럼 추가 → 이중 쓰기 → 조회를 인덱스로 전환 → 평문 컬럼 제거. PK가 이메일인 테이블 재설계 | 관리자 부분 검색, 이메일 정렬, SQL 직접 조회 운영 습관 | 1~2주 |
| 3 | 채팅 내용, 푸시 엔드포인트 | 필요 시 | 채팅 검색 | 별도 |

**솔직한 평가**
- 1단계는 효과 대비 비용이 좋습니다. 검색에 안 쓰는 컬럼이라 깨지는 곳이 적고, "몸 치수·피부톤은 암호화 보관"이라고 처리방침에 쓸 수 있습니다.
- 2단계(이메일)는 로그인·초대·CBT·뉴스레터·삭제 등 이메일을 직접 비교하는 코드가 많아 버그 위험이 큽니다. 지금 위협(DB 덤프 유출)에 대한 효과는 1단계보다 작지 않지만, CBT 전 일정에 넣기는 무겁습니다.
- 앱 서버가 키를 쓰므로 앱 단 암호화도 **앱 취약점 자체는 못 막습니다**. 접근 통제(owner-only 쿼리, 관리자 권한, 감사 로그)가 여전히 1차 방어입니다.
- sql.js(로컬·테스트)와 PostgreSQL 양쪽에서 같은 코드가 돌아야 하므로 DB 함수(pgcrypto)가 아니라 **Node 표준 `crypto`**로 구현합니다.

## 6. 스토어 암호화 신고 (App Store 수출 규정 질문)

- 앱이 쓰는 암호화: HTTPS/TLS(OS·브라우저 제공), iOS·Android OS가 제공하는 암호화, 서버의 Node 표준 라이브러리 암호화(scrypt, SHA-256, AES-256-GCM). **자체 개발 알고리즘이나 비표준 암호화 없음.**
- 이 경우 App Store Connect의 "암호화를 사용하나요"에는 표준 암호화만 쓰는 면제 대상으로 답하고, iOS `Info.plist`에 **`ITSAppUsesNonExemptEncryption` = `false`**를 넣어 빌드마다 묻지 않게 합니다(`docs/STORE_SUBMISSION_CHECKLIST.md` 8번 항목).
- 앱 단 AES-GCM 필드 암호화를 추가해도 면제 판단은 바뀌지 않는다고 봅니다: 표준 알고리즘(AES)을 플랫폼·표준 라이브러리로 쓰고, 목적이 사용자 데이터 보호이며, 암호화 기능 자체를 제품으로 제공하지 않기 때문입니다. 또 이 암호화는 **서버에서** 일어나 앱 바이너리에 들어가지 않습니다.
- 자체 암호 알고리즘을 만들거나, 암호화 자체가 주 기능인 기능(예: 사용자 간 종단 간 암호화 메신저)을 앱에 넣으면 다시 검토합니다.
- 위 내용은 일반적인 안내입니다. 프랑스 배포 등 국가별 추가 신고가 필요한지는 출시 국가가 정해지면 확인합니다 [확인 필요].
