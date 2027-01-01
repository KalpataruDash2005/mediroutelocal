import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '@/constants/theme';

export function BrandLogo({
  size = 40,
  dark = false,
  showText = true,
  subtitle,
}: {
  size?: number;
  dark?: boolean;
  showText?: boolean;
  subtitle?: string;
}) {
  return (
    <View style={styles.row}>
      <Image
        source={require('../../assets/icon.png')}
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.24,
        }}
        resizeMode="contain"
        accessibilityLabel="MediRoute Logo"
      />
      {showText && (
        <View>
          <Text
            style={[
              styles.title,
              { color: dark ? '#ffffff' : COLORS.ink, fontSize: size * 0.5 },
            ]}
          >
            MediRoute Captain
          </Text>
          {subtitle ? (
            <Text
              style={[
                styles.subtitle,
                { color: dark ? 'rgba(255,255,255,0.72)' : COLORS.inkMuted },
              ]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
});
