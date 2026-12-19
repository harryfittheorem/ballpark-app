'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Palette } from 'lucide-react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/theme/ThemeToggle';

/**
 * Top-bar account menu: who is signed in, where, the theme choice and sign-out.
 * `signOut` is supplied by the shell so each area keeps its existing sign-out path.
 */
export function UserMenu({ displayName, email, locationName, roleLabel, signOut, showDashboardPreviews }: {
  showDashboardPreviews?: boolean;
  displayName: string;
  email?: string | null;
  locationName?: string;
  roleLabel: string;
  signOut: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const initial = displayName.charAt(0).toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (wrapper.current && !wrapper.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={wrapper} className="gx-usermenu">
      <button
        ref={trigger}
        type="button"
        className="gx-usermenu-trigger"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Account menu for ${displayName}`}
        onClick={() => setOpen(value => !value)}
      >
        <span className="gx-avatar" aria-hidden="true">{initial}</span>
        <span className="gx-usermenu-name hidden lg:flex">
          <b>{displayName}</b>
          <small>{roleLabel}</small>
        </span>
        <ChevronDown size={13} aria-hidden="true" className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div id={menuId} className="gx-usermenu-panel" role="group" aria-label="Account">
          <div className="gx-usermenu-head">
            <b>{displayName}</b>
            {email && email !== displayName && <small>{email}</small>}
            {locationName && <small>{locationName}</small>}
          </div>
          <div className="gx-usermenu-row">
            <span>Theme</span>
            <ThemeToggle compact />
          </div>
          {showDashboardPreviews && (
            <Link href="/owner/style-guide" prefetch={false} className="gx-usermenu-row hover:underline" onClick={() => setOpen(false)}>
              Dashboard theme previews <Palette size={16} aria-hidden="true" />
            </Link>
          )}
          <div className="gx-usermenu-foot">{signOut}</div>
        </div>
      )}
    </div>
  );
}
