'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, FileVideo, Image as ImageIcon, Music, Paperclip, X } from 'lucide-react';
import type { LessonAttachment } from '@/lib/training/types';
import { trainingFileMime } from '@/lib/training/formats';
import { request } from './api';
import { safeUrl } from './media';
import { Spinner } from './ui';
import styles from './training.module.css';

// The player is large; load it only when a step actually has an uploaded video.
const MuxPlayer = dynamic(() => import('@mux/mux-player-react'), { ssr: false, loading: () => <div className={`${styles.mediaFrame} grid place-items-center`}><Spinner size={22}/></div> });

const DOC_LIMIT = 50 * 1024 * 1024;
export const isVideo = (mime: string) => mime.startsWith('video/');
export function fileSize(n?: number) {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
function FileGlyph({ mime }: { mime: string }) {
  const Icon = isVideo(mime) ? FileVideo : mime.startsWith('image/') ? ImageIcon : mime.startsWith('audio/') ? Music : mime === 'application/pdf' ? FileText : Paperclip;
  return <span className={styles.fileGlyph}><Icon size={18}/></span>;
}

/** PUT a file with progress (fetch cannot report upload progress). */
function put(url: string, file: File, mime: string, onProgress: (p: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', mime);
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(xhr.status === 413 ? 'The storage service rejected this file because it is too large. Documents and images must be 50 MB or smaller.' : xhr.status === 400 || xhr.status === 415 ? 'The storage service rejected this file type. Re-save it as PDF, Office, image, MP3, text or ZIP and upload again.' : `The file upload was rejected by the storage service (error ${xhr.status}). Try again in a moment.`));
    xhr.onerror = () => reject(new Error('Upload interrupted. Check your connection and try again.'));
    xhr.send(file);
  });
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

export type UploadJob = { key: string; filename: string; mime: string; size: number; progress: number; stage: 'uploading' | 'processing' | 'error'; error?: string };

/** Uploads videos to the video host and documents to private storage, then verifies them. */
export function useUploads() {
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const patch = (key: string, p: Partial<UploadJob>) => setJobs(js => js.map(j => j.key === key ? { ...j, ...p } : j));
  const upload = useCallback(async (file: File): Promise<LessonAttachment | null> => {
    const mime = trainingFileMime(file.name);
    const key = crypto.randomUUID();
    setJobs(js => [...js, { key, filename: file.name, mime: mime || '', size: file.size, progress: 0, stage: 'uploading' }]);
    try {
      if (!mime) throw new Error(`"${file.name}" can't be uploaded — this file type isn't supported. Use a video (MP4, MOV, WebM), PDF, Office document, image, MP3, text or ZIP file.`);
      let id: string;
      if (isVideo(mime)) {
        const created = await request<{ id: string; uploadUrl: string }>('/api/training/videos', 'POST', { filename: file.name, size: file.size });
        id = created.id;
        await put(created.uploadUrl, file, mime, p => patch(key, { progress: p }));
      } else {
        if (file.size > DOC_LIMIT) throw new Error(`${file.name} is ${fileSize(file.size)}. Documents and images must be 50 MB or smaller.`);
        const created = await request<{ id: string; signedUrl: string }>('/api/training/assets', 'POST', { filename: file.name, mime, size: file.size });
        id = created.id;
        await put(created.signedUrl, file, mime, p => patch(key, { progress: p }));
      }
      patch(key, { stage: 'processing', progress: 1 });
      // Videos need a moment for the host to register the upload.
      for (let i = 0; ; i++) {
        const result = await request<{ ok: boolean }>(`/api/training/assets/${id}`, 'POST', { action: 'confirm' });
        if (result.ok) break;
        if (i > 60) throw new Error(`"${file.name}" uploaded but is still being processed by the video service after 3 minutes, so it was not added. Upload it again in a few minutes, or try a shorter video.`);
        await wait(2000);
      }
      setJobs(js => js.filter(j => j.key !== key));
      return { assetId: id, filename: file.name, mime, size: file.size };
    } catch (e) {
      patch(key, { stage: 'error', error: e instanceof Error ? e.message : 'Upload failed.' });
      return null;
    }
  }, []);
  const dismiss = (key: string) => setJobs(js => js.filter(j => j.key !== key));
  return { jobs, upload, dismiss, busy: jobs.some(j => j.stage !== 'error') };
}

