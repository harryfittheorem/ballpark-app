'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X, AlertCircle, RefreshCw } from 'lucide-react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { OButton, OOverlay } from '@/components/owner/ui';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface BillingDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  footer?: ReactNode;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  zIndex?: number;
  children: ReactNode;
}

/**
 * Accessible right-side contextual slide-over drawer aligned with Clubhouse's
 * dark & light Gold Glass tokens. Preserves scroll position, traps focus,
 * dismisses via Escape or backdrop click, and restores focus to the triggering
 * control without shifting scroll when closed.
 */
export function BillingDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  footer,
  loading = false,
  error = null,
  onRetry,
  zIndex = 400,
  children,
}: BillingDrawerProps) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Move focus into the drawer without scrolling the background page
    const focusTarget =
      panelRef.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
      panelRef.current;
    try {
      focusTarget?.focus({ preventScroll: true });
    } catch {
      focusTarget?.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;

      const nodes = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        el => el.offsetParent !== null || el === document.activeElement,
      );
      if (nodes.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevBodyOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch {
          previouslyFocused.focus();
        }
      }
    };
  }, [open]);

  return (
    <OOverlay
      open={open}
      variant="drawer"
      zIndex={zIndex}
      aria-hidden={open ? undefined : true}
      onClick={onClose}
    >
      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitle ? descId : undefined}
          tabIndex={-1}
          className="gx-billing-drawer"
          onClick={e => e.stopPropagation()}
        >
          {/* Sticky Header */}
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 4,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 16,
              padding: '20px 24px 16px',
              borderBottom: `1px solid ${brand.border}`,
              background: 'var(--ui-solid)',
            }}
          >
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h2
                  id={titleId}
                  style={{
                    margin: 0,
                    fontSize: 18,
                    fontWeight: 700,
                    fontFamily: fonts.display,
                    letterSpacing: 0.3,
                    color: brand.text,
                  }}
                >
                  {title}
                </h2>
                {badge}
              </div>
              {subtitle ? (
                <p
                  id={descId}
                  style={{
                    margin: '4px 0 0',
                    fontSize: 13,
                    color: brand.textMuted,
                    lineHeight: 1.4,
                  }}
                >
                  {subtitle}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={`Close ${title} drawer`}
              onClick={onClose}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 34,
                height: 34,
                borderRadius: 8,
                border: `1px solid ${brand.border}`,
                background: brand.surfaceAlt,
                color: brand.text,
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Scrollable Content */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '18px 24px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            {error ? (
              <div
                role="alert"
                style={{
                  padding: '28px 20px',
                  borderRadius: 10,
                  border: `1px solid ${brand.border}`,
                  background: brand.surfaceAlt,
                  textAlign: 'center',
                }}
              >
                <AlertCircle size={24} color={brand.danger} style={{ margin: '0 auto 10px' }} aria-hidden="true" />
                <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
                  Unable to load details
                </div>
                <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 14px' }}>{error}</p>
                {onRetry ? (
                  <OButton variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>
                    Retry
                  </OButton>
                ) : null}
              </div>
            ) : loading ? (
              <div
                role="status"
                style={{
                  padding: '40px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  color: brand.textMuted,
                  fontSize: 13,
                }}
              >
                <span className="gx-spinner" style={{ width: 16, height: 16 }} aria-hidden="true" />
                Loading billing details…
              </div>
            ) : (
              children
            )}
          </div>

          {/* Optional Sticky Footer */}
          {footer ? (
            <div
              style={{
                position: 'sticky',
                bottom: 0,
                zIndex: 4,
                padding: '14px 24px',
                borderTop: `1px solid ${brand.border}`,
                background: 'var(--ui-solid)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              {footer}
            </div>
          ) : null}
        </div>
      ) : null}
    </OOverlay>
  );
}
