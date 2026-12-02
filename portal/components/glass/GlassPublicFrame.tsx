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
}: {
  children: ReactNode;
  /** `panel` centres a single glass card; `doc` gives a wide reading column. */
  variant?: 'panel' | 'doc';
  footer?: ReactNode;
  /** Brand mark is only shown where the page already showed the name (login). */
  showBrand?: boolean;
}) {
  return (
    <div className={`gx-shell gx-public gx-public--${variant}`}>
      <span className="gx-public-orb gx-public-orb--a" aria-hidden="true" />
      <span className="gx-public-orb gx-public-orb--b" aria-hidden="true" />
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
  return <div className={`gx-panel ${className}`}>{children}</div>;
}
