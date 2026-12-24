"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Phone, PhoneCall, PhoneOff, RefreshCw, X } from "lucide-react";
import { callDisplay, callExplanation, mergeCallEvidence, type CallAgentMode, type CallMethod, type CallingSnapshot, type ContactCall } from "../../lib/crm/calling-types";
import type { BrowserCallCredential, VoiceSession } from "../../lib/crm/voice-types";
import { useBrowserCall } from "./useBrowserCall";
import { CRMVoiceSessionPanel, type VoiceSessionActions } from "./CRMVoiceSessionPanel";
import { CRMVoiceSetup } from "./CRMVoiceSetup";
import "./contact-calling.css";

type PendingPayload = { action: "start"; thread_id: string; revision: number; key: string; method: CallMethod; mode: CallAgentMode; request_recording: boolean; request_transcript: boolean };
type PendingCall = { key: string; threadId: string; revision: number; method: CallMethod; mode: CallAgentMode; payload: PendingPayload; actorId: string; locationId: string; locationName?: string; preview: boolean; createdAt?: number };
type Scope = { actorId: string; locationId: string; preview: boolean; locationName?: string };
type SnapshotState = { scope: Scope; snapshot: CallingSnapshot };
type CallingContextValue = Scope & {
  global: CallingSnapshot | null;
  readiness: "loading" | "ready" | "error";
  error: string;
  refresh: () => Promise<void>;
  threadSnapshots: Record<string, CallingSnapshot>;
  loadThread: (threadId: string) => Promise<CallingSnapshot | null>;
  start: (threadId: string, mode: CallAgentMode, method: CallMethod, requestRecording?: boolean, requestTranscript?: boolean) => Promise<void>;
  control: (action: "cancel" | "hangup", call: ContactCall) => Promise<void>;
  consent: (threadId: string, evidence: string) => Promise<void>;
  pending: PendingCall | null;
  pendingIssue: string;
  locked: boolean;
  notice: string;
  voiceSessions: Record<string, VoiceSession>;
  voiceAction: (callId: string, body: Record<string, unknown>) => Promise<{ calendars?: { id: string; name?: string }[]; slots?: { starts_at: string; label?: string }[]; timezone?: string } | undefined>;
  openVoiceSession: (callId: string) => Promise<void>;
  browser: ReturnType<typeof useBrowserCall>;
};

const CallingContext = createContext<CallingContextValue | null>(null);
const endpoint = "/api/crm/calls";
const CALLING_UNAVAILABLE_MS = 5 * 60_000;
// A saved call request with no matching call after this long was never created on the server.
const PENDING_RELEASE_MS = 60_000;
const callingUnavailableUntil = new Map<string, { until: number; message: string }>();
const queryFor = (scope: Scope, threadId?: string) => {
  const params = new URLSearchParams({ location_id: scope.locationId });
  if (scope.preview) params.set("preview", "1");
  if (threadId) params.set("thread_id", threadId);
  return `${endpoint}?${params.toString()}`;
};
const pendingKey = (scope: Scope) => `crm-calling-pending:${scope.actorId}:${scope.preview ? "preview" : "live"}`;
const legacyPendingKey = (scope: Scope) => `crm-calling-pending:${scope.actorId}:${scope.locationId}:${scope.preview ? "preview" : "live"}`;
const bindingKey = (scope: Scope) => `crm-calling-bound:${scope.actorId}:${scope.preview ? "preview" : "live"}`;
const scopeStamp = (scope: Scope) => `${scope.actorId}:${scope.locationId}:${scope.preview ? "preview" : "live"}`;
// A live call blocks a second dial. An unknown outcome is explained in the call history and does not lock staff out.
const blocksCalling = (call: ContactCall) => { const shown = callDisplay(call); return shown.active && !shown.uncertain; };
const validPending = (value: unknown, scope: Scope): value is PendingCall => {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PendingCall>;
  const body = item.payload as Partial<PendingPayload> | undefined;
  return typeof item.key === "string" && item.key.length > 0 && typeof item.threadId === "string" &&
    typeof item.revision === "number" && Number.isFinite(item.revision) &&
    ["phone", "browser"].includes(String(item.method)) && ["off", "listen", "speak"].includes(String(item.mode)) &&
    body?.action === "start" && body.key === item.key && body.thread_id === item.threadId &&
    body.revision === item.revision && body.method === item.method && body.mode === item.mode &&
    (typeof body.request_recording === "boolean" || body.request_recording === undefined) &&
    (typeof body.request_transcript === "boolean" || body.request_transcript === undefined) &&
    item.actorId === scope.actorId && typeof item.locationId === "string" && item.locationId.length > 0 &&
    item.preview === scope.preview;
};
const validSnapshot = (payload: unknown): CallingSnapshot | null => {
  if (!payload || typeof payload !== "object") return null;
  const calling = (payload as { calling?: unknown }).calling;
  return calling && typeof calling === "object" && Array.isArray((calling as CallingSnapshot).calls) ? calling as CallingSnapshot : null;
};
const mergeCalls = (existing: ContactCall[], incoming: ContactCall[]) => {
  const byId = new Map<string, ContactCall>(existing.map(call => [call.id, call] as const));
  const byOperation = new Map<string, ContactCall>();
  for (const call of existing) {
    const key = (call as ContactCall & { operation_key?: string }).operation_key;
    if (key) byOperation.set(key, call);
  }
  for (const call of incoming) {
    const key = (call as ContactCall & { operation_key?: string }).operation_key;
    const prior = key ? byOperation.get(key) : undefined;
    const id=prior?.id||call.id;
    byId.set(id,mergeCallEvidence(byId.get(id),call));
  }
  return Array.from(byId.values());
};

