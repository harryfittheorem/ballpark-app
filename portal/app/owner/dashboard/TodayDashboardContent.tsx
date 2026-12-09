'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { brand, withAlpha } from '@/lib/ownerBrandTokens';
import { KPICard, OButton, PageHeader, SectionHeader, OCard, Chip, Notice } from '@/components/owner/ui';
import { EmptyState } from '@/components/ui/EmptyState';
import { Calendar, DollarSign, Users, Clock, ChevronRight, CheckSquare, Square, ClipboardList } from 'lucide-react';
import { PlayerLink } from '@/components/owner/PlayerLink';
import type { TodayAtAGlanceData, TodayBooking, UpcomingBooking, OwnerNotification } from '@/lib/supabase/ownerQueries';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const m = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return m > 0 ? `${h12}:${String(m).padStart(2, '0')} ${ampm}` : `${h12} ${ampm}`;
}

function hourLabel(iso: string): string {
  const h = new Date(iso).getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12  = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${h12} ${ampm}`;
}

function groupByHour(bookings: TodayBooking[]): Array<{ hour: string; items: TodayBooking[] }> {
  const map = new Map<string, TodayBooking[]>();
  for (const b of bookings) {
    const key = hourLabel(b.scheduledStart);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(b);
  }
  return Array.from(map.entries()).map(([hour, items]) => ({ hour, items }));
}

type StatusInfo = { label: string; chipColor: 'success' | 'gold' | 'warning' | 'danger' | 'default' };

function statusInfo(status: string): StatusInfo {
  switch (status) {
    case 'completed':  return { label: 'Completed',  chipColor: 'success' };
    case 'confirmed':  return { label: 'Upcoming',   chipColor: 'gold'    };
    case 'pending':    return { label: 'Pending',    chipColor: 'warning' };
    case 'cancelled':  return { label: 'Cancelled',  chipColor: 'danger'  };
    case 'no_show':    return { label: 'No Show',    chipColor: 'danger'  };
    default:           return { label: status,       chipColor: 'default' };
  }
}

const SESSION_TYPE_COLORS: Record<string, string> = {
  'Private':     brand.goldDeep,
  'Group':       brand.info,
  'Cage Rental': brand.textMuted,
};

// ── Sub-components ────────────────────────────────────────────────────────────

function typeCode(sessionType: string) {
  return sessionType === 'Private' ? 'PRV' : sessionType === 'Group' ? 'GRP' : 'CGE';
}

function BookingRow({ b, index }: { b: TodayBooking; index: number }) {
  const si = statusInfo(b.status);
  const typeColor = SESSION_TYPE_COLORS[b.sessionType] ?? brand.textMuted;
  const isCancelled = b.status === 'cancelled' || b.status === 'no_show';

  return (
    <div className={`gx-today-row ${isCancelled ? 'is-cancelled' : ''}`} style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}>
      <span className="gx-today-type" style={{ color: typeColor, background: withAlpha(typeColor, '22'), borderColor: withAlpha(typeColor, '44') }}>
        {typeCode(b.sessionType)}
      </span>
      <div className="gx-today-main">
        <strong><PlayerLink name={b.kidName} reference={b} /></strong>
        <small>{b.coachName}{b.cage ? ` · ${b.cage}` : ''}</small>
      </div>
      <Chip color={si.chipColor} size="sm">{si.label}</Chip>
    </div>
  );
}

function UpcomingRow({ b }: { b: UpcomingBooking }) {
  const si = statusInfo(b.status);
  const typeColor = SESSION_TYPE_COLORS[b.sessionType] ?? brand.textMuted;

  return (
    <div className="gx-today-row gx-today-row--compact">
      <span className="gx-today-stripe" style={{ background: typeColor }} />
      <div className="gx-today-main">
        <strong><PlayerLink name={b.kidName} reference={b} /></strong>
        <small>{b.sessionType} · {b.coachName}</small>
      </div>
      <div className="gx-today-when">
        <small>{formatTime(b.scheduledStart)}</small>
        <Chip color={si.chipColor} size="sm">{si.label}</Chip>
      </div>
    </div>
  );
}

// ── Notification Banners ──────────────────────────────────────────────────────

function NotificationBanners({ notifications }: { notifications: OwnerNotification[] }) {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  if (notifications.length === 0) return null;
  const visible = notifications.filter(n => !dismissed.has(n.id));
  if (visible.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', marginBottom: 12 }}>
      {visible.map(n => (
        <Notice key={n.id} tone={n.severity === 'critical' ? 'danger' : n.severity === 'warning' ? 'warning' : 'info'} title={n.title}
          onDismiss={() => setDismissed(prev => new Set([...prev, n.id]))}>
          <span className="gx-muted" style={{ fontSize: 12 }}>{n.body}</span>
          {n.ctaLabel && n.ctaHref && (
            <div><a href={n.ctaHref} className="gx-link" style={{ paddingTop: 6 }}>{n.ctaLabel} →</a></div>
          )}
        </Notice>
      ))}
    </div>
  );
}

// ── GM Daily Checklist ────────────────────────────────────────────────────────

const BASE_CHECKLIST_ITEMS = [
  { key: 'review_schedule',    label: 'Review today\'s full schedule',      note: 'Confirm all sessions are staffed and cages are assigned' },
  { key: 'check_payments',     label: 'Check for failed payments',           note: 'Follow up with members on billing errors' },
  { key: 'review_at_risk',     label: 'Review at-risk members',              note: 'Reach out to anyone 14+ days without a session' },
  { key: 'send_reeval',        label: 'Send re-evaluation reminders',        note: '' },
  { key: 'google_reviews',     label: 'Respond to / request Google reviews', note: 'Reply to new reviews; ask recent completions to leave one' },
  { key: 'coach_checkin',      label: 'Coach check-in complete',             note: 'Confirm all coaches have reviewed their schedules' },
  { key: 'bank_deposit',       label: 'Verify EFT / bank deposits settled',  note: 'Confirm payment batch settled overnight' },
  { key: 'cancellation_queue', label: 'Review cancellation / pause queue',   note: 'Follow up on any pending cancellation requests' },
  { key: 'anniversaries',      label: 'Member anniversaries today / this week', note: '' },
] as const;

type ChecklistKey = typeof BASE_CHECKLIST_ITEMS[number]['key'];

function todayKey() {
  const d = new Date();
  return `gm_checklist_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function GMChecklist({ preChargeReevalCount, anniversaryCount }: { preChargeReevalCount: number; anniversaryCount: number }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const stored = localStorage.getItem(todayKey());
      if (stored) setChecked(JSON.parse(stored) as Record<string, boolean>);
    } catch { /* ignore */ }
  }, []);

  function toggle(key: ChecklistKey) {
    setChecked(prev => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem(todayKey(), JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  const CHECKLIST_ITEMS = BASE_CHECKLIST_ITEMS.map(item => {
    if (item.key === 'send_reeval') {
      return { ...item, note: preChargeReevalCount > 0 ? `${preChargeReevalCount} member${preChargeReevalCount !== 1 ? 's' : ''} billing in ≤10 days with no recent re-eval` : 'No members due for re-eval before next billing' };
    }
    if (item.key === 'anniversaries') {
      return { ...item, note: anniversaryCount > 0 ? `${anniversaryCount} member${anniversaryCount !== 1 ? 's have' : ' has'} an anniversary this week — send a congratulations!` : 'No anniversaries this week' };
    }
    return item;
  });
  const doneCount = CHECKLIST_ITEMS.filter(i => checked[i.key]).length;
  const total = CHECKLIST_ITEMS.length;
  const pct = Math.round((doneCount / total) * 100);

  return (
    <OCard padding={0}>
      <div className="gx-checklist-head">
        <span className="gx-glance-icon"><ClipboardList size={15} aria-hidden="true" /></span>
        <div style={{ flex: 1 }}>
          <div className="gx-section-title" style={{ fontSize: 15 }}>GM Daily Checklist</div>
          <div className="gx-meta">{doneCount} of {total} complete</div>
        </div>
        <Chip color={pct === 100 ? 'success' : 'gold'}>{pct}%</Chip>
      </div>
      <div className="gx-checklist-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Checklist progress">
        <span style={{ width: `${pct}%` }} className={pct === 100 ? 'is-done' : undefined} />
      </div>
      {CHECKLIST_ITEMS.map(item => {
        const done = !!checked[item.key];
        return (
          <button key={item.key} type="button" aria-pressed={done} onClick={() => toggle(item.key)} className={`gx-check-item ${done ? 'is-done' : ''}`}>
            {done
              ? <CheckSquare size={16} aria-hidden="true" className="gx-positive" />
              : <Square size={16} aria-hidden="true" className="gx-muted" />}
            <span>
              <strong>{item.label}</strong>
              <small>{item.note}</small>
            </span>
          </button>
        );
      })}
    </OCard>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

type Props = { data: TodayAtAGlanceData; tenantName: string; notifications?: OwnerNotification[] };

export function TodayDashboardContent({ data, tenantName, notifications = [] }: Props) {
  const router = useRouter();
  const { stats, todayBookings, upcomingBookings, preChargeReevalCount, anniversaryCount } = data;

  const now = new Date();
  const MONTHS  = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const DAYS    = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const dateStr = `${DAYS[now.getDay()]}, ${MONTHS[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;

  const hourGroups = groupByHour(todayBookings);

  const completedCount = todayBookings.filter(b => b.status === 'completed').length;
  const upcomingCount  = todayBookings.filter(b => b.status === 'confirmed' || b.status === 'pending').length;

  const upcomingByDate: Array<{ dateLabel: string; items: UpcomingBooking[] }> = [];
  const dateMap = new Map<string, UpcomingBooking[]>();
  for (const b of upcomingBookings) {
    if (!dateMap.has(b.dateLabel)) dateMap.set(b.dateLabel, []);
    dateMap.get(b.dateLabel)!.push(b);
  }
  for (const [dateLabel, items] of dateMap.entries()) {
    upcomingByDate.push({ dateLabel, items });
  }

  return (
    <div>
      <PageHeader
        title="Today at a Glance"
        subtitle={`${tenantName} · ${dateStr}`}
        actions={
          <OButton variant="secondary" icon={Calendar} onClick={() => router.push('/owner/schedule')}>
            Full Schedule
          </OButton>
        }
      />

      <div className="gx-page">
        <NotificationBanners notifications={notifications} />

        <div className="gx-kpi-grid owner-summary-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <KPICard
            label="Today's Sessions"
            value={stats.sessionsToday}
            deltaLabel={stats.sessionsToday > 0 ? `${completedCount} done · ${upcomingCount} ahead` : 'none scheduled'}
            icon={Calendar}
            color="gold"
            href="/owner/calendar"
          />
          <KPICard
            label="Collected Today"
            value={stats.collectedToday > 0 ? `$${stats.collectedToday.toLocaleString()}` : '$0'}
            deltaLabel={stats.collectedTodayCount > 0 ? `${stats.collectedTodayCount} paid payment${stats.collectedTodayCount !== 1 ? 's' : ''} today` : 'No payments collected yet today'}
            icon={DollarSign}
            color={stats.collectedToday > 0 ? 'success' : 'default'}
            href="/owner/billing?range=today#transaction-history"
          />
          <KPICard
            label="Active Members"
            value={stats.activeMembers}
            deltaLabel="Distinct families with an active membership"
            icon={Users}
            href="/owner/members?filter=active"
          />
        </div>

        <div className="owner-today-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 20, alignItems: 'start' }}>
          <div>
            <SectionHeader
              title="Today's Schedule"
              subtitle={`${todayBookings.length} booking${todayBookings.length !== 1 ? 's' : ''} · sorted by time`}
              action={<OButton variant="ghost" size="sm" onClick={() => router.push('/owner/schedule')}>Full View →</OButton>}
            />
            <OCard padding={0}>
              {hourGroups.length === 0 ? (
                <EmptyState plain icon={<Calendar size={22} />} title="No sessions scheduled today">
                  Bookings will appear here once they are created.
                </EmptyState>
              ) : (
                hourGroups.map((group, gi) => (
                  <div key={gi} className="gx-today-group">
                    <div className="gx-today-divider">
                      <Clock size={13} aria-hidden="true" />
                      <span>{group.hour}</span>
                      <i />
                      <small>{group.items.length} session{group.items.length !== 1 ? 's' : ''}</small>
                    </div>
                    {group.items.map((b, bi) => <BookingRow key={b.id} b={b} index={gi * 4 + bi} />)}
                  </div>
                ))
              )}
            </OCard>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <SectionHeader title="Daily Checklist" subtitle="Resets each morning" />
            <GMChecklist preChargeReevalCount={preChargeReevalCount} anniversaryCount={anniversaryCount} />

            <SectionHeader
              title="Next 48 Hours"
              subtitle={`${upcomingBookings.length} upcoming booking${upcomingBookings.length !== 1 ? 's' : ''}`}
              action={upcomingBookings.length > 0
                ? <OButton variant="ghost" size="sm" onClick={() => router.push('/owner/schedule')}><ChevronRight size={13} /></OButton>
                : undefined}
            />
            <OCard padding={0}>
              {upcomingByDate.length === 0 ? (
                <EmptyState plain title="No bookings in the next 48 hours" />
              ) : (
                upcomingByDate.map((group, gi) => (
                  <div key={gi} className="gx-today-group">
                    <div className="gx-today-divider is-info"><span>{group.dateLabel}</span><i /></div>
                    {group.items.map(b => <UpcomingRow key={b.id} b={b} />)}
                  </div>
                ))
              )}
            </OCard>
          </div>
        </div>
      </div>
    </div>
  );
}
