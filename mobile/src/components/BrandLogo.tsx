import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '@/constants/theme';

export function BrandLogo({
  size = 36,
  dark = false,
  showText = true,
}: {
  size?: number;
  dark?: boolean;
  showText?: boolean;
}) {
  return (
    <View style={styles.row}>
      <View
        style={[
          styles.badge,
          {
            width: size,
            height: size,
            borderRadius: size * 0.28,
            backgroundColor: dark ? COLORS.card : COLORS.ink,
          },
        ]}
      >
        <Ionicons
          name="navigate"
          size={size * 0.56}
          color={dark ? COLORS.ink : COLORS.accent}
        />
      </View>
      {showText && (
        <Text
          style={[
            styles.title,
            { color: dark ? '#ffffff' : COLORS.ink, fontSize: size * 0.55 },
          ]}
        >
          MediRoute
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontWeight: '700',
    letterSpacing: -0.4,
  },
});
