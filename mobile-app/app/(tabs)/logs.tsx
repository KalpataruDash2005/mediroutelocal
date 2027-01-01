import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import {
  getFuelLogs,
  getMaintenanceLogs,
  getTrips,
  saveFuelLogs,
  saveMaintenanceLogs,
  type FuelEntry,
  type LocalTrip,
  type MaintenanceCategory,
  type MaintenanceEntry,
} from '@/services/localStore';

const SERVICE_CATEGORIES: MaintenanceCategory[] = [
  'Routine Service',
  'Oil & Filter',
  'Tires & Brakes',
  'Oxygen & Medical Gear',
  'Other',
];

export default function LogsScreen() {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [tab, setTab] = useState<'trips' | 'fuel' | 'service'>('trips');
  const [trips, setTrips] = useState<LocalTrip[]>([]);
  const [fuel, setFuel] = useState<FuelEntry[]>([]);
  const [service, setService] = useState<MaintenanceEntry[]>([]);

  // Fuel inputs
  const [liters, setLiters] = useState('');
  const [fuelCost, setFuelCost] = useState('');
  const [odometer, setOdometer] = useState('');

  // Maintenance inputs
  const [serviceType, setServiceType] = useState<MaintenanceCategory>('Routine Service');
  const [svcCost, setSvcCost] = useState('');
  const [svcNotes, setSvcNotes] = useState('');

  const loadAll = useCallback(() => {
    getTrips().then(setTrips);
    getFuelLogs().then(setFuel);
    getMaintenanceLogs().then(setService);
  }, []);

  useFocusEffect(loadAll);

  const activeTrip = useMemo(
    () => trips.find((t) => t.status === 'active') ?? null,
    [trips],
  );

  const kpis = useMemo(() => {
    const totalKm = trips.reduce((acc, t) => acc + (t.distanceKm || 0), 0);
    const totalFuelCost = fuel.reduce((acc, f) => acc + (parseFloat(f.cost) || 0), 0);
    return {
      tripCount: trips.length,
      totalKm: totalKm.toFixed(1),
      totalFuelCost: Math.round(totalFuelCost),
      serviceCount: service.length,
    };
  }, [trips, fuel, service]);

  const addFuel = async () => {
    if (!liters.trim()) return;
    const item: FuelEntry = {
      id: `fuel-${Date.now()}`,
      liters: liters.trim(),
      cost: fuelCost.trim() || '0',
      odometer: odometer.trim() || '—',
      createdAt: new Date().toLocaleDateString(),
    };
    const next = [item, ...fuel];
    setFuel(next);
    await saveFuelLogs(next);
    setLiters('');
    setFuelCost('');
    setOdometer('');
  };

  const addService = async () => {
    const item: MaintenanceEntry = {
      id: `svc-${Date.now()}`,
      title: serviceType,
      serviceType,
      cost: svcCost.trim() || '0',
      notes: svcNotes.trim() || 'Logged by Captain',
      createdAt: new Date().toLocaleDateString(),
    };
    const next = [item, ...service];
    setService(next);
    await saveMaintenanceLogs(next);
    setSvcCost('');
    setSvcNotes('');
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
                {t === 'trips' ? 'Trips & KPIs' : t === 'fuel' ? 'Fuel Log' : 'Service'}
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
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 6 }}>
              {activeTrip && (
                <View style={styles.activeCard}>
                  <View style={styles.activeBadgeRow}>
                    <View style={styles.liveDot} />
                    <Text style={styles.activeBadgeText}>ACTIVE TRIP</Text>
                  </View>
                  <Text style={styles.activeTitle}>{activeTrip.destinationName}</Text>
                  <Text
                    style={[
                      styles.activeSub,
                      {
                        color: isDark
                          ? 'rgba(10,11,13,0.75)'
                          : 'rgba(255,255,255,0.8)',
                      },
                    ]}
                  >
                    {activeTrip.distanceKm.toFixed(1)} km ·{' '}
                    {Math.max(1, Math.round(activeTrip.durationSeconds / 60))} min ETA
                  </Text>
                </View>
              )}

              <View style={styles.kpiGrid}>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiValue}>{kpis.tripCount}</Text>
                  <Text style={styles.kpiLabel}>Total Trips</Text>
                </View>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiValue}>{kpis.totalKm} km</Text>
                  <Text style={styles.kpiLabel}>Distance</Text>
                </View>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiValue}>₹{kpis.totalFuelCost}</Text>
                  <Text style={styles.kpiLabel}>Fuel Spend</Text>
                </View>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiValue}>{kpis.serviceCount}</Text>
                  <Text style={styles.kpiLabel}>Services</Text>
                </View>
              </View>
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.cardRow}>
                <Text style={styles.cardTitle}>{item.destinationName}</Text>
                <View
                  style={[
                    styles.statusPill,
                    item.status === 'active'
                      ? { backgroundColor: colors.successSoft }
                      : { backgroundColor: colors.bgApp },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusText,
                      item.status === 'active' && { color: colors.success },
                    ]}
                  >
                    {item.status.toUpperCase()}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardSub}>
                {item.distanceKm.toFixed(1)} km ·{' '}
                {Math.max(1, Math.round(item.durationSeconds / 60))} min ·{' '}
                {new Date(item.startedAt).toLocaleString()}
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
            <View style={styles.rowInputs}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Liters (e.g. 24.5)"
                placeholderTextColor={colors.inkMuted}
                value={liters}
                onChangeText={setLiters}
                keyboardType="numeric"
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Cost ₹ (e.g. 2350)"
                placeholderTextColor={colors.inkMuted}
                value={fuelCost}
                onChangeText={setFuelCost}
                keyboardType="numeric"
              />
            </View>
            <TextInput
              style={styles.input}
              placeholder="Odometer km (e.g. 42180)"
              placeholderTextColor={colors.inkMuted}
              value={odometer}
              onChangeText={setOdometer}
              keyboardType="numeric"
            />
            <Pressable style={styles.addBtn} onPress={addFuel}>
              <Ionicons name="add-circle-outline" size={16} color={colors.primaryFg} />
              <Text style={styles.addBtnText}>Save Fuel Record</Text>
            </Pressable>
          </View>
          <FlatList
            data={fuel}
            keyExtractor={(i) => i.id}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>
                  {item.liters} L · ₹{item.cost}
                </Text>
                <Text style={styles.cardSub}>
                  Odometer: {item.odometer} km · {item.createdAt}
                </Text>
              </View>
            )}
            ListEmptyComponent={
              <Text style={styles.empty}>No fuel entries logged yet.</Text>
            }
          />
        </View>
      )}

      {tab === 'service' && (
        <View style={{ flex: 1 }}>
          <View style={styles.formBox}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
            >
              {SERVICE_CATEGORIES.map((cat) => {
                const active = serviceType === cat;
                return (
                  <Pressable
                    key={cat}
                    style={[styles.catChip, active && styles.catChipActive]}
                    onPress={() => setServiceType(cat)}
                  >
                    <Text style={[styles.catText, active && styles.catTextActive]}>
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <TextInput
              style={styles.input}
              placeholder="Service Cost ₹ (optional)"
              placeholderTextColor={colors.inkMuted}
              value={svcCost}
              onChangeText={setSvcCost}
              keyboardType="numeric"
            />
            <TextInput
              style={styles.input}
              placeholder="Notes (e.g. Oxygen cylinder pressure checked)"
              placeholderTextColor={colors.inkMuted}
              value={svcNotes}
              onChangeText={setSvcNotes}
            />
            <Pressable style={styles.addBtn} onPress={addService}>
              <Ionicons name="construct-outline" size={16} color={colors.primaryFg} />
              <Text style={styles.addBtnText}>Save Maintenance Record</Text>
            </Pressable>
          </View>
          <FlatList
            data={service}
            keyExtractor={(i) => i.id}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <View style={styles.card}>
                <View style={styles.cardRow}>
                  <Text style={styles.cardTitle}>
                    {item.serviceType || item.title}
                  </Text>
                  {item.cost && item.cost !== '0' ? (
                    <Text style={styles.costTag}>₹{item.cost}</Text>
                  ) : null}
                </View>
                <Text style={styles.cardSub}>
                  {item.notes} · {item.createdAt}
                </Text>
              </View>
            )}
            ListEmptyComponent={
              <Text style={styles.empty}>No maintenance records logged yet.</Text>
            }
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bgApp },
    header: {
      padding: 16,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 10,
    },
    title: { fontSize: 22, fontWeight: '700', color: colors.ink },
    tabs: {
      flexDirection: 'row',
      backgroundColor: colors.bgApp,
      borderRadius: 12,
      padding: 4,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
    tabActive: { backgroundColor: colors.primary },
    tabText: { fontWeight: '600', color: colors.inkMuted, fontSize: 13 },
    tabTextActive: { color: colors.primaryFg },
    list: { padding: 16, gap: 10 },
    activeCard: {
      backgroundColor: colors.ink,
      borderRadius: 16,
      padding: 16,
      gap: 4,
    },
    activeBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
    activeBadgeText: {
      color: colors.primaryFg,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.6,
    },
    activeTitle: { color: colors.primaryFg, fontSize: 17, fontWeight: '700', marginTop: 2 },
    activeSub: { fontSize: 13 },
    kpiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    kpiBox: {
      width: '48.5%',
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    kpiValue: { fontSize: 18, fontWeight: '700', color: colors.ink },
    kpiLabel: { fontSize: 12, color: colors.inkMuted, marginTop: 2 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 4,
    },
    cardRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    cardTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, flex: 1 },
    cardSub: { fontSize: 13, color: colors.inkMuted },
    statusPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    statusText: { fontSize: 10, fontWeight: '700', color: colors.inkMuted },
    costTag: { fontSize: 13, fontWeight: '700', color: colors.ink },
    empty: { textAlign: 'center', color: colors.inkMuted, marginTop: 30 },
    formBox: { padding: 16, paddingBottom: 4, gap: 8 },
    rowInputs: { flexDirection: 'row', gap: 8 },
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.ink,
    },
    catChip: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    catChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    catText: { fontSize: 12, fontWeight: '600', color: colors.ink },
    catTextActive: { color: colors.primaryFg },
    addBtn: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    addBtnText: { color: colors.primaryFg, fontWeight: '700', fontSize: 14 },
  });
