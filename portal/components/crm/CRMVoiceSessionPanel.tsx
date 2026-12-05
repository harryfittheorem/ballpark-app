"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Pause, Play, PhoneOff, Trash2 } from "lucide-react";
import type { BrowserCallState } from "./useBrowserCall";
import type { CallMethod } from "../../lib/crm/calling-types";
import type { VoiceCapabilities, VoiceSession } from "../../lib/crm/voice-types";

type AppointmentTypeOption = { id?: string; calendar_id?: string; name?: string; kind?: string; duration?: number; duration_minutes?: number; timezone?: string };
type AvailabilityResult = { calendars?: AppointmentTypeOption[]; slots?: { starts_at: string; label?: string }[]; timezone?: string };
type AvailabilityEnvelope = (AvailabilityResult & { availability?: AvailabilityResult; data?: AvailabilityResult; tools?: AvailabilityResult }) | undefined;

export type VoiceSessionActions = {
  action: (callId: string, body: Record<string, unknown>) => Promise<AvailabilityEnvelope>;
  refresh: () => Promise<void>;
  browser: { state: BrowserCallState; mute: (muted: boolean) => void; sendDigits: (digits: string) => void; disconnect: (callId: string) => void };
  method: CallMethod;
  capabilities: VoiceCapabilities;
  locationId: string;
  preview: boolean;
  hangup: () => void;
};

