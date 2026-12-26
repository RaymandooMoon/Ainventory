# iNVTRY 첫 스토어 제출 체크리스트 (App Store · Google Play)

- 대상 앱: **iNVTRY** (`com.ainventory.app`) — `https://ainvtry.com/app`의 Capacitor 네이티브 래퍼
- 대상 스토어: Apple App Store / Google Play
- 영문 심사자 가이드: [STORE_REVIEW_GUIDE.md](./STORE_REVIEW_GUIDE.md)
- 작성 원칙: 코드에서 확인된 사실만 반영했습니다. 확인되지 않은 값은 `확인 필요`로 표기했습니다.

---

## 1. 이번 브랜치에서 바뀐 것

- **Android 불필요 권한 제거**: 미사용 `@capacitor/local-notifications`에서 병합되던 `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`를 `tools:node="remove"`로 제거했습니다.
- **iOS `Info.plist` 권한 문구 보완**:
  - `NSPhotoLibraryAddUsageDescription` 추가 (OOTD 공유 카드·피팅 이미지 "Save Image" 크래시 방지).
  - `NSLocationWhenInUseUsageDescription`을 날씨가 아닌 주변 세탁소·수선소 검색 용도로 수정했습니다.
- **iOS `PrivacyInfo.xcprivacy` 보강**: `NSPrivacyTracking: false` 유지, 수집 항목 9종 반영(`Email`, `UserID`, `PhotosorVideos`, `CoarseLocation` 비연결, `PurchaseHistory`, `ProductInteraction`, `Name`, `OtherUserContent`, `CustomerSupport`).
- **웹 계정 삭제 경로 신설**: 안내 페이지(`https://ainvtry.com/account-deletion/`)와 로그인 후 삭제 카드 진입 경로(`https://ainvtry.com/app/account/delete`)를 추가했습니다.
- **계정 삭제 누락 보완**: 삭제된 옷장의 일일 코디 디렉터 캐시, 수신 대기·수락된 공유 초대 정보, 탈퇴자 피팅 작업이 만든 VTON 렌더 캐시(콘텐츠 해시), 인메모리 VTON 텔레메트리 삭제를 추가했습니다.

### 1-2. 대표님 결정 반영 (2026-12-22, `claude/store-config`)

- **공개 개인정보처리방침·지원 페이지**: `site/public/privacy/index.html`(`https://ainvtry.com/privacy/`), `site/public/support/index.html`(`https://ainvtry.com/support/`) 신설. 연락처는 `raymond@ainvtry.com` 하나. 계정 삭제 페이지에서 두 페이지로 연결하고, 로그인할 수 없는 사용자용 메일 요청 경로를 추가했습니다. 법률 검토는 받지 않았습니다.
- **iPhone 전용**: `TARGETED_DEVICE_FAMILY = 1`(Debug·Release), iPad 전용 `UISupportedInterfaceOrientations~ipad` 제거.
- **권한 문구 영어 추가**: `ios/App/App/en.lproj/InfoPlist.strings`, `ko.lproj/InfoPlist.strings`(모든 `*UsageDescription`)를 `PBXVariantGroup`으로 연결, `knownRegions`에 `ko` 추가. `Info.plist`의 한국어 문구는 기본값으로 유지.
- **암호화 신고**: `Info.plist`에 `ITSAppUsesNonExemptEncryption = false`.
- **신체 치수**: `PrivacyInfo.xcprivacy`의 `OtherUserContent`(연결됨·추적 아님·App Functionality)에 포함된다고 명시. Health·Fitness 미선언.

---

## 2. 공통 준비물

| 항목 | 현재 상태 / 입력값 | 비고 |
| --- | --- | --- |
| Privacy Policy URL | `https://ainvtry.com/privacy/` | 한국어 먼저, 영어 뒤. 시행일 2026-12-22. 앱 내 모달(`LegalDisclosureModal`)도 유지 |
| Support URL | `https://ainvtry.com/support/` | 연락처·계정 삭제 링크·FAQ |
| Account Deletion URL | `https://ainvtry.com/account-deletion/` (안내)<br>`https://ainvtry.com/app/account/delete` (실행) | 로그인할 수 없는 사용자는 가입 메일로 `raymond@ainvtry.com`에 요청 |
| 심사 연락처 (이메일·전화) | 이메일 `raymond@ainvtry.com` / 전화 `확인 필요` | 대표 메일 하나로 통일(결정 7) |
| Demo Access | 로그인 화면 `온보딩 처음부터 체험하기`(누를 때마다 방문자 전용 임시 데모 계정 `onboarding_demo_v_…` 생성, 24시간 뒤 자동 삭제, 초대 코드 없이 진입) — **심사자 계정으로 사용**(결정 15). `샘플 옷장으로 체험하기`/`사이트 데모 체험하기`는 샘플·사이트 데모(계정 삭제 불가) | 임시 데모 계정에서 탈퇴하면 그 계정과 데이터가 삭제되고 로그아웃(2026-12-22 결정: 방문자끼리 서로 초기화하지 않도록 임시 계정으로 변경). 예전 공용 `onboarding_demo` 계정은 열린 세션용으로만 남고, 탈퇴 시 초기화(결정 18) |
| 영문 심사 가이드 | [STORE_REVIEW_GUIDE.md](./STORE_REVIEW_GUIDE.md) | 심사 제출 전 최신 계정 정보·정책 문구 동기화 필요 |

