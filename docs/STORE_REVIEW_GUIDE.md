# iNVTRY (Ainventory) — Apple App Store & Google Play Store Review Guide

> **App Identifier**: `com.ainventory.app`  
> **Official Domain**: `https://ainvtry.com`  
> **Support & Privacy Contact**: `raymond@ainvtry.com`

---

## 1. Reviewer Demo Access & Walkthrough

1. **Zero-Friction CBT Demo**:
   - Launch the app and tap **"데모 옷장 체험" / "Try Demo Closet"** or sign in with an invited CBT email account.
   - Reviewers can inspect the **Outfit Studio (3D & AI Try-On)**, **My Wardrobe (Closet + Wishlist + Smart Laundry Basket)**, **Calendar (Wear Logs & Travel Packing Lists)**, and **Wardrobe Report (Mindful Savings, Gap Recommendations, Resale Listing Kit)**.
2. **Pro Tier Review Unlock (No Credit Card Required)**:
   - Open **Account Settings → iNVTRY Pro** and tap **"CBT 테스터 무료 체험으로 먼저 열기" / "Unlock Free CBT Trial First"** to immediately unlock Pro limits without entering payment details.

---

## 2. Apple Guideline 3.1.1 & Google Play Billing Compliance (Native IAP Guard)

- Inside the native iOS (`Capacitor iOS`) and Android (`Capacitor Android`) shells, [`ProSubscriptionModal.tsx`](../src/components/ProSubscriptionModal.tsx) automatically detects `isNativeCapacitorApp()`.
- When running inside a native mobile shell:
  - Direct external web checkout buttons (Toss Payments / PortOne web links) are **hidden**.
  - Users and reviewers see a store-compliant Pro subscription status notice (`data-pro-native-iap-guard="true"`) alongside the free CBT unlock option until native StoreKit 2 / Google Play Billing SKUs are approved and enabled.
- On the standard web application (`https://ainvtry.com/app`), Toss Payments v2 & PortOne v2 checkout flows remain available with full Korean E-Commerce Act 7-day withdrawal disclosure.

---

## 3. Privacy Details (Apple App Privacy) & Data Safety (Google Play)

| Data Type | Collected? | Purpose | Storage / Retention |
| :--- | :---: | :--- | :--- |
| **Account Email & Display Name** | Yes | App Functionality (Auth, Closet Sync, Receipts) | Encrypted DB; permanently deleted immediately on `DELETE /api/auth/account` |
| **User Garment Photos** | Yes | App Functionality (Digital Closet & Try-On) | EXIF GPS/camera metadata stripped client-side before upload; compressed WebP; deleted on item/account delete |
| **Face / Portrait Photos (Skin Tone)** | **No (0B Server Upload)** | On-Device Skin Tone Analysis (`@mediapipe/tasks-vision` WASM) | Processed strictly in local device memory; raw portrait is never uploaded for AI training |
| **Location (Optional)** | Optional (Approximate) | Local Weather Outfit Recommendations & Nearby Dry Cleaners Map | Not stored persistently; user can deny permission and use default city weather |
| **Purchase / Billing Records** | Web Only | Subscription Entitlements | Tokenized order IDs only; card numbers never touch iNVTRY servers |
| **Tracking / Third-Party Ad SDKs** | **None** | N/A | Zero IDFA, zero third-party ad networks, zero cross-app tracking |

### PIPA & App Store 5.1.1(v) Immediate Data Portability & Erasure
- **Instant Portable Backup**: `Account Settings → Wardrobe Care & Backup → Data Backup` calls `GET /api/account/export` (JSON) and generates local UTF-8 CSV / Seasonal Lookbook PNG backups with zero credential fields.
- **Instant Permanent Account Deletion**: `Account Settings → 계정 영구 삭제 (Delete Account)` calls `DELETE /api/auth/account` with `confirmPermanentDelete: true`, atomically wiping database rows, uploaded garment photos, VTON scratch caches, and local IndexedDB data.

---

## 4. Native Permissions Rationale

- **Camera (`NSCameraUsageDescription` / `CAMERA`)**: Capture clothing items, care labels, and optional in-store quick duplicate checks.
- **Photo Library (`NSPhotoLibraryUsageDescription` / `READ_MEDIA_IMAGES`)**: Import existing wardrobe photos from the user's gallery.
- **Notifications (`POST_NOTIFICATIONS`)**: Optional user-enabled 07:30 KST morning weather outfit reminders and weekly unworn garment nudges (off by default).

---

## 5. Deep Links & Universal Links Verification

- **iOS Universal Links**: `https://ainvtry.com/.well-known/apple-app-site-association` (served with `Content-Type: application/json`; configure `APPLE_TEAM_ID` in Cloudflare Worker secrets before App Store release).
- **Android App Links**: `https://ainvtry.com/.well-known/assetlinks.json` (served with `Content-Type: application/json`; configure `ANDROID_SHA256_CERT_FINGERPRINT` from Play App Signing key).
- **OAuth Redirect Protection**: Native Google Sign-In uses `@capacitor/browser` (`ASWebAuthenticationSession` / Chrome Custom Tabs) to prevent `403 disallowed_useragent`.
