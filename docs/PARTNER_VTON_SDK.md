# 브랜드 가상 피팅(VTON) 파트너 API · SDK 운영 가이드 (샌드박스 전용)

> 상태: **샌드박스 전용(Sandbox Only)** 1차 구현. 기본 비활성(`PARTNER_API_ENABLED` 미설정 시 모든 경로 `404`).
> 현재 어떠한 운영(live) 키도 발급하지 않으며, 외부 기업 연락이나 상용 연동 집행도 진행하지 않습니다.

---

## 1. 샌드박스가 하는 일

브랜드 가상 피팅 파트너 API(`/api/partner/v1`)는 외부 패션 브랜드가 자사 의류 이미지를 iNVTRY 샘플 마네킹에 가상 피팅해 볼 수 있도록 제공하는 격리된 API와 경량 클라이언트 SDK(`sdk/partner-vton/index.mjs`)입니다.

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/partner/v1/sandbox/mannequins` | `public/seed` 기반 고정 샘플 마네킹 목록(`id`, `label`, `imageUrl`) 반환. 회원 사진 없음. |
| `POST` | `/api/partner/v1/sandbox/tryon` | 선택한 샘플 마네킹과 의류 1벌을 입력받아 결과 이미지, `requestId`, 월 사용량 카운터를 반환. |
| `GET` | `/api/partner/v1/usage` | 요청에 사용한 키 본인의 이번 달 호출 수, 누적 추정 비용(KRW), 분당·월간 한도 반환. |

### 동작 모드 (기본값: 시뮬레이션)

- **API 전체 스위치 (`PARTNER_API_ENABLED`)**: 기본 꺼짐. 값이 `true`일 때만 동작하며, 그 외에는 모든 경로가 `404`를 반환합니다.
- **시뮬레이션 모드 (기본값, `PARTNER_SANDBOX_LIVE_AI` 미설정 또는 `true` 아님)**: 외부 AI 모델을 호출하지 않고, 선택한 샘플 마네킹에 대응하는 사전 제작 쇼케이스 이미지를 결정적으로 반환합니다. 응답에 `{ "sandbox": true, "simulated": true }`가 명시됩니다.
- **샌드박스 실 AI 모드 (`PARTNER_SANDBOX_LIVE_AI=true`)**: 선택한 고정 샘플 마네킹과 파트너 의류 이미지에 대해서만 기존 `server/vton` 파이프라인을 실행해 결과 이미지를 반환합니다(`{ "sandbox": true, "simulated": false }`).

---

## 2. 파트너 키 수동 발급 · 조회 · 폐기 절차

파트너 키는 **검토 완료 후 운영자가 수동으로만 발급**합니다. 키를 생성·조회·폐기하는 HTTP 경로는 존재하지 않습니다.

### 키 규격 및 저장 방식

- 형식: `invtry_sbx_<32자 URL-safe 난수>` (192비트 난수 엔트로피)
- DB 테이블: `partner_api_keys` (`id`, `partner_name`, `key_prefix`, `key_hash`, `mode`, `per_minute_limit`, `monthly_call_limit`, `monthly_cost_cap_krw`, `status`, `created_at`, `revoked_at`)
- **원본 키 비보관**: DB에는 조회용 앞 8자리(`key_prefix`)와 전체 키의 SHA-256 해시(`key_hash`)만 저장합니다. 원본 키는 DB에도, 로그에도 남지 않습니다.
- **`live` 모드 전면 차단**: 발급 함수, CLI, DB `CHECK (mode = 'sandbox')` 제약, 런타임 인증 계층 모두에서 `live` 모드와 `invtry_live_*` 키를 거부합니다.
- **인증 방식**: `Authorization: Bearer invtry_sbx_...` 헤더만 허용하며, `key_prefix` 조회 후 `crypto.timingSafeEqual`로 해시를 상수 시간 비교합니다. 실패 사유(누락, 형식 오류, 미존재, 폐기, live 모드)는 구분하지 않고 모두 동일한 `401 { "error": "UNAUTHORIZED" }`로 응답합니다.

### 운영자 CLI (`scripts/partner-api-keys.mjs`)

```bash
# 1. 검토 완료된 파트너에 샌드박스 키 수동 발급 (원본 키는 표준 출력에 단 1회만 출력)
node scripts/partner-api-keys.mjs issue \
  --partner "Sample Brand" \
  --per-minute 10 \
  --monthly-calls 500 \
  --cost-cap-krw 100000

