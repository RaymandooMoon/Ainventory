# 앱 내 방문수거 요청 설계 (서버 · 파트너 어댑터 · 앱 UI)

> 상태: 설계 + 서버 · 파트너 어댑터(`test` 전용) · 앱 내 5단계 신청 시트 구현(기능 플래그 `PICKUP_REQUESTS_ENABLED`, 기본 꺼짐). 파트너 계약·법률 검토 완료 전까지 실사용자에게는 꺼진 상태로 배포하며, 온보딩 데모·샘플 계정에서는 저장 없는 미리보기(`PICKUP_DEMO_PREVIEW`, 기본 켜짐)만 제공합니다.
> 대표 결정: 앱 내 방문수거 요청을 구축하되 결제·환불·파손/분실 처리는 파트너가 담당(앱 내 결제 없음). 파트너 계약과 법률 검토가 완료될 때까지 실사용자에게는 꺼진 상태로 배포합니다.
> 이 문서는 출시 전 확인 항목을 정리한 내부 설계 문서이며 법률 자문이 아닙니다. `site/public/privacy/index.html`은 기능이 꺼져 있고 미검토 상태이므로 아직 수정하지 않습니다.

## 1. 요약

| 항목 | 결정 |
| :--- | :--- |
| 기능 플래그 | `PICKUP_REQUESTS_ENABLED` (기본 꺼짐, 요청마다 확인). `GET /api/pickup/config`만 플래그가 꺼져 있어도 도달 가능하며 `{ enabled, preview }`를 반환. 나머지 모든 `/api/pickup/*` 경로는 꺼져 있으면 `404` (`CHILD_PROFILES_ENABLED`와 동일) |
| 데모 미리보기 | `PICKUP_DEMO_PREVIEW` (`false`가 아니면 켜짐). 플래그와 무관하게 온보딩 데모·샘플 계정에서만 `preview: true` 반환. 미리보기는 브라우저 메모리 내 `test` 어댑터 사본으로만 동작하며 `/api/pickup/config` 외 어떤 서버 요청이나 로컬 저장소 쓰기도 수행하지 않음 |
| 결제 · 책임 범위 | 앱 내 결제 없음. 결제·환불·파손/분실 보상은 계약된 파트너가 직접 처리 |
| 파트너 어댑터 | `server/pickupPartners/` 단일 인터페이스(`id`, `submit`, `getStatus`, `cancel`). `PICKUP_PARTNER`(기본 `test`)만 허용하며 그 외 값은 폴백 없이 `503` 거절. 실제 파트너 엔드포인트·필드·사명은 정식 계약 전까지 정의하지 않음 |
| 상태 조회 원칙 | `test` 어댑터는 자체 DB 테이블(`pickup_partner_test_jobs`)에 `received`로 시작하는 상태를 보관하며 스스로 진행하지 않고 테스트 전용 헬퍼로만 변경 가능. 회원에게 보이는 진행 상태(`partnerStatus`)는 항상 `adapter.getStatus(partnerRef)` 결과만 사용 |
| 암호화 | 주소·전화번호·출입 안내는 `server/fieldCrypto.js`로 AES-256-GCM 암호화 저장 (`enc:v1:<keyId>:<iv>:<tag>:<ciphertext>`, AAD에 테이블·컬럼·요청 ID·소유자 ID 결합) |
| 로깅 · 메모리 전달 | 주소·전화번호·출입 안내는 파트너 `submit` 호출 시 메모리로만 전달하고 서버 로그·오류 메시지·`pickup_partner_test_jobs`·브라우저 저장소(`localStorage`/`sessionStorage`/IndexedDB) 어디에도 기록하지 않음 |

## 2. 데이터 모델 (SQLite · PostgreSQL 공용)

`server/pickupService.js`의 `ensurePickupTables(db)`가 `initDb()` 및 서버 기동 시 생성하며, `pickup_requests`, `pickup_consent`, `pickup_partner_test_jobs`는 `server/dbAdapter.js`의 `TABLES_WITHOUT_AUTO_ID`에 등록되어 PostgreSQL에서도 동일하게 동작합니다.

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
| `partner_id` | `TEXT` (NULL 허용) | 제출 시 사용된 파트너 어댑터 ID (현재 `'test'`) |
| `partner_ref` | `TEXT` (NULL 허용) | `adapter.submit()`이 반환한 파트너 접수 참조 ID |
| `created_at` / `updated_at` | `TEXT NOT NULL` (ISO UTC) | 생성·수정 시각 |
| `purge_after` | `TEXT` (ISO UTC, NULL 허용) | `completed` 또는 `cancelled` 전환 시점 + 30일 |

### `pickup_consent`

| 컬럼 | 형식 | 설명 |
| :--- | :--- | :--- |
| `user_id` | `INTEGER PRIMARY KEY` FK (`users.id ON DELETE CASCADE`) | 소유자 |
| `version` | `TEXT NOT NULL` | 동의 문구 버전 (현재 `2026-12-v2`) |
| `granted_at` | `TEXT NOT NULL` (ISO UTC) | 동의 시각 |

