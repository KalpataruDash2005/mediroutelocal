import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Ionicons } from '@expo/vector-icons';

const STORAGE_KEYS = {
  SERVER_URL: 'mediroute.driver.serverUrl',
  TOKEN: 'mediroute.driver.token',
  USER: 'mediroute.driver.user',
};

// Default to the local Wi-Fi server; can be switched to a deployed https:// URL anytime
const DEFAULT_SERVER_URL = 'http://10.201.83.172:8080';

const VEHICLE_TYPES = [
  { value: 'ambulance', label: 'Ambulance' },
  { value: 'car', label: 'Car / Van' },
  { value: 'two_wheeler', label: 'Two-Wheeler' },
  { value: 'truck', label: 'Truck' },
  { value: 'bus', label: 'Bus' },
] as const;

export default function DriverMobileApp() {
  const webRef = useRef<WebView>(null);

  const [booting, setBooting] = useState(true);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [draftServerUrl, setDraftServerUrl] = useState(DEFAULT_SERVER_URL);
  const [showServerBox, setShowServerBox] = useState(false);

  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<any | null>(null);

  // Register is shown FIRST before Login for new drivers
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [vehicleCallSign, setVehicleCallSign] = useState('');
  const [vehicleType, setVehicleType] = useState<string>('ambulance');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);

  useEffect(() => {
    (async () => {
      await Location.requestForegroundPermissionsAsync().catch(() => {});
      await activateKeepAwakeAsync().catch(() => {});

      const [[, savedUrl], [, savedToken], [, savedUser]] =
        await AsyncStorage.multiGet([
          STORAGE_KEYS.SERVER_URL,
          STORAGE_KEYS.TOKEN,
          STORAGE_KEYS.USER,
        ]);

      if (savedUrl?.trim()) {
        setServerUrl(savedUrl.trim());
        setDraftServerUrl(savedUrl.trim());
      }

      if (savedToken && savedUser) {
        try {
          setToken(savedToken);
          setUser(JSON.parse(savedUser));
          setMode('login');
        } catch {
          // ignore corrupted session
        }
      }
      setBooting(false);
    })();

    return () => {
      deactivateKeepAwake().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webRef.current) {
        webRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  const handleSaveServer = async () => {
    const cleaned = draftServerUrl.trim().replace(/\/+$/, '');
    if (!cleaned) return;
    await AsyncStorage.setItem(STORAGE_KEYS.SERVER_URL, cleaned);
    setServerUrl(cleaned);
    setDraftServerUrl(cleaned);
    setShowServerBox(false);
    setError('');
  };

  const handleAuthSubmit = async () => {
    setError('');
    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (mode === 'register') {
      if (!fullName.trim()) {
        setError('Enter your full name.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (!vehicleCallSign.trim()) {
        setError('Enter your vehicle number / plate.');
        return;
      }
    } else if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint =
        mode === 'register' ? '/v1/auth/register' : '/v1/auth/login';
      const body =
        mode === 'register'
          ? {
              fullName: fullName.trim(),
              email: email.trim(),
              password,
              role: 'DRIVER',
              vehicleCallSign: vehicleCallSign.trim(),
              vehicleType,
            }
          : {
              email: email.trim(),
              password,
              role: 'DRIVER',
            };

      const res = await fetch(`${serverUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload?.success === false) {
        throw new Error(payload?.error?.message || 'Authentication failed.');
      }

      const session = payload.data;
      if (
        session?.user?.role === 'SUPER_ADMIN' ||
        session?.user?.role === 'ORGANIZATION_ADMIN'
      ) {
        throw new Error(
          'Superadmin access is only available on Desktop / Web.',
        );
      }

      await AsyncStorage.multiSet([
        [STORAGE_KEYS.TOKEN, session.accessToken],
        [STORAGE_KEYS.USER, JSON.stringify(session.user)],
      ]);
      setToken(session.accessToken);
      setUser(session.user);
    } catch (err: any) {
      setError(
        err?.message ||
          `Cannot reach server (${serverUrl}). Check Wi-Fi or tap Server above.`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await AsyncStorage.multiRemove([STORAGE_KEYS.TOKEN, STORAGE_KEYS.USER]);
    setToken(null);
    setUser(null);
    setMode('login');
  };

  if (booting) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#f4722b" />
      </SafeAreaView>
    );
  }

  // Driver Register / Login Screen (First-time & signed-out flow; Driver only)
  if (!token || !user) {
    return (
      <SafeAreaView style={styles.safe}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.topRow}>
              <View style={styles.brandRow}>
                <View style={styles.logoBadge}>
                  <Ionicons name="navigate" size={22} color="#f4722b" />
                </View>
                <View>
                  <Text style={styles.brandTitle}>MediRoute Driver</Text>
                  <Text style={styles.brandSub}>
                    Emergency GPS &amp; Route Navigation
                  </Text>
                </View>
              </View>
              <Pressable
                style={styles.serverPill}
                onPress={() => setShowServerBox((v) => !v)}
              >
                <Ionicons name="globe-outline" size={14} color="#4b5563" />
                <Text style={styles.serverPillText}>Server</Text>
              </Pressable>
            </View>

            {showServerBox && (
              <View style={styles.serverCard}>
                <Text style={styles.label}>MediRoute Server URL</Text>
                <TextInput
                  style={styles.input}
                  value={draftServerUrl}
                  onChangeText={setDraftServerUrl}
                  placeholder="https://your-mediroute-site.com"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Pressable style={styles.saveBtn} onPress={handleSaveServer}>
                  <Text style={styles.saveBtnText}>Save Server URL</Text>
                </Pressable>
              </View>
            )}

            <View style={styles.card}>
              <View style={styles.tabs}>
                <Pressable
                  style={[styles.tab, mode === 'register' && styles.tabActive]}
                  onPress={() => {
                    setMode('register');
                    setError('');
                  }}
                >
                  <Text
                    style={[
                      styles.tabText,
                      mode === 'register' && styles.tabTextActive,
                    ]}
                  >
                    Register Driver
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.tab, mode === 'login' && styles.tabActive]}
                  onPress={() => {
                    setMode('login');
                    setError('');
                  }}
                >
                  <Text
                    style={[
                      styles.tabText,
                      mode === 'login' && styles.tabTextActive,
                    ]}
                  >
                    Login
                  </Text>
                </Pressable>
              </View>

              {mode === 'register' && (
                <View style={styles.field}>
                  <Text style={styles.label}>Full Name</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Rohan Sharma"
                    value={fullName}
                    onChangeText={setFullName}
                    autoCapitalize="words"
                  />
                </View>
              )}

              <View style={styles.field}>
                <Text style={styles.label}>Email</Text>
                <TextInput
                  style={styles.input}
                  placeholder="driver@hospital.org"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Password</Text>
                <TextInput
                  style={styles.input}
                  placeholder={
                    mode === 'register' ? 'Minimum 8 characters' : '••••••••'
                  }
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                />
              </View>

              {mode === 'register' && (
                <>
                  <View style={styles.field}>
                    <Text style={styles.label}>Vehicle Number / Plate</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="GJ-06-AMB-108"
                      value={vehicleCallSign}
                      onChangeText={setVehicleCallSign}
                      autoCapitalize="characters"
                    />
                  </View>

                  <View style={styles.field}>
                    <Text style={styles.label}>Vehicle Type</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 8 }}
                    >
                      {VEHICLE_TYPES.map((vt) => (
                        <Pressable
                          key={vt.value}
                          style={[
                            styles.vtChip,
                            vehicleType === vt.value && styles.vtChipActive,
                          ]}
                          onPress={() => setVehicleType(vt.value)}
                        >
                          <Text
                            style={[
                              styles.vtText,
                              vehicleType === vt.value && styles.vtTextActive,
                            ]}
                          >
                            {vt.label}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                </>
              )}

              {!!error && (
                <View style={styles.errorBox}>
                  <Ionicons name="alert-circle" size={16} color="#ef4444" />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}

              <Pressable
                style={[styles.primaryBtn, submitting && { opacity: 0.7 }]}
                onPress={handleAuthSubmit}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {mode === 'register'
                      ? 'Register & Open Driver Map'
                      : 'Login & Open Driver Map'}
                  </Text>
                )}
              </Pressable>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // Authenticated Driver -> Exact MediRoute Driver Web App (/app) with live GPS & session injected
  const injectSessionScript = `
    (function() {
      try {
        localStorage.setItem('mediroute.driver.token', ${JSON.stringify(JSON.stringify(token))});
        localStorage.setItem('mediroute.driver.user', ${JSON.stringify(JSON.stringify(user))});
      } catch (e) {}
    })();
    true;
  `;

  return (
    <SafeAreaView style={styles.webSafe} edges={['top', 'bottom']}>
      <WebView
        ref={webRef}
        source={{ uri: `${serverUrl}/app` }}
        style={{ flex: 1 }}
        injectedJavaScriptBeforeContentLoaded={injectSessionScript}
        javaScriptEnabled
        domStorageEnabled
        geolocationEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color="#f4722b" />
          </View>
        )}
        onNavigationStateChange={(nav) => {
          setCanGoBack(nav.canGoBack);
          // Block Superadmin portal on phone & return to Driver login if signed out
          if (nav.url.includes('/admin') || nav.url.includes('/superadmin')) {
            webRef.current?.stopLoading();
            webRef.current?.goBack();
          } else if (
            nav.url === `${serverUrl}/` ||
            nav.url === serverUrl
          ) {
            handleSignOut();
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f8' },
  webSafe: { flex: 1, backgroundColor: '#ffffff' },
  center: {
    flex: 1,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { padding: 20, paddingTop: 24, gap: 16 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoBadge: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#0a0b0d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { fontSize: 20, fontWeight: '700', color: '#0a0b0d' },
  brandSub: { fontSize: 12.5, color: '#6b7280' },
  serverPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  serverPillText: { fontSize: 12, fontWeight: '600', color: '#4b5563' },
  serverCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    gap: 10,
  },
  saveBtn: {
    backgroundColor: '#f4722b',
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  saveBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    gap: 12,
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#f5f6f8',
    borderRadius: 12,
    padding: 4,
  },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 9 },
  tabActive: {
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  tabText: { fontWeight: '600', color: '#6b7280', fontSize: 14 },
  tabTextActive: { color: '#0a0b0d' },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: '600', color: '#0a0b0d' },
  input: {
    backgroundColor: '#f5f6f8',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: '#0a0b0d',
  },
  vtChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#f5f6f8',
  },
  vtChipActive: { backgroundColor: '#f4722b', borderColor: '#f4722b' },
  vtText: { fontSize: 13, fontWeight: '600', color: '#0a0b0d' },
  vtTextActive: { color: '#ffffff' },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    padding: 12,
    borderRadius: 12,
  },
  errorText: { flex: 1, color: '#ef4444', fontSize: 13, fontWeight: '500' },
  primaryBtn: {
    backgroundColor: '#0a0b0d',
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
