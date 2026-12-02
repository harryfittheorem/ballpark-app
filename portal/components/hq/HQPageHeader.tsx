import type { ReactNode } from 'react';

/** Title row shared by the HQ console pages (sits inside the page's own padding). */
export function HQPageHeader({ title, subtitle, icon, actions }: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="ui-section-label mb-1.5">Network HQ</p>
        <h1 className="m-0 flex items-center gap-3 font-display text-[26px] leading-tight" style={{ color: 'var(--ui-text)', fontWeight: 500, letterSpacing: '0.2px' }}>
          {icon ? <span aria-hidden="true" className="inline-flex" style={{ color: 'var(--ui-accent)' }}>{icon}</span> : null}
          {title}
        </h1>
        {subtitle ? <p className="m-0 mt-1.5 text-[13px]" style={{ color: 'var(--ui-text-2)' }}>{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