- [x] 공개 Privacy Policy URL 개설 (`/privacy/`, main 머지 후 Workers 배포로 공개)
- [ ] 양 스토어 콘솔에 Privacy Policy URL 입력 및 앱 내 모달 문구와 일치 확인
- [x] Support URL 및 공용 지원 연락처 확정 (`/support/`, 웹 삭제 페이지에도 반영)
- [x] 심사자 진입 경로: 공용 데모 버튼(초대 코드 불필요)으로 확정
- [ ] 데모 버튼의 임시 계정 동작(방문자별 계정, 탈퇴 시 삭제·로그아웃, 24시간 뒤 자동 삭제) 배포 확인

---

## 3. App Store Connect 체크리스트

### 3-1. App Information & 기본 설정
- [ ] Bundle ID `com.ainventory.app`, 앱 이름 `iNVTRY` 확인 (부제·카테고리·마케팅 URL: `확인 필요`)
- [ ] Privacy Policy URL `https://ainvtry.com/privacy/` / Support URL `https://ainvtry.com/support/` 입력
- [x] 지원 기기: `TARGETED_DEVICE_FAMILY = 1` (iPhone 전용, iOS 15+) — 결정 12
- [ ] Associated Domains 확인: `applinks:ainvtry.com`
- [ ] Push entitlement 확인: `App.entitlements`의 `aps-environment=development` (App Store export 시 Xcode가 `production`으로 전환)
- [x] 언어 설정: `CFBundleDevelopmentRegion=en` 유지, `en.lproj`·`ko.lproj` `InfoPlist.strings`로 권한 문구 영어·한국어 제공 — 결정 13

### 3-2. Age Rating 입력값
- [ ] 랜덤 배경 뽑기(가챠): 무료·출석 `"i coins"`로만 이용(현금 결제 없음, 모달에 확률 표시) — 콘솔 관련 문항 기준 검토 (`확인 필요`)
- [ ] `Closet AI`: AI 생성 채팅 기능 포함 — 생성형 콘텐츠 관련 문항 확인 (`확인 필요`)
- [ ] 공유 옷장: 초대 멤버 간 비공개 공유만 존재, 공개 UGC 피드 없음
- [ ] 최종 Age Rating 등급 산출 및 확정 (`확인 필요`). 서비스 대상은 만 18세 이상(결정 17)

### 3-3. App Privacy (Nutrition Label)
`NSPrivacyTracking: false`. 제3자 분석·광고 SDK, Firebase, ATT(`NSUserTrackingUsageDescription`) 없음.

| Data Type | Collected? | Linked to User? | Tracking? | Purposes | 코드 근거 / 비고 |
| --- | --- | --- | --- | --- | --- |
| Email Address | Yes | Yes | No | App Functionality | 로그인·OTP·초대·뉴스레터(Resend 발송) |
| Name | Yes | Yes | No | App Functionality | 이름·사용자명 |
| User ID | Yes | Yes | No | App Functionality, Analytics | 내부 ID, Google/Apple OAuth ID |
| Photos or Videos | Yes | Yes | No | App Functionality | 의류/영수증(GCS, 동의 시 Gemini), 온보딩 체형추정 사진(미저장, 동의 시 Gemini), 온디바이스 MediaPipe 피부톤 분석 후 기기 저장 얼굴 사진(동의 시 서버·Gemini/Vertex 피팅 전송), 피팅 결과(GCS 24h), 소유 증빙(해시·라이브니스 점수·동의 시 Gemini 위변조 검사), 피드백 스크린샷 |
| Coarse Location | Yes | No | No | App Functionality | 주변 세탁소·수선소 검색 시 서버 경유 Google Maps Places 전송(미저장). 날씨는 사용자 선택 도시 좌표로 Open-Meteo 직접 호출 |
| Purchase History | Yes | Yes | No | App Functionality | 웹 Toss/PortOne 구독·결제 이력, AI 크레딧 원장, 진품감정 결제 주문(카드 정보 서버 미접촉) |
| Product Interaction | Yes | Yes (로그인 시 `user_id` 저장) | No | Analytics | 자체 `product_events` 23종(PII 키 제거, 계정 삭제 시 삭제됨) |
| Other User Content | Yes | Yes | No | App Functionality | 옷장·코디·기록(오늘의 코디 제안·옷장 질문 대화는 동의 시에만 옷장 목록·장소 이름·날씨·퍼스널 컬러·체형 분류를 Gemini로 전송; 사용자 OpenRouter 연결 시 OpenRouter로 전송), 암호화된 사용자 OpenRouter 키, MCP OAuth 토큰, **신체 치수·체지방률**(키·몸무게·가슴·허리·엉덩이·머리 둘레, `users` 저장, 동의 후 Gemini 피팅 프롬프트 전송) |
| Customer Support | Yes | Yes | No | App Functionality | CBT 피드백(메시지·스크린샷·기기/진단 정보, Resend 알림) |
| Health / Fitness | No | — | — | — | 신체 치수는 건강 정보로 보지 않고 Other User Content로 신고(결정 10) |

