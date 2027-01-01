import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BUILTIN_HOSPITALS } from '@/data/hospitals';

export default function HospitalsScreen() {
  const router = useRouter();
  const [query, setQuery] = useState('');

  const filtered = useMemo(
    () =>
      BUILTIN_HOSPITALS.filter(
        (h) =>
          h.name.toLowerCase().includes(query.trim().toLowerCase()) ||
          h.city.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [query],
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Hospitals</Text>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={18} color="#6b7280" />
          <TextInput
            style={styles.searchInput}
            placeholder="Search hospital or city..."
            value={query}
            onChangeText={setQuery}
          />
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <View style={styles.row}>
              <View style={styles.iconBox}>
                <Ionicons name="medkit" size={18} color="#ef4444" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.city}>{item.city}</Text>
              </View>
            </View>
            <Pressable
              style={styles.navBtn}
              onPress={() =>
                router.push({
                  pathname: '/(tabs)',
                  params: { hospitalId: item.id },
                })
              }
            >
              <Ionicons name="navigate" size={15} color="#fff" />
              <Text style={styles.navBtnText}>Navigate Here</Text>
            </Pressable>
          </View>
        )}
      />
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
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#f5f6f8',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  searchInput: { flex: 1, fontSize: 15, color: '#0a0b0d' },
  list: { padding: 16, gap: 12 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    gap: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#fef2f2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 15, fontWeight: '700', color: '#0a0b0d' },
  city: { fontSize: 13, color: '#6b7280', marginTop: 2 },
  navBtn: {
    backgroundColor: '#0a0b0d',
    borderRadius: 999,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  navBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
});
