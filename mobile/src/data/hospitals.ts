export interface LocalHospital {
  id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
}

export const BUILTIN_HOSPITALS: LocalHospital[] = [
  { id: 'h-ssg', name: 'SSG Hospital (Sir Sayajirao General)', city: 'Vadodara', latitude: 22.3039, longitude: 73.1923 },
  { id: 'h-gmers-gotri', name: 'GMERS Medical College & Hospital, Gotri', city: 'Vadodara', latitude: 22.3137, longitude: 73.1407 },
  { id: 'h-sterling-vad', name: 'Sterling Hospital', city: 'Vadodara', latitude: 22.3125, longitude: 73.1628 },
  { id: 'h-bhailal', name: 'Bhailal Amin General Hospital', city: 'Vadodara', latitude: 22.3204, longitude: 73.1691 },
  { id: 'h-parul', name: 'Parul Sevashram Hospital', city: 'Vadodara', latitude: 22.2886, longitude: 73.3634 },
  { id: 'h-civil-ahm', name: 'Civil Hospital Ahmedabad', city: 'Ahmedabad', latitude: 23.0525, longitude: 72.6029 },
  { id: 'h-svp-ahm', name: 'SVP Institute of Medical Sciences', city: 'Ahmedabad', latitude: 23.0211, longitude: 72.5707 },
  { id: 'h-apollo-ahm', name: 'Apollo Hospitals International', city: 'Ahmedabad', latitude: 23.1095, longitude: 72.6285 },
  { id: 'h-zydus-ahm', name: 'Zydus Hospital', city: 'Ahmedabad', latitude: 23.0566, longitude: 72.5023 },
  { id: 'h-newcivil-srt', name: 'New Civil Hospital', city: 'Surat', latitude: 21.1818, longitude: 72.8226 },
  { id: 'h-smimer-srt', name: 'SMIMER Hospital', city: 'Surat', latitude: 21.1965, longitude: 72.8473 },
  { id: 'h-civil-rjt', name: 'PDU Civil Hospital', city: 'Rajkot', latitude: 22.3033, longitude: 70.8054 },
];
