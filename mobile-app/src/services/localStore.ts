import AsyncStorage from '@react-native-async-storage/async-storage';

const KEYS = {
  DRIVER: 'mediroute.standalone.driver',
  TRIPS: 'mediroute.standalone.trips',
  REPORTS: 'mediroute.standalone.reports',
  FUEL: 'mediroute.standalone.fuel',
  MAINTENANCE: 'mediroute.standalone.maintenance',
  SERVER_URL: 'mediroute.standalone.serverUrl',
  TOKEN: 'mediroute.standalone.token',
  SYNC_SCHEDULE: 'mediroute.standalone.syncSchedule',
  LAST_SYNC: 'mediroute.standalone.lastSync',
  CHAT: 'mediroute.standalone.dispatchChat',
  ALERTS: 'mediroute.standalone.alerts',
};

export type AutoSyncSchedule = 'manual' | '10m' | '1h' | '2h' | 'midnight';

export interface DriverProfile {
  fullName: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  vehicleCallSign: string;
  vehicleType: string;
  synced?: boolean;
  /** @deprecated Legacy field stripped on migration; never persisted on new writes */
  password?: string;
}

export type CaptainProfile = DriverProfile;

export interface LocalTrip {
  id: string;
  destinationName: string;
  distanceKm: number;
  durationSeconds: number;
  startedAt: string;
  endedAt?: string;
  status: 'active' | 'ended';
  synced?: boolean;
}

export interface LocalReport {
  id: string;
  type: 'blocked' | 'accident' | 'flooding';
  latitude: number;
  longitude: number;
  createdAt: string;
  synced?: boolean;
}

export interface FuelEntry {
  id: string;
  liters: string;
  cost: string;
  odometer: string;
  createdAt: string;
}

export type MaintenanceCategory =
  | 'Routine Service'
  | 'Oil & Filter'
  | 'Tires & Brakes'
  | 'Oxygen & Medical Gear'
  | 'Other';

export interface MaintenanceEntry {
  id: string;
  title: string;
  serviceType?: MaintenanceCategory | string;
  cost?: string;
  notes: string;
  createdAt: string;
}

export interface DispatchMessage {
  id: string;
  sender: 'captain' | 'superadmin';
  senderName: string;
  text: string;
  createdAt: string;
}

export interface CaptainAlert {
  id: string;
  title: string;
  detail: string;
  level: 'info' | 'warning' | 'danger';
  createdAt: string;
  read?: boolean;
}

// ---------- Pure-JS Salted SHA-256 (no native crypto dependency) ----------

function utf8ToBytes(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      const cp = 0x10000 + (((code - 0xd800) << 10) | (next - 0xdc00));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(input: string): string {
  const bytes = utf8ToBytes(input);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);

  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push(
    (hi >>> 24) & 0xff,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  );

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] =
        ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function generateSalt(length = 16): string {
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function hashPassword(password: string, salt: string): string {
  // Key-stretched salted SHA-256
  let digest = sha256Hex(`${salt}:${password}`);
  for (let i = 0; i < 1000; i++) {
    digest = sha256Hex(`${digest}:${salt}`);
  }
  return digest;
}

export function verifyPassword(
  password: string,
  profile: DriverProfile,
): boolean {
  if (profile.passwordHash && profile.passwordSalt) {
    return hashPassword(password, profile.passwordSalt) === profile.passwordHash;
  }
  if (profile.password !== undefined) {
    return profile.password === password;
  }
  return false;
}

// ---------- URL Validation ----------

export function validateServerUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/\/+$/, '');
  if (!cleaned) return '';

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('Invalid Server URL format. Use https://... or a local dev IP.');
  }

  if (parsed.protocol === 'https:') {
    return cleaned;
  }

  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    const isLocalhost = host === 'localhost' || host === '127.0.0.1';
    const is10 = /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
    const is192 = /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host);
    const is172 = /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
    if (isLocalhost || is10 || is192 || is172) {
      return cleaned;
    }
    throw new Error(
      'Insecure http:// is only allowed for localhost or private LAN IPs (10.x, 172.16-31.x, 192.168.x). Use https:// for remote servers.',
    );
  }

  throw new Error('Server URL must start with https:// (or http:// for local dev).');
}

// ---------- Storage Helpers ----------

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function getDriver(): Promise<DriverProfile | null> {
  return readJson<DriverProfile | null>(KEYS.DRIVER, null);
}

export async function saveDriver(driver: DriverProfile): Promise<void> {
  // Never persist plaintext password
  const { password: _removed, ...safeProfile } = driver;
  await AsyncStorage.setItem(KEYS.DRIVER, JSON.stringify(safeProfile));
}

export async function clearActiveDriverSession(): Promise<void> {
  await AsyncStorage.removeItem(KEYS.TOKEN);
}

export async function getCachedAuthToken(): Promise<string | null> {
  return AsyncStorage.getItem(KEYS.TOKEN);
}

export async function setCachedAuthToken(token: string | null): Promise<void> {
  if (!token) {
    await AsyncStorage.removeItem(KEYS.TOKEN);
  } else {
    await AsyncStorage.setItem(KEYS.TOKEN, token);
  }
}

export async function getTrips(): Promise<LocalTrip[]> {
  return readJson<LocalTrip[]>(KEYS.TRIPS, []);
}

export async function saveTrips(trips: LocalTrip[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.TRIPS, JSON.stringify(trips));
}

export async function getReports(): Promise<LocalReport[]> {
  return readJson<LocalReport[]>(KEYS.REPORTS, []);
}

