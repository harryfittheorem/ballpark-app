'use client';

import { visiblePoll } from '@/lib/visiblePoll';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { muxThumbnailUrl } from '@/lib/playerVideos/muxUrls';
import {
  ANGLE_LABELS,
  CAMERA_ANGLES,
  PLAYER_VIDEO_TAGS,
  TAG_LABELS,
  type CameraAngle,
  type PlayerVideoRecord,
  type PlayerVideoTag,
} from '@/lib/playerVideos/types';
import { UploadVideoModal } from './UploadVideoModal';
import './player-videos.css';

interface PlayerVideosLibraryProps {
  playerId: string;
  playerName: string;
  sectionId?: string | null;
}

function formatDuration(seconds: number | null): string {
  if (seconds == null) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatDate(value: string | null, fallback: string): string {
  const raw = value || fallback;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PlayerVideosLibrary({ playerId, playerName, sectionId = 'player-videos' }: PlayerVideosLibraryProps) {
  const [videos, setVideos] = useState<PlayerVideoRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<PlayerVideoRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTag, setEditTag] = useState<PlayerVideoTag>('swing_check');
  const [editAngle, setEditAngle] = useState<CameraAngle>('side_view');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PlayerVideoRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deletingIdsRef = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    const response = await fetch(`/api/owner/players/${playerId}/videos`, { cache: 'no-store' });
    const payload = await response.json().catch(() => ({})) as { error?: string; videos?: PlayerVideoRecord[] };
    if (!response.ok) throw new Error(payload.error || 'Unable to load videos.');
    setVideos(payload.videos ?? []);
  }, [playerId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    load()
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load videos.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [load]);

  const processing = videos.some((video) => video.status === 'uploading' || video.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const timer = visiblePoll(() => { void load().catch(() => undefined); }, 4000);
    return () => timer();
  }, [processing, load]);

  const studioHref = useMemo(() => {
    const params = new URLSearchParams();
    if (selected[0]) params.set('left', selected[0]);
    if (selected[1]) params.set('right', selected[1]);
    const query = params.toString();
    return `/owner/players/${playerId}/videos/studio${query ? `?${query}` : ''}`;
  }, [playerId, selected]);

  function toggleSelect(id: string) {
    setSelected((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      if (current.length >= 2) return [current[1], id];
      return [...current, id];
    });
  }

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/owner/players/${playerId}/videos/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: editTitle, tag: editTag, camera_angle: editAngle, notes: editNotes }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Unable to save clip.');
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save clip.');
    } finally {
      setSaving(false);
    }
  }

  async function confirmRemoveClip() {
    const video = pendingDelete;
    if (!video || deletingIdsRef.current.has(video.id)) return;
    deletingIdsRef.current.add(video.id);
    setDeletingId(video.id);
    setError(null);
    try {
      const response = await fetch(`/api/owner/players/${playerId}/videos/${video.id}`, { method: 'DELETE' });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setError(payload.error || 'Unable to delete clip.');
        return;
      }
      setPendingDelete(null);
      setSelected((current) => current.filter((id) => id !== video.id));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete clip.');
    } finally {
      deletingIdsRef.current.delete(video.id);
      setDeletingId((current) => (current === video.id ? null : current));
    }
  }

  return (
    <section id={sectionId ?? undefined} className="owner-history-section">
      <div className="pv-library-toolbar">
        <div>
          <h2>Videos</h2>
          <p>Swing clips for {playerName}. Analyze one clip or compare two in the side-by-side studio.</p>
        </div>
        <div className="pv-actions">
          <Button onClick={() => setUploadOpen(true)}>Upload Video</Button>
          <Link className="ui-btn ui-btn--secondary ui-btn--md" href={studioHref}>Open Side-by-Side Studio</Link>
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p>Loading videos…</p> : null}
      {!loading && videos.length === 0 ? (
        <EmptyState title="No swing videos yet" action={<Button onClick={() => setUploadOpen(true)}>Upload Video</Button>}>
          Upload a side-view or open-view clip to start drawing and comparing.
        </EmptyState>
      ) : (
        <div className="pv-grid">
          {videos.map((video) => {
            const ready = video.status === 'ready' && video.mux_playback_id;
            return (
              <article key={video.id} className={`pv-card${selected.includes(video.id) ? ' is-selected' : ''}`}>
                <div className="pv-thumb">
                  {ready ? (
                    // Mux thumbnails are public playback images, not Next-optimized assets.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={muxThumbnailUrl(video.mux_playback_id!)} alt="" />
                  ) : (
                    <div className="pv-thumb-fallback">{video.status === 'errored' ? 'Processing failed' : 'Processing…'}</div>
                  )}
                  <span className="pv-status">{video.status}</span>
                </div>
                <div className="pv-card-body">
                  <div className="pv-card-title">{video.title}</div>
                  <div className="pv-meta">
                    <span className="pv-badge">{TAG_LABELS[video.tag]}</span>
                    <span>{ANGLE_LABELS[video.camera_angle]}</span>
                    <span>{formatDate(video.recorded_at, video.created_at)}</span>
                    <span>{formatDuration(video.duration_seconds)}</span>
                  </div>
                  <div className="pv-actions">
                    <Link href={`/owner/players/${playerId}/videos/studio?left=${video.id}`}>Analyze</Link>
                    <button
                      type="button"
                      aria-pressed={selected.includes(video.id)}
                      onClick={() => toggleSelect(video.id)}
                    >
                      {selected.includes(video.id) ? 'Selected' : 'Compare'}
                    </button>
                    <button type="button" onClick={() => {
                      setEditing(video);
                      setEditTitle(video.title);
                      setEditTag(video.tag);
                      setEditAngle(video.camera_angle);
                      setEditNotes(video.notes ?? '');
                    }}>Edit</button>
                    <button
                      type="button"
                      disabled={deletingId === video.id}
                      onClick={() => {
                        if (deletingIdsRef.current.has(video.id)) return;
                        setPendingDelete(video);
                      }}
                    >
                      {deletingId === video.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {selected.length === 2 ? (
        <p style={{ marginTop: 12 }}>
          Two clips selected. <Link href={studioHref}>Compare selected clips</Link>
        </p>
      ) : selected.length === 1 ? (
        <p style={{ marginTop: 12 }}>Select one more clip to compare, or open the studio with the current selection.</p>
      ) : null}

      <UploadVideoModal
        open={uploadOpen}
        playerId={playerId}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => { void load(); }}
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit clip"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={() => { void saveEdit(); }} loading={saving}>Save</Button>
          </>
        )}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <Input id="pv-edit-title" label="Title" value={editTitle} onChange={(event) => setEditTitle(event.target.value)} />
          <Select id="pv-edit-tag" label="Tag" value={editTag} onChange={(event) => setEditTag(event.target.value as PlayerVideoTag)}>
            {PLAYER_VIDEO_TAGS.map((value) => <option key={value} value={value}>{TAG_LABELS[value]}</option>)}
          </Select>
          <Select id="pv-edit-angle" label="Camera angle" value={editAngle} onChange={(event) => setEditAngle(event.target.value as CameraAngle)}>
            {CAMERA_ANGLES.map((value) => <option key={value} value={value}>{ANGLE_LABELS[value]}</option>)}
          </Select>
          <Textarea id="pv-edit-notes" label="Notes" optional value={editNotes} onChange={(event) => setEditNotes(event.target.value)} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onClose={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={confirmRemoveClip}
        title="Delete swing clip?"
        description={pendingDelete ? `Delete “${pendingDelete.title}”?` : undefined}
        warning="This permanently removes the clip and cannot be undone."
        confirmLabel="Delete clip"
        tone="danger"
        loading={Boolean(deletingId)}
      />
    </section>
  );
}
