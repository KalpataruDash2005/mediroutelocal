import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const KEYS = {
  TOKEN: 'mediroute.mobile.token',
  USER: 'mediroute.mobile.user',
  API_URL: 'mediroute.mobile.apiUrl',
};

export const DEFAULT_API_URL =
  Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080';

export async function saveSession(token: string, user: unknown): Promise<void> {
  await AsyncStorage.multiSet([
    [KEYS.TOKEN, token],
    [KEYS.USER, JSON.stringify(user)],
  ]);
}

export async function loadSession(): Promise<{ token: string | null; user: any | null }> {
  const [[, token], [, userRaw]] = await AsyncStorage.multiGet([KEYS.TOKEN, KEYS.USER]);
  let user = null;
  if (userRaw) {
    try {
      user = JSON.parse(userRaw);
    } catch {
      user = null;
    }
  }
  return { token, user };
}

export async function clearSession(): Promise<void> {
  await AsyncStorage.multiRemove([KEYS.TOKEN, KEYS.USER]);
}

export async function getApiUrl(): Promise<string> {
  const stored = await AsyncStorage.getItem(KEYS.API_URL);
  return stored?.trim() || DEFAULT_API_URL;
}

export async function setApiUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, '');
  await AsyncStorage.setItem(KEYS.API_URL, cleaned);
  return cleaned;
}