- [x] **Guideline 5.1.2(i)**: 모든 Google Gemini 전송 기능(온보딩 추정, 실사 피팅, 옷 등록·인식, 오늘의 코디 제안, 옷장 질문 대화, 실물·구매 확인) 실행 전 1회 동의 화면 — 반영. 서버도 실시간 동의가 없으면 차단(옷 직접 입력, 기기 내 배경 제거, 규칙 기반 코디, 플랫레이 룩북만 유지; 계정 설정에서 철회 가능)

### 3-4. Export Compliance · Sign in with Apple · IAP (3.1.1)
- [x] **Export Compliance**: 표준 HTTPS만 사용 → `Info.plist`에 `ITSAppUsesNonExemptEncryption = false` (결정 14). 비밀번호는 복호화할 수 없는 일방향 해시(scrypt) 유지
- [ ] **Sign in with Apple**: 탈퇴 시 Apple 토큰 자동 철회(결정 8) — 코드 반영. 서명 키(`APPLE_TEAM_ID`/`KEY_ID`/개인키) 입력은 대표님
- [ ] **IAP (Guideline 3.1.1)**: 유료 결제는 웹(Toss Payments/PortOne) 전용. 네이티브 앱에서는 웹 결제를 숨기고 무료 CBT Pro 잠금 해제만 노출. 네이티브 내 외부 결제 유도 문구·링크 부재 재확인

### 3-5. App Review Notes 영문 초안 (복사해 사용)
```text
App Overview:
iNVTRY (com.ainventory.app) is a Capacitor wrapper of our web app (https://ainvtry.com/app) for 3D wardrobe management and AI styling. iPhone only in this release.

How to sign in (no invite code or password needed):
1. Launch the app and tap "Get started" (Korean UI: "시작하기") on the intro screen.
2. On the sign-in screen, tap "Try onboarding from the start" (Korean UI: "온보딩 처음부터 체험하기").
3. You are signed in to a new temporary demo member account made just for you, and see onboarding from the first step. Each demo sign-in gets its own account, so other reviewers or visitors never reset yours; it is deleted automatically after 24 hours.
"Explore with Sample Closet" opens a read-only sample closet instead; account deletion is not available there.

AI features and consent:
All Google Gemini features send data only after the user agrees once in the app (the server checks the saved consent when each feature starts): onboarding estimate (uploaded photo including face and gender/age-group hints), realistic try-on (face photo, body and profile details, and garment photos), garment recognition (clothing photos, product links, neck and care tags, and screenshots), daily outfit advice (closet list, place name, weather, personal color, and body-shape category), closet chat (question, conversation history, closet list, and weather), item verification (live capture photos and receipt photos), and bug and feedback reports (report text and app diagnostics). An AI account the user connected themselves keeps working under that account. Without consent, users can still type in clothes by hand, remove backgrounds on-device, get rule-based looks from weather and their closet, and use the flat-lay lookbook; photo recognition, closet chat, realistic try-on, and live item verification do not work, and receipt photos are saved without being checked or marked verified. Consent can be withdrawn anytime in Account Settings.

Account deletion:
Tap the "Account Settings" (person) icon at the top -> scroll to "Permanent Account & Data Deletion" -> delete -> confirm.
On the temporary demo account, deletion removes that temporary account and all its data and signs you out; the next demo sign-in simply creates a new one. On a personal account, the account and its data are deleted immediately (payment records are kept for 5 years without identifiers, as Korean e-commerce law requires).
Web: https://ainvtry.com/account-deletion/ (steps) and https://ainvtry.com/app/account/delete.

Subscriptions & In-App Purchases (Guideline 3.1.1):
There is no payment screen in the native app. Web checkout (Toss Payments / PortOne) is hidden in the app shell. Pro features can be unlocked for free with the CBT Pro option without payment details.

Permissions:
- Camera & Photo Library: garment, receipt and care-label photos, live possession proof (video only, no audio), saving outfit and try-on images.
- Location (When In Use): only to find nearby laundries and tailors; not stored. Weather uses the city the user picks.
- Notifications: web notifications only; the native notification toggle is hidden in the app.

Encryption: standard HTTPS only (ITSAppUsesNonExemptEncryption = false).
Privacy Policy: https://ainvtry.com/privacy/ · Support: https://ainvtry.com/support/ · Contact: raymond@ainvtry.com
```
- [ ] 제출 직전 확인: 공용 데모 탈퇴 초기화(결정 18)·Gemini 동의 화면(결정 9)·네이티브 알림 토글 숨김(결정 11)이 실제 빌드에 들어갔는지. 들어가지 않았다면 해당 문장을 고칩니다.

