'use client';

import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import { useEffect, useRef, useState } from 'react';
import { OButton } from '@/components/owner/ui';
import { brand } from '@/lib/ownerBrandTokens';
import { getSchedulingOptions } from '../actions';
import {
  archiveCampDraft,
  cancelCamp,
  disableCampSales,
  enableCampSales,
  fetchCampCancelCheck,
  fetchCampEvents,
} from './actions';
import { campCancelSummary } from '@/lib/camps/cancellation';
import { CampCancellation } from './CampCancellation';
import { CampDraftForm } from './CampDraftForm';
import { CampRoster } from './CampRoster';

type Options = Awaited<ReturnType<typeof getSchedulingOptions>>;
type Event = Awaited<ReturnType<typeof fetchCampEvents>>[number];

export function CampManager({
  basePath = '/owner/schedule',
  checkInHref = '/admin/check-in',
}: {
  basePath?: string;
  checkInHref?: string;
}) {
  const [options, setOptions] = useState<Options | null>(null);
  const [location, setLocation] = useState('');
  const [events, setEvents] = useState<Event[] | null>(null);
  const [editing, setEditing] = useState<Event | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [enablingId, setEnablingId] = useState<string | null>(null);
  const [enablePrice, setEnablePrice] = useState('');
  const [enableDescription, setEnableDescription] = useState('');
  const [enablePolicy, setEnablePolicy] = useState('Standard camp policy — manual staff refunds');
  const [roster, setRoster] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; name: string; location: string; registered: number } | null>(null);
  const [refundsFor, setRefundsFor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const locationRef = useRef(location);
  locationRef.current = location;

  const announcementsHref = basePath.startsWith('/admin')
    ? '/admin/announcements'
    : '/owner/announcements';

  useEffect(() => {
    let active = true;
    getSchedulingOptions()
      .then((data) => {
        if (active) {
          setOptions(data);
          setLocation(data.locations[0]?.id ?? '');
        }
      })
      .catch(() => {
        if (active) setError('Camp options could not be loaded.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setEvents(null);
    if (!location) return;
    let active = true;
    fetchCampEvents(location)
      .then((data) => {
        if (active) setEvents(data);
      })
      .catch(() => {
        if (active) setError('Camp events could not be loaded.');
      });
    return () => {
      active = false;
    };
  }, [location]);

  const reload = async () => {
    const requestedLocation = location;
    try {
      const data = await fetchCampEvents(requestedLocation);
      if (locationRef.current === requestedLocation) setEvents(data);
    } catch {
      if (locationRef.current === requestedLocation) {
        setError('The change was saved, but the event list could not refresh. Select the location again to retry.');
      }
    }
  };

  const archive = async (event: Event) => {
    if (!confirm('Archive this draft? Its dates remain in history. No enrollment or payment will be cancelled.')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await archiveCampDraft(event.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage('Draft archived. No payments or attendance were changed.');
      await reload();
    } catch {
      setError('The draft could not be archived.');
    } finally {
      setBusy(false);
    }
  };

  // Checked first, so a confirmation only appears when cancelling can actually happen.
  const askToCancel = async (event: Event) => {
    setBusy(true);
    setError('');
    setMessage('');
    setEnablingId(null);
    setCancelling(null);
    try {
      const check = await fetchCampCancelCheck(event.id);
      if (!check.ok) setError(check.error);
      else setCancelling({ id: event.id, name: check.name, location: check.location, registered: check.registered });
    } catch {
      setError('Cancellation could not be checked. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  const confirmCancel = async (eventId: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await cancelCamp(eventId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCancelling(null);
      setRefundsFor(eventId);
      setMessage(
        result.alreadyCancelled
          ? 'This camp was already cancelled. Nothing else changed.'
          : 'Camp cancelled. Nobody was refunded or told. Refund families by hand and review the draft notice below.',
      );
      await reload();
    } catch {
      setError('The result could not be confirmed. Reload this page before trying again.');
    } finally {
      setBusy(false);
    }
  };

  const openEnableSales = (event: Event) => {
    setEnablingId(event.id);
    setEnablePrice(event.price_cents != null ? (event.price_cents / 100).toFixed(2) : '');
    setEnableDescription(event.description ?? '');
    setEnablePolicy(event.financial_policy_reference || 'Standard camp policy — manual staff refunds');
    setError('');
    setMessage('');
  };

  const confirmEnableSales = async (event: Event) => {
    const priceCents = Math.round(Number(enablePrice) * 100);
    if (!Number.isSafeInteger(priceCents) || priceCents < 50) {
      setError('Enter a valid price of at least $0.50 to enable paid sales.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await enableCampSales({
        eventId: event.id,
        priceCents,
        description: enableDescription.trim() || null,
        policyReference: enablePolicy.trim() || 'Standard camp policy — manual staff refunds',
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEnablingId(null);
      setMessage(`Paid Stripe sales enabled for "${event.name}". Families at this location can now purchase it from Home.`);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const pauseSales = async (event: Event) => {
    if (!confirm(`Pause paid sales for "${event.name}"? Existing enrollments and daily bookings will stay intact.`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await disableCampSales(event.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(`Paid sales paused for "${event.name}".`);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const enableFieldStyle: React.CSSProperties = {
    display: 'block',
    width: '100%',
    padding: 8,
    marginTop: 4,
    background: brand.surface,
    color: brand.text,
    border: `1px solid ${brand.border}`,
    borderRadius: 6,
  };

  return (
    <div style={{ padding: 24, maxWidth: 980, color: brand.text }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0 }}>Camps &amp; clinics</h1>
          <p style={{ marginTop: 6, color: brand.textMuted }}>
            Create multi-day camps and clinics, set pricing, and enable live Stripe checkout on the mobile Home screen.
            Refunds and partial-attendance adjustments are handled manually by staff.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <a href={announcementsHref} style={{ color: brand.gold, fontSize: 14 }}>
            Announcements
          </a>
          <a href={basePath} style={{ color: brand.textMuted, fontSize: 14 }}>
            Back to Schedule
          </a>
        </div>
      </div>

      {error && (
        <p role="alert" style={{ color: brand.dangerText, marginTop: 12 }}>
          {error}
        </p>
      )}
      {message && (
        <p role="status" style={{ color: brand.success, marginTop: 12 }}>
          {message}
        </p>
      )}

      {!options ? (
        error ? (
          <p>Options unavailable.</p>
        ) : (
          <GlassInlineLoading label="Loading locations…" />
        )
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
            <label>
              Location
              <select
                disabled={busy || showForm}
                value={location}
                style={{
                  marginLeft: 12,
                  padding: 8,
                  background: brand.surfaceAlt,
                  color: brand.text,
                  border: `1px solid ${brand.border}`,
                  borderRadius: 6,
                }}
                onChange={(e) => {
                  setLocation(e.target.value);
                  setEvents(null);
                  setRoster(null);
                  setEditing(null);
                  setEnablingId(null);
                  setCancelling(null);
                  setRefundsFor(null);
                  setError('');
                  setMessage('');
                }}
              >
                <option value="">Select location</option>
                {options.locations.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            {options.canConfigureOverrides && !showForm && (
              <OButton
                disabled={!location || busy}
                variant="gold"
                onClick={() => {
                  setEditing(null);
                  setEnablingId(null);
                  setShowForm(true);
                }}
              >
                New camp / clinic
              </OButton>
            )}
          </div>

          {showForm && (
            <CampDraftForm
              key={editing?.id ?? 'new'}
              locationId={location}
              options={options}
              event={editing}
              onCancel={() => {
                setShowForm(false);
                setEditing(null);
              }}
              onSaved={() => {
                setShowForm(false);
                setEditing(null);
                setMessage('Camp saved. Enable paid sales when ready to publish to mobile Home.');
                void reload();
              }}
            />
          )}

          {location && !events && (error ? <p>Events unavailable.</p> : <GlassInlineLoading label="Loading events…" />)}
          {events?.length === 0 && <p style={{ marginTop: 16 }}>No camps or clinics at this location yet.</p>}
          {events && events.length > 0 && (
            <p style={{ marginTop: 16, fontSize: 13, color: brand.textMuted }}>
              Showing the latest {events.length} events (including archived drafts).
            </p>
          )}

          {events?.map((event) => {
            const priceLabel =
              event.price_cents != null ? `$${(event.price_cents / 100).toFixed(2)}` : 'Price not set';
            const salesBadge = event.cancelledAt
              ? { label: 'Cancelled', bg: brand.warningBg, fg: brand.dangerText }
              : event.sales_enabled
              ? { label: 'Live for Sale', bg: brand.successBg, fg: brand.success }
              : event.status === 'archived'
                ? { label: 'Archived', bg: brand.surfaceAlt, fg: brand.textMuted }
                : { label: event.status === 'ready' ? 'Sales Paused' : 'Draft', bg: brand.warningBg, fg: brand.warning };

            return (
              <section
                key={event.id}
                style={{
                  border: `1px solid ${brand.border}`,
                  borderRadius: 10,
                  padding: 18,
                  marginTop: 16,
                  background: brand.surface,
                  color: brand.text,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0 }}>
                    {event.name} · {event.offering_category}
                  </h2>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '4px 10px',
                      borderRadius: 999,
                      background: salesBadge.bg,
                      color: salesBadge.fg,
                    }}
                  >
                    {salesBadge.label}
                  </span>
                </div>

                <p style={{ marginTop: 8, marginBottom: 8, opacity: 0.9 }}>
                  <strong>{priceLabel}</strong> · {event.enrolled}/{event.capacity} enrolled ·{' '}
                  {event.camp_event_days.length} day window{event.camp_event_days.length === 1 ? '' : 's'}
                </p>

                {event.description && (
                  <p style={{ marginTop: 0, marginBottom: 10, color: brand.textMuted }}>{event.description}</p>
                )}

                <ol style={{ paddingLeft: 20, marginBottom: 14 }}>
                  {event.camp_event_days.map((day) => (
                    <li key={day.id}>
                      {new Date(day.starts_at).toLocaleString()} – {new Date(day.ends_at).toLocaleString()} ·{' '}
                      {day.cage_number ? `Cage ${day.cage_number}` : 'Resource unassigned'}
                    </li>
                  ))}
                </ol>

                {enablingId === event.id && (
                  <div
                    style={{
                      border: `1px solid ${brand.warning}`,
                      borderRadius: 8,
                      padding: 14,
                      marginBottom: 14,
                      background: brand.surfaceAlt,
                    }}
                  >
                    <h3 style={{ marginTop: 0, color: brand.warning }}>Enable live Stripe checkout</h3>
                    <label style={{ display: 'block', marginBottom: 10 }}>
                      Price (USD)
                      <input
                        type="number"
                        min="0.50"
                        step="0.01"
                        disabled={busy || event.enrolled > 0}
                        value={enablePrice}
                        onChange={(e) => setEnablePrice(e.target.value)}
                        style={enableFieldStyle}
                      />
                    </label>
                    <label style={{ display: 'block', marginBottom: 10 }}>
                      Description (shown on mobile Home)
                      <textarea
                        rows={2}
                        maxLength={1000}
                        disabled={busy}
                        value={enableDescription}
                        onChange={(e) => setEnableDescription(e.target.value)}
                        style={enableFieldStyle}
                      />
                    </label>
                    <label style={{ display: 'block', marginBottom: 12 }}>
                      Refund / policy reference
                      <input
                        type="text"
                        maxLength={200}
                        disabled={busy}
                        value={enablePolicy}
                        onChange={(e) => setEnablePolicy(e.target.value)}
                        style={enableFieldStyle}
                      />
                    </label>
                    <div style={{ display: 'flex', gap: 10 }}>
                      <OButton disabled={busy} variant="gold" onClick={() => void confirmEnableSales(event)}>
                        {busy ? 'Enabling…' : 'Confirm & Go Live'}
                      </OButton>
                      <OButton disabled={busy} variant="secondary" onClick={() => setEnablingId(null)}>
                        Cancel
                      </OButton>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {options.canConfigureOverrides &&
                    event.status !== 'archived' &&
                    !event.sales_enabled &&
                    !showForm &&
                    enablingId !== event.id && (
                      <OButton disabled={busy} variant="gold" onClick={() => openEnableSales(event)}>
                        Enable Paid Sales
                      </OButton>
                    )}

                  {options.canConfigureOverrides && event.sales_enabled && (
                    <OButton disabled={busy} variant="secondary" onClick={() => void pauseSales(event)}>
                      Pause Sales
                    </OButton>
                  )}

                  {options.canConfigureOverrides &&
                    event.status === 'draft' &&
                    !event.sales_enabled &&
                    event.enrolled === 0 &&
                    !showForm && (
                      <>
                        <OButton
                          disabled={busy}
                          onClick={() => {
                            setEditing(event);
                            setEnablingId(null);
                            setShowForm(true);
                          }}
                        >
                          Edit draft
                        </OButton>
                        <OButton disabled={busy} onClick={() => void archive(event)}>
                          Archive draft
                        </OButton>
                      </>
                    )}

                  {options.canConfigureOverrides &&
                    event.status !== 'archived' &&
                    (event.enrolled > 0 || event.status === 'ready') &&
                    !showForm &&
                    cancelling?.id !== event.id && (
                      <OButton disabled={busy} variant="secondary" onClick={() => void askToCancel(event)}>
                        Cancel camp
                      </OButton>
                    )}

                  {options.canConfigureOverrides && event.cancelledAt && (
                    <OButton
                      disabled={busy}
                      variant="gold"
                      onClick={() => setRefundsFor((current) => (current === event.id ? null : event.id))}
                    >
                      Refunds &amp; family notice
                    </OButton>
                  )}

                  <OButton
                    disabled={busy}
                    onClick={() => setRoster((current) => (current === event.id ? null : event.id))}
                  >
                    Daily roster
                  </OButton>
                </div>

                {cancelling && cancelling.id === event.id && (
                  <div
                    role="alertdialog"
                    aria-label={`Cancel ${cancelling.name}`}
                    style={{ border: `1px solid ${brand.warning}`, borderRadius: 8, padding: 14, marginTop: 14, background: brand.surfaceAlt }}
                  >
                    <h3 style={{ marginTop: 0, color: brand.warning }}>Cancel camp at {cancelling.location}?</h3>
                    <p>{campCancelSummary(cancelling.name, cancelling.registered)}</p>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      <OButton disabled={busy} variant="gold" onClick={() => void confirmCancel(event.id)}>
                        {busy ? 'Cancelling…' : 'Cancel camp'}
                      </OButton>
                      <OButton disabled={busy} variant="secondary" onClick={() => setCancelling(null)}>
                        Keep camp
                      </OButton>
                    </div>
                  </div>
                )}

                {refundsFor === event.id && (
                  <CampCancellation eventId={event.id} locationId={location} locationName={options.locations.find((row) => row.id === location)?.name ?? ''} />
                )}

                {roster === event.id && (
                  <CampRoster eventId={event.id} locationId={location} checkInHref={checkInHref} />
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
