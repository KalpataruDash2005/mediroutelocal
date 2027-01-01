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
import { Ionicons } from '@expo/vector-icons';
import { BrandLogo } from '@/components/BrandLogo';
import { useAuthSession } from '@/context/AuthSessionContext';
import { useTheme } from '@/context/ThemeContext';
import {
  generateSalt,
  getDriver,
  hashPassword,
  saveDriver,
  verifyPassword,
} from '@/services/localStore';

const VEHICLE_TYPES = [
  { value: 'ambulance', label: 'Ambulance' },
  { value: 'car', label: 'Car / Van' },
  { value: 'two_wheeler', label: 'Two-Wheeler' },
  { value: 'truck', label: 'Truck' },
  { value: 'bus', label: 'Bus' },
];

export default function CaptainAuthScreen() {
  const router = useRouter();
  const { activateSession, hasRegisteredDevice, driver } = useAuthSession();
  const { colors, isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const [mode, setMode] = useState<'register' | 'login'>(
    hasRegisteredDevice ? 'login' : 'register',
  );
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [vehicleCallSign, setVehicleCallSign] = useState('');
  const [vehicleType, setVehicleType] = useState('ambulance');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (driver) {
      setEmail(driver.email);
      setMode('login');
    }
  }, [driver]);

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
        const salt = generateSalt();
        const passwordHash = hashPassword(password, salt);
        const nextDriver = {
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          passwordHash,
          passwordSalt: salt,
          vehicleCallSign: vehicleCallSign.trim().toUpperCase(),
          vehicleType,
          synced: false,
        };
        await saveDriver(nextDriver);
        await activateSession(nextDriver);
        router.replace('/(tabs)');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('Enter your password.');
      return;
    }
    setSubmitting(true);
    try {
      const existing = await getDriver();
      if (!existing) {
        setError('No Captain account found on this device. Please Register Captain first.');
        return;
      }
      if (
        existing.email.toLowerCase() !== email.trim().toLowerCase() ||
        !verifyPassword(password, existing)
      ) {
        setError('Invalid email or password.');
        return;
      }

      // Migrate legacy plaintext profile to salted SHA-256 if needed
      let finalDriver = existing;
      if (!existing.passwordHash || !existing.passwordSalt || existing.password !== undefined) {
        const salt = generateSalt();
        const passwordHash = hashPassword(password, salt);
        finalDriver = {
          ...existing,
          passwordHash,
          passwordSalt: salt,
        };
        await saveDriver(finalDriver);
      }

      await activateSession(finalDriver);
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
            <BrandLogo
              size={46}
              dark={isDark}
              subtitle="Every Second Matters. Every Route Counts."
            />
          </View>

          <View style={styles.card}>
            {!hasRegisteredDevice ? (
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
                    Register Captain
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
                    Captain Login
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Text style={[styles.tabText, styles.tabTextActive, { marginBottom: 4 }]}>
                Captain Login · Device Registered
              </Text>
            )}

            {mode === 'register' && (
              <View style={styles.field}>
                <Text style={styles.label}>Captain Full Name</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Rohan Sharma"
                  placeholderTextColor={colors.inkMuted}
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
                placeholder="captain@hospital.org"
                placeholderTextColor={colors.inkMuted}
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
                placeholderTextColor={colors.inkMuted}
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
                    placeholderTextColor={colors.inkMuted}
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
                <Ionicons name="alert-circle" size={16} color={colors.danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <Pressable
              style={[styles.submitBtn, submitting && { opacity: 0.7 }]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color={colors.primaryFg} />
              ) : (
                <Text style={styles.submitText}>
                  {mode === 'register'
                    ? 'Register Captain & Start'
                    : 'Login to MediRoute Captain'}
                </Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bgApp },
    scroll: { padding: 20, paddingTop: 28, gap: 18 },
    brandRow: { flexDirection: 'row', alignItems: 'center' },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
    },
    tabs: {
      flexDirection: 'row',
      backgroundColor: colors.bgApp,
      borderRadius: 12,
      padding: 4,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tab: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 9 },
    tabActive: {
      backgroundColor: colors.primary,
    },
    tabText: { fontWeight: '600', color: colors.inkMuted, fontSize: 13 },
    tabTextActive: { color: colors.primaryFg },
    field: { gap: 6 },
    label: { fontSize: 13, fontWeight: '600', color: colors.ink },
    input: {
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 15,
      color: colors.ink,
    },
    vtChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bgApp,
    },
    vtChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    vtText: { fontSize: 13, fontWeight: '600', color: colors.ink },
    vtTextActive: { color: colors.primaryFg },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
      padding: 12,
      borderRadius: 12,
    },
    errorText: { flex: 1, color: colors.danger, fontSize: 13, fontWeight: '500' },
    submitBtn: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 15,
      alignItems: 'center',
      marginTop: 4,
    },
    submitText: { color: colors.primaryFg, fontWeight: '700', fontSize: 15 },
  });