export async function saveReports(reports: LocalReport[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.REPORTS, JSON.stringify(reports));
}

export async function getFuelLogs(): Promise<FuelEntry[]> {
  return readJson<FuelEntry[]>(KEYS.FUEL, []);
}

export async function saveFuelLogs(items: FuelEntry[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.FUEL, JSON.stringify(items));
}

export async function getMaintenanceLogs(): Promise<MaintenanceEntry[]> {
  return readJson<MaintenanceEntry[]>(KEYS.MAINTENANCE, []);
}

export async function saveMaintenanceLogs(items: MaintenanceEntry[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.MAINTENANCE, JSON.stringify(items));
}

export async function getSavedServerUrl(): Promise<string> {
  return (await AsyncStorage.getItem(KEYS.SERVER_URL)) || '';
}

export async function setSavedServerUrl(url: string): Promise<string> {
  const validated = validateServerUrl(url);
  await AsyncStorage.setItem(KEYS.SERVER_URL, validated);
  return validated;
}

export async function getAutoSyncSchedule(): Promise<AutoSyncSchedule> {
  const val = await AsyncStorage.getItem(KEYS.SYNC_SCHEDULE);
  if (val === '10m' || val === '1h' || val === '2h' || val === 'midnight' || val === 'manual') {
    return val;
  }
  return 'manual';
}

export async function setAutoSyncSchedule(schedule: AutoSyncSchedule): Promise<void> {
  await AsyncStorage.setItem(KEYS.SYNC_SCHEDULE, schedule);
}

export async function getLastSyncTime(): Promise<string | null> {
  return AsyncStorage.getItem(KEYS.LAST_SYNC);
}

export async function getDispatchMessages(): Promise<DispatchMessage[]> {
  return readJson<DispatchMessage[]>(KEYS.CHAT, [
    {
      id: 'chat-welcome',
      sender: 'superadmin',
      senderName: 'MediRoute Superadmin',
      text: 'Welcome Captain. Dispatch channel is ready for live coordination and emergency corridor updates.',
      createdAt: new Date().toISOString(),
    },
  ]);
}

export async function saveDispatchMessages(messages: DispatchMessage[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.CHAT, JSON.stringify(messages));
}

export async function getCaptainAlerts(): Promise<CaptainAlert[]> {
  return readJson<CaptainAlert[]>(KEYS.ALERTS, [
    {
      id: 'alert-ready',
      title: 'Corridor Readiness Active',
      detail: 'Valhalla routing & live GPS monitoring enabled for emergency dispatch.',
      level: 'info',
      createdAt: new Date().toISOString(),
      read: false,
    },
  ]);
}

export async function saveCaptainAlerts(alerts: CaptainAlert[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.ALERTS, JSON.stringify(alerts));
}

/**
 * Syncs local Captain account & pending road reports to a hosted MediRoute backend
 * so they appear in the Superadmin dashboard. Uses cached JWT token or prompts
 * for Captain password when re-authentication is needed (never stores plaintext password).
 */
export async function syncToMediRouteServer(
  serverUrl: string,
  password?: string,
): Promise<{
  syncedDriver: boolean;
  syncedReports: number;
}> {
  const base = validateServerUrl(serverUrl);
  if (!base) throw new Error('Enter a MediRoute Server URL first.');

  const captain = await getDriver();
  if (!captain) throw new Error('No Captain profile found.');

  let token = await getCachedAuthToken();

  if (password) {
    // Authenticate with supplied password (try login first, then register)
    const loginRes = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: captain.email,
        password,
        role: 'DRIVER',
      }),
    });

    if (loginRes.ok) {
      const data = await loginRes.json();
      token = data?.data?.accessToken || token;
    } else {
      const regRes = await fetch(`${base}/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: captain.fullName,
          email: captain.email,
          password,
          role: 'DRIVER',
          vehicleCallSign: captain.vehicleCallSign,
          vehicleType: captain.vehicleType,
        }),
      });
      const regData = await regRes.json().catch(() => ({}));
      if (!regRes.ok) {
        throw new Error(regData?.error?.message || 'Could not sync Captain account.');
      }
      token = regData?.data?.accessToken || token;
    }
  }

  if (!token) {
    const err = new Error('AUTH_REQUIRED');
    err.name = 'AUTH_REQUIRED';
    throw err;
  }

  await setCachedAuthToken(token);
  await saveDriver({ ...captain, synced: true });

  let syncedReports = 0;
  const reports = await getReports();
  const updated: LocalReport[] = [];
  let tokenExpired = false;

  for (const r of reports) {
    if (r.synced) {
      updated.push(r);
      continue;
    }
    const res = await fetch(`${base}/v1/nav/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        type: r.type,
        latitude: r.latitude,
        longitude: r.longitude,
        description: 'Synced from MediRoute Captain Mobile',
      }),
    }).catch(() => null);

    if (res?.status === 401) {
      tokenExpired = true;
      updated.push(r);
    } else if (res?.ok) {
      syncedReports += 1;
      updated.push({ ...r, synced: true });
    } else {
      updated.push(r);
    }
  }

  await saveReports(updated);

  if (tokenExpired) {
    await setCachedAuthToken(null);
    const err = new Error('AUTH_REQUIRED');
    err.name = 'AUTH_REQUIRED';
    throw err;
  }

  await AsyncStorage.setItem(KEYS.LAST_SYNC, new Date().toISOString());
  return { syncedDriver: true, syncedReports };
}
