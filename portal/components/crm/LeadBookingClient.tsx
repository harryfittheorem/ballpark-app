"use client";

import { Loader, Skeleton, SkeletonText } from "@/components/ui/Loader";
import { createClient } from "@/lib/supabase/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, MapPin, RotateCcw, ShieldCheck } from "lucide-react";
import type { PublicCalendar } from "../../lib/crm/calendar-types";
import { publicBookingCopy, type PublicBookingCopy } from "../../lib/labels";
import { Spinner } from "../ui/Loader";
import "./lead-booking.css";

type PublicAppointment = { id: string; starts_at: string; status: string; calendar_name: string; location: string; host: string; duration?: number };
type GuestForm = { adult_name: string; email: string; phone: string; athlete_name: string; age: string };
type Step = "choose" | "review" | "confirmed" | "manage" | "reschedule";
const emptyGuest = (): GuestForm => ({ adult_name: "", email: "", phone: "", athlete_name: "", age: "" });
function prefilledGuestFromQuery(): GuestForm {
  if (typeof window === "undefined") return emptyGuest();
  const params = new URLSearchParams(window.location.search);
  return {
    adult_name: (params.get("adult_name") || "").slice(0, 120),
    email: (params.get("email") || "").slice(0, 254),
    phone: (params.get("phone") || "").slice(0, 32),
    athlete_name: (params.get("athlete_name") || "").slice(0, 120),
    age: (params.get("age") || "").replace(/\D/g, "").slice(0, 3),
  };
}
function dateInZone(zone: string, value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value);
  const read = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}
