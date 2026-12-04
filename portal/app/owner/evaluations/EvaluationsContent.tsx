'use client';

import { brand, fonts } from '@/lib/ownerBrandTokens';
import { PageHeader, OCard, Chip } from '@/components/owner/ui';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { ClipboardCheck } from 'lucide-react';
import type { OwnerMember } from '@/lib/supabase/ownerQueries';

type Props = { members: OwnerMember[] };

export function EvaluationsContent({ members }: Props) {
  const sorted = [...members].sort((a, b) => (b.daysSinceReeval ?? 0) - (a.daysSinceReeval ?? 0));

  return (
    <div>
      <PageHeader
        title="Evaluations Due"
        subtitle={`${sorted.length} active member${sorted.length !== 1 ? 's' : ''} with no re-evaluation in 30+ days`}
      />

      <div style={{ padding: '0 clamp(14px, 3vw, 30px) 32px' }}>
        {sorted.length === 0 ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <ClipboardCheck size={40} color={brand.goldDeep} style={{ marginBottom: 12, opacity: 0.7 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 6 }}>All caught up!</div>
            <div style={{ fontSize: 13, color: brand.textMuted }}>No active members are overdue for a re-evaluation.</div>
          </OCard>
        ) : (
          <OCard>
            <div className="portal-table-scroll gx-table-wrap gx-table-wrap--bare">
            <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: `2px solid ${brand.border}` }}>
                  {['Athlete', 'Parent', 'Program', 'Status', 'Days Since Re-Eval', 'Last Re-Eval'].map(h => (
                    <th key={h} style={{
                      textAlign: 'left', padding: '10px 14px',
                      fontSize: 10, fontWeight: 700, color: brand.textMuted,
                      letterSpacing: 0.6, textTransform: 'uppercase',
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((m, i) => (
                  <tr key={m.id} style={{ borderBottom: i < sorted.length - 1 ? `1px solid ${brand.border}` : 'none' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                      <PlayerLink name={m.name} reference={m} />
                    </td>
                    <td style={{ padding: '12px 14px', color: brand.textMuted }}>{m.parent}</td>
                    <td style={{ padding: '12px 14px', color: brand.textMuted }}>{m.program}</td>
                    <td style={{ padding: '12px 14px' }}>
                      <Chip color={m.status === 'at-risk' ? 'danger' : m.status === 'paused' ? 'warning' : 'success'}>
                        {m.status === 'at-risk' ? 'At Risk' : m.status.charAt(0).toUpperCase() + m.status.slice(1)}
                      </Chip>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{
                        fontFamily: fonts.mono, fontWeight: 700,
                        color: (m.daysSinceReeval ?? 0) > 60 ? brand.danger : brand.warning,
                      }}>
                        {m.daysSinceReeval != null ? `${m.daysSinceReeval}d` : 'Never'}
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px', color: brand.textMuted, fontSize: 12 }}>
                      {m.lastReevalDate
                        ? new Date(m.lastReevalDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </OCard>
        )}
      </div>
    </div>
  );
}
