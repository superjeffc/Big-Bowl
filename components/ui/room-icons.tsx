import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import React from 'react';
import { Platform } from 'react-native';

interface IconProps {
  size?: number;
  color: string;
}

export function QrCodeIcon({ size = 14, color }: IconProps) {
  if (Platform.OS === 'web') {
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth: 2.1,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      },
      React.createElement('rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }),
      React.createElement('rect', { x: 14, y: 3, width: 7, height: 7, rx: 1 }),
      React.createElement('rect', { x: 3, y: 14, width: 7, height: 7, rx: 1 }),
      React.createElement('path', { d: 'M14 14h3v3h-3z' }),
      React.createElement('path', { d: 'M20 14v3' }),
      React.createElement('path', { d: 'M14 20h3' }),
      React.createElement('path', { d: 'M20 20h1' })
    );
  }

  return <MaterialIcons name="qr-code-2" size={size} color={color} />;
}

export function TvScreenIcon({ size = 16, color }: IconProps) {
  if (Platform.OS === 'web') {
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth: 2.1,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      },
      React.createElement('rect', { x: 2, y: 4, width: 20, height: 13, rx: 2 }),
      React.createElement('line', { x1: 8, y1: 21, x2: 16, y2: 21 }),
      React.createElement('line', { x1: 12, y1: 17, x2: 12, y2: 21 })
    );
  }

  return <MaterialIcons name="tv" size={size} color={color} />;
}

export function CopyLinkIcon({ size = 13, color }: IconProps) {
  if (Platform.OS === 'web') {
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth: 2.1,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      },
      React.createElement('rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }),
      React.createElement('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' })
    );
  }

  return <MaterialIcons name="content-copy" size={size} color={color} />;
}

export function CheckIcon({ size = 13, color }: IconProps) {
  if (Platform.OS === 'web') {
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth: 2.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      },
      React.createElement('polyline', { points: '20 6 9 17 4 12' })
    );
  }

  return <MaterialIcons name="check" size={size} color={color} />;
}

export function ExpandIcon({ size = 13, color }: IconProps) {
  if (Platform.OS === 'web') {
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: color,
        strokeWidth: 2.1,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      },
      React.createElement('polyline', { points: '15 3 21 3 21 9' }),
      React.createElement('polyline', { points: '9 21 3 21 3 15' }),
      React.createElement('line', { x1: 21, y1: 3, x2: 14, y2: 10 }),
      React.createElement('line', { x1: 3, y1: 21, x2: 10, y2: 14 })
    );
  }

  return <MaterialIcons name="open-in-full" size={size} color={color} />;
}
