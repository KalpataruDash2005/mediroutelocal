# MediRoute Desktop App (Windows)

Standalone Electron desktop application for MediRoute:
- **Driver Cockpit:** A → B multi-route planning, road hurdle/obstacle reporting, and automatic detour recalculation.
- **Superadmin & Sync:** Save your hosted MediRoute deployment URL and open the global Superadmin dashboard.

## Files
- `main.js` & `preload.js` — Electron main process & IPC bridge
- `renderer/index.html` — Desktop UI & Leaflet map
- `dist/MediRoute Setup 1.0.0.exe` — Ready-to-install Windows x64 NSIS installer

## Run or Rebuild
```powershell
npm install
npm start          # Run desktop app directly
npm run build:win  # Rebuild Windows .exe installer
```
