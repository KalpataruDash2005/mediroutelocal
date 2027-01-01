import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDriver } from '@/services/localStore';

const AUTH_ACTIVE_KEY = 'mediroute.standalone.loggedIn';

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    (async () => {
      const [driver, active] = await Promise.all([
        getDriver(),
        AsyncStorage.getItem(AUTH_ACTIVE_KEY),
      ]);
      setLoggedIn(Boolean(driver && active === '1'));
      setReady(true);
    })();
  }, [segments]);

  useEffect(() => {
    if (!ready) return;
    const onLogin = segments[0] === 'login';
    if (!loggedIn && !onLogin) {
      router.replace('/login');
    } else if (loggedIn && onLogin) {
      router.replace('/(tabs)');
    }
  }, [ready, loggedIn, segments, router]);

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f5f6f8' }}>
        <ActivityIndicator size="large" color="#f4722b" />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="login" />
        <Stack.Screen name="(tabs)" />
      </Stack>
    </SafeAreaProvider>
  );
}
