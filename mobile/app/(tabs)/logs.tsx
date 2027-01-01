import React, { useCallback, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import {
  getFuelLogs,
  getMaintenanceLogs,
  getTrips,
  saveFuelLogs,
  saveMaintenanceLogs,
  type FuelEntry,
  type LocalTrip,
  type MaintenanceEntry,
} from '@/services/localStore';

export default function LogsScreen() {
  const [tab, setTab] = useState<'trips' | 'fuel' | 'service'>('trips');
  const [trips, setTrips] = useState<LocalTrip[]>([]);
  const [fuel, setFuel] = useState<FuelEntry[]>([]);
  const [service, setService] = useState<MaintenanceEntry[]>([]);

  const [liters, setLiters] = useState('');
  const [cost, setCost] = useState('');
  const [svcTitle, setSvcTitle] = useState('');

  const loadAll = useCallback(() => {
    getTrips().then(setTrips);
    getFuelLogs().then(setFuel);
    getMaintenanceLogs().then(setService);
  }, []);

  useFocusEffect(loadAll);

  const addFuel = async () => {
    if (!liters.trim()) return;
    const item: FuelEntry = {
      id: `fuel-${Date.now()}`,
      liters: liters.trim(),
      cost: cost.trim() || '—',
      odometer: '—',
      createdAt: new Date().toLocaleDateString(),
    };
    const next = [item, ...fuel];
    setFuel(next);
    await saveFuelLogs(next);
    setLiters('');
    setCost('');
  };

  const addService = async () => {
    if (!svcTitle.trim()) return;
    const item: MaintenanceEntry = {
      id: `svc-${Date.now()}`,
      title: svcTitle.trim(),
      notes: 'Logged on mobile',
      createdAt: new Date().toLocaleDateString(),
    };
    const next = [item, ...service];
    setService(next);
    await saveMaintenanceLogs(next);
    setSvcTitle('');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Trips &amp; Vehicle Logs</Text>
        <View style={styles.tabs}>
          {(['trips', 'fuel', 'service'] as const).map((t) => (
            <Pressable
              key={t}
              style={[styles.tab, tab === t && styles.tabActive]}
              onPress={() => setTab(t)}
            >
              <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
                {t === 'trips' ? 'Trips' : t === 'fuel' ? 'Fuel' : 'Service'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {tab === 'trips' && (
        <FlatList
          data={trips}
          keyExtractor={(i) => i.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{item.destinationName}</Text>
              <Text style={styles.cardSub}>
                {item.distanceKm.toFixed(1)} km ·{' '}
                {Math.max(1, Math.round(item.durationSeconds / 60))} min ·{' '}
                {item.status}
              </Text>
            </View>
          )}
          ListEmptyComponent={
            <Text style={styles.empty}>No trips recorded yet.</Text>
          }
        />
      )}

      {tab === 'fuel' && (
        <View style={{ flex: 1 }}>
          <View style={styles.formBox}>
            <TextInput
              style={styles.input}
              placeholder="Fuel Liters (e.g. 25)"
              value={liters}
              onChangeText={setLiters}
              keyboardType="numeric"
            />
            <TextInput
              style={styles.input}
              placeholder="Total Cost (e.g. 2400)"
              value={cost}
              onChangeText={setCost}
              keyboardType="numeric"
            />
            <Pressable style={styles.addBtn} onPress={addFuel}>
              <Text style={styles.addBtnText}>Add Fuel Entry</Text>
            </Pressable>
          </View>
          <FlatList
            data={fuel}
            keyExtractor={(i) => i.id}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{item.liters} L</Text>
                <Text style={styles.cardSub}>
                  Cost: {item.cost} · {item.createdAt}
                </Text>
              </View>
            )}
          />
        </View>
      )}

      {tab === 'service' && (
        <View style={{ flex: 1 }}>
          <View style={styles.formBox}>
            <TextInput
              style={styles.input}
              placeholder="Service item (e.g. Oil Change, Brake Check)"
              value={svcTitle}
              onChangeText={setSvcTitle}
            />
            <Pressable style={styles.addBtn} onPress={addService}>
              <Text style={styles.addBtnText}>Log Service</Text>
            </Pressable>
          </View>
          <FlatList
            data={service}
            keyExtractor={(i) => i.id}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{item.title}</Text>
                <Text style={styles.cardSub}>{item.createdAt}</Text>
              </View>
            )}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f8' },
  header: {
    padding: 16,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
    gap: 10,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#0a0b0d' },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#f5f6f8',
    borderRadius: 12,
    padding: 4,
  },
  tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
  tabActive: { backgroundColor: '#ffffff' },
  tabText: { fontWeight: '600', color: '#6b7280', fontSize: 13 },
  tabTextActive: { color: '#0a0b0d' },
  list: { padding: 16, gap: 10 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    gap: 4,
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0a0b0d' },
  cardSub: { fontSize: 13, color: '#6b7280' },
  empty: { textAlign: 'center', color: '#6b7280', marginTop: 30 },
  formBox: { padding: 16, paddingBottom: 4, gap: 8 },
  input: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  addBtn: {
    backgroundColor: '#0a0b0d',
    borderRadius: 999,
    paddingVertical: 12,
    alignItems: 'center',
  },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});
