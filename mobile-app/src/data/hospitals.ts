import hospitalsJson from './hospitals.json';

export interface LocalHospital {
  id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
}

export const BUILTIN_HOSPITALS: LocalHospital[] = hospitalsJson as LocalHospital[];
