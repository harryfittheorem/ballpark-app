"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CalendarDays, CheckCheck, ChevronDown, Clock3, Mail, MessageCircle, MoreHorizontal, Plus, Search, Send, ShieldCheck, Tag, UserRound, X } from "lucide-react";
import type { CRMCommand, CRMState, CRMThread } from "@/lib/crm/types";
import type { SuiteSnapshot } from "@/lib/crm/suite-types";
import CRMEmailThread from "./CRMEmailThread";
import CRMNormalConversation from "./CRMNormalConversation";
import { CRMContactCalling } from "./CRMContactCalling";

type Message = { id: string; thread_id: string; purpose: string; body: string; status: string; reason: string | null; scheduled_at: string | null; created_at: string; attempted_at: string | null };
type Pilot = { configured: boolean; active: boolean; paused: boolean; operator_id: string; approved_numbers?: string[] };
type Props = {
  state: CRMState; actorId: string; selectedId: string; canManage: boolean; preview: boolean; busy: boolean;
  smsDraft: string; noteDraft: string; onDraft: (kind: "sms" | "note", text: string) => void;
  onSelect: (id: string) => void; onCommand: (kind: string, options?: Partial<CRMCommand>) => Promise<boolean>;
  onRefresh: () => Promise<void>; onSettings: (tab?: "channels" | "email" | "test") => void; onTools: () => void; onContacts: () => void;
};
const label = (t: CRMThread) => /^(Guardian verification required|Unverified parent)$/i.test(t.parent) ? "New contact" : t.parent;
const time = (v: string, zone: string) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone }).format(new Date(v));
const initials = (v: string) => v.split(" ").map(s => s[0]).slice(0, 2).join("");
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
  const thread = state.threads.find(t => t.id === selectedId);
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
  const [review, setReview] = useState(false);
  const [name, setName] = useState("");
  const [zone, setZone] = useState("");
  const [staffTest, setStaffTest] = useState(false);
  const [permission, setPermission] = useState(false);
  const [permissionSource, setPermissionSource] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [pending, setPending] = useState(false);
  const query = `location_id=${encodeURIComponent(location.id)}${preview ? "&preview=1" : ""}`;
  const canTest = !!thread && props.canManage && !!pilot?.approved_numbers?.includes(thread.phone) && thread.phone !== location.sender;
  const latest = (t: CRMThread) => t.events[t.events.length - 1];
  const needsReply = (t: CRMThread) => [...t.events].reverse().find(e => e.kind.toLowerCase().includes("sms"))?.author === "parent";
  const needsAttention = (t: CRMThread) => !!t.hold || messages.some(m => m.thread_id === t.id && ["held", "unknown", "failed", "undelivered"].includes(m.status));
  const visible = state.threads.filter(t => `${label(t)} ${t.phone} ${t.athlete}`.toLowerCase().includes(search.toLowerCase()) &&
    (filter === "All" || (filter === "Needs reply" ? needsReply(t) : needsAttention(t))));
  const reloadStatus = useCallback(async () => {
    try {
      const response = await fetch(`/api/crm/messages?${query}`, { credentials: "include", cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Message status unavailable");
      setMessages(result.messages); setError("");
      setContactEntities(Object.fromEntries((result.contacts || []).map((c: { thread_id: string; adult_entity_id: string }) => [c.thread_id, c.adult_entity_id])));
    } catch (e) { setError(e instanceof Error ? e.message : "Message status unavailable"); }
  }, [query]);
  useEffect(() => {
    setMessages([]); setPilot(null); setSuite(null);
    void reloadStatus();
    void fetch(`/api/crm/pilot?${query}`, { credentials: "include", cache: "no-store" }).then(r => r.ok ? r.json() : null).then(r => setPilot(r?.pilot || null)).catch(() => setPilot(null));
    void fetch(`/api/crm/suite?${query}`, { credentials: "include", cache: "no-store" }).then(r => r.ok ? r.json() : null).then(r => setSuite(r?.suite || null)).catch(() => setSuite(null));
  }, [query, reloadStatus]);
  useEffect(() => {
    const timer = setInterval(() => { void reloadStatus(); void onRefresh(); }, 10000);
    return () => clearInterval(timer);
  }, [reloadStatus, onRefresh]);
  const templates = suite?.records.filter(r => r.kind === "template" && typeof r.data.wording === "string") || [];
  const tags = suite?.records.filter(r => r.kind === "tag" && r.data.entity === "adult" && !r.data.archived) || [];
  const appliedTags = suite?.records.filter(r => r.kind === "tagging" && !r.data.removed && r.data.entity_type === "adult" &&
    r.data.entity_id === (thread ? contactEntities[thread.id] : undefined)) || [];
  const timeline = useMemo(() => {
    if (!thread) return [];
    const out = messages.filter(m => m.thread_id === thread.id);
    const events = thread.events.filter(e => !(e.author === "staff" && e.kind.toLowerCase().includes("sms") && out.some(m => m.body === e.body)));
    return [
      ...events.map(e => ({ id: e.id, body: e.body, at: e.at, outgoing: e.author === "staff", note: e.kind === "private note", status: e.author === "staff" && e.status === "queued" ? "unconfirmed" : e.status, author: e.author, simulated: e.simulated, message: null as Message | null,
        channel:e.kind.toLowerCase().includes("email")?"email":e.kind.toLowerCase().includes("sms")?"sms":null,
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
  function openReview() {
    if (!thread) return;
    setName(thread.contact_reviewed || thread.verified ? thread.parent : "");
    setZone(thread.recipient_timezone || location.timezone);
    setStaffTest(thread.contact_kind === "staff_test" || canTest);
    setPermission(thread.consent);
    setReview(true);
  }
  async function saveContact() {
    if (!thread || !name.trim() || !zone.trim()) return;
    // Each operation uses its own current revision. Consent is deliberately a
    // separate action, never inferred from contact or guardian verification.
    const ok = await action("contact_review", { contact_name: name.trim(), recipient_timezone: zone.trim(), staff_test: staffTest,
      text: staffTest ? "Manager reviewed an existing approved staff-test handset; no family identity asserted." : "Staff reviewed contact name and recipient timezone for inquiry correspondence." });
    if (ok) { setReview(false); setNotice(permission && !thread.consent ? "Contact saved. Record the SMS permission below to finish." : "Contact saved. Family verification was not changed."); }
  }
  async function changeTag(kind: "tag_apply" | "tag_remove", id: string) {
    if (!thread || pending) return;
    setPending(true);
    try {
      const response = await fetch(`/api/crm/suite?${query}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind, key: crypto.randomUUID(), ...(kind === "tag_apply" ? { tag_id: id, entity_type: "adult", entity_id: thread.id, reason: "Staff contact tag update" } : { id, reason: "Staff contact tag removal" }) } }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Tag update failed");
      setSuite(result.suite);
    } catch (e) { setError(e instanceof Error ? e.message : "Tag update failed"); }
    finally { setPending(false); }
  }
  const disabled = busy || pending;
  const channelReady = ["connected", "rehearsal", ...(preview ? ["simulated"] : [])].includes(location.connection.toLowerCase()) && !!location.sender;
  const transportPaused = !!pilot?.configured && (!pilot.active || pilot.paused);
  const sendingAvailable = channelReady && !transportPaused;
  const setupAction = props.canManage
    ? <button onClick={() => props.onSettings("channels")}>Set up communication channels</button>
    : <span>Ask a location manager to connect communication channels.</span>;
  return <section className="cx-workspace" aria-label="Conversation workspace">
    <div className="cx-pagehead"><div><small>{location.name} · Shared inbox</small><h1>Conversations</h1><p>A good conversation starts with a thoughtful reply.</p></div><button className="cx-primary" onClick={props.onContacts}><Plus size={16} /> New conversation</button></div>
    {error && <div className="cx-alert" role="alert">{error} <button onClick={() => void reloadStatus()}>Retry</button></div>}
    {preview && !channelReady && <div className="cx-alert" role="status"><strong>SMS channel is not connected.</strong> SMS sending is unavailable; existing conversations and private notes remain available. {setupAction}</div>}
    {!preview && <div className="cx-notice" role="status">Text and email readiness is checked separately before each message. Existing conversations and private notes remain available. {setupAction}</div>}
    {preview && transportPaused && <div className="cx-alert">Staff-only transport is paused. SMS sending is unavailable. {props.canManage ? <button onClick={() => props.onSettings("test")}>Open test connection</button> : <span>Ask a location manager to review the connection.</span>}</div>}
    {notice && <div className="cx-notice" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice("")}><X size={14} /></button></div>}
    <div className={`cx-inbox cx-mobile-${mobile}`}>
      <aside className="cx-list" aria-label="Conversations">
        <div className="cx-list-head"><strong>Inbox <span>{visible.length}</span></strong><button className="cx-icon" aria-label="Refresh conversations" onClick={() => { void props.onRefresh(); void reloadStatus(); }}><MoreHorizontal size={18} /></button></div>
        <label className="cx-search"><Search size={15} /><input aria-label="Search people or messages" placeholder="Search people or phone numbers" value={search} onChange={e => setSearch(e.target.value)} /></label>
        <div className="cx-filters">{["All", "Needs reply", "Needs attention"].map(f => <button className={f === filter ? "active" : ""} onClick={() => setFilter(f)} key={f}>{f}</button>)}</div>
        <div className="cx-thread-list">{visible.map(t => <button key={t.id} className={`cx-thread ${t.id === selectedId ? "selected" : ""}`} onClick={() => { props.onSelect(t.id); setMobile("thread"); }}>
          <span className="cx-avatar">{initials(label(t))}</span><span className="cx-thread-copy"><strong>{label(t)}{needsReply(t) && <i />}</strong><span>{latest(t)?.body || "Ready for a conversation"}</span><small>{t.contact_kind === "staff_test" ? "Staff test" : t.stage}{needsAttention(t) ? " · Needs attention" : ""}</small></span>
        </button>)}
        {!visible.length && <div className="cx-empty">{state.threads.length
          ? <><strong>No filter matches.</strong><p>Try another name or clear the inbox filters.</p><button className="cx-btn" onClick={() => { setSearch(""); setFilter("All"); }}>Clear filters</button></>
          : <><strong>No conversations yet.</strong><p>{channelReady ? "New conversations will appear here. Open Contacts to start a conversation." : "Connect a channel before sending SMS. Contacts and private notes are still available."}</p></>}</div>}
        </div>
        <div className="cx-list-foot"><i /> Shared inbox · {location.name}</div>
      </aside>
      <section className="cx-conversation" aria-label="Selected conversation">
        {!thread ? <div className="cx-empty"><strong>No conversation selected.</strong><p>{state.threads.length ? "Choose a conversation from the inbox to view its history and reply." : "A conversation will be available to select once one is created."}</p></div> : <>
          <header className="cx-thread-head"><button className="cx-icon cx-back" aria-label="Back to conversations" onClick={() => setMobile("list")}><ArrowLeft size={18} /></button><span className="cx-avatar">{initials(label(thread))}</span><div className="cx-header-identity"><strong>{label(thread)}</strong><small>{thread.phone} · {thread.owner === actorId ? "Assigned to you" : thread.owner ? "Assigned to a teammate" : "Unassigned"}</small></div><button className="cx-btn cx-contact-toggle" onClick={() => setMobile("contact")}><UserRound size={15} /> Contact</button><div className="cx-header-call"><CRMContactCalling threadId={thread.id} contactName={label(thread)} phone={thread.phone}/></div></header>
          <div className="cx-context-strip"><ShieldCheck size={15} /><span>{thread.contact_kind === "staff_test" ? "Staff-test contact · no guardian forms" : "Contact conversation · no athlete details needed to reply"}</span></div>
          <div className="cx-modes" role="tablist" aria-label="Compose type">{(["sms", "email", "note"] as const).map(m => <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>{m === "sms" ? <MessageCircle size={14} /> : m === "email" ? <Mail size={14} /> : <Tag size={14} />}{m === "note" ? "Internal note" : m.toUpperCase()}</button>)}</div>
          {!preview && mode !== "note" ? <CRMNormalConversation key={`${location.id}:${thread.id}:${mode}`} locationId={location.id} threadId={thread.id}
            channel={mode} hold={thread.hold}
            history={timeline.filter(item=>!item.note && item.channel===mode).map(item=>({
              id:`legacy:${item.id}`,attemptId:item.attemptId,body:item.body,status:item.status,created_at:item.at,
              direction:item.author==="staff"||item.author==="provider"?"outbound":"inbound",
            }))}
            onChanged={()=>void onRefresh()} onSettings={()=>props.onSettings(mode==="email"?"email":"channels")} />
            : mode === "email" ? <CRMEmailThread locationId={location.id} threadId={thread.id} actorId={actorId} preview={preview} onSettings={() => props.onSettings("email")} /> : <>
            <div className="cx-messages" aria-live="polite">{timeline.map(item => <article className={`cx-message ${item.outgoing ? "out" : ""} ${item.note ? "note" : ""}`} key={item.id}>
              {item.note && <small>PRIVATE STAFF NOTE</small>}<div className="cx-bubble">{item.body}</div>
              <small>{item.author === "parent" ? "Contact" : item.author} · {time(item.at, location.timezone)} · {item.message?.scheduled_at && item.status === "queued" ? `Scheduled for ${time(item.message.scheduled_at, location.timezone)}` : statusLabel(item.status, item.message)}{item.simulated ? " · Simulated" : ""}{item.status === "delivered" && <CheckCheck size={13} />}</small>
              {item.message?.reason && <p className="cx-message-reason">{item.message.reason}</p>}
              {["unknown","unconfirmed"].includes(item.status) && <p className="cx-message-reason">Check evidence before resending. <button className="cx-link" onClick={() => props.onSettings("test")}>Inspect delivery evidence</button></p>}
              {item.message && !item.message.attempted_at && ["held", "queued"].includes(item.status) && <div className="cx-message-actions">
                {item.status === "held" && <button className="cx-btn" disabled={disabled} onClick={() => void action("release_message", { message_id: item.message!.id })}>Review &amp; send</button>}
                <button className="cx-link" disabled={disabled} onClick={() => void action("cancel_message", { message_id: item.message!.id })}>Cancel unsent message</button>
              </div>}
            </article>)}</div>
            <div className="cx-composer">
              <div className="cx-compose-top"><small>{mode === "note" ? "Only your team can see this" : `From ${location.name} · ${location.sender || "No connected SMS sender"}`}</small><button className="cx-link" onClick={() => setTemplateOpen(!templateOpen)}>Templates <ChevronDown size={13} /></button></div>
              {templateOpen && <div className="cx-template-list">{templates.length ? templates.map(t => <button key={t.id} onClick={() => { props.onDraft(mode === "note" ? "note" : "sms", String(t.data.wording)); setTemplateOpen(false); }}>{String(t.data.name)}</button>) : <p>No saved templates. Manage them in Workflows.</p>}</div>}
              <textarea aria-label={mode === "note" ? "Private staff note" : "SMS reply"} placeholder={mode === "note" ? "Add a private note for your team…" : "Write a helpful reply…"} value={draft} onChange={e => props.onDraft(mode === "note" ? "note" : "sms", e.target.value)} />
              {mode === "sms" && (!thread.consent || !thread.recipient_timezone || (!thread.contact_reviewed && !thread.verified)) && <div className="cx-inline-alert">
                {!thread.contact_reviewed && !thread.verified ? <button onClick={openReview}>Review contact name and timezone</button> : !thread.recipient_timezone ? <button onClick={openReview}>Set recipient timezone</button> : <button onClick={() => setPermission(true)}>Record SMS inquiry permission</button>}
              </div>}
              {permission && !thread.consent && <div className="cx-inline-permission"><p>Record only permission you have confirmed for inquiry SMS. This does not authorize marketing.</p><input aria-label="SMS permission source" placeholder="How did this contact approve SMS replies?" value={permissionSource} onChange={e => setPermissionSource(e.target.value)} /><button className="cx-btn" disabled={disabled || !permissionSource.trim()} onClick={async () => { if (await action("consent", { text: permissionSource.trim(), channel: "sms" })) { setPermission(false); setPermissionSource(""); } }}>Save SMS permission</button></div>}
              {thread.hold === "STOP" && <p className="cx-alert">This contact opted out of SMS. You can still add private notes.</p>}
              {scheduleOpen && <label className="cx-schedule">Schedule time (your device timezone)<input type="datetime-local" aria-label="Scheduled send time" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} /><button className="cx-btn" disabled={disabled || !sendingAvailable || thread.hold === "STOP" || !thread.consent || (!thread.contact_reviewed && !thread.verified) || !thread.recipient_timezone || !draft.trim() || !scheduledAt || new Date(scheduledAt).getTime() <= Date.now()} onClick={() => void send(true)}>Schedule SMS</button></label>}
              <div className="cx-compose-footer"><small>{mode === "note" ? "Never sent to the contact" : !sendingAvailable ? "SMS sending unavailable" : "SMS · No read receipts"}</small><div>{mode === "sms" && pilot?.configured && <button className="cx-icon" aria-label="Schedule SMS" disabled={disabled || !sendingAvailable || !draft.trim() || thread.hold === "STOP"} onClick={() => setScheduleOpen(!scheduleOpen)}><Clock3 size={17} /></button>}<button className="cx-primary" disabled={disabled || !draft.trim() || (mode === "sms" && (!sendingAvailable || thread.hold === "STOP" || !thread.consent || (!thread.contact_reviewed && !thread.verified) || !thread.recipient_timezone))} onClick={() => void send()}><Send size={15} />{disabled ? "Saving…" : mode === "note" ? "Save note" : "Send"}</button></div></div>
            </div>
          </>}
        </>}
      </section>
      <aside className="cx-contact" aria-label="Contact details">{thread && <>
        <button className="cx-link cx-back" onClick={() => setMobile("thread")}><ArrowLeft size={16} /> Back to conversation</button>
        <small className="cx-eyebrow">Contact details</small><div className="cx-contact-identity"><span className="cx-avatar">{initials(label(thread))}</span><h2>{label(thread)}</h2><span className="cx-badge">{thread.contact_kind === "staff_test" ? "Staff test" : thread.stage}</span></div>
         <div className="cx-detail"><small>Contact</small><p>{thread.phone}</p><p>{thread.recipient_timezone || "Timezone needs review"}</p><button className="cx-link" onClick={openReview}>Edit contact</button></div>
        <div className="cx-detail"><small>Assigned to</small><p>{thread.owner === actorId ? "You" : thread.owner ? "Location teammate" : "Unassigned"}</p><button className="cx-btn" disabled={disabled} onClick={() => void action("takeover")}>Assign to me</button></div>
        <div className="cx-detail"><small>Tags</small><div className="cx-tags">{appliedTags.map(t => <span className="cx-badge" key={t.id}>{String(tags.find(tag => tag.id === t.data.tag_id)?.data.name || "Contact tag")}<button aria-label="Remove contact tag" onClick={() => void changeTag("tag_remove", t.id)} disabled={disabled}><X size={11} /></button></span>)}</div><select aria-label="Add contact tag" value="" disabled={disabled} onChange={e => { if (e.target.value) void changeTag("tag_apply", e.target.value); }}><option value="">+ Add existing tag</option>{tags.filter(t => !appliedTags.some(a => a.data.tag_id === t.id)).map(t => <option key={t.id} value={t.id}>{String(t.data.name)}</option>)}</select></div>
         <div className="cx-detail"><small>Booking</small><p>{thread.booking ? time(thread.booking.starts_at, location.timezone) : "Help them find a time that works."}</p><button className="cx-btn" onClick={props.onTools}><CalendarDays size={15} /> Open booking tools</button></div>
        <div className="cx-privacy"><ShieldCheck size={16} /><span>Contact review does not verify a guardian or unlock protected athlete actions.</span></div>
      </>}</aside>
    </div>
    {review && <div className="cx-overlay" onClick={() => setReview(false)}><section className="cx-dialog" role="dialog" aria-modal="true" aria-labelledby="cx-review-title" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === "Escape") setReview(false); }}>
      <button className="cx-icon cx-dialog-close" aria-label="Close contact review" onClick={() => setReview(false)}><X size={18} /></button><h2 id="cx-review-title">Contact details</h2><p>No guardian or athlete information is needed for inquiry replies.</p>
      <label>Name<input autoFocus value={name} onChange={e => setName(e.target.value)} /></label><label>Recipient timezone<input value={zone} placeholder="America/Chicago" onChange={e => setZone(e.target.value)} /><small>Suggested from this location; confirm the contact’s actual timezone.</small></label>
      {canTest && <label className="cx-check"><input type="checkbox" checked={staffTest} onChange={e => setStaffTest(e.target.checked)} /> Approved staff-test contact</label>}
      <p className="cx-muted">Existing consent, STOP status and guardian verification stay unchanged. Previously held messages are not automatically sent.</p>
      <button className="cx-primary" disabled={disabled || !name.trim() || !zone.trim()} onClick={() => void saveContact()}>Save contact</button>
    </section></div>}
  </section>;
}
