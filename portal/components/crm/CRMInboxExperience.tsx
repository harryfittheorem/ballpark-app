"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowLeft, ArrowUpRight, CalendarDays, CheckCheck, ChevronDown, Clock3, Copy, Mail, MessageCircle, MoreHorizontal, Plus, RefreshCw, Search, Send, ShieldCheck, Star, Tag, UserRound, X } from "lucide-react";
import type { CRMCommand, CRMState, CRMThread } from "@/lib/crm/types";
import { normalizeCRMThread } from "../../lib/crm/normalize";
import type { SuiteSnapshot } from "@/lib/crm/suite-types";
import { calendarKindLabel, type BookingAppointmentDetail, type LeadCalendar } from "@/lib/crm/calendar-types";
import type { ReviewsStatus } from "@/lib/crm/reviews-types";
import { readJsonResponse } from "@/lib/crm/safe-json";
import CRMEmailThread from "./CRMEmailThread";
import CRMNormalConversation from "./CRMNormalConversation";
import { CRMContactCalling } from "./CRMContactCalling";
import CRMContactWorkspace from "./CRMContactWorkspace";
import CRMExperienceDialog from "./CRMExperienceDialog";
import CRMCustomMerge from "./CRMCustomMerge";
import CRMInboxReviewsPane, { reviewStars, type ReviewPreviewPayload } from "./CRMInboxReviewsPane";
import CRMReviewRequestModal from "./CRMReviewRequestModal";
import ConversationMilestonePill from "./ConversationMilestonePill";
import { extractConversationMilestones, mergeMessagesAndMilestones, type ConversationActivityItem } from "./conversation-milestones";
import { peekCachedSuite, peekCrmCache, shareSuite, writeCrmCache } from "./suitePrefetch";

type Message = { id: string; thread_id: string; purpose: string; body: string; status: string; reason: string | null; scheduled_at: string | null; created_at: string; attempted_at: string | null };
type Pilot = { configured: boolean; active: boolean; paused: boolean; operator_id: string; approved_numbers?: string[] };
type Props = {
  state: CRMState; actorId: string; selectedId: string; canManage: boolean; preview: boolean; busy: boolean;
  active?: boolean; navigationTarget?: { threadId: string; token: number };
  grantedLocations?: { id: string; name: string }[];
  smsDraft: string; noteDraft: string; onDraft: (kind: "sms" | "note", text: string) => void;
  onSelect: (id: string) => void; onCommand: (kind: string, options?: Partial<CRMCommand>) => Promise<boolean>;
  onRefresh: () => Promise<void>; onSettings: (tab?: "channels" | "email" | "test") => void; onTools: () => void; onContacts: () => void; onCalendars?: () => void; onReviews?: () => void;
  onOpenContact: (contactId: string) => void;
};
const label = (t: CRMThread) => {
  const raw = (t.parent || (t as CRMThread & { adult?: string }).adult || "").trim();
  if (!raw) return "New contact";
  return /^(Guardian verification required|Unverified parent)$/i.test(raw) ? "New contact" : raw;
};
const time = (v: string, zone: string) => {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone || "UTC" }).format(d);
};
const initials = (v: string) => (v || "").trim().split(/\s+/).filter(Boolean).map(s => s[0]).slice(0, 2).join("") || "?";
const statusLabel = (status: string, message: Message | null) => {
  if (status === "queued") return message?.scheduled_at ? "Scheduled" : "Sending";
  if (status === "held") return "Needs attention";
  if (status === "suppressed") return message?.reason === "Cancelled by staff" ? "Cancelled" : "Not sent";
  if (status === "accepted") return "Accepted by provider · delivery not confirmed";
  if (status === "unknown") return "Outcome unknown";
  if (status === "unconfirmed") return "Status unavailable · check delivery evidence";
  return status;
};

