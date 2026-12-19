import {
  CAMERA_ANGLES,
  DRAWING_COLORS,
  DRAWING_SIDES,
  DRAWING_TOOLS,
  PLAYER_VIDEO_TAGS,
  type CameraAngle,
  type DrawingShape,
  type DrawingSide,
  type DrawingTool,
  type PlayerVideoTag,
} from './types';
import { clamp01, clampOffsetMs } from './geometry';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_RE = /^#([0-9a-f]{6})$/i;

export class PlayerVideoError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function requireValue(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new PlayerVideoError(message, status);
}

export function parseUuid(value: unknown, label = 'id'): string {
  requireValue(typeof value === 'string' && UUID_RE.test(value), `${label} is not valid.`);
  return value;
}

export function parseTitle(value: unknown): string {
  requireValue(typeof value === 'string', 'Title must be text.');
  const title = value.trim();
  requireValue(title.length > 0, 'Title is required.');
  requireValue(title.length <= 160, 'Title is too long.');
  return title;
}

export function parseOptionalText(value: unknown, max = 2000): string | null {
  if (value === undefined || value === null || value === '') return null;
  requireValue(typeof value === 'string', 'Notes must be text.');
  requireValue(value.length <= max, 'Notes are too long.');
  return value.trim() || null;
}

export function parseTag(value: unknown, fallback: PlayerVideoTag = 'swing_check'): PlayerVideoTag {
  if (value === undefined || value === null || value === '') return fallback;
  requireValue(typeof value === 'string' && (PLAYER_VIDEO_TAGS as readonly string[]).includes(value), 'Tag is not valid.');
  return value as PlayerVideoTag;
}

export function parseCameraAngle(value: unknown, fallback: CameraAngle = 'side_view'): CameraAngle {
  if (value === undefined || value === null || value === '') return fallback;
  requireValue(typeof value === 'string' && (CAMERA_ANGLES as readonly string[]).includes(value), 'Camera angle is not valid.');
  return value as CameraAngle;
}

export function parseRecordedAt(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 'Recorded date must be YYYY-MM-DD.');
  return value;
}

export function parseSide(value: unknown, fallback: DrawingSide = 'both'): DrawingSide {
  if (value === undefined || value === null || value === '') return fallback;
  requireValue(typeof value === 'string' && (DRAWING_SIDES as readonly string[]).includes(value), 'Side is not valid.');
  return value as DrawingSide;
}

function parsePoint(value: unknown): { x: number; y: number } {
  requireValue(value && typeof value === 'object', 'Drawing point is not valid.');
  const point = value as { x?: unknown; y?: unknown };
  requireValue(typeof point.x === 'number' && Number.isFinite(point.x), 'Drawing point x is not valid.');
  requireValue(typeof point.y === 'number' && Number.isFinite(point.y), 'Drawing point y is not valid.');
  return { x: clamp01(point.x), y: clamp01(point.y) };
}

export function parseDrawings(value: unknown): DrawingShape[] {
  if (value === undefined || value === null) return [];
  requireValue(Array.isArray(value), 'Drawings must be an array.');
  requireValue(value.length <= 200, 'Too many drawings.');
  return value.map((item, index) => {
    requireValue(item && typeof item === 'object', `Drawing ${index + 1} is not valid.`);
    const shape = item as Record<string, unknown>;
    const id = typeof shape.id === 'string' && shape.id.trim() ? shape.id.trim().slice(0, 80) : `shape-${index + 1}`;
    requireValue(shape.side === 'left' || shape.side === 'right', `Drawing ${index + 1} side is not valid.`);
    requireValue(typeof shape.tool === 'string' && (DRAWING_TOOLS as readonly string[]).includes(shape.tool), `Drawing ${index + 1} tool is not valid.`);
    requireValue(typeof shape.color === 'string' && (HEX_RE.test(shape.color) || (DRAWING_COLORS as readonly string[]).includes(shape.color)), `Drawing ${index + 1} color is not valid.`);
    requireValue(typeof shape.width === 'number' && Number.isFinite(shape.width) && shape.width > 0 && shape.width <= 24, `Drawing ${index + 1} width is not valid.`);
    requireValue(Array.isArray(shape.pts), `Drawing ${index + 1} points are not valid.`);
    requireValue(shape.pts.length <= 2000, `Drawing ${index + 1} has too many points.`);
    return {
      id,
      side: shape.side,
      tool: shape.tool as DrawingTool,
      color: shape.color,
      width: shape.width,
      pts: shape.pts.map(parsePoint),
    };
  });
}

