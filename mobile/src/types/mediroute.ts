export type UserRole = 'DRIVER' | 'SUPER_ADMIN' | 'ORGANIZATION_ADMIN' | string;

export type VehicleType = 'ambulance' | 'car' | 'two_wheeler' | 'truck' | 'bus';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  organizationId?: string;
}

export interface AuthSession {
  accessToken: string;
  user: AuthUser;
}

export interface Hospital {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm?: number;
  city?: string;
  address?: string;
  phone?: string;
  emergency?: boolean;
}

export interface RouteManeuver {
  instruction: string;
  lengthKm?: number;
  timeSeconds?: number;
  type?: number;
  streetNames?: string[];
}

export interface RoutePlan {
  id?: string;
  distanceKm: number;
  durationSeconds: number;
  geometry: [number, number][]; // [lat, lon]
  maneuvers?: RouteManeuver[];
  summary?: string;
  optimization?: {
    fuelLiters?: number;
    co2Kg?: number;
  };
}

export interface RerouteOffer {
  offerId: string;
  reason?: string;
  savedSeconds?: number;
  route: RoutePlan;
}

export interface Trip {
  id: string;
  status: 'active' | 'ended' | 'cancelled' | string;
  destinationName?: string;
  vehicleType?: VehicleType;
  startedAt?: string;
  endedAt?: string;
  route?: RoutePlan;
  offer?: RerouteOffer | null;
  shareToken?: string;
}

export interface RoadReport {
  id: string;
  type: 'blocked' | 'accident' | 'flooding' | 'other' | string;
  latitude: number;
  longitude: number;
  description?: string;
  createdAt?: string;
}

export interface FleetVehicle {
  id: string;
  callSign: string;
  vehicleType: VehicleType;
  driverName?: string;
  driverEmail?: string;
  onDuty: boolean;
  latitude?: number;
  longitude?: number;
  speedKmh?: number;
  lastSeenAt?: string;
  totalTrips?: number;
  totalDistanceKm?: number;
}

export interface FleetStats {
  activeTrips?: number;
  totalTrips?: number;
  activeDrivers?: number;
  totalReports?: number;
}
