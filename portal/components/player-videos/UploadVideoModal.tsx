'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { ANGLE_LABELS, CAMERA_ANGLES, PLAYER_VIDEO_TAGS, TAG_LABELS, type CameraAngle, type PlayerVideoTag } from '@/lib/playerVideos/types';

interface UploadVideoModalProps {
  open: boolean;
  playerId: string;
  onClose: () => void;
  onUploaded: () => void;
}

function putWithProgress(url: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection and try again.'));
    xhr.send(file);
  });
}

export function UploadVideoModal({ open, playerId, onClose, onUploaded }: UploadVideoModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState<PlayerVideoTag>('swing_check');
  const [cameraAngle, setCameraAngle] = useState<CameraAngle>('side_view');
  const [recordedAt, setRecordedAt] = useState('');
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setFile(null);
    setTitle('');
    setTag('swing_check');
    setCameraAngle('side_view');
    setRecordedAt('');
    setProgress(0);
    setBusy(false);
    setError(null);
  }

  async function submit() {
    if (!file) {
      setError('Choose a video file.');
      return;
    }
    const clipTitle = title.trim() || file.name.replace(/\.[^.]+$/, '');
    setBusy(true);
    setError(null);
    setProgress(0);
    try {
      const created = await fetch(`/api/owner/players/${playerId}/videos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: clipTitle,
          tag,
          camera_angle: cameraAngle,
          recorded_at: recordedAt || null,
        }),
      });
      const payload = await created.json().catch(() => ({})) as { error?: string; upload_url?: string };
      if (!created.ok || !payload.upload_url) {
        throw new Error(payload.error || 'Could not start the upload.');
      }
      await putWithProgress(payload.upload_url, file, setProgress);
      reset();
      onUploaded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) { reset(); onClose(); } }}
      title="Upload video"
      description="MP4, MOV, or M4V swing clips upload directly to Mux."
      dismissible={!busy}
      footer={(
        <>
          <Button variant="secondary" onClick={() => { reset(); onClose(); }} disabled={busy}>Cancel</Button>
          <Button onClick={() => { void submit(); }} loading={busy} loadingLabel="Uploading">Upload</Button>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <Input
          id="pv-file"
          label="Video file"
          type="file"
          accept="video/*,.mp4,.mov,.m4v"
          onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next);
            if (next && !title) setTitle(next.name.replace(/\.[^.]+$/, ''));
          }}
        />
        <Input id="pv-title" label="Title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} />
        <Select id="pv-tag" label="Tag" value={tag} onChange={(event) => setTag(event.target.value as PlayerVideoTag)}>
          {PLAYER_VIDEO_TAGS.map((value) => <option key={value} value={value}>{TAG_LABELS[value]}</option>)}
        </Select>
        <Select id="pv-angle" label="Camera angle" value={cameraAngle} onChange={(event) => setCameraAngle(event.target.value as CameraAngle)}>
          {CAMERA_ANGLES.map((value) => <option key={value} value={value}>{ANGLE_LABELS[value]}</option>)}
        </Select>
        <Input id="pv-date" label="Recorded date" optional type="date" value={recordedAt} onChange={(event) => setRecordedAt(event.target.value)} />
        {busy ? (
          <div>
            <div className="pv-upload-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
            <p>{progress}% uploaded</p>
          </div>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}
