'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Assignment, Attempt, Course, CourseContent, Progress, Revision } from '@/lib/training/types';

export type CourseDetail = { course: Course; revisions: Revision[]; assignment: Assignment | null; progress: Progress[]; attempts: Attempt[]; content: CourseContent };
// ── Network activity (drives the slim progress bar) ──────────────────────────
let active = 0;
const listeners = new Set<() => void>();
// Notify on a microtask: prefetch() may run during render, and listeners set state.
function setActive(delta: number) { active += delta; queueMicrotask(() => listeners.forEach(l => l())); }
export function subscribeActivity(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function activityCount() { return active; }

/** Explains HTTP failures that arrive without a server message (proxy errors, timeouts, expired sessions). */
function statusMessage(status: number) {
  if (status === 401) return 'Your sign-in expired. Sign in again, then retry — unsaved changes on this page were not saved.';
  if (status === 403) return 'Your account does not have permission to do this. Ask an owner or admin.';
  if (status === 404) return 'This item no longer exists — it may have been deleted. Reload the page.';
  if (status === 413) return 'This request is too large to send. Shorten the step text or split it into more steps.';
  if (status === 429) return 'Too many requests in a short time. Wait a few seconds and try again.';
  if (status >= 500) return `The server had a problem (error ${status}) and nothing was saved. Wait a few seconds and try again.`;
  return `The request was rejected (error ${status}). Reload the page and try again.`;
}

export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  setActive(1);
  try {
    let response: Response;
    try {
      response = await fetch(path, { method, credentials: 'include', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new Error(`Can't reach the server — check your internet connection. ${method === 'GET' ? 'Reload to try again.' : 'Nothing was saved; try again once you are back online.'}`);
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || statusMessage(response.status));
    return data as T;
  } finally { setActive(-1); }
}

// ── Stale-while-revalidate cache ─────────────────────────────────────────────
// Cached responses render instantly on revisit while a fresh copy loads in the
// background. The cache lives only while the user stays inside Training (it is
// cleared by TrainingCacheScope when the section unmounts, e.g. on sign-out).
const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();
const fetchedAt = new Map<string, number>();
const FRESH_MS = 5000;
function load<T>(path: string): Promise<T> {
  const pending = inflight.get(path);
  if (pending) return pending as Promise<T>;
  const next = request<T>(path).then(data => { cache.set(path, data); fetchedAt.set(path, Date.now()); return data; }).finally(() => inflight.delete(path));
  inflight.set(path, next);
  return next;
}
/** Warm the cache (e.g. on hover) so the next screen opens instantly. */
export function prefetch(path: string) { if (!cache.has(path) && !inflight.has(path)) void load(path).catch(() => undefined); }
export function clearTrainingCache() { cache.clear(); inflight.clear(); fetchedAt.clear(); }
export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T | null>(() => (path ? (cache.get(path) as T | undefined) ?? null : null));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(Boolean(path));
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const seq = ++sequence.current;
    setLoading(true); setError('');
    try { inflight.delete(path); const result = await load<T>(path); if (seq === sequence.current) setData(result); }
    catch (e) { if (seq === sequence.current) setError(e instanceof Error ? e.message : 'Unable to load training.'); }
    finally { if (seq === sequence.current) setLoading(false); }
  }, [path]);
  useEffect(() => {
    if (!path) return;
    const seq = ++sequence.current;
    const cached = cache.get(path) as T | undefined;
    setData(cached ?? null); setError('');
    if (cached !== undefined && !inflight.has(path) && Date.now() - (fetchedAt.get(path) ?? 0) < FRESH_MS) { setLoading(false); return; }
    setLoading(true);
    // Reuse an in-flight prefetch; otherwise revalidate (cached data stays on screen).
    load<T>(path).then(result => { if (seq === sequence.current) setData(result); })
      .catch(e => { if (seq === sequence.current) setError(e instanceof Error ? e.message : 'Unable to load training.'); })
      .finally(() => { if (seq === sequence.current) setLoading(false); });
    const seqRef = sequence;
    return () => { seqRef.current++; };
  }, [path]);
  return { data, error, loading, reload };
}
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  async function run<T>(work: () => Promise<T>, success = ''): Promise<T | undefined> {
    if (lock.current) return undefined;
    lock.current = true; setPending(true); setError(''); setMessage('');
    try { const result = await work(); setMessage(success); return result; }
    catch (e) { setError(e instanceof Error ? e.message : 'The action could not be completed.'); return undefined; }
    finally { lock.current = false; setPending(false); }
  }
  return { pending, error, message, run };
}
export function downloadJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
