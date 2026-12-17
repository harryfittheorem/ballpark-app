'use client';

import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';

export interface ConfirmDetail {
  label: string;
  value: ReactNode;
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description?: ReactNode;
  details?: ConfirmDetail[];
  warning?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
  confirmDisabled?: boolean;
}

/**
 * Reusable WCAG 2.2 AA confirmation dialog built on the portal Modal primitive.
 * Inherits focus trap, Escape/backdrop close (locked while `loading`), and
 * dark/light theme tokens from theme.css & ui-kit.css.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  details,
  warning,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  confirmDisabled = false,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      dismissible={!loading}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            disabled={loading || confirmDisabled}
            onClick={() => void onConfirm()}
            data-autofocus=""
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 14 }}>
        {details && details.length > 0 && (
          <dl
            style={{
              margin: 0,
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid var(--ui-line)',
              background: 'var(--ui-raised)',
              display: 'grid',
              gap: 8,
            }}
          >
            {details.map((row) => (
              <div
                key={row.label}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  gap: 12,
                  fontSize: 'var(--ui-text-label)',
                }}
              >
                <dt style={{ color: 'var(--ui-text-2)', fontWeight: 500 }}>{row.label}</dt>
                <dd style={{ margin: 0, color: 'var(--ui-text-bright)', fontWeight: 600, textAlign: 'right' }}>
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {warning && (
          <div
            role="note"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 9,
              padding: '10px 12px',
              borderRadius: 9,
              border: '1px solid var(--ui-line-gold)',
              background: tone === 'danger' ? 'var(--ui-danger-bg)' : 'var(--ui-warning-bg)',
              color: tone === 'danger' ? 'var(--ui-danger-text)' : 'var(--ui-text)',
              fontSize: 'var(--ui-text-helper)',
              lineHeight: 1.45,
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <span>{warning}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
