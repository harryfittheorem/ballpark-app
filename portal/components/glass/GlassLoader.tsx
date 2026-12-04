import { BallLoader, LoaderPill, Loader, Spinner } from '@/components/ui/Loader';

/**
 * One loader across the portal: the Training Playbook baseball loader, shared
 * from components/ui/Loader. These names are kept for existing callers.
 */
export function GlassBall({ label = 'Loading' }: { label?: string }) {
  return <BallLoader label={label} />;
}

/** Route-level loading: the same skeleton and baseball loader as Training Playbook. */
export function GlassPageLoading({ label = 'Loading' }: { label?: string }) {
  return <Loader size="page" label={label} />;
}

/** In-page loading (sections, toolbars): the Training Playbook spinner pill. */
export function GlassInlineLoading({ label = 'Loading…' }: { label?: string }) {
  return <LoaderPill>{label}</LoaderPill>;
}

export { Spinner as GlassSpinner };
