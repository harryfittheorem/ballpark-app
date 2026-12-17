'use client';

import {
  formatMembershipCreditsSummary,
  formatPackDate,
  membershipBadgeMeta,
  type AthleteMembershipSummary,
} from '@/lib/bookingEntitlement';

const TONE_STYLES: Record<
  'success' | 'warning' | 'danger' | 'neutral',
  { bg: string; color: string; border: string }
> = {
  success: {
    bg: 'rgba(16, 185, 129, 0.14)',
    color: '#10b981',
    border: 'rgba(16, 185, 129, 0.35)',
  },
  warning: {
    bg: 'rgba(245, 158, 11, 0.16)',
    color: '#f59e0b',
    border: 'rgba(245, 158, 11, 0.35)',
  },
  danger: {
    bg: 'rgba(239, 68, 68, 0.15)',
    color: '#ef4444',
    border: 'rgba(239, 68, 68, 0.35)',
  },
  neutral: {
    bg: 'rgba(148, 163, 184, 0.16)',
    color: '#94a3b8',
    border: 'rgba(148, 163, 184, 0.32)',
  },
};

export function MemberStatusBadge({ status }: { status: AthleteMembershipSummary['status'] }) {
  const meta = membershipBadgeMeta(status);
  const style = TONE_STYLES[meta.tone];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: '0.03em',
        lineHeight: 1.4,
        background: style.bg,
        color: style.color,
        border: `1px solid ${style.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {meta.label}
    </span>
  );
}

export function MemberEntitlementMeta({
  membership,
}: {
  membership: AthleteMembershipSummary;
}) {
  const credits = formatMembershipCreditsSummary(membership);
  const pauseWindow =
    membership.pauseStart && membership.pauseEnd
      ? `Pause ${formatPackDate(membership.pauseStart)} – ${formatPackDate(membership.pauseEnd)}`
      : null;

  const parts = [membership.planName, credits, pauseWindow].filter(Boolean);
  if (parts.length === 0) return null;

  return (
    <span
      style={{
        display: 'block',
        fontSize: 12,
        opacity: 0.82,
        marginTop: 2,
      }}
    >
      {parts.join(' · ')}
    </span>
  );
}