export function UploadProgress({ jobs, dismiss }: { jobs: UploadJob[]; dismiss: (key: string) => void }) {
  if (!jobs.length) return null;
  return <ul className={styles.stack} aria-live="polite">{jobs.map(j => <li key={j.key} className={`${styles.fileCard} ${j.stage === 'error' ? styles.fileCardError : ''}`}>
    <FileGlyph mime={j.mime}/>
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm text-cream-light">{j.filename}</p>
      {j.stage === 'error' ? <p className="text-xs text-danger">{j.error}</p> : <>
        <div className={styles.uploadBar}><span style={{ width: `${Math.round(j.progress * 100)}%` }}/></div>
        <p className={`${styles.muted} mt-1 !text-xs`}>{j.stage === 'uploading' ? `Uploading ${Math.round(j.progress * 100)}% · ${fileSize(j.size)}` : isVideo(j.mime) ? 'Preparing video…' : 'Verifying file…'}</p>
      </>}
    </div>
    {j.stage === 'error' ? <button type="button" aria-label="Dismiss" className={styles.iconButton} onClick={() => dismiss(j.key)}><X size={15}/></button> : <Spinner size={16}/>}
  </li>)}</ul>;
}

/** Editor row for an attached upload. */
export function AttachmentChip({ attachment, onRemove }: { attachment: LessonAttachment; onRemove?: () => void }) {
  return <div className={styles.fileCard}>
    <FileGlyph mime={attachment.mime}/>
    <div className="min-w-0 flex-1"><p className="truncate text-sm text-cream-light">{attachment.filename}</p><p className={`${styles.muted} !text-xs`}>{isVideo(attachment.mime) ? 'Video' : attachment.mime === 'application/pdf' ? 'PDF document' : attachment.mime.startsWith('image/') ? 'Image' : 'Document'}{attachment.size ? ` · ${fileSize(attachment.size)}` : ''}</p></div>
    {onRemove && <button type="button" aria-label={`Remove ${attachment.filename}`} className={styles.iconButton} onClick={onRemove}><X size={15}/></button>}
  </div>;
}

type Access = { url?: string; playbackId?: string };
/** Learner view of an upload: videos and PDFs play inline, other documents download. */
export function AttachmentView({ attachment }: { attachment: LessonAttachment }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const inline = isVideo(attachment.mime) || attachment.mime === 'application/pdf' || attachment.mime.startsWith('image/') || attachment.mime.startsWith('audio/');
  const open = useCallback(async () => {
    setError('');
    try {
      const result = await request<Access>(`/api/training/assets/${attachment.assetId}`);
      if (result.url && !safeUrl(result.url)) throw new Error('The file link is invalid.');
      setAccess(result); return result;
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to open this file.'); return null; }
  }, [attachment.assetId]);
  useEffect(() => { if (inline) void open(); }, [inline, open]);
  const title = attachment.filename.replace(/\.[^.]+$/, '');
  let body: React.ReactNode = null;
  if (error) body = <p className={`${styles.notice} ${styles.error}`}>{error} <button type="button" className={styles.link} onClick={() => void open()}>Retry</button></p>;
  else if (inline && !access) body = <div className={`${styles.mediaFrame} grid place-items-center`}><Spinner size={22}/></div>;
  else if (access?.playbackId) body = <div className="overflow-hidden rounded-lg border border-border-gold bg-black"><MuxPlayer playbackId={access.playbackId} streamType="on-demand" accentColor="#f1e5ad" primaryColor="#faf6e8" metadata={{ video_title: title }} style={{ aspectRatio: '16 / 9', width: '100%' }}/></div>;
  else if (access?.url && isVideo(attachment.mime)) body = <video controls preload="metadata" src={access.url} className="w-full rounded-lg border border-border-gold bg-black" style={{ aspectRatio: '16 / 9' }}/>;
  else if (access?.url && attachment.mime === 'application/pdf') body = <iframe src={access.url} title={attachment.filename} className={styles.docFrame}/>;
  else if (access?.url && attachment.mime.startsWith('image/')) body = <img src={access.url} alt={title} className="max-h-[560px] w-auto max-w-full rounded-lg border border-border-gold"/>;
  else if (access?.url && attachment.mime.startsWith('audio/')) body = <audio controls src={access.url} className="w-full"/>;
  return <figure className={styles.stack}>
    {body}
    {!isVideo(attachment.mime) && <div className={styles.fileCard}>
      <FileGlyph mime={attachment.mime}/>
      <div className="min-w-0 flex-1"><p className="truncate text-sm text-cream-light">{attachment.filename}</p>{!!attachment.size && <p className={`${styles.muted} !text-xs`}>{fileSize(attachment.size)}</p>}</div>
      <button type="button" className={`${styles.iconButton} gap-2 !w-auto px-3 text-xs`} onClick={async () => { const a = access?.url ? access : await open(); if (a?.url) window.open(a.url, '_blank', 'noopener,noreferrer'); }}><Download size={14}/>{inline ? 'Open' : 'Download'}</button>
    </div>}
  </figure>;
}
