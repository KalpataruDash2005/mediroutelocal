import type {
  AuthSession,
  FleetStats,
  FleetVehicle,
  Hospital,
  RoadReport,
  RoutePlan,
  Trip,
  UserRole,
  VehicleType,
} from '@/types/mediroute';
import { DEFAULT_API_URL } from '@/utils/storage';

export class ApiError extends Error {
  status: number;
  code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let currentBaseUrl = DEFAULT_API_URL;
let currentToken: string | null = null;

export function configureApi({
  baseUrl,
  token,
}: {
  baseUrl?: string;
  token?: string | null;
}) {
  if (baseUrl !== undefined) {
    currentBaseUrl = baseUrl.trim().replace(/\/+$/, '') || DEFAULT_API_URL;
  }
  if (token !== undefined) {
    currentToken = token;
  }
}

export function getConfiguredApiUrl(): string {
  return currentBaseUrl;
}

async function request<T>(
  path: string,
  {
    method = 'GET',
    body,
    timeoutMs = 12000,
  }: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {};
  if (currentToken) headers.Authorization = `Bearer ${currentToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${currentBaseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err: any) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') {
      throw new ApiError('Request timed out. Check your server connection.', 0, 'TIMEOUT');
    }
    throw new ApiError(
      `Cannot reach MediRoute server (${currentBaseUrl}). Check Wi-Fi or Server URL in Profile.`,
      0,
      'NETWORK',
    );
  } finally {
    clearTimeout(timer);
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) {
    throw new ApiError(
      payload?.error?.message || `Server error (${response.status})`,
      response.status,
      payload?.error?.code || null,
    );
  }

  return (payload?.data ?? payload) as T;
}

export const api = {
  health: () => request<{ status: string }>('/health'),

  login: (body: { email: string; password: string; role?: UserRole }) =>
    request<AuthSession>('/v1/auth/login', { method: 'POST', body }),

  register: (body: {
    fullName: string;
    email: string;
    password: string;
    role: UserRole;
    vehicleCallSign: string;
    vehicleType: VehicleType;
  }) => request<AuthSession>('/v1/auth/register', { method: 'POST', body }),

  logout: () => request<void>('/v1/auth/logout', { method: 'POST' }).catch(() => undefined),

  getHospitals: (latitude: number, longitude: number, limit = 15) =>
    request<Hospital[]>(
      `/v1/nav/hospitals?latitude=${encodeURIComponent(latitude)}&longitude=${encodeURIComponent(longitude)}&limit=${limit}`,
    ),

  planRoute: (body: {
    origin: { latitude: number; longitude: number };
    destination: { latitude: number; longitude: number };
    vehicleType?: VehicleType;
  }) => request<RoutePlan>('/v1/nav/route', { method: 'POST', body }),

  startTrip: (body: {
    origin: { latitude: number; longitude: number };
    destination: { latitude: number; longitude: number };
    destinationName?: string;
    vehicleType?: VehicleType;
  }) => request<Trip>('/v1/nav/trips', { method: 'POST', body }),

  getTrip: (tripId: string) => request<Trip>(`/v1/nav/trips/${encodeURIComponent(tripId)}`),

  sendPosition: (
    tripId: string,
    body: {
      latitude: number;
      longitude: number;
      accuracyMeters?: number;
      speedMps?: number;
      headingDegrees?: number;
    },
  ) =>
    request<Trip>(`/v1/nav/trips/${encodeURIComponent(tripId)}/positions`, {
      method: 'POST',
      body,
    }),

  acceptOffer: (tripId: string, offerId: string) =>
    request<Trip>(`/v1/nav/trips/${encodeURIComponent(tripId)}/accept`, {
      method: 'POST',
      body: { offerId },
    }),

  endTrip: (tripId: string, vehicleId?: string) =>
    request<Trip>(`/v1/nav/trips/${encodeURIComponent(tripId)}/end`, {
      method: 'POST',
      body: vehicleId ? { vehicleId } : {},
    }),

  shareTrip: (tripId: string) =>
    request<{ token: string; url?: string }>(
      `/v1/nav/trips/${encodeURIComponent(tripId)}/share`,
      { method: 'POST' },
    ),

  getTrips: () => request<Trip[]>('/v1/nav/trips'),

  getStats: () => request<FleetStats>('/v1/nav/stats'),

  getVehicles: () => request<FleetVehicle[]>('/v1/nav/vehicles'),

  toggleDuty: (vehicleId: string, onDuty: boolean) =>
    request<FleetVehicle>(`/v1/nav/vehicles/${encodeURIComponent(vehicleId)}/duty`, {
      method: 'POST',
      body: { onDuty },
    }),

  listReports: (latitude: number, longitude: number, radiusKm = 25) =>
    request<RoadReport[]>(
      `/v1/nav/reports?latitude=${encodeURIComponent(latitude)}&longitude=${encodeURIComponent(longitude)}&radiusKm=${radiusKm}`,
    ),

  addReport: (body: {
    type: 'blocked' | 'accident' | 'flooding' | 'other';
    latitude: number;
    longitude: number;
    description?: string;
  }) => request<RoadReport>('/v1/nav/reports', { method: 'POST', body }),

  removeReport: (reportId: string) =>
    request<void>(`/v1/nav/reports/${encodeURIComponent(reportId)}`, { method: 'DELETE' }),
};
