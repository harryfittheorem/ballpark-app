'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  angleDegrees,
  circleFromPoints,
  denormalizePoint,
  drawingHasEnoughPoints,
  formatAngleDegrees,
  normalizePoint,
  videoContentRect,
} from '@/lib/playerVideos/geometry';
import { muxHlsUrl, muxMp4Candidates } from '@/lib/playerVideos/muxUrls';
import type { ContentRect, DrawingShape, DrawingTool, NormPoint } from '@/lib/playerVideos/types';

interface StudioVideoPaneProps {
  label: string;
  playbackId: string | null;
  drawings: DrawingShape[];
  tool: DrawingTool;
  color: string;
  strokeWidth: number;
  drawingEnabled: boolean;
  onDrawStart: () => void;
  onCommit: (shape: DrawingShape) => void;
  videoRef: (node: HTMLVideoElement | null) => void;
}

function drawShape(ctx: CanvasRenderingContext2D, shape: DrawingShape, rect: ContentRect) {
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const pts = shape.pts.map((point) => denormalizePoint(point, rect));
  if (pts.length === 0) return;

  if (shape.tool === 'circle') {
    const circle = circleFromPoints(shape.pts);
    if (!circle) return;
    const center = denormalizePoint({ x: circle.cx, y: circle.cy }, rect);
    const radius = circle.r * Math.min(rect.width, rect.height);
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }

  if (shape.tool === 'angle' && pts.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    if (pts[2]) ctx.lineTo(pts[2].x, pts[2].y);
    ctx.stroke();
    if (pts[2] && shape.pts[2]) {
      const degrees = angleDegrees(shape.pts[0], shape.pts[1], shape.pts[2]);
      ctx.font = '16px sans-serif';
      ctx.fillText(formatAngleDegrees(degrees), pts[1].x + 8, pts[1].y - 8);
    }
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();

  if (shape.tool === 'arrow' && pts.length >= 2) {
    const from = pts[pts.length - 2];
    const to = pts[pts.length - 1];
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const size = 10 + shape.width * 2;
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - size * Math.cos(angle - 0.4), to.y - size * Math.sin(angle - 0.4));
    ctx.lineTo(to.x - size * Math.cos(angle + 0.4), to.y - size * Math.sin(angle + 0.4));
    ctx.closePath();
    ctx.fill();
  }
}

async function attachPlayback(video: HTMLVideoElement, playbackId: string): Promise<() => void> {
  let hls: { destroy: () => void } | null = null;
  const tryMp4 = async () => {
    for (const url of muxMp4Candidates(playbackId)) {
      const ok = await new Promise<boolean>((resolve) => {
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        const done = (value: boolean) => {
          probe.removeAttribute('src');
          probe.load();
          resolve(value);
        };
        probe.onloadedmetadata = () => done(true);
        probe.onerror = () => done(false);
        probe.src = url;
      });
      if (ok) {
        video.src = url;
        return true;
      }
    }
    return false;
  };

  if (await tryMp4()) {
    return () => undefined;
  }

  const hlsUrl = muxHlsUrl(playbackId);
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = hlsUrl;
    return () => undefined;
  }

  const Hls = (await import('hls.js')).default;
  if (Hls.isSupported()) {
    const instance = new Hls({ enableWorker: true });
    instance.loadSource(hlsUrl);
    instance.attachMedia(video);
    hls = instance;
    return () => { hls?.destroy(); };
  }
  video.src = hlsUrl;
  return () => undefined;
}

export function StudioVideoPane({
  label,
  playbackId,
  drawings,
  tool,
  color,
  strokeWidth,
  drawingEnabled,
  onDrawStart,
  onCommit,
  videoRef,
}: StudioVideoPaneProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rect, setRect] = useState<ContentRect>({ x: 0, y: 0, width: 0, height: 0 });
  const [draft, setDraft] = useState<DrawingShape | null>(null);
  const draftRef = useRef<DrawingShape | null>(null);
  draftRef.current = draft;

  useEffect(() => {
    const video = localVideoRef.current;
    if (!video || !playbackId) return;
    let disposed = false;
    let cleanup = () => undefined as void;
    void attachPlayback(video, playbackId).then((fn) => {
      if (disposed) fn();
      else cleanup = fn;
    });
    return () => {
      disposed = true;
      cleanup();
      video.removeAttribute('src');
      video.load();
    };
  }, [playbackId]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const video = localVideoRef.current;
    if (!wrap || !video) return;
    const update = () => {
      setRect(videoContentRect(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrap);
    observer.observe(video);
    video.addEventListener('loadedmetadata', update);
    return () => {
      observer.disconnect();
      video.removeEventListener('loadedmetadata', update);
    };
  }, [playbackId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    for (const shape of drawings) drawShape(ctx, shape, { x: 0, y: 0, width: rect.width, height: rect.height });
    if (draft) drawShape(ctx, draft, { x: 0, y: 0, width: rect.width, height: rect.height });
  }, [drawings, draft, rect]);

  function pointFromEvent(event: PointerEvent<HTMLCanvasElement>): NormPoint {
    const canvas = canvasRef.current!;
    const box = canvas.getBoundingClientRect();
    return normalizePoint(event.clientX, event.clientY, box);
  }

  function startDraft(point: NormPoint) {
    onDrawStart();
    const shape: DrawingShape = {
      id: crypto.randomUUID(),
      side: label === 'Right' ? 'right' : 'left',
      tool,
      color,
      width: strokeWidth,
      pts: tool === 'angle' ? [point] : [point, point],
    };
    setDraft(shape);
  }

  return (
    <div className="pv-pane" ref={wrapRef}>
      <span className="pv-pane-label">{label}</span>
      <video
        ref={(node) => {
          localVideoRef.current = node;
          videoRef(node);
        }}
        playsInline
        preload="auto"
        crossOrigin="anonymous"
      />
      {playbackId ? (
        <canvas
          ref={canvasRef}
          className="pv-overlay"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
          onPointerDown={(event) => {
            if (!drawingEnabled) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const point = pointFromEvent(event);
            if (tool === 'angle') {
              const current = draftRef.current;
              if (!current || current.tool !== 'angle') {
                startDraft(point);
                return;
              }
              const next = { ...current, pts: [...current.pts, point] };
              if (next.pts.length >= 3) {
                onCommit(next);
                setDraft(null);
              } else {
                setDraft(next);
              }
              return;
            }
            startDraft(point);
          }}
          onPointerMove={(event) => {
            const current = draftRef.current;
            if (!current) return;
            const point = pointFromEvent(event);
            if (current.tool === 'freehand') {
              setDraft({ ...current, pts: [...current.pts, point] });
            } else if (current.tool !== 'angle') {
              setDraft({ ...current, pts: [current.pts[0], point] });
            } else if (current.pts.length < 3) {
              setDraft({ ...current, pts: [...current.pts.slice(0, current.pts.length === 1 ? 1 : 2), point] });
            }
          }}
          onPointerUp={() => {
            const current = draftRef.current;
            if (!current || current.tool === 'angle') return;
            if (drawingHasEnoughPoints(current)) onCommit(current);
            setDraft(null);
          }}
        />
      ) : (
        <div className="pv-thumb-fallback" style={{ position: 'absolute', inset: 0 }}>Select a ready clip</div>
      )}
    </div>
  );
}
