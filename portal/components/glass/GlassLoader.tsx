import { BallLoader, Loading, Spinner } from '@/components/training/ui';
import styles from '@/components/training/training.module.css';

/**
 * One loader across the portal: the Training Playbook baseball loader.
 * These wrappers only re-export it so every area looks the same.
 */
export function GlassBall({ label = 'Loading' }: { label?: string }) {
  return <BallLoader label={label} />;
}

/** Route-level loading: the same skeleton and baseball loader as Training Playbook. */
export function GlassPageLoading({ label = 'Loading' }: { label?: string }) {
  return <div className={styles.app}><Loading label={label} /></div>;
}

/** In-page loading (sections, toolbars): the Training Playbook spinner pill. */
export function GlassInlineLoading({ label = 'Loading…' }: { label?: string }) {
  return <span className={styles.saving} role="status" aria-live="polite"><Spinner />{label}</span>;
}

export { Spinner as GlassSpinner };