function moveDate(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days, 12));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
}
function partsForDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return { dayName: new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(date), label: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(date), full: new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(date), day: date.getUTCDate() };
}
function showInstant(value: string, timezone: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) {
  try { return new Intl.DateTimeFormat(undefined, { ...options, timeZone: timezone }).format(new Date(value)); }
  catch { return new Intl.DateTimeFormat(undefined, options).format(new Date(value)); }
}
function stableUUID() {
  return crypto.randomUUID();
}
function normalizePhoneE164(value: string) {
  const raw = value.trim();
  if (!raw) return "";
  const cleaned = raw.replace(/[\s().-]/g, "");
  if (/^\+[1-9][0-9]{7,14}$/.test(cleaned)) return cleaned;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (raw.startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return cleaned;
}
function getApiError(body: unknown, fallback: string) {
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
  if (body && typeof body === "object" && "message" in body && typeof body.message === "string") return body.message;
  return fallback;
}
const timezones = [
  "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York",
  "America/Phoenix", "America/Anchorage", "Pacific/Honolulu", "UTC"
];

export default function LeadBookingClient({ slug }: { slug: string }) {
  const [calendar, setCalendar] = useState<PublicCalendar | null>(null);
  const [date, setDate] = useState("");
  const [displayZone, setDisplayZone] = useState("");
  const [selected, setSelected] = useState("");
  const [guest, setGuest] = useState<GuestForm>(() => prefilledGuestFromQuery());
  const [step, setStep] = useState<Step>("choose");
  const [appointment, setAppointment] = useState<PublicAppointment | null>(null);
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [copy, setCopy] = useState<PublicBookingCopy>(() => publicBookingCopy("sports-academy"));
  const bookingKey = useRef({ intent: "", key: "" });
  const actionKey = useRef({ intent: "", key: "" });
  const booted = useRef(false);
  const timezoneAdjusted = useRef(false);
  const autoAdvanced = useRef(false);

  const slots = calendar?.slots ?? [];
  const chosenSlot = slots.find(slot => slot.starts_at === selected);
  const attendeeReady = !copy.fieldsRequired || Boolean(guest.athlete_name.trim() && guest.age.trim());
  const detailsValid = Boolean(guest.adult_name.trim() && guest.email.trim() && guest.phone.trim() && attendeeReady);

  const loadCalendar = useCallback(async (requestedDate: string, keepError = false) => {
    if (!keepError) setError("");
    setCalendar(current => current ? { ...current, slots: [] } : current);
    setLoading(true);
    try {
      const url = `/api/crm/lead-booking?slug=${encodeURIComponent(slug)}&date=${encodeURIComponent(requestedDate)}`;
      const response = await fetch(url, { cache: "no-store", credentials: "omit" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(getApiError(body, `Booking calendar unavailable (${response.status}).`));
      if (!body?.calendar || !Array.isArray(body.calendar.slots)) throw new Error("The booking service returned an unexpected calendar response.");
      if (body.calendar.copy) setCopy(body.calendar.copy as PublicBookingCopy);
      if (!timezoneAdjusted.current) {
        timezoneAdjusted.current = true;
        const locationToday = dateInZone(body.calendar.timezone || "UTC");
        if (locationToday !== requestedDate) {
          setDate(locationToday);
          return;
        }
      }
      if (!autoAdvanced.current) {
        autoAdvanced.current = true;
        // If today has no remaining slots (e.g. after business hours or closed weekday),
        // automatically jump to the first open day within the next 7 days.
        if (body.calendar.slots.length === 0) {
          for (let offset = 1; offset <= 7; offset++) {
            const candidate = moveDate(requestedDate, offset);
            const nextRes = await fetch(`/api/crm/lead-booking?slug=${encodeURIComponent(slug)}&date=${encodeURIComponent(candidate)}`, { cache: "no-store", credentials: "omit" });
            const nextBody = await nextRes.json().catch(() => null);
            if (nextRes.ok && Array.isArray(nextBody?.calendar?.slots) && nextBody.calendar.slots.length > 0) {
              setDate(candidate);
              setCalendar(nextBody.calendar as PublicCalendar);
              return;
            }
          }
        }
      }
      setCalendar(body.calendar as PublicCalendar);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The booking service is unavailable. Retry to try again.");
    } finally { setLoading(false); }
  }, [slug]);

  const loadManagement = useCallback(async (manageToken: string) => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/crm/lead-booking", {
        method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, kind: "manage", token: manageToken })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(getApiError(body, `Could not retrieve this booking (${response.status}).`));
      const result = body?.appointment ?? body;
      if (body?.copy) setCopy(body.copy as PublicBookingCopy);
      if (!result?.id || !result.starts_at) throw new Error("The booking service returned an unexpected management response.");
      setAppointment(result as PublicAppointment); setStep("manage"); setToken(manageToken);
      setDate(dateInZone(calendar?.timezone || "UTC", new Date(result.starts_at)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not retrieve this booking. Check the saved management link and retry.");
    } finally { setLoading(false); }
  }, [slug, calendar?.timezone]);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = dateInZone(zone);
    setDate(today); setDisplayZone(zone);
    // A fragment is deliberately read only in the browser and is never sent as part of a GET request.
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const savedToken = fragment.get("token") || "";
    if (savedToken) {
      setToken(savedToken); setStep("manage");
      void loadManagement(savedToken);
    }
  }, [loadCalendar, loadManagement]);

  // Pre-fill form for logged-in coaches so they don't have to retype their own details
  useEffect(() => {
    const sb = createClient() as unknown as import('@supabase/supabase-js').SupabaseClient;
    void (async () => {
      try {
        const { data: { user } } = await sb.auth.getUser();
        if (!user || user.user_metadata?.app_role !== 'coach') return;
        const { data: coach } = await sb
          .from('coaches')
          .select('first_name, last_name, email, phone')
          .eq('user_id', user.id)
          .maybeSingle();
        if (!coach) return;
        setGuest(prev => ({
          ...prev,
          adult_name: prev.adult_name || `${coach.first_name ?? ''} ${coach.last_name ?? ''}`.trim(),
          email: prev.email || (coach.email ?? ''),
          phone: prev.phone || (coach.phone ?? ''),
        }));
      } catch { /* silent — public page, auth is optional */ }
    })();
  }, []); // only on mount

  useEffect(() => {
    if (!booted.current || !date || step === "manage" || step === "confirmed") return;
    void loadCalendar(date);
  }, [date, loadCalendar, step]);

  const chooseDate = (next: string) => { setDate(next); setSelected(""); setError(""); };
  const startBooking = () => {
    setStep("review"); setError("");
  };
  const submitBooking = async () => {
    if (!chosenSlot || !detailsValid) {
      setError("Choose an available time and complete every required field.");
      setStep("choose"); return;
    }
    const cleanEmail = guest.email.trim().toLowerCase();
    const cleanPhone = normalizePhoneE164(guest.phone);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return setError("Enter a valid email address.");
    if (!/^\+[1-9][0-9]{7,14}$/.test(cleanPhone)) return setError("Enter a valid 10-digit phone number (or international number with +).");
    if (copy.fieldsRequired && (!/^\d+$/.test(guest.age.trim()) || Number(guest.age) < 1 || Number(guest.age) > 120)) return setError("Enter a valid age.");
    if (guest.age.trim() && (!/^\d+$/.test(guest.age.trim()) || Number(guest.age) < 1 || Number(guest.age) > 120)) return setError("Enter a valid age.");
    const canonicalGuest = {
      adult_name: guest.adult_name.trim().replace(/\s+/g, " "),
      email: cleanEmail,
      phone: cleanPhone,
      athlete_name: guest.athlete_name.trim().replace(/\s+/g, " "),
      age: guest.age.trim(),
    };
    const intentBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([slug, chosenSlot.starts_at, canonicalGuest])));
    const bookingIntent = Array.from(new Uint8Array(intentBytes), byte => byte.toString(16).padStart(2, "0")).join("");
    try {
      const saved = sessionStorage.getItem(`lead-booking-pending:${slug}`);
      if (saved && !bookingKey.current.key) bookingKey.current = JSON.parse(saved);
    } catch { /* Same-page retries retain the in-memory receipt key. */ }
    if (bookingKey.current.intent !== bookingIntent) bookingKey.current = { intent: bookingIntent, key: stableUUID() };
    try { sessionStorage.setItem(`lead-booking-pending:${slug}`, JSON.stringify(bookingKey.current)); } catch { /* In-memory retry remains available. */ }
    setSubmitting(true); setError("");
    try {
      const response = await fetch("/api/crm/lead-booking", {
        method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, kind: "book", key: bookingKey.current.key, starts_at: chosenSlot.starts_at, ...canonicalGuest, company_website: companyWebsite })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(getApiError(body, `Booking could not be completed (${response.status}).`));
      if (body?.copy) setCopy(body.copy as PublicBookingCopy);
      if (!body?.appointment?.id || !body?.appointment?.starts_at || typeof body?.token !== "string" || !body.token) throw new Error("The booking service returned an unexpected confirmation response.");
      setAppointment(body.appointment as PublicAppointment); setToken(body.token);
      // The token lives only in the URL fragment, so browsers do not include it in HTTP requests.
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#token=${encodeURIComponent(body.token)}`);
      bookingKey.current = { intent: "", key: "" }; actionKey.current = { intent: "", key: "" }; setStep("confirmed");
      try { sessionStorage.removeItem(`lead-booking-pending:${slug}`); } catch { /* Confirmed management link remains in the fragment. */ }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Booking failed. Your details are still here; retry to try again.");
    } finally { setSubmitting(false); }
  };

  const mutateBooking = async (kind: "cancel" | "reschedule", startsAt?: string) => {
    if (!token) { setError("This management link is missing its token. Use the link saved at booking confirmation."); return; }
    const actionIntent = `${kind}:${startsAt ?? ""}`;
    if (actionKey.current.intent !== actionIntent) actionKey.current = { intent: actionIntent, key: stableUUID() };
    setSubmitting(true); setError(""); setSuccessMessage("");
    try {
      const response = await fetch("/api/crm/lead-booking", {
        method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, kind, token, key: actionKey.current.key, ...(startsAt ? { starts_at: startsAt } : {}) })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(getApiError(body, `Booking ${kind} failed (${response.status}).`));
      const result = body?.appointment ?? body;
      if (!result?.id || !result?.starts_at) throw new Error("The booking service returned an unexpected update response.");
      setAppointment(result as PublicAppointment); setStep("manage");
      setDate(dateInZone(calendar?.timezone || "UTC", new Date(result.starts_at)));
      setSelected(""); setSuccessMessage(kind === "cancel" ? "Your appointment is cancelled." : "Your appointment has been rescheduled.");
      actionKey.current = { intent: "", key: "" };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Booking ${kind} failed. Retry to try again.`);
    } finally { setSubmitting(false); }
  };
  const copyManagementLink = async () => {
    const url = window.location.href;
    try { await navigator.clipboard.writeText(url); setSuccessMessage("Management link copied. Save it somewhere you can find it."); }
    catch { window.prompt("Copy and save this management link", url); }
  };

  const dateDays = useMemo(() => date ? Array.from({ length: 7 }, (_, index) => moveDate(date, index - new Date(`${date}T12:00:00`).getDay())) : [], [date]);
  const calendarDate = date ? partsForDate(date) : null;
  const guestPatch = (key: keyof GuestForm, value: string) => setGuest(current => ({ ...current, [key]: value }));
  const isClosed = !loading && slots.length === 0;
  const terminal = appointment?.status?.toLowerCase() === "cancelled";
  const changeable = appointment?.status === "confirmed" && new Date(appointment.starts_at).getTime() > Date.now();
  const duration = calendar?.duration ?? appointment?.duration;

  return <main className="lead-booking">
    <header className="lb-top"><div className="lb-brand"><span className="lb-mark">C<span>.</span></span><span><b>Clubhouse</b><small>{calendar?.location ?? "BOOK A VISIT"}</small></span></div><span className="lb-public-label">BOOK A VISIT</span></header>
    {loading && !calendar && !appointment ? <div className="lb-grid"><aside className="lb-intro"><SkeletonText lines={4} /></aside><section className="lb-content"><Loader label="Loading booking page" /></section></div> : error && !calendar && !appointment ? <div className="lb-center"><div className="lb-error" role="alert"><strong>{token ? "Booking details unavailable" : "Booking page unavailable"}</strong><p>{error}</p><button className="lb-btn primary" onClick={() => { if (token) void loadManagement(token); else { const current = date || dateInZone("UTC"); void loadCalendar(current); } }}>Retry</button></div></div> : <div className="lb-grid">
      <aside className="lb-intro">
        <div className="lb-kicker">BOOK A VISIT</div>
        <h1>{calendar?.name ?? appointment?.calendar_name ?? "Your visit"}</h1>
        <p>{calendar?.description || copy.intro}</p>
        <div className="lb-meta"><span><Clock3 size={15} />{duration ? `${duration} minutes` : "Lead appointment"}</span><span><MapPin size={15} />{calendar?.location ?? appointment?.location ?? "Clubhouse"}</span><span><CalendarDays size={15} />{calendar?.kind ?? "Lead visit"}</span></div>
        <div className="lb-note"><ShieldCheck size={16} /><span>No member login required. This public link is for lead appointments only.</span></div>
        <div className="lb-note quiet"><span>We do not email a confirmation. Save the management link shown after booking.</span></div>
      </aside>
      <section className="lb-content">
        {step === "confirmed" && appointment ? <Confirmation appointment={appointment} timezone={displayZone || calendar?.timezone || "UTC"} staffLabel={copy.staff} onManage={() => setStep("manage")} onCopy={() => void copyManagementLink()} />
          : step === "manage" && appointment ? <div className="lb-state">
            <div className="lb-state-icon">{terminal ? <Check size={25} /> : <CalendarDays size={25} />}</div>
            <div className="lb-kicker">BOOKING MANAGEMENT</div><h2>{terminal ? "Appointment cancelled" : "Your visit is on the calendar"}</h2>
            <p>{terminal ? "The appointment is cancelled. You can keep this link if you need to check the updated status." : "Your appointment details are available here. No confirmation email was sent."}</p>
            <div className="lb-details"><Detail label="Appointment" value={appointment.calendar_name} /><Detail label="Date and time" value={showInstant(appointment.starts_at, displayZone || calendar?.timezone || "UTC", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })} /><Detail label="Location" value={appointment.location} /><Detail label={copy.staff} value={appointment.host} /><Detail label="Status" value={appointment.status} /></div>
            {successMessage && <div className="lb-success" role="status">{successMessage}</div>}
            {error && <div className="lb-error" role="alert">{error}<button onClick={() => void loadManagement(token)}>Refresh appointment</button></div>}
            {changeable && <div className="lb-actions"><button className="lb-btn" disabled={submitting} onClick={() => { setStep("reschedule"); setDate(dateInZone(calendar?.timezone || "UTC")); setSelected(""); setError(""); }}>Reschedule</button><button className="lb-btn danger" disabled={submitting} onClick={() => { if (window.confirm("Cancel this appointment?")) void mutateBooking("cancel"); }}>Cancel appointment</button></div>}
            <div className="lb-token-callout"><span><strong>Private management link</strong><small className="lb-url">Saved in this page’s address. Keep it private and use Copy link to save it.</small></span><button className="lb-btn" onClick={() => void copyManagementLink()}>Copy link</button></div>
            <p className="lb-save-link"><strong>Keep this link.</strong> It contains your private management token after the # fragment. No email will arrive.</p>
          </div>
          : <div className="lb-booking">
            <div className="lb-content-head"><div><div className="lb-kicker">{step === "review" ? "REVIEW YOUR VISIT" : step === "reschedule" ? "CHOOSE A NEW TIME" : "SELECT A TIME"}</div><h2>{step === "review" ? "Check the details" : step === "reschedule" ? "Find another time" : "Find a time that works"}</h2></div><span className="lb-duration">{calendar?.duration} min</span></div>
            {(step === "choose" || step === "reschedule") && <>
              <div className="lb-month"><button className="lb-icon" aria-label="Previous week" onClick={() => chooseDate(moveDate(date, -7))}><ChevronLeft size={18} /></button><strong>{calendarDate?.label}</strong><button className="lb-icon" aria-label="Next week" onClick={() => chooseDate(moveDate(date, 7))}><ChevronRight size={18} /></button></div>
              <div className="lb-days">{dateDays.map(day => {
                const detail = partsForDate(day);
                const available = slots.some(slot => dateInZone(calendar?.timezone || "UTC", new Date(slot.starts_at)) === day);
                return <button key={day} className={day === date ? "selected" : ""} aria-pressed={day === date} onClick={() => chooseDate(day)}><small>{detail.dayName}</small><b>{detail.day}</b><i className={available ? "available" : ""} /></button>;
              })}</div>
              <label className="lb-zone"><span>Times shown in</span><select value={displayZone} onChange={event => setDisplayZone(event.target.value)}>{Array.from(new Set([...timezones, calendar?.timezone ?? "", Intl.DateTimeFormat().resolvedOptions().timeZone])).filter(Boolean).map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}</select></label>
              <div className="lb-slots-head"><strong>{calendarDate?.full}</strong><span>{slots.length} {slots.length === 1 ? "time" : "times"} available</span></div>
              {loading ? <div className="lb-slots" role="status" aria-label="Loading availability">{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} h={48} />)}</div> : isClosed ? <div className="lb-empty"><CalendarDays size={19} /><strong>No times available</strong><span>Try another date or contact the front desk.</span></div> : <div className="lb-slots">{slots.map(slot => <button key={slot.starts_at} className={selected === slot.starts_at ? "selected" : ""} aria-pressed={selected === slot.starts_at} onClick={() => { setSelected(slot.starts_at); setError(""); }}><span>{showInstant(slot.starts_at, displayZone || calendar?.timezone || "UTC")}</span><small>{selected === slot.starts_at ? "Selected" : "Select"}</small></button>)}</div>}
            </>}
            {step === "choose" && <div className="lb-form">
              <div className="lb-section-title"><span>01</span><div><strong>{copy.who}</strong><small>{copy.fieldsRequired ? `${copy.contactName}, phone, email, and ${copy.attendeeTitle.toLowerCase()} are required.` : "Contact name, phone, and email are required."}</small></div></div>
              <div className="lb-form-grid">
                <label><span>{copy.contactName}{copy.contactHint ? ` · ${copy.contactHint}` : ""}</span><input autoComplete="name" value={guest.adult_name} onChange={event => guestPatch("adult_name", event.target.value)} placeholder="Full name" /></label>
                <label><span>Email address</span><input autoComplete="email" type="email" value={guest.email} onChange={event => guestPatch("email", event.target.value)} placeholder="name@example.com" /></label>
                <label><span>Phone number</span><input autoComplete="tel" type="tel" value={guest.phone} onChange={event => guestPatch("phone", event.target.value)} placeholder="(555) 123-4567" /></label>
                <label><span>{copy.attendeeName}{copy.fieldsRequired ? "" : " · optional"}</span><input value={guest.athlete_name} onChange={event => guestPatch("athlete_name", event.target.value)} placeholder="Name" required={copy.fieldsRequired || undefined} /></label>
                <label><span>{copy.attendeeAge}{copy.fieldsRequired ? "" : " · optional"}</span><input inputMode="numeric" value={guest.age} onChange={event => guestPatch("age", event.target.value)} placeholder="Age" required={copy.fieldsRequired || undefined} /></label>
              </div>
              <div className="lb-honeypot" aria-hidden="true"><input name="hp_leave_blank" aria-label="Leave blank" tabIndex={-1} autoComplete="nope" data-lpignore="true" data-1p-ignore="true" value={companyWebsite} onChange={event => setCompanyWebsite(event.target.value)} /></div>
              {error && <div className="lb-error" role="alert">{error}<button onClick={() => setError("")}>Dismiss</button></div>}
              <div className="lb-form-footer"><span>Submitting requests this visit; it does not create a membership.</span><button className="lb-btn primary" disabled={!selected || !detailsValid || loading} onClick={startBooking}>Review visit <ArrowRight size={15} /></button></div>
            </div>}
            {step === "review" && chosenSlot && <div className="lb-review">
              <button className="lb-back" onClick={() => { setStep("choose"); setError(""); }}><ArrowLeft size={14} /> Back to details</button>
              <div className="lb-details">
                <Detail label="Appointment" value={`${calendar?.name ?? ""} · ${calendar?.duration} minutes`} />
                <Detail label="Date and time" value={`${showInstant(chosenSlot.starts_at, displayZone || calendar?.timezone || "UTC", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}`} />
                <Detail label="Location" value={calendar?.location ?? ""} />
                <Detail label={copy.contactName} value={`${guest.adult_name} · ${guest.email} · ${guest.phone}`} />
                {(copy.fieldsRequired || guest.athlete_name.trim() || guest.age.trim()) && <Detail label={copy.attendeeTitle} value={`${guest.athlete_name}${guest.age.trim() ? ` · age ${guest.age}` : ""}`} />}
              </div>
              {error && <div className="lb-error" role="alert">{error}<button onClick={() => setError("")}>Dismiss</button></div>}
              <div className="lb-form-footer"><span>Review carefully before confirming.</span><button className="lb-btn primary" disabled={submitting} aria-busy={submitting || undefined} onClick={() => void submitBooking()}>{submitting ? <Spinner size={14} /> : <Check size={15} />}{submitting ? "Submitting…" : "Confirm booking"}</button></div>
            </div>}
            {step === "reschedule" && <div className="lb-form-footer lb-reschedule-footer"><span>Select an open time above. Your original visit remains until rescheduling succeeds.</span><button className="lb-btn primary" disabled={!selected || submitting} onClick={() => void mutateBooking("reschedule", selected)}>{submitting ? <Spinner size={14} /> : <RotateCcw size={15} />}{submitting ? "Updating…" : "Confirm new time"}</button><button className="lb-btn" onClick={() => setStep("manage")}>Back</button></div>}
            {error && (step === "choose" || step === "reschedule") && <div className="lb-error" role="alert">{error}<button onClick={() => { setError(""); if (date) void loadCalendar(date); }}>Retry / dismiss</button></div>}
          </div>}
      </section>
    </div>}
    <footer className="lb-footer"><span>Clubhouse</span><span>Visit booking · no member sign-in</span></footer>
  </main>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div><small>{label}</small><strong>{value || "—"}</strong></div>;
}
function Confirmation({ appointment, timezone, staffLabel, onManage, onCopy }: { appointment: PublicAppointment; timezone: string; staffLabel: string; onManage: () => void; onCopy: () => void }) {
  return <div className="lb-state">
    <div className="lb-state-icon"><Check size={25} /></div><div className="lb-kicker">BOOKING CONFIRMED</div><h2>You’re on the calendar</h2>
    <p>Your visit is booked. No email will be sent; keep the private link in this browser or save it now.</p>
    <div className="lb-details"><Detail label="Appointment" value={appointment.calendar_name} /><Detail label="Date and time" value={showInstant(appointment.starts_at, timezone, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })} /><Detail label="Location" value={appointment.location} /><Detail label={staffLabel} value={appointment.host} /><Detail label="Status" value={appointment.status} /></div>
    <div className="lb-token-callout"><ShieldCheck size={16} /><span><strong>Save this private page link.</strong> Anyone with this link can manage the visit. Its private code is sent only when retrieving or changing this appointment.</span><button className="lb-btn" onClick={onCopy}>Copy link</button></div>
    <button className="lb-btn primary" onClick={onManage}>Manage this visit <ArrowRight size={15} /></button>
  </div>;
}
