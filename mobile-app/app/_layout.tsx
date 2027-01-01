import React, { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthSessionProvider, useAuthSession } from '@/context/AuthSessionContext';
import { ThemeProvider, useTheme } from '@/context/ThemeContext';

function RootNavigator() {
  const { ready, loggedIn } = useAuthSession();
  const segments = useSegments();
  const router = useRouter();
  const { resolved, colors } = useTheme();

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
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.bgApp,
        }}
      >
        <StatusBar style={resolved === 'dark' ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={colors.ink} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style={resolved === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="login" />
        <Stack.Screen name="(tabs)" />
      </Stack>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <AuthSessionProvider>
        <RootNavigator />
      </AuthSessionProvider>
    </ThemeProvider>
  );
}