### `pickup_partner_test_jobs` (`test` 어댑터 전용 상태 테이블)

| 컬럼 | 형식 | 설명 |
| :--- | :--- | :--- |
| `partner_ref` | `TEXT PRIMARY KEY` | `test_<uuid>` 접수 참조 ID |
| `request_id` | `TEXT NOT NULL` | 연결된 `pickup_requests.id` (주소·전화번호·출입 안내는 저장하지 않음) |
| `service` / `preferred_date` / `preferred_time_slot` / `garment_count` | 비식별 메타데이터 | 테스트 어댑터 접수 확인용 메타데이터 |
| `status` | `TEXT NOT NULL` | `'received' \| 'scheduled' \| 'picked_up' \| 'in_progress' \| 'completed' \| 'cancelled'` (`received`로 시작, 자동 진행 없음) |
| `created_at` / `updated_at` | `TEXT NOT NULL` (ISO UTC) | 접수·상태 변경 시각 |

## 3. 별도 동의 규칙

- `pickup_consent`는 AI 처리 동의(`users.ai_processing_consent_at`)와 완전히 별개입니다. AI 동의만으로 방문수거를 신청할 수 없으며, AI 동의 철회도 방문수거 동의에 영향을 주지 않습니다.
- 현재 최신 동의 버전(`PICKUP_CONSENT_VERSION`)과 일치하는 동의가 없으면 방문수거 요청 생성 및 수정(단순 취소 제외)이 `428 PICKUP_CONSENT_REQUIRED`로 차단됩니다. 쓰기 트랜잭션 안에서도 동의를 다시 확인해 철회와 경합해도 개인정보가 저장되지 않도록 막습니다.
- `DELETE /api/pickup/consent`로 동의를 철회하면 동일 트랜잭션 안에서 `pickup_consent` 행을 삭제하고 해당 사용자의 모든 `pickup_requests` 행에서 `address_line`, `phone`, `access_note`를 즉시 `NULL`로 파기합니다.

## 4. 보관 · 파기 · 탈퇴 · 내보내기

| 경우 | 처리 |
| :--- | :--- |
| 완료(`completed`) · 취소(`cancelled`) 후 30일 경과 | 조회와 주기 정리 때 파트너가 알려 준 종료 시각을 기준으로 파기 일정을 정하고, `sweepPickupRequestRetention`이 `purge_after <= now`인 행의 `address_line`, `phone`, `access_note`를 `NULL`로 삭제 (요청 이력 메타데이터만 유지) |
| 제출(`submitted`) 후 진행 없이 희망 수거일 30일 초과 경과 | 파트너 상태가 `received` 또는 `scheduled`일 때만 취소를 요청하고 취소가 확인되면 즉시 `address_line`, `phone`, `access_note`를 `NULL`로 파기 (요청 이력 메타데이터만 유지) |
| 임시저장(`draft`) 7일 경과 | 같은 주기 정리가 `created_at <= now - 7d`인 `draft` 행을 통째로 삭제 |
| 동의 철회 (`DELETE /api/pickup/consent`) | 해당 사용자의 모든 요청에서 `address_line`, `phone`, `access_note` 즉시 `NULL` 처리 |
| 회원 탈퇴 (`DELETE /api/auth/account`) | 탈퇴 트랜잭션(`PIPA_OPTIONAL_USER_TABLES`) + FK `ON DELETE CASCADE`로 `pickup_requests` 및 `pickup_consent` 전체 삭제 |
| 데이터 내보내기 (`GET /api/account/export`) | 소유자 본인에게만 복호화된 `pickupRequests`와 `pickupConsent` 포함 (플래그가 꺼져 있어도 기존 저장 데이터가 있으면 열람권 보장을 위해 포함) |

