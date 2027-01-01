# MediRoute Mobile (iOS & Android)

Cross-platform React Native + Expo application for MediRoute ambulance drivers and Superadmin fleet coordinators.

## Features
- **Login & Driver Registration** (`/v1/auth/login`, `/v1/auth/register`) with role selection (`DRIVER` / `SUPER_ADMIN`)
- **Live GPS & Turn-by-Turn Navigation** (`expo-location`, `expo-keep-awake`, `expo-speech` voice cues, interactive OpenStreetMap + Leaflet map)
- **Nearest Hospitals** (`/v1/nav/hospitals`) with search and one-tap route launch
- **Road Incident Reporting** (`/v1/nav/reports`) for blocked roads, accidents, and flooding
- **Fleet & Trip Management** (`/v1/nav/vehicles`, `/v1/nav/trips`, `/v1/nav/stats`)
- **Configurable Backend URL** in Profile & Login screens

## Quick Start (Test on Your Phone Right Now)
1. Install **Expo Go** on your iPhone (App Store) or Android phone (Google Play).
2. Run:
   ```powershell
   cd mobile
   npx expo start
   ```
3. Scan the QR code with your iPhone Camera or Android Expo Go app.
4. Make sure your phone and PC are on the same Wi-Fi, and set your PC's local IP (e.g. `http://192.168.x.x:8080`) in the **Backend** setting on the Login screen.

## Building & Deploying (APK for Android, IPA for iOS)
Mobile apps are built using **EAS Build** (Expo Application Services) in the cloud—you do **not** need a Mac to build the iOS app:
```powershell
npm install -g eas-cli
eas login
npm run build:android   # Produces an installable .apk for Android
npm run build:ios       # Produces an iOS build for TestFlight / App Store
```
Once you download `mediroute-android.apk`, place it in `frontend/public/downloads/mediroute-android.apk` so the landing page download button serves it directly.