export function CRMCallingProvider({ actorId, locationId, locationName, preview, children }: Scope & { children: ReactNode }) {
  const selectedScope = useMemo(() => ({ actorId, locationId, locationName, preview }), [actorId, locationId, locationName, preview]);
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const snapshotStateRef = useRef<SnapshotState | null>(snapshotState);
  snapshotStateRef.current = snapshotState;
  const [threadSnapshots, setThreadSnapshots] = useState<Record<string, CallingSnapshot>>({});
  const [threadSnapshotStamp, setThreadSnapshotStamp] = useState("");
  const threadSnapshotStampRef = useRef(threadSnapshotStamp);
  threadSnapshotStampRef.current = threadSnapshotStamp;
  const [readiness, setReadiness] = useState<CallingContextValue["readiness"]>("loading");
  const [error, setError] = useState("");
  const [errorScopeStamp, setErrorScopeStamp] = useState("");
  const [notice, setNotice] = useState("");
  // Closing the call panel hides it for that call at its current status; a new status shows it again.
  const [dismissedPanel, setDismissedPanel] = useState("");
  const [noticeScopeStamp, setNoticeScopeStamp] = useState("");
  const [pending, setPending] = useState<PendingCall | null>(null);
  const [pendingIssue, setPendingIssue] = useState("");
  const [, setPinVersion] = useState(0);
  const pinnedScope = useRef<Scope | null>(null);
  const previousSelection = useRef(selectedScope);
  const selectedSnapshotScope = useRef<SnapshotState | null>(null);
  const generationRef = useRef(0);
  const generationStamp = useRef("");
  const mounted = useRef(false);
  const globalReadSequence = useRef(0);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const voiceSessionRefreshRef = useRef<() => void>(() => {});
  const threadReadSequence = useRef(new Map<string, number>());
  const startFlight = useRef<number | null>(null);
  const pendingRef = useRef<PendingCall | null>(null);
  const pendingIssueRef = useRef("");
  const selectedChanged = previousSelection.current.actorId === actorId &&
    (previousSelection.current.locationId !== locationId || previousSelection.current.preview !== preview);
  if (selectedChanged) {
    const previous = selectedSnapshotScope.current;
    const liveSnapshot = previous?.snapshot;
    const hasActiveCall = liveSnapshot?.calls.some(blocksCalling);
    const unresolved = pendingRef.current;
    if (previous && previous.scope.actorId === actorId && previous.scope.preview === preview &&
      (hasActiveCall || (unresolved && unresolved.locationId === previous.scope.locationId) ||
        (!!pendingIssueRef.current && pinnedScope.current?.actorId === actorId))) {
      pinnedScope.current = previous.scope;
    }
    previousSelection.current = selectedScope;
  }
  const scope = pinnedScope.current && pinnedScope.current.actorId === actorId && pinnedScope.current.preview === preview
    ? pinnedScope.current
    : selectedScope;
  const stamp = scopeStamp(scope);
  if (generationStamp.current !== stamp) {
    generationStamp.current = stamp;
    generationRef.current += 1;
  }
  const generation = generationRef.current;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const isCurrent = useCallback((requestScope: Scope, requestGeneration: number) =>
    mounted.current && generationRef.current === requestGeneration && generationStamp.current === scopeStamp(requestScope) &&
    requestScope.actorId === actorId && requestScope.preview === preview, [actorId, preview]);
  const global = snapshotState?.scope && scopeStamp(snapshotState.scope) === stamp ? snapshotState.snapshot : null;
  const globalRef = useRef<CallingSnapshot | null>(global);
  globalRef.current = global;
  useEffect(() => {
    const heartbeat = () => {
      const current=globalRef.current?.voice?.session;
      if(!current?.listening||current.paused||current.phase==="ended"||current.actor_id!==scope.actorId)return;
      const url=new URL(`/api/crm/calls/session?${new URLSearchParams({location_id:scope.locationId,...(scope.preview?{preview:"1"}:{})})}`,window.location.origin);
      void fetch(url.toString(),{method:"POST",credentials:"include",cache:"no-store",keepalive:true,
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"touch",call_id:current.id,epoch:current.epoch,key:crypto.randomUUID()})}).catch(()=>{});
    };
    const timer=setInterval(heartbeat,8000);
    return () => {
      clearInterval(timer);
      const current=globalRef.current?.voice?.session;
      if(!current?.listening||current.actor_id!==scope.actorId)return;
      void fetch(`/api/crm/calls/session?${new URLSearchParams({location_id:scope.locationId,...(scope.preview?{preview:"1"}:{})})}`,{
        method:"POST",credentials:"include",keepalive:true,headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"remove",call_id:current.id,epoch:current.epoch,key:crypto.randomUUID()})}).catch(()=>{});
    };
  },[stamp,scope.actorId,scope.locationId,scope.preview]);
  const browserCredential = useRef<BrowserCallCredential | null>(null);
  const [voiceSessions, setVoiceSessions] = useState<Record<string, VoiceSession>>({});
  const voiceActionKeys = useRef(new Map<string, string>());
  const browser = useBrowserCall(() => { void refreshRef.current(); });
  const browserConnectRef = useRef(browser.connect);
  browserConnectRef.current = browser.connect;

  const read = useCallback(async (requestScope: Scope, requestGeneration: number, threadId?: string) => {
    const stampKey = scopeStamp(requestScope);
    const blocked = callingUnavailableUntil.get(stampKey);
    if (blocked && Date.now() < blocked.until) {
      throw new Error(blocked.message);
    }
    const response = await fetch(queryFor(requestScope, threadId), { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
    const payload = await response.json() as { error?: string; calling?: CallingSnapshot };
    if (response.status === 503) {
      callingUnavailableUntil.set(stampKey, {
        until: Date.now() + CALLING_UNAVAILABLE_MS,
        message: payload.error || "Calling status is unavailable.",
      });
    } else if (response.ok) {
      callingUnavailableUntil.delete(stampKey);
    }
    if (!isCurrent(requestScope, requestGeneration)) throw new Error("Calling scope changed.");
    const snapshot = validSnapshot(payload);
    if (!response.ok || !snapshot) throw new Error(payload.error || "Calling status is unavailable.");
    return snapshot;
  }, [isCurrent]);

  const refresh = useCallback(async () => {
    const requestScope = scope;
    const requestGeneration = generation;
    const sequence = ++globalReadSequence.current;
    const expectedStamp = scopeStamp(requestScope);
    if (!global || snapshotState?.scope && scopeStamp(snapshotState.scope) !== expectedStamp) setReadiness("loading");
    try {
      const snapshot = await read(requestScope, requestGeneration);
      if (!isCurrent(requestScope, requestGeneration) || sequence !== globalReadSequence.current) return;
      if (snapshot.actor_id !== requestScope.actorId || snapshot.location_id !== requestScope.locationId) throw new Error("Calling access changed. Refresh the CRM location.");
      setSnapshotState({ scope: requestScope, snapshot });
      snapshotStateRef.current = { scope: requestScope, snapshot };
      selectedSnapshotScope.current = { scope: requestScope, snapshot };
      setReadiness("ready");
      setError("");
      setErrorScopeStamp(expectedStamp);
      if (!isCurrent(requestScope, requestGeneration)) return;
      const sameThreadScope = threadSnapshotStampRef.current === expectedStamp;
      threadSnapshotStampRef.current = expectedStamp;
      setThreadSnapshotStamp(expectedStamp);
      setThreadSnapshots(current => {
        if (!isCurrent(requestScope, requestGeneration)) return current;
        const next = sameThreadScope ? { ...current } : {};
        for (const call of snapshot.calls) {
          const existing = next[call.thread_id];
          if (existing && existing.actor_id === snapshot.actor_id && existing.location_id === snapshot.location_id) {
            next[call.thread_id] = { ...existing, calls: mergeCalls(existing.calls, [call]) };
          }
        }
        const latestVoice = snapshot.voice?.session;
        if (latestVoice) {
          for (const [threadId, existing] of Object.entries(next)) {
            if (existing.thread?.id === latestVoice.thread_id && existing.voice) {
              next[threadId] = { ...existing, voice: { ...existing.voice, session: latestVoice } };
            }
          }
        }
        return next;
      });
      const unresolved = pendingRef.current;
      if (unresolved && unresolved.actorId === snapshot.actor_id && unresolved.locationId === snapshot.location_id) {
        const evidence = snapshot.calls.find(call => call.actor_id === unresolved.actorId && call.thread_id === unresolved.threadId &&
          (call as ContactCall & { operation_key?: string }).operation_key === unresolved.key);
        if (evidence) {
          pendingRef.current = null;
          setPending(null);
          setPendingIssue(""); pendingIssueRef.current = "";
          try { sessionStorage.removeItem(pendingKey(requestScope)); } catch { /* Keep same-page reconciliation available. */ }
          setNotice("Call evidence received. Review its current status before starting another call.");
          setNoticeScopeStamp(expectedStamp);
        } else if (startFlight.current === null && !snapshot.calls.some(blocksCalling) &&
          Date.now() - (unresolved.createdAt || 0) > PENDING_RELEASE_MS) {
          // The server never recorded this request (no call with its operation key), and nothing
          // is in flight or active, so no call exists for it. Release it so staff can call again.
          pendingRef.current = null;
          setPending(null);
          try { sessionStorage.removeItem(pendingKey(requestScope)); } catch { /* In-memory release is enough for this page. */ }
          setNotice("Your last call request was not placed. You can call again.");
          setNoticeScopeStamp(expectedStamp);
        }
      }
      const hasActiveCall = snapshot.calls.some(blocksCalling);
      try {
        if (hasActiveCall) sessionStorage.setItem(bindingKey(requestScope), JSON.stringify({ actorId: requestScope.actorId, locationId: requestScope.locationId, locationName: requestScope.locationName, preview: requestScope.preview }));
      } catch { /* The active scope remains pinned for this mounted workspace. */ }
      if (pinnedScope.current && scopeStamp(pinnedScope.current) !== scopeStamp(selectedScope) &&
        !hasActiveCall && !pendingRef.current && !pendingIssueRef.current) {
        try { sessionStorage.removeItem(bindingKey(requestScope)); } catch { /* Ignore unavailable storage. */ }
        pinnedScope.current = null;
        setPinVersion(value => value + 1);
      }
    } catch (caught) {
      if (!isCurrent(requestScope, requestGeneration) || sequence !== globalReadSequence.current) return;
      setReadiness("error");
      setError(caught instanceof Error ? caught.message : "Calling status is unavailable.");
      setErrorScopeStamp(expectedStamp);
    }
  }, [generation, global, isCurrent, read, scope, selectedScope, snapshotState]);
  refreshRef.current = refresh;

  const loadThread = useCallback(async (threadId: string, persistentControl = false) => {
    if (!persistentControl && scopeStamp(scope) !== scopeStamp(selectedScope)) return null;
    const requestScope = scope;
    const requestGeneration = generation;
    const sequence = (threadReadSequence.current.get(threadId) || 0) + 1;
    threadReadSequence.current.set(threadId, sequence);
    try {
      const snapshot = await read(requestScope, requestGeneration, threadId);
      if (!isCurrent(requestScope, requestGeneration) || threadReadSequence.current.get(threadId) !== sequence ||
        snapshot.actor_id !== requestScope.actorId || snapshot.location_id !== requestScope.locationId) return null;
      const merged = globalRef.current?.calls.filter(call => call.thread_id === threadId) || [];
      const result = { ...snapshot, calls: mergeCalls(snapshot.calls, merged) };
      if (isCurrent(requestScope, requestGeneration)) {
        const sameThreadScope = threadSnapshotStampRef.current === scopeStamp(requestScope);
        threadSnapshotStampRef.current = scopeStamp(requestScope);
        setThreadSnapshotStamp(scopeStamp(requestScope));
        setThreadSnapshots(current => isCurrent(requestScope, requestGeneration)
          ? ({ ...(sameThreadScope ? current : {}), [threadId]: result })
          : current);
      }
      return result;
    } catch (caught) {
      if (isCurrent(requestScope, requestGeneration) && threadReadSequence.current.get(threadId) === sequence)
        { setError(caught instanceof Error ? caught.message : "Contact call details are unavailable."); setErrorScopeStamp(scopeStamp(requestScope)); }
      return null;
    }
  }, [generation, isCurrent, read, scope, selectedScope]);

  useEffect(() => {
    let restored: PendingCall | null = pendingRef.current;
    let issue = "";
    try {
      const bindingRaw = sessionStorage.getItem(bindingKey(selectedScope));
      if (bindingRaw) {
        const binding = JSON.parse(bindingRaw) as { actorId?: unknown; locationId?: unknown; locationName?: unknown; preview?: unknown };
        if (binding.actorId === actorId && typeof binding.locationId === "string" && binding.locationId &&
          binding.preview === preview && binding.locationId !== locationId) {
          pinnedScope.current = {
            actorId, locationId: binding.locationId, preview,
            locationName: typeof binding.locationName === "string" ? binding.locationName : undefined,
          };
          setPinVersion(value => value + 1);
        }
      }
      const raw = sessionStorage.getItem(pendingKey(selectedScope)) || sessionStorage.getItem(legacyPendingKey(selectedScope));
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (validPending(parsed, selectedScope)) restored = parsed;
        else {
          issue = "A saved call request could not be read safely. Refresh call status; do not redial.";
          const candidate = parsed && typeof parsed === "object" ? parsed as { locationId?: unknown } : null;
          if (typeof candidate?.locationId === "string" && candidate.locationId) {
            pinnedScope.current = { actorId, locationId: candidate.locationId, preview, locationName: candidate.locationId === locationId ? locationName : undefined };
          }
        }
      }
    } catch { issue = "Saved call request or scope storage is malformed or unavailable. Refresh call status; do not redial."; }
    if (restored) {
      pendingRef.current = restored;
      setPending(restored);
      if (restored.locationId !== locationId) pinnedScope.current = { actorId, locationId: restored.locationId, locationName: restored.locationName, preview };
    }
    pendingIssueRef.current = issue;
    setPendingIssue(issue);
  }, [actorId, locationId, locationName, preview, selectedScope]);
  useEffect(() => {
    setThreadSnapshots({});
    setVoiceSessions({});
    voiceActionKeys.current.clear();
    threadSnapshotStampRef.current = "";
    setThreadSnapshotStamp("");
    setReadiness("loading");
    void refreshRef.current();
    return () => { ++globalReadSequence.current; };
  }, [stamp]);
  const currentVoiceSession = global?.voice?.session;
  const shouldPoll = !!pending || !!pendingIssue || !!global?.calls.some(blocksCalling) ||
    !!currentVoiceSession && (currentVoiceSession.pending_jobs > 0 || currentVoiceSession.deletion_pending) ||
    Object.values(voiceSessions).some(session => session.pending_jobs > 0 || session.deletion_pending);
  useEffect(() => {
    if (!shouldPoll) return;
    const timer = window.setInterval(() => { void refreshRef.current(); voiceSessionRefreshRef.current(); }, 5000);
    return () => window.clearInterval(timer);
  }, [stamp, shouldPoll]);

  const post = useCallback(async (threadId: string, body: Record<string, unknown>) => {
    const requestScope = scope;
    const requestGeneration = generation;
    const response = await fetch(queryFor(requestScope, threadId), {
      method: "POST", credentials: "include", cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    let payload: { error?: string; code?: string; calling?: CallingSnapshot; notice?: string; browser?: BrowserCallCredential };
    try { payload = await response.json() as typeof payload; }
    catch { throw Object.assign(new Error("Call action response could not be verified. Refresh status before retrying."), { status: response.status, code: "" }); }
    if (!isCurrent(requestScope, requestGeneration)) throw Object.assign(new Error("Calling scope changed."), { stale: true });
    const snapshot = validSnapshot(payload);
    if (!response.ok || !snapshot) throw Object.assign(new Error(payload.error || "Call action was not confirmed."), { status: response.status, code: payload.code || "" });
    if (snapshot.actor_id !== requestScope.actorId || snapshot.location_id !== requestScope.locationId) throw Object.assign(new Error("Call response scope did not match."), { stale: true });
    if (!isCurrent(requestScope, requestGeneration)) throw Object.assign(new Error("Calling scope changed."), { stale: true });
    if (payload.browser && payload.browser.call_id) {
      const call = body.action === "start" && typeof body.key === "string"
        ? snapshot.calls.find(item => item.id === payload.browser?.call_id && item.thread_id === threadId &&
          item.actor_id === requestScope.actorId && item.operation_key === body.key)
        : undefined;
      if (!call || snapshot.actor_id !== requestScope.actorId || snapshot.location_id !== requestScope.locationId) {
        throw new Error("Browser credential did not match the authorized call. Refresh status; do not reconnect.");
      }
      browserCredential.current = payload.browser;
    }
    const sameThreadScope = threadSnapshotStampRef.current === scopeStamp(requestScope);
    threadSnapshotStampRef.current = scopeStamp(requestScope);
    setThreadSnapshotStamp(scopeStamp(requestScope));
    const result = { ...snapshot };
    setThreadSnapshots(current => isCurrent(requestScope, requestGeneration)
      ? ({ ...(sameThreadScope ? current : {}), [threadId]: snapshot })
      : current);
    if (!isCurrent(requestScope, requestGeneration)) throw Object.assign(new Error("Calling scope changed."), { stale: true });
    setNotice(payload.notice || "");
    setNoticeScopeStamp(scopeStamp(requestScope));
    const currentGlobal = snapshotStateRef.current;
    if (currentGlobal && scopeStamp(currentGlobal.scope) === scopeStamp(requestScope)) {
      const merged = { ...currentGlobal.snapshot, calls: mergeCalls(currentGlobal.snapshot.calls, snapshot.calls) };
      const updatedGlobal = { ...currentGlobal, snapshot: merged };
      snapshotStateRef.current = updatedGlobal;
      selectedSnapshotScope.current = updatedGlobal;
      setSnapshotState(updatedGlobal);
    }
    if (snapshot.calls.some(blocksCalling)) {
      try { sessionStorage.setItem(bindingKey(requestScope), JSON.stringify({ actorId: requestScope.actorId, locationId: requestScope.locationId, locationName: requestScope.locationName, preview: requestScope.preview })); } catch { /* The mounted scope remains guarded. */ }
    }
    return result;
  }, [generation, isCurrent, scope]);

  const start = useCallback(async (threadId: string, mode: CallAgentMode, method: CallMethod, requestRecording = false, requestTranscript = false) => {
    const requestScope = scope;
    const requestGeneration = generation;
    if (startFlight.current === requestGeneration || pendingRef.current || pendingIssueRef.current || readiness !== "ready") return;
    startFlight.current = requestGeneration;
    setError(""); setErrorScopeStamp(scopeStamp(requestScope)); setNotice(""); setNoticeScopeStamp(scopeStamp(requestScope));
    let stable: PendingCall | null = null;
    try {
      if (method === "browser") await browser.preflight();
      if (!isCurrent(requestScope, requestGeneration)) return;
      const snap = await loadThread(threadId);
      if (!isCurrent(requestScope, requestGeneration)) return;
      if (!snap?.thread || snap.thread.id !== threadId) throw new Error("This conversation is not available for calling.");
      if (global?.calls.some(blocksCalling)) throw new Error("Another call is active or has an uncertain outcome. Review it before calling.");
      if (!snap.methods[method]?.ready) throw new Error(snap.methods[method]?.reason || "This call method is not available.");
      if (mode !== "off" && !snap.agent.ready) throw new Error(snap.agent.reason || "Agent participation is not available.");
      const key = crypto.randomUUID();
      const payload: PendingPayload = { action: "start", thread_id: threadId, revision: snap.thread.revision, key, method, mode, request_recording: requestRecording, request_transcript: requestTranscript };
      const callPending: PendingCall = { key, threadId, revision: snap.thread.revision, method, mode, payload, actorId, locationId: requestScope.locationId, locationName: requestScope.locationName, preview, createdAt: Date.now() };
      try { sessionStorage.setItem(pendingKey(requestScope), JSON.stringify(callPending)); }
      catch { throw new Error("Call was not started because this browser cannot safely retain its operation key."); }
      stable = callPending;
      pendingRef.current = callPending;
      setPending(callPending);
       await post(threadId, callPending.payload);
      if (!isCurrent(requestScope, requestGeneration)) return;
       if (method === "browser") {
         const credential = browserCredential.current;
         if (!credential) throw new Error("Browser call was created but its signed audio credential was not returned. Refresh status; do not start another call.");
         browserCredential.current = null;
         await browserConnectRef.current(credential, () => isCurrent(requestScope, requestGeneration));
       }
      // Only a scoped GET containing this exact operation key reconciles the
      // saved start. A successful POST response alone never permits redial.
      await refresh();
    } catch (caught) {
      if (!isCurrent(requestScope, requestGeneration) || (caught && typeof caught === "object" && "stale" in caught)) return;
      const failure = caught as { status?: number; code?: string };
      const definitive = [400, 403, 409].includes(failure.status || 0) &&
        ["invalid_request", "permission_denied", "agent_unavailable", "browser_unavailable", "contact_changed", "calling_unavailable"].includes(failure.code || "");
      if (stable && definitive) {
        pendingRef.current = null;
        setPending(null);
        try { sessionStorage.removeItem(pendingKey(requestScope)); } catch { /* Keep only the current in-memory release. */ }
      }
      setError(caught instanceof Error ? caught.message : "Call was not confirmed. Refresh status before another attempt.");
      setErrorScopeStamp(scopeStamp(requestScope));
      void refresh();
    } finally {
      if (isCurrent(requestScope, requestGeneration) && startFlight.current === requestGeneration) startFlight.current = null;
    }
  }, [actorId, browser.preflight, generation, global, isCurrent, loadThread, locationId, post, preview, readiness, refresh, scope]);

  const control = useCallback(async (action: "cancel" | "hangup", call: ContactCall) => {
    browser.disconnect(call.id);
    const requestScope = scope;
    const requestGeneration = generation;
    setError(""); setErrorScopeStamp(scopeStamp(requestScope)); setNotice(""); setNoticeScopeStamp(scopeStamp(requestScope));
    try {
      const latest = action === "cancel" ? await loadThread(call.thread_id, true) : null;
      if (!isCurrent(requestScope, requestGeneration)) return;
      if (action === "cancel" && !latest?.thread) throw new Error("Call revision is unavailable. Refresh status before cancelling.");
      await post(call.thread_id, action === "cancel"
        ? { action, thread_id: call.thread_id, revision: latest!.thread!.revision, key: crypto.randomUUID(), call_id: call.id }
        : { action, thread_id: call.thread_id, call_id: call.id });
      if (isCurrent(requestScope, requestGeneration)) await refresh();
    } catch (caught) {
      if (isCurrent(requestScope, requestGeneration)) { setError(caught instanceof Error ? caught.message : "Call action was not confirmed."); setErrorScopeStamp(scopeStamp(requestScope)); void refresh(); }
    }
  }, [generation, isCurrent, loadThread, post, refresh, scope]);

  const consent = useCallback(async (threadId: string, evidence: string) => {
    const requestScope = scope;
    const requestGeneration = generation;
    const snap = await loadThread(threadId);
    if (!isCurrent(requestScope, requestGeneration) || !snap?.thread || !evidence.trim()) return;
    try {
      await post(threadId, { action: "consent", thread_id: threadId, revision: snap.thread.revision, key: crypto.randomUUID(), evidence: evidence.trim() });
      if (isCurrent(requestScope, requestGeneration)) await refresh();
    } catch (caught) {
      if (isCurrent(requestScope, requestGeneration)) { setError(caught instanceof Error ? caught.message : "Voice consent was not recorded."); setErrorScopeStamp(scopeStamp(requestScope)); }
    }
  }, [generation, isCurrent, loadThread, post, refresh, scope]);

  const storeVoiceSession = useCallback((callId: string, session: VoiceSession) => {
    setVoiceSessions(current => ({ ...current, [callId]: session }));
    setThreadSnapshots(current => {
      const next = { ...current };
      for (const [threadId, snapshot] of Object.entries(next)) {
        if (snapshot.thread?.id === session.thread_id && snapshot.voice) {
          next[threadId] = { ...snapshot, voice: { ...snapshot.voice, session } };
        }
      }
      return next;
    });
    setSnapshotState(current => {
      if (!current?.snapshot.voice || current.snapshot.thread?.id !== session.thread_id) return current;
      const updated = { ...current, snapshot: { ...current.snapshot, voice: { ...current.snapshot.voice, session } } };
      snapshotStateRef.current = updated;
      return updated;
    });
  }, []);

  const openVoiceSession = useCallback(async (callId: string) => {
    const requestScope = scope;
    const requestGeneration = generation;
    const params = new URLSearchParams({ location_id: requestScope.locationId, call_id: callId });
    if (requestScope.preview) params.set("preview", "1");
    try {
      const response = await fetch(`/api/crm/calls/session?${params}`, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const payload = await response.json() as { session?: VoiceSession; error?: string };
      if (!isCurrent(requestScope, requestGeneration)) return;
      if (!response.ok || !payload.session) throw new Error(payload.error || "Voice session is unavailable.");
      const call = globalRef.current?.calls.find(item => item.id === callId);
      if (payload.session.actor_id !== requestScope.actorId || payload.session.location_id !== requestScope.locationId ||
        call && call.thread_id !== payload.session.thread_id) throw new Error("Voice session scope did not match this authorized call.");
      storeVoiceSession(callId, payload.session);
    } catch (caught) {
      if (isCurrent(requestScope, requestGeneration)) {
        setError(caught instanceof Error ? caught.message : "Voice session is unavailable.");
        setErrorScopeStamp(scopeStamp(requestScope));
      }
    }
  }, [generation, isCurrent, scope, storeVoiceSession]);
  voiceSessionRefreshRef.current = () => {
    for (const [callId, session] of Object.entries(voiceSessions)) {
      if (session.pending_jobs > 0 || session.deletion_pending) {
        void openVoiceSession(callId);
      }
    }
  };

  const voiceAction = useCallback(async (callId: string, body: Record<string, unknown>) => {
    const requestScope = scope;
    const requestGeneration = generation;
    const call = globalRef.current?.calls.find(item => item.id === callId);
    const currentSession = globalRef.current?.voice?.session;
    const session = voiceSessions[callId] || (currentSession?.id === callId ? currentSession : undefined);
    if (!session) {
      await openVoiceSession(callId);
      return undefined;
    }
    if (session.actor_id !== requestScope.actorId || session.location_id !== requestScope.locationId || call && call.thread_id !== session.thread_id) {
      setError("Voice session scope did not match this authorized call.");
      setErrorScopeStamp(scopeStamp(requestScope));
      return undefined;
    }
    const expiresAt = Date.parse(session.expires_at);
    const ended = session.phase === "ended" || !Number.isFinite(expiresAt) || expiresAt <= Date.now();
    if (ended && !["delete","remove","reconcile"].includes(String(body.action)) &&
      !(body.action==="silence"&&body.silenced===true) &&
      !(body.action === "recap" && (session.consent?.recording || session.consent?.post_transcript))) {
      setError("This voice session has ended or expired. No new tools or speech are available.");
      setErrorScopeStamp(scopeStamp(requestScope));
      return undefined;
    }
    const actionKey = `${callId}:${session.epoch}:${JSON.stringify(body)}`;
    const key = voiceActionKeys.current.get(actionKey) || crypto.randomUUID();
    voiceActionKeys.current.set(actionKey, key);
    const params = new URLSearchParams({ location_id: requestScope.locationId, call_id: callId });
    if (requestScope.preview) params.set("preview", "1");
    try {
      const response = await fetch(`/api/crm/calls/session?${params}`, {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...body, key, epoch: session.epoch }),
      });
      const payload = await response.json() as { session?: VoiceSession; availability?: { calendars?: { id: string; name?: string }[]; slots?: { starts_at: string; label?: string }[]; timezone?: string }; notice?: string; error?: string; code?: string };
      if (!isCurrent(requestScope, requestGeneration)) return undefined;
      if (!response.ok || !payload.session) throw new Error(payload.error || "Voice action was not confirmed. Refresh before retrying.");
      if (payload.session.actor_id !== requestScope.actorId || payload.session.location_id !== requestScope.locationId || payload.session.thread_id !== session.thread_id) {
        throw new Error("Voice action returned a different call scope. Refresh status before continuing.");
      }
      storeVoiceSession(callId, payload.session);
      voiceActionKeys.current.delete(actionKey);
      if (payload.notice || payload.session.notice) { setNotice(payload.notice || payload.session.notice || ""); setNoticeScopeStamp(scopeStamp(requestScope)); }
      if (body.action === "delete" && payload.session.deletion_pending) {
        setNotice("Voice-data deletion is pending. The server has not confirmed completion.");
        setNoticeScopeStamp(scopeStamp(requestScope));
      }
      return payload.availability;
    } catch (caught) {
      if (isCurrent(requestScope, requestGeneration)) {
        setError(caught instanceof Error ? caught.message : "Voice action was not confirmed.");
        setErrorScopeStamp(scopeStamp(requestScope));
        void refreshRef.current();
        void openVoiceSession(callId);
      }
      return undefined;
    }
  }, [generation, isCurrent, openVoiceSession, scope, storeVoiceSession, voiceSessions]);

  const active = !!global?.calls.some(blocksCalling);
  const scopedError = errorScopeStamp === stamp ? error : "";
  const scopedNotice = noticeScopeStamp === stamp ? notice : "";
  const livePanelCall = global?.calls.filter(blocksCalling)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] || null;
  const panelKey = livePanelCall ? `${livePanelCall.id}:${livePanelCall.status}:${livePanelCall.staff?.status ?? ""}:${livePanelCall.recipient?.status ?? ""}` : "";
  const panelDismissible = !!livePanelCall;
  const activePanelCall = livePanelCall && !(panelDismissible && dismissedPanel === panelKey) ? livePanelCall : null;
  const activePanelDisplay = activePanelCall ? callDisplay(activePanelCall) : null;
  const value = useMemo<CallingContextValue>(() => ({
    ...scope, global, readiness, error: scopedError, refresh,
    threadSnapshots: threadSnapshotStamp === stamp && scopeStamp(scope) === scopeStamp(selectedScope) ? threadSnapshots : {},
    loadThread, start, control, consent, voiceAction, openVoiceSession, browser, voiceSessions,
    pending, pendingIssue, locked: active || !!pending || !!pendingIssue || readiness !== "ready", notice: scopedNotice,
  }), [scope, selectedScope, stamp, global, readiness, scopedError, refresh, threadSnapshots, threadSnapshotStamp, loadThread, start, control, consent, voiceAction, openVoiceSession, browser, voiceSessions, pending, pendingIssue, active, scopedNotice]);

  return <CallingContext.Provider value={value}>
    {children}
    {activePanelCall && activePanelDisplay && <aside className="cc-persistent" key={activePanelCall.id} aria-live="polite" aria-label="Current call">
      <div className="cc-persistent-top"><PhoneCall size={16}/><div><strong>{activePanelCall.contact_name || "Contact call"}</strong><small>{activePanelCall.simulated ? "Simulated · " : ""}{activePanelDisplay.label} · {scope.locationName || global?.location_id}</small></div><button type="button" aria-label="Refresh call status" onClick={() => void refresh()}><RefreshCw size={14}/></button>{panelDismissible && <button type="button" aria-label="Close call status" title="Close" onClick={() => setDismissedPanel(panelKey)}><X size={14}/></button>}</div>
      <div className="cc-persistent-actions">{activePanelCall.can_control && !activePanelCall.attempted_at
        ? <button type="button" onClick={() => void control("cancel", activePanelCall)}>Cancel before dialing</button>
        : activePanelCall.simulated ? <small>Simulation only · no handset call was placed.</small>
        : activePanelCall.can_control ? <button type="button" onClick={() => void control("hangup", activePanelCall)}><PhoneOff size={14}/> Ask to end call</button> : null}
         {!activePanelCall.simulated && <small>{global?.voice?.session?.thread_id === activePanelCall.thread_id && global?.voice?.session?.method === "browser" ? "Use browser audio controls in the voice session. Provider status confirms when the call ends." : "Use your handset for mute and keypad. Ending is confirmed only by provider status."}</small>}
      </div>
    </aside>}
    {(activePanelCall || pending || pendingIssue) && (scopedError || scopedNotice || pending || pendingIssue) && <div className={`cc-global-message ${scopedError ? "error" : ""}`} role={scopedError ? "alert" : "status"}>
      {pending ? "Call request not confirmed. Refresh status before calling again." : pendingIssue || scopedNotice}
      {scopedError && <span>{scopedError}</span>}
      {(scopedError || pending || pendingIssue) && <button type="button" onClick={() => void refresh()}>Refresh status</button>}
    </div>}
  </CallingContext.Provider>;
}