export function CRMVoiceSessionPanel({ session, callId, tools }: { session: VoiceSession; callId: string; tools: VoiceSessionActions }) {
  const [evidence, setEvidence] = useState("");
  const [consent, setConsent] = useState(() => ({
    listening: session.consent?.listening || false,
    speaking: session.consent?.speaking || false,
    recording: session.consent?.recording || false,
    post_transcript: session.consent?.post_transcript || false,
  }));
  const [askText, setAskText] = useState("");
  const [keypad, setKeypad] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [cleanupRetrying,setCleanupRetrying]=useState(false);
  const [recordConsentRequested,setRecordConsentRequested]=useState(false);
  const [availability, setAvailability] = useState<AvailabilityResult | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityFailed, setAvailabilityFailed] = useState(false);
  const [calendarId, setCalendarId] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [draft, setDraft] = useState("");
  const availabilityRequest = useRef(0);
  const loadedOptionsFor = useRef("");
  const actionRef = useRef(tools.action);
  const mounted = useRef(false);
  const activeSessionKey = useRef(`${session.id}:${session.epoch}`);
  const availabilityEligible = useRef(false);
  activeSessionKey.current = `${session.id}:${session.epoch}`;
  actionRef.current = tools.action;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (session.consent) setConsent({
      listening: session.consent.listening,
      speaking: session.consent.speaking,
      recording: session.consent.recording,
      post_transcript: session.consent.post_transcript,
    });
  }, [session.id, session.epoch, session.consent?.at]);
  const expiresAt = Date.parse(session.expires_at);
  const ended = !!session.deleted_at || session.phase === "ended" || !Number.isFinite(expiresAt) || expiresAt <= Date.now();
  const connected = session.phase === "connected";
  const privateTools = !ended && connected && session.mode !== "off";
   const consentMode = session.requested_mode;
   const invitationPending = session.mode !== session.requested_mode && session.requested_mode !== "off";
  const consented = session.consent?.listening === true && (consentMode !== "speak" || session.consent.speaking === true);
  availabilityEligible.current = privateTools && consented;
   const canSubmitConsent = (consentMode === "off"
    ? consent.recording || consent.post_transcript
     : consent.listening && (consentMode !== "speak" || consent.speaking)) && (!consent.post_transcript || consent.recording);
  const browserMatches = tools.browser.state?.callId === callId;
  const browserInteractive = browserMatches && !["Browser audio disconnected", "Connection needs attention"].includes(tools.browser.state?.status || "");
  const run = (body: Record<string, unknown>) => tools.action(callId, body);
  const candidateMessages = session.messages.filter(message => message.kind === "public_candidate" && message.epoch === session.epoch);
  const privateMessages = session.deleted_at ? [] : session.messages.filter(message => message.epoch === session.epoch && (message.kind === "staff" || message.kind === "suggestion" || message.kind === "recap" || message.kind === "followup"));
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); } catch { setDraft(text); } };
  const loadAvailability = async (selectedCalendar: string, date: string) => {
    const generation = ++availabilityRequest.current;
    const requestedSession = `${session.id}:${session.epoch}`;
    setAvailabilityLoading(true);
    setAvailabilityFailed(false);
    try {
      const result = await actionRef.current(callId, { action: "availability", calendar_id: selectedCalendar, date }) as AvailabilityEnvelope;
      if (!mounted.current || !availabilityEligible.current || generation !== availabilityRequest.current || activeSessionKey.current !== requestedSession) return;
      const envelope = result && ("availability" in result || "data" in result || "tools" in result) ? result : undefined;
      const payload = envelope ? envelope.availability || envelope.data || envelope.tools || null : result || null;
      setAvailability(current => payload ? ({
        ...payload,
        calendars: payload.calendars || current?.calendars,
        timezone: payload.timezone || current?.timezone,
      }) : null);
      setAvailabilityFailed(!payload);
    } catch {
      if (mounted.current && availabilityEligible.current && generation === availabilityRequest.current && activeSessionKey.current === requestedSession) setAvailabilityFailed(true);
    } finally {
      if (mounted.current && generation === availabilityRequest.current && activeSessionKey.current === requestedSession) setAvailabilityLoading(false);
    }
  };

  useEffect(() => {
    const key = `${session.id}:${session.epoch}`;
    if (!privateTools || !consented || loadedOptionsFor.current === key) return;
    loadedOptionsFor.current = key;
    const generation = ++availabilityRequest.current;
    setAvailabilityLoading(true);
    setAvailabilityFailed(false);
    void actionRef.current(callId, { action: "availability", calendar_id: "", date: "" }).then(result => {
      if (!mounted.current || !availabilityEligible.current || generation !== availabilityRequest.current || activeSessionKey.current !== key) return;
      const envelope = result && ("availability" in result || "data" in result || "tools" in result) ? result : undefined;
      const payload = envelope ? envelope.availability || envelope.data || envelope.tools || null : result || null;
      setAvailability(payload);
      setAvailabilityFailed(!payload);
    }).catch(() => {
      if (mounted.current && generation === availabilityRequest.current && activeSessionKey.current === key) setAvailabilityFailed(true);
    }).finally(() => {
      if (mounted.current && generation === availabilityRequest.current && activeSessionKey.current === key) setAvailabilityLoading(false);
    });
  }, [session.id, session.epoch, callId, privateTools, consented]);

  return <section className="cc-voice-session" aria-label="Call session and voice history">
    <div className="cc-voice-heading">
      <div><span className="cc-kicker">{session.simulated ? "Isolated test call" : "Call"} · {session.phase}</span><strong>{invitationPending ? session.requested_mode === "speak" ? "Agent can speak · awaiting consent" : "Agent listens · awaiting consent" : session.mode === "off" ? "Agent off" : session.mode === "listen" ? "Private listening" : "Staff-invited speech"}</strong></div>
      <button type="button" className="cc-quiet-button" onClick={() => void tools.refresh()}>Refresh</button>
    </div>
    {session.simulated && <p className="cc-error">Simulated session · no live call audio, microphone, handset, recording, or transcript is represented here. Server-side transport remains blocked.</p>}
    {session.notice && <p className="cc-notice">{session.notice}</p>}
    {session.cleanup_error && <div className="cc-error" role="alert"><p>{session.cleanup_error}</p>
      {session.deleted_at&&<button type="button" disabled={cleanupRetrying} onClick={()=>{
        if(cleanupRetrying)return;setCleanupRetrying(true);void run({action:"delete"}).finally(()=>setCleanupRetrying(false));
      }}>Retry provider deletion</button>}
    </div>}
    {!session.simulated && <button type="button" className="cc-quiet-button" onClick={() => void run({action:"reconcile"})}>Check provider status</button>}
    {session.deleted_at && <p className="cc-notice">{session.deletion_pending ? "App text was removed. Provider recording deletion is still pending; uncertain operations have not been reported as deleted." : "App text and eligible provider recordings were deleted. Provider processing logs and job metadata follow the provider’s retention policy."}</p>}
    {(!consented && consentMode !== "off" || consentMode === "off" && !session.consent?.recording && !session.consent?.post_transcript &&
      (recordConsentRequested||session.requested_recording||session.requested_transcript) &&
      (tools.capabilities.recording.ready || tools.capabilities.transcription.ready)) && !ended && connected && <div className="cc-consent-card">
      <strong>{consentMode === "off" ? "Recording consent" : invitationPending ? "Agent invitation · consent required" : "Before assistance begins"}</strong><p>{session.disclosure || "Read the approved disclosure to both people on the call."}</p>
      <p>Confirm both humans heard the disclosure and agreed. Submitting starts only checked, approved listening, recording, or transcription. Speaking still requires reviewing and inviting a response. Nothing is booked or sent.{session.simulated ? " Simulation only: no actual media is recorded or processed." : ""}</p>
      <div className="cc-consent-options">
        {consentMode !== "off" && <label><input type="checkbox" checked={consent.listening} onChange={event => setConsent(value => ({ ...value, listening: event.target.checked }))} />Private listening</label>}
        {consentMode === "speak" && <label><input type="checkbox" checked={consent.speaking} onChange={event => setConsent(value => ({ ...value, speaking: event.target.checked }))} />Staff-invited public speech</label>}
        <label><input type="checkbox" checked={consent.recording} disabled={!tools.capabilities.recording.ready} onChange={event => setConsent(value => ({ ...value, recording: event.target.checked }))} />Call recording</label>
        <label><input type="checkbox" checked={consent.post_transcript} disabled={!tools.capabilities.transcription.ready} onChange={event => setConsent(value => ({ ...value, post_transcript: event.target.checked }))} />Post-call transcript and optional AI recap</label>
         {consent.post_transcript && !consent.recording && <small>Post-call transcription also requires recording consent.</small>}
      </div>
      <label>Attestation evidence<textarea value={evidence} onChange={event => setEvidence(event.target.value)} placeholder="How and when both people agreed" rows={2} /></label>
      <button type="button" className="cc-primary-button" disabled={!evidence.trim() || !canSubmitConsent} onClick={() => void run({ action: "consent", ...consent, evidence: evidence.trim(), policy_version: session.policy_version })}>Record consent from both people</button>
    </div>}

    {connected && <div className="cc-voice-controls">
      <div className="cc-state-line"><span className={session.listening && !session.paused ? "cc-live-dot" : "cc-muted-dot"} />Listening {session.listening && !session.paused ? "on" : "paused"} <span className="cc-state-divider">·</span> Speech {session.speech_silenced ? "muted" : "available"}</div>
      <div className="cc-button-row">
        <label className="cc-agent-mode">Agent mode<select aria-label="Agent mode" disabled={ended} value={session.requested_mode} onChange={event => {
          const mode = event.target.value as "off" | "listen" | "speak";
          if (mode === "off") void run({ action: "remove" });
          else void run({ action: "mode", mode });
        }}><option value="off">Off</option><option value="listen" disabled={!tools.capabilities.listen.ready}>Listen privately</option><option value="speak" disabled={!tools.capabilities.speak.ready}>Staff-invited speech</option></select></label>
        {session.mode!=="off" && <>
        {session.paused
          ? <button type="button" disabled={!consented} onClick={() => void run({ action: "resume" })}><Play size={14}/>Resume listening</button>
          : <button type="button" disabled={!consented} onClick={() => void run({ action: "pause" })}><Pause size={14}/>Pause listening</button>}
        <button type="button" disabled={!consented || session.mode !== "speak" || !session.consent?.speaking} onClick={() => void run({ action: "silence", silenced: !session.speech_silenced })}>{session.speech_silenced ? <Mic size={14}/> : <MicOff size={14}/>}Speech {session.speech_silenced ? "unmute" : "mute"}</button>
        <button type="button" onClick={() => void run({ action: "remove" })}>Remove agent</button>
        {session.consent?.listening && <button type="button" onClick={() => void run({action:"consent",...session.consent,listening:false,speaking:false,evidence:"Staff confirmed withdrawal of AI consent during this call",policy_version:session.policy_version})}>Withdraw AI consent</button>}
        </>}
        {session.mode==="off" && session.notice && <button type="button" onClick={() => void run({action:"remove"})}>Ensure agent is stopped</button>}
        {!session.consent?.recording&&tools.capabilities.recording.ready&&<button type="button" onClick={()=>setRecordConsentRequested(true)}>Record…</button>}
        {(session.consent?.recording || session.consent?.post_transcript) && <button type="button" onClick={() => void run({action:"consent",...session.consent,recording:false,post_transcript:false,evidence:"Staff confirmed withdrawal of recording and transcription consent during this call",policy_version:session.policy_version})}>Stop recording and transcription</button>}
      </div>
      {session.simulated ? <small className="cc-muted-note">Simulation controls only · no live media controls are available.</small> : tools.method === "browser" ? <div className="cc-browser-tools">
        <span>{browserMatches ? tools.browser.state?.status : "Browser audio is not connected in this tab."}</span>
        {browserMatches && tools.browser.state?.error && <small className="cc-error">{tools.browser.state.error}</small>}
        <button type="button" onClick={() => tools.browser.mute(!tools.browser.state?.muted)} disabled={!browserInteractive}><MicOff size={14}/>{tools.browser.state?.muted ? "Unmute microphone" : "Mute microphone"}</button>
        <div className="cc-keypad"><input aria-label="Keypad digits" value={keypad} onChange={event => setKeypad(event.target.value.replace(/[^0-9*#+]/g, ""))} placeholder="Keypad digits" /><button type="button" disabled={!keypad || !browserInteractive} onClick={() => { tools.browser.sendDigits(keypad); setKeypad(""); }}>Send digits</button></div>
        <button type="button" className="cc-danger-button" onClick={() => { tools.browser.disconnect(callId); tools.hangup(); }}><PhoneOff size={14}/>Hang up browser call</button>
      </div> : <small className="cc-muted-note">Use your handset for mute, keypad and hang-up controls.</small>}
    </div>}

    {privateTools && consented && <div className="cc-private-assistant">
      <div className="cc-section-title"><strong>Private assistant notes</strong><span>Only for staff</span></div>
      <form onSubmit={event => { event.preventDefault(); if (askText.trim()) { void run({ action: "ask", text: askText.trim() }); setAskText(""); } }}>
        <input value={askText} onChange={event => setAskText(event.target.value)} placeholder="Ask about this conversation" aria-label="Ask assistant privately" /><button type="submit" disabled={!askText.trim()}>Ask</button>
      </form>
      {privateMessages.map(message => <article className="cc-private-message" key={message.id}><strong>{message.kind === "suggestion" ? "AI suggestion · private" : message.kind === "recap" ? "AI recap" : message.kind === "followup" ? "AI follow-up draft" : "Staff note"}</strong><p>{message.text}</p><div><time>{new Date(message.at).toLocaleTimeString()}</time><button type="button" onClick={() => void copy(message.text)}>Copy</button>{(message.kind === "recap" || message.kind === "followup") && <button type="button" onClick={() => setDraft(message.text)}>Use as draft</button>}</div></article>)}
      {draft && <label className="cc-draft">Manual follow-up draft<textarea value={draft} onChange={event => setDraft(event.target.value)} rows={3} /><button type="button" onClick={() => void copy(draft)}>Copy draft</button></label>}
    </div>}

    {privateTools && consented && session.mode === "speak" && candidateMessages.length > 0 && <div className="cc-public-candidates">
      <strong>Public response · review before speaking</strong>
      {candidateMessages.map(message => <article key={message.id}><p>{message.text}</p><small>AI-generated candidate. Nothing is spoken until you explicitly select this response.</small><button type="button" disabled={session.simulated || !session.agent_ready || !session.consent?.speaking || session.speech_silenced} onClick={() => void run({ action: "speak", message_id: message.id, expected_text: message.text })}>{session.simulated ? "Simulation · speech unavailable" : !session.agent_ready ? "Connecting agent…" : "Speak this AI response"}</button></article>)}
    </div>}

    {(privateTools && consented || !session.simulated && session.proposals.length > 0) && <div className="cc-booking-tools">
      <strong>Availability · no booking until reviewed and confirmed</strong>
      {privateTools && consented && <div className="cc-availability-form">
        <label>Appointment type<select value={calendarId} onChange={event => { availabilityRequest.current += 1; setAvailabilityLoading(false); setCalendarId(event.target.value); setAvailability(current => current ? { ...current, slots: undefined } : current); }} disabled={availabilityLoading || !availability?.calendars?.length}>
          <option value="">Select appointment type</option>
          {availability?.calendars?.map((option, index) => {
            const id = option.id || option.calendar_id || "";
            if (!id) return null;
            const duration = option.duration ?? option.duration_minutes;
            const label = [option.name || option.kind || "Appointment", option.name && option.kind ? option.kind : "", duration ? `${duration} min` : "", option.timezone || availability.timezone || ""].filter(Boolean).join(" · ");
            return <option key={`${id}-${index}`} value={id}>{label}</option>;
          })}
        </select></label>
        <label>Appointment date<input aria-label="Appointment date" type="date" value={selectedDate} onChange={event => { availabilityRequest.current += 1; setAvailabilityLoading(false); setSelectedDate(event.target.value); setAvailability(current => current ? { ...current, slots: undefined } : current); }} disabled={!calendarId || availabilityLoading} /></label>
        <button type="button" disabled={!calendarId || !selectedDate || availabilityLoading} onClick={() => void loadAvailability(calendarId, selectedDate)}>{availabilityLoading ? "Loading…" : "Check times"}</button>
      </div>}
      {privateTools && consented && availabilityLoading && !availability && <small>Loading appointment types…</small>}
      {privateTools && consented && availabilityFailed && <small role="status">Appointment types could not be loaded. No calendar was selected.</small>}
      {privateTools && consented && availability && !availability.calendars?.length && <small>No appointment types were returned for this facility.</small>}
      {availability?.timezone && <small>Times shown in {availability.timezone}</small>}
      {availability?.slots?.map(slot => <button key={slot.starts_at} type="button" className="cc-slot-button" disabled={!calendarId || !privateTools} onClick={() => void run({ action: "prepare_booking", calendar_id: calendarId, starts_at: slot.starts_at })}>{slot.label || new Date(slot.starts_at).toLocaleString()} · Prepare proposal</button>)}
      {availability && availability.slots?.length === 0 && <small>No availability slots were returned for this calendar and date.</small>}
      {session.proposals.map(proposal => <article className="cc-proposal" key={proposal.id}>
        <strong>{proposal.status === "conflict" ? "Conflict — review needed" : proposal.status === "unknown" ? "Booking result uncertain" : `Booking ${proposal.status}`}</strong>
        <p>{proposal.details.athlete} · {proposal.details.calendar} · {new Date(proposal.details.starts_at).toLocaleString()} ({proposal.details.timezone}) · {proposal.details.duration} min</p>
        <small>{proposal.details.contact} · {proposal.details.location}</small>{proposal.error && <p className="cc-error">{proposal.error}</p>}
        {proposal.status === "proposed" && privateTools && consented && <button type="button" className="cc-primary-button" onClick={() => void run({ action: "confirm", proposal_id: proposal.id, payload_hash: proposal.payload_hash, review_version: proposal.review_version })}>Confirm this exact booking</button>}
      </article>)}
    </div>}

    {!session.simulated && !session.deleted_at && ended && (consented || session.mode === "off" || session.consent?.recording || session.consent?.post_transcript) && <div className="cc-postcall">
      <button type="button" disabled={!ended || session.pending_jobs > 0 || !session.consent?.recording && !session.consent?.post_transcript} onClick={() => void run({ action: "recap" })}>Generate recap</button>
      <button type="button" disabled={session.pending_jobs > 0 || confirmDelete} onClick={() => setConfirmDelete(true)}><Trash2 size={14}/>Delete voice data</button>
      {confirmDelete && <div className="cc-delete-confirm"><p>Delete this session’s voice data? Provider recording and transcript deletion may remain pending.</p><button type="button" onClick={() => { setConfirmDelete(false); void run({ action: "delete" }); }}>Confirm deletion</button><button type="button" onClick={() => setConfirmDelete(false)}>Keep data</button></div>}
    </div>}
    {!session.simulated && ended && privateMessages.filter(message => message.kind === "recap" || message.kind === "followup").map(message => <article className="cc-private-message" key={message.id}><strong>{message.kind === "recap" ? "AI recap" : "AI follow-up draft"}</strong><p>{message.text}</p><div><time>{new Date(message.at).toLocaleTimeString()}</time><button type="button" onClick={() => void copy(message.text)}>Copy</button>{message.kind === "followup" && <button type="button" onClick={() => setDraft(message.text)}>Use as draft</button>}</div></article>)}
    {session.deletion_pending && <p className="cc-notice">Deletion is pending. Refresh for server confirmation.</p>}
    {!session.simulated && !session.deleted_at && session.recordings.length > 0 && <div className="cc-recording-list"><strong>Human call recordings · per speaker</strong><small>These human recording tracks are separate from any AI-spoken response text.</small>{session.recordings.map(recording => <article className="cc-recording" key={recording.id}><strong>{recording.speaker === "staff" ? "Staff speaker" : "Contact speaker"} · {recording.status}</strong>{recording.status === "ready" && <audio controls preload="none" src={`/api/crm/calls/recording?${new URLSearchParams({ location_id: tools.locationId, call_id: callId, recording_id: recording.id, ...(tools.preview ? { preview: "1" } : {}) })}`} />}</article>)}</div>}
    {!session.simulated && !session.deleted_at && session.transcript.length > 0 && <div className="cc-transcript"><strong>Live transcript · active assisted intervals only</strong><small>Human call recordings are separate. AI-spoken response text is labeled in the session messages.</small>{session.transcript.map(item => <p key={item.id}><time>{item.offset_ms != null ? `${Math.floor(item.offset_ms / 60000)}:${String(Math.floor(item.offset_ms / 1000) % 60).padStart(2, "0")}` : new Date(item.at).toLocaleTimeString()}</time><b>{item.speaker === "agent" ? "AI agent" : item.speaker}</b>{item.text}</p>)}</div>}
    {session.pending_jobs > 0 && <p className="cc-muted-note">Processing is pending · {session.pending_jobs} job(s). Results appear only when confirmed by the server.</p>}
  </section>;
}
