# iNVTRY (Ainventory) — Apple App Store & Google Play Store Review Guide

> **App Identifier**: `com.ainventory.app`  
> **Official Domain**: `https://ainvtry.com`  
> **Support & Privacy Contact**: `raymond@ainvtry.com`  
> **Privacy Policy**: `https://ainvtry.com/privacy/` · **Support**: `https://ainvtry.com/support/`  
> **Devices**: iPhone only on iOS (`TARGETED_DEVICE_FAMILY = 1`); Android phones

---

## 1. Reviewer Demo Access & Walkthrough

1. **Zero-Friction CBT Demo**:
   - Launch the app, tap **"시작하기" / "Get started"**, then **"온보딩 처음부터 체험하기" / "Try onboarding from the start"**. This creates a temporary demo member account just for that visitor (`onboarding_demo_v_…`) with no invite code or password, starting onboarding at step 1; it is deleted automatically after 24 hours, and all demo accounts share one AI allowance. Deleting the account there removes that temporary account and its data and signs you out (see `docs/STORE_SUBMISSION_CHECKLIST.md` §3-5).
   - **"샘플 옷장으로 체험하기" / "Explore with Sample Closet"** opens a read-only sample closet.
   - Reviewers can inspect the **Outfit Studio (3D & AI Try-On)**, **My Wardrobe (Closet + Wishlist + Smart Laundry Basket)**, **Calendar (Wear Logs & Travel Packing Lists)**, and **Wardrobe Report (Mindful Savings, Gap Recommendations, Resale Listing Kit)**.
2. **Pro Tier Review Unlock (No Credit Card Required)**:
   - Open **Account Settings → iNVTRY Pro** and tap **"CBT 테스터 무료 체험으로 먼저 열기" / "Unlock Free CBT Trial First"** to immediately unlock Pro limits without entering payment details.

---

## 2. Apple Guideline 3.1.1 & Google Play Billing Compliance (Native IAP Guard)

- Inside the native iOS (`Capacitor iOS`) and Android (`Capacitor Android`) shells, [`ProSubscriptionModal.tsx`](../src/components/ProSubscriptionModal.tsx) automatically detects `isNativeCapacitorApp()`.
- When running inside a native mobile shell:
  - Direct external web checkout buttons (Toss Payments / PortOne web links) are **hidden**.
  - Users and reviewers see a store-compliant Pro subscription status notice (`data-pro-native-iap-guard="true"`) alongside the free CBT unlock option until native StoreKit 2 / Google Play Billing SKUs are approved and enabled.
- On the standard web application (`https://ainvtry.com/app`), Toss Payments v2 & PortOne v2 checkout flows remain available as one-time payments for one period (30 days monthly or 365 days yearly), with no automatic renewal; the plan ends when the period ends, and refund requests are handled by email at `raymond@ainvtry.com` under applicable law.

---

## 3. Privacy Details (Apple App Privacy) & Data Safety (Google Play)

| Data Type | Collected? | Purpose | Storage / Retention |
| :--- | :---: | :--- | :--- |
| **Account Email & Display Name** | Yes | App Functionality (Auth, Closet Sync, Receipts) | Encrypted DB; permanently deleted immediately on `DELETE /api/auth/account` |
| **User Garment Photos** | Yes | App Functionality (Digital Closet & Try-On) | EXIF GPS/camera metadata stripped client-side before upload; compressed WebP; deleted on item/account delete |
| **Face / Portrait Photos** | **Yes (for AI features)** | Skin-tone analysis runs on-device (`@mediapipe/tasks-vision` WASM). The saved face portrait is sent to the server and Google Gemini / Vertex AI for photorealistic try-on, and the onboarding body photo is sent to Gemini for body estimation | Onboarding photo is not stored on the server; try-on renders sit in the VTON cache (24h lifecycle) and `vton_jobs`; none of it is used for model training by iNVTRY |
| **Location (Optional)** | Optional (Approximate) | Nearby laundry & tailor map only (weather uses the city the user picks, not device location) | Sent through our server to Google Places for that search; not stored; user can deny and search a default area |
| **Purchase / Billing Records** | Web Only | Subscription Entitlements | Tokenized order IDs only; card numbers never touch iNVTRY servers |
| **Tracking / Third-Party Ad SDKs** | **None** | N/A | Zero IDFA, zero third-party ad networks, zero cross-app tracking |

