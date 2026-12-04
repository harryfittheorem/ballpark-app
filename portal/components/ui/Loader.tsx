import type { CSSProperties, ReactNode } from 'react';

/**
 * The portal-wide loader family, taken from the Training Playbook: a
 * gold-stitched baseball spinning inside a glowing orbit, plus the matching
 * spinner, skeleton bones, "saving" pill and thin top progress bar.
 * Styles live in app/ui-kit.css (global classes) so any area can use them.
 */

export function Spinner({ size = 14, label, className = '' }: { size?: number; label?: string; className?: string }) {
  return <span className={`ui-spinner ${className}`.trim()} style={{ width: size, height: size }} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export type LoaderSize = 'page' | 'panel' | 'inline';

/** Signature baseball loader. `inline` is a small single-line version for buttons, toolbars and table cells. */
export function BallLoader({ label = 'Loading', size = 'panel', className = '' }: { label?: string; size?: LoaderSize; className?: string }) {
  return <div className={`ui-ball-loader ${size === 'inline' ? 'ui-ball-loader--inline' : ''} ${className}`.replace(/\s+/g, ' ').trim()} role="status" aria-live="polite">
    <span className="ui-ball-orbit" aria-hidden="true" />
    <svg className="ui-ball" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="20" className="ui-ball-body" />
      <path d="M13 8.5c5 4.5 7.5 9.6 7.5 15.5S18 35 13 39.5" className="ui-ball-seam" />
      <path d="M35 8.5c-5 4.5-7.5 9.6-7.5 15.5S30 35 35 39.5" className="ui-ball-seam" />
    </svg>
    <span className="ui-loader-label">{label}</span>
  </div>;
}

/**
 * One loader, three sizes:
 *   page   — skeleton tabs + framed baseball + two skeleton rows (route loading)
 *   panel  — framed baseball sized to a card or section
 *   inline — small baseball with label, sits in a line of text
 */
export function Loader({ size = 'panel', label = 'Loading' }: { size?: LoaderSize; label?: string }) {
  if (size === 'inline') return <BallLoader size="inline" label={label} />;
  if (size === 'panel') return <div className="ui-loader-panel"><BallLoader label={label} /></div>;
  return <div className="ui-loader-page"><PageSkeleton label={label} /></div>;
}

/** Route-level skeleton (identical to the Training Playbook overview loader). */
export function PageSkeleton({ label = 'Loading' }: { label?: string }) {
  return <div className="ui-loader-stack" aria-busy="true">
    <div className="ui-loader-tabs">{[96, 70, 112].map(w => <Skeleton key={w} w={w} h={14} />)}</div>
    <div className="ui-loader-panel"><BallLoader label={label} /></div>
    {[0, 1].map(i => <div key={i} className="ui-loader-row"><div><Skeleton w={140} h={10} /><Skeleton w="45%" h={20} /><Skeleton w="70%" /></div><Skeleton w={120} h={38} /></div>)}
  </div>;
}

/** Shimmering placeholder bone. */
export function Skeleton({ w = '100%', h = 12, circle = false, className = '', style }: { w?: string | number; h?: number | string; circle?: boolean; className?: string; style?: CSSProperties }) {
  return <span aria-hidden="true" className={`ui-skeleton ${circle ? 'ui-skeleton--circle' : ''} ${className}`.replace(/\s+/g, ' ').trim()} style={{ width: w, height: h, ...style }} />;
}

/** Stack of skeleton text lines; the last one is shorter. */
export function SkeletonText({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return <div className={`ui-skeleton-group ${className}`.trim()} aria-hidden="true">
    {Array.from({ length: lines }, (_, i) => <Skeleton key={i} w={i === lines - 1 && lines > 1 ? '60%' : '100%'} />)}
  </div>;
}

/** Small gold pill with a spinner, e.g. "Saving changes…". */
export function LoaderPill({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`ui-loader-pill ${className}`.trim()} role="status" aria-live="polite"><Spinner />{children}</span>;
}

/**
 * Thin gold bar while work is in flight. Fixed to the top of the viewport by
 * default; `inline` renders it in the flow (e.g. inside a panel).
 */
export function ProgressBar({ active, inline = false, className = '' }: { active: boolean; inline?: boolean; className?: string }) {
  return <div className={`ui-progress ${inline ? 'ui-progress--inline' : ''} ${className}`.replace(/\s+/g, ' ').trim()} data-active={active} aria-hidden="true"><span /></div>;
}