export default function CRMInboxExperience(props: Props) {
  const { state, actorId, selectedId, preview, busy, onCommand, onRefresh } = props;
  const location = state.location;
  const threads = useMemo(() => (state.threads ?? []).map(normalizeCRMThread), [state.threads]);
  const thread = threads.find(t => t.id === selectedId);
  const [mode, setMode] = useState<"sms" | "email" | "note">("sms");
  const [mobile, setMobile] = useState<"list" | "thread" | "contact">("list");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [messages, setMessages] = useState<Message[]>([]);
  const [contactEntities, setContactEntities] = useState<Record<string, string>>({});
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [suite, setSuite] = useState<SuiteSnapshot | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [contactWorkspaceOpen, setContactWorkspaceOpen] = useState(false);
  const [rightTab, setRightTab] = useState<"contact" | "appointments" | "activity">("contact");
  const [showActivity, setShowActivity] = useState(true);
  const [threadActivity, setThreadActivity] = useState<ConversationActivityItem[]>([]);
  const [calendars, setCalendars] = useState<(LeadCalendar & { locationId: string; locationName?: string })[]>([]);
  const [calendarsLoading, setCalendarsLoading] = useState(false);
  const [selectedCalSlug, setSelectedCalSlug] = useState("");
  const [bookingDate, setBookingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bookingDateManual, setBookingDateManual] = useState(false);
  const [calSlots, setCalSlots] = useState<{ starts_at: string; ends_at: string }[]>([]);
  const [calSlotsLoading, setCalSlotsLoading] = useState(false);
  const [calSlotsError, setCalSlotsError] = useState("");
  const [pickedSlot, setPickedSlot] = useState("");
  const [bookEmail, setBookEmail] = useState("");
  const [bookAthlete, setBookAthlete] = useState("");
  const [bookAge, setBookAge] = useState("12");
  const [bookingBusy, setBookingBusy] = useState(false);
  const [apptStatusBusy, setApptStatusBusy] = useState<"" | "completed" | "no_show" | "cancelled">("");
  const [apptDetail, setApptDetail] = useState<BookingAppointmentDetail | null>(null);
  const [apptNote, setApptNote] = useState("");
  const [apptNoteLoading, setApptNoteLoading] = useState(false);
  const [apptNoteSaving, setApptNoteSaving] = useState(false);
  const [apptNoteError, setApptNoteError] = useState("");
  const [permission, setPermission] = useState(false);
  const [permissionSource, setPermissionSource] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [pending, setPending] = useState(false);
  const [reviewsData, setReviewsData] = useState<ReviewsStatus | null>(null);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsError, setReviewsError] = useState("");
  const [reviewsActionError, setReviewsActionError] = useState("");
  const [reviewsNotice, setReviewsNotice] = useState("");
  const [reviewsBusy, setReviewsBusy] = useState(false);
  const [selectedReviewId, setSelectedReviewId] = useState("");
  const [reviewPreview, setReviewPreview] = useState<ReviewPreviewPayload | null>(null);
  const [reviewUncertain, setReviewUncertain] = useState(false);
  const [reviewRequestOpen, setReviewRequestOpen] = useState(false);
  const reviewsGen = useRef(0);
  const query = `location_id=${encodeURIComponent(location.id)}${preview ? "&preview=1" : ""}`;
  const reviewsEndpoint = `/api/crm/reviews?${query}`;
  const isReviewsFilter = filter === "Google Reviews";
  const latest = (t: CRMThread) => {
    const evs = t.events ?? [];
    return [...evs].reverse().find(e => !/^(Provider status|Message status)$/i.test((e.body || "").trim())) || evs[evs.length - 1];
  };
  const needsReply = (t: CRMThread) => [...(t.events ?? [])].reverse().find(e => (e.kind || "").toLowerCase().includes("sms"))?.author === "parent";
  const needsAttention = (t: CRMThread) => t.hold === "STOP" || messages.some(m => m.thread_id === t.id && ["failed", "undelivered"].includes(m.status));
  const visible = threads.filter(t => `${label(t)} ${t.phone} ${t.athlete}`.toLowerCase().includes(search.toLowerCase()) &&
    (filter === "All" || (filter === "Needs reply" ? needsReply(t) : needsAttention(t))));
  const visibleReviews = useMemo(() => {
    const list = reviewsData?.page?.reviews || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(r =>
      `${r.reviewer?.displayName || ""} ${r.comment || ""} ${r.reviewReply?.comment || ""}`.toLowerCase().includes(q),
    );
  }, [reviewsData?.page?.reviews, search]);
  const selectedReview = useMemo(
    () => visibleReviews.find(r => r.reviewId === selectedReviewId) || visibleReviews[0] || null,
    [visibleReviews, selectedReviewId],
  );
  const reloadReviews = useCallback(async () => {
    const identity = ++reviewsGen.current;
    setReviewsLoading(true);
    setReviewsError("");
    try {
      const response = await fetch(reviewsEndpoint, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<ReviewsStatus & { error?: string }>(response, "Google reviews could not be loaded");
      if (identity !== reviewsGen.current) return;
      if (!parsed.ok) throw new Error(parsed.error || `Google reviews could not be loaded (HTTP ${response.status}).`);
      setReviewsData(parsed.data);
      setReviewUncertain(["attempting", "unknown", "conflict"].includes(parsed.data.operation?.status || ""));
      setSelectedReviewId(current => {
        const list = parsed.data.page?.reviews || [];
        return list.some(r => r.reviewId === current) ? current : (list[0]?.reviewId || "");
      });
    } catch (e) {
      if (identity === reviewsGen.current) setReviewsError(e instanceof Error ? e.message : "Google reviews could not be loaded.");
    } finally {
      if (identity === reviewsGen.current) setReviewsLoading(false);
    }
  }, [reviewsEndpoint]);
  useEffect(() => {
    if (props.active === false || !isReviewsFilter) return;
    void reloadReviews();
  }, [props.active, isReviewsFilter, reloadReviews]);
  const postReviewAction = useCallback(async (body: Record<string, unknown>, options?: { success?: string }) => {
    if (!reviewsData || reviewsBusy) return false;
    setReviewsBusy(true);
    setReviewsActionError("");
    setReviewsNotice("");
    try {
      const response = await fetch(reviewsEndpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...body, revision: reviewsData.revision }),
      });
      const parsed = await readJsonResponse<ReviewsStatus & { error?: string; preview?: ReviewPreviewPayload }>(
        response,
        "The review action was not completed",
      );
      if (!parsed.ok) {
        if (response.status >= 500) {
          setReviewUncertain(true);
          setReviewsNotice("The result is not confirmed. Do not repeat this public action. Reconcile its status first.");
        }
        throw new Error(parsed.error || `The review action was not completed (HTTP ${response.status}).`);
      }
      setReviewsData(parsed.data);
      if (body.action === "reconcile") setReviewUncertain(false);
      if (parsed.data.preview) {
        setReviewPreview(parsed.data.preview);
        return true;
      }
      if (body.action === "reply") {
        setReviewsNotice(
          parsed.data.operation?.status === "confirmed"
            ? "Google’s current response matches this public action."
            : "The public outcome needs reconciliation. Do not repeat the action.",
        );
        setReviewPreview(null);
      } else if (options?.success) {
        setReviewsNotice(options.success);
      }
      if (body.action === "accept_provider") setReviewPreview(null);
      return true;
    } catch (e) {
      if (body.action === "reply" && body.operation_id) {
        setReviewUncertain(true);
        setReviewsNotice("The public action could not be confirmed. Do not repeat it. Reconcile provider status first.");
      }
      setReviewsActionError(e instanceof Error ? e.message : "The review action could not be confirmed.");
      void reloadReviews();
      return false;
    } finally {
      setReviewsBusy(false);
    }
  }, [reviewsData, reviewsBusy, reviewsEndpoint, reloadReviews]);
  const clearReviewPreview = useCallback(() => setReviewPreview(null), []);
  const reloadStatus = useCallback(async () => {
    const messagesUrl = `/api/crm/messages?${query}`;
    try {
      const response = await fetch(messagesUrl, { credentials: "include", cache: "no-store" });
      const parsed = await readJsonResponse<{ messages?: Message[]; contacts?: { thread_id: string; adult_entity_id: string }[]; error?: string }>(
        response,
        "Message status unavailable",
      );
      if (!parsed.ok) throw new Error(parsed.error || "Message status unavailable");
      const result = parsed.data;
      const nextMessages = result.messages || [];
      setMessages(nextMessages); setError("");
      const entityMap = Object.fromEntries((result.contacts || []).map((c: { thread_id: string; adult_entity_id: string }) => [c.thread_id, c.adult_entity_id]));
      setContactEntities(entityMap);
      writeCrmCache(messagesUrl, { messages: nextMessages, contactEntities: entityMap });
    } catch (e) { setError(e instanceof Error ? e.message : "Message status unavailable"); }
  }, [query]);
  useEffect(() => {
    if (props.active === false) return;
    const messagesUrl = `/api/crm/messages?${query}`;
    const pilotUrl = `/api/crm/pilot?${query}`;
    const suiteUrl = `/api/crm/suite?${query}`;
    const cachedMessages = peekCrmCache<{ messages: Message[]; contactEntities: Record<string, string> }>(messagesUrl);
    if (cachedMessages) {
      setMessages(cachedMessages.messages);
      setContactEntities(cachedMessages.contactEntities);
    }
    const cachedPilot = peekCrmCache<Pilot>(pilotUrl);
    if (cachedPilot) setPilot(cachedPilot);
    const cachedSuite = peekCachedSuite(suiteUrl);
    if (cachedSuite?.ok) {
      const payload = cachedSuite.payload as { suite?: SuiteSnapshot } | null;
      if (payload?.suite) setSuite(payload.suite);
    }
    void reloadStatus();
    void fetch(pilotUrl, { credentials: "include", cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(r => {
        const nextPilot = (r?.pilot || null) as Pilot | null;
        setPilot(nextPilot);
        if (nextPilot) writeCrmCache(pilotUrl, nextPilot);
      })
      .catch(() => { if (!cachedPilot) setPilot(null); });
    void shareSuite(suiteUrl)
      .then(r => {
        const payload = r.ok ? r.payload as { suite?: SuiteSnapshot } | null : null;
        if (payload?.suite) setSuite(payload.suite);
        else if (!cachedSuite) setSuite(null);
      })
      .catch(() => { if (!cachedSuite) setSuite(null); });
  }, [query, reloadStatus, props.active]);
  useEffect(() => {
    if (props.active === false) return;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      void reloadStatus();
      void onRefresh();
    };
    const timer = setInterval(tick, 25000);
    return () => clearInterval(timer);
  }, [props.active, reloadStatus, onRefresh]);
  useEffect(() => {
    if (props.navigationTarget?.token) setMobile(props.navigationTarget.threadId ? "thread" : "list");
  }, [props.navigationTarget?.token]);
  const calendarScopesKey = [
    `${location.id}:${location.name}`,
    ...(props.grantedLocations || []).filter(l => l.id !== location.id).map(l => `${l.id}:${l.name}`),
  ].join("|");
  useEffect(() => {
    if (props.active === false || rightTab !== "appointments") return;
    let active = true;
    setCalendarsLoading(prev => prev || calendars.length === 0);
    const scopes = calendarScopesKey.split("|").filter(Boolean).map(entry => {
      const idx = entry.indexOf(":");
      return { id: entry.slice(0, idx), name: entry.slice(idx + 1) };
    });
    void Promise.all(scopes.map(async scope => {
      const q = `location_id=${encodeURIComponent(scope.id)}${preview ? "&preview=1" : ""}`;
      try {
        const r = await fetch(`/api/crm/calendars?${q}`, { credentials: "include", cache: "no-store" });
        if (!r.ok) return [] as (LeadCalendar & { locationId: string; locationName?: string })[];
        const data = await r.json();
        return ((data?.snapshot?.calendars || []) as LeadCalendar[])
          .filter(c => c.active)
          .map(c => ({ ...c, locationId: scope.id, locationName: scope.id === location.id ? undefined : scope.name }));
      } catch {
        return [] as (LeadCalendar & { locationId: string; locationName?: string })[];
      }
    }))
      .then(groups => {
        if (!active) return;
        const seen = new Set<string>();
        const list = groups.flat().filter(c => {
          if (seen.has(c.id)) return false;
          seen.add(c.id);
          return true;
        });
        setCalendars(list);
        setSelectedCalSlug(prev => (prev && list.some(c => c.slug === prev) ? prev : list[0]?.slug || ""));
      })
      .catch(() => { if (active) setCalendars([]); })
      .finally(() => { if (active) setCalendarsLoading(false); });
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.active, rightTab, calendarScopesKey, preview]);
  const selectedCalendar = calendars.find(c => c.slug === selectedCalSlug);
  const selectedCalendarLocId = selectedCalendar?.locationId || location.id;
  useEffect(() => {
    if (props.active === false || rightTab !== "appointments" || !selectedCalSlug || !bookingDate) {
      setCalSlots([]); setCalSlotsError(""); return;
    }
    let active = true;
    setCalSlotsLoading(true); setCalSlotsError(""); setPickedSlot("");
    const fetchDay = async (day: string) => {
      const q = `location_id=${encodeURIComponent(selectedCalendarLocId)}&slug=${encodeURIComponent(selectedCalSlug)}&date=${encodeURIComponent(day)}${preview ? "&preview=1" : ""}`;
      const r = await fetch(`/api/crm/calendars?${q}`, { credentials: "include", cache: "no-store" });
      const body = await r.json().catch(() => null);
      return { ok: r.ok, body, day, slots: (body?.calendar?.slots || []) as { starts_at: string; ends_at: string }[] };
    };
    void (async () => {
      try {
        const first = await fetchDay(bookingDate);
        if (!active) return;
        if (!first.ok) { setCalSlots([]); setCalSlotsError(first.body?.error || "Slots unavailable for this date."); return; }
        if (first.slots.length > 0 || bookingDateManual) {
          setCalSlots(first.slots);
          return;
        }
        // Auto-advance up to 7 days ahead when today has no remaining slots (e.g. after business hours or closed weekday).
        const base = new Date(`${bookingDate}T12:00:00Z`);
        const nextDays = Array.from({ length: 7 }, (_, i) => {
          const d = new Date(base.getTime() + (i + 1) * 86400000);
          return d.toISOString().slice(0, 10);
        });
        const checks = await Promise.all(nextDays.map(fetchDay));
        if (!active) return;
        const found = checks.find(c => c.ok && c.slots.length > 0);
        if (found) {
          setBookingDate(found.day);
          setCalSlots(found.slots);
        } else {
          setCalSlots([]);
        }
      } catch {
        if (active) { setCalSlots([]); setCalSlotsError("Could not load calendar slots."); }
      } finally {
        if (active) setCalSlotsLoading(false);
      }
    })();
    return () => { active = false; };
  }, [props.active, rightTab, selectedCalSlug, selectedCalendarLocId, bookingDate, bookingDateManual, preview]);
  useEffect(() => {
    if (props.active === false || !thread?.id) { setBookEmail(""); setThreadActivity([]); return; }
    let active = true;
    void fetch(`/api/crm/contact-workspace?${query}&thread_id=${encodeURIComponent(thread.id)}`, { credentials: "include", cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(r => {
        if (!active) return;
        setBookEmail(r?.workspace?.contact?.email || "");
        setThreadActivity(Array.isArray(r?.workspace?.activity?.items) ? r.workspace.activity.items : []);
      })
      .catch(() => { if (active) setThreadActivity([]); });
    return () => { active = false; };
  }, [props.active, query, thread?.id, thread?.revision]);
  const milestones = useMemo(() => extractConversationMilestones(threadActivity), [threadActivity]);
  useEffect(() => {
    if (rightTab !== "appointments" || !thread?.booking) {
      setApptDetail(null); setApptNote(""); setApptNoteError(""); return;
    }
    let active = true;
    setApptNoteLoading(true); setApptNoteError("");
    const q = `location_id=${encodeURIComponent(location.id)}${preview ? "&preview=1" : ""}&booking_id=${encodeURIComponent(thread.booking.id)}`;
    fetch(`/api/crm/calendars?${q}`, { credentials: "include", cache: "no-store" })
      .then(async r => {
        const data = await r.json().catch(() => null) as { note?: string; appointment?: BookingAppointmentDetail | null; error?: string } | null;
        if (!r.ok) throw new Error(data?.error || "Could not load appointment details.");
        return data;
      })
      .then(data => {
        if (!active) return;
        const detail = data?.appointment ?? null;
        setApptDetail(detail);
        setApptNote(typeof data?.note === "string" ? data.note : (detail?.note ?? ""));
      })
      .catch(() => { if (active) setApptNoteError("Could not load appointment details."); })
      .finally(() => { if (active) setApptNoteLoading(false); });
    return () => { active = false; };
  }, [rightTab, thread?.booking?.id, thread?.booking?.status, location.id, preview]);

  async function saveApptNote() {
    if (!thread?.booking || apptNoteSaving) return;
    setApptNoteSaving(true); setApptNoteError("");
    try {
      const q = `location_id=${encodeURIComponent(location.id)}${preview ? "&preview=1" : ""}`;
      const r = await fetch(`/api/crm/calendars?${q}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind: "save_appointment_note", booking_id: thread.booking.id, note: apptNote } }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error((data as { error?: string })?.error || "Note save failed.");
      setNotice("Appointment note saved.");
    } catch (e) { setApptNoteError(e instanceof Error ? e.message : "Note save failed."); }
    finally { setApptNoteSaving(false); }
  }

  async function updateBookingStatus(nextStatus: "completed" | "no_show" | "cancelled") {
    if (!thread?.booking || apptStatusBusy) return;
    if (nextStatus === "cancelled" && !window.confirm("Cancel this appointment? This cannot be undone.")) return;
    setApptStatusBusy(nextStatus); setError(""); setNotice("");
    try {
      const q = `location_id=${encodeURIComponent(location.id)}${preview ? "&preview=1" : ""}`;
      const r = await fetch(`/api/crm/calendars?${q}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind: "booking_outcome", booking_id: thread.booking.id, status: nextStatus } }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error((data as { error?: string })?.error || "Appointment status update failed.");
      setApptDetail(current => current ? { ...current, status: nextStatus } : current);
      const confirmation = nextStatus === "completed"
        ? "Appointment marked as showed."
        : nextStatus === "no_show"
          ? "Appointment marked as no-show."
          : "Appointment cancelled.";
      setNotice(confirmation);
      await onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Appointment status update failed."); }
    finally { setApptStatusBusy(""); }
  }

  async function bookCalendarSlot() {
    if (!thread || !selectedCalSlug || !pickedSlot || bookingBusy) return;
    if (!bookEmail.trim()) { setError("Enter an email address for this contact to book."); return; }
    setBookingBusy(true); setError("");
    try {
      const q = `location_id=${encodeURIComponent(selectedCalendarLocId)}${preview ? "&preview=1" : ""}`;
      const response = await fetch(`/api/crm/calendars?${q}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command: {
            kind: "book", slug: selectedCalSlug, key: crypto.randomUUID(), starts_at: pickedSlot,
            adult_name: label(thread), athlete_name: (bookAthlete || thread.athlete || label(thread)).trim(),
            age: Math.max(1, Math.min(120, Number(bookAge) || thread.age || 12)),
            phone: thread.phone,
            email: bookEmail.trim(),
          },
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Could not book this slot.");
      setPickedSlot(""); setNotice(`Appointment booked for ${time(pickedSlot, location.timezone)}.`);
      await onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not book this slot."); }
    finally { setBookingBusy(false); }
  }
  const templates = suite?.records.filter(r => r.kind === "template" && typeof r.data.wording === "string") || [];
  const tags = suite?.records.filter(r => r.kind === "tag" && r.data.entity === "adult" && !r.data.archived) || [];
  const appliedTags = suite?.records.filter(r => r.kind === "tagging" && !r.data.removed && r.data.entity_type === "adult" &&
    r.data.entity_id === (thread ? contactEntities[thread.id] : undefined)) || [];
  const timeline = useMemo(() => {
    if (!thread) return [];
    const out = messages.filter(m => m.thread_id === thread.id);
    const events = (thread.events ?? []).filter(e => !(e.author === "staff" && (e.kind || "").toLowerCase().includes("sms") && out.some(m => m.body === e.body)));
    return [
      ...events.map(e => ({ id: e.id, body: e.body, at: e.at, outgoing: e.author === "staff", note: e.kind === "private note", status: e.author === "staff" && e.status === "queued" ? "unconfirmed" : e.status, author: e.author, simulated: e.simulated, message: null as Message | null,
        channel:(e.kind || "").toLowerCase().includes("email")?"email":(e.kind || "").toLowerCase().includes("sms")?"sms":null,
        attemptId:(e as typeof e & {attempt_id?:string}).attempt_id })),
      ...out.map(m => ({ id: m.id, body: m.body, at: m.created_at, outgoing: true, note: false, status: m.status, author: "staff", simulated: location.simulated, message: m,channel:"sms",attemptId:undefined })),
    ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  }, [thread, messages, location.simulated]);
  const draft = mode === "note" ? props.noteDraft : props.smsDraft;
  async function action(kind: string, extra: Partial<CRMCommand> = {}) {
    if (pending) return false;
    setPending(true);
    try {
      const ok = await onCommand(kind, extra);
      if (ok) await reloadStatus();
      return ok;
    } finally { setPending(false); }
  }
  async function send(later = false) {
    if (!draft.trim()) return;
    const ok = await action(mode === "note" ? "note" : later ? "send_later" : "send", {
      text: draft.trim(), ...(later ? { scheduled_at: new Date(scheduledAt).toISOString() } : {}),
    });
    if (ok) { props.onDraft(mode === "note" ? "note" : "sms", ""); setScheduleOpen(false); setNotice(mode === "note" ? "Private note saved." : later ? "Scheduled. Eligibility is checked again at sending time." : "Saved for sending. Delivery status appears beside the message."); }
  }
  const openReview = () => { if (thread) { setRightTab("contact"); setMobile("contact"); } };
  const exactContactId = thread ? (thread.family_id ? `family:${thread.family_id}` : `thread:${thread.id}`) : "";
  const availableSlots = (state.slots || []).filter(s => s.available);
  async function copyBookingLink(slug: string, name: string) {
    const link = `${window.location.origin}/book/${slug}`;
    try { await navigator.clipboard.writeText(link); setNotice(`Copied booking link for ${name}.`); }
    catch { setNotice(`Booking link: ${link}`); }
  }
  async function changeTag(kind: "tag_apply" | "tag_remove", id: string) {
    if (!thread || pending) return;
    setPending(true);
    try {
      const response = await fetch(`/api/crm/suite?${query}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind, key: crypto.randomUUID(), ...(kind === "tag_apply" ? { tag_id: id, entity_type: "adult", entity_id: thread.id, reason: "Staff contact tag update" } : { id, reason: "Staff contact tag removal" }) } }) });
      const parsed = await readJsonResponse<{ suite?: SuiteSnapshot; error?: string }>(response, "Tag update failed");
      if (!parsed.ok || !parsed.data.suite) throw new Error(parsed.error || "Tag update failed");
      setSuite(parsed.data.suite);
    } catch (e) { setError(e instanceof Error ? e.message : "Tag update failed"); }
    finally { setPending(false); }
  }
  const disabled = busy || pending;
  const channelReady = ["connected", "rehearsal", ...(preview ? ["simulated"] : [])].includes((location.connection || "").toLowerCase()) && !!location.sender;
  const transportPaused = !!pilot?.configured && (!pilot.active || pilot.paused);
  const sendingAvailable = channelReady && !transportPaused;
  const setupAction = props.canManage
    ? <button onClick={() => props.onSettings("channels")}>Set up communication channels</button>
    : <span>Ask a location manager to connect communication channels.</span>;
  return <section className="cx-workspace" aria-label="Conversation workspace">
    <div className="cx-pagehead"><div><small>{location.name} · Shared inbox</small><h1>Conversations</h1><p>A good conversation starts with a thoughtful reply.</p></div><button className="cx-primary" onClick={props.onContacts}><Plus size={16} /> New conversation</button></div>
    {error && <div className="cx-alert" role="alert">{error} <button onClick={() => void reloadStatus()}>Retry</button></div>}
    {preview && !channelReady && <div className="cx-alert" role="status"><strong>SMS channel is not connected.</strong> SMS sending is unavailable; existing conversations and private notes remain available. {setupAction}</div>}
    {preview && transportPaused && <div className="cx-alert">Staff-only transport is paused. SMS sending is unavailable. {props.canManage ? <button onClick={() => props.onSettings("test")}>Open test connection</button> : <span>Ask a location manager to review the connection.</span>}</div>}
    {notice && <div className="cx-notice" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice("")}><X size={14} /></button></div>}
    <div className={`cx-inbox cx-mobile-${mobile}`}>
      <aside className="cx-list" aria-label="Conversations">
        <div className="cx-list-head"><strong>{isReviewsFilter ? "Google Reviews" : "Inbox"} <span>{isReviewsFilter ? visibleReviews.length : visible.length}</span></strong><button className="cx-icon" aria-label="Refresh conversations" onClick={() => { if (isReviewsFilter) { void reloadReviews(); } else { void props.onRefresh(); void reloadStatus(); } }}><MoreHorizontal size={18} /></button></div>
        <label className="cx-search"><Search size={15} /><input aria-label={isReviewsFilter ? "Search Google reviews" : "Search people or messages"} placeholder={isReviewsFilter ? "Search reviewers or comments" : "Search people or phone numbers"} value={search} onChange={e => setSearch(e.target.value)} /></label>
        <div className="cx-filters">{["All", "Needs reply", "Needs attention", "Google Reviews"].map(f => <button className={f === filter ? "active" : ""} onClick={() => setFilter(f)} key={f}>{f}</button>)}</div>
        {isReviewsFilter ? (
          <div className="cx-thread-list">
            {reviewsLoading && !reviewsData && <div className="cx-empty"><p>Loading cached Google reviews…</p></div>}
            {reviewsError && <div className="cx-empty"><strong>Google reviews unavailable</strong><p>{reviewsError}</p><button className="cx-btn" onClick={() => void reloadReviews()}>Retry</button></div>}
            {!reviewsError && visibleReviews.map(r => {
              const name = r.reviewer?.displayName || (r.reviewer?.isAnonymous ? "Anonymous reviewer" : "Google reviewer");
              const stars = reviewStars(r.starRating);
              return (
                <button
                  key={r.reviewId}
                  className={`cx-thread ${selectedReview?.reviewId === r.reviewId ? "selected" : ""}`}
                  onClick={() => { setSelectedReviewId(r.reviewId); setMobile("thread"); }}
                >
                  <span className="cx-avatar">{r.reviewer?.isAnonymous ? "A" : initials(name) || "G"}</span>
                  <span className="cx-thread-copy">
                    <strong>{name}{!r.reviewReply && <i />}</strong>
                    <span>{r.comment || "No written comment"}</span>
                    <small>{stars ? `${"★".repeat(stars)} (${stars}/5)` : "Google review"} · {r.reviewReply ? "Responded" : "Needs reply"} · {new Date(r.createTime).toLocaleDateString()}</small>
                  </span>
                </button>
              );
            })}
            {!reviewsLoading && !reviewsError && !visibleReviews.length && (
              <div className="cx-empty">
                <strong>{reviewsData?.page?.reviews?.length ? "No matching reviews." : "No cached Google reviews yet."}</strong>
                <p>{reviewsData?.page?.reviews?.length ? "Clear your search to see all cached reviews." : "Connect and sync your verified Google Business Profile in Google Reviews to see and respond to reviews here."}</p>
                {reviewsData?.page?.reviews?.length ? (
                  <button className="cx-btn" onClick={() => setSearch("")}>Clear search</button>
                ) : props.onReviews ? (
                  <button className="cx-btn" onClick={props.onReviews}>Open Google Reviews</button>
                ) : null}
              </div>
            )}
          </div>
        ) : (
        <div className="cx-thread-list">{visible.map(t => <button key={t.id} className={`cx-thread ${t.id === selectedId ? "selected" : ""}`} onClick={() => { props.onSelect(t.id); setMobile("thread"); }}>
          <span className="cx-avatar">{initials(label(t))}</span><span className="cx-thread-copy"><strong>{label(t)}{needsReply(t) && <i />}</strong><span>{latest(t)?.body || "Ready for a conversation"}</span><small>{t.contact_kind === "staff_test" ? "Staff test" : t.stage} · {t.kid_id && t.athlete ? t.athlete : "Contact only"} · Ref {t.id.slice(-8)}{needsAttention(t) ? " · Needs attention" : ""}</small></span>
        </button>)}
        {!visible.length && <div className="cx-empty">{threads.length
          ? <><strong>No filter matches.</strong><p>Try another name or clear the inbox filters.</p><button className="cx-btn" onClick={() => { setSearch(""); setFilter("All"); }}>Clear filters</button></>
          : <><strong>No conversations yet.</strong><p>{channelReady ? "New conversations will appear here. Open Contacts to start a conversation." : "Connect a channel before sending SMS. Contacts and private notes are still available."}</p></>}</div>}
        </div>
        )}
        <div className="cx-list-foot"><i /> {isReviewsFilter ? `Google Business Profile · ${location.name}` : `Shared inbox · ${location.name}`}</div>
      </aside>
      <section className="cx-conversation" aria-label={isReviewsFilter ? "Selected Google review" : "Selected conversation"}>
        {isReviewsFilter ? (
          selectedReview && reviewsData ? (
            <CRMInboxReviewsPane
              data={reviewsData}
              review={selectedReview}
              busy={reviewsBusy}
              actionError={reviewsActionError}
              notice={reviewsNotice}
              reviewPreview={reviewPreview}
              uncertainOperation={reviewUncertain}
              onBack={() => setMobile("list")}
              onPost={postReviewAction}
              onClearPreview={clearReviewPreview}
            />
          ) : (
            <div className="cx-empty">
              <strong>{reviewsLoading ? "Loading Google reviews…" : "No Google review selected."}</strong>
              <p>{reviewsData?.page?.reviews?.length ? "Choose a review from the list to read it and post a human-confirmed response." : "Once reviews are synced for this facility, you can read and reply to them right here."}</p>
            </div>
          )
        ) : !thread ? <div className="cx-empty"><strong>No conversation selected.</strong><p>{threads.length ? "Choose a conversation from the inbox to view its history and reply." : "A conversation will be available to select once one is created."}</p></div> : <>
          <header className="cx-thread-head"><button className="cx-icon cx-back" aria-label="Back to conversations" onClick={() => setMobile("list")}><ArrowLeft size={18} /></button><span className="cx-avatar">{initials(label(thread))}</span><div className="cx-header-identity"><strong>{label(thread)}</strong><small>{thread.phone} · {thread.owner === actorId ? "Assigned to you" : thread.owner ? "Assigned to a teammate" : "Unassigned"}</small></div><button type="button" className={`cx-activity-toggle${showActivity ? " active" : ""}`} aria-pressed={showActivity} onClick={() => setShowActivity(v => !v)} title="Show or hide inline activity milestones"><Activity size={13} /> Show activity{milestones.length > 0 && <span className="cx-activity-toggle-count">{milestones.length}</span>}</button>{exactContactId && <button className="cx-btn cx-open-contact-btn" onClick={() => props.onOpenContact(exactContactId)}><ArrowUpRight size={14} /> Contacts</button>}<button className="cx-btn cx-contact-toggle" onClick={() => setMobile("contact")}><UserRound size={15} /> Contact</button><div className="cx-header-call"><CRMContactCalling compact threadId={thread.id} contactName={label(thread)} phone={thread.phone}/></div></header>
          {(() => {
            const channelTabs = <div className="cx-modes" role="tablist" aria-label="Compose type">{(["sms", "email", "note"] as const).map(m => <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>{m === "sms" ? <MessageCircle size={13} /> : m === "email" ? <Mail size={13} /> : <Tag size={13} />}{m === "note" ? "Internal note" : m.toUpperCase()}</button>)}</div>;
            return !preview && mode !== "note" ? <CRMNormalConversation key={`${location.id}:${thread.id}:${mode}`} locationId={location.id} threadId={thread.id}
             actorId={actorId} active={props.active !== false}
            channel={mode} hold={thread.hold}
            milestones={milestones}
            showActivity={showActivity}
            smsConsent={thread.consent}
            contactReviewed={!!(thread.contact_reviewed || thread.verified)}
            recipientTimezone={thread.recipient_timezone}
            contactName={label(thread)}
            defaultTimezone={location.timezone}
            composerTabs={channelTabs}
            onConfirmContact={(note, timezone) => action("contact_review", { contact_name: label(thread), recipient_timezone: timezone, text: note })}
            onRecordSmsConsent={(source) => action("consent", { text: source, channel: "sms" })}
            onOpenContactPanel={openReview}
            history={timeline.filter(item=>!item.note && item.channel===mode && !/^(Provider status|Message status)$/i.test((item.body||"").trim())).map(item=>({
              id:`legacy:${item.id}`,attemptId:item.attemptId,body:item.body,status:item.status,created_at:item.at,
              direction:item.author==="staff"||item.author==="provider"?"outbound":"inbound",
            }))}
            onChanged={()=>void onRefresh()} onSettings={()=>props.onSettings(mode==="email"?"email":"channels")} />
            : mode === "email" ? <>{channelTabs}<CRMEmailThread locationId={location.id} threadId={thread.id} actorId={actorId} preview={preview} onSettings={() => props.onSettings("email")} /></> : <>
            <div className="cx-messages" aria-live="polite">{mergeMessagesAndMilestones(
              timeline.map(item => ({ ...item, created_at: item.at })),
              milestones,
              showActivity,
            ).map(entry => entry.kind === "milestone" ? (
              <ConversationMilestonePill key={`ms:${entry.item.id}`} milestone={entry.item} timezone={location.timezone} />
            ) : (() => { const item = entry.item; return <article className={`cx-message ${item.outgoing ? "out" : ""} ${item.note ? "note" : ""}`} key={item.id}>
              {item.note && <small>PRIVATE STAFF NOTE</small>}<div className="cx-bubble">{item.body}</div>
              <small>{item.author === "parent" ? "Contact" : item.author} · {time(item.at, location.timezone)} · {item.message?.scheduled_at && item.status === "queued" ? `Scheduled for ${time(item.message.scheduled_at, location.timezone)}` : statusLabel(item.status, item.message)}{item.simulated ? " · Simulated" : ""}{item.status === "delivered" && <CheckCheck size={13} />}</small>
              {item.message?.reason && <p className="cx-message-reason">{item.message.reason}</p>}
              {["unknown","unconfirmed"].includes(item.status) && <p className="cx-message-reason">Check evidence before resending. <button className="cx-link" onClick={() => props.onSettings("test")}>Inspect delivery evidence</button></p>}
              {item.message && !item.message.attempted_at && ["held", "queued"].includes(item.status) && <div className="cx-message-actions">
                {item.status === "held" && <button className="cx-btn" disabled={disabled} onClick={() => void action("release_message", { message_id: item.message!.id })}>Review &amp; send</button>}
                <button className="cx-link" disabled={disabled} onClick={() => void action("cancel_message", { message_id: item.message!.id })}>Cancel unsent message</button>
              </div>}
            </article>; })())}</div>
            <div className="cx-composer">
              <div className="cx-composer-bar">{channelTabs}<button className="cx-link" onClick={() => setTemplateOpen(!templateOpen)}>Templates <ChevronDown size={13} /></button></div>
              {templateOpen && <div className="cx-template-list">{templates.length ? templates.map(t => <button key={t.id} onClick={() => { props.onDraft(mode === "note" ? "note" : "sms", String(t.data.wording)); setTemplateOpen(false); }}>{String(t.data.name)}</button>) : <p>No saved templates. Manage them in Workflows.</p>}</div>}
              <textarea aria-label={mode === "note" ? "Private staff note" : "SMS reply"} placeholder={mode === "note" ? "Add a private note for your team…" : "Write a helpful reply…"} value={draft} onChange={e => props.onDraft(mode === "note" ? "note" : "sms", e.target.value)} />
              {mode === "sms" && <details><summary>Insert or preview custom data</summary><CRMCustomMerge key={`${location.id}:${thread.id}`} locationId={location.id} preview={preview} threadId={thread.id} text={draft} onChange={value => props.onDraft("sms", value)}/><p className="cx-muted">References are preview-only. Unresolved wording is rejected by the sending service.</p></details>}
              {mode === "sms" && (!thread.consent || !thread.recipient_timezone || (!thread.contact_reviewed && !thread.verified)) && <div className="cx-inline-alert">
                {!thread.contact_reviewed && !thread.verified ? <button onClick={openReview}>Review contact name and timezone</button> : !thread.recipient_timezone ? <button onClick={openReview}>Set recipient timezone</button> : <button onClick={() => setPermission(true)}>Record SMS inquiry permission</button>}
              </div>}
              {permission && !thread.consent && <div className="cx-inline-permission"><p>Record only permission you have confirmed for inquiry SMS. This does not authorize marketing.</p><input aria-label="SMS permission source" placeholder="How did this contact approve SMS replies?" value={permissionSource} onChange={e => setPermissionSource(e.target.value)} /><button className="cx-btn" disabled={disabled || !permissionSource.trim()} onClick={async () => { if (await action("consent", { text: permissionSource.trim(), channel: "sms" })) { setPermission(false); setPermissionSource(""); } }}>Save SMS permission</button></div>}
              {thread.hold === "STOP" && <p className="cx-alert">This contact opted out of SMS. You can still add private notes.</p>}
              {scheduleOpen && <label className="cx-schedule">Schedule time (your device timezone)<input type="datetime-local" aria-label="Scheduled send time" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} /><button className="cx-btn" disabled={disabled || !sendingAvailable || thread.hold === "STOP" || !thread.consent || (!thread.contact_reviewed && !thread.verified) || !thread.recipient_timezone || !draft.trim() || !scheduledAt || new Date(scheduledAt).getTime() <= Date.now()} onClick={() => void send(true)}>Schedule SMS</button></label>}
              <div className="cx-compose-footer"><small>{mode === "note" ? "Private note · only your team sees this" : !sendingAvailable ? "SMS sending unavailable" : "SMS · No read receipts"}</small><div>{mode === "sms" && pilot?.configured && <button className="cx-icon" aria-label="Schedule SMS" disabled={disabled || !sendingAvailable || !draft.trim() || thread.hold === "STOP"} onClick={() => setScheduleOpen(!scheduleOpen)}><Clock3 size={17} /></button>}<button className="cx-primary" disabled={disabled || !draft.trim() || (mode === "sms" && (!sendingAvailable || thread.hold === "STOP" || !thread.consent || (!thread.contact_reviewed && !thread.verified) || !thread.recipient_timezone))} onClick={() => void send()}><Send size={15} />{disabled ? "Saving…" : mode === "note" ? "Save note" : "Send"}</button></div></div>
            </div>
          </>;
          })()}
        </>}
      </section>
      <aside className="cx-contact" aria-label={isReviewsFilter ? "Google Business Profile details" : "Contact details"}>{isReviewsFilter ? (
        <div className="cx-review-meta-aside">
          <div className="cx-review-meta-card">
            <small>Google Business Profile</small>
            <strong>{location.name}</strong>
            <small style={{ marginTop: 6 }}>Reviews provided by Google Business Profile. Reviewers are never auto-matched to CRM contacts.</small>
          </div>
          <div className="cx-review-meta-card">
            <small>Observed location rating</small>
            <strong>{reviewsData?.page?.averageRating != null ? `${reviewsData.page.averageRating} / 5` : "—"}</strong>
            <small style={{ marginTop: 4 }}>{reviewsData?.page?.totalReviewCount != null ? `${reviewsData.page.totalReviewCount} provider-reported reviews` : "Sync to load summary"}</small>
          </div>
          {reviewsData?.mapping?.location && (
            <button
              type="button"
              className="cx-btn"
              disabled={reviewsBusy}
              onClick={() => void postReviewAction({ action: "sync", refresh: true }, { success: "Google review page refreshed." })}
            >
              <RefreshCw size={13} /> Refresh from Google
            </button>
          )}
          {props.onReviews && (
            <button type="button" className="cx-primary" onClick={props.onReviews}>
              <Star size={14} /> Open Reviews &amp; Get More Reviews
            </button>
          )}
        </div>
      ) : thread && <>
        <button className="cx-link cx-back" onClick={() => setMobile("thread")}><ArrowLeft size={16} /> Back to conversation</button>
        <div className="cx-right-tabs" role="tablist" aria-label="Contact inspector">
          <button type="button" role="tab" aria-selected={rightTab === "contact"} className={rightTab === "contact" ? "active" : ""} onClick={() => setRightTab("contact")}><UserRound size={13} /> Contact</button>
          <button type="button" role="tab" aria-selected={rightTab === "appointments"} className={rightTab === "appointments" ? "active" : ""} onClick={() => setRightTab("appointments")}><CalendarDays size={13} /> Appts</button>
          <button type="button" role="tab" aria-selected={rightTab === "activity"} className={rightTab === "activity" ? "active" : ""} onClick={() => setRightTab("activity")}><Clock3 size={13} /> Activity</button>
        </div>
        {rightTab === "contact" && <>
          <div className="cx-contact-summary">
            <span className="cx-avatar">{initials(label(thread))}</span>
            <div className="cx-contact-summary-copy">
              <h2>{label(thread)}</h2>
              <span className="cx-badge">{thread.contact_kind === "staff_test" ? "Staff test" : thread.stage}</span>
            </div>
          </div>
          <div className="cx-quick-bar">
            <button type="button" className="cx-btn" disabled={disabled} onClick={() => void action("takeover")}>{thread.owner === actorId ? "Assigned to you" : "Assign to me"}</button>
            <button type="button" className="cx-btn" onClick={() => setContactWorkspaceOpen(true)}><ArrowUpRight size={13} /> Full view</button>
            <button type="button" className="cx-btn" onClick={() => setReviewRequestOpen(true)}><Star size={13} /> Request review</button>
          </div>
          <div className="cx-detail">
            <label className="cx-dnd-toggle">
              <input
                type="checkbox"
                checked={thread.hold === "STOP"}
                disabled={disabled}
                onChange={e => void action("set_dnd", { enabled: e.target.checked })}
              />
              <div>
                <strong>DND (Do Not Disturb)</strong>
                <span>{thread.hold === "STOP" ? "Messaging blocked for this contact" : "Unchecked — SMS & email allowed"}</span>
              </div>
            </label>
          </div>
          <div className="cx-detail">
            <small>Tags</small>
            <div className="cx-tags">{appliedTags.map(t => <span className="cx-badge" key={t.id}>{String(tags.find(tag => tag.id === t.data.tag_id)?.data.name || "Contact tag")}<button aria-label="Remove contact tag" onClick={() => void changeTag("tag_remove", t.id)} disabled={disabled}><X size={11} /></button></span>)}</div>
            <select aria-label="Add contact tag" value="" disabled={disabled} onChange={e => { if (e.target.value) void changeTag("tag_apply", e.target.value); }}><option value="">+ Add existing tag</option>{tags.filter(t => !appliedTags.some(a => a.data.tag_id === t.id)).map(t => <option key={t.id} value={t.id}>{String(t.data.name)}</option>)}</select>
          </div>
          <div className="cx-inline-workspace">
            <CRMContactWorkspace key={`inline-profile:${location.id}:${thread.id}`} locationId={location.id} actorId={actorId} preview={preview} threadId={thread.id}
              locationTimezone={location.timezone} sections="profile" hideHeader compact
              onProfileSaved={() => { void onRefresh(); }} />
          </div>
        </>}
        {rightTab === "appointments" && <div className="cx-appts-panel">
          <div className="cx-detail">
            <small>Current appointment</small>
            {thread.booking ? (() => {
              const currentStatus = apptDetail?.status || thread.booking.status;
              const statusText = currentStatus === "completed" ? "Showed"
                : currentStatus === "no_show" ? "No-show"
                  : currentStatus === "cancelled" ? "Cancelled"
                    : currentStatus === "confirmed" ? "Confirmed" : currentStatus;
              const startsAt = apptDetail?.starts_at || thread.booking.starts_at;
              const endClock = apptDetail?.ends_at && !Number.isNaN(Date.parse(apptDetail.ends_at))
                ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: location.timezone || "UTC" }).format(new Date(apptDetail.ends_at))
                : "";
              const whenLabel = `${time(startsAt, location.timezone)}${endClock ? ` – ${endClock}` : ""}${apptDetail?.duration_minutes ? ` (${apptDetail.duration_minutes} min)` : ""}`;
              const title = apptDetail?.calendar_name || apptDetail?.service_name || "Appointment";
              const kindText = apptDetail?.calendar_kind ? calendarKindLabel(apptDetail.calendar_kind) : "";
              const showServiceRow = Boolean(apptDetail?.calendar_name && apptDetail?.service_name && apptDetail.service_name !== apptDetail.calendar_name);
              return <>
                <div className="cx-appt-card">
                  <div className="cx-appt-head">
                    <div>
                      <strong>{title}</strong>
                      {kindText && <span className="cx-appt-kind">{kindText}</span>}
                    </div>
                    <span className={`cx-appt-status cx-appt-status--${currentStatus}`}>{statusText}</span>
                  </div>
                  <dl className="cx-appt-meta">
                    <div><dt>Time</dt><dd>{whenLabel}</dd></div>
                    {apptDetail?.host_name && <div><dt>Host</dt><dd>{apptDetail.host_name}</dd></div>}
                    {apptDetail?.cage && <div><dt>Resource</dt><dd>{apptDetail.cage}</dd></div>}
                    {apptDetail?.location_name && <div><dt>Location</dt><dd>{apptDetail.location_name}</dd></div>}
                    {showServiceRow && <div><dt>Service</dt><dd>{apptDetail?.service_name}</dd></div>}
                  </dl>
                  {currentStatus === "confirmed" && <div className="cx-appt-actions">
                    <button type="button" className="cx-btn cx-appt-btn-showed" disabled={disabled || !!apptStatusBusy} onClick={() => void updateBookingStatus("completed")}>
                      {apptStatusBusy === "completed" ? "Saving…" : "Showed"}
                    </button>
                    <button type="button" className="cx-btn" disabled={disabled || !!apptStatusBusy} onClick={() => void updateBookingStatus("no_show")}>
                      {apptStatusBusy === "no_show" ? "Saving…" : "No-show"}
                    </button>
                    <button type="button" className="cx-btn cx-appt-btn-cancel" disabled={disabled || !!apptStatusBusy} onClick={() => void updateBookingStatus("cancelled")}>
                      {apptStatusBusy === "cancelled" ? "Cancelling…" : "Cancel"}
                    </button>
                  </div>}
                </div>
                <div style={{ marginTop: 10 }}>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, color: "var(--ui-text-2)" }}>
                    Appointment note
                    <textarea className="cx-textarea" rows={3} placeholder="Notes specific to this appointment…" value={apptNoteLoading ? "Loading…" : apptNote} disabled={apptNoteLoading || apptNoteSaving} onChange={e => setApptNote(e.target.value)} />
                  </label>
                  {apptNoteError && <p className="cx-muted" style={{ color: "var(--ui-danger, #c0392b)", marginTop: 4 }}>{apptNoteError}</p>}
                  <button type="button" className="cx-btn" disabled={apptNoteLoading || apptNoteSaving} onClick={() => void saveApptNote()} style={{ marginTop: 6 }}>{apptNoteSaving ? "Saving…" : "Save note"}</button>
                </div>
              </>;
            })() : <p>No evaluation booked for this contact yet.</p>}
            <div className="cx-quick-bar" style={{ marginTop: 10 }}>
              <button type="button" className="cx-primary" disabled={disabled} onClick={() => void action("find_slots")}><CalendarDays size={14} /> Find openings</button>
              <button type="button" className="cx-btn" onClick={props.onTools}>Full booking tools</button>
            </div>
          </div>
          {availableSlots.length > 0 && <div className="cx-detail">
            <small>Available slots ({availableSlots.length})</small>
            {!thread.verified && <p className="cx-muted">Booking directly requires guardian verification in Full booking tools, or send a self-booking calendar link below.</p>}
            <div className="cx-slot-list">{availableSlots.slice(0, 6).map(slot => <div className="cx-slot-card" key={slot.id}>
              <div><strong>{time(slot.starts_at, location.timezone)}</strong><span>{slot.coach} · {slot.cage}</span></div>
              <button type="button" className="cx-btn" disabled={disabled || !thread.verified || (!!thread.booking && thread.booking.status !== "cancelled")} onClick={() => void action("book", { slot_id: slot.id })}>Book</button>
            </div>)}</div>
          </div>}
          <div className="cx-detail">
            <small>Book on a lead calendar</small>
            {calendarsLoading ? <p>Loading calendars…</p> : calendars.length ? <>
              <select aria-label="Select calendar" value={selectedCalSlug} onChange={e => { setBookingDateManual(false); setBookingDate(new Date().toISOString().slice(0, 10)); setSelectedCalSlug(e.target.value); }}>
                {calendars.map(cal => <option key={cal.id} value={cal.slug}>{cal.name}{cal.locationName ? ` · ${cal.locationName}` : ""} ({cal.duration} min)</option>)}
              </select>
              {selectedCalendar?.weekly && (() => {
                const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
                const openDays = selectedCalendar.weekly.filter(d => d.windows?.length).map(d => days[d.day]).filter(Boolean);
                return openDays.length ? <p className="cx-muted" style={{ marginTop: 6 }}>Open: {openDays.join(", ")}</p> : null;
              })()}
              <div className="cx-date-row">
                <button type="button" className="cx-btn" aria-label="Previous day" onClick={() => {
                  const d = new Date(`${bookingDate}T12:00:00Z`);
                  d.setUTCDate(d.getUTCDate() - 1);
                  setBookingDateManual(true);
                  setBookingDate(d.toISOString().slice(0, 10));
                }}>‹</button>
                <input className="cx-date-input" type="date" aria-label="Appointment date" value={bookingDate} onChange={e => { setBookingDateManual(true); setBookingDate(e.target.value); }} />
                <button type="button" className="cx-btn" aria-label="Next day" onClick={() => {
                  const d = new Date(`${bookingDate}T12:00:00Z`);
                  d.setUTCDate(d.getUTCDate() + 1);
                  setBookingDateManual(true);
                  setBookingDate(d.toISOString().slice(0, 10));
                }}>›</button>
              </div>
              {calSlotsLoading ? <p>Checking open times…</p> : calSlotsError ? <p className="cx-muted">{calSlotsError}</p> : calSlots.length ? <div className="cx-slot-pills">
                {calSlots.slice(0, 18).map(slot => <button key={slot.starts_at} type="button" className={`cx-slot-pill${pickedSlot === slot.starts_at ? " active" : ""}`} onClick={() => setPickedSlot(slot.starts_at)}>
                  {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: selectedCalendar?.timezone || location.timezone }).format(new Date(slot.starts_at))}
                </button>)}
              </div> : <p>No open times on this date. Use ‹ › to check another day.</p>}
              {pickedSlot && <div className="cx-inline-permission">
                <input aria-label="Contact email" type="email" placeholder="Contact email" value={bookEmail} onChange={e => setBookEmail(e.target.value)} />
                <input aria-label="Athlete name" placeholder="Athlete name (optional)" value={bookAthlete || thread.athlete || ""} onChange={e => setBookAthlete(e.target.value)} />
                <button type="button" className="cx-primary" disabled={bookingBusy || !bookEmail.trim()} onClick={() => void bookCalendarSlot()}>
                  {bookingBusy ? "Booking…" : `Book ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: selectedCalendar?.timezone || location.timezone }).format(new Date(pickedSlot))}`}
                </button>
              </div>}
              {selectedCalSlug && <div className="cx-quick-bar" style={{ marginTop: 10 }}>
                <button type="button" className="cx-btn" onClick={() => void copyBookingLink(selectedCalSlug, calendars.find(c => c.slug === selectedCalSlug)?.name || "calendar")}><Copy size={12} /> Copy link</button>
                <button type="button" className="cx-btn" onClick={() => {
                  const calName = calendars.find(c => c.slug === selectedCalSlug)?.name || "our calendar";
                  const link = `${window.location.origin}/book/${selectedCalSlug}`;
                  props.onDraft("sms", `${props.smsDraft ? `${props.smsDraft.trim()} ` : ""}Book a time here: ${link}`);
                  setNotice(`Added ${calName} booking link to your draft.`);
                }}>Insert in reply</button>
              </div>}
            </> : <>
              <p>No active lead calendars are set up for <strong>{location.name}</strong> yet.</p>
              {props.onCalendars && <button type="button" className="cx-primary" style={{ marginTop: 8, width: "100%" }} onClick={props.onCalendars}><CalendarDays size={14} /> Set up calendars</button>}
            </>}
          </div>
        </div>}
        {rightTab === "activity" && <div className="cx-inline-workspace">
          <CRMContactWorkspace key={`inline-activity:${location.id}:${thread.id}`} locationId={location.id} actorId={actorId} preview={preview} threadId={thread.id}
            locationTimezone={location.timezone} sections="activity" hideHeader compact />
        </div>}
      </>}</aside>
    </div>
    {contactWorkspaceOpen && thread && <CRMExperienceDialog label="Contact workspace" busy={disabled} onClose={() => setContactWorkspaceOpen(false)} drawer>
      <CRMContactWorkspace locationId={location.id} actorId={actorId} preview={preview} threadId={thread.id} locationTimezone={location.timezone}
        onClose={() => setContactWorkspaceOpen(false)} onOpenThread={id => { setContactWorkspaceOpen(false); props.onSelect(id); setMobile("thread"); }}
        onProfileSaved={() => { void onRefresh(); }}
        onOpenContact={id => { setContactWorkspaceOpen(false); props.onOpenContact(id); }}/>
    </CRMExperienceDialog>}
    {reviewRequestOpen && thread && (
      <CRMReviewRequestModal
        locationId={location.id}
        locationName={location.name}
        preview={preview}
        target={{
          threadId: thread.id,
          contactName: label(thread),
          phone: thread.phone,
          email: bookEmail || undefined,
          hold: thread.hold,
        }}
        onClose={() => setReviewRequestOpen(false)}
        onSent={updated => {
          setNotice(`Review request sent to ${updated.record?.contact_name || label(thread)} via ${(updated.record?.channel || "sms").toUpperCase()}.`);
          void onRefresh();
        }}
      />
    )}
  </section>;
}
