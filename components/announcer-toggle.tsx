import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export function AnnouncerMicIcon({
  enabled,
  color,
  size = 15,
}: {
  enabled: boolean;
  color: string;
  size?: number;
}) {
  if (Platform.OS === 'web') {
    if (enabled) {
      return React.createElement(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: color,
          strokeWidth: 2.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block', flexShrink: 0 },
        },
        React.createElement('path', { d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }),
        React.createElement('path', { d: 'M19 10v2a7 7 0 0 1-14 0v-2' }),
        React.createElement('line', { x1: 12, y1: 19, x2: 12, y2: 22 }),
        React.createElement('line', { x1: 8, y1: 22, x2: 16, y2: 22 })
      );
    }
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth: 2.2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      },
      React.createElement('line', { x1: 2, y1: 2, x2: 22, y2: 22 }),
      React.createElement('path', { d: 'M18.89 13.23A7.12 7.12 0 0 0 19 12v-2' }),
      React.createElement('path', { d: 'M5 10v2a7 7 0 0 0 12 5' }),
      React.createElement('path', { d: 'M15 9.34V5a3 3 0 0 0-5.68-1.33' }),
      React.createElement('path', { d: 'M9 9v3a3 3 0 0 0 5.12 2.12' }),
      React.createElement('line', { x1: 12, y1: 19, x2: 12, y2: 22 }),
      React.createElement('line', { x1: 8, y1: 22, x2: 16, y2: 22 })
    );
  }

  return (
    <MaterialIcons
      name={enabled ? 'mic' : 'mic-off'}
      size={size}
      color={color}
    />
  );
}

interface AnnouncerToggleProps {
  enabled: boolean;
  onToggle: () => void;
  onColoredBackground?: boolean;
  compact?: boolean;
  accent?: 'blue' | 'green';
  label?: string;
}

export function AnnouncerToggle({
  enabled,
  onToggle,
  onColoredBackground = false,
  compact = false,
  accent = 'blue',
  label,
}: AnnouncerToggleProps) {
  const activeColor = accent === 'green' ? '#15803d' : '#1d4ed8';
  const iconColor = onColoredBackground ? '#ffffff' : enabled ? activeColor : '#64748b';
  const textLabel = label ?? (compact ? (enabled ? 'Voice' : 'Voice') : enabled ? 'Voice On' : 'Voice Off');

  return (
    <TouchableOpacity
      style={[
        styles.pill,
        compact && styles.pillCompact,
        onColoredBackground
          ? enabled
            ? styles.pillOnColorEnabled
            : styles.pillOnColorMuted
          : enabled
            ? accent === 'green'
              ? styles.pillEnabledGreen
              : styles.pillEnabledBlue
            : styles.pillMuted,
      ]}
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled }}
      accessibilityLabel={enabled ? 'Turn voice announcer off' : 'Turn voice announcer on'}
      activeOpacity={0.75}
    >
      <View style={styles.iconWrap}>
        <AnnouncerMicIcon enabled={enabled} color={iconColor} size={compact ? 14 : 15} />
      </View>
      <Text
        style={[
          styles.text,
          compact && styles.textCompact,
          onColoredBackground
            ? styles.textOnColor
            : enabled
              ? { color: activeColor }
              : styles.textMuted,
        ]}
        numberOfLines={1}
      >
        {textLabel}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1,
  },
  pillCompact: {
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 16,
    gap: 4,
  },
  pillEnabledBlue: {
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
  },
  pillEnabledGreen: {
    backgroundColor: '#f0fdf4',
    borderColor: '#86efac',
  },
  pillMuted: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  pillOnColorEnabled: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderColor: 'rgba(255, 255, 255, 0.55)',
  },
  pillOnColorMuted: {
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
  },
  textCompact: {
    fontSize: 11,
  },
  textMuted: {
    color: '#64748b',
  },
  textOnColor: {
    color: '#ffffff',
  },
});
