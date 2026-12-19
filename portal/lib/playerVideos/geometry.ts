import type { ContentRect, DrawingShape, NormPoint } from './types';
import { OFFSET_MAX_MS, OFFSET_MIN_MS, OFFSET_STEP_MS } from './types';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Map a pointer position inside the overlay canvas to 0..1 picture coordinates. */
export function normalizePoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): NormPoint {
  const width = rect.width || 1;
  const height = rect.height || 1;
  return {
    x: clamp01((clientX - rect.left) / width),
    y: clamp01((clientY - rect.top) / height),
  };
}

export function denormalizePoint(point: NormPoint, rect: ContentRect): { x: number; y: number } {
  return {
    x: rect.x + clamp01(point.x) * rect.width,
    y: rect.y + clamp01(point.y) * rect.height,
  };
}

/**
 * Exact picture rectangle of an object-contain video inside its element box.
 * Coordinates are relative to the video element's top-left.
 */
export function videoContentRect(
  elementWidth: number,
  elementHeight: number,
  videoWidth: number,
  videoHeight: number,
): ContentRect {
  const boxW = Math.max(0, elementWidth);
  const boxH = Math.max(0, elementHeight);
  if (boxW === 0 || boxH === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  if (!(videoWidth > 0) || !(videoHeight > 0)) {
    return { x: 0, y: 0, width: boxW, height: boxH };
  }
  const scale = Math.min(boxW / videoWidth, boxH / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return {
    x: (boxW - width) / 2,
    y: (boxH - height) / 2,
    width,
    height,
  };
}

/** Interior angle at vertex `b` formed by points a-b-c, in degrees 0..180. */
export function angleDegrees(a: NormPoint, b: NormPoint, c: NormPoint): number {
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const magAb = Math.hypot(abx, aby);
  const magCb = Math.hypot(cbx, cby);
  if (magAb === 0 || magCb === 0) return 0;
  const cos = clamp((abx * cbx + aby * cby) / (magAb * magCb), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

export function formatAngleDegrees(degrees: number): string {
  if (!Number.isFinite(degrees)) return '0°';
  return `${Math.round(degrees)}°`;
}

export function clampOffsetMs(value: number): number {
  const stepped = Math.round(value / OFFSET_STEP_MS) * OFFSET_STEP_MS;
  return clamp(stepped, OFFSET_MIN_MS, OFFSET_MAX_MS);
}

export function circleFromPoints(pts: NormPoint[]): { cx: number; cy: number; r: number } | null {
  if (pts.length < 2) return null;
  const [start, end] = pts;
  return {
    cx: start.x,
    cy: start.y,
    r: Math.hypot(end.x - start.x, end.y - start.y),
  };
}

export function drawingHasEnoughPoints(shape: Pick<DrawingShape, 'tool' | 'pts'>): boolean {
  if (shape.tool === 'angle') return shape.pts.length >= 3;
  if (shape.tool === 'freehand') return shape.pts.length >= 2;
  return shape.pts.length >= 2;
}