### 3-6. Screenshots
- [ ] iPhone 6.9" 스크린샷 준비 (iPhone 전용이라 iPad 스크린샷 불필요, 결정 12). 상세 규격은 §7.

---

## 4. Google Play Console 체크리스트

### 4-1. App content — Privacy policy
- [ ] Privacy Policy URL 등록: `https://ainvtry.com/privacy/`

### 4-2. Data safety 입력표
> Google Play 콘솔에서는 제3자 전송이 서비스 제공자(Service provider) 예외에 해당하는지 여부에 따라 `Shared` 체크가 달라집니다. 아래 표의 제3자 전송 대상을 기준으로 콘솔 문항을 최종 확인하세요.
>
> **권장 답변**: Google Cloud·Gemini API·Resend·Cloudflare·Google Maps는 우리 대신 처리하는 서비스 제공자이고(개인정보처리방침 3절과 같은 목록), OpenRouter는 사용자가 자기 키를 직접 연결한 경우라 Play 정의상 "Shared"가 아닌 것으로 답하는 안을 권장합니다. 진품감정 실모드(LegitGrails·국내 감정소)를 켜면 다시 검토합니다. **법률 검토 때 확인 필요.**
> 신체 치수·체지방률은 건강 정보로 보지 않고 `Other user-generated content`로 신고합니다(결정 10). `Health and fitness`는 선택하지 않습니다.

| Data Type | Collected | Shared (제3자 전송 대상) | Ephemeral | Required / Optional | Purposes | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| Name | Yes | No | No | `확인 필요` | App functionality | 이름·사용자명 |
| Email address | Yes | Yes (Resend 이메일 발송 — 예외 확인) | No | Required (이메일 로그인/초대 시) | App functionality, Account management | OTP·비밀번호 재설정·초대·뉴스레터 |
| User IDs | Yes | No | No | Required | App functionality, Account management, Analytics | 내부 ID, Google/Apple OAuth |
| Other personal info (연령·성별·피부톤) | Yes | Yes (Google Gemini — 예외 확인) | No | Optional | App functionality | `users` 저장, 동의 후 피팅·코디 제안(퍼스널 컬러·체형 분류) 전송 |
| Photos and videos | Yes | Yes (Gemini/Vertex AI; 진품감정 실모드 시 LegitGrails 또는 국내 제휴 감정소) | 온보딩 추정 사진: Yes<br>의류·영수증: No<br>피팅 결과: 24h 임시 | Optional | App functionality | GCS 비공개/임시 버킷, 기기 저장 얼굴 사진(MediaPipe 피부톤 분석 후 동의 시 피팅 전송), 의류·영수증·택·캡처(동의 시 인식/확인 전송), 소유 증빙(해시·라이브니스 점수·동의 시 Gemini 검사) |
| Approximate location | Yes | Yes (서버 경유 Google Maps Places — 예외 확인) | Yes (미저장) | Optional | App functionality | 주변 세탁소·수선소 검색 전용. 날씨는 선택 도시 좌표로 Open-Meteo 호출 |
| Purchase history | Yes | No (웹 Toss/PortOne 결제, 카드 미수집) | No | Optional | App functionality, Account management | 구독·결제 이력, AI 크레딧 원장 |
| Other user-generated content | Yes | Yes (Closet AI 채팅·오늘의 코디 제안 → 동의 후 Gemini 또는 사용자 OpenRouter, 신체 치수·상품 링크 → 동의 후 Gemini) | No | Optional | App functionality | 옷장·코디·채팅 내역, 암호화 OpenRouter 키, MCP OAuth 토큰, 신체 치수·체지방률 |
| App interactions | Yes | No (제3자 분석/광고 SDK 없음) | No | Required | Analytics | 자체 `product_events` 23종 (PII 키 제거) |
| Diagnostics / Device info | Yes | Yes (CBT 피드백 Resend 알림 — 예외 확인) | No (IP는 레이트 리밋 일시 사용) | Optional | App functionality | CBT 피드백 제보 시 수집 |

