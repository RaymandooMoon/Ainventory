# 앱 내 방문수거 요청 설계 (서버 · 데이터 규칙 1차)

> 상태: 설계 + 서버 1차 구현(기능 플래그 `PICKUP_REQUESTS_ENABLED`, 기본 꺼짐). 화면 없음 · 외부 파트너 연동 없음.
> 대표 결정: 앱 내 방문수거 요청을 구축하되 결제·환불·파손/분실 처리는 파트너가 담당(앱 내 결제 없음). 파트너 계약과 법률 검토가 완료될 때까지 실사용자에게는 꺼진 상태로 배포합니다.
> 이 문서는 출시 전 확인 항목을 정리한 내부 설계 문서이며 법률 자문이 아닙니다. `site/public/privacy/index.html`은 기능이 꺼져 있고 미검토 상태이므로 아직 수정하지 않습니다.

## 1. 요약

| 항목 | 결정 |
| :--- | :--- |
| 기능 플래그 | `PICKUP_REQUESTS_ENABLED` (기본 꺼짐, 요청마다 확인). 꺼져 있으면 회원·관리자·온보딩 데모·비로그인 모두 모든 `/api/pickup/*` 경로에서 `404` (`CHILD_PROFILES_ENABLED`와 동일) |
| 결제 · 책임 범위 | 앱 내 결제 없음. 결제·환불·파손/분실 보상은 계약된 파트너가 직접 처리 |
| 외부 호출 | 현재 파트너 API 호출 없음. `submitted` 상태 전환은 DB 상태만 변경하며 제출 후에는 취소(`cancelled`)만 가능 |
| 암호화 | 주소·전화번호·출입 안내는 `server/fieldCrypto.js`로 AES-256-GCM 암호화 저장 (`enc:v1:<keyId>:<iv>:<tag>:<ciphertext>`, AAD에 테이블·컬럼·요청 ID·소유자 ID 결합) |
| 로깅 금지 | 주소·전화번호·출입 안내는 서버 로그·오류 메시지 어디에도 기록하지 않음 |

## 2. 데이터 모델 (SQLite · PostgreSQL 공용)

`server/pickupService.js`의 `ensurePickupTables(db)`가 `initDb()` 및 서버 기동 시 생성하며, `pickup_requests`와 `pickup_consent`는 `server/dbAdapter.js`의 `TABLES_WITHOUT_AUTO_ID`에 등록되어 PostgreSQL에서도 동일하게 동작합니다.

### `pickup_requests`

| 컬럼 | 형식 | 설명 |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` (UUID) | 추측 불가 식별자 |
| `user_id` | `INTEGER NOT NULL` FK (`users.id ON DELETE CASCADE`) | 요청 소유자. 모든 조회·수정·삭제는 `user_id = req.user.id`로 격리 |
| `garment_ids` | `TEXT NOT NULL` (JSON 배열) | 수거 대상 의류 ID 목록 (1~30벌, 요청자 본인 소유 의류만 허용 · 공유 옷장의 타인 의류·`sample`·`wishlist_u*` 거절) |
| `service` | `TEXT NOT NULL` | `'laundry' \| 'care' \| 'resale' \| 'donation'` |
| `preferred_date` | `TEXT` (`YYYY-MM-DD`) | 희망 수거일 (과거 날짜 거절) |
| `preferred_time_slot` | `TEXT` | `'dawn' \| 'morning' \| 'afternoon' \| 'evening' \| 'night'` |
| `address_line` | `TEXT` (암호문, NULL 허용) | 5~200자 수거 주소 (`enc:v1:...`), 파기·철회 시 `NULL` |
| `phone` | `TEXT` (암호문, NULL 허용) | 한국 전화번호(휴대폰·지역번호·070·안심번호 `050x`), 파기·철회 시 `NULL` |
| `access_note` | `TEXT` (암호문, 선택, NULL 허용) | 공동현관 비밀번호·문 앞 안내 등 최대 200자, 파기·철회 시 `NULL` |
| `status` | `TEXT NOT NULL` | `'draft' \| 'submitted' \| 'cancelled' \| 'completed'` |
| `created_at` / `updated_at` | `TEXT NOT NULL` (ISO UTC) | 생성·수정 시각 |
| `purge_after` | `TEXT` (ISO UTC, NULL 허용) | `completed` 또는 `cancelled` 전환 시점 + 30일 |

### `pickup_consent`

| 컬럼 | 형식 | 설명 |
| :--- | :--- | :--- |
| `user_id` | `INTEGER PRIMARY KEY` FK (`users.id ON DELETE CASCADE`) | 소유자 |
| `version` | `TEXT NOT NULL` | 동의 문구 버전 (현재 `2026-12-v1`) |
| `granted_at` | `TEXT NOT NULL` (ISO UTC) | 동의 시각 |

## 3. 별도 동의 규칙

- `pickup_consent`는 AI 처리 동의(`users.ai_processing_consent_at`)와 완전히 별개입니다. AI 동의만으로 방문수거를 신청할 수 없으며, AI 동의 철회도 방문수거 동의에 영향을 주지 않습니다.
- 현재 최신 동의 버전(`PICKUP_CONSENT_VERSION`)과 일치하는 동의가 없으면 방문수거 요청 생성 및 수정(단순 취소 제외)이 `428 PICKUP_CONSENT_REQUIRED`로 차단됩니다. 쓰기 트랜잭션 안에서도 동의를 다시 확인해 철회와 경합해도 개인정보가 저장되지 않도록 막습니다.
- `DELETE /api/pickup/consent`로 동의를 철회하면 동일 트랜잭션 안에서 `pickup_consent` 행을 삭제하고 해당 사용자의 모든 `pickup_requests` 행에서 `address_line`, `phone`, `access_note`를 즉시 `NULL`로 파기합니다.

## 4. 보관 · 파기 · 탈퇴 · 내보내기

| 경우 | 처리 |
| :--- | :--- |
| 완료(`completed`) · 취소(`cancelled`) 후 30일 경과 | 기존 주기 정리(`server/start.js` `sessionSweepTimer` -> `sweepPickupRequestRetention`)가 `purge_after <= now`인 행의 `address_line`, `phone`, `access_note`를 `NULL`로 삭제 (요청 이력 메타데이터만 유지) |
| 제출(`submitted`) 후 진행 없이 희망 수거일 30일 초과 경과 | 같은 주기 정리가 `preferred_date`가 30일을 초과해 지난 `submitted` 요청을 `cancelled`로 전환한 뒤, 다른 종료 상태와 동일하게 `address_line`, `phone`, `access_note`를 `NULL`로 파기 (요청 이력 메타데이터만 유지) |
| 임시저장(`draft`) 7일 경과 | 같은 주기 정리가 `created_at <= now - 7d`인 `draft` 행을 통째로 삭제 |
| 동의 철회 (`DELETE /api/pickup/consent`) | 해당 사용자의 모든 요청에서 `address_line`, `phone`, `access_note` 즉시 `NULL` 처리 |
| 회원 탈퇴 (`DELETE /api/auth/account`) | 탈퇴 트랜잭션(`PIPA_OPTIONAL_USER_TABLES`) + FK `ON DELETE CASCADE`로 `pickup_requests` 및 `pickup_consent` 전체 삭제 |
| 데이터 내보내기 (`GET /api/account/export`) | 소유자 본인에게만 복호화된 `pickupRequests`와 `pickupConsent` 포함 (플래그가 꺼져 있어도 기존 저장 데이터가 있으면 열람권 보장을 위해 포함) |

## 5. API 요약 (플래그 꺼지면 전부 404)

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/pickup/consent` | 현재 방문수거 동의 상태 및 최신 버전 조회 |
| `POST` | `/api/pickup/consent` | 동의 기록 (`granted === true` 엄격 일치 필수, `version?`) |
| `DELETE` | `/api/pickup/consent` | 동의 철회 + 저장된 주소·전화번호·출입 안내 즉시 파기 |
| `GET` | `/api/pickup/requests` | 내 방문수거 요청 목록 (본인 복호화) |
| `POST` | `/api/pickup/requests` | 요청 생성 (동의 필수, 입력·소유 의류 검증, 사용자당 10분 10회 생성 제한) |
| `GET / PATCH / DELETE` | `/api/pickup/requests/:id` | 내 요청 단건 조회·수정·삭제 (타인 ID·잘못된 UUID는 `404`; `PATCH`는 `draft`만 수정·제출 가능하며 `submitted`는 취소만 가능; `DELETE`는 `draft` 삭제·`submitted` 취소 전환; `completed`/`cancelled`는 보관 정리 전까지 유지하며 `409`) |

