'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import { brand } from '@/lib/ownerBrandTokens';

type Props = {
  id: string;
  label: string;
  open: boolean;
  setOpenId: (id: string | null) => void;
  children: ReactNode;
};

export function RowActions({ id, label, open, setOpenId, children }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const button = trigger.current;
    const panel = menu.current;
    if (!open || !button || !panel) return;

    // Measure outside the table before painting so opening a row never changes its scroll area.
    const rect = button.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const above = rect.top - gap - margin;
    const below = window.innerHeight - rect.bottom - gap - margin;
    const up = below < height && above > below;
    panel.style.maxHeight = `${Math.max(0, up ? above : below)}px`;
    panel.style.top = `${up ? Math.max(margin, rect.top - gap - height) : rect.bottom + gap}px`;
    panel.style.left = `${Math.max(margin, Math.min(rect.right, window.innerWidth - margin) - width)}px`;
    panel.style.visibility = 'visible';

    const close = () => setOpenId(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        button.focus({ preventScroll: true });
      }
    };
    const onScroll = (event: Event) => {
      if (event.target !== panel) close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, setOpenId]);

  return (
    <>
      <button
        ref={trigger} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpenId(open ? null : id);
        }}
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 32, height: 32, borderRadius: 7, border: `1px solid ${brand.border}`,
          background: brand.surface, color: brand.text, cursor: 'pointer',
        }}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div
          ref={menu} role="menu" aria-label={label} onClick={event => event.stopPropagation()}
          style={{
            position: 'fixed', visibility: 'hidden', zIndex: 1000, boxSizing: 'border-box',
            width: 'max-content', minWidth: 'min(210px, 100vw - 16px)', maxWidth: 'calc(100vw - 16px)',
            overflowY: 'auto', overscrollBehavior: 'contain', padding: 6, borderRadius: 10,
            border: `1px solid ${brand.border}`, background: brand.surface,
            boxShadow: '0 14px 32px rgba(0,0,0,0.28)', display: 'grid', gap: 2, textAlign: 'left',
          }}
        >
          {children}
        </div>, document.body,
      )}
    </>
  );
}