- [ ] 전송 중 암호화(HTTPS) 및 제3자 광고·트래킹 SDK 없음 확인
- [ ] 호스팅 인프라 고지와 개인정보처리방침 일치 확인. 방침에는 Cloudflare, Google Cloud(서울), Gemini API, Maps Platform, Resend, 토스페이먼츠·포트원을 기재. Render(`render.yaml`, 싱가포르)는 운영 앱 트래픽 경로(Workers → Cloud Run)에 없어서 넣지 않았음 — 실사용자 데이터가 Render로 간다면 방침에 추가

### 4-3. Data deletion 답변 및 URL
- [ ] Delete account URL 입력: `https://ainvtry.com/account-deletion/` (안내) / `https://ainvtry.com/app/account/delete` (실행)
- [x] 웹에서 계정 삭제 가능 여부: `Yes` (로그인 불가 사용자는 가입 메일로 `raymond@ainvtry.com`에 요청)
- [ ] 계정 삭제 없이 일부 데이터만 삭제 요청 가능 여부: `확인 필요`

### 4-4. Content rating (IARC) · Target audience · Permissions · Graphics
- [ ] **Content rating (IARC)**: 무료 코인(`i coins`) 가챠(현금 결제 없음·확률 표시), AI 채팅(`Closet AI`), 비공개 공유 옷장(공개 UGC 피드 없음), 네이티브 결제 없음 기준으로 설문 작성 → 등급 발급 (`확인 필요`)
- [ ] **Target audience**: 만 18세 이상만 선택, 아동 미대상(결정 17). 보호자가 관리하는 아이 프로필은 설계 중([CHILD_PROFILE_DESIGN.md](./CHILD_PROFILE_DESIGN.md)) — 열리면 대상 연령·Families 정책 다시 검토
- [ ] **Permissions declarations**:
  - `CAMERA` (의류·영수증·케어라벨 촬영, 소유 증빙 `audio:false`), `ACCESS_COARSE_LOCATION` (주변 매장 검색, 백그라운드 없음) 용도 확인
  - `READ_MEDIA_IMAGES`/`READ_EXTERNAL_STORAGE` 미선언(시스템 포토 피커 사용), 마이크 미선언
  - `POST_NOTIFICATIONS`: 네이티브 푸시 미연동. 웹 알림만 두고 네이티브 알림 토글은 숨김(결정 11, 구현 확인 필요)
- [ ] **Screenshots & graphics**: 휴대폰 스크린샷, 앱 아이콘, Feature graphic 등 §7

---

## 5. 권한 감사표

| 권한 | 플랫폼 | 사용 기능 | 현재 상태 |
| --- | --- | --- | --- |
| `INTERNET` | Android | 웹앱(`ainvtry.com/app`) 및 API 통신 | 정상 (필수) |
| `VIBRATE` | Android | 햅틱 피드백 | 정상 |
| `CAMERA` | Android | 의류·영수증·케어라벨 촬영(`file input capture`), 소유 증빙(`getUserMedia`, `audio:false`) | 정상 |
| `ACCESS_COARSE_LOCATION` | Android | 주변 세탁소·수선소 지도 검색 전용 (`FINE` 의도적 미선언 → Android 11 이하는 기본 지역 폴백) | 정상 |
| `POST_NOTIFICATIONS` | Android | 선택형 리마인더 용도로 선언 | **주의 (미연동)**: 웹 알림만 유지, 네이티브 토글 숨김으로 결정(결정 11) |
| `SCHEDULE_EXACT_ALARM` | Android | 미사용 `@capacitor/local-notifications` 병합분 | **제거 완료** (`tools:node="remove"`) |
| `RECEIVE_BOOT_COMPLETED` | Android | 미사용 `@capacitor/local-notifications` 병합분 | **제거 완료** (`tools:node="remove"`) |
| `WAKE_LOCK` | Android | 플러그인 자동 병합 | 잔존 (`확인 필요`) |
| `ACCESS_NETWORK_STATE` | Android | 미사용 `@capacitor/network` 플러그인 병합 | 잔존 (플러그인 정리 검토) |
| `READ_MEDIA_IMAGES` / `READ_EXTERNAL_STORAGE` / 마이크 | Android | 미사용 (시스템 포토 피커 사용) | 미선언 (양호) |
| `NSCameraUsageDescription` | iOS | 의류·영수증·케어라벨 촬영 및 소유 증빙 | 선언됨 (한국어 기본값 + `en`/`ko` `InfoPlist.strings`) |
| `NSPhotoLibraryUsageDescription` | iOS | 사진 선택 | 선언됨 (한국어 기본값 + `en`/`ko` `InfoPlist.strings`) |
| `NSPhotoLibraryAddUsageDescription` | iOS | 공유 시트 "Save Image" (OOTD 공유 카드·피팅 이미지 저장) | **이번 브랜치 신규 추가** |
| `NSLocationWhenInUseUsageDescription` | iOS | 주변 세탁소·수선소 검색 전용 (날씨 미사용) | **이번 브랜치 문구 수정** |
| `NSUserTrackingUsageDescription` / 마이크 / 연락처 | iOS | 미사용 | 미선언 (양호) |
| `aps-environment` (`App.entitlements`) | iOS | `development` (App Store export 시 `production`) | 설정됨 (네이티브 푸시 자체는 미연동) |

