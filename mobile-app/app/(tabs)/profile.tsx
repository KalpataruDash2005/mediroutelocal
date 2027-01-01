import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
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
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { useAuthSession } from '@/context/AuthSessionContext';
import { useTheme, type ThemePref } from '@/context/ThemeContext';
import {
  getAutoSyncSchedule,
  getDriver,
  getLastSyncTime,
  getSavedServerUrl,
  setAutoSyncSchedule,
  setSavedServerUrl,
  syncToMediRouteServer,
  type AutoSyncSchedule,
  type DriverProfile,
} from '@/services/localStore';

const AUTH_ACTIVE_KEY = 'mediroute.standalone.loggedIn';
const AUTH_EXPIRES_KEY = 'mediroute.standalone.sessionExpiresAt';

const THEME_OPTIONS: { value: ThemePref; label: string }[] = [
  { value: 'auto', label: 'Auto (7 PM–6 AM)' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const SYNC_SCHEDULES: { value: AutoSyncSchedule; label: string }[] = [
  { value: 'manual', label: 'Manual' },
  { value: '10m', label: 'Every 10m' },
  { value: '1h', label: 'Every 1h' },
  { value: '2h', label: 'Every 2h' },
  { value: 'midnight', label: 'Midnight' },
];

export default function ProfileScreen() {
  const router = useRouter();
  const { signOutSession } = useAuthSession();
  const { pref, setPref, resolved, colors } = useTheme();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const [captain, setCaptain] = useState<DriverProfile | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [syncSchedule, setSyncSchedule] = useState<AutoSyncSchedule>('manual');
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Auth modal for sync when no JWT token is cached
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authPassword, setAuthPassword] = useState('');

  // GPS Diagnostics
  const [gpsStatus, setGpsStatus] = useState('Checking...');
  const [gpsCoords, setGpsCoords] = useState('—');
  const [gpsAccuracy, setGpsAccuracy] = useState('—');

  const refreshDiagnostics = async () => {
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      setGpsStatus(perm.status === 'granted' ? 'Granted (Live)' : `Permission: ${perm.status}`);
      if (perm.status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        setGpsCoords(`${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`);
        setGpsAccuracy(
          pos.coords.accuracy ? `±${Math.round(pos.coords.accuracy)} m` : '—',
        );
      }
    } catch {
      setGpsStatus('Unavailable');
    }
  };

  useEffect(() => {
    getDriver().then(setCaptain);
    getSavedServerUrl().then(setServerUrl);
    getAutoSyncSchedule().then(setSyncSchedule);
    getLastSyncTime().then(setLastSync);
    AsyncStorage.getItem(AUTH_EXPIRES_KEY).then((raw) => {
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed)) setSessionExpiresAt(parsed);
    });
    refreshDiagnostics();
  }, []);

  const performSync = async (password?: string) => {
    setSyncing(true);
    try {
      const saved = await setSavedServerUrl(serverUrl);
      const result = await syncToMediRouteServer(saved, password);
      const [updated, syncTime] = await Promise.all([
        getDriver(),
        getLastSyncTime(),
      ]);
      setCaptain(updated);
      setLastSync(syncTime);
      setAuthModalOpen(false);
      setAuthPassword('');
      Alert.alert(
        'Synced to Superadmin',
        `Captain profile synced! Reports synced: ${result.syncedReports}.`,
      );
    } catch (err: any) {
      if (err?.name === 'AUTH_REQUIRED' || err?.message === 'AUTH_REQUIRED') {
        setAuthModalOpen(true);
      } else {
        Alert.alert('Sync Failed', err?.message || 'Could not reach server.');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleScheduleChange = async (val: AutoSyncSchedule) => {
    setSyncSchedule(val);
    await setAutoSyncSchedule(val);
  };

  const handleSignOut = async () => {
    await signOutSession();
    router.replace('/login');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.title}>Captain Profile</Text>

        <View style={styles.card}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(captain?.fullName || 'C')[0].toUpperCase()}
            </Text>
          </View>
          <Text style={styles.name}>{captain?.fullName || 'Captain'}</Text>
          <Text style={styles.email}>{captain?.email}</Text>
          <View style={styles.badgeRow}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>
                {captain?.vehicleCallSign || 'NO VEHICLE'} ·{' '}
                {captain?.vehicleType || 'ambulance'}
              </Text>
            </View>
          </View>
          <Text style={styles.sessionStatus}>
            Session: Active (Offline)
            {sessionExpiresAt
              ? ` · Valid until ${new Date(sessionExpiresAt).toLocaleDateString()}`
              : ' · 90-day persistent'}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Appearance &amp; Theme</Text>
          <Text style={styles.helper}>
            Active: {resolved === 'dark' ? 'Dark' : 'Light'}
            {pref === 'auto' ? ' (Auto 7 PM–6 AM)' : ''}
          </Text>
          <View style={styles.themeRow}>
            {THEME_OPTIONS.map((opt) => {
              const active = pref === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.schedChip, active && styles.schedChipActive]}
                  onPress={() => setPref(opt.value)}
                >
                  <Text
                    style={[
                      styles.schedText,
                      active && styles.schedTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Superadmin Cloud Sync</Text>
          <Text style={styles.helper}>
            Enter your MediRoute Server URL (https:// or local dev IP) and tap Sync so this Captain and reports appear on the Superadmin dashboard.
          </Text>
          <TextInput
            style={styles.input}
            value={serverUrl}
            onChangeText={setServerUrl}
            placeholder="https://your-mediroute-site.com"
            placeholderTextColor={colors.inkMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable
            style={styles.syncBtn}
            onPress={() => performSync()}
            disabled={syncing}
          >
            {syncing ? (
              <ActivityIndicator color={colors.primaryFg} />
            ) : (
              <>
                <Ionicons name="cloud-upload-outline" size={16} color={colors.primaryFg} />
                <Text style={styles.syncBtnText}>Sync All to Superadmin</Text>
              </>
            )}
          </Pressable>

          <Text style={[styles.label, { marginTop: 6 }]}>Auto-Sync Schedule</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6 }}
          >
            {SYNC_SCHEDULES.map((item) => {
              const active = syncSchedule === item.value;
              return (
                <Pressable
                  key={item.value}
                  style={[styles.schedChip, active && styles.schedChipActive]}
                  onPress={() => handleScheduleChange(item.value)}
                >
                  <Text
                    style={[
                      styles.schedText,
                      active && styles.schedTextActive,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {lastSync && (
            <Text style={styles.lastSyncText}>
              Last synced: {new Date(lastSync).toLocaleString()}
            </Text>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.diagHeader}>
            <Text style={styles.sectionTitle}>GPS Diagnostics</Text>
            <Pressable onPress={refreshDiagnostics}>
              <Text style={styles.refreshLink}>Refresh</Text>
            </Pressable>
          </View>
          <View style={styles.diagRow}>
            <Text style={styles.diagLabel}>Status</Text>
            <Text style={styles.diagVal}>{gpsStatus}</Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={styles.diagLabel}>Coordinates</Text>
            <Text style={styles.diagVal}>{gpsCoords}</Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={styles.diagLabel}>Accuracy</Text>
            <Text style={styles.diagVal}>{gpsAccuracy}</Text>
          </View>
        </View>

        <Pressable style={styles.signOutBtn} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={18} color={colors.danger} />
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </ScrollView>

      <Modal
        visible={authModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAuthModalOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>Captain Authentication Required</Text>
            <Text style={styles.helper}>
              Enter your Captain password to authenticate with the MediRoute server for sync.
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Captain password"
              placeholderTextColor={colors.inkMuted}
              value={authPassword}
              onChangeText={setAuthPassword}
              secureTextEntry
            />
            <View style={styles.modalActions}>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => {
                  setAuthModalOpen(false);
                  setAuthPassword('');
                }}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.confirmBtn}
                onPress={() => performSync(authPassword)}
                disabled={syncing || !authPassword}
              >
                <Text style={styles.syncBtnText}>Authenticate &amp; Sync</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bgApp },
    scroll: { padding: 16, gap: 16 },
    title: { fontSize: 22, fontWeight: '700', color: colors.ink },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 18,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 8,
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { color: colors.primaryFg, fontSize: 22, fontWeight: '700' },
    name: { fontSize: 19, fontWeight: '700', color: colors.ink },
    email: { fontSize: 14, color: colors.inkMuted },
    badgeRow: { flexDirection: 'row', marginTop: 4 },
    badge: {
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
    },
    badgeText: { color: colors.ink, fontWeight: '700', fontSize: 12 },
    sessionStatus: { fontSize: 12, color: colors.success, fontWeight: '600', marginTop: 2 },
    themeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
    sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
    helper: { fontSize: 13, color: colors.inkMuted, lineHeight: 18 },
    label: { fontSize: 13, fontWeight: '600', color: colors.ink },
    input: {
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.ink,
    },
    syncBtn: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 4,
    },
    syncBtnText: { color: colors.primaryFg, fontWeight: '700', fontSize: 14 },
    schedChip: {
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    schedChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    schedText: { fontSize: 12, fontWeight: '600', color: colors.ink },
    schedTextActive: { color: colors.primaryFg },
    lastSyncText: { fontSize: 12, color: colors.inkMuted, marginTop: 2 },
    diagHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    refreshLink: { fontSize: 13, fontWeight: '700', color: colors.ink },
    diagRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 4,
      borderBottomWidth: 1,
      borderBottomColor: colors.bgApp,
    },
    diagLabel: { fontSize: 13, color: colors.inkMuted },
    diagVal: { fontSize: 13, fontWeight: '600', color: colors.ink },
    signOutBtn: {
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
      borderRadius: 999,
      paddingVertical: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    signOutText: { color: colors.danger, fontWeight: '700', fontSize: 15 },
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(10,11,13,0.45)',
      justifyContent: 'center',
      padding: 20,
    },
    modalCard: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: 20,
      gap: 12,
    },
    modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
    cancelBtn: {
      flex: 1,
      borderRadius: 999,
      paddingVertical: 12,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    cancelText: { color: colors.ink, fontWeight: '600', fontSize: 14 },
    confirmBtn: {
      flex: 2,
      borderRadius: 999,
      paddingVertical: 12,
      backgroundColor: colors.primary,
      alignItems: 'center',
    },
  });
