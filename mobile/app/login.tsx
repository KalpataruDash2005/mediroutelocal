import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { getDriver, saveDriver } from '@/services/localStore';

const AUTH_ACTIVE_KEY = 'mediroute.standalone.loggedIn';

const VEHICLE_TYPES = [
  { value: 'ambulance', label: 'Ambulance' },
  { value: 'car', label: 'Car / Van' },
  { value: 'two_wheeler', label: 'Two-Wheeler' },
  { value: 'truck', label: 'Truck' },
  { value: 'bus', label: 'Bus' },
];

export default function DriverAuthScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [vehicleCallSign, setVehicleCallSign] = useState('');
  const [vehicleType, setVehicleType] = useState('ambulance');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getDriver().then((existing) => {
      if (existing) {
        setEmail(existing.email);
        setMode('login');
      }
    });
  }, []);

  const handleSubmit = async () => {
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

      setSubmitting(true);
      try {
        await saveDriver({
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          password,
          vehicleCallSign: vehicleCallSign.trim().toUpperCase(),
          vehicleType,
          synced: false,
        });
        await AsyncStorage.setItem(AUTH_ACTIVE_KEY, '1');
        router.replace('/(tabs)');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Login mode (local standalone check)
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setSubmitting(true);
    try {
      const existing = await getDriver();
      if (!existing) {
        setError('No driver account found on this device. Please Register first.');
        return;
      }
      if (
        existing.email.toLowerCase() !== email.trim().toLowerCase() ||
        existing.password !== password
      ) {
        setError('Invalid email or password.');
        return;
      }
      await AsyncStorage.setItem(AUTH_ACTIVE_KEY, '1');
      router.replace('/(tabs)');
    } finally {
      setSubmitting(false);
    }
  };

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
          <View style={styles.brandRow}>
            <View style={styles.logoBadge}>
              <Ionicons name="navigate" size={24} color="#f4722b" />
            </View>
            <View>
              <Text style={styles.brandTitle}>MediRoute Driver</Text>
              <Text style={styles.brandSub}>
                Every Second Matters. Every Route Counts.
              </Text>
            </View>
          </View>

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
                  Register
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
              style={[styles.submitBtn, submitting && { opacity: 0.7 }]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.submitText}>
                  {mode === 'register'
                    ? 'Register & Start Driving'
                    : 'Login to Driver App'}
                </Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f8' },
  scroll: { padding: 20, paddingTop: 28, gap: 18 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#0a0b0d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { fontSize: 22, fontWeight: '700', color: '#0a0b0d' },
  brandSub: { fontSize: 13, color: '#6b7280' },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 20,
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
  submitBtn: {
    backgroundColor: '#0a0b0d',
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  submitText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
});