---

## 6. 계정 삭제 점검 결과

### 6-1. 삭제 경로
- **앱 내**: 상단 `계정 설정`(사람+톱니 아이콘) → Account Settings 시트 → 하단 `계정 및 개인 데이터 영구 삭제` → `회원 탈퇴 및 모든 개인 데이터 즉시 영구 삭제` → `영구 삭제 최종 확인` (`DELETE /api/auth/account`)
- **웹**: `https://ainvtry.com/account-deletion/` (안내), `https://ainvtry.com/app/account/delete` (로그인 후 삭제 카드)

### 6-2. 즉시 삭제되는 항목
- **계정·인증**: `users`, `identities`, `roles`, `sessions`, `profile configs`, `progression`, OTP 코드, 비밀번호 재설정 토큰
- **옷장·활동**: 단독 소유 옷장 및 의류·코디·착용 로그·쇼핑 체크·패킹 리스트·세탁, 위시리스트 옷장, 업로드 이미지, 소유 증빙(`capture proofs`), 공유 옷장 멤버십, 본인이 보낸 초대
- **AI·연동**: AI 자격 증명, OpenRouter PKCE 상태, AI 크레딧 원장, Closet AI 세션·메시지, MCP 코드·토큰, `vton_jobs`, AI 사용 로그·쿼터 예약
- **결제·알림·분석·로컬**: 진품감정 원장·신청·결제 주문(`authenticity_payment_orders`), 이코노미 상태·거래, idempotency 키, 푸시 구독, 알림 설정, `product_events`, 로컬 IndexedDB(앱 내 삭제 시)

### 6-3. 보관·익명화되는 항목과 사유
- **유료 구독**: 결제사 고객 ID 제거 후 `canceled` 상태로 보관
- **결제 이벤트(`payment_events`)**: 기록된 payload 제거 후 보관
- **CBT 피드백**: 본문 대체 및 첨부파일 삭제 후 익명화 보관
- **공유 옷장 내 의류**: 타인과 공유 중인 옷장 유지를 위해 잔존
- **뉴스레터 구독**: 별도 동의 항목으로 유지 (이메일 수신거부 링크로 해지)
- **미니게임 리더보드 이름**: 계정과 비연결
- **호스팅 서버 요청 로그**: Cloudflare Workers, GCP, Render 측 인프라 로그

### 6-4. 이번 브랜치에서 수정된 누락 항목
- [x] 삭제된 옷장의 일일 코디 디렉터 캐시 삭제
- [x] 탈퇴자 이메일 수신 대기 초대 삭제 및 수락된 초대의 사용자 ID·이메일 제거
- [x] 탈퇴자 `vton_jobs` 결과에 적힌 콘텐츠 해시 VTON 렌더 캐시(코디 결과 + 기본 모델) 삭제
- [x] 인메모리 VTON 텔레메트리에서 해당 사용자 정보 제거

### 6-5. 아직 남아 있는 미해결 항목 (Open Gaps)
- [ ] **Sign in with Apple 토큰 철회**: 코드 반영(결정 8), 서명 키 입력 대기. 이 변경 전에 Apple로 가입한 계정은 저장된 토큰이 없어 철회되지 않음(다음 로그인 때부터 저장)
- [x] **`authenticity_payment_orders`**: 5년 보관·식별정보 제거(결정 16) 반영
- [ ] **동기식(비-job) VTON 렌더 캐시**: 사용자 ID와 미연결, GCS 24시간 수명주기에 의존
- [ ] **삭제 순간 진행 중인 피팅 작업**: 삭제 직후 작업이 끝나면 렌더 캐시가 다시 쓰일 수 있음 (24시간 수명주기로 정리됨, 필요하면 삭제 전 작업 취소 로직 추가)
- [x] **공개 Privacy Policy URL**: `https://ainvtry.com/privacy/` (main 머지·배포 후 공개)
- [x] **웹 삭제 페이지의 비로그인 지원 연락처**: 가입 메일로 `raymond@ainvtry.com`에 요청
- [x] **Apple Guideline 5.1.2(i)**: Gemini 전송 전 1회 동의 화면(결정 9) 반영
- [x] **공용 데모 탈퇴**: 계정 행 유지·데이터 초기화·로그아웃(결정 18) 반영

