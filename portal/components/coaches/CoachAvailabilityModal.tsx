'use client';

import { useEffect, useState } from 'react';
import { Clock3, Plus, Trash2, X } from 'lucide-react';
import {
  getCoachAvailability,
  saveCoachAvailability,
  type CoachAvailabilityLocation,
} from '@/app/owner/coaches/actions';
import {
  AVAILABILITY_DAYS,
  daySchedulesToWindows,
  rowsToDaySchedules,
  validateAvailabilityWindows,
  type AvailabilityWindow,
  type DaySchedule,
} from '@/lib/coaches/availability';

type ModalProps = {
  coachId: string | null;
  coachName?: string;
  onClose: () => void;
  onSaved?: (message: string) => void;
};

export function CoachAvailabilityModal({ coachId, coachName, onClose, onSaved }: ModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [resolvedName, setResolvedName] = useState(coachName || 'Coach');
  const [locations, setLocations] = useState<CoachAvailabilityLocation[]>([]);
  const [rowsByLocation, setRowsByLocation] = useState<Record<string, AvailabilityWindow[]>>({});
  const [locationId, setLocationId] = useState('');
  const [days, setDays] = useState<DaySchedule[]>(() => rowsToDaySchedules([]));

  useEffect(() => {
    if (!coachId) return;
    let active = true;
    setLoading(true);
    setError('');
    setResolvedName(coachName || 'Coach');
    void getCoachAvailability(coachId).then(res => {
      if (!active) return;
      if (!res.ok) {
        setError(res.error);
        setLocations([]);
        setRowsByLocation({});
        setLocationId('');
        setDays(rowsToDaySchedules([]));
      } else {
        setResolvedName(res.coachName);
        setLocations(res.locations);
        setRowsByLocation(res.rowsByLocation);
        const firstLoc = res.locations[0]?.id ?? '';
        setLocationId(firstLoc);
        setDays(rowsToDaySchedules(firstLoc ? (res.rowsByLocation[firstLoc] ?? []) : []));
      }
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setError('Could not load coach availability.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [coachId, coachName]);

  if (!coachId) return null;

  const currentLoc = locations.find(l => l.id === locationId);

  const switchLocation = (nextId: string) => {
    setLocationId(nextId);
    setDays(rowsToDaySchedules(rowsByLocation[nextId] ?? []));
    setError('');
  };

  const toggleDay = (dayIndex: number, open: boolean) => {
    setDays(prev => prev.map(d => d.day === dayIndex
      ? { ...d, windows: open ? (d.windows.length ? d.windows : [{ start: '09:00', end: '17:00' }]) : [] }
      : d));
    setError('');
  };

  const updateWindow = (dayIndex: number, idx: number, field: 'start' | 'end', value: string) => {
    setDays(prev => prev.map(d => d.day === dayIndex
      ? { ...d, windows: d.windows.map((w, i) => i === idx ? { ...w, [field]: value } : w) }
      : d));
    setError('');
  };

  const addWindow = (dayIndex: number) => {
    setDays(prev => prev.map(d => {
      if (d.day !== dayIndex) return d;
      const last = d.windows.at(-1);
      const nextStart = last && last.end < '21:00' ? last.end : '14:00';
      const nextEnd = nextStart < '22:00' ? '22:00' : '23:00';
      return { ...d, windows: [...d.windows, { start: nextStart, end: nextEnd }] };
    }));
    setError('');
  };

  const removeWindow = (dayIndex: number, idx: number) => {
    setDays(prev => prev.map(d => d.day === dayIndex
      ? { ...d, windows: d.windows.filter((_, i) => i !== idx) }
      : d));
    setError('');
  };

  const handleSave = async () => {
    if (!locationId) { setError('Select a location first.'); return; }
    const windows = daySchedulesToWindows(days);
    const err = validateAvailabilityWindows(windows);
    if (err) { setError(err); return; }
    setSaving(true);
    setError('');
    try {
      const res = await saveCoachAvailability({ coachId, locationId, windows });
      if (!res.ok) {
        setError(res.error);
      } else {
        setRowsByLocation(prev => ({ ...prev, [locationId]: windows }));
        onSaved?.(`Saved weekly availability for ${resolvedName}.`);
        onClose();
      }
    } catch {
      setError('Could not save availability. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="coach-avail-title"
      style={{
        position: 'fixed', inset: 0, zIndex: 240,
        display: 'grid', placeItems: 'center', padding: 18,
        background: 'var(--ui-scrim, rgba(0, 0, 0, 0.65))',
      }}
      onClick={e => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <div
        style={{
          width: 'min(640px, 100%)', maxHeight: 'min(88dvh, 760px)',
          display: 'flex', flexDirection: 'column',
          background: 'var(--ui-surface-1)', color: 'var(--ui-text)',
          border: '1px solid var(--ui-border)', borderRadius: 14,
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.35)', overflow: 'hidden',
        }}
      >
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
          padding: '16px 20px', borderBottom: '1px solid var(--ui-border)',
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock3 size={16} style={{ color: 'var(--ui-accent)' }} />
              <h2 id="coach-avail-title" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {resolvedName} — Weekly Availability
              </h2>
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ui-text-2)' }}>
              Controls when this coach can be booked. Calendar-level hours further cap open slots.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={saving}
            onClick={onClose}
            style={{
              background: 'transparent', border: 0, color: 'var(--ui-text-2)',
              cursor: 'pointer', padding: 6, borderRadius: 8,
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: 20, overflowY: 'auto', display: 'grid', gap: 14 }}>
          {loading ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ui-text-2)' }}>Loading availability…</p>
          ) : locations.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ui-text-2)' }}>
              No active locations found for this coach. Assign a location first.
            </p>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <label style={{ display: 'grid', gap: 4, flex: '1 1 240px' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ui-text-2)' }}>Location</span>
                  <select
                    value={locationId}
                    onChange={e => switchLocation(e.target.value)}
                    disabled={saving}
                    style={{
                      minHeight: 38, padding: '6px 10px', borderRadius: 8,
                      border: '1px solid var(--ui-border)', background: 'var(--ui-surface-2)',
                      color: 'var(--ui-text)', fontSize: 13,
                    }}
                  >
                    {locations.map(loc => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.timezone})
                      </option>
                    ))}
                  </select>
                </label>
                {currentLoc && (
                  <span style={{ fontSize: 11, color: 'var(--ui-text-2)', alignSelf: 'flex-end', paddingBottom: 8 }}>
                    Location timezone: <strong style={{ color: 'var(--ui-text)' }}>{currentLoc.timezone}</strong>
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gap: 8 }}>
                {days.map(day => {
                  const isOpen = day.windows.length > 0;
                  return (
                    <div
                      key={day.day}
                      style={{
                        display: 'grid', gridTemplateColumns: '120px minmax(0, 1fr)', gap: 12,
                        alignItems: 'start', padding: '10px 12px', borderRadius: 10,
                        border: '1px solid var(--ui-border)',
                        background: isOpen ? 'var(--ui-surface-1)' : 'var(--ui-surface-2)',
                      }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={isOpen}
                          disabled={saving}
                          onChange={e => toggleDay(day.day, e.target.checked)}
                          style={{ width: 15, height: 15, accentColor: 'var(--ui-accent)' }}
                        />
                        {AVAILABILITY_DAYS[day.day]}
                      </label>
                      <div>
                        {!isOpen ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', minHeight: 34, fontSize: 12, color: 'var(--ui-text-2)' }}>
                            Unavailable
                          </span>
                        ) : (
                          <div style={{ display: 'grid', gap: 6 }}>
                            {day.windows.map((win, idx) => (
                              <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <input
                                  type="time"
                                  aria-label={`${AVAILABILITY_DAYS[day.day]} start ${idx + 1}`}
                                  value={win.start}
                                  disabled={saving}
                                  onChange={e => updateWindow(day.day, idx, 'start', e.target.value)}
                                  style={{
                                    minHeight: 34, padding: '4px 8px', borderRadius: 8,
                                    border: '1px solid var(--ui-border)', background: 'var(--ui-surface-2)',
                                    color: 'var(--ui-text)', fontSize: 12,
                                  }}
                                />
                                <span style={{ fontSize: 12, color: 'var(--ui-text-2)' }}>to</span>
                                <input
                                  type="time"
                                  aria-label={`${AVAILABILITY_DAYS[day.day]} end ${idx + 1}`}
                                  value={win.end}
                                  disabled={saving}
                                  onChange={e => updateWindow(day.day, idx, 'end', e.target.value)}
                                  style={{
                                    minHeight: 34, padding: '4px 8px', borderRadius: 8,
                                    border: '1px solid var(--ui-border)', background: 'var(--ui-surface-2)',
                                    color: 'var(--ui-text)', fontSize: 12,
                                  }}
                                />
                                <button
                                  type="button"
                                  aria-label={`Remove ${AVAILABILITY_DAYS[day.day]} window ${idx + 1}`}
                                  disabled={saving}
                                  onClick={() => removeWindow(day.day, idx)}
                                  style={{
                                    display: 'grid', placeItems: 'center', width: 32, height: 32,
                                    borderRadius: 8, border: '1px solid var(--ui-border)',
                                    background: 'transparent', color: 'var(--ui-text-2)', cursor: 'pointer',
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            ))}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => addWindow(day.day)}
                              style={{
                                display: 'inline-flex', alignItems: 'center', gap: 5, justifySelf: 'start',
                                border: 0, background: 'transparent', color: 'var(--ui-accent)',
                                fontSize: 11, fontWeight: 700, padding: '2px 0', cursor: 'pointer',
                              }}
                            >
                              <Plus size={12} /> Add shift
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {error && (
            <div role="alert" style={{
              padding: '10px 12px', borderRadius: 8,
              border: '1px solid var(--ui-danger)', background: 'var(--ui-surface-2)',
              color: 'var(--ui-danger-text)', fontSize: 12,
            }}>
              {error}
            </div>
          )}
        </div>

        <div style={{
          display: 'flex', justifyContent: 'flex-end', gap: 10,
          padding: '14px 20px', borderTop: '1px solid var(--ui-border)',
        }}>
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary ui-btn--sm"
            disabled={loading || saving || !locationId}
            onClick={() => void handleSave()}
          >
            {saving ? 'Saving…' : 'Save availability'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CoachAvailabilityButton({ coachId, coachName }: { coachId: string; coachName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ui-btn ui-btn--secondary ui-btn--sm"
        onClick={() => setOpen(true)}
      >
        <Clock3 size={13} /> Availability
      </button>
      {open && (
        <CoachAvailabilityModal
          coachId={coachId}
          coachName={coachName}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
