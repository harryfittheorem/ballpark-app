'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  type CalendarSpan, type GridEvent,
  addDays, calendarHue, daysInView, displayStaff, formatDay, gridHours, isCancelled, isSameDay,
  positionOverlaps, shiftCursor, startOfDay, weekStart,
} from '@/lib/calendar/grid';
import './calendar-grid.css';

const HOUR_PX = 52;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function titleFor(span: CalendarSpan, cursor: Date): string {
  if (span === 'day') return cursor.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  if (span === 'week') {
    const start = weekStart(cursor);
    const end = addDays(start, 6);
    const monthDay = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const endLabel = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
      ? `${end.getDate()}, ${end.getFullYear()}`
      : `${monthDay(end)}, ${end.getFullYear()}`;
    return `${monthDay(start)} – ${endLabel}`;
  }
  return cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function formatHour(hour: number): string {
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const value = hour % 12 || 12;
  return `${value} ${suffix}`;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function blockStyle(event: GridEvent, hours: { start: number; end: number }): { top: string; height: string } {
  const startDate = new Date(event.start);
  const endDate = new Date(event.end);
  const startMin = startDate.getHours() * 60 + startDate.getMinutes();
  const endMin = Math.max(
    Number.isNaN(endDate.getTime()) ? startMin + 30 : endDate.getHours() * 60 + endDate.getMinutes(),
    startMin + 30,
  );
  const origin = hours.start * 60;
  const span = (hours.end - hours.start) * 60;
  const top = ((Math.max(startMin, origin) - origin) / span) * 100;
  const height = ((Math.min(endMin, hours.end * 60) - Math.max(startMin, origin)) / span) * 100;
  return { top: `${top}%`, height: `${Math.max(height, (28 / (span)) * 100)}%` };
}

export function CalendarGrid({
  events, span, cursor, legend, loading = false, today: gymToday, onSpan, onCursor, onOpenDay, onSelectEvent, onSelectSlot,
}: {
  events: GridEvent[];
  span: CalendarSpan;
  cursor: Date;
  legend: { id: string; name: string }[];
  loading?: boolean;
  today?: Date;
  onSpan: (span: CalendarSpan) => void;
  onCursor: (date: Date) => void;
  onOpenDay: (date: Date) => void;
  onSelectEvent: (event: GridEvent) => void;
  onSelectSlot: (start: Date) => void;
}) {
  const today = startOfDay(gymToday ?? new Date());
  const hours = gridHours(span === 'month' ? [] : events);
  const timeDays = span === 'month' ? [] : daysInView(span, cursor);
  const monthDays = span === 'month' ? daysInView('month', cursor) : [];

  function slotFromClick(day: Date, event: React.MouseEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('.cal-event, .cal-month-event, .cal-month-date')) return;
    if (span === 'month') {
      const start = new Date(day);
      start.setHours(9, 0, 0, 0);
      onSelectSlot(start);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const minutes = Math.round((hours.start * 60 + ratio * (hours.end - hours.start) * 60) / 30) * 30;
    const start = new Date(day);
    start.setHours(0, 0, 0, 0);
    start.setMinutes(minutes);
    onSelectSlot(start);
  }

  return (
    <div className="cal-board" aria-busy={loading}>
      <div className="cal-toolbar">
        <div className="cal-toolbar-nav">
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" aria-label="Previous" onClick={() => onCursor(shiftCursor(span, cursor, -1))}><ChevronLeft size={15} /></button>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => onCursor(today)}>Today</button>
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" aria-label="Next" onClick={() => onCursor(shiftCursor(span, cursor, 1))}><ChevronRight size={15} /></button>
          <h2 className="cal-toolbar-title">{titleFor(span, cursor)}</h2>
        </div>
        <div className="cal-views" role="group" aria-label="Calendar span">
          {(['day', 'week', 'month'] as const).map(item => (
            <button key={item} type="button" className="ui-btn ui-btn--ghost ui-btn--sm" aria-pressed={span === item} onClick={() => onSpan(item)}>
              {item === 'day' ? 'Day' : item === 'week' ? 'Week' : 'Month'}
            </button>
          ))}
        </div>
      </div>
      {legend.length > 0 && (
        <ul className="cal-legend" aria-label="Calendars">
          {legend.map(item => (
            <li key={item.id}><i className="cal-swatch" style={{ ['--cal-h' as string]: String(calendarHue(item.id)) }} />{item.name}</li>
          ))}
        </ul>
      )}
      {loading && <p className="cal-empty" role="status">Loading appointments…</p>}
      {span !== 'month' ? (
        <div className="cal-timegrid" style={{ ['--cal-days' as string]: String(timeDays.length), ['--cal-hours' as string]: String(hours.end - hours.start), ['--cal-hour' as string]: `${HOUR_PX}px` }}>
          <div className="cal-time-gutter" aria-hidden="true">
            <div />
            {Array.from({ length: hours.end - hours.start }, (_, index) => <div key={index} className="cal-hour-label">{formatHour(hours.start + index)}</div>)}
          </div>
          {timeDays.map(day => {
            const dayEvents = events.filter(event => isSameDay(new Date(event.start), day));
            const placed = positionOverlaps(dayEvents);
            return (
              <div key={formatDay(day)} className="cal-day-col">
                <button type="button" className={`cal-day-head${isSameDay(day, today) ? ' is-today' : ''}`} onClick={() => onOpenDay(day)}>
                  <span>{day.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                  <strong>{day.getDate()}</strong>
                </button>
                <div className="cal-day-body" onClick={event => slotFromClick(day, event)}>
                  {Array.from({ length: hours.end - hours.start }, (_, index) => <div key={index} className="cal-hour-line" />)}
                  {placed.map(({ event, column, columnCount }) => (
                    <button
                      key={event.id}
                      type="button"
                      className={`cal-event${isCancelled(event.status) ? ' is-cancelled' : ''}`}
                      style={{
                        ...blockStyle(event, hours),
                        ['--cal-h' as string]: String(calendarHue(event.calendarId)),
                        width: `calc(${100 / columnCount}% - 6px)`,
                        left: `calc(${(column / columnCount) * 100}% + 3px)`,
                      }}
                      onClick={click => { click.stopPropagation(); onSelectEvent(event); }}
                    >
                      <strong>{event.title}</strong>
                      <small>{clock(event.start)} · {event.locationName ?? event.calendarName} · {displayStaff(event.staff)}</small>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="cal-month">
          {WEEKDAYS.map(day => <div key={day} className="cal-month-dow">{day}</div>)}
          {monthDays.map(day => {
            const dayEvents = events.filter(event => isSameDay(new Date(event.start), day));
            return (
              <div key={formatDay(day)} className={`cal-month-cell${day.getMonth() === cursor.getMonth() ? '' : ' is-outside'}`} onClick={event => slotFromClick(day, event)}>
                <button type="button" className={`cal-month-date${isSameDay(day, today) ? ' is-today' : ''}`} onClick={click => { click.stopPropagation(); onOpenDay(day); }}>{day.getDate()}</button>
                {dayEvents.slice(0, 3).map(event => (
                  <button
                    key={event.id}
                    type="button"
                    className={`cal-month-event${isCancelled(event.status) ? ' is-cancelled' : ''}`}
                    style={{ ['--cal-h' as string]: String(calendarHue(event.calendarId)) }}
                    onClick={click => { click.stopPropagation(); onSelectEvent(event); }}
                  >
                    {clock(event.start)} {event.title}{event.locationName && ` · ${event.locationName}`}
                  </button>
                ))}
                {dayEvents.length > 3 && <button type="button" className="cal-more" onClick={click => { click.stopPropagation(); onOpenDay(day); }}>+{dayEvents.length - 3} more</button>}
              </div>
            );
          })}
        </div>
      )}
      {!loading && events.length === 0 && <p className="cal-empty">No appointments in this view.</p>}
    </div>
  );
}