---

## 7. 스크린샷·그래픽 규격

> 아래는 2026년 12월 기준으로 알려진 규격입니다. 제출 직전에 각 콘솔 안내로 한 번 더 확인하세요.

| 플랫폼 | 에셋 | 필수 여부 | 규격 |
| --- | --- | --- | --- |
| App Store | iPhone 6.9" 스크린샷 | 필수 | 1320×2868 또는 1290×2796 (세로), 언어별 1–10장 |
| App Store | iPad 13" 스크린샷 | 불필요 (iPhone 전용, 결정 12) | — |
| App Store | 앱 아이콘 | 필수 | 1024×1024 PNG, 투명 배경·둥근 모서리 없음 |
| App Store | App Preview 영상 | 선택 | 기기별 해상도, 15–30초 |
| Google Play | 휴대폰 스크린샷 | 필수 2–8장 | PNG/JPEG, 한 변 320–3840px, 긴 변이 짧은 변의 2배 이하 |
| Google Play | 7"·10" 태블릿 스크린샷 | 태블릿 대응을 홍보할 때 | 휴대폰과 같은 형식 |
| Google Play | 앱 아이콘 | 필수 | 512×512 32-bit PNG, 1MB 이하 |
| Google Play | Feature graphic | 필수 | 1024×500 PNG/JPEG |

- [ ] 네이티브 앱 화면으로 캡처 (웹 결제 버튼이 숨겨진 상태)
- [ ] 테스트 계정의 이름·이메일 등 개인정보가 보이지 않게 캡처
- [ ] 촬영 추천 화면: 코디 스튜디오(AI 피팅), 내 옷장, 캘린더 착용 기록, 옷장 리포트, 계정 설정(삭제 카드 포함 여부는 선택)

---

## 8. 대표님 결정과 진행 상태

2026-12-22 대표님 결정(번호는 대표님 메시지 기준, 괄호는 이전 §8 번호)입니다. "반영"은 이번 심사 준비 PR에 들어간 것, "결정됨"은 코드 변경이 필요 없는 것입니다.

