import type { ReactNode } from 'react';

/**
 * Gold Glass frame for signed-out pages (login, invites, password setup, support, privacy, 404).
 * Visual only: same atmosphere and brand mark as the signed-in portal shell.
 */
export function GlassPublicFrame({
  children,
  variant = 'panel',
  footer,
  showBrand = false,
  hero = false,
}: {
  children: ReactNode;
  /** `panel` centres a single glass card; `doc` gives a wide reading column. */
  variant?: 'panel' | 'doc';
  footer?: ReactNode;
  /** Brand mark is only shown where the page already showed the name (login). */
  showBrand?: boolean;
  /** Animated gold backdrop (halo, scan sweep, moving grid floor) used by the login page. */
  hero?: boolean;
}) {
  return (
    <div className={`gx-shell gx-public gx-public--${variant}${hero ? ' gx-public--hero' : ''}`}>
      <span className="gx-public-orb gx-public-orb--a" aria-hidden="true" />
      <span className="gx-public-orb gx-public-orb--b" aria-hidden="true" />
      {hero && <div className="gx-hero-stage" aria-hidden="true">
        <span className="gx-hero-halo" />
        <span className="gx-hero-rings" />
        <span className="gx-hero-sweep" />
        <span className="gx-hero-floor" />
        {Array.from({ length: 7 }, (_, i) => <i key={i} className="gx-hero-spark" />)}
      </div>}
      <div className="gx-public-inner">
        {showBrand && <div className="gx-public-brand">
          <span className="gx-brandmark" aria-hidden="true">C</span>
          <span className="gx-brandtext">
            <strong>CLUBHOUSE</strong>
            <small>BY INFINITE HITTING</small>
          </span>
        </div>}
        <main className="gx-public-main">{children}</main>
        {footer && <footer className="gx-public-footer">{footer}</footer>}
      </div>
    </div>
  );
}

/** Glass card used inside the public frame. */
export function GlassPanel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`gx-panel ${className}`.trim()}>{children}</div>;
}

/** Header row for auth cards: icon tile, optional eyebrow, title and subtitle. */
export function GlassAuthHeader({ icon, eyebrow, title, subtitle }: { icon: ReactNode; eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode }) {
  return (
    <header className="gx-auth-head">
      <span className="gx-auth-icon" aria-hidden="true">{icon}</span>
      <div className="gx-auth-heading">
        {eyebrow ? <p className="gx-auth-eyebrow">{eyebrow}</p> : null}
        <h1 className="gx-auth-title">{title}</h1>
        {subtitle ? <p className="gx-auth-sub">{subtitle}</p> : null}
      </div>
    </header>
  );
}

/** Themed notice used on public pages. */
export function GlassAlert({ tone = 'danger', children, role }: { tone?: 'danger' | 'warning' | 'info' | 'success' | 'status'; children: ReactNode; role?: 'alert' | 'status' }) {
  return <div className={`gx-alert gx-alert--${tone}`} role={role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')}>{children}</div>;
}