## 5. API 및 앱 UI 요약

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/pickup/config` | 플래그 꺼짐 여부와 무관하게 도달 가능 (`Cache-Control: private, no-store`). `{ enabled, preview }` 반환 (비로그인은 `401`, 일반 회원은 `enabled = flag && true`, 데모·샘플 계정은 `preview = PICKUP_DEMO_PREVIEW !== 'false'`) |
| `GET` | `/api/pickup/consent` | 현재 방문수거 동의 상태 및 최신 버전 조회 |
| `POST` | `/api/pickup/consent` | 동의 기록 (`granted === true` 엄격 일치 필수, `version?`) |
| `DELETE` | `/api/pickup/consent` | 동의 철회 + 저장된 주소·전화번호·출입 안내 즉시 파기 |
| `GET` | `/api/pickup/requests` | 내 방문수거 요청 목록 (각 접수 건의 `partnerStatus`는 `adapter.getStatus`로 조회; 미지원 `PICKUP_PARTNER`는 `503`) |
| `POST` | `/api/pickup/requests` | 요청 생성 (`status: 'submitted'` 시 `adapter.submit` 호출 후 `partner_ref` 저장; 동의 필수, 소유 의류 검증, 10분 10회 제한, 미지원 `PICKUP_PARTNER`는 `503`) |
| `GET / PATCH / DELETE` | `/api/pickup/requests/:id` | 내 요청 단건 조회·수정·취소/삭제 (`draft -> submitted`는 `adapter.submit`, `submitted -> cancelled` 및 `DELETE` 취소는 `adapter.cancel` 호출; 미지원 `PICKUP_PARTNER`는 `503`) |

`/api/pickup/config`를 제외한 모든 경로는 플래그가 꺼져 있으면 `404`, `site_demo` · 온보딩 데모 · 샘플 계정은 `403`을 반환하며, 모든 응답은 `Cache-Control: private, no-store`로 반환합니다.

### 앱 내 화면 (`ItemDetailSheet.jsx` -> `PickupRequestSheet.tsx`)

- `ItemDetailSheet`에서 `GET /api/pickup/config`를 조회해 `config.enabled || config.preview`일 때만 "방문수거 신청" 버튼을 노출합니다.
- 5단계 바텀시트(`목적·옷` -> `날짜·시간` -> `동의` -> `주소·연락처` -> `확인`)로 구성되며, 별도 동의(기본 미체크)가 주소·연락처 입력 단계보다 먼저 나타납니다.
- 주소·연락처·출입 안내는 `localStorage`/`sessionStorage`/IndexedDB에 저장하지 않으며 시트를 닫으면 컴포넌트 상태에서 즉시 지웁니다.
- 하단 "내 신청 내역" 목록은 어댑터 상태 칩과 취소 가능한 항목의 "신청 취소" 버튼을 제공합니다. 미리보기 모드에서는 상단 안내 배너와 가상 예시 값을 표시하고 세션 한정 클라이언트 메모리 어댑터로만 동작합니다.

## 6. `PICKUP_REQUESTS_ENABLED`를 켜기 전 필수 선행 조건

아래 항목이 모두 끝나기 전에는 운영 환경에서 `PICKUP_REQUESTS_ENABLED`를 켜지 않습니다.

1. **파트너 계약 체결**: 세탁·케어·리셀·기부 제휴사와 정식 계약 체결. 결제·환불·파손/분실 보상 책임 소재, 개인정보 처리 위탁 또는 제3자 제공 계약서, 수거 상태 연동 API/웹훅과 장애 대응 절차 확정.
2. **동의 문구 법률 검토**: `pickup_consent` 문구와 버전(`PICKUP_CONSENT_VERSION`) 법률 검토 — 파트너 전달 방식이 제3자 제공인지 처리 위탁인지 구분, 필수(주소·전화번호)·선택(출입 안내) 고지, 공동현관 출입 안내 보관 범위와 즉시 파기 문구 확정.
3. **개인정보처리방침 개정 (`site/public/privacy/index.html`)**: 수집 항목(주소, 전화번호, 출입 안내), 제3자 제공/위탁 대상(확정 파트너명·항목·목적·보유 기간), 보유 기간(완료·취소 후 30일 파기, 제출 후 희망 수거일 30일 초과 미진행 시 취소 전환 후 파기, 임시저장 7일 삭제), 동의 철회 방법을 추가하고 사전 공지.
4. **스토어 데이터 안전성 선언 업데이트**:
   - **Apple App Store (App Privacy)**: `물리적 주소(Physical Address)`, `전화번호(Phone Number)`, `기타 사용자 콘텐츠(출입 안내)`를 `앱 기능`·`사용자와 연결됨: 예`·`추적: 아니오`로 추가.
   - **Google Play (Data safety)**: 주소·전화번호 수집 및 파트너 공유 여부, 암호화 전송·저장 및 삭제 요청 가능 여부 갱신.
5. **운영 키 · 파트너 어댑터 · 프로세스 맵**: 운영 전용 `PII_FIELD_ENCRYPTION_KEY`(또는 Cloud KMS 봉투 암호화)를 Secret Manager와 `docs/PRODUCTION_SECRETS_CHECKLIST.json`에 등록하고, 계약된 실 파트너 어댑터 구현·`PICKUP_PARTNER` 설정 및 `src/contracts/userProcessMap.ts` 연결을 완료.

## 운영에서 테스트 연결부 차단
운영(NODE_ENV=production)에서는 테스트 연결부를 쓰지 않는다. 실제 파트너 연결부가 생기기 전에는 회원용 플래그를 켜도 신청이 503으로 막힌다. 스테이징처럼 일부러 시험할 때만 PICKUP_ALLOW_TEST_PARTNER=true를 둔다. 데모 미리보기는 브라우저 안에서만 돌아서 이 설정과 상관없다.
