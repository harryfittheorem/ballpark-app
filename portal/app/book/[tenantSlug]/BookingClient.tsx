"use client";

import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/appStores';
import { useEffect, useCallback, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Loader";
import {
  formatEligibilityBanner,
  formatPackDate,
  formatPortalBookingError,
  type BookingEligibility,
} from "@/lib/bookingEntitlement";
import type { SupabaseClient, Session } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SessionTypeRow {
  id: string;
  name: string;
  type_category: string;
  duration_minutes: number;
  base_price_cents: number;
  description: string | null;
}

interface AvailabilitySlot {
  coach_id: string;
  coach_first_name: string;
  coach_last_name: string;
  location_id: string;
  location_name: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  is_available: boolean;
}

interface KidRow {
  id: string;
  first_name: string;
  last_name: string;
}

type FlowState = "browse" | "auth" | "confirm" | "success";

// ---------------------------------------------------------------------------
// sessionStorage keys for slot persistence across auth handoff
// ---------------------------------------------------------------------------
const SS_SLOT = "ballpark.booking.pendingSlot";
const SS_TYPE = "ballpark.booking.selectedType";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt12(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${ampm}`;
}

function formatLongDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function formatDateShort(iso: string): { weekday: string; day: string } {
  const d = new Date(iso + "T00:00:00");
  return {
    weekday: d.toLocaleDateString("en-US", { weekday: "short" }),
    day: String(d.getDate()),
  };
}

function toDateStr(d: Date): string {
  return d.toISOString().split("T")[0];
}

function addDays(base: Date, n: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

function categoryLabel(cat: string): string {
  if (cat === "private") return "Private";
  if (cat === "group") return "Group";
  if (cat === "cage") return "Cage Rental";
  return cat;
}

function priceFmt(cents: number): string {
  if (cents <= 0) return "";
  return ` · $${(cents / 100).toFixed(0)}`;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface BookingClientProps {
  tenantSlug: string;
  tenantName: string;
  brandLogoUrl: string | null;
  brandColors: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function BookingClient({
  tenantSlug,
  tenantName,
  brandLogoUrl,
  brandColors,
}: BookingClientProps) {
  const supabase: SupabaseClient = createClient();

  // ── Brand color CSS vars ──────────────────────────────────────────────────
  // The facility's accent colour tints the dark theme; the light theme uses
  // the readable theme accent instead (see app/glass-booking.css).
  const brandStyle = (brandColors.gold
    ? { "--bp-brand": brandColors.gold }
    : {}) as React.CSSProperties;

  // ── Data ──────────────────────────────────────────────────────────────────
  const [sessionTypes, setSessionTypes] = useState<SessionTypeRow[]>([]);
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [typesError, setTypesError] = useState<string | null>(null);
  const [typesRevision, setTypesRevision] = useState(0);
  const [availability, setAvailability] = useState<AvailabilitySlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);

  // ── Browse — session type is REQUIRED before seeing slots ─────────────────
  const [selectedType, setSelectedType] = useState<SessionTypeRow | null>(null);
  const bookingRequest = useRef<{ payload: string; id: string } | null>(null);

  // ── Browse — date strip ───────────────────────────────────────────────────
  const today = useRef(new Date());
  const [dateOffset, setDateOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState(toDateStr(today.current));

  // ── Flow ──────────────────────────────────────────────────────────────────
  const [flowState, setFlowState] = useState<FlowState>("browse");
  const [pendingSlot, setPendingSlot] = useState<AvailabilitySlot | null>(null);

  // ── Auth ──────────────────────────────────────────────────────────────────
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [session, setSession] = useState<Session | null>(null);

  // ── Sign-in fields ────────────────────────────────────────────────────────
  const [siEmail, setSiEmail] = useState("");
  const [siPassword, setSiPassword] = useState("");

  // ── Confirm & Eligibility ─────────────────────────────────────────────────
  const [kids, setKids] = useState<KidRow[]>([]);
  const [selectedKidId, setSelectedKidId] = useState<string | null>(null);
  const [eligibility, setEligibility] = useState<BookingEligibility | null>(null);
  const [slotEligibility, setSlotEligibility] = useState<BookingEligibility | null>(null);
  const [loadingEligibility, setLoadingEligibility] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmedId, setConfirmedId] = useState<string | null>(null);

  // ── Date window ───────────────────────────────────────────────────────────
  const windowDates = Array.from({ length: 14 }, (_, i) =>
    toDateStr(addDays(today.current, dateOffset + i))
  );
  const windowStart = windowDates[0];
  const windowEnd = windowDates[windowDates.length - 1];

  // ── Session listener + sessionStorage slot restore ────────────────────────
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      // Restore pending slot/type after email-confirmation redirect
      if (data.session) {
        const rawSlot = sessionStorage.getItem(SS_SLOT);
        const rawType = sessionStorage.getItem(SS_TYPE);
        if (rawSlot && rawType) {
          try {
            const slot = JSON.parse(rawSlot) as AvailabilitySlot;
            const type = JSON.parse(rawType) as SessionTypeRow;
            setPendingSlot(slot);
            setSelectedType(type);
            setFlowState("confirm");
          } catch { /* corrupt storage — ignore */ }
        }
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_ev, s) => setSession(s)
    );
    return () => subscription.unsubscribe();
  }, [supabase]);

  // ── Session types ─────────────────────────────────────────────────────────
  useEffect(() => {
    let active = true;
    setLoadingTypes(true); setTypesError(null); setSelectedType(null);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("get_public_session_types", { p_tenant_slug: tenantSlug });
        if (error) throw error;
        if (active) setSessionTypes(((data as SessionTypeRow[]) ?? []).filter(type => ['private', 'cage'].includes(type.type_category)));
      } catch {
        if (active) { setSessionTypes([]); setTypesError("Session types could not be loaded. Please try again."); }
      } finally { if (active) setLoadingTypes(false); }
    })();
    return () => { active = false; };
  }, [supabase, tenantSlug, typesRevision]);

  // ── Availability — only load once a session type is selected ──────────────
  const loadAvailability = useCallback(async () => {
    if (!selectedType) {
      setAvailability([]);
      return;
    }
    setLoadingSlots(true);
    const { data } = await supabase.rpc("get_public_availability", {
      p_tenant_slug:      tenantSlug,
      p_date_range_start: windowStart,
      p_date_range_end:   windowEnd,
      p_duration_minutes: selectedType.duration_minutes,
    });
    setAvailability((data as AvailabilitySlot[]) ?? []);
    setLoadingSlots(false);
  }, [supabase, tenantSlug, windowStart, windowEnd, selectedType]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  // ── Load kids when session present ────────────────────────────────────────
  const loadKids = useCallback(async () => {
    if (!session) {
      setKids([]);
      setSelectedKidId(null);
      setEligibility(null);
      setSlotEligibility(null);
      return;
    }
    const db = supabase as unknown as import("@supabase/supabase-js").SupabaseClient;
    const { data } = await db
      .from("kids")
      .select("id, first_name, last_name")
      .order("first_name");
    const list = (data ?? []) as KidRow[];
    setKids(list);
    if (list.length > 0 && !selectedKidId) {
      setSelectedKidId(list[0].id);
    }
  }, [session, supabase, selectedKidId]);

  useEffect(() => {
    loadKids();
  }, [loadKids]);

  // ── Load upfront member eligibility ───────────────────────────────────────
  const loadEligibility = useCallback(
    async (kidId: string | null, scheduledStart?: string | null) => {
      if (!session || !kidId) {
        if (scheduledStart) setSlotEligibility(null);
        else setEligibility(null);
        return;
      }
      setLoadingEligibility(true);
      try {
        const db = supabase as unknown as import("@supabase/supabase-js").SupabaseClient;
        const { data, error } = await db.rpc("check_booking_eligibility", {
          p_kid_id: kidId,
          p_scheduled_start: scheduledStart ?? null,
        });
        if (!error && data) {
          if (scheduledStart) setSlotEligibility(data as BookingEligibility);
          else setEligibility(data as BookingEligibility);
        } else {
          // Fallback if check_booking_eligibility RPC is not yet installed:
          // check the athlete's memberships directly so paused members are still blocked.
          const { data: memRows } = await db
            .from("memberships")
            .select("id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end")
            .eq("kid_id", kidId);
          const rows = (memRows ?? []) as Array<{
            id: string;
            plan_name: string | null;
            plan_type: string | null;
            status: string;
            sessions_total: number | null;
            sessions_remaining: number | null;
            sessions_per_week: number | null;
            weekly_sessions_used: number | null;
            weekly_period_start: string | null;
            expires_at: string | null;
            pause_start: string | null;
            pause_end: string | null;
          }>;
          const hasOtherActive = rows.some((r) => r.status === "active" && (!r.pause_start || (scheduledStart ? scheduledStart.slice(0, 10) < r.pause_start || (r.pause_end != null && scheduledStart.slice(0, 10) > r.pause_end) : false)));
          const pausedRow = rows.find((r) => r.status === "paused")
            ?? rows.find((r) => r.status === "active" && r.pause_start && scheduledStart && scheduledStart.slice(0, 10) >= r.pause_start && (!r.pause_end || scheduledStart.slice(0, 10) <= r.pause_end));
          if (pausedRow && !hasOtherActive) {
            const fallback: BookingEligibility = {
              eligible: false,
              reason: "membership_paused",
              membership_id: pausedRow.id,
              plan_name: pausedRow.plan_name,
              plan_type: pausedRow.plan_type === "otc" ? "otc" : pausedRow.plan_type === "eft" ? "eft" : null,
              status: "paused",
              sessions_remaining: pausedRow.sessions_remaining,
              sessions_total: pausedRow.sessions_total,
              weekly_remaining: null,
              weekly_total: pausedRow.sessions_per_week,
              expires_at: pausedRow.expires_at,
              pause_start: pausedRow.pause_start,
              pause_end: pausedRow.pause_end,
              cancel_effective_at: null,
            };
            if (scheduledStart) setSlotEligibility(fallback);
            else setEligibility(fallback);
          }
        }
      } finally {
        setLoadingEligibility(false);
      }
    },
    [session, supabase],
  );

  useEffect(() => {
    void loadEligibility(selectedKidId, null);
  }, [loadEligibility, selectedKidId]);

  useEffect(() => {
    if (flowState === "confirm" && pendingSlot && selectedKidId) {
      const startIso = new Date(
        `${pendingSlot.slot_date}T${pendingSlot.start_time}`
      ).toISOString();
      void loadEligibility(selectedKidId, startIso);
    } else {
      setSlotEligibility(null);
    }
  }, [flowState, pendingSlot, selectedKidId, loadEligibility]);

  // ── Derived ───────────────────────────────────────────────────────────────
  // Slots for the selected date, filtered by coach, with is_available = true
  const filteredSlots = Array.from(new Map(availability.filter(
    (s) =>
      s.is_available &&
      s.slot_date === selectedDate
  ).map(s => [`${s.location_id}:${s.slot_date}:${s.start_time}`, s])).values());

  const availableDates = new Set(
    availability.filter((s) => s.is_available).map((s) => s.slot_date)
  );

  // ── Handlers ─────────────────────────────────────────────────────────────

  function handleSelectType(st: SessionTypeRow) {
    setSelectedType(st);
    sessionStorage.setItem(SS_TYPE, JSON.stringify(st));
  }

  function handleSelectSlot(slot: AvailabilitySlot) {
    setPendingSlot(slot);
    sessionStorage.setItem(SS_SLOT, JSON.stringify(slot));
    setFlowState(session ? "confirm" : "auth");
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    const { error } = await supabase.auth.signInWithPassword({
      email: siEmail,
      password: siPassword,
    });
    setAuthLoading(false);
    if (error) {
      setAuthError(error.message);
      return;
    }
    setFlowState(pendingSlot ? "confirm" : "browse");
  }

  async function handleConfirmBooking() {
    if (!pendingSlot || !selectedType || !session) return;
    const activeEligibility = slotEligibility ?? eligibility;
    if (activeEligibility && !activeEligibility.eligible) {
      setConfirmError(formatEligibilityBanner(activeEligibility));
      return;
    }
    setConfirmLoading(true);
    setConfirmError(null);

    let kidId = selectedKidId;
    if (!kidId && kids.length > 0) kidId = kids[0].id;
    if (!kidId) {
      setConfirmError("No athlete found on your account.");
      setConfirmLoading(false);
      return;
    }

    const scheduledStart = new Date(
      `${pendingSlot.slot_date}T${pendingSlot.start_time}`
    ).toISOString();

    const payload = JSON.stringify([kidId, pendingSlot.location_id, selectedType.id, scheduledStart]);
    if (bookingRequest.current?.payload !== payload) bookingRequest.current = { payload, id: crypto.randomUUID() };
    const db = supabase as unknown as import("@supabase/supabase-js").SupabaseClient;
    const { data, error } = await db.rpc("create_public_booking", {
      p_tenant_slug:     tenantSlug,
      p_coach_id:        pendingSlot.coach_id,
      p_location_id:     pendingSlot.location_id,
      p_session_type_id: selectedType.id,
      p_kid_id:          kidId,
      p_scheduled_start: scheduledStart,
      p_request_id:      bookingRequest.current.id,
    });

    if (error) {
      const isEftLimited =
        activeEligibility?.plan_type === "eft" && activeEligibility.weekly_total != null;
      setConfirmError(
        formatPortalBookingError(error.message, {
          expiresAt: activeEligibility?.expires_at,
          isEftLimited,
        })
      );
      setConfirmLoading(false);
      return;
    }

    const bookingId = (
      (data as Array<{ booking_id: string }> | null)?.[0]?.booking_id ?? ""
    );
    setConfirmedId(bookingId);
    setFlowState("success");
    setConfirmLoading(false);

    // Clear persisted selection
    sessionStorage.removeItem(SS_SLOT);
    sessionStorage.removeItem(SS_TYPE);

    // Confirmation email — best-effort, fire-and-forget
    if (bookingId) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (supabaseUrl) {
        fetch(`${supabaseUrl}/functions/v1/booking-confirmation`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ booking_id: bookingId }),
        }).catch((err) => {
          console.warn("booking-confirmation: fire-and-forget failed", err);
        });
      }
    }

    loadAvailability();
    void loadEligibility(kidId, null);
  }

  function handleClose() {
    setFlowState("browse");
    setPendingSlot(null);
    setAuthError(null);
    setConfirmError(null);
    sessionStorage.removeItem(SS_SLOT);
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const slotKey = (slot: AvailabilitySlot) => `${slot.location_id}:${slot.slot_date}:${slot.start_time}`;
  const pendingKey = pendingSlot ? slotKey(pendingSlot) : null;

  return (
    <div className="gx-shell bk-root" style={brandStyle}>
      <span className="gx-public-orb gx-public-orb--a" aria-hidden="true" />
      <span className="gx-public-orb gx-public-orb--b" aria-hidden="true" />

      {/* ─── Header ─────────────────────────────────────────────────── */}
      <header className="bk-header">
        <div className="bk-header-inner">
          {brandLogoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brandLogoUrl} alt={tenantName} className="bk-logo" />
          ) : (
            <div className="bk-wordmark">
              <span className="bk-wordmark-dot" aria-hidden="true" />
              <span className="bk-wordmark-name">{tenantName}</span>
            </div>
          )}
          <span className="bk-header-tag">Book a Session</span>
        </div>
      </header>

      <main className="bk-main">
        {/* ─── Upfront Member Gate / Pack Balance Banner ──────────────── */}
        {!session ? (
          <div className="bk-notice" role="status">
            <p>
              <strong>Members only:</strong> Sign in with your existing {tenantName} member account to book a class.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setAuthError(null);
                setFlowState("auth");
              }}
            >
              Member Sign In
            </Button>
          </div>
        ) : eligibility && !eligibility.eligible ? (
          <div className="bk-notice bk-notice--danger" role="alert">
            <p><strong>Booking unavailable</strong></p>
            <p>{formatEligibilityBanner(eligibility)}</p>
          </div>
        ) : eligibility && eligibility.eligible ? (
          <div className="bk-notice" role="status">
            <p>
              <strong>{eligibility.plan_name ?? "Active Membership"}</strong>
              {eligibility.plan_type === "otc" &&
                eligibility.sessions_remaining != null && (
                  <>
                    {" · "}
                    {eligibility.sessions_total != null
                      ? `${eligibility.sessions_remaining} of ${eligibility.sessions_total} credits remaining`
                      : `${eligibility.sessions_remaining} credit${eligibility.sessions_remaining === 1 ? "" : "s"} remaining`}
                    {formatPackDate(eligibility.expires_at)
                      ? ` · Expires ${formatPackDate(eligibility.expires_at)}`
                      : ""}
                  </>
                )}
              {eligibility.plan_type === "eft" &&
                eligibility.weekly_total != null &&
                eligibility.weekly_remaining != null && (
                  <>
                    {" · "}
                    {eligibility.weekly_remaining} of {eligibility.weekly_total} credits this week
                  </>
                )}
            </p>
          </div>
        ) : null}

        {/* ─── Step 1: Session Type (REQUIRED) ────────────────────────── */}
        <section className="bk-step">
          <p className="bk-step-label">1. Choose Session Type</p>
          {loadingTypes ? (
            <div className="bk-option-grid" aria-busy="true" aria-label="Loading session types">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="bk-option bk-option--bone">
                  <div className="bk-option-body">
                    <Skeleton w="55%" h={14} />
                    <Skeleton w="75%" h={10} style={{ marginTop: 8 }} />
                  </div>
                  <Skeleton w={22} h={22} circle />
                </div>
              ))}
            </div>
          ) : typesError ? (
            <div role="alert" className="bk-notice bk-notice--danger">
              <p>{typesError}</p>
              <Button type="button" variant="secondary" size="sm" onClick={() => setTypesRevision(n => n + 1)}>Retry loading session types</Button>
            </div>
          ) : sessionTypes.length === 0 ? (
            <p role="status" className="bk-notice">No lessons or cage rentals are currently available online. Contact the location for help.</p>
          ) : (
            <div className="bk-option-grid">
              {sessionTypes.map((st) => {
                const isActive = selectedType?.id === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleSelectType(st)}
                    aria-pressed={isActive}
                    className="bk-option"
                  >
                    <div className="bk-option-body">
                      <p className="bk-option-title">{st.name}</p>
                      <p className="bk-option-meta">
                        {st.duration_minutes} min · {categoryLabel(st.type_category)}
                        {priceFmt(st.base_price_cents)}
                      </p>
                      {st.description && (
                        <p className="bk-option-desc">{st.description}</p>
                      )}
                    </div>
                    <span className="bk-check" aria-hidden="true">✓</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* ─── Step 2: Date + Slots (only after type selected) ────────── */}
        {!selectedType ? (
          <div className="bk-placeholder">
            <p>Select a session type above to browse available times.</p>
          </div>
        ) : (
          <>
            <p className="bk-lede">Book Infinite Hitting. Your actual instructor is recorded at check-in.</p>

            {/* Date strip */}
            <section className="bk-step">
              <p className="bk-step-label">2. Pick a Date</p>
              <div className="bk-datebar">
                <button
                  type="button"
                  onClick={() => setDateOffset(Math.max(0, dateOffset - 7))}
                  disabled={dateOffset === 0}
                  aria-label="Previous week"
                  className="bk-nav"
                >
                  ‹
                </button>
                <div className="bk-dates">
                  {windowDates.map((d) => {
                    const { weekday, day } = formatDateShort(d);
                    const hasSlots = availableDates.has(d);
                    const isSelected = selectedDate === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setSelectedDate(d)}
                        aria-pressed={isSelected}
                        data-open={hasSlots || undefined}
                        className="bk-date"
                      >
                        <span className="bk-date-day">{weekday}</span>
                        <span className="bk-date-num">{day}</span>
                        <span className="bk-date-dot" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setDateOffset(dateOffset + 7)}
                  aria-label="Next week"
                  className="bk-nav"
                >
                  ›
                </button>
              </div>
            </section>

            {/* Slot grid */}
            <section className="bk-step">
              <h2 className="bk-slots-title">
                <span className="bk-step-label">3. Pick a Time ·</span>{" "}
                {formatLongDate(selectedDate)}
              </h2>

              {loadingSlots ? (
                <div className="bk-slots" aria-busy="true" aria-label="Loading available times">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="bk-slot bk-slot--bone">
                      <Skeleton w={40} h={40} circle />
                      <div className="bk-slot-body">
                        <Skeleton w="45%" h={13} />
                        <Skeleton w="30%" h={10} style={{ marginTop: 7 }} />
                      </div>
                      <Skeleton w={54} h={26} />
                    </div>
                  ))}
                </div>
              ) : filteredSlots.length === 0 ? (
                <div className="bk-placeholder">
                  <p>No available times on this day.</p>
                  <p className="bk-placeholder-sub">Try another date or coach.</p>
                </div>
              ) : (
                <div className="bk-slots">
                  {filteredSlots.map((slot, i) => (
                    <button
                      key={`${slot.coach_id}-${slot.start_time}-${i}`}
                      type="button"
                      onClick={() => handleSelectSlot(slot)}
                      aria-pressed={pendingKey === slotKey(slot)}
                      className="bk-slot"
                    >
                      <span className="bk-slot-icon" aria-hidden="true">⚾</span>
                      <div className="bk-slot-body">
                        <p className="bk-slot-time">
                          {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
                        </p>
                        <p className="bk-slot-place">{slot.location_name}</p>
                      </div>
                      <span className="bk-slot-cta">Book</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* ─── Bottom sheet overlay ──────────────────────────────────────── */}
      {flowState !== "browse" && (
        <>
          {/* Scrim */}
          <div className="bk-scrim" onClick={handleClose} />

          {/* Sheet */}
          <div className="bk-sheet" role="dialog" aria-modal="true">
            {/* Sheet header */}
            <div className="bk-sheet-head">
              <span className="bk-sheet-title">
                {flowState === "auth" && "Sign In to Book"}
                {flowState === "confirm" && "Confirm Booking"}
                {flowState === "success" && "Booking Confirmed"}
              </span>
              <button type="button" onClick={handleClose} className="bk-close" aria-label="Close">
                ✕
              </button>
            </div>

            <div className="bk-sheet-body">
              {/* Slot + type summary bar */}
              {pendingSlot && selectedType && flowState !== "success" && (
                <div className="bk-summary">
                  <p className="bk-summary-main">
                    {selectedType.name} · {formatLongDate(pendingSlot.slot_date)}{" "}
                    at {fmt12(pendingSlot.start_time)} –{" "}
                    {fmt12(pendingSlot.end_time)}
                  </p>
                  <p className="bk-summary-sub">{pendingSlot.location_name}</p>
                </div>
              )}

              {/* ── AUTH (Existing Members Only) ─────────────────────────── */}
              {flowState === "auth" && (
                <div className="bk-stack">
                  <p className="bk-notice">
                    Member classes require an existing account with an active membership or session pack. New to {tenantName}? Contact the facility to get set up.
                  </p>

                  {authError && (
                    <div className="bk-notice bk-notice--danger" role="alert">
                      {authError}
                    </div>
                  )}

                  <form onSubmit={handleSignIn} className="bk-form" aria-busy={authLoading || undefined}>
                    <FieldGroup label="Email">
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={siEmail}
                        onChange={(e) => setSiEmail(e.target.value)}
                        className={FIELD}
                        placeholder="you@example.com"
                      />
                    </FieldGroup>
                    <FieldGroup label="Password">
                      <input
                        type="password"
                        required
                        autoComplete="current-password"
                        value={siPassword}
                        onChange={(e) => setSiPassword(e.target.value)}
                        className={FIELD}
                        placeholder="••••••••"
                      />
                    </FieldGroup>
                    <GoldButton type="submit" loading={authLoading} loadingLabel="Signing in…">
                      Sign In & Continue
                    </GoldButton>
                  </form>
                </div>
              )}

              {/* ── CONFIRM ──────────────────────────────────────────────── */}
              {flowState === "confirm" && (() => {
                const activeEligibility = slotEligibility ?? eligibility;
                const isBlocked = !!activeEligibility && !activeEligibility.eligible;
                const expDate = formatPackDate(activeEligibility?.expires_at);
                return (
                <div className="bk-stack">
                  {/* Athlete picker (multi-kid) */}
                  {kids.length > 1 && (
                    <div>
                      <p className="bk-step-label">Athlete</p>
                      <div className="bk-pills">
                        {kids.map((k) => (
                          <button
                            key={k.id}
                            type="button"
                            onClick={() => setSelectedKidId(k.id)}
                            aria-pressed={selectedKidId === k.id}
                            disabled={confirmLoading}
                            className="bk-pill"
                          >
                            {k.first_name} {k.last_name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {kids.length === 0 && (
                    <p className="bk-notice bk-notice--warning">
                      No athlete found on this account. Please contact the facility for assistance.
                    </p>
                  )}

                  {activeEligibility && activeEligibility.eligible && activeEligibility.plan_type === "otc" && activeEligibility.sessions_remaining != null && (
                    <div className="bk-notice" role="status">
                      <p>
                        <strong>{activeEligibility.plan_name ?? "Session Pack"}:</strong>{" "}
                        {activeEligibility.sessions_total != null
                          ? `${activeEligibility.sessions_remaining} of ${activeEligibility.sessions_total} credits remaining`
                          : `${activeEligibility.sessions_remaining} credits remaining`}
                        {expDate ? ` · Expires ${expDate}` : ""}
                      </p>
                    </div>
                  )}

                  {isBlocked && activeEligibility && (
                    <div className="bk-notice bk-notice--danger" role="alert">
                      {formatEligibilityBanner(activeEligibility)}
                    </div>
                  )}

                  {confirmError && (
                    <div className="bk-notice bk-notice--danger" role="alert">
                      {confirmError}
                    </div>
                  )}

                  <GoldButton
                    onClick={handleConfirmBooking}
                    disabled={kids.length === 0 || loadingEligibility || isBlocked}
                    loading={confirmLoading}
                    loadingLabel="Booking…"
                  >
                    Confirm Booking
                  </GoldButton>
                  <p className="bk-fineprint">
                    A confirmation will be sent to your email.
                  </p>
                </div>
                );
              })()}

              {/* ── SUCCESS ──────────────────────────────────────────────── */}
              {flowState === "success" && (
                <div className="bk-success">
                  <div className="bk-success-mark" aria-hidden="true">✓</div>
                  <div>
                    <h3 className="bk-success-title">You&apos;re booked!</h3>
                    {pendingSlot && selectedType && (
                      <p className="bk-success-detail">
                        {selectedType.name} ·{" "}
                        {formatLongDate(pendingSlot.slot_date)} at{" "}
                        {fmt12(pendingSlot.start_time)}
                        <br />
                        at Infinite Hitting
                      </p>
                    )}
                    {confirmedId && (
                      <p className="bk-fineprint">
                        Ref #{confirmedId.slice(0, 8).toUpperCase()}
                      </p>
                    )}
                  </div>

                  {/* App download */}
                  <div className="bk-summary bk-apps">
                    <p className="bk-summary-main">
                      Track your progress in the Clubhouse app
                    </p>
                    <div className="bk-apps-row">
                      <a
                        href={IOS_APP_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="bk-app-badge"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/app-store-badge.svg"
                          alt="Download on the App Store"
                          width="135"
                          height="40"
                        />
                      </a>
                      {ANDROID_APP_URL ? (
                        <a
                          href={ANDROID_APP_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bk-app-badge"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src="/google-play-badge.svg"
                            alt="Get it on Google Play"
                            width="135"
                            height="40"
                          />
                        </a>
                      ) : null}
                    </div>
                  </div>

                  <Button type="button" variant="ghost" onClick={handleClose}>
                    Book another session
                  </Button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared style constants
// ---------------------------------------------------------------------------

const FIELD = "ui-input";

function FieldGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="ui-field">
      <span className="ui-label">{label}</span>
      {children}
    </label>
  );
}

function GoldButton({
  children,
  disabled,
  loading = false,
  loadingLabel,
  onClick,
  type = "button",
}: {
  children: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  loadingLabel?: React.ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <Button type={type} onClick={onClick} disabled={disabled} loading={loading} loadingLabel={loadingLabel} size="lg" block className="bk-cta">
      {children}
    </Button>
  );
}