# 2. 발급된 키 메타데이터 조회 (원본 키·해시 미노출)
node scripts/partner-api-keys.mjs list

# 3. 키 즉시 폐기
node scripts/partner-api-keys.mjs revoke --id <keyId>
```

- 발급된 원본 키는 출력 직후 안전한 채널로 1회 전달하고, 운영 로그나 이슈 트래커에 복사해 두지 않습니다.
- 유출이 의심되거나 시험 기간이 끝나면 즉시 `revoke --id <keyId>`로 폐기합니다.

---

## 3. 호출 한도 및 월간 AI 비용 상한

모든 파트너 키는 발급 시점부터 **분당 속도 한도**, **월간 호출 수 상한**, **월간 비용 상한(KRW)** 세 가지를 강제 적용받습니다.

1. **분당 호출 한도 (`per_minute_limit`)**
   - 프로세스 내 슬라이딩 60초 윈도우로 키별 호출 횟수를 추적합니다.
   - 초과 시 작업을 실행하지 않고 `429`와 `Retry-After`(초) 헤더를 반환합니다.
2. **월간 호출 수 · 비용 상한 (`monthly_call_limit`, `monthly_cost_cap_krw`)**
   - `partner_api_usage` 테이블(`key_id`, `month 'YYYY-MM'`, `calls`, `cost_krw`)에 월별 누적치를 기록합니다.
   - `POST /api/partner/v1/sandbox/tryon` 요청은 입력 검증을 통과한 직후, 실제 작업을 시작하기 **전에** 호출 1건과 추정 비용(`SANDBOX_COST_KRW`, 기본 `150`원)을 선예약합니다.
   - 예약은 SQLite(`BEGIN IMMEDIATE`)와 PostgreSQL(`BEGIN` + `pg_advisory_xact_lock` + 조건부 `UPDATE ... WHERE calls + ? <= ? AND cost_krw + ? <= ?`) 양쪽에서 원자적으로 처리되어 동시 요청으로도 상한을 넘길 수 없습니다.
   - 월간 호출 수 또는 월간 비용 상한을 넘게 되는 요청은 카운터를 올리지 않고 `402 { "error": "MONTHLY_CAP_REACHED" }`로 거부합니다.

---

## 4. 데이터 격리 · 입력 검증 · 로깅 규칙

### 회원 데이터 완전 격리

- 파트너 API는 **어떠한 회원 테이블, 회원 사진, 신체 치수, 개인 옷장 데이터도 읽거나 조인하거나 응답에 포함하지 않습니다.**
- `server/partnerApi/*` 모듈은 회원·의류·옷장·인증·사용자 서비스를 일절 임포트하지 않으며, 이를 단위 테스트(`tests/unit/partnerApi.test.ts`)가 정적으로 자동 검증합니다.
- 응답 본문에는 결과 이미지(`imageUrl` 또는 `imageBase64`·`mimeType`), `requestId`, `sandbox`/`simulated` 플래그, 해당 키의 사용량 카운터만 포함됩니다.

### 의류 입력 검증 (SSRF 및 대용량 차단)

- `category`: `server/vton/constants.js`의 허용 슬롯 enum만 통과합니다.
- `brand`, `sku`: 선택 문자열이며 각각 최대 60자로 제한합니다.
- `garment.imageUrl`: `https://` 전용, 사설·루프백·메타데이터 IP 차단, 환경변수 `PARTNER_GARMENT_HOSTS` 패턴 화이트리스트 일치 필수. **`PARTNER_GARMENT_HOSTS`가 비어 있으면 모든 외부 URL을 거부하고 요청 본문의 `garment.base64`만 허용합니다.**
- `garment.base64`: 디코딩 기준 최대 4 MB, PNG/JPEG/WEBP 매직 바이트 검증 통과 필수.
- 허용 목록 밖의 알 수 없는 필드가 포함된 요청은 `400`으로 거절합니다.

### 최소 감사 로그

- 파트너 API 요청 완료 시 구조화 로그에는 **`requestId`, `keyPrefix`(앞 8자), `statusCode`, `durationMs`** 네 항목만 기록합니다.
- 원본 키, 이미지 본문, 쿼리스트링이 포함된 URL은 어떤 경우에도 로그에 남기지 않습니다.

---

## 5. 운영(Live) 키 발급 전 필수 선행 요건

현재 코드는 의도적으로 **샌드박스 전용**으로 잠겨 있습니다. 향후 실제 상용(live) 파트너 키를 개방하려면 아래 세 가지 관문을 모두 통과하고 별도 승인을 받아야 합니다.

1. **상용 계약 체결 (Contract)**
   - 호출 단가·월 최소 약정·초과 과금 및 상한(Hard Cap) 정책 확정.
   - SLA, 장애·지연 시 면책 범위, 키 즉시 정지·해지 권한, 결과 이미지 사용 범위(상업적 게시·재배포·캐싱 기간) 명시.
2. **DPA 및 법률 검토 (B4)**
   - 파트너사와의 개인정보처리위탁계약(DPA) 필요 여부 확정(향후 회원 연동이나 모델 사진 처리 확장 시 필수; 순수 상품 이미지·샘플 마네킹 범위라도 처리 책임 경계 명문화).
   - Google Gemini / Vertex AI 유료 엔터프라이즈(무학습) 국외 이전 고지 및 약관 적합성 검토(법률 검토 항목 **B4**).
   - 파트너가 업로드하는 의류 이미지의 저작권·상표권·제3자 초상권 보증 및 침해 시 파트너 면책 조항 확인.
3. **보안 검토 (Security Review)**
   - 멀티 인스턴스 환경 대응 분산 분당 레이트 리밋 전환(현재 인프로세스 윈도우 → 공유 DB/Redis).
   - SSRF·DNS 리바인딩·대용량 페이로드·키 브루트포스 대상 모의 점검 및 Cloud Armor WAF 규칙 분리.
   - 키 회전(Rotation)·만료 정책, 파트너별 이상 호출 알림, 침해 사고 시 일괄 폐기 SOP 검증.

---

## 6. 운영 환경변수 설정 (시크릿 아님)

아래 네 변수는 모두 시크릿이 아닌 일반 구성값이며 `docs/PRODUCTION_SECRETS_CHECKLIST.json`에 함께 관리됩니다.

| 변수명 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `PARTNER_API_ENABLED` | 꺼짐 (미설정) | `true`일 때만 `/api/partner/v1` 활성화. 그 외 모든 경로 `404`. |
| `PARTNER_SANDBOX_LIVE_AI` | 꺼짐 (미설정) | `true`일 때만 샘플 마네킹에 실제 VTON 파이프라인 실행. 기본은 시뮬레이션 결과 반환. |
| `SANDBOX_COST_KRW` | `150` | 샌드박스 try-on 1호출당 작업 전 선예약하는 추정 비용(원, 정수). |
| `PARTNER_GARMENT_HOSTS` | 비어 있음 | `garment.imageUrl` 허용 호스트 목록(쉼표 구분, 예: `cdn.brand.kr,*.assets.brand.kr`). 비어 있으면 `base64`(4MB 이하)만 허용. |
