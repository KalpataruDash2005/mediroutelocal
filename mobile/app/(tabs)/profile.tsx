import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import {
  getDriver,
  getSavedServerUrl,
  setSavedServerUrl,
  syncToMediRouteServer,
  type DriverProfile,
} from '@/services/localStore';

const AUTH_ACTIVE_KEY = 'mediroute.standalone.loggedIn';

export default function ProfileScreen() {
  const router = useRouter();
  const [driver, setDriver] = useState<DriverProfile | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    getDriver().then(setDriver);
    getSavedServerUrl().then(setServerUrl);
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const saved = await setSavedServerUrl(serverUrl);
      const result = await syncToMediRouteServer(saved);
      const updated = await getDriver();
      setDriver(updated);
      Alert.alert(
        'Synced to Superadmin',
        `Driver profile synced! Reports synced: ${result.syncedReports}.`,
      );
    } catch (err: any) {
      Alert.alert('Sync Failed', err?.message || 'Could not reach server.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSignOut = async () => {
    await AsyncStorage.removeItem(AUTH_ACTIVE_KEY);
    router.replace('/login');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.title}>Driver Profile</Text>

        <View style={styles.card}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(driver?.fullName || 'D')[0].toUpperCase()}
            </Text>
          </View>
          <Text style={styles.name}>{driver?.fullName || 'Driver'}</Text>
          <Text style={styles.email}>{driver?.email}</Text>
          <View style={styles.badgeRow}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>
                {driver?.vehicleCallSign || 'NO VEHICLE'} ·{' '}
                {driver?.vehicleType || 'ambulance'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Superadmin Cloud Sync (Optional)</Text>
          <Text style={styles.helper}>
            When you host your MediRoute website/Superadmin later, enter its URL here and tap Sync so this driver and trips appear on your laptop Superadmin dashboard.
          </Text>
          <TextInput
            style={styles.input}
            value={serverUrl}
            onChangeText={setServerUrl}
            placeholder="https://your-mediroute-site.com"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable
            style={styles.syncBtn}
            onPress={handleSync}
            disabled={syncing}
          >
            {syncing ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Ionicons name="cloud-upload-outline" size={16} color="#fff" />
                <Text style={styles.syncBtnText}>Sync Data to Superadmin</Text>
              </>
            )}
          </Pressable>
        </View>

        <Pressable style={styles.signOutBtn} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={18} color="#ef4444" />
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f8' },
  scroll: { padding: 16, gap: 16 },
  title: { fontSize: 22, fontWeight: '700', color: '#0a0b0d' },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    gap: 8,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#0a0b0d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 22, fontWeight: '700' },
  name: { fontSize: 19, fontWeight: '700', color: '#0a0b0d' },
  email: { fontSize: 14, color: '#6b7280' },
  badgeRow: { flexDirection: 'row', marginTop: 4 },
  badge: {
    backgroundColor: '#fff3ec',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  badgeText: { color: '#f4722b', fontWeight: '700', fontSize: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0a0b0d' },
  helper: { fontSize: 13, color: '#6b7280', lineHeight: 18 },
  input: {
    backgroundColor: '#f5f6f8',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  syncBtn: {
    backgroundColor: '#0a0b0d',
    borderRadius: 999,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  syncBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  signOutBtn: {
    backgroundColor: '#fef2f2',
    borderRadius: 999,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  signOutText: { color: '#ef4444', fontWeight: '700', fontSize: 15 },
});
