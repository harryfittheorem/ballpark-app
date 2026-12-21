import { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useOwnerPalette } from '@/theme/ownerTheme';

export interface SignaturePoint {
  x: number;
  y: number;
}

export function pathFromPoints(points: SignaturePoint[]): string {
  if (!points.length) return '';
  if (points.length === 1) {
    const point = points[0];
    return `M ${point.x.toFixed(1)} ${point.y.toFixed(1)} l 0.1 0.1`;
  }
  const [first, ...rest] = points;
  let path = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let index = 0; index < rest.length; index += 1) {
    const current = rest[index];
    const next = rest[index + 1];
    if (!next) {
      path += ` L ${current.x.toFixed(1)} ${current.y.toFixed(1)}`;
      break;
    }
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    path += ` Q ${current.x.toFixed(1)} ${current.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  return path;
}

export function signatureViewBox(paths: string[], fallbackWidth = 320, fallbackHeight = 140): string {
  const numbers = paths.join(' ').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (numbers.length < 2) return `0 0 ${fallbackWidth} ${fallbackHeight}`;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    const x = numbers[index];
    const y = numbers[index + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return `0 0 ${fallbackWidth} ${fallbackHeight}`;
  const pad = 8;
  const width = Math.max(24, maxX - minX + pad * 2);
  const height = Math.max(16, maxY - minY + pad * 2);
  return `${(minX - pad).toFixed(1)} ${(minY - pad).toFixed(1)} ${width.toFixed(1)} ${height.toFixed(1)}`;
}

function pointFromEvent(
  event: GestureResponderEvent,
  origin: { x: number; y: number },
): SignaturePoint {
  const native = event.nativeEvent;
  if (Number.isFinite(native.locationX) && Number.isFinite(native.locationY)) {
    return { x: native.locationX, y: native.locationY };
  }
  return {
    x: (native.pageX ?? 0) - origin.x,
    y: (native.pageY ?? 0) - origin.y,
  };
}

export function SignaturePreview({ paths, width = 72, height = 36 }: { paths: string[]; width?: number; height?: number }) {
  const palette = useOwnerPalette();
  if (!paths.length) return null;
  return (
    <Svg width={width} height={height} viewBox={signatureViewBox(paths)} preserveAspectRatio="xMidYMid meet">
      {paths.map((d, index) => (
        <Path key={`preview-${index}-${d.length}`} d={d} stroke={palette.ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

export function SignaturePad({
  paths,
  onChange,
  onDrawingChange,
}: {
  paths: string[];
  onChange: (paths: string[]) => void;
  onDrawingChange?: (drawing: boolean) => void;
}) {
  const palette = useOwnerPalette();
  const current = useRef<SignaturePoint[]>([]);
  const origin = useRef({ x: 0, y: 0 });
  const padRef = useRef<View>(null);
  const [live, setLive] = useState('');
  const [size, setSize] = useState({ width: 320, height: 140 });
  const pathsRef = useRef(paths);
  pathsRef.current = paths;
  const drawingRef = useRef(onDrawingChange);
  drawingRef.current = onDrawingChange;

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (event) => {
      drawingRef.current?.(true);
      padRef.current?.measureInWindow((x, y) => {
        origin.current = { x, y };
      });
      const point = pointFromEvent(event, origin.current);
      current.current = [point];
      setLive(pathFromPoints(current.current));
    },
    onPanResponderMove: (event) => {
      const point = pointFromEvent(event, origin.current);
      const last = current.current[current.current.length - 1];
      if (last && Math.abs(last.x - point.x) < 0.4 && Math.abs(last.y - point.y) < 0.4) return;
      current.current = [...current.current, point];
      setLive(pathFromPoints(current.current));
    },
    onPanResponderRelease: () => {
      const next = pathFromPoints(current.current);
      current.current = [];
      setLive('');
      drawingRef.current?.(false);
      if (next) onChange([...pathsRef.current, next]);
    },
    onPanResponderTerminate: () => {
      const next = pathFromPoints(current.current);
      current.current = [];
      setLive('');
      drawingRef.current?.(false);
      if (next) onChange([...pathsRef.current, next]);
    },
  }), [onChange]);

  const drawn = live ? [...paths, live] : paths;

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) setSize({ width, height });
  };

  return (
    <View
      ref={padRef}
      testID="waiver-sign"
      accessibilityLabel="Signature pad"
      onLayout={onLayout}
      collapsable={false}
      style={[
        styles.pad,
        { borderColor: palette.hairline, backgroundColor: palette.canvas },
        Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none' } as object) : null,
      ]}
      {...responder.panHandlers}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width={size.width} height={size.height}>
          {drawn.map((d, index) => (
            <Path key={`pad-${index}-${d.length}`} d={d} stroke={palette.ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </Svg>
      </View>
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
