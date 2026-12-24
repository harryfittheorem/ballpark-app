'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { Chip, KPICard, OCard, SectionHeader } from '@/components/owner/ui';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import type {
  ContactedMode,
  LeadConversionReport,
  LeadDrillItem,
} from '@/lib/crm/lead-conversion';
import {
  ArrowRight,
  CalendarCheck,
  Clock,
  Download,
  Phone,
  PhoneCall,
  PhoneMissed,
  TrendingUp,
  UserCheck,
  Users,
  Zap,
} from 'lucide-react';

type DatePreset = 'today' | 'last_7' | 'last_30' | 'this_month' | 'last_90' | 'custom';

type DrillSelection = {
  title: string;
  subtitle: string;
  threadIds: string[];
};

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '7px 10px',
  fontSize: 13,
  fontFamily: fonts.body,
};

function isoDateInTz(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch { /* fallback */ }
  return date.toISOString().slice(0, 10);
}

function computePresetDates(preset: Exclude<DatePreset, 'custom'>, timeZone: string): { from: string; to: string } {
  const now = new Date();
  const to = isoDateInTz(now, timeZone);
  if (preset === 'today') return { from: to, to };
  if (preset === 'this_month') return { from: `${to.slice(0, 7)}-01`, to };
  const days = preset === 'last_7' ? 7 : preset === 'last_30' ? 30 : 90;
  const fromDate = new Date(now.getTime() - (days - 1) * 86_400_000);
  return { from: isoDateInTz(fromDate, timeZone), to };
}

function fmtPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

function fmtNum(value: number | null, digits = 1): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

function fmtDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (hrs < 24) return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days}d ${remHrs}h` : `${days}d`;
}

function fmtHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 24) return `${hours.toFixed(1)} hrs`;
  return `${(hours / 24).toFixed(1)} days`;
}

function fmtDays(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return '—';
  if (days < 1) return `${Math.round(days * 24)} hrs`;
  return `${days.toFixed(1)} days`;
}

function fmtShortDate(iso: string, timeZone: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(dt);
  } catch {
    return iso.slice(0, 16);
  }
}

export function CRMLeadConversionReport({
  locationId,
  timezone,
  preview,
  onOpenThread,
}: {
  locationId: string;
  timezone: string;
  preview: boolean;
  onOpenThread: (threadId: string) => void;
}) {
  const tz = timezone || 'America/Chicago';
  const initialRange = useMemo(() => computePresetDates('last_30', tz), [tz]);

  const [preset, setPreset] = useState<DatePreset>('last_30');
  const [dateFrom, setDateFrom] = useState(initialRange.from);
  const [dateTo, setDateTo] = useState(initialRange.to);
  const [source, setSource] = useState('');
  const [businessHoursOnly, setBusinessHoursOnly] = useState(true);
  const [contactedMode, setContactedMode] = useState<ContactedMode>('call_and_sms');

  const [report, setReport] = useState<LeadConversionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [drill, setDrill] = useState<DrillSelection | null>(null);

  const buildUrl = useCallback(
    (extra = '') => {
      const params = new URLSearchParams();
      params.set('location_id', locationId);
      if (dateFrom) params.set('date_from', dateFrom);
      if (dateTo) params.set('date_to', dateTo);
      if (source) params.set('source', source);
      if (businessHoursOnly) params.set('business_hours_only', '1');
      params.set('contacted_mode', contactedMode);
      if (preview) params.set('preview', '1');
      if (extra) params.set('export', extra);
      return `/api/crm/lead-conversion?${params.toString()}`;
    },
    [locationId, dateFrom, dateTo, source, businessHoursOnly, contactedMode, preview]
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(buildUrl(), { credentials: 'include', cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || 'Could not load Lead Conversion report');
      setReport(body as LeadConversionReport);
      setDrill(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Lead Conversion report');
    } finally {
      setLoading(false);
    }
  }, [buildUrl]);

  // Fetch the file so a failed export shows a message instead of saving an error body as a download.
  const downloadCsv = useCallback(async () => {
    setExportError(null);
    try {
      const res = await fetch(buildUrl('csv'), { credentials: 'include', cache: 'no-store' });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !/csv/i.test(type)) {
        setExportError('The export could not be created. Sign in again or reload the page, then try again.');
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      const name = /filename="?([^";]+)"?/i.exec(res.headers.get('content-disposition') || '')?.[1];
      link.href = url;
      link.download = name || 'lead-conversion.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError('The export could not be created. Check your connection and try again.');
    }
  }, [buildUrl]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const applyPreset = (next: DatePreset) => {
    setPreset(next);
    if (next !== 'custom') {
      const range = computePresetDates(next, tz);
      setDateFrom(range.from);
      setDateTo(range.to);
    }
  };

  const leadMap = useMemo(() => {
    const map = new Map<string, LeadDrillItem>();
    for (const item of report?.leads ?? []) map.set(item.thread_id, item);
    return map;
  }, [report]);

  const drillLeads = useMemo(() => {
    if (!drill) return [];
    return drill.threadIds.map((id) => leadMap.get(id)).filter((x): x is LeadDrillItem => Boolean(x));
  }, [drill, leadMap]);

  if (loading && !report) {
    return <GlassInlineLoading label="Calculating lead conversion metrics…" />;
  }

  if (error && !report) {
    return (
      <OCard>
        <div role="alert" style={{ fontSize: 13, color: brand.text }}>{error}</div>
        <button type="button" onClick={() => void loadReport()} style={{ ...controlStyle, marginTop: 10, cursor: 'pointer' }}>
          Retry
        </button>
      </OCard>
    );
  }

  if (!report) return null;

  const { funnel, speed_to_lead: speed, calling, velocity } = report;

  const funnelStages: Array<{
    key: string;
    label: string;
    count: number;
    rateLabel: string;
    rateValue: string;
    accent?: boolean;
    threadIds: string[];
  }> = [
    {
      key: 'leads_in',
      label: 'Leads In',
      count: funnel.leads_in,
      rateLabel: 'Cohort total',
      rateValue: '100%',
      threadIds: report.drilldowns.leads_in,
    },
    {
      key: 'contacted',
      label: contactedMode === 'call_only' ? 'Called' : 'Contacted',
      count: funnel.contacted,
      rateLabel: contactedMode === 'call_only' ? 'Called rate' : 'Contact rate',
      rateValue: fmtPct(funnel.contact_rate),
      threadIds: report.drilldowns.contacted,
    },
    {
      key: 'scheduled',
      label: 'Scheduled',
      count: funnel.scheduled,
      rateLabel: 'Booking rate',
      rateValue: fmtPct(funnel.booking_rate),
      threadIds: report.drilldowns.scheduled,
    },
    {
      key: 'showed_up',
      label: 'Showed Up',
      count: funnel.showed_up,
      rateLabel: 'Show rate',
      rateValue: fmtPct(funnel.show_rate),
      threadIds: report.drilldowns.showed_up,
    },
    {
      key: 'converted',
      label: 'New Customers',
      count: funnel.converted,
      rateLabel: 'Close rate',
      rateValue: fmtPct(funnel.close_rate),
      accent: true,
      threadIds: report.drilldowns.converted,
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Filter Bar */}
      <OCard>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {([
              ['today', 'Today'],
              ['last_7', 'Last 7d'],
              ['last_30', 'Last 30d'],
              ['this_month', 'This month'],
              ['last_90', 'Last 90d'],
              ['custom', 'Custom'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                style={{
                  ...controlStyle,
                  cursor: 'pointer',
                  padding: '6px 11px',
                  fontSize: 12,
                  fontWeight: preset === key ? 700 : 500,
                  background: preset === key ? brand.goldDeep : brand.surfaceAlt,
                  color: preset === key ? brand.dark : brand.text,
                  borderColor: preset === key ? brand.goldDeep : brand.border,
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <select
              aria-label="Filter by lead source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              style={controlStyle}
            >
              <option value="">All sources</option>
              {report.available_sources.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>

            <select
              aria-label="Contacted definition"
              value={contactedMode}
              onChange={(e) => setContactedMode(e.target.value as ContactedMode)}
              style={controlStyle}
            >
              <option value="call_and_sms">Contacted: Calls + Staff SMS</option>
              <option value="call_only">Contacted: Calls only</option>
            </select>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: brand.textMuted,
                cursor: 'pointer',
                padding: '6px 10px',
                borderRadius: 8,
                border: `1px solid ${brand.border}`,
                background: brand.surfaceAlt,
              }}
            >
              <input
                type="checkbox"
                checked={businessHoursOnly}
                onChange={(e) => setBusinessHoursOnly(e.target.checked)}
              />
              Business hours speed ({report.window.business_hours_start}am–{report.window.business_hours_end - 12}pm)
            </label>

            <button
              type="button"
              onClick={() => void downloadCsv()}
              style={{
                ...controlStyle,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                textDecoration: 'none', cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              <Download size={14} />
              Export CSV
            </button>
            {exportError && <span role="alert" style={{ color: brand.danger, fontSize: 12 }}>{exportError}</span>}
          </div>
        </div>

        {preset === 'custom' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12, alignItems: 'center' }}>
            <label style={{ fontSize: 12, color: brand.textMuted, display: 'flex', alignItems: 'center', gap: 6 }}>
              From
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} style={controlStyle} />
            </label>
            <label style={{ fontSize: 12, color: brand.textMuted, display: 'flex', alignItems: 'center', gap: 6 }}>
              To
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} style={controlStyle} />
            </label>
          </div>
        )}

        {report.data_notes.length > 0 && (
          <div style={{ marginTop: 10, fontSize: 12, color: brand.textMuted }}>
            {report.data_notes.join(' ')}
          </div>
        )}
      </OCard>

      {/* Section 1: Conversion Funnel */}
      <OCard>
        <SectionHeader
          title="Lead Conversion Funnel"
          subtitle={`Leads captured ${report.window.from} – ${report.window.to} (${report.window.timezone}) · Overall lead-to-customer rate: ${fmtPct(funnel.overall_conversion_rate)} · Click any stage to inspect leads.`}
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 10,
            alignItems: 'stretch',
          }}
        >
          {funnelStages.map((stage, idx) => {
            const barPct = funnel.leads_in > 0 ? Math.max(4, Math.round((stage.count / funnel.leads_in) * 100)) : 0;
            return (
              <button
                key={stage.key}
                type="button"
                onClick={() =>
                  setDrill({
                    title: stage.label,
                    subtitle: `${stage.count} lead${stage.count === 1 ? '' : 's'} in this stage`,
                    threadIds: stage.threadIds,
                  })
                }
                style={{
                  textAlign: 'left',
                  padding: '14px 14px 12px',
                  borderRadius: 10,
                  border: `1px solid ${stage.accent ? brand.goldDeep : brand.border}`,
                  background: brand.surfaceAlt,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  position: 'relative',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted, fontWeight: 700 }}>
                    {idx + 1}. {stage.label}
                  </span>
                  {idx < funnelStages.length - 1 && (
                    <ArrowRight size={13} style={{ color: brand.textMuted, opacity: 0.6 }} />
                  )}
                </div>
                <div
                  style={{
                    fontSize: 28,
                    fontWeight: 700,
                    fontFamily: fonts.display,
                    color: stage.accent ? brand.gold : brand.text,
                    lineHeight: 1.1,
                  }}
                >
                  {stage.count}
                </div>
                <div style={{ height: 4, borderRadius: 99, background: brand.border, overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${barPct}%`,
                      height: '100%',
                      background: stage.accent ? brand.gold : brand.goldDeep,
                      borderRadius: 99,
                    }}
                  />
                </div>
                <div style={{ fontSize: 12, color: brand.textMuted }}>
                  {stage.rateLabel}: <strong style={{ color: brand.text }}>{stage.rateValue}</strong>
                </div>
              </button>
            );
          })}
        </div>

        {/* Actionable Drop-off Follow-up Lists */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 600 }}>Action lists:</span>
          <button
            type="button"
            onClick={() =>
              setDrill({
                title: 'Leads Never Called',
                subtitle: `${report.drilldowns.never_called.length} leads in this cohort with 0 outbound calls`,
                threadIds: report.drilldowns.never_called,
              })
            }
            style={{
              ...controlStyle,
              cursor: 'pointer',
              fontSize: 12,
              borderColor: report.drilldowns.never_called.length > 0 ? '#d97706' : brand.border,
            }}
          >
            Never called: <strong>{report.drilldowns.never_called.length}</strong>
          </button>
          <button
            type="button"
            onClick={() =>
              setDrill({
                title: 'No-Shows',
                subtitle: `${report.drilldowns.no_show.length} scheduled leads marked no-show (${fmtPct(funnel.no_show_rate)} of scheduled)`,
                threadIds: report.drilldowns.no_show,
              })
            }
            style={{ ...controlStyle, cursor: 'pointer', fontSize: 12 }}
          >
            No-shows: <strong>{funnel.no_show}</strong> ({fmtPct(funnel.no_show_rate)})
          </button>
          <button
            type="button"
            onClick={() =>
              setDrill({
                title: 'Showed Up · Not Converted',
                subtitle: `${report.drilldowns.showed_not_converted.length} leads attended their appointment but haven't joined yet`,
                threadIds: report.drilldowns.showed_not_converted,
              })
            }
            style={{ ...controlStyle, cursor: 'pointer', fontSize: 12 }}
          >
            Showed, not converted: <strong>{report.drilldowns.showed_not_converted.length}</strong>
          </button>
          {funnel.cancelled > 0 && (
            <span style={{ fontSize: 12, color: brand.textMuted }}>
              · Cancelled: {funnel.cancelled} ({fmtPct(funnel.cancel_rate)})
            </span>
          )}
        </div>
      </OCard>

      {/* Interactive Drilldown Panel */}
      {drill && (
        <OCard>
          <SectionHeader
            title={drill.title}
            subtitle={drill.subtitle}
            action={
              <button type="button" onClick={() => setDrill(null)} style={{ ...controlStyle, cursor: 'pointer', fontSize: 12 }}>
                Close list
              </button>
            }
          />
          {drillLeads.length === 0 ? (
            <div style={{ fontSize: 13, color: brand.textMuted }}>No leads in this list.</div>
          ) : (
            <div className="gx-table-wrap" style={{ overflowX: 'auto' }}>
              <table className="gx-table" style={{ width: '100%', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                    <th>Lead</th>
                    <th>Source</th>
                    <th>Captured</th>
                    <th>First Call</th>
                    <th>Calls (Conn.)</th>
                    <th>Appointment</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {drillLeads.slice(0, 100).map((item) => (
                    <tr key={item.thread_id} style={{ borderTop: `1px solid ${brand.border}` }}>
                      <td style={{ fontWeight: 600 }}>
                        <div>{item.name}</div>
                        {item.phone && <div style={{ fontSize: 11, color: brand.textMuted }}>{item.phone}</div>}
                      </td>
                      <td>{item.source}</td>
                      <td>{fmtShortDate(item.created_at, report.window.timezone)}</td>
                      <td>{fmtDuration(item.first_call_seconds)}</td>
                      <td>{item.call_attempts} ({item.connected_calls})</td>
                      <td>
                        <Chip
                          size="sm"
                          color={
                            item.appointment_status === 'completed'
                              ? 'success'
                              : item.appointment_status === 'no_show'
                                ? 'warning'
                                : 'default'
                          }
                        >
                          {item.appointment_status === 'none' ? 'Not booked' : item.appointment_status.replace('_', ' ')}
                        </Chip>
                      </td>
                      <td>
                        {item.converted ? (
                          <Chip size="sm" color="success">Customer</Chip>
                        ) : (
                          <span style={{ color: brand.textMuted, fontSize: 12 }}>{item.stage}</span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => onOpenThread(item.thread_id)}
                          style={{ ...controlStyle, cursor: 'pointer', fontSize: 12, padding: '4px 10px' }}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </OCard>
      )}

      {/* Section 2: Speed to Lead */}
      <div>
        <SectionHeader
          title="Speed to Lead"
          subtitle={
            businessHoursOnly
              ? `Evaluating ${speed.evaluated_leads} business-hours leads (${speed.after_hours_leads} after-hours leads excluded). Human calls are tracked separately from automated texts.`
              : `Evaluating all ${speed.evaluated_leads} leads (${speed.business_hours_leads} business hours · ${speed.after_hours_leads} after hours).`
          }
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          <KPICard
            label="Median Speed to Lead"
            value={fmtDuration(speed.median_first_call_seconds)}
            icon={Clock}
            color="gold"
            deltaLabel={`Average first call: ${fmtDuration(speed.avg_first_call_seconds)}`}
          />
          <KPICard
            label="Called in < 5 Min"
            value={fmtPct(speed.called_under_5m_rate)}
            icon={Zap}
            color={speed.called_under_5m_rate !== null && speed.called_under_5m_rate >= 0.5 ? 'success' : 'warning'}
            deltaLabel={`${speed.called_under_5m_count} of ${speed.evaluated_leads} leads`}
          />
          <KPICard
            label="First Human Touch"
            value={fmtDuration(speed.median_first_human_touch_seconds)}
            icon={UserCheck}
            deltaLabel="Median first call or staff SMS"
          />
          <KPICard
            label="First Automated SMS"
            value={fmtDuration(speed.median_first_auto_sms_seconds)}
            icon={TrendingUp}
            deltaLabel="Workflow auto-response (separate)"
          />
        </div>

        <OCard style={{ marginTop: 12 }}>
          <SectionHeader
            title="Response Speed vs. Booking Rate"
            subtitle="See how quickly calling a lead impacts whether they book and convert. Click a row to view those leads."
          />
          <div className="gx-table-wrap" style={{ overflowX: 'auto' }}>
            <table className="gx-table" style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                  <th>First Call Speed</th>
                  <th>Leads</th>
                  <th>Share</th>
                  <th>Booked</th>
                  <th>Booking Rate</th>
                  <th>New Customers</th>
                  <th>Conv. Rate</th>
                </tr>
              </thead>
              <tbody>
                {speed.buckets.map((b) => (
                  <tr
                    key={b.key}
                    onClick={() =>
                      setDrill({
                        title: `Speed to Lead: ${b.label}`,
                        subtitle: `${b.leads} lead${b.leads === 1 ? '' : 's'} in this speed bucket`,
                        threadIds: b.thread_ids,
                      })
                    }
                    style={{ borderTop: `1px solid ${brand.border}`, cursor: 'pointer' }}
                  >
                    <td style={{ fontWeight: 700, color: b.key === 'under_5m' ? brand.gold : brand.text }}>{b.label}</td>
                    <td>{b.leads}</td>
                    <td style={{ color: brand.textMuted }}>{fmtPct(b.share)}</td>
                    <td>{b.booked}</td>
                    <td style={{ fontWeight: 600 }}>{fmtPct(b.booking_rate)}</td>
                    <td>{b.converted}</td>
                    <td>{fmtPct(b.conversion_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </OCard>
      </div>

      {/* Section 3: Calling Performance & Velocity */}
      <div>
        <SectionHeader
          title="Calling Performance & Sales Velocity"
          subtitle={`Median time to book: ${fmtHours(velocity.median_hours_to_book)} · Median time to convert: ${fmtDays(velocity.median_days_to_convert)}`}
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          <KPICard
            label="Leads Called"
            value={fmtPct(calling.called_rate)}
            icon={Phone}
            color={calling.leads_never_called > 0 ? 'warning' : 'success'}
            deltaLabel={`${calling.leads_called} called · ${calling.leads_never_called} never called`}
          />
          <KPICard
            label="Answer Rate"
            value={fmtPct(calling.connect_rate)}
            icon={PhoneCall}
            deltaLabel={`${calling.connected_calls} connected of ${calling.total_calls} calls`}
          />
          <KPICard
            label="Avg. Attempts (Unbooked)"
            value={fmtNum(calling.avg_attempts_unbooked, 1)}
            icon={PhoneMissed}
            deltaLabel={`Overall avg: ${fmtNum(calling.avg_attempts_per_lead, 1)} calls / lead`}
          />
          <KPICard
            label="Avg. Call Duration"
            value={fmtDuration(calling.avg_connected_duration_seconds)}
            icon={CalendarCheck}
            deltaLabel={`Avg. calls to book: ${fmtNum(calling.avg_calls_to_book, 1)}`}
          />
        </div>

        <OCard style={{ marginTop: 12 }}>
          <SectionHeader
            title="Calling Performance by Rep"
            subtitle="See who is calling leads, who connects most often, and whose calls convert into bookings and new customers."
          />
          <div className="gx-table-wrap" style={{ overflowX: 'auto' }}>
            <table className="gx-table" style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                  <th>Rep</th>
                  <th>Leads</th>
                  <th>Calls Made</th>
                  <th>Connected</th>
                  <th>Answer Rate</th>
                  <th>Avg. Duration</th>
                  <th>Median Speed</th>
                  <th>&lt; 5m %</th>
                  <th>Booked</th>
                  <th>New Customers</th>
                </tr>
              </thead>
              <tbody>
                {report.by_staff.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ color: brand.textMuted }}>
                      No rep calling or lead ownership activity recorded in this date range.
                    </td>
                  </tr>
                ) : (
                  report.by_staff.map((row) => (
                    <tr key={row.staff_id} style={{ borderTop: `1px solid ${brand.border}` }}>
                      <td style={{ fontWeight: 700 }}>{row.name}</td>
                      <td>{row.leads_handled}</td>
                      <td>{row.calls_made}</td>
                      <td>{row.connected_calls}</td>
                      <td>{fmtPct(row.connect_rate)}</td>
                      <td>{fmtDuration(row.avg_connected_duration_seconds)}</td>
                      <td>{fmtDuration(row.median_speed_seconds)}</td>
                      <td>{fmtPct(row.under_5m_rate)}</td>
                      <td>{row.booked} ({fmtPct(row.booking_rate)})</td>
                      <td style={{ fontWeight: 700, color: brand.gold }}>{row.converted}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </OCard>
      </div>

      {/* Section 4: Breakdown by Lead Source */}
      <OCard>
        <SectionHeader
          title="Conversion by Lead Source"
          subtitle="Compare lead quality vs. follow-up speed across every acquisition channel."
        />

        <div className="gx-table-wrap" style={{ overflowX: 'auto' }}>
          <table className="gx-table" style={{ width: '100%', fontSize: 13 }}>
            <thead>
              <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                <th>Source</th>
                <th>Leads</th>
                <th>Called %</th>
                <th>&lt; 5m %</th>
                <th>Booked</th>
                <th>Book %</th>
                <th>Show %</th>
                <th>Close %</th>
                <th>New Customers</th>
              </tr>
            </thead>
            <tbody>
              {report.by_source.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ color: brand.textMuted }}>No leads in this date range.</td>
                </tr>
              ) : (
                report.by_source.map((row) => (
                  <tr key={row.source} style={{ borderTop: `1px solid ${brand.border}` }}>
                    <td style={{ fontWeight: 700 }}>{row.source}</td>
                    <td>{row.leads}</td>
                    <td>{fmtPct(row.called_rate)}</td>
                    <td>{fmtPct(row.under_5m_rate)}</td>
                    <td>{row.booked}</td>
                    <td>{fmtPct(row.booking_rate)}</td>
                    <td>{fmtPct(row.show_rate)}</td>
                    <td>{fmtPct(row.close_rate)}</td>
                    <td style={{ fontWeight: 700, color: brand.gold }}>
                      {row.converted} ({fmtPct(row.overall_rate)})
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </OCard>

      {/* Top Lost Reasons */}
      {report.loss_reasons.length > 0 && (
        <OCard>
          <SectionHeader
            title="Top Lost Reasons"
            subtitle="Recorded reasons when leads in this cohort were marked Lost."
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {report.loss_reasons.map((item) => (
              <div
                key={item.reason}
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: `1px solid ${brand.border}`,
                  background: brand.surfaceAlt,
                  fontSize: 13,
                }}
              >
                <strong>{item.reason}</strong>{' '}
                <span style={{ color: brand.textMuted }}>
                  · {item.count} ({fmtPct(item.share)})
                </span>
              </div>
            ))}
          </div>
        </OCard>
      )}
    </div>
  );
}
