export const PLAYER_VIDEO_TAGS = [
  'swing_check',
  'coach_demo',
  'game_footage',
  'home_practice',
  'other',
] as const;

export const CAMERA_ANGLES = [
  'side_view',
  'open_view',
  'front_view',
  'rear_view',
  'other',
] as const;

export const DRAWING_TOOLS = ['circle', 'line', 'arrow', 'angle', 'freehand'] as const;
export const DRAWING_SIDES = ['left', 'right', 'both'] as const;
export const DRAWING_COLORS = ['#FACC15', '#EF4444', '#22D3EE', '#4ADE80', '#FFFFFF'] as const;

export type PlayerVideoTag = (typeof PLAYER_VIDEO_TAGS)[number];
export type CameraAngle = (typeof CAMERA_ANGLES)[number];
export type DrawingTool = (typeof DRAWING_TOOLS)[number];
export type DrawingSide = (typeof DRAWING_SIDES)[number];

export interface NormPoint {
  x: number;
  y: number;
}

export interface DrawingShape {
  id: string;
  side: 'left' | 'right';
  tool: DrawingTool;
  color: string;
  width: number;
  pts: NormPoint[];
}

export interface ContentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlayerVideoRecord {
  id: string;
  tenant_id: string;
  location_id: string | null;
  kid_id: string;
  video_id: string;
  title: string;
  tag: PlayerVideoTag;
  camera_angle: CameraAngle;
  recorded_at: string | null;
  notes: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
  mux_playback_id: string | null;
  status: string;
  duration_seconds: number | null;
  purpose: string | null;
}

export interface DemoClip {
  id: string;
  source: 'drill' | 'training';
  video_id: string | null;
  training_video_id: string | null;
  title: string;
  mux_playback_id: string | null;
  status: string;
  duration_seconds: number | null;
  tag: 'coach_demo';
  camera_angle: CameraAngle;
}

export interface VideoAnnotationRecord {
  id: string;
  tenant_id: string;
  player_video_id: string;
  comparison_video_id: string | null;
  comparison_source_video_id: string | null;
  timestamp_ms: number;
  right_offset_ms: number;
  side: DrawingSide;
  drawings: DrawingShape[];
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export const TAG_LABELS: Record<PlayerVideoTag, string> = {
  swing_check: 'Swing check',
  coach_demo: 'Coach demo',
  game_footage: 'Game footage',
  home_practice: 'Home practice',
  other: 'Other',
};

export const ANGLE_LABELS: Record<CameraAngle, string> = {
  side_view: 'Side view',
  open_view: 'Open view',
  front_view: 'Front view',
  rear_view: 'Rear view',
  other: 'Other',
};

export const OFFSET_MIN_MS = -2000;
export const OFFSET_MAX_MS = 2000;
export const OFFSET_STEP_MS = 25;
export const FRAME_STEP_SECONDS = 1 / 30;
