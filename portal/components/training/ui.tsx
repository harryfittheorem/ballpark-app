'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { activityCount, subscribeActivity } from './api';
import { Button } from '@/components/ui/Button';
import styles from './training.module.css';

export function Feedback({ error, message, pending }: { error?: string; message?: string; pending?: boolean }) {
  return <>{error && <div className={`${styles.notice} ${styles.error}`} role="alert">{error}</div>}{message && <div className={`${styles.notice} ${styles.success}`} role="status">{message}</div>}{pending && <p className={styles.saving} role="status"><Spinner/>Saving changes…</p>}</>;
}
export function Spinner({ size = 14, label }: { size?: number; label?: string }) {
  return <span className={styles.spinner} style={{ width: size, height: size }} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}/>;
}
/** Signature loader: a gold-stitched baseball spinning inside a glowing orbit. */
export function BallLoader({ label = 'Loading training' }: { label?: string }) {
  return <div className={styles.ballLoader} role="status" aria-live="polite">
    <span className={styles.ballOrbit} aria-hidden="true"/>
    <svg className={styles.ball} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="20" className={styles.ballBody}/>
      <path d="M13 8.5c5 4.5 7.5 9.6 7.5 15.5S18 35 13 39.5" className={styles.ballSeam}/>
      <path d="M35 8.5c-5 4.5-7.5 9.6-7.5 15.5S30 35 35 39.5" className={styles.ballSeam}/>
    </svg>
    <span className={styles.loaderLabel}>{label}</span>
  </div>;
}
function Bone({ w = '100%', h = 12, className = '' }: { w?: string | number; h?: number; className?: string }) {
  return <span className={`${styles.bone} ${className}`} style={{ width: w, height: h }}/>;
}
export function Loading({ variant = 'overview', label = 'Loading your playbook' }: { variant?: 'overview' | 'course' | 'panel'; label?: string }) {
  if (variant === 'panel') return <div className={`${styles.panel} ${styles.loadingPanel}`}><BallLoader/></div>;
  if (variant === 'course') return <div className={styles.stack} aria-busy="true">
    <Bone w={110} h={12}/>
    <div className={`${styles.panel} ${styles.stack}`}><Bone w={160} h={10}/><Bone w="55%" h={28}/><Bone w="80%"/></div>
    <div className={styles.row}><Bone w={70} h={34}/></div>
    <div className={styles.detail}>
      <div className={`${styles.panel} ${styles.stack}`}>{[0, 1, 2, 3, 4].map(i => <Bone key={i} h={34}/>)}</div>
      <div className={`${styles.panel} ${styles.loadingPanel}`}><BallLoader label="Opening course"/></div>
    </div>
  </div>;
  return <div className={styles.stack} aria-busy="true">
    <div className={styles.skeletonTabs}>{[96, 70, 112].map(w => <Bone key={w} w={w} h={14}/>)}</div>
    <div className={`${styles.panel} ${styles.loadingPanel}`}><BallLoader label={label}/></div>
    {[0, 1].map(i => <div key={i} className={`${styles.panel} ${styles.spread}`}><div className={`${styles.stack} flex-1`}><Bone w={140} h={10}/><Bone w="45%" h={20}/><Bone w="70%"/></div><Bone w={120} h={38}/></div>)}
  </div>;
}
/** Thin gold bar across the top while any training request is in flight. */
export function TopProgress() {
  const busy = useSyncExternalStore(subscribeActivity, activityCount, () => 0) > 0;
  return <div className={styles.topProgress} data-active={busy} aria-hidden="true"><span/></div>;
}
export function LoadError({ error, retry }: { error: string; retry: () => void }) { return <div className={styles.panel}><Feedback error={error}/><Button type="button" variant="secondary" onClick={retry} className="mt-4">Try again</Button></div>; }
export function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className={styles.empty}><h3>{title}</h3><div className={styles.muted}>{children}</div></div>; }
export function Raw({ label, value }: { label: string; value: unknown }) { return <details className={styles.rule}><summary className="cursor-pointer text-sm text-gold">{label}</summary><pre className={`${styles.raw} mt-3`}>{JSON.stringify(value, null, 2)}</pre></details>; }
export function date(value?: string | null) { return value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'No due date'; }
export function move<T>(items: T[], index: number, direction: number): T[] { const next = [...items]; const target = index + direction; if (target < 0 || target >= next.length) return next; [next[index], next[target]] = [next[target], next[index]]; return next; }
