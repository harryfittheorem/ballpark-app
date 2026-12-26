"use client";

import { visiblePoll } from '@/lib/visiblePoll';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight,
  CircleHelp, Clock3, Copy, Link2, Mail, MapPin, MessageCircle, MessageSquareText, RefreshCw, Save, Send, ShieldCheck,
  Star, X,
} from "lucide-react";
import {
  DEFAULT_REVIEW_REQUEST_SETTINGS,
  type GoogleReview,
  type ReviewRequestsResponse,
  type ReviewsStatus,
} from "@/lib/crm/reviews-types";
import { readJsonResponse } from "@/lib/crm/safe-json";
import CRMReviewRequestModal from "./CRMReviewRequestModal";
import "./reviews.css";

type Props = { locationId: string; locationName?: string; preview: boolean };
type ErrorPayload = { error?: string };
type PreviewResult = { preview: { review: GoogleReview; baseline: string; comment: string; kind: string } };
type RatingFilter = "all" | "5" | "4" | "3" | "2" | "1";
type ReplyFilter = "all" | "replied" | "unreplied";
type ReplyDraft = { review: GoogleReview; kind: "put" | "delete"; comment: string };
const normalized = (value?: string) => (value || "").toLowerCase().replace(/[\s-]+/g, "_");
const ratingScores: Record<string, number> = { FIVE: 5, FOUR: 4, THREE: 3, TWO: 2, ONE: 1 };
const dateLabel = (value?: string) => {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};
const ratingValue = (rating: string) => ratingScores[rating] || 0;
const safePhoto = (url?: string) => {
  try {
    const parsed = new URL(url || "");
    return parsed.protocol === "https:" ? parsed.toString() : "";
  } catch { return ""; }
};

