'use client';

import { useState } from 'react';
import { CalendarX, ChevronDown, ClipboardList } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatTile } from '@/components/ui/StatTile';
import { Initials } from '@/components/staff/StaffUI';

export type CoachSession = {
  id: string;
  scheduled_start: string;
  scheduled_end: string;
  cage_number: string | null;
  status: string;
  attended_at: string | null;
  kid_first_name: string | null;
  kid_last_name: string | null;
  kid_age_group: string | null;
  session_type_name: string | null;
  pending_assignments: number;
  last_session_notes: string | null;
};

type GroupedSession = {
  slot: string;
  bookings: CoachSession[];
};

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  confirmed: { label: 'Not Yet', tone: 'accent' },
  pending: { label: 'Pending', tone: 'warning' },
  completed: { label: 'Arrived', tone: 'success' },
  no_show: { label: 'No Show', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function statusChip(status: string) {
  const s = STATUS[status] ?? { label: status, tone: 'neutral' as BadgeTone };
  return <Badge tone={s.tone} pill dot>{s.label}</Badge>;
}

function kidName(b: CoachSession): string {
  return [b.kid_first_name, b.kid_last_name].filter(Boolean).join(' ') || 'Unknown';
}

function groupBySlot(bookings: CoachSession[]): GroupedSession[] {
  const map = new Map<string, CoachSession[]>();
  for (const b of bookings) {
    const slot = b.scheduled_start.slice(0, 16);
    if (!map.has(slot)) map.set(slot, []);
    map.get(slot)!.push(b);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slot, bks]) => ({ slot, bookings: bks }));
}

function slotLabel(iso: string): string {
  const start = new Date(iso);
  const hs = start.getHours();
  const ms = start.getMinutes();
  const ampm = hs >= 12 ? 'PM' : 'AM';
  const h12s = hs > 12 ? hs - 12 : hs === 0 ? 12 : hs;
  return ms === 0 ? `${h12s}:00 ${ampm}` : `${h12s}:${String(ms).padStart(2, '0')} ${ampm}`;
}

export function CoachSessionsBoard({ sessions }: { sessions: CoachSession[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggle = (slot: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) next.delete(slot);
      else next.add(slot);
      return next;
    });

  const groups = groupBySlot(sessions);

  if (groups.length === 0) {
    return (
      <EmptyState icon={<CalendarX size={20} />} title="No sessions scheduled for you today.">
        New bookings with you will show up here.
      </EmptyState>
    );
  }

  const totalArrived = sessions.filter((b) => b.status === 'completed').length;
  const totalPending = sessions.reduce((n, b) => n + b.pending_assignments, 0);

  return (
    <div className="grid gap-5">
      <div className="st-checkin-stats">
        <StatTile label="Time slots" value={groups.length} />
        <StatTile label="Athletes" value={sessions.length} />
        <StatTile label="Arrived" value={totalArrived} />
        <StatTile label="Pending drills" value={totalPending} />
      </div>

      <div className="grid gap-3">
        {groups.map(({ slot, bookings }) => {
          const isOpen = expanded.has(slot);
          const arrivedCount = bookings.filter((b) => b.status === 'completed').length;
          const panelId = `slot-${slot.replace(/[^0-9]/g, '')}`;

          return (
            <Card key={slot} padding="none" accent className="overflow-hidden">
              {/* Session header — click to expand */}
              <button
                type="button"
                onClick={() => toggle(slot)}
                aria-expanded={isOpen}
                aria-controls={panelId}
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-[color:var(--ui-raised)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[color:var(--ui-focus)]"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <span className="st-slot-time">{slotLabel(slot)}</span>
                  <p className="m-0 text-xs text-fg-2">
                    {bookings[0]?.session_type_name ?? 'Session'} ·{' '}
                    {bookings.length} athlete{bookings.length !== 1 ? 's' : ''} ·{' '}
                    {arrivedCount} arrived
                    {bookings[0]?.cage_number ? ` · Cage ${bookings[0].cage_number}` : ''}
                  </p>
                </div>
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className={`flex-shrink-0 text-fg-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {/* Roster */}
              {isOpen && (
                <ul id={panelId} className="st-list border-t border-[color:var(--ui-line)]">
                  {bookings.map((b) => (
                    <li key={b.id} className="st-row flex-wrap items-center">
                      <Initials name={kidName(b)} />

                      <div className="st-row-main min-w-[140px]">
                        <p className="st-row-title text-base">{kidName(b)}</p>
                        {b.kid_age_group && <p className="st-row-meta">{b.kid_age_group}</p>}
                        {b.last_session_notes && (
                          <p className="m-0 mt-1 line-clamp-2 text-xs italic text-fg-3">
                            Last session: {b.last_session_notes}
                          </p>
                        )}
                      </div>

                      {b.pending_assignments > 0 && (
                        <Badge tone="warning" pill>
                          <ClipboardList size={11} aria-hidden="true" />
                          {b.pending_assignments} pending drill{b.pending_assignments !== 1 ? 's' : ''}
                        </Badge>
                      )}

                      <div className="flex-shrink-0">{statusChip(b.status)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
