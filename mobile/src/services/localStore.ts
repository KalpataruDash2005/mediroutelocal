import AsyncStorage from '@react-native-async-storage/async-storage';

const KEYS = {
  DRIVER: 'mediroute.standalone.driver',
  TRIPS: 'mediroute.standalone.trips',
  REPORTS: 'mediroute.standalone.reports',
  FUEL: 'mediroute.standalone.fuel',
  MAINTENANCE: 'mediroute.standalone.maintenance',
  SERVER_URL: 'mediroute.standalone.serverUrl',
  TOKEN: 'mediroute.standalone.token',
};

export interface DriverProfile {
  fullName: string;
  email: string;
  password: string;
  vehicleCallSign: string;
  vehicleType: string;
  synced?: boolean;
}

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

export interface MaintenanceEntry {
  id: string;
  title: string;
  notes: string;
  createdAt: string;
}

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
  await AsyncStorage.setItem(KEYS.DRIVER, JSON.stringify(driver));
}

export async function clearActiveDriverSession(): Promise<void> {
  await AsyncStorage.removeItem(KEYS.TOKEN);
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
  const cleaned = url.trim().replace(/\/+$/, '');
  await AsyncStorage.setItem(KEYS.SERVER_URL, cleaned);
  return cleaned;
}

/**
 * Syncs local Driver account & pending road reports to a hosted MediRoute backend
 * so they appear in the Superadmin dashboard on laptop/desktop.
 */
export async function syncToMediRouteServer(serverUrl: string): Promise<{
  syncedDriver: boolean;
  syncedReports: number;
}> {
  const base = serverUrl.trim().replace(/\/+$/, '');
  if (!base) throw new Error('Enter a MediRoute Server URL first.');

  const driver = await getDriver();
  if (!driver) throw new Error('No driver profile found.');

  let token = await AsyncStorage.getItem(KEYS.TOKEN);

  // Try login first; if account doesn't exist on server yet, register it
  const loginRes = await fetch(`${base}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: driver.email,
      password: driver.password,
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
        fullName: driver.fullName,
        email: driver.email,
        password: driver.password,
        role: 'DRIVER',
        vehicleCallSign: driver.vehicleCallSign,
        vehicleType: driver.vehicleType,
      }),
    });
    const regData = await regRes.json().catch(() => ({}));
    if (!regRes.ok) {
      throw new Error(regData?.error?.message || 'Could not sync driver account.');
    }
    token = regData?.data?.accessToken || token;
  }

  if (token) {
    await AsyncStorage.setItem(KEYS.TOKEN, token);
  }
  await saveDriver({ ...driver, synced: true });

  let syncedReports = 0;
  const reports = await getReports();
  if (token) {
    const updated = [];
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
          description: 'Synced from MediRoute Mobile',
        }),
      }).catch(() => null);
      if (res?.ok) {
        syncedReports += 1;
        updated.push({ ...r, synced: true });
      } else {
        updated.push(r);
      }
    }
    await saveReports(updated);
  }

  return { syncedDriver: true, syncedReports };
}