| # | 항목 | 대표님 결정 | 상태 |
| --- | --- | --- | --- |
| 7 (1) | 개인정보처리방침·지원 URL·연락처 | `ainvtry.com`에 공개 페이지, 연락처는 대표 메일 하나(`raymond@ainvtry.com`) | **반영**: `/privacy/`, `/support/`, 계정 삭제 페이지 연결. 법률 검토 안 받음 |
| 8 (2) | Sign in with Apple 토큰 철회 | 탈퇴 시 자동 철회 (심사 필수) | **반영**: 로그인 때 Apple 인증 코드를 갱신 토큰으로 바꿔 암호화 보관(`user_identities.refresh_token_enc`), 탈퇴 때 `/auth/revoke` 호출(`server/appleTokenRevocation.js`). `APPLE_TEAM_ID`·`APPLE_KEY_ID`·`APPLE_PRIVATE_KEY` 입력 전에는 이 단계만 건너뜀(입력은 대표님) |
| 9 (3) | Gemini 전송 동의 | 첫 실사 피팅 전에 한 번 동의 화면 | **반영**: 7개 Google Gemini 전송 경로(온보딩 추정, 실사 피팅, 옷 등록·인식, 오늘의 코디 제안, 옷장 질문 대화, 실물·구매 확인, 오류 제보 분류) 전체에 1회 동의 모달 및 실시간 서버 차단(`AI_CONSENT_REQUIRED`) 적용, 계정 설정에서 철회 |
| 10 (4) | 신체 치수 분류 | 건강 정보가 아닌 "기타 사용자 콘텐츠" | **반영**: `PrivacyInfo.xcprivacy` `OtherUserContent`, §3-3·§4-2 표 |
| 11 (5) | 알림 | 웹 알림만 두고 네이티브 알림 토글 숨김 | **반영**: iOS·Android 앱 안에서는 알림 카드 숨김, 웹은 그대로 |
| 12 (6) | iPad | 이번엔 미지원 | **반영**: `TARGETED_DEVICE_FAMILY = 1`, `~ipad` 방향 키 제거 |
| 13 (7) | 영어 번역 | 권한 안내 문구에 영어 추가 | **반영**: `en.lproj`/`ko.lproj` `InfoPlist.strings` |
| 14 (8) | 암호화 신고 | 표준 HTTPS만 사용 → "해당 없음" | **반영**: `ITSAppUsesNonExemptEncryption = false`. 비밀번호는 일방향 해시(scrypt) 유지, 로그인 세션 토큰도 해시로만 저장하도록 변경. 개인정보 필드 암호화 안은 [PII_FIELD_ENCRYPTION.md](./PII_FIELD_ENCRYPTION.md) |
| 15 (9) | 심사자 계정 | 새로 만들지 않고 현재 공용 데모 계정(`onboarding_demo`, 로그인 화면 데모 버튼, 초대 코드 없이 진입) 활용 | 결정됨. §3-5 심사 메모에 반영 |
| 16 (10) | 진품감정 결제 주문 | 법정 보관 기간 5년, 식별정보 제거 | **반영**: 탈퇴 시 미결제 주문은 삭제, 결제된 주문은 사용자·옷 연결을 끊고 5년 보관 후 자동 삭제(`server/authenticity/paymentOrderRetention.js`) |
| 17 (11) | 대상 연령 | 만 18세 이상. 부모가 아이 옷을 입혀 보는 경우는 보호자가 관리하는 아이 프로필로 설계([CHILD_PROFILE_DESIGN.md](./CHILD_PROFILE_DESIGN.md)) | 결정됨. 서버 시작분(`/api/child-profiles`)은 `CHILD_PROFILES_ENABLED`로 꺼 둠, 화면 없음 |
| 18 (12) | 공용 데모 삭제 | 막음: 공용 데모에서 탈퇴하면 계정 행은 지우지 않고 데이터를 초기화한 뒤 로그아웃 | **반영**: 누른 사람만 로그아웃, 다른 데모 방문자는 그대로. 2026-12-22부터 데모 버튼은 방문자별 임시 계정(24시간 뒤 삭제, AI 한도 공유)을 주므로 임시 계정 탈퇴는 실제 삭제 |
| 19 (13) | Android 11 이하 위치 | 지금처럼 기본 지역으로 검색 (`ACCESS_FINE_LOCATION` 미선언) | 결정됨, 변경 없음 |

### 8-1. 남은 확인
- [ ] 심사 연락 전화번호 (`확인 필요`, S3: 나중에)
- [ ] App Store Age Rating·Play IARC 설문 최종 응답
- [x] 배포 뒤 §3-5 심사 메모 문장과 실제 동작(공용 데모 탈퇴, 동의 화면)이 맞는지 앱에서 확인 (2026-12-22 라이브 확인)
- [ ] Apple 로그인 값 입력 — S1, 대표님이 직접 입력. GCP Secret Manager에 `AINVENTORY_APPLE_CLIENT_ID`·`AINVENTORY_APPLE_TEAM_ID`·`AINVENTORY_APPLE_KEY_ID`·`AINVENTORY_APPLE_PRIVATE_KEY` 4개를 만들면 다음 배포에서 Cloud Run에 자동 연결되고, 웹 로그인 화면도 서버 값을 보고 Apple 버튼을 보여줌(`VITE_APPLE_CLIENT_ID`는 선택)
- [x] 개인정보처리방침 문구 확정(S2). 법률 검토는 받지 않음

### 8-2. 후속 결정 (2026-12-22)

| # | 항목 | 대표님 결정 | 상태 |
| --- | --- | --- | --- |
| S1 | Apple 로그인·토큰 철회 키 입력 | 실행 (대표님이 직접 입력) | 입력 대기. 키 값은 채팅으로 주고받지 않음 |
| S2 | 개인정보처리방침 문구(보호책임자, 10일 답변, 7일·30일 전 공지) | 실행 | **확정** |
| S3 | 심사 연락 전화번호 | 나중에 | **보류**: 제출 직전에 정함 |
| S4 | 이메일 인증 링크 토큰·6자리 코드 해시 저장 | 실행 | **반영**: `users.verification_token`·`verification_code`를 `vh1:` 해시로 저장(`server/verificationSecrets.js`), 배포 전 발급분은 원본 그대로도 인증됨. OTP 기록의 링크 토큰 사본도 제거 |
| S5 | 개인정보 필드 암호화 1단계 | 나중에 | **보류**: CBT 뒤([PII_FIELD_ENCRYPTION.md](./PII_FIELD_ENCRYPTION.md)) |
| S6 | 아이 프로필 화면·보호자 동의 화면 | 나중에 | **보류**: Stitch 시안부터 |
| S7 | App Privacy User ID 목적 | 실행 | **반영**: `PrivacyInfo.xcprivacy` User ID에 Analytics 추가(앱 기능 + 분석) |
