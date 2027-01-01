# MediRoute iOS App Section

This folder holds the iOS platform configuration and build instructions for MediRoute Mobile (`com.mediroute.app`).

## Shared Cross-Platform App Source
- Screens & Navigation: `../app/`
- Offline Storage, Routing Engine & Map: `../src/`
- App Icon & Splash: `../assets/`
- iOS Bundle & Permissions (`NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription`): `../app.json`

## Building `.ipa` for iPhone (App Store / TestFlight)
Run from `mobile-app/`:
```powershell
npm install
npx eas-cli login
npm run build:ios
```
Or to test immediately on a physical iPhone without an Apple Developer account:
```powershell
npx expo start
```
Open the **Expo Go** app on iPhone and scan the QR code.