export default function CRMReviews({ locationId, locationName = "Your facility", preview }: Props) {
  const [data, setData] = useState<ReviewsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestData, setRequestData] = useState<ReviewRequestsResponse | null>(null);
  const [reviewUrlDraft, setReviewUrlDraft] = useState("");
  const [smsTemplateDraft, setSmsTemplateDraft] = useState(DEFAULT_REVIEW_REQUEST_SETTINGS.sms_template);
  const [emailSubjectDraft, setEmailSubjectDraft] = useState(DEFAULT_REVIEW_REQUEST_SETTINGS.email_subject);
  const [emailTemplateDraft, setEmailTemplateDraft] = useState(DEFAULT_REVIEW_REQUEST_SETTINGS.email_template);
  const [requestSaving, setRequestSaving] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [requestNotice, setRequestNotice] = useState("");
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [replyFilter, setReplyFilter] = useState<ReplyFilter>("all");
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null);
  const [replyText, setReplyText] = useState("");
  const [publicApproved, setPublicApproved] = useState(false);
  const [reviewPreview, setReviewPreview] = useState<PreviewResult["preview"] | null>(null);
  const [selectedAccount, setSelectedAccount] = useState("");
  const [showConnectConfirm, setShowConnectConfirm] = useState(false);
  const [connectApproved, setConnectApproved] = useState(false);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [disconnectApproved, setDisconnectApproved] = useState(false);
  const [mappingConfirm, setMappingConfirm] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState("");
  const [acceptConfirm, setAcceptConfirm] = useState(false);
  const [operationId, setOperationId] = useState("");
  const [uncertainOperation, setUncertainOperation] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const generation = useRef(0);
  const sequence = useRef(0);
  const endpoint = useMemo(() => `/api/crm/reviews?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`, [locationId, preview]);
  const requestsEndpoint = useMemo(() => `/api/crm/reviews/requests?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`, [locationId, preview]);

  const loadRequests = useCallback(async () => {
    if (!locationId) return;
    const identity = generation.current;
    try {
      const response = await fetch(requestsEndpoint, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<ReviewRequestsResponse>(response, "Review request settings could not be loaded");
      if (identity !== generation.current) return;
      if (!parsed.ok || !parsed.data.settings) return;
      setRequestData(parsed.data);
      setReviewUrlDraft(parsed.data.settings.review_url || "");
      setSmsTemplateDraft(parsed.data.settings.sms_template || DEFAULT_REVIEW_REQUEST_SETTINGS.sms_template);
      setEmailSubjectDraft(parsed.data.settings.email_subject || DEFAULT_REVIEW_REQUEST_SETTINGS.email_subject);
      setEmailTemplateDraft(parsed.data.settings.email_template || DEFAULT_REVIEW_REQUEST_SETTINGS.email_template);
    } catch {
      // Keep Get More Reviews non-blocking if settings endpoint is unavailable.
    }
  }, [locationId, requestsEndpoint]);

  const reload = useCallback(async (pageKey?: string) => {
    if (!locationId) return;
    const identity = generation.current;
    const request = ++sequence.current;
    setLoading(true);
    setLoadError("");
    try {
      const url = `${endpoint}${pageKey ? `&page_key=${encodeURIComponent(pageKey)}` : ""}`;
      const response = await fetch(url, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<ReviewsStatus & ErrorPayload>(response, "Reviews could not be loaded");
      if (identity !== generation.current || request !== sequence.current) return;
      if (!parsed.ok) throw new Error(parsed.error || `Reviews could not be loaded (HTTP ${response.status}).`);
      const payload = parsed.data;
      setData(payload);
      setUncertainOperation(["attempting","unknown","conflict"].includes(payload.operation?.status || ""));
      setSelectedAccount(payload.mapping?.account || "");
    } catch (error) {
      if (identity === generation.current && request === sequence.current) setLoadError(error instanceof Error ? error.message : "Reviews could not be loaded.");
    } finally {
      if (identity === generation.current && request === sequence.current) setLoading(false);
    }
  }, [endpoint, locationId]);

  useEffect(() => {
    generation.current++;
    setData(null); setLoading(true); setLoadError(""); setActionError(""); setNotice(""); setBusy(false);
    setRequestData(null); setRequestError(""); setRequestNotice(""); setRequestModalOpen(false);
    setReviewUrlDraft(""); setSmsTemplateDraft(DEFAULT_REVIEW_REQUEST_SETTINGS.sms_template);
    setEmailSubjectDraft(DEFAULT_REVIEW_REQUEST_SETTINGS.email_subject); setEmailTemplateDraft(DEFAULT_REVIEW_REQUEST_SETTINGS.email_template);
    setRatingFilter("all"); setReplyFilter("all"); setReplyDraft(null); setReplyText(""); setPublicApproved(false);
    setReviewPreview(null); setSelectedAccount(""); setShowConnectConfirm(false); setConnectApproved(false);
    setShowDisconnectConfirm(false); setDisconnectApproved(false); setMappingConfirm(false); setSelectedLocation("");
    setAcceptConfirm(false); setOperationId(""); setUncertainOperation(false);
    setAutoRefresh(false);
    void reload();
    void loadRequests();
    return () => { generation.current++; };
  }, [reload, loadRequests]);

  useEffect(() => {
    const expiry = Date.parse(data?.content_expires_at || "");
    if (!Number.isFinite(expiry)) return;
    const timer = window.setTimeout(() => {
      setData(current => current ? { ...current, page: undefined, accounts: undefined, locations: undefined } : null);
      setReplyDraft(null); setReviewPreview(null); setReplyText(""); setPublicApproved(false);
      void reload();
    }, Math.max(0, Math.min(2147483647, expiry - Date.now())));
    return () => window.clearTimeout(timer);
  }, [data?.content_expires_at, reload]);
  useEffect(() => {
    if (!reviewPreview) return;
    const timer = window.setTimeout(() => { setReviewPreview(null); setPublicApproved(false); }, 600000);
    return () => window.clearTimeout(timer);
  }, [reviewPreview]);

  const post = async (body: Record<string, unknown>, options?: { redirect?: boolean; success?: string }) => {
    if (!data || busy) return;
    const identity = generation.current;
    setBusy(true); setActionError(""); setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...body, revision: data.revision }),
      });
      const parsed = await readJsonResponse<ReviewsStatus & ErrorPayload & Partial<PreviewResult>>(response, "The action was not completed");
      if (identity !== generation.current) return;
      if (!parsed.ok) {
        if (response.status >= 500) {
          setOperationId(String(body.operation_id || ""));
          setUncertainOperation(true);
          setNotice("The result is not confirmed. Do not repeat this public action. Reconcile its status first.");
        }
        throw new Error(parsed.error || `The action was not completed (HTTP ${response.status}).`);
      }
      const result = parsed.data;
      if (options?.redirect) {
        const target = (result as ReviewsStatus).authorization_url;
        let parsed: URL | null = null;
        try { parsed = new URL(target || ""); } catch { /* Ignore malformed redirect. */ }
        if (!parsed || parsed.protocol !== "https:" || parsed.hostname !== "accounts.google.com") {
          throw new Error("Google authorization did not return a trusted sign-in address. No redirect was made.");
        }
        window.location.assign(parsed.toString());
        return;
      }
      setData(result as ReviewsStatus);
      if (body.action === "reconcile") setUncertainOperation(false);
      if ("preview" in result && result.preview) {
        setReviewPreview(result.preview);
        setPublicApproved(false);
        return;
      }
      if (options?.success) setNotice(options.success);
      if (body.action === "reply") {
        setNotice((result as ReviewsStatus).operation?.status === "confirmed"
          ? "Google’s current response matches this public action."
          : "The public outcome needs reconciliation. Do not repeat the action.");
        setReplyDraft(null); setReplyText(""); setReviewPreview(null); setPublicApproved(false); setOperationId("");
      }
      if (body.action === "disconnect" || body.action === "select" || body.action === "accept_provider") {
        setReplyDraft(null); setReviewPreview(null); setPublicApproved(false);
      }
      if (body.action === "disconnect") {
        setShowDisconnectConfirm(false); setDisconnectApproved(false);
      }
      if (body.action === "select") {
        setMappingConfirm(false); setSelectedLocation("");
      }
    } catch (error) {
      if (identity === generation.current) {
        if (body.action === "reply" && body.operation_id) {
          setOperationId(String(body.operation_id));
          setUncertainOperation(true);
          setNotice("The public action could not be confirmed. Do not repeat it. Reconcile provider status first.");
        }
        setActionError(error instanceof Error ? error.message : "The action could not be confirmed.");
        // A failed request can still have changed the durable journal/revision.
        // Refresh only local status; never repeat a provider write.
        void reload();
      }
    } finally {
      if (identity === generation.current) setBusy(false);
    }
  };

  const status = normalized(data?.state);
  const connected = ["connected", "active", "authorized", "mapped"].includes(status);
  const providerConflict = ["conflict", "provider_conflict"].includes(status) || normalized(data?.operation?.status) === "conflict";
  const conflict = uncertainOperation || ["conflict", "provider_conflict", "needs_reconciliation"].includes(status) ||
    ["conflict", "unknown", "uncertain", "pending", "attempting"].includes(normalized(data?.operation?.status));
  const visibleReviews = useMemo(() => (data?.page?.reviews || []).filter(review =>
    (ratingFilter === "all" || ratingValue(review.starRating) === Number(ratingFilter)) &&
    (replyFilter === "all" || (replyFilter === "replied" ? !!review.reviewReply : !review.reviewReply))
  ), [data?.page?.reviews, ratingFilter, replyFilter]);
  const managersOnly = data?.can_manage === true;
  const canReply = data?.can_reply === true;
  const blockers = data?.readiness?.blockers || [];
  const projectReady = data?.readiness?.project === true;
  const oauthReady = data?.readiness?.oauth === true;
  const ownershipReady = ["connected", "authorized"].includes(status);
  const verifiedReady = data?.readiness?.public_replies === true;
  const hasLocationMapping = !!data?.mapping?.account && !!data.mapping.location;
  useEffect(() => {
    if (!autoRefresh || !connected || !hasLocationMapping || conflict || busy || data?.page_key !== "first") return;
    // Opt-in read-only background refresh for the visible signed-in page.
    // The same server location checks, lease, cooldown and backoff still apply.
    const timer = visiblePoll(() => {
      if (document.visibilityState !== "visible" || replyDraft || reviewPreview) return;
      if (Date.parse(data?.next_refresh_at || "") > Date.now()) return;
      if (Date.parse(data?.observed_at || "") > Date.now() - 300000) return;
      void post({ action: "sync" });
    }, 60000);
    return () => timer();
  }, [autoRefresh, connected, hasLocationMapping, conflict, busy, data?.revision, replyDraft, reviewPreview]);

  const startReply = (review: GoogleReview, kind: "put" | "delete") => {
    setReplyDraft({ review, kind, comment: kind === "put" ? (review.reviewReply?.comment || "") : "" });
    setReplyText(kind === "put" ? (review.reviewReply?.comment || "") : "");
    setReviewPreview(null); setPublicApproved(false); setActionError(""); setNotice("");
  };
  const prepareReply = () => {
    if (!replyDraft || !canReply || busy) return;
    if (replyDraft.kind === "put" && !replyText.trim()) {
      setActionError("Write a reply before requesting a preview. The public response cannot be blank.");
      return;
    }
    void post({ action: "preview", review_id: replyDraft.review.reviewId, kind: replyDraft.kind, ...(replyDraft.kind === "put" ? { comment: replyText } : {}) });
  };
  const publishReply = () => {
    if (!reviewPreview || !publicApproved || !replyDraft || !canReply) return;
    const id = operationId || crypto.randomUUID();
    setOperationId(id);
    void post({
      action: "reply", review_id: reviewPreview.review.reviewId, kind: reviewPreview.kind,
      comment: reviewPreview.comment, baseline: reviewPreview.baseline, operation_id: id, confirm_public: true,
    }, { success: "Google accepted the public response action. Refresh status to confirm the latest provider state." });
  };
  const openAccounts = () => { void post({ action: "accounts" }); };
  const openLocations = (account: string, pageToken?: string) => {
    setSelectedAccount(account);
    void post({ action: "locations", account, ...(pageToken ? { page_token: pageToken } : {}) });
  };

  const canManageRequests = requestData?.can_manage ?? managersOnly;

  const saveRequestSettings = async () => {
    if (requestSaving || !canManageRequests) return;
    setRequestSaving(true);
    setRequestError("");
    setRequestNotice("");
    try {
      const response = await fetch(requestsEndpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "save_settings",
          ...(requestData ? { revision: requestData.revision } : {}),
          review_url: reviewUrlDraft.trim(),
          sms_template: smsTemplateDraft,
          email_subject: emailSubjectDraft,
          email_template: emailTemplateDraft,
        }),
      });
      const parsed = await readJsonResponse<ReviewRequestsResponse>(response, "Review link and templates could not be saved");
      if (!parsed.ok) throw new Error(parsed.error);
      setRequestData(parsed.data);
      setReviewUrlDraft(parsed.data.settings.review_url);
      setSmsTemplateDraft(parsed.data.settings.sms_template);
      setEmailSubjectDraft(parsed.data.settings.email_subject);
      setEmailTemplateDraft(parsed.data.settings.email_template);
      setRequestNotice("Google review link and request templates saved.");
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : "Could not save review link and templates.");
    } finally {
      setRequestSaving(false);
    }
  };

  const copyReviewLink = async () => {
    if (!reviewUrlDraft.trim()) return;
    try {
      await navigator.clipboard.writeText(reviewUrlDraft.trim());
      setRequestNotice("Google review link copied to clipboard.");
    } catch {
      setRequestNotice(`Google review link: ${reviewUrlDraft.trim()}`);
    }
  };

  if (loading && !data && !loadError) return <section className="crm-reviews" aria-label="Google reviews"><div className="crv-skeleton"><i /><i /><i /></div></section>;

  return <section className="crm-reviews" aria-labelledby="crv-title">
    <header className="crv-header">
      <div className="crv-heading-mark" aria-hidden="true"><MessageSquareText size={20} /></div>
      <div className="crv-heading-copy"><span className="crv-eyebrow">RELATIONSHIPS · GOOGLE</span><h1 id="crv-title">Reviews</h1><p>Read parent feedback, respond publicly, and send Google review requests.</p></div>
      <div className="crv-header-actions">
        {data?.synthetic && <span className="crv-synthetic"><span /> Synthetic preview</span>}
        <button className="crv-button primary" type="button" onClick={() => setRequestModalOpen(true)}><Send size={14} /> Send review request</button>
        <button className="crv-button quiet" type="button" disabled={loading || busy} onClick={() => { void reload(data?.page_key); void loadRequests(); }}><RefreshCw size={15} /> Refresh</button>
      </div>
    </header>
    {preview && <div className="crv-preview-note"><ShieldCheck size={17} /><span><strong>Isolated preview environment.</strong> Synthetic acceptance is not real Google OAuth or public-posting verification. Only explicitly marked fixture records are synthetic.</span></div>}
    {loadError && <div className="crv-alert" role="alert"><AlertTriangle size={17} /><span>{loadError}</span><button className="crv-button quiet" type="button" onClick={() => void reload()}>Retry</button></div>}
    {actionError && <div className="crv-alert" role="alert"><AlertTriangle size={17} /><span>{actionError}</span></div>}
    {notice && <div className="crv-notice" role="status"><Check size={16} /><span>{notice}</span></div>}
    {data && <>
      <div className="crv-statusbar">
        <div className={`crv-state-indicator ${connected ? "is-connected" : conflict ? "is-warning" : ""}`}><span />{conflict ? "Needs reconciliation" : connected ? "Connected" : "Not connected"}</div>
        <span className="crv-status-divider" />
        <span><Clock3 size={14} /> Cache observed {dateLabel(data.observed_at)}</span>
        <span><RefreshCw size={14} /> Last successful sync {dateLabel(data.last_successful_sync)}</span>
        {data.next_refresh_at && <span>Next refresh {dateLabel(data.next_refresh_at)}</span>}
        {data.error && <span className="crv-inline-error"><AlertTriangle size={14} />{data.error}</span>}
      </div>

      {data.readiness && <section className="crv-readiness" aria-label="Connection readiness">
        <div className="crv-section-top"><div><span className="crv-eyebrow">CONNECTION CHECKS</span><h2>Readiness</h2></div><span className={`crv-readiness-tag ${blockers.length ? "blocked" : "ready"}`}>{blockers.length ? `${blockers.length} blocker${blockers.length === 1 ? "" : "s"}` : "Checks clear"}</span></div>
        <div className="crv-check-grid">
          <ReadinessItem label="Clubhouse project quota" ready={projectReady} detail={projectReady ? "Project access is available." : "Google Business Profile project quota or API access is not ready. Clubhouse support must resolve this."} />
          <ReadinessItem label="Clubhouse OAuth configuration" ready={oauthReady} detail={oauthReady ? "Platform OAuth is configured." : "Clubhouse’s Google OAuth setup is not ready. This is platform configuration, not a facility credential."} />
          <ReadinessItem label="Facility ownership authorization" ready={ownershipReady} detail={ownershipReady ? "Facility authorization is recorded." : "A manager must connect an account that is authorized to manage this facility."} />
          <ReadinessItem label="Google location mapping" ready={hasLocationMapping} detail={hasLocationMapping ? "A manager selected a location returned by the authorized Google account." : "A manager has not confirmed a Google Business Profile location for this facility."} />
          <ReadinessItem label="Public response capability" ready={verifiedReady} detail={verifiedReady ? "Public response readiness is reported by Clubhouse." : "Public response readiness is not confirmed. Replies remain unavailable until checks pass."} />
          <ReadinessItem label="Secure review storage" ready={data.readiness.storage} detail={data.readiness.storage ? "Review cache storage is available." : "Secure facility review storage is not ready."} />
          <ReadinessItem label="Retention policy" ready={data.readiness.retention} detail={data.readiness.retention ? "Review retention checks are ready." : "Review retention requirements are not ready."} />
        </div>
        {blockers.length > 0 && <div className="crv-blockers"><strong>Additional readiness blockers</strong><ul>{blockers.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></div>}
        <p className="crv-separation">Reviews access does not configure notifications. Notification setup is a separate, explicitly approved capability; this interface never changes it.</p>
      </section>}

      {managersOnly && <section className="crv-connect-panel" aria-label="Manager connection controls">
        <div className="crv-section-top"><div><span className="crv-eyebrow">MANAGER CONTROLS</span><h2>Google Business Profile</h2><p>Only a location manager can connect, map, or disconnect this facility.</p></div><span className={`crv-readiness-tag ${connected ? "ready" : "blocked"}`}>{connected ? "Mapped" : "Setup required"}</span></div>
        {!connected && <div className="crv-connect-actions">
          <p>Connect through a reviewed Google sign-in path. Clubhouse does not claim authorization until Google returns a confirmed result.</p>
          {!showConnectConfirm ? <button className="crv-button primary" type="button" disabled={busy || !projectReady || !oauthReady} onClick={() => { setConnectApproved(false); setShowConnectConfirm(true); }}>Connect Google account</button> :
            <div className="crv-confirm-row"><label><input type="checkbox" checked={connectApproved} onChange={event => setConnectApproved(event.target.checked)} />I am authorized to manage this facility’s Google Business Profile.</label><button className="crv-button primary" type="button" disabled={busy || !projectReady || !oauthReady || !connectApproved} onClick={() => void post({ action: "connect", confirm_authority: true }, { redirect: true })}>{busy ? "Opening Google…" : "Continue to Google"}</button><button className="crv-button quiet" type="button" onClick={() => { setShowConnectConfirm(false); setConnectApproved(false); }}>Cancel</button></div>}
        </div>}
        {(connected || ["authorization_required", "disconnect_pending"].includes(status)) && <div className="crv-mapping-row"><div className="crv-mapping-summary"><span><strong>Account</strong>{data.mapping?.account || "Not available"}</span><ArrowDownRight size={16} /><span><strong>Location</strong>{data.mapping?.location || "Not verified"}</span></div><button className="crv-button quiet" type="button" disabled={busy || !connected || conflict} onClick={() => { setMappingConfirm(false); openAccounts(); }}>Change mapping</button>
          {!showDisconnectConfirm ? <button className="crv-button danger-outline" type="button" disabled={busy} onClick={() => { setDisconnectApproved(false); setShowDisconnectConfirm(true); }}>Disconnect</button> : <div className="crv-confirm-row"><label><input type="checkbox" checked={disconnectApproved} onChange={event => setDisconnectApproved(event.target.checked)} />Disconnect purges this facility’s cached data and revokes Google Business Profile access. Other facilities connected by the same Google account may need to reconnect. Gmail uses a separate project and is not changed.</label><button className="crv-button danger" type="button" disabled={busy || !disconnectApproved} onClick={() => void post({ action: "disconnect", confirm_disconnect: true }, { success: "The dedicated grant was disconnected. Cached review data was purged." })}>Confirm disconnect</button><button className="crv-button quiet" type="button" onClick={() => { setShowDisconnectConfirm(false); setDisconnectApproved(false); }}>Cancel</button></div>}
        </div>}
        <div className="crv-picker-grid">
          <div className="crv-picker"><div className="crv-picker-title"><strong>Google accounts</strong><button className="crv-button quiet small" type="button" disabled={busy} onClick={openAccounts}>Load accounts</button></div>
            {data.accounts?.length ? <>{data.accounts.map(account => <button type="button" className={`crv-picker-item ${selectedAccount === account.name ? "selected" : ""}`} key={account.name} onClick={() => openLocations(account.name)}><span>{account.accountName || account.name}</span><ChevronRight size={15} /></button>)}{data.accounts_next && <button className="crv-button quiet small" type="button" disabled={busy} onClick={() => void post({ action: "accounts", page_token: data.accounts_next })}>More accounts <ChevronDown size={14} /></button>}</> : <p className="crv-muted">Load accounts to select an authorized profile.</p>}
          </div>
          <div className="crv-picker"><div className="crv-picker-title"><strong>Locations</strong>{selectedAccount && <span>{selectedAccount}</span>}</div>
            {data.locations?.length ? <>
              {data.locations.map(location => <div className="crv-location-option" key={location.name}>
                <div><MapPin size={15} /><span><strong>{location.title || location.name}</strong><small>{[...(location.storefrontAddress?.addressLines || []), location.storefrontAddress?.locality, location.storefrontAddress?.postalCode].filter(Boolean).join(", ") || location.name}</small></span></div>
                <button className="crv-button quiet small" type="button" disabled={busy} onClick={() => { setSelectedLocation(location.name); setMappingConfirm(true); }}>Select</button>
                {mappingConfirm && selectedLocation === location.name && <div className="crv-inline-confirm">
                  <p>Confirm this is the facility’s verified Google location.</p>
                  <button className="crv-button primary small" type="button" disabled={busy} onClick={() => void post({ action: "select", account: selectedAccount, location: selectedLocation, confirm_mapping: true }, { success: "Google location mapping saved." })}>Confirm location</button>
                  <button className="crv-button quiet small" type="button" onClick={() => { setMappingConfirm(false); setSelectedLocation(""); }}>Cancel</button>
                </div>}
              </div>)}
              {data.locations_next && <button className="crv-button quiet small" type="button" disabled={busy} onClick={() => openLocations(selectedAccount, data.locations_next)}>More locations <ChevronDown size={14} /></button>}
            </> : <p className="crv-muted">{selectedAccount ? "Choose an account to load its locations." : "Select a Google account first."}</p>}
          </div>
        </div>
      </section>}
      {!managersOnly && <div className="crv-staff-note"><ShieldCheck size={16} /><span>Read-only staff access. Connection and account-mapping controls are available to location managers.</span></div>}

      {conflict && <section className="crv-reconcile" aria-label="Uncertain public operation">
        <div><strong>{providerConflict ? "Provider conflict needs confirmation" : "Public action needs reconciliation"}</strong><p>The provider may have received the last request. Do not repeat it. Read Google’s current state before making a new change.</p></div>
        <button className="crv-button quiet" type="button" disabled={busy || !managersOnly} onClick={() => void post({ action: "reconcile" })}>Reconcile status</button>
        {reviewPreview && <blockquote className="crv-review-text">{reviewPreview.review.reviewReply?.comment ?? "Google currently shows no business response."}</blockquote>}
        {providerConflict && <div className="crv-confirm-row">
          <label><input type="checkbox" checked={acceptConfirm} onChange={event => setAcceptConfirm(event.target.checked)} />I reviewed Google’s current response and accept this state. This will not post anything.</label>
          <button className="crv-button danger" type="button" disabled={busy || !acceptConfirm || !managersOnly || !reviewPreview} onClick={() => void post({ action: "accept_provider", confirm_public: true }, { success: "Provider state accepted. Any new reply requires a new preview and confirmation." })}>Accept provider state</button>
        </div>}
      </section>}

      <section className="crv-reviews-section" aria-labelledby="crv-list-title">
        <div className="crv-section-top crv-list-heading"><div><span className="crv-eyebrow">CURRENT CACHED PAGE</span><h2 id="crv-list-title">Parent reviews <span className="crv-page-count">{data.page?.reviews?.length || 0}</span></h2><p>Filters apply to this page only. Ratings below are the provider’s page summary, not a calculated aggregate.</p></div>
          {hasLocationMapping && <button className="crv-button primary" type="button" disabled={busy || !connected || conflict} onClick={() => void post({ action: "sync", refresh: true }, { success: "Google review page refreshed." })}><RefreshCw size={15} /> Refresh from Google</button>}
        </div>
        <div className="crv-metrics">
          <div className="crv-rating-summary"><div className="crv-rating-number">{data.page?.averageRating ?? "—"}</div><div><div className="crv-stars" aria-label={data.page?.averageRating != null ? `${data.page.averageRating} average rating` : "Rating unavailable"}>{[1,2,3,4,5].map(star => <Star key={star} size={14} fill={data.page?.averageRating != null && star <= data.page.averageRating ? "currentColor" : "none"} />)}</div><small>Google’s observed location rating</small></div></div>
          <div className="crv-review-count"><strong>{data.page?.totalReviewCount ?? "—"}</strong><small>Provider-reported review count</small></div>
          <div className="crv-attribution"><span className="crv-google-mark">Google</span><small>Reviews provided by Google Business Profile</small></div>
        </div>
        <div className="crv-filter-bar">
          <label><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />Refresh first page while open · every 5 minutes</label>
          <label>Rating <select value={ratingFilter} onChange={event => setRatingFilter(event.target.value as RatingFilter)}>{[["all","All ratings"],["5","5 stars"],["4","4 stars"],["3","3 stars"],["2","2 stars"],["1","1 star"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Response <select value={replyFilter} onChange={event => setReplyFilter(event.target.value as ReplyFilter)}>{[["all","All reviews"],["replied","Replied"],["unreplied","Not replied"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <span className="crv-filter-note">Showing {visibleReviews.length} of {data.page?.reviews?.length || 0} reviews on this page</span>
        </div>
        {visibleReviews.length ? <div className="crv-review-list">{visibleReviews.map(review => <ReviewCard key={review.reviewId} review={review} synthetic={data.synthetic} canReply={canReply && connected && !conflict} onReply={kind => startReply(review, kind)} />)}</div> :
          <div className="crv-empty"><div className="crv-empty-icon"><MessageSquareText size={20} /></div><strong>{data.page?.reviews?.length ? "No reviews match these filters" : "No reviews in this cached page"}</strong><p>{data.page?.reviews?.length ? "Adjust the rating or response filter to see another part of this page." : "Reviews appear here after a manager connects and maps a verified Google location, then requests a sync."}</p>{data.page?.reviews?.length ? <button className="crv-button quiet" type="button" onClick={() => { setRatingFilter("all"); setReplyFilter("all"); }}>Clear filters</button> : <CircleHelp size={15} aria-hidden="true" />}</div>}
        {replyDraft && <div className="crv-editor" role="dialog" aria-modal="true" aria-labelledby="crv-editor-title">
          <div className="crv-editor-head"><div><span className="crv-eyebrow">PROVIDER READ · NON-PUBLIC</span><h3 id="crv-editor-title">{replyDraft.kind === "delete" ? "Preview response removal" : replyDraft.review.reviewReply ? "Edit public response" : "Write a public response"}</h3><p>Preview reads the current provider record and shows exactly what would be posted. It does not publish anything.</p></div><button className="crv-icon-button" type="button" aria-label="Close editor" onClick={() => { setReplyDraft(null); setReviewPreview(null); setPublicApproved(false); }}><X size={18} /></button></div>
          {replyDraft.kind === "put" ? <label className="crv-reply-label">Your response<textarea value={replyText} maxLength={4096} onChange={event => { setReplyText(event.target.value); setReviewPreview(null); setPublicApproved(false); }} placeholder="Write a thoughtful, specific response…" /></label> : <div className="crv-delete-note"><AlertTriangle size={16} /><p>This removes only your existing public response. It does not delete the parent’s review. Review deletion is not offered here.</p></div>}
          <div className="crv-editor-actions"><button className="crv-button primary" type="button" disabled={busy || !canReply || (replyDraft.kind === "put" && !replyText.trim())} onClick={prepareReply}>{busy ? "Reading provider…" : "Preview before public action"}</button><button className="crv-button quiet" type="button" disabled={busy} onClick={() => { setReplyDraft(null); setReviewPreview(null); setPublicApproved(false); }}>Cancel</button></div>
          {reviewPreview && <div className="crv-preview-review">
            <div className="crv-preview-alert"><ShieldCheck size={16} /><span>Provider read complete. Compare the exact existing response and intended public change before authorizing.</span></div>
            <div className="crv-preview-columns"><div><span className="crv-eyebrow">EXISTING RESPONSE · EXACT</span><blockquote>{reviewPreview.review.reviewReply?.comment ?? "No existing response"}</blockquote></div><div><span className="crv-eyebrow">INTENDED PUBLIC RESPONSE · EXACT</span><blockquote>{reviewPreview.kind === "delete" ? "Remove the existing response" : reviewPreview.comment}</blockquote></div></div>
            <label className="crv-public-confirm"><input type="checkbox" checked={publicApproved} onChange={event => setPublicApproved(event.target.checked)} />I authorize this specific {reviewPreview.kind === "delete" ? "public response removal" : (replyDraft.review.reviewReply ? "public response edit" : "public response")} for this review. I have checked both exact texts above.</label>
            <button className={reviewPreview.kind === "delete" ? "crv-button danger" : "crv-button primary"} type="button" disabled={busy || !publicApproved || !canReply || conflict} onClick={publishReply}>{busy ? "Sending…" : reviewPreview.kind === "delete" ? "Confirm public response removal" : "Post public response"}</button>
          </div>}
        </div>}
        <div className="crv-pagination"><button className="crv-button quiet" type="button" disabled={loading || busy} onClick={() => void reload("first")}><ChevronLeft size={15} /> First cached page</button>{data.page?.nextPageToken && <button className="crv-button quiet" type="button" disabled={busy || !connected || conflict} onClick={() => void post({ action: "sync", page_token: data.page?.nextPageToken }, { success: "Next provider page loaded into the cache." })}>Next page <ChevronRight size={15} /></button>}</div>
      </section>
    </>}

    <section className="crv-requests-panel" aria-labelledby="crv-get-more-title">
      <div className="crv-section-top">
        <div>
          <span className="crv-eyebrow">GET MORE REVIEWS</span>
          <h2 id="crv-get-more-title">Review link, templates &amp; outreach</h2>
          <p>Save your facility&apos;s Google review link and default SMS/Email templates, then send direct review requests through your connected Twilio or Gmail channel.</p>
        </div>
        <button className="crv-button primary" type="button" onClick={() => setRequestModalOpen(true)}><Send size={14} /> Send review request</button>
      </div>

      {requestError && <div className="crv-alert" role="alert"><AlertTriangle size={16} /><span>{requestError}</span></div>}
      {requestNotice && <div className="crv-notice" role="status"><Check size={16} /><span>{requestNotice}</span></div>}

      <div className="crv-link-row">
        <label className="crv-reply-label">
          Google review link (HTTPS)
          <input
            type="url"
            className="crv-input"
            value={reviewUrlDraft}
            readOnly={!canManageRequests}
            placeholder="https://g.page/r/your-facility/review"
            onChange={e => setReviewUrlDraft(e.target.value)}
          />
        </label>
        {reviewUrlDraft.trim() && (
          <button type="button" className="crv-button quiet" onClick={() => void copyReviewLink()}>
            <Copy size={14} /> Copy link
          </button>
        )}
      </div>

      <div className="crv-requests-grid">
        <label className="crv-reply-label">
          Default SMS review request template
          <textarea
            value={smsTemplateDraft}
            readOnly={!canManageRequests}
            maxLength={1000}
            onChange={e => setSmsTemplateDraft(e.target.value)}
          />
        </label>
        <div>
          <label className="crv-reply-label">
            Default Email subject
            <input
              type="text"
              className="crv-input"
              value={emailSubjectDraft}
              readOnly={!canManageRequests}
              maxLength={200}
              onChange={e => setEmailSubjectDraft(e.target.value)}
            />
          </label>
          <label className="crv-reply-label">
            Default Email review request template
            <textarea
              value={emailTemplateDraft}
              readOnly={!canManageRequests}
              maxLength={3000}
              onChange={e => setEmailTemplateDraft(e.target.value)}
            />
          </label>
        </div>
      </div>

      <p className="crv-template-hint">
        <Link2 size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />
        Available placeholders: <code>{"{{contact_name}}"}</code>, <code>{"{{location_name}}"}</code>, <code>{"{{review_link}}"}</code>. Requests respect STOP (DND) blocks automatically.
      </p>

      {canManageRequests && (
        <div className="crv-editor-actions">
          <button
            type="button"
            className="crv-button primary"
            disabled={requestSaving}
            onClick={() => void saveRequestSettings()}
          >
            <Save size={14} /> {requestSaving ? "Saving…" : "Save link & templates"}
          </button>
        </div>
      )}

      <div className="crv-request-history">
        <h3>Sent review requests ({requestData?.requests?.length || 0})</h3>
        {requestData?.requests?.length ? (
          <div className="crv-table-wrap">
            <table className="crv-request-table">
              <thead>
                <tr>
                  <th>Contact</th>
                  <th>Channel</th>
                  <th>Sent</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {requestData.requests.map(item => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.contact_name}</strong>
                      {item.destination && <small>{item.destination}</small>}
                    </td>
                    <td>
                      <span className={`crv-channel-badge ${item.channel}`}>
                        {item.channel === "email" ? <Mail size={11} /> : <MessageCircle size={11} />}
                        {item.channel}
                      </span>
                    </td>
                    <td>{dateLabel(item.sent_at)}</td>
                    <td>
                      <span className={`crv-status-badge ${item.status}`}>{item.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="crv-muted">No review requests sent yet for this facility. Click Send review request above or request a review directly from Conversations or Contacts.</p>
        )}
      </div>
    </section>

    {requestModalOpen && (
      <CRMReviewRequestModal
        locationId={locationId}
        locationName={locationName}
        preview={preview}
        initialData={requestData}
        onClose={() => setRequestModalOpen(false)}
        onSent={updated => {
          setRequestData(updated);
          setRequestNotice(`Review request sent to ${updated.record?.contact_name || "contact"}.`);
        }}
      />
    )}
  </section>;
}

function ReadinessItem({ label, ready, detail }: { label: string; ready: boolean; detail: string }) {
  return <div className={`crv-check-item ${ready ? "ready" : "blocked"}`}><span className="crv-check-icon">{ready ? <Check size={14} /> : <AlertTriangle size={14} />}</span><span><strong>{label}</strong><small>{detail}</small></span></div>;
}

function ReviewCard({ review, synthetic, canReply, onReply }: { review: GoogleReview; synthetic: boolean; canReply: boolean; onReply: (kind: "put" | "delete") => void }) {
  const reviewer = review.reviewer?.displayName || (review.reviewer?.isAnonymous ? "Anonymous reviewer" : "Google reviewer");
  const photo = safePhoto(review.reviewer?.profilePhotoUrl);
  const stars = ratingValue(review.starRating);
  return <article className="crv-review-card">
    <div className="crv-review-top"><div className="crv-reviewer">{photo ? <img src={photo} alt="" referrerPolicy="no-referrer" /> : <span className="crv-avatar" aria-hidden="true">{review.reviewer?.isAnonymous ? "A" : reviewer.slice(0,1).toUpperCase()}</span>}<span><strong>{reviewer}</strong><small>Reviewed {dateLabel(review.createTime)}{review.updateTime && review.updateTime !== review.createTime ? ` · Updated ${dateLabel(review.updateTime)}` : ""}</small></span></div><div className="crv-review-rating"><span className="crv-stars">{[1,2,3,4,5].map(item => <Star key={item} size={14} fill={item <= stars ? "currentColor" : "none"} />)}</span><strong>{stars || "—"}</strong></div></div>
    {synthetic && <span className="crv-review-synthetic">Synthetic preview record</span>}
    {review.comment ? <p className="crv-review-text">{review.comment}</p> : <p className="crv-review-text crv-no-comment">No written comment</p>}
    <div className="crv-response-status"><span className={`crv-response-badge ${review.reviewReply ? "replied" : "unreplied"}`}>{review.reviewReply ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{review.reviewReply ? "Responded" : "No response"}</span>{review.reviewReply && <small>Response updated {dateLabel(review.reviewReply.updateTime)}</small>}</div>
    {review.reviewReply && <div className="crv-existing-response"><span className="crv-response-label">YOUR RESPONSE</span><p>{review.reviewReply.comment}</p></div>}
    <footer className="crv-review-foot"><span>Google review · {review.reviewId}</span>{canReply && <div className="crv-review-actions"><button className="crv-button quiet small" type="button" onClick={() => onReply("put")}>{review.reviewReply ? "Edit response" : "Reply"}</button>{review.reviewReply && <button className="crv-button quiet small" type="button" onClick={() => onReply("delete")}>Remove response</button>}</div>}</footer>
  </article>;
}
