'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { activityCount, subscribeActivity } from './api';
import { Button } from '@/components/ui/Button';
import { BallLoader as SharedBallLoader, LoaderPill, PageSkeleton, ProgressBar, Skeleton as Bone } from '@/components/ui/Loader';
import styles from './training.module.css';

export function Feedback({ error, message, pending }: { error?: string; message?: string; pending?: boolean }) {
  return <>{error && <div className={`${styles.notice} ${styles.error}`} role="alert">{error}</div>}{message && <div className={`${styles.notice} ${styles.success}`} role="status">{message}</div>}{pending && <LoaderPill>Saving changes…</LoaderPill>}</>;
}
export { Spinner } from '@/components/ui/Loader';
/** Signature loader: the shared portal-wide baseball loader (Training's default label). */
export function BallLoader({ label = 'Loading training' }: { label?: string }) {
  return <SharedBallLoader label={label}/>;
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
  return <PageSkeleton label={label}/>;
}
/** Thin gold bar across the top while any training request is in flight. */
export function TopProgress() {
  const busy = useSyncExternalStore(subscribeActivity, activityCount, () => 0) > 0;
  return <ProgressBar active={busy}/>;
}
export function LoadError({ error, retry }: { error: string; retry: () => void }) { return <div className={styles.panel}><Feedback error={error}/><Button type="button" variant="secondary" onClick={retry} className="mt-4">Try again</Button></div>; }
export function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className={styles.empty}><h3>{title}</h3><div className={styles.muted}>{children}</div></div>; }
export function Raw({ label, value }: { label: string; value: unknown }) { return <details className={styles.rule}><summary className="cursor-pointer text-sm text-gold">{label}</summary><pre className={`${styles.raw} mt-3`}>{JSON.stringify(value, null, 2)}</pre></details>; }
export function date(value?: string | null) { return value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'No due date'; }
export function move<T>(items: T[], index: number, direction: number): T[] { const next = [...items]; const target = index + direction; if (target < 0 || target >= next.length) return next; [next[index], next[target]] = [next[target], next[index]]; return next; }
