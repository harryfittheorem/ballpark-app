'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import { clampOffsetMs } from '@/lib/playerVideos/geometry';
import {
  DRAWING_COLORS,
  FRAME_STEP_SECONDS,
  OFFSET_MAX_MS,
  OFFSET_MIN_MS,
  OFFSET_STEP_MS,
  type DemoClip,
  type DrawingShape,
  type DrawingTool,
  type PlayerVideoRecord,
  type VideoAnnotationRecord,
} from '@/lib/playerVideos/types';
import { StudioVideoPane } from './StudioVideoPane';
import './player-videos.css';

interface SwingStudioProps {
  playerId: string;
  playerName: string;
  initialLeft?: string;
  initialRight?: string;
}

type SlotClip = {
  key: string;
  title: string;
  playbackId: string | null;
  playerVideoId: string | null;
  sourceVideoId: string | null;
  ready: boolean;
};

const SPEEDS = [0.1, 0.25, 0.5, 1] as const;
const WIDTHS = [
  { id: 'thin', label: 'Thin', value: 2 },
  { id: 'medium', label: 'Medium', value: 4 },
  { id: 'thick', label: 'Thick', value: 7 },
] as const;

function playerSlot(video: PlayerVideoRecord): SlotClip {
  return {
    key: video.id,
    title: video.title,
    playbackId: video.mux_playback_id,
    playerVideoId: video.id,
    sourceVideoId: video.video_id,
    ready: video.status === 'ready' && Boolean(video.mux_playback_id),
  };
}

function demoSlot(demo: DemoClip): SlotClip {
  return {
    key: demo.id,
    title: demo.title,
    playbackId: demo.mux_playback_id,
    playerVideoId: null,
    sourceVideoId: demo.video_id,
    ready: demo.status === 'ready' && Boolean(demo.mux_playback_id),
  };
}

