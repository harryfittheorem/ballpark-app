'use client';

import { brand, fonts } from '@/lib/ownerBrandTokens';
import { PageHeader, OCard, Chip } from '@/components/owner/ui';
import { CalendarClock } from 'lucide-react';

type Appointment = {
  id: string;
  start: string | null;
  end: string | null;
  status: string;
  notes: string | null;
  sessionType: string;
  kidName: string;
  location: string;
};

type Props = { appointments: Appointment[] };

function statusColor(status: string): 'success' | 'warning' | 'danger' | 'default' {
  if (status === 'confirmed' || status === 'completed') return 'success';
  if (status === 'cancelled') return 'danger';
  if (status === 'pending') return 'warning';
  return 'default';
}

export function AppointmentsContent({ appointments }: Props) {
  const upcoming = appointments.filter(a => a.status !== 'cancelled' && a.start && new Date(a.start) >= new Date());
  const past     = appointments.filter(a => a.status === 'completed' || (a.start && new Date(a.start) < new Date()));

  return (
    <div>
      <PageHeader
        title="Appointments"
        subtitle="Prospect sessions and consultations booked through the CRM"
      />

      <div style={{ padding: '0 clamp(14px, 3vw, 30px) 32px' }}>
        {appointments.length === 0 ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <CalendarClock size={40} color={brand.goldDeep} style={{ marginBottom: 12, opacity: 0.7 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 6 }}>No appointments yet</div>
            <div style={{ fontSize: 13, color: brand.textMuted, lineHeight: 1.6 }}>
              Prospect appointments appear here when leads book through the CRM intake calendar.
            </div>
          </OCard>
        ) : (
          <>
            {upcoming.length > 0 && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: brand.goldDeep, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 10 }}>
                  Upcoming ({upcoming.length})
                </div>
                <OCard style={{ marginBottom: 24 }}>
                  <div className="portal-table-scroll gx-table-wrap gx-table-wrap--bare">
                  <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: `2px solid ${brand.border}` }}>
                        {['Prospect / Athlete', 'Date & Time', 'Type', 'Location', 'Status', 'Notes'].map(h => (
                          <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontSize: 10, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.6, textTransform: 'uppercase' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {upcoming.map((a, i) => (
                        <tr key={a.id} style={{ borderBottom: i < upcoming.length - 1 ? `1px solid ${brand.border}` : 'none' }}>
                          <td style={{ padding: '12px 14px', fontWeight: 600, color: brand.text }}>{a.kidName}</td>
                          <td style={{ padding: '12px 14px', color: brand.textMuted, fontSize: 12, fontFamily: fonts.mono }}>
                            {a.start ? new Date(a.start).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}
                          </td>
                          <td style={{ padding: '12px 14px', color: brand.textMuted }}>{a.sessionType}</td>
                          <td style={{ padding: '12px 14px', color: brand.textMuted }}>{a.location}</td>
                          <td style={{ padding: '12px 14px' }}>
                            <Chip color={statusColor(a.status)}>{a.status}</Chip>
                          </td>
                          <td style={{ padding: '12px 14px', color: brand.textMuted, fontSize: 12, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {a.notes ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </OCard>
              </>
            )}

            {past.length > 0 && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 10 }}>
                  Past ({past.length})
                </div>
                <OCard>
                  <div className="portal-table-scroll gx-table-wrap gx-table-wrap--bare">
                  <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: `2px solid ${brand.border}` }}>
                        {['Prospect / Athlete', 'Date', 'Type', 'Location', 'Status'].map(h => (
                          <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontSize: 10, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.6, textTransform: 'uppercase' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {past.slice(0, 20).map((a, i) => (
                        <tr key={a.id} style={{ borderBottom: i < Math.min(past.length, 20) - 1 ? `1px solid ${brand.border}` : 'none', opacity: 0.7 }}>
                          <td style={{ padding: '10px 14px', fontWeight: 600, color: brand.text }}>{a.kidName}</td>
                          <td style={{ padding: '10px 14px', color: brand.textMuted, fontSize: 12 }}>
                            {a.start ? new Date(a.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                          </td>
                          <td style={{ padding: '10px 14px', color: brand.textMuted }}>{a.sessionType}</td>
                          <td style={{ padding: '10px 14px', color: brand.textMuted }}>{a.location}</td>
                          <td style={{ padding: '10px 14px' }}>
                            <Chip color={statusColor(a.status)}>{a.status}</Chip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </OCard>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