export interface AnnotationPayload {
  id?: string;
  comparison_video_id: string | null;
  comparison_source_video_id: string | null;
  timestamp_ms: number;
  right_offset_ms: number;
  side: DrawingSide;
  drawings: DrawingShape[];
  note: string;
}

export function parseAnnotationPayload(body: unknown): AnnotationPayload {
  requireValue(body && typeof body === 'object', 'Annotation payload is required.');
  const input = body as Record<string, unknown>;
  const timestamp = typeof input.timestamp_ms === 'number' ? input.timestamp_ms : Number(input.timestamp_ms ?? 0);
  requireValue(Number.isFinite(timestamp) && timestamp >= 0 && timestamp <= 24 * 60 * 60 * 1000, 'Timestamp is not valid.');
  const offsetRaw = typeof input.right_offset_ms === 'number' ? input.right_offset_ms : Number(input.right_offset_ms ?? 0);
  requireValue(Number.isFinite(offsetRaw), 'Contact-point offset is not valid.');
  const note = input.note === undefined || input.note === null ? '' : input.note;
  requireValue(typeof note === 'string', 'Note must be text.');
  requireValue(note.length <= 4000, 'Note is too long.');
  return {
    id: typeof input.id === 'string' && UUID_RE.test(input.id) ? input.id : undefined,
    comparison_video_id: input.comparison_video_id ? parseUuid(input.comparison_video_id, 'comparison_video_id') : null,
    comparison_source_video_id: input.comparison_source_video_id
      ? parseUuid(input.comparison_source_video_id, 'comparison_source_video_id')
      : null,
    timestamp_ms: Math.round(timestamp),
    right_offset_ms: clampOffsetMs(offsetRaw),
    side: parseSide(input.side),
    drawings: parseDrawings(input.drawings),
    note: note.trim(),
  };
}

export function parseCreateVideoBody(body: unknown): {
  title: string;
  tag: PlayerVideoTag;
  camera_angle: CameraAngle;
  recorded_at: string | null;
  notes: string | null;
} {
  requireValue(body && typeof body === 'object', 'Upload details are required.');
  const input = body as Record<string, unknown>;
  return {
    title: parseTitle(input.title),
    tag: parseTag(input.tag),
    camera_angle: parseCameraAngle(input.camera_angle),
    recorded_at: parseRecordedAt(input.recorded_at),
    notes: parseOptionalText(input.notes),
  };
}

export function parsePatchVideoBody(body: unknown): {
  title?: string;
  tag?: PlayerVideoTag;
  camera_angle?: CameraAngle;
  recorded_at?: string | null;
  notes?: string | null;
} {
  requireValue(body && typeof body === 'object', 'Update details are required.');
  const input = body as Record<string, unknown>;
  const patch: {
    title?: string;
    tag?: PlayerVideoTag;
    camera_angle?: CameraAngle;
    recorded_at?: string | null;
    notes?: string | null;
  } = {};
  if ('title' in input) patch.title = parseTitle(input.title);
  if ('tag' in input) patch.tag = parseTag(input.tag);
  if ('camera_angle' in input) patch.camera_angle = parseCameraAngle(input.camera_angle);
  if ('recorded_at' in input) patch.recorded_at = parseRecordedAt(input.recorded_at);
  if ('notes' in input) patch.notes = parseOptionalText(input.notes);
  requireValue(Object.keys(patch).length > 0, 'No video fields to update.');
  return patch;
}