function useCalling() {
  const value = useContext(CallingContext);
  if (!value) throw new Error("CRMCallingProvider is required.");
  return value;
}

export function CRMContactCalling({ threadId, contactName, phone, compact = false }: { threadId: string; contactName: string; phone: string; compact?: boolean }) {
  const calling = useCalling();
  const [modeSelection, setModeSelection] = useState<{ threadId: string; mode: CallAgentMode }>({ threadId, mode: "off" });
  const mode = modeSelection.threadId === threadId ? modeSelection.mode : "off";
  const [method, setMethod] = useState<CallMethod>("browser");
  const [methodPickedByUser, setMethodPickedByUser] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [requestRecording, setRequestRecording] = useState(false);
  const [requestTranscript, setRequestTranscript] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [selectedVoiceCallId, setSelectedVoiceCallId] = useState("");
  const snapshot = calling.threadSnapshots[threadId];
  const thread = snapshot?.thread;
  const busy = calling.readiness !== "ready" || calling.locked || !thread;
  useEffect(() => { setModeSelection({ threadId, mode: "off" }); setMethodPickedByUser(false); setOptionsOpen(false); setRequestRecording(false); setRequestTranscript(false); setSelectedVoiceCallId(""); void calling.loadThread(threadId); }, [threadId, calling.loadThread]);
  const phoneReady = snapshot?.methods.phone?.ready === true;
  const browserReady = snapshot?.methods.browser?.ready === true;
  const effectiveMethod: CallMethod = methodPickedByUser
    ? method
    : browserReady
      ? "browser"
      : phoneReady
        ? "phone"
        : "browser";
  const methodReady = effectiveMethod === "phone" ? phoneReady : browserReady;
  const agentReady = snapshot?.agent?.ready === true;
  const calls = snapshot?.calls || [];
  const history = Array.from(new Map<string, ContactCall>(calls.map(call => [call.id, call] as const)).values()).sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const dateTime = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Date unavailable";
  const leg = (title: string, value: ContactCall["staff"]) => value && <span>{title}: {value.status}{value.duration_seconds != null ? ` · ${Math.floor(value.duration_seconds / 60)}m ${value.duration_seconds % 60}s` : ""}</span>;
  const voiceSetup = snapshot?.voice?.setup;
  const voiceSession = selectedVoiceCallId ? calling.voiceSessions[selectedVoiceCallId] || null : snapshot?.voice?.session || null;
  const voiceCall = selectedVoiceCallId ? history.find(call => call.id === selectedVoiceCallId) : history.find(call => call.thread_id === voiceSession?.thread_id) || history[0];
  const voiceTools: VoiceSessionActions | null = voiceSession && voiceCall && snapshot?.voice ? {
    action: calling.voiceAction,
    refresh: calling.refresh,
    browser: { state: calling.browser.state, mute: calling.browser.mute, sendDigits: calling.browser.sendDigits, disconnect: calling.browser.disconnect },
    method: voiceSession.method,
    capabilities: snapshot.voice.capabilities,
    locationId: calling.locationId,
    preview: calling.preview,
    hangup: () => void calling.control("hangup", voiceCall),
  } : null;
  if (compact && calling.readiness === "error" && !snapshot && !calling.pending && !calls.length) return null;
  return <section className="cc-control" aria-label={`Call ${contactName}`}>
    <div className="cc-row">
      <button type="button" className="cc-call" aria-label={`Call ${contactName} at ${phone || "phone not recorded"}`} disabled={busy || !methodReady || !thread} title={!methodReady ? (effectiveMethod === "phone" ? snapshot?.methods.phone?.reason : snapshot?.methods.browser?.reason) || "Calling is not ready" : undefined} onClick={() => { void calling.start(threadId, mode, effectiveMethod, requestRecording, requestTranscript); setModeSelection({ threadId, mode: "off" }); }}><Phone size={15}/>Call</button>
      <label className="cc-mode"><span className="cc-sr">Agent participation</span><select value={mode} disabled={busy} onChange={event => setModeSelection({ threadId, mode: event.target.value as CallAgentMode })}>
        <option value="off">No agent</option><option value="listen" disabled={!agentReady}>Agent listens (private only)</option><option value="speak" disabled={!agentReady}>Agent can speak (staff-invited)</option>
      </select></label>
      <button className="cc-options-toggle" type="button" aria-expanded={optionsOpen} onClick={() => setOptionsOpen(value => !value)}>Call options</button>
    </div>
    <p className="cc-status">{calling.error || (calling.readiness === "loading" ? "Checking call availability…" : !methodReady ? (effectiveMethod === "phone" ? snapshot?.methods.phone?.reason : snapshot?.methods.browser?.reason) || "This call method is unavailable." : mode !== "off" && !agentReady ? "Agent participation is unavailable here; choose No agent." : `${effectiveMethod === "phone" ? "My phone · staff-first bridge" : "Browser audio · ready"}${!agentReady ? " · Ordinary calling enabled" : ""}`)}</p>
    {calling.notice && <p className="cc-status" role="status">{calling.notice}</p>}
    {optionsOpen && <div className="cc-options">
       <fieldset className="cc-call-options"><legend>Call method</legend><label><input type="radio" name={`method-${threadId}`} checked={effectiveMethod === "browser"} disabled={!snapshot?.voice?.capabilities.browser.ready} onChange={() => { setMethod("browser"); setMethodPickedByUser(true); }} />Browser audio</label><label><input type="radio" name={`method-${threadId}`} checked={effectiveMethod === "phone"} onChange={() => { setMethod("phone"); setMethodPickedByUser(true); }} />My phone</label></fieldset>
       {effectiveMethod === "phone" && !phoneReady && <small>{snapshot?.methods.phone?.reason || "Add a callback phone on your staff profile to use My phone."}</small>}
       {effectiveMethod === "browser" && !browserReady && <small>{snapshot?.methods.browser?.reason || "Browser audio is not available yet."}</small>}
       {snapshot?.voice && <fieldset className="cc-call-options"><legend>After-call options</legend><label><input type="checkbox" checked={requestRecording} onChange={event => setRequestRecording(event.target.checked)} disabled={!snapshot.voice.capabilities.recording.ready} />Request recording</label><label><input type="checkbox" checked={requestTranscript} onChange={event => setRequestTranscript(event.target.checked)} disabled={!snapshot.voice.capabilities.transcription.ready} />Request transcript</label>{(!snapshot.voice.capabilities.recording.ready || !snapshot.voice.capabilities.transcription.ready) && <small>Recording and transcription can be configured later; ordinary calling works without them.</small>}</fieldset>}
       {voiceSetup?.manager && <div className="cc-setup-inline"><span>Facility browser voice · {voiceSetup.enabled ? "enabled" : voiceSetup.state}</span><button type="button" onClick={() => setSetupOpen(true)}>Manage setup</button></div>}
    </div>}
    {!thread && <p className="cc-status">This conversation is still being authorized for calling. <button type="button" className="cc-inline-refresh" onClick={() => { void calling.refresh(); void calling.loadThread(threadId); }}>Refresh call status</button></p>}
    {history.length > 0 && <details className="cc-history"><summary>Call history <span>({history.length})</span></summary><div className="cc-history-list">{history.map(call => {
      const state = callDisplay(call);
       return <article key={call.id}><div><b>{call.simulated ? "Simulated · " : ""}{state.label}</b><time dateTime={call.created_at}>{dateTime(call.created_at)}</time></div><div className="cc-evidence">{leg("Staff", call.staff)}{leg("Contact", call.recipient)}</div>{callExplanation(call) && <small>{callExplanation(call)}</small>}<button type="button" className="cc-history-open" onClick={() => { setSelectedVoiceCallId(call.id); void calling.openVoiceSession(call.id); }}>Open voice session</button></article>;
    })}</div></details>}
     {selectedVoiceCallId && !voiceSession && <p className="cc-status" role="status">Loading authorized voice session… <button type="button" className="cc-inline-refresh" onClick={() => void calling.openVoiceSession(selectedVoiceCallId)}>Try again</button></p>}
     {voiceSession && voiceCall && voiceTools && <CRMVoiceSessionPanel key={`${voiceSession.id}:${voiceSession.epoch}`} session={voiceSession} callId={voiceCall.id} tools={voiceTools} />}
     {setupOpen && voiceSetup && <CRMVoiceSetup locationId={calling.locationId} preview={calling.preview} setup={voiceSetup} onClose={() => setSetupOpen(false)} onUpdated={() => { void calling.loadThread(threadId); }} />}
    {calling.pending?.threadId === threadId && <p className="cc-warning">A start request is still being reconciled by status checks. Do not redial yet.</p>}
  </section>;
}

export default CRMCallingProvider;