export function SwingStudio({ playerId, playerName, initialLeft, initialRight }: SwingStudioProps) {
  const [videos, setVideos] = useState<PlayerVideoRecord[]>([]);
  const [demos, setDemos] = useState<DemoClip[]>([]);
  const [leftKey, setLeftKey] = useState(initialLeft ?? '');
  const [rightKey, setRightKey] = useState(initialRight ?? '');
  const [solo, setSolo] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(0.25);
  const [syncLocked, setSyncLocked] = useState(true);
  const [offsetMs, setOffsetMs] = useState(0);
  const [leftTime, setLeftTime] = useState(0);
  const [rightTime, setRightTime] = useState(0);
  const [tool, setTool] = useState<DrawingTool>('line');
  const [color, setColor] = useState<string>(DRAWING_COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [drawings, setDrawings] = useState<DrawingShape[]>([]);
  const [note, setNote] = useState('');
  const [annotations, setAnnotations] = useState<VideoAnnotationRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const leftVideo = useRef<HTMLVideoElement | null>(null);
  const rightVideo = useRef<HTMLVideoElement | null>(null);

  const slots = useMemo(() => {
    const map = new Map<string, SlotClip>();
    for (const video of videos) map.set(video.id, playerSlot(video));
    for (const demo of demos) map.set(demo.id, demoSlot(demo));
    return map;
  }, [videos, demos]);

  const left = leftKey ? slots.get(leftKey) ?? null : null;
  const right = rightKey ? slots.get(rightKey) ?? null : null;
  const annotationTargetId = left?.playerVideoId ?? videos[0]?.id ?? null;

  const loadLibrary = useCallback(async () => {
    const response = await fetch(`/api/owner/players/${playerId}/videos?includeDemos=1`, { cache: 'no-store' });
    const payload = await response.json().catch(() => ({})) as { error?: string; videos?: PlayerVideoRecord[]; demos?: DemoClip[] };
    if (!response.ok) throw new Error(payload.error || 'Unable to load studio clips.');
    setVideos(payload.videos ?? []);
    setDemos(payload.demos ?? []);
    setLeftKey((current) => current || payload.videos?.[0]?.id || '');
  }, [playerId]);

  const loadAnnotations = useCallback(async (playerVideoId: string) => {
    const response = await fetch(`/api/owner/player-videos/${playerVideoId}/annotations`, { cache: 'no-store' });
    const payload = await response.json().catch(() => ({})) as { error?: string; annotations?: VideoAnnotationRecord[] };
    if (!response.ok) throw new Error(payload.error || 'Unable to load notes.');
    setAnnotations(payload.annotations ?? []);
  }, []);

  useEffect(() => {
    loadLibrary().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unable to load studio.'));
  }, [loadLibrary]);

  useEffect(() => {
    if (!annotationTargetId) return;
    loadAnnotations(annotationTargetId).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unable to load notes.'));
  }, [annotationTargetId, loadAnnotations]);

  const applyPlayback = useCallback((nextPlaying: boolean) => {
    const leftEl = leftVideo.current;
    const rightEl = rightVideo.current;
    if (leftEl) {
      leftEl.playbackRate = speed;
      if (nextPlaying) void leftEl.play().catch(() => undefined);
      else leftEl.pause();
    }
    if (rightEl && !solo) {
      rightEl.playbackRate = speed;
      if (nextPlaying) void rightEl.play().catch(() => undefined);
      else rightEl.pause();
    }
    setPlaying(nextPlaying);
  }, [solo, speed]);

  const seekLeft = useCallback((time: number) => {
    const leftEl = leftVideo.current;
    if (!leftEl) return;
    const duration = Number.isFinite(leftEl.duration) ? leftEl.duration : time;
    const next = Math.max(0, Math.min(duration || time, time));
    leftEl.currentTime = next;
    setLeftTime(next);
    if (syncLocked && rightVideo.current && !solo) {
      const rightDuration = Number.isFinite(rightVideo.current.duration) ? rightVideo.current.duration : next;
      const rightNext = Math.max(0, Math.min(rightDuration || next, next + offsetMs / 1000));
      rightVideo.current.currentTime = rightNext;
      setRightTime(rightNext);
    }
  }, [offsetMs, solo, syncLocked]);

  useEffect(() => {
    const leftEl = leftVideo.current;
    const rightEl = rightVideo.current;
    if (leftEl) leftEl.playbackRate = speed;
    if (rightEl) rightEl.playbackRate = speed;
  }, [speed, left?.playbackId, right?.playbackId]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      if (leftVideo.current) setLeftTime(leftVideo.current.currentTime);
      if (rightVideo.current) setRightTime(rightVideo.current.currentTime);
      if (playing && syncLocked && leftVideo.current && rightVideo.current && !solo) {
        const expected = leftVideo.current.currentTime + offsetMs / 1000;
        if (Math.abs(rightVideo.current.currentTime - expected) > 0.08) {
          rightVideo.current.currentTime = Math.max(0, expected);
        }
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing, syncLocked, offsetMs, solo]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.code === 'Space') {
        event.preventDefault();
        applyPlayback(!playing);
      } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        applyPlayback(false);
        seekLeft((leftVideo.current?.currentTime ?? 0) - FRAME_STEP_SECONDS);
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        applyPlayback(false);
        seekLeft((leftVideo.current?.currentTime ?? 0) + FRAME_STEP_SECONDS);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyPlayback, playing, seekLeft]);

  async function saveAnnotation() {
    if (!annotationTargetId) {
      setError('Choose a player clip on the left before saving a note.');
      return;
    }
    const response = await fetch(`/api/owner/player-videos/${annotationTargetId}/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        timestamp_ms: Math.round(leftTime * 1000),
        right_offset_ms: offsetMs,
        side: solo ? 'left' : 'both',
        drawings,
        note,
        comparison_video_id: right?.playerVideoId ?? null,
        comparison_source_video_id: right && !right.playerVideoId ? right.sourceVideoId : null,
      }),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) {
      setError(payload.error || 'Unable to save annotation.');
      return;
    }
    setNote('');
    await loadAnnotations(annotationTargetId);
  }

  async function deleteAnnotation(id: string) {
    if (!annotationTargetId) return;
    const response = await fetch(`/api/owner/player-videos/${annotationTargetId}/annotations/${id}`, { method: 'DELETE' });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      setError(payload.error || 'Unable to delete note.');
      return;
    }
    await loadAnnotations(annotationTargetId);
  }

  function loadAnnotation(annotation: VideoAnnotationRecord) {
    applyPlayback(false);
    setOffsetMs(clampOffsetMs(annotation.right_offset_ms));
    setDrawings(annotation.drawings ?? []);
    seekLeft(annotation.timestamp_ms / 1000);
    if (annotation.comparison_video_id) setRightKey(annotation.comparison_video_id);
  }

  const leftDrawings = drawings.filter((shape) => shape.side === 'left');
  const rightDrawings = drawings.filter((shape) => shape.side === 'right');

  return (
    <div className="pv-studio">
      <div className="pv-studio-bar">
        <Link href={`/owner/players/${playerId}#player-videos`}>← {playerName}</Link>
        <strong>Side-by-Side Studio</strong>
        <label>
          Left
          <select value={leftKey} onChange={(event) => setLeftKey(event.target.value)}>
            <option value="">Select clip</option>
            {videos.map((video) => <option key={video.id} value={video.id}>{video.title}</option>)}
          </select>
        </label>
        {!solo ? (
          <label>
            Right
            <select value={rightKey} onChange={(event) => setRightKey(event.target.value)}>
              <option value="">Select clip</option>
              <optgroup label="Player clips">
                {videos.map((video) => <option key={video.id} value={video.id}>{video.title}</option>)}
              </optgroup>
              <optgroup label="Coach demo / drill">
                {demos.map((demo) => <option key={demo.id} value={demo.id}>{demo.title}</option>)}
              </optgroup>
            </select>
          </label>
        ) : null}
        <Button variant="secondary" onClick={() => setSolo((value) => !value)}>{solo ? 'Side-by-Side' : 'Solo'}</Button>
      </div>

      {error ? <p role="alert">{error}</p> : null}

      <div className={`pv-panes${solo ? ' is-solo' : ''}`}>
        <StudioVideoPane
          label="Left"
          playbackId={left?.ready ? left.playbackId : null}
          drawings={leftDrawings}
          tool={tool}
          color={color}
          strokeWidth={strokeWidth}
          drawingEnabled
          onDrawStart={() => applyPlayback(false)}
          onCommit={(shape) => setDrawings((current) => [...current, shape])}
          videoRef={(node) => { leftVideo.current = node; }}
        />
        {!solo ? (
          <StudioVideoPane
            label="Right"
            playbackId={right?.ready ? right.playbackId : null}
            drawings={rightDrawings}
            tool={tool}
            color={color}
            strokeWidth={strokeWidth}
            drawingEnabled
            onDrawStart={() => applyPlayback(false)}
            onCommit={(shape) => setDrawings((current) => [...current, shape])}
            videoRef={(node) => { rightVideo.current = node; }}
          />
        ) : null}
      </div>

      <div className="pv-transport">
        <Button onClick={() => applyPlayback(!playing)}>{playing ? 'Pause' : 'Play'}</Button>
        <label>
          Speed
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value) as (typeof SPEEDS)[number])}>
            {SPEEDS.map((value) => <option key={value} value={value}>{value}x</option>)}
          </select>
        </label>
        <Button variant="secondary" onClick={() => { applyPlayback(false); seekLeft(leftTime - FRAME_STEP_SECONDS); }}>-1f</Button>
        <Button variant="secondary" onClick={() => { applyPlayback(false); seekLeft(leftTime + FRAME_STEP_SECONDS); }}>+1f</Button>
        <span className="pv-time">{leftTime.toFixed(2)}s</span>
        <Button variant="secondary" onClick={() => setSyncLocked((value) => !value)}>
          {syncLocked ? 'Locked Sync' : 'Independent'}
        </Button>
        {syncLocked ? (
          <input
            className="pv-scrub"
            type="range"
            min={0}
            max={leftVideo.current?.duration || 0}
            step={0.01}
            value={leftTime}
            onChange={(event) => { applyPlayback(false); seekLeft(Number(event.target.value)); }}
          />
        ) : (
          <>
            <input className="pv-scrub" type="range" min={0} max={leftVideo.current?.duration || 0} step={0.01} value={leftTime}
              onChange={(event) => { applyPlayback(false); if (leftVideo.current) { leftVideo.current.currentTime = Number(event.target.value); setLeftTime(Number(event.target.value)); } }} />
            {!solo ? (
              <input className="pv-scrub" type="range" min={0} max={rightVideo.current?.duration || 0} step={0.01} value={rightTime}
                onChange={(event) => { applyPlayback(false); if (rightVideo.current) { rightVideo.current.currentTime = Number(event.target.value); setRightTime(Number(event.target.value)); } }} />
            ) : null}
          </>
        )}
        {!solo ? (
          <label>
            Contact offset {offsetMs}ms
            <input
              type="range"
              min={OFFSET_MIN_MS}
              max={OFFSET_MAX_MS}
              step={OFFSET_STEP_MS}
              value={offsetMs}
              onChange={(event) => {
                const next = clampOffsetMs(Number(event.target.value));
                setOffsetMs(next);
                if (syncLocked) seekLeft(leftTime);
              }}
            />
          </label>
        ) : null}
      </div>

      <div className="pv-draw-bar">
        {(['circle', 'line', 'arrow', 'angle', 'freehand'] as DrawingTool[]).map((value) => (
          <Button key={value} variant={tool === value ? 'primary' : 'secondary'} onClick={() => setTool(value)}>
            {value[0].toUpperCase() + value.slice(1)}
          </Button>
        ))}
        {DRAWING_COLORS.map((value) => (
          <button
            key={value}
            type="button"
            className={`pv-color${color === value ? ' is-active' : ''}`}
            style={{ background: value }}
            aria-label={`Color ${value}`}
            onClick={() => setColor(value)}
          />
        ))}
        {WIDTHS.map((value) => (
          <Button key={value.id} variant={strokeWidth === value.value ? 'primary' : 'secondary'} onClick={() => setStrokeWidth(value.value)}>
            {value.label}
          </Button>
        ))}
        <Button variant="secondary" onClick={() => setDrawings((current) => current.slice(0, -1))}>Undo</Button>
        <Button variant="secondary" onClick={() => setDrawings((current) => current.filter((shape) => shape.side !== 'left'))}>Clear Left</Button>
        <Button variant="secondary" onClick={() => setDrawings((current) => current.filter((shape) => shape.side !== 'right'))}>Clear Right</Button>
        <Button variant="secondary" onClick={() => setDrawings([])}>Clear All</Button>
      </div>

      <div className="pv-notes">
        <div>
          <Textarea id="pv-note" label="Coach note" value={note} onChange={(event) => setNote(event.target.value)} />
          <Button onClick={() => { void saveAnnotation(); }}>Save timestamped annotation</Button>
        </div>
        <div className="pv-note-list">
          {annotations.length === 0 ? <p>No saved notes yet.</p> : annotations.map((annotation) => (
            <div key={annotation.id} className="pv-note">
              <button type="button" onClick={() => loadAnnotation(annotation)} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}>
                <strong>{(annotation.timestamp_ms / 1000).toFixed(2)}s</strong>
                {annotation.note ? ` — ${annotation.note}` : ' — drawing'}
              </button>
              <Button variant="ghost" size="sm" onClick={() => { void deleteAnnotation(annotation.id); }}>Delete</Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