정식 로그인만 허용하며 `site_demo` · 온보딩 데모 · 샘플 계정은 `403`, 모든 응답은 `Cache-Control: private, no-store`로 반환합니다.

## 6. `PICKUP_REQUESTS_ENABLED`를 켜기 전 필수 선행 조건

아래 항목이 모두 끝나기 전에는 운영 환경에서 `PICKUP_REQUESTS_ENABLED`를 켜지 않습니다.

1. **파트너 계약 체결**: 세탁·케어·리셀·기부 제휴사와 정식 계약 체결. 결제·환불·파손/분실 보상 책임 소재, 개인정보 처리 위탁 또는 제3자 제공 계약서, 수거 상태 연동 API/웹훅과 장애 대응 절차 확정.
2. **동의 문구 법률 검토**: `pickup_consent` 문구와 버전(`PICKUP_CONSENT_VERSION`) 법률 검토 — 파트너 전달 방식이 제3자 제공인지 처리 위탁인지 구분, 필수(주소·전화번호)·선택(출입 안내) 고지, 공동현관 출입 안내 보관 범위와 즉시 파기 문구 확정.
3. **개인정보처리방침 개정 (`site/public/privacy/index.html`)**: 수집 항목(주소, 전화번호, 출입 안내), 제3자 제공/위탁 대상(확정 파트너명·항목·목적·보유 기간), 보유 기간(완료·취소 후 30일 파기, 제출 후 희망 수거일 30일 초과 미진행 시 취소 전환 후 파기, 임시저장 7일 삭제), 동의 철회 방법을 추가하고 사전 공지.
4. **스토어 데이터 안전성 선언 업데이트**:
   - **Apple App Store (App Privacy)**: `물리적 주소(Physical Address)`, `전화번호(Phone Number)`, `기타 사용자 콘텐츠(출입 안내)`를 `앱 기능`·`사용자와 연결됨: 예`·`추적: 아니오`로 추가.
   - **Google Play (Data safety)**: 주소·전화번호 수집 및 파트너 공유 여부, 암호화 전송·저장 및 삭제 요청 가능 여부 갱신.
5. **운영 키 · UI · 프로세스 맵**: 운영 전용 `PII_FIELD_ENCRYPTION_KEY`(또는 Cloud KMS 봉투 암호화)를 Secret Manager와 `docs/PRODUCTION_SECRETS_CHECKLIST.json`에 등록하고, Stitch 시안 승인 후 화면과 `src/contracts/userProcessMap.ts`를 연결.
