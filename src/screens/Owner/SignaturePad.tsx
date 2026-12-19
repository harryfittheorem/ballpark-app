import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useOwnerPalette } from '@/theme/ownerTheme';

function pathFromPoints(points: { x: number; y: number }[]): string {
  if (!points.length) return '';
  const [first, ...rest] = points;
  return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} ${rest.map((point) => `L ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')}`;
}

export function SignaturePreview({ paths, width = 72, height = 36 }: { paths: string[]; width?: number; height?: number }) {
  const palette = useOwnerPalette();
  if (!paths.length) return null;
  return (
    <Svg width={width} height={height}>
      {paths.map((d, index) => (
        <Path key={`${index}-${d.slice(0, 12)}`} d={d} stroke={palette.ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

export function SignaturePad({
  paths,
  onChange,
}: {
  paths: string[];
  onChange: (paths: string[]) => void;
}) {
  const palette = useOwnerPalette();
  const current = useRef<{ x: number; y: number }[]>([]);
  const [live, setLive] = useState('');
  const pathsRef = useRef(paths);
  pathsRef.current = paths;

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => {
      const point = { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY };
      current.current = [point];
      setLive(pathFromPoints(current.current));
    },
    onPanResponderMove: (event) => {
      current.current = [...current.current, { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY }];
      setLive(pathFromPoints(current.current));
    },
    onPanResponderRelease: () => {
      const next = pathFromPoints(current.current);
      current.current = [];
      setLive('');
      if (next) onChange([...pathsRef.current, next]);
    },
  }), [onChange]);

  const drawn = live ? [...paths, live] : paths;

  return (
    <View
      testID="waiver-sign"
      accessibilityLabel="Signature pad"
      style={[styles.pad, { borderColor: palette.hairline, backgroundColor: palette.canvas }]}
      {...responder.panHandlers}
    >
      <Svg width="100%" height="140">
        {drawn.map((d, index) => (
          <Path key={`${index}-${d.slice(0, 12)}`} d={d} stroke={palette.ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: {
    height: 140,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginVertical: 12,
  },
});