### PIPA & App Store 5.1.1(v) Immediate Data Portability & Erasure
- **Instant Portable Backup**: `Account Settings → Wardrobe Care & Backup → Data Backup` calls `GET /api/account/export` (JSON) and generates local UTF-8 CSV / Seasonal Lookbook PNG backups with zero credential fields.
- **Instant Permanent Account Deletion**: `Account Settings → 계정 영구 삭제 (Delete Account)` calls `DELETE /api/auth/account` with `confirmPermanentDelete: true`, atomically wiping database rows, uploaded garment photos, VTON scratch caches, and local IndexedDB data.
- The [web deletion guide](https://ainvtry.com/account-deletion/) links to [account deletion](https://ainvtry.com/account/delete). Sign in there to open the deletion card in the browser.
- Full store checklist with draft answers: [STORE_SUBMISSION_CHECKLIST.md](STORE_SUBMISSION_CHECKLIST.md).

---

## 4. Native Permissions Rationale

- **Camera (`NSCameraUsageDescription` / `CAMERA`)**: Capture clothing items, care labels, and optional in-store quick duplicate checks.
- **Photo Library (iOS `NSPhotoLibraryUsageDescription`)**: Lets users import existing wardrobe photos from their gallery.
- **Photo Library (Android, no permission)**: The app does not declare `READ_MEDIA_IMAGES` or `READ_EXTERNAL_STORAGE`. Users pick images one at a time through the Android system Photo Picker, as the Google Play Photo and Video Permissions policy requires.
- **Location (iOS `NSLocationWhenInUseUsageDescription` / Android `ACCESS_COARSE_LOCATION`)**: Optional approximate location for the nearby laundry & tailor map only. Users can deny it and search a default area. Android does not declare `ACCESS_FINE_LOCATION`.
- **Save to Photos (iOS `NSPhotoLibraryAddUsageDescription`)**: Saving an OOTD share card or a try-on image from the share sheet.
- **Notifications (`POST_NOTIFICATIONS`)**: Optional user-enabled 07:30 KST morning weather outfit reminders and weekly unworn garment nudges (off by default). Today these are delivered as web push only; native push is not wired yet (see `docs/STORE_SUBMISSION_CHECKLIST.md`). `SCHEDULE_EXACT_ALARM` and `RECEIVE_BOOT_COMPLETED` from the unused local-notifications plugin are removed in the manifest.

### iOS Privacy Manifest & Entitlements
- **`ios/App/App/PrivacyInfo.xcprivacy`**: `NSPrivacyTracking = false`, no tracking domains, Required Reason API `NSPrivacyAccessedAPICategoryUserDefaults` (`CA92.1`), plus collected data types (email, name, user ID, photos, coarse location, purchase history, product interaction, other user content including body measurements, customer support), none of them used for tracking.
- **Permission prompts**: `Info.plist` keeps the Korean strings as the fallback; `en.lproj` and `ko.lproj` `InfoPlist.strings` localize every `*UsageDescription`. `ITSAppUsesNonExemptEncryption = false` (standard HTTPS only). Keep it in sync with the App Store Connect App Privacy answers.
- **`ios/App/App/App.entitlements`**: `com.apple.developer.associated-domains` (`applinks:ainvtry.com`) and `aps-environment` for push notifications. Turn on the Associated Domains and Push Notifications capabilities for `com.ainventory.app` in the Apple Developer portal before archiving.
- **Display name**: `iNVTRY` on both platforms (iOS `CFBundleDisplayName`, Android `app_name`).

---

## 5. Deep Links & Universal Links Verification

- **iOS Universal Links**: `https://ainvtry.com/.well-known/apple-app-site-association` (served with `Content-Type: application/json`; configure `APPLE_TEAM_ID` in Cloudflare Worker secrets before App Store release).
- **Android App Links**: `https://ainvtry.com/.well-known/assetlinks.json` (served with `Content-Type: application/json`; configure `ANDROID_SHA256_CERT_FINGERPRINT` from Play App Signing key).
- **OAuth Redirect Protection**: Native Google Sign-In uses `@capacitor/browser` (`ASWebAuthenticationSession` / Chrome Custom Tabs) to prevent `403 disallowed_useragent`.
