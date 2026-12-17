"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  GitBranch,
  Link2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Unplug,
  UserCheck,
  X,
  Zap,
} from "lucide-react";
import type { LeadFormRouting } from "@/lib/crm/forms-types";
import { computeMetaFormMappingStatus } from "@/lib/crm/meta-lead-ads-mapping";
import {
  META_STANDARD_FIELD_OPTIONS,
  type MetaFieldMapping,
  type MetaLeadAdsSnapshot,
  type MetaLeadForm,
  type MetaTokenPermissionDiagnostics,
} from "@/lib/crm/meta-lead-ads-types";
import { readJsonResponse } from "@/lib/crm/safe-json";
import "./lead-capture.css";

interface Props {
  locationId: string;
  locationName?: string;
  preview?: boolean;
  returnView?: "forms" | "settings" | "owner_settings" | "owner_ad_account";
  initialFormId?: string | null;
  onOpenContact?: (contactId: string) => void;
  onSnapshotLoaded?: (snapshot: MetaLeadAdsSnapshot) => void;
}

type StatusFilter = "all" | "connected" | "not_connected";

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "Never";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ts));
}

function confidenceStyle(confidence: MetaFieldMapping["confidence"]) {
  if (confidence === "auto") {
    return {
      label: "Auto-matched",
      background: "rgba(168,198,127,0.16)",
      color: "var(--lcs-success)",
    };
  }
  if (confidence === "manual") {
    return {
      label: "Mapped",
      background: "rgba(241,229,173,0.14)",
      color: "var(--lcs-accent)",
    };
  }
  return {
    label: "Review",
    background: "rgba(240,184,108,0.18)",
    color: "var(--lcs-warn)",
  };
}

function logStatusStyle(status: string) {
  switch (status) {
    case "committed":
    case "replayed":
      return { bg: "rgba(168,198,127,0.16)", color: "var(--lcs-success)" };
    case "test":
    case "duplicate":
      return { bg: "rgba(142,197,252,0.16)", color: "var(--lcs-info)" };
    case "paused":
    case "unmapped":
      return { bg: "rgba(240,184,108,0.18)", color: "var(--lcs-warn)" };
    default:
      return { bg: "rgba(248,113,113,0.18)", color: "var(--lcs-danger)" };
  }
}

export default function CRMFacebookLeadAds({
  locationId,
  locationName,
  preview = false,
  returnView = "forms",
  initialFormId = null,
  onOpenContact,
  onSnapshotLoaded,
}: Props) {
  const [snapshot, setSnapshot] = useState<MetaLeadAdsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [permissionDiagnostics, setPermissionDiagnostics] =
    useState<MetaTokenPermissionDiagnostics | null>(null);

  // Page selection & table filtering
  const [selectedPageId, setSelectedPageId] = useState("");
  const [tablePageFilter, setTablePageFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [previewFormId, setPreviewFormId] = useState<string>(initialFormId || "");

  // Map Fields Modal state
  const [modalFormId, setModalFormId] = useState<string | null>(null);
  const [draftMappings, setDraftMappings] = useState<MetaFieldMapping[]>([]);
  const [draftRouting, setDraftRouting] = useState<LeadFormRouting>({
    stage_name: "New inquiry",
    tag_names: ["fb-lead"],
    source_label: "Facebook Lead Ad",
    program_default: "Evaluation",
  });
  const [activateOnSave, setActivateOnSave] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [dirty, setDirty] = useState(false);

  // Auxiliary UI toggles
  const [showChecklist, setShowChecklist] = useState(false);
  const [showTokenConnect, setShowTokenConnect] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const endpoint = useMemo(() => {
    const q = new URLSearchParams({ location_id: locationId });
    if (preview) q.set("preview", "1");
    return `/api/crm/meta-lead-ads?${q.toString()}`;
  }, [locationId, preview]);

  const applySnapshot = useCallback(
    (next: MetaLeadAdsSnapshot) => {
      setSnapshot(next);
      onSnapshotLoaded?.(next);
      if (next.connection?.page_id) {
        setSelectedPageId(next.connection.page_id);
      } else if (next.connection?.available_pages?.[0]?.id) {
        setSelectedPageId((curr) => curr || next.connection!.available_pages[0].id);
      }
      setPreviewFormId((curr) => {
        if (curr && next.forms.some((f) => f.id === curr)) return curr;
        if (initialFormId && next.forms.some((f) => f.id === initialFormId)) return initialFormId;
        const withSample = next.forms.find((f) => f.sample_payload);
        return withSample?.id || next.forms[0]?.id || "";
      });
    },
    [initialFormId, onSnapshotLoaded]
  );

  const load = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(endpoint, { credentials: "include", cache: "no-store" });
      const parsed = await readJsonResponse<{ data?: MetaLeadAdsSnapshot; error?: string }>(
        res,
        "Could not load Facebook Lead Ads"
      );
      if (!parsed.ok || !parsed.data?.data) {
        throw new Error(parsed.error || parsed.data?.error || "Could not load Facebook Lead Ads.");
      }
      applySnapshot(parsed.data.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Facebook Lead Ads.");
    } finally {
      setLoading(false);
    }
  }, [endpoint, locationId, applySnapshot]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const metaStatus = params.get("meta");
    const metaErr = params.get("meta_error");
    if (metaStatus === "connected") {
      setNotice("Facebook account connected. Select your facility's Facebook Page below to load its Lead Forms.");
    } else if (metaStatus === "cancelled") {
      setError("Facebook authorization was cancelled.");
    } else if (metaStatus === "error" || metaErr) {
      setError(metaErr || "Facebook connection did not complete.");
    }
  }, []);

  const modalForm: MetaLeadForm | null = useMemo(() => {
    if (!modalFormId || !snapshot?.forms?.length) return null;
    return snapshot.forms.find((f) => f.id === modalFormId) || null;
  }, [snapshot, modalFormId]);

  const openMapFieldsModal = useCallback((form: MetaLeadForm) => {
    setModalFormId(form.id);
    setPreviewFormId(form.id);
    setDraftMappings(form.field_mappings || []);
    setDraftRouting(
      form.routing || {
        stage_name: "New inquiry",
        tag_names: ["fb-lead"],
        source_label: `Facebook Lead Ad · ${form.name}`,
        program_default: "Evaluation",
      }
    );
    setActivateOnSave(!form.active);
    setTagInput("");
    setDirty(false);
  }, []);

  const closeMapFieldsModal = useCallback(() => {
    setModalFormId(null);
    setDirty(false);
  }, []);

  useEffect(() => {
    if (!modalFormId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMapFieldsModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalFormId, closeMapFieldsModal]);

  const runAction = async (
    actionKey: string,
    payload: Record<string, unknown>,
    successMessage?: string
  ): Promise<boolean> => {
    setBusy(actionKey);
    setError("");
    setNotice("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, ...payload }),
      });
      const parsed = await readJsonResponse<{
        data?: MetaLeadAdsSnapshot;
        authorization_url?: string;
        synced_count?: number;
        auto_synced?: boolean;
        sync_error?: string;
        permission_diagnostics?: MetaTokenPermissionDiagnostics | null;
        test_result?: { contact_id?: string; dedupe_action?: string };
        replay_status?: string;
        error?: string;
      }>(res, "Action failed");
      if (!parsed.ok || parsed.data?.error) {
        throw new Error(parsed.error || parsed.data?.error || "Facebook Lead Ads action failed.");
      }
      if (parsed.data.permission_diagnostics !== undefined) {
        setPermissionDiagnostics(parsed.data.permission_diagnostics);
      }
      if (parsed.data.data) {
        applySnapshot(parsed.data.data);
      }
      if (parsed.data.authorization_url) {
        window.location.assign(parsed.data.authorization_url);
        return true;
      }
      if (actionKey === "select_page") {
        if (parsed.data.sync_error) {
          setError(`Page selected, but forms could not be synced: ${parsed.data.sync_error}`);
        } else {
          const count = parsed.data.synced_count ?? 0;
          setNotice(
            `Page connected and synced ${count} Lead Ad form${count === 1 ? "" : "s"} from Facebook.`
          );
        }
      } else if (successMessage) {
        setNotice(successMessage);
      } else if (actionKey === "refresh_forms") {
        const count = parsed.data.synced_count ?? 0;
        setNotice(`Synced ${count} Lead Ad form${count === 1 ? "" : "s"} from Facebook.`);
      } else if (actionKey === "send_test_lead") {
        setNotice(
          `Test lead committed (${parsed.data.test_result?.dedupe_action || "created"}). Check Latest Lead Preview and Activity Log.`
        );
      } else if (actionKey === "replay_webhook") {
        setNotice(`Webhook replay completed with status: ${parsed.data.replay_status || "replayed"}.`);
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Facebook Lead Ads action failed.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const copyValue = (key: string, value: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const updateMappingTarget = (fbKey: string, encodedTarget: string) => {
    setDraftMappings((prev) =>
      prev.map((m) => {
        if (m.fb_key !== fbKey) return m;
        if (encodedTarget === "ignore:") {
          return {
            ...m,
            target_kind: "ignore",
            target_key: "",
            custom_definition_id: null,
            confidence: "manual",
          };
        }
        if (encodedTarget.startsWith("standard:")) {
          return {
            ...m,
            target_kind: "standard",
            target_key: encodedTarget.slice("standard:".length),
            custom_definition_id: null,
            confidence: "manual",
          };
        }
        if (encodedTarget.startsWith("custom:")) {
          const defId = encodedTarget.slice("custom:".length);
          const def = snapshot?.custom_definitions.find((d) => d.id === defId);
          return {
            ...m,
            target_kind: "custom",
            target_key: def?.key || defId,
            custom_definition_id: defId,
            confidence: "manual",
          };
        }
        return m;
      })
    );
    setDirty(true);
  };

  const addTag = () => {
    const clean = tagInput.trim();
    if (!clean) return;
    if (!draftRouting.tag_names.includes(clean)) {
      setDraftRouting((prev) => ({ ...prev, tag_names: [...prev.tag_names, clean] }));
      setDirty(true);
    }
    setTagInput("");
  };

  const removeTag = (tag: string) => {
    setDraftRouting((prev) => ({
      ...prev,
      tag_names: prev.tag_names.filter((t) => t !== tag),
    }));
    setDirty(true);
  };

  const conn = snapshot?.connection || null;
  const canManage = snapshot?.manage === true;
  const isConnectedPage = Boolean(
    conn?.page_id && (conn.state === "page_selected" || conn.state === "subscribed")
  );
  const isSubscribed = Boolean(conn?.webhook_subscribed && conn.state === "subscribed");

  const pageNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of conn?.available_pages || []) {
      map.set(p.id, p.name);
    }
    if (conn?.page_id && conn?.page_name) {
      map.set(conn.page_id, conn.page_name);
    }
    return map;
  }, [conn]);

  const forms = snapshot?.forms || [];
  const connectedFormsCount = useMemo(() => forms.filter((f) => f.active).length, [forms]);
  const notConnectedFormsCount = forms.length - connectedFormsCount;

  const formPageOptions = useMemo(() => {
    const ids = new Set<string>();
    if (conn?.page_id) ids.add(conn.page_id);
    for (const f of forms) ids.add(f.page_id);
    return [...ids].map((id) => ({ id, name: pageNameById.get(id) || `Page ${id}` }));
  }, [conn?.page_id, forms, pageNameById]);

  const filteredForms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return forms.filter((form) => {
      if (tablePageFilter !== "all" && form.page_id !== tablePageFilter) return false;
      if (statusFilter === "connected" && !form.active) return false;
      if (statusFilter === "not_connected" && form.active) return false;
      if (!q) return true;
      const pageName = (pageNameById.get(form.page_id) || form.page_id).toLowerCase();
      return (
        form.name.toLowerCase().includes(q) ||
        form.meta_form_id.toLowerCase().includes(q) ||
        pageName.includes(q)
      );
    });
  }, [forms, tablePageFilter, statusFilter, searchQuery, pageNameById]);

  const previewForm: MetaLeadForm | null = useMemo(() => {
    if (!forms.length) return null;
    return forms.find((f) => f.id === previewFormId) || forms[0] || null;
  }, [forms, previewFormId]);

  const draftSummary = useMemo(
    () => computeMetaFormMappingStatus(modalForm?.questions || [], draftMappings),
    [modalForm?.questions, draftMappings]
  );

  const stagesForPipeline = useMemo(() => {
    if (!snapshot) return [];
    if (!draftRouting.pipeline_id) return snapshot.stages;
    return snapshot.stages.filter((s) => s.pipeline_id === draftRouting.pipeline_id);
  }, [snapshot, draftRouting.pipeline_id]);

  const handlePageSelect = async (nextPageId: string) => {
    setSelectedPageId(nextPageId);
    if (!nextPageId || nextPageId === conn?.page_id) return;
    await runAction("select_page", { action: "select_page", page_id: nextPageId });
  };

  const handleConfirmMapping = async () => {
    if (!modalForm) return;
    const confirmedMappings: MetaFieldMapping[] = draftMappings.map((m) =>
      m.confidence === "review" ? { ...m, confidence: "manual" } : m
    );
    const shouldActivate = activateOnSave && !modalForm.active && draftSummary.status !== "unmapped";
    const ok = await runAction(
      "save_form",
      {
        action: "save_form",
        form_id: modalForm.id,
        field_mappings: confirmedMappings,
        routing: draftRouting,
        ...(shouldActivate ? { active: true } : {}),
      },
      shouldActivate
        ? `Saved mappings and connected "${modalForm.name}" for live Facebook leads.`
        : `Saved field mappings and routing for "${modalForm.name}".`
    );
    if (ok) {
      closeMapFieldsModal();
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="lcs-card" style={{ padding: 20, fontSize: 13, color: "var(--lcs-text-2)" }}>
        Loading Facebook Lead Ads integration...
      </div>
    );
  }

  return (
    <div className="lcs-studio" style={{ gap: 16 }}>
      {error && (
        <div
          role="alert"
          className="lcs-card"
          style={{
            padding: "12px 16px",
            borderColor: "rgba(248, 113, 113, 0.45)",
            color: "var(--lcs-danger)",
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="lcs-card"
          style={{
            padding: "12px 16px",
            borderColor: "rgba(168, 198, 127, 0.45)",
            color: "var(--lcs-success)",
            fontSize: 13,
          }}
        >
          {notice}
        </div>
      )}

      {/* Permission Diagnostics Warning Banner */}
      {((permissionDiagnostics && !permissionDiagnostics.has_all_lead_scopes) ||
        (!error && conn?.last_error)) && (
        <div
          role="alert"
          className="lcs-card"
          style={{
            padding: "12px 16px",
            borderColor: "rgba(240, 184, 108, 0.48)",
            background: "rgba(240, 184, 108, 0.08)",
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            fontSize: 12,
            color: "var(--lcs-warn)",
          }}
        >
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <strong style={{ fontSize: 13 }}>Meta Permission Diagnostics</strong>
            <span style={{ color: "var(--lcs-text)" }}>
              {permissionDiagnostics?.guidance || conn?.last_error}
            </span>
            {permissionDiagnostics && permissionDiagnostics.missing_required.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                {permissionDiagnostics.missing_required.map((scope) => (
                  <span
                    key={scope}
                    className="lcs-pill"
                    style={{
                      background: "rgba(248, 113, 113, 0.16)",
                      color: "var(--lcs-danger)",
                      textTransform: "none",
                      fontFamily: "monospace",
                    }}
                  >
                    Missing: {scope}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Single Glass Facebook Page Connection Card */}
      <section
        className="lcs-card-strong"
        style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 14,
                display: "grid",
                placeItems: "center",
                border: "1px solid var(--lcs-border-strong)",
                background: "rgba(142,197,252,0.12)",
                color: "var(--lcs-info)",
                flexShrink: 0,
              }}
            >
              <Share2 size={22} />
            </div>
            <div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  {conn?.page_name ||
                    `${locationName || snapshot?.location.name || "Facility"} · Facebook Lead Ads`}
                </h2>
                <span
                  className="lcs-pill"
                  style={
                    isSubscribed
                      ? { background: "rgba(168,198,127,0.16)", color: "var(--lcs-success)" }
                      : isConnectedPage
                        ? { background: "rgba(240,184,108,0.18)", color: "var(--lcs-warn)" }
                        : conn?.state === "authorized"
                          ? { background: "rgba(142,197,252,0.16)", color: "var(--lcs-info)" }
                          : { background: "rgba(168,163,160,0.14)", color: "var(--lcs-text-2)" }
                  }
                >
                  {isSubscribed && <CheckCircle2 size={11} />}
                  {isSubscribed
                    ? "Webhook Subscribed"
                    : isConnectedPage
                      ? "Page Selected · Webhook Paused"
                      : conn?.state === "authorized"
                        ? "Account Authorized · Pick Page"
                        : "Not Connected"}
                </span>
              </div>
              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                {isConnectedPage
                  ? `Page ID ${conn?.page_id} · Encrypted location token · Forms synced ${formatRelativeTime(conn?.last_forms_synced_at)} — zero background polling`
                  : "Connect your facility's Facebook Page using the shared Meta Business System User integration, Meta OAuth, or a direct token to map Facebook & Instagram Lead Forms."}
              </p>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="lcs-btn"
              onClick={() => setShowChecklist((v) => !v)}
            >
              <ShieldCheck size={14} />
              {showChecklist ? "Hide Meta Setup" : "Meta App Checklist"}
            </button>

            {canManage && !isConnectedPage && (
              <>
                {snapshot?.setup.system_user_token_configured && (
                  <button
                    type="button"
                    className="lcs-cta"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction(
                        "connect_system_user",
                        { action: "connect_system_user" },
                        "Connected via shared Meta Business integration. Select a Facebook Page below to automatically load its Lead Forms."
                      )
                    }
                  >
                    <Link2 size={14} />
                    {busy === "connect_system_user"
                      ? "Loading Pages..."
                      : "Use Meta Business Integration"}
                  </button>
                )}
                <button
                  type="button"
                  className={snapshot?.setup.system_user_token_configured ? "lcs-btn" : "lcs-cta"}
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction("connect_oauth", {
                      action: "connect_oauth",
                      return_view: returnView,
                    })
                  }
                >
                  <Link2 size={14} />
                  {busy === "connect_oauth" ? "Connecting..." : "Connect Facebook"}
                </button>
                <button
                  type="button"
                  className="lcs-btn"
                  disabled={busy !== null}
                  onClick={() => setShowTokenConnect((v) => !v)}
                >
                  {showTokenConnect ? "Hide Token Connect" : "Connect with Token"}
                </button>
                {preview && (
                  <button
                    type="button"
                    className="lcs-btn lcs-btn-accent"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction(
                        "connect_preview",
                        { action: "connect_preview" },
                        "Staging Facebook account connected. Choose a demo Page below."
                      )
                    }
                  >
                    <Sparkles size={14} />
                    Staging Demo Connect
                  </button>
                )}
              </>
            )}

            {canManage && isConnectedPage && (
              <>
                <button
                  type="button"
                  className="lcs-btn"
                  disabled={busy !== null}
                  onClick={() => void runAction("refresh_forms", { action: "refresh_forms" })}
                >
                  <RefreshCw size={14} className={busy === "refresh_forms" ? "animate-spin" : ""} />
                  {busy === "refresh_forms" ? "Refreshing..." : "Refresh Forms"}
                </button>
                <button
                  type="button"
                  className={isSubscribed ? "lcs-btn" : "lcs-cta"}
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction(
                      isSubscribed ? "unsubscribe_webhook" : "subscribe_webhook",
                      { action: isSubscribed ? "unsubscribe_webhook" : "subscribe_webhook" },
                      isSubscribed
                        ? "Page unsubscribed from real-time leadgen webhooks."
                        : "Page subscribed to real-time Meta leadgen webhooks."
                    )
                  }
                >
                  {isSubscribed ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
                  {isSubscribed ? "Pause Webhook" : "Enable Webhook"}
                </button>
                <button
                  type="button"
                  className="lcs-btn"
                  style={{ color: "var(--lcs-danger)" }}
                  disabled={busy !== null}
                  onClick={() => {
                    setPermissionDiagnostics(null);
                    void runAction(
                      "disconnect",
                      { action: "disconnect" },
                      "Facebook Page disconnected and encrypted tokens cleared."
                    );
                  }}
                >
                  <Unplug size={14} />
                  Disconnect
                </button>
              </>
            )}
          </div>
        </div>

        {/* Manual Token Connect Drawer */}
        {canManage && !isConnectedPage && showTokenConnect && (
          <div
            className="lcs-card"
            style={{
              padding: 14,
              display: "grid",
              gap: 10,
              borderColor: "var(--lcs-border-strong)",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--lcs-text)" }}>
              Connect using a Meta System User Token or Page Access Token
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)", lineHeight: 1.45 }}>
              Use this fallback if Meta OAuth is unavailable. Generate a System User or Page token in
              Meta Business Settings with <code>pages_show_list</code>,{" "}
              <code>pages_read_engagement</code>, <code>leads_retrieval</code>, and{" "}
              <code>pages_manage_metadata</code>.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                type="password"
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Paste Meta Access Token (EAA...)..."
                autoComplete="off"
                className="lcs-input"
                style={{ flex: 1, minWidth: 240 }}
              />
              <button
                type="button"
                className="lcs-cta"
                disabled={busy !== null || manualToken.trim().length < 20}
                onClick={async () => {
                  const tokenToUse = manualToken.trim();
                  const ok = await runAction(
                    "connect_token",
                    { action: "connect_token", access_token: tokenToUse },
                    "Meta token verified. Select your facility's Facebook Page below to load its forms."
                  );
                  if (ok) {
                    setManualToken("");
                    setShowTokenConnect(false);
                  }
                }}
              >
                {busy === "connect_token" ? "Verifying..." : "Verify & Connect Token"}
              </button>
            </div>
          </div>
        )}

        {/* Page Picker Row (auto-syncs forms when a Page is chosen) */}
        {canManage && conn && conn.available_pages.length > 0 && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 10,
              padding: "12px 14px",
              borderRadius: 12,
              border: "1px solid var(--lcs-border)",
              background: "var(--lcs-surface-1)",
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--lcs-text-2)" }}>
              Facility Facebook Page:
            </span>
            <select
              aria-label="Select Facebook Page"
              className="lcs-select"
              style={{ maxWidth: 360 }}
              disabled={busy !== null}
              value={selectedPageId}
              onChange={(e) => void handlePageSelect(e.target.value)}
            >
              <option value="">Choose a Page...</option>
              {conn.available_pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.category ? `(${p.category})` : ""} · {p.id}
                </option>
              ))}
            </select>
            {selectedPageId && selectedPageId !== conn.page_id && (
              <button
                type="button"
                className="lcs-btn lcs-btn-accent"
                disabled={busy !== null}
                onClick={() => void handlePageSelect(selectedPageId)}
              >
                {busy === "select_page" ? "Loading Forms..." : "Select & Load Forms"}
              </button>
            )}
            {busy === "select_page" && (
              <span style={{ fontSize: 12, color: "var(--lcs-accent)" }}>
                Connecting Page &amp; fetching Instant Forms...
              </span>
            )}
            {conn.last_webhook_at && (
              <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--lcs-text-3)" }}>
                Last webhook received {formatRelativeTime(conn.last_webhook_at)}
              </span>
            )}
          </div>
        )}

        {/* Meta Developer App & App Review Setup Checklist */}
        {showChecklist && snapshot?.setup && (
          <div
            style={{
              padding: 14,
              borderRadius: 12,
              border: "1px solid var(--lcs-border)",
              background: "var(--lcs-surface-1)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: "var(--lcs-accent)" }}>
                Meta Developer App &amp; App Review Checklist
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                Use these exact URLs in your Meta Developer App. Clubhouse never subscribes Pages
                automatically without owner action.
              </p>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                gap: 10,
              }}
            >
              {[
                { key: "webhook", label: "Webhook Callback URL", value: snapshot.setup.webhook_url },
                { key: "oauth", label: "OAuth Redirect URI", value: snapshot.setup.oauth_callback_url },
              ].map((item) => (
                <div
                  key={item.key}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    border: "1px solid var(--lcs-border)",
                    background: "var(--lcs-glass-raised)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 4,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{item.label}</span>
                    <button
                      type="button"
                      className="lcs-btn"
                      style={{ padding: "3px 8px", fontSize: 12 }}
                      onClick={() => copyValue(item.key, item.value)}
                    >
                      {copiedKey === item.key ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === item.key ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      fontFamily: "monospace",
                      color: "var(--lcs-text-2)",
                      wordBreak: "break-all",
                    }}
                  >
                    {item.value}
                  </div>
                </div>
              ))}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                gap: 8,
              }}
            >
              {snapshot.setup.checklist.map((item) => (
                <div
                  key={item.key}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    border: "1px solid var(--lcs-border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{item.label}</span>
                    <span
                      className="lcs-pill"
                      style={
                        item.status === "ready"
                          ? { background: "rgba(168,198,127,0.16)", color: "var(--lcs-success)" }
                          : item.status === "verify_in_meta"
                            ? { background: "rgba(142,197,252,0.16)", color: "var(--lcs-info)" }
                            : { background: "rgba(240,184,108,0.18)", color: "var(--lcs-warn)" }
                      }
                    >
                      {item.status === "ready"
                        ? "Ready"
                        : item.status === "verify_in_meta"
                          ? "Meta Review"
                          : "Setup Needed"}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)" }}>
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* GoHighLevel-style Facebook Form Fields Mapping Table */}
      {(isConnectedPage || forms.length > 0) && (
        <section
          className="lcs-card"
          style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14 }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                Facebook Form Fields Mapping
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                Map each Facebook &amp; Instagram Instant Form to Clubhouse CRM fields, then toggle
                Connected to ingest live leads.
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                className="lcs-pill"
                style={{ background: "rgba(168,198,127,0.16)", color: "var(--lcs-success)" }}
              >
                {connectedFormsCount} Connected
              </span>
              <span
                className="lcs-pill"
                style={{ background: "rgba(168,163,160,0.16)", color: "var(--lcs-text-2)" }}
              >
                {notConnectedFormsCount} Not Connected
              </span>
            </div>
          </div>

          {/* Filter & Search Toolbar */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              {formPageOptions.length > 1 && (
                <select
                  aria-label="Filter forms by Facebook Page"
                  className="lcs-select"
                  style={{ width: "auto", minWidth: 180 }}
                  value={tablePageFilter}
                  onChange={(e) => setTablePageFilter(e.target.value)}
                >
                  <option value="all">All Pages ({forms.length})</option>
                  {formPageOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="lcs-tabs" role="tablist" aria-label="Filter by form connection status">
                {(
                  [
                    { id: "all", label: `All (${forms.length})` },
                    { id: "connected", label: `Connected (${connectedFormsCount})` },
                    { id: "not_connected", label: `Not Connected (${notConnectedFormsCount})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === item.id}
                    className={`lcs-tab-btn${statusFilter === item.id ? " active" : ""}`}
                    style={{ padding: "5px 10px" }}
                    onClick={() => setStatusFilter(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 1 320px", minWidth: 220 }}>
              <div style={{ position: "relative", flex: 1 }}>
                <Search
                  size={13}
                  style={{
                    position: "absolute",
                    left: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--lcs-text-3)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  type="search"
                  aria-label="Search Facebook Lead Forms"
                  className="lcs-input"
                  style={{ paddingLeft: 30 }}
                  placeholder="Search form or page name..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
          </div>

          {forms.length === 0 ? (
            <div
              style={{
                padding: 22,
                borderRadius: 12,
                border: "1px dashed var(--lcs-border-strong)",
                textAlign: "center",
                fontSize: 13,
                color: "var(--lcs-text-2)",
              }}
            >
              No Lead Ad forms found for this Page yet. Create an Instant Form in Meta Ads Manager
              or click <strong>Refresh Forms</strong> above.
            </div>
          ) : filteredForms.length === 0 ? (
            <div
              style={{
                padding: 20,
                borderRadius: 12,
                border: "1px dashed var(--lcs-border)",
                textAlign: "center",
                fontSize: 12,
                color: "var(--lcs-text-2)",
              }}
            >
              No forms match your current search or filter.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="lcs-map-table">
                <thead>
                  <tr>
                    <th>Page Name</th>
                    <th>Form Name</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredForms.map((form) => {
                    const summary =
                      form.mapping_summary ||
                      computeMetaFormMappingStatus(form.questions, form.field_mappings);
                    const pageLabel = pageNameById.get(form.page_id) || form.page_id;
                    const needsMapping = summary.status === "unmapped";
                    const needsReview = summary.status === "needs_review";
                    const actionLabel =
                      needsMapping || !form.active ? "Map Fields" : "Edit Fields";

                    return (
                      <tr key={form.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: "var(--lcs-text)" }}>{pageLabel}</div>
                          <div style={{ fontSize: 11, color: "var(--lcs-text-3)", fontFamily: "monospace" }}>
                            {form.page_id}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700, color: "var(--lcs-text)" }}>{form.name}</div>
                          <div style={{ fontSize: 12, color: "var(--lcs-text-3)", marginTop: 2 }}>
                            Form ID {form.meta_form_id} · {summary.mapped_count}/{summary.total_questions}{" "}
                            fields mapped · {form.leads_count} lead{form.leads_count === 1 ? "" : "s"}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            {needsMapping ? (
                              <button
                                type="button"
                                className="lcs-pill"
                                style={{
                                  border: 0,
                                  cursor: "pointer",
                                  background: "rgba(240,184,108,0.18)",
                                  color: "var(--lcs-warn)",
                                }}
                                onClick={() => openMapFieldsModal(form)}
                              >
                                Needs Mapping
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={form.active}
                                  aria-label={`Toggle ${form.name} connection status`}
                                  className="lcs-switch"
                                  disabled={!canManage || busy !== null}
                                  onClick={() =>
                                    void runAction(
                                      `toggle_${form.id}`,
                                      { action: "save_form", form_id: form.id, active: !form.active },
                                      `Form "${form.name}" is now ${!form.active ? "Connected" : "Not Connected"}.`
                                    )
                                  }
                                >
                                  <span className="lcs-switch-thumb" />
                                </button>
                                <span
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: form.active ? "var(--lcs-success)" : "var(--lcs-text-2)",
                                  }}
                                >
                                  {form.active ? "Connected" : "Not Connected"}
                                </span>
                                {needsReview && (
                                  <span
                                    className="lcs-pill"
                                    style={{
                                      background: "rgba(240,184,108,0.16)",
                                      color: "var(--lcs-warn)",
                                    }}
                                  >
                                    Review ({summary.review_count})
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            {canManage && !needsMapping && (
                              <button
                                type="button"
                                className="lcs-btn"
                                style={{ padding: "5px 10px" }}
                                disabled={busy !== null}
                                onClick={() => {
                                  setPreviewFormId(form.id);
                                  void runAction("send_test_lead", {
                                    action: "send_test_lead",
                                    form_id: form.id,
                                  });
                                }}
                                title="Send a synthetic test lead through this form's mapping"
                              >
                                <Zap size={12} />
                                Test
                              </button>
                            )}
                            <button
                              type="button"
                              className={
                                needsMapping || !form.active ? "lcs-btn lcs-btn-accent" : "lcs-btn"
                              }
                              style={{ padding: "5px 11px" }}
                              onClick={() => openMapFieldsModal(form)}
                            >
                              <SlidersHorizontal size={12} />
                              {actionLabel}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Latest Lead Preview & Ads Manager Attribution Chain */}
      {previewForm && (
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: 14,
            alignItems: "start",
          }}
        >
          <div className="lcs-card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <h3
                style={{
                  margin: 0,
                  fontSize: 12,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "var(--lcs-accent)",
                }}
              >
                Latest Lead Preview
              </h3>
              {forms.length > 1 ? (
                <select
                  aria-label="Select form for lead preview"
                  className="lcs-select"
                  style={{ width: "auto", maxWidth: 240, padding: "4px 8px" }}
                  value={previewForm.id}
                  onChange={(e) => setPreviewFormId(e.target.value)}
                >
                  {forms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span style={{ fontSize: 12, color: "var(--lcs-success)" }}>
                  {previewForm.sample_payload?.dedupe_action
                    ? `Deduplicated · ${previewForm.sample_payload.dedupe_action}`
                    : "Run Test to preview"}
                </span>
              )}
            </div>

            {previewForm.sample_payload ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                {Object.entries(previewForm.sample_payload.fields || {}).map(([key, val]) => {
                  const label =
                    previewForm.field_mappings.find((m) => m.fb_key === key)?.fb_label || key;
                  return (
                    <div
                      key={key}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 8,
                        paddingBottom: 5,
                        borderBottom: "1px solid var(--lcs-border)",
                      }}
                    >
                      <span style={{ color: "var(--lcs-text-2)" }}>{label}</span>
                      <span style={{ fontWeight: 600, textAlign: "right" }}>{val}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)" }}>
                No leads received for <strong>{previewForm.name}</strong> yet. Click{" "}
                <strong>Test</strong> in the table above to verify field mapping, tags, and
                deduplication end-to-end.
              </p>
            )}
          </div>

          <div className="lcs-card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <h3
              style={{
                margin: 0,
                fontSize: 12,
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                color: "var(--lcs-info)",
              }}
            >
              Ads Manager Attribution Chain
            </h3>
            <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)" }}>
              Saved automatically on every Facebook lead so Marketing Reports tie leads back to
              campaign spend.
            </p>
            <div
              style={{
                padding: 10,
                borderRadius: 10,
                background: "var(--lcs-surface-1)",
                border: "1px solid var(--lcs-border)",
                fontFamily: "monospace",
                fontSize: 12,
                display: "flex",
                flexDirection: "column",
                gap: 4,
                color: "var(--lcs-text-2)",
              }}
            >
              <div>page_id: {previewForm.page_id}</div>
              <div>form_id: {previewForm.meta_form_id}</div>
              <div>
                campaign:{" "}
                {previewForm.sample_payload?.attribution?.fb_campaign ||
                  previewForm.sample_payload?.attribution?.fb_campaign_id ||
                  "(captured on lead)"}
              </div>
              <div>
                adset:{" "}
                {previewForm.sample_payload?.attribution?.fb_adset ||
                  previewForm.sample_payload?.attribution?.fb_adset_id ||
                  "(captured on lead)"}
              </div>
              <div>
                ad:{" "}
                {previewForm.sample_payload?.attribution?.fb_ad ||
                  previewForm.sample_payload?.attribution?.fb_ad_id ||
                  "(captured on lead)"}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Recent Webhook & Test-Lead Activity Log */}
      <section className="lcs-card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>
              Recent Meta Webhook &amp; Test-Lead Activity ({snapshot?.logs.length || 0})
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
              Unmapped, paused, or failed webhook deliveries are preserved here and can be replayed
              with one click.
            </p>
          </div>
        </div>

        {!snapshot?.logs.length ? (
          <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)" }}>
            No Meta webhook or test-lead events recorded for this facility yet.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr
                  style={{
                    textAlign: "left",
                    color: "var(--lcs-text-3)",
                    borderBottom: "1px solid var(--lcs-border)",
                  }}
                >
                  <th style={{ padding: "8px 6px" }}>When</th>
                  <th style={{ padding: "8px 6px" }}>Status</th>
                  <th style={{ padding: "8px 6px" }}>Leadgen ID</th>
                  <th style={{ padding: "8px 6px" }}>Form / Campaign</th>
                  <th style={{ padding: "8px 6px" }}>Details</th>
                  <th style={{ padding: "8px 6px", textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.logs.map((log) => {
                  const st = logStatusStyle(log.status);
                  const replayable = ["failed", "unmapped", "paused"].includes(log.status);
                  return (
                    <tr key={log.id} style={{ borderBottom: "1px solid var(--lcs-border)" }}>
                      <td style={{ padding: "9px 6px", whiteSpace: "nowrap", color: "var(--lcs-text-2)" }}>
                        {formatRelativeTime(log.created_at)}
                      </td>
                      <td style={{ padding: "9px 6px" }}>
                        <span className="lcs-pill" style={{ background: st.bg, color: st.color }}>
                          {log.status}
                        </span>
                      </td>
                      <td style={{ padding: "9px 6px", fontFamily: "monospace", fontSize: 12 }}>
                        {log.leadgen_id}
                      </td>
                      <td style={{ padding: "9px 6px", color: "var(--lcs-text-2)" }}>
                        <div>{log.meta_form_id || "—"}</div>
                        {(log.campaign_name || log.campaign_id) && (
                          <div style={{ fontSize: 12, color: "var(--lcs-text-3)" }}>
                            {log.campaign_name || log.campaign_id}
                          </div>
                        )}
                      </td>
                      <td
                        style={{
                          padding: "9px 6px",
                          color: log.error_message ? "var(--lcs-warn)" : "var(--lcs-text-2)",
                        }}
                      >
                        {log.error_message ||
                          (log.contact_id ? `Linked to ${log.contact_id}` : "Processed")}
                      </td>
                      <td style={{ padding: "9px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                        {log.contact_id && onOpenContact && (
                          <button
                            type="button"
                            className="lcs-btn"
                            style={{ padding: "4px 9px", fontSize: 12, marginRight: 6 }}
                            onClick={() => onOpenContact(log.contact_id!)}
                          >
                            Contact
                          </button>
                        )}
                        {replayable && canManage && (
                          <button
                            type="button"
                            className="lcs-btn lcs-btn-accent"
                            style={{ padding: "4px 9px", fontSize: 12 }}
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction("replay_webhook", {
                                action: "replay_webhook",
                                log_id: log.id,
                              })
                            }
                          >
                            <RotateCcw size={11} />
                            Replay
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dedicated Map Fields Modal */}
      {modalForm && (
        <div
          className="lcs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="meta-map-fields-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMapFieldsModal();
          }}
        >
          <div className="lcs-modal-card">
            {/* Modal Header */}
            <div
              style={{
                padding: "16px 20px",
                borderBottom: "1px solid var(--lcs-border)",
                display: "flex",
                alignItems: "flex-start",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div>
                <h3 id="meta-map-fields-title" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Map Fields · {modalForm.name}
                </h3>
                <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                  {pageNameById.get(modalForm.page_id) || modalForm.page_id} · Form ID{" "}
                  {modalForm.meta_form_id} · {draftSummary.mapped_count}/{draftSummary.total_questions}{" "}
                  fields mapped
                </p>
              </div>
              <button
                type="button"
                className="lcs-btn"
                style={{ padding: 6 }}
                aria-label="Close Map Fields modal"
                onClick={closeMapFieldsModal}
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div
              style={{
                padding: 20,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 18,
              }}
            >
              {!draftSummary.has_contact_identifier && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(240,184,108,0.4)",
                    background: "rgba(240,184,108,0.1)",
                    color: "var(--lcs-warn)",
                    fontSize: 12,
                  }}
                >
                  Map at least one Contact identifier (Guardian Name, Mobile Phone, or Email) before
                  connecting this form for live leads.
                </div>
              )}

              {/* Form Fields -> CRM Fields */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(160px, 4fr) 28px minmax(200px, 5fr) 92px",
                    gap: 10,
                    padding: "0 12px",
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--lcs-text-3)",
                  }}
                >
                  <span>Form Fields</span>
                  <span />
                  <span>CRM Fields</span>
                  <span style={{ textAlign: "right" }}>Match</span>
                </div>

                {draftMappings.length === 0 ? (
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 10,
                      border: "1px dashed var(--lcs-border)",
                      fontSize: 12,
                      color: "var(--lcs-text-2)",
                      textAlign: "center",
                    }}
                  >
                    This Facebook form has no questions returned by Meta yet.
                  </div>
                ) : (
                  draftMappings.map((m) => {
                    const badge = confidenceStyle(m.confidence);
                    const currentValue =
                      m.target_kind === "standard"
                        ? `standard:${m.target_key}`
                        : m.target_kind === "custom" && m.custom_definition_id
                          ? `custom:${m.custom_definition_id}`
                          : "ignore:";

                    return (
                      <div
                        key={m.fb_key}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "minmax(160px, 4fr) 28px minmax(200px, 5fr) 92px",
                          alignItems: "center",
                          gap: 10,
                          padding: "10px 12px",
                          borderRadius: 11,
                          border: "1px solid var(--lcs-border)",
                          background: "var(--lcs-surface-2)",
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>{m.fb_label}</div>
                          <div
                            style={{
                              fontSize: 11,
                              fontFamily: "monospace",
                              color: "var(--lcs-text-3)",
                              marginTop: 2,
                            }}
                          >
                            {m.fb_key}
                          </div>
                        </div>
                        <div style={{ display: "flex", justifyContent: "center", color: "var(--lcs-accent)" }}>
                          <ArrowRight size={14} />
                        </div>
                        <select
                          aria-label={`Map ${m.fb_label}`}
                          className="lcs-select"
                          disabled={!canManage}
                          value={currentValue}
                          onChange={(e) => updateMappingTarget(m.fb_key, e.target.value)}
                        >
                          <option value="ignore:">— Do not import —</option>
                          <optgroup label="Standard Contact Fields">
                            {META_STANDARD_FIELD_OPTIONS.map((opt) => (
                              <option key={opt.key} value={`standard:${opt.key}`}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                          {(snapshot?.custom_definitions.length || 0) > 0 && (
                            <optgroup label="Location CRM Custom Fields">
                              {snapshot!.custom_definitions.map((def) => (
                                <option key={def.id} value={`custom:${def.id}`}>
                                  Custom Field · {def.label} ({def.type})
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                        <div style={{ textAlign: "right" }}>
                          <span
                            className="lcs-pill"
                            style={{ background: badge.background, color: badge.color }}
                          >
                            {badge.label}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Per-Form Routing & Automation */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  border: "1px solid var(--lcs-border)",
                  background: "var(--lcs-surface-2)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div>
                  <h4
                    style={{
                      margin: 0,
                      fontSize: 13,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <GitBranch size={14} style={{ color: "var(--lcs-accent)" }} />
                    Per-Form Routing &amp; Automation
                  </h4>
                  <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                    Route incoming leads into a pipeline stage, apply tags, assign an owner, or
                    enroll in a workflow.
                  </p>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 10,
                  }}
                >
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 11,
                        fontWeight: 600,
                        marginBottom: 4,
                        color: "var(--lcs-text-2)",
                      }}
                    >
                      Target Pipeline
                    </label>
                    <select
                      className="lcs-select"
                      disabled={!canManage}
                      value={draftRouting.pipeline_id || ""}
                      onChange={(e) => {
                        const nextPipeline = e.target.value || null;
                        const firstStage = snapshot?.stages.find(
                          (s) => s.pipeline_id === nextPipeline
                        );
                        setDraftRouting((prev) => ({
                          ...prev,
                          pipeline_id: nextPipeline,
                          stage_id: firstStage?.id || null,
                          stage_name: firstStage?.name || prev.stage_name || "New inquiry",
                        }));
                        setDirty(true);
                      }}
                    >
                      <option value="">Default CRM Pipeline</option>
                      {(snapshot?.pipelines || []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 11,
                        fontWeight: 600,
                        marginBottom: 4,
                        color: "var(--lcs-text-2)",
                      }}
                    >
                      Target Stage
                    </label>
                    <select
                      className="lcs-select"
                      disabled={!canManage}
                      value={draftRouting.stage_id || ""}
                      onChange={(e) => {
                        const stage = stagesForPipeline.find((s) => s.id === e.target.value);
                        setDraftRouting((prev) => ({
                          ...prev,
                          stage_id: stage?.id || null,
                          stage_name: stage?.name || "New inquiry",
                        }));
                        setDirty(true);
                      }}
                    >
                      <option value="">New inquiry (default)</option>
                      {stagesForPipeline.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 11,
                        fontWeight: 600,
                        marginBottom: 4,
                        color: "var(--lcs-text-2)",
                      }}
                    >
                      Default Staff Owner
                    </label>
                    <select
                      className="lcs-select"
                      disabled={!canManage}
                      value={draftRouting.owner_id || ""}
                      onChange={(e) => {
                        setDraftRouting((prev) => ({ ...prev, owner_id: e.target.value || null }));
                        setDirty(true);
                      }}
                    >
                      <option value="">Unassigned (Front Desk)</option>
                      {(snapshot?.owners || []).map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 11,
                        fontWeight: 600,
                        marginBottom: 4,
                        color: "var(--lcs-text-2)",
                      }}
                    >
                      Workflow Trigger
                    </label>
                    <select
                      className="lcs-select"
                      disabled={!canManage}
                      value={draftRouting.workflow_id || ""}
                      onChange={(e) => {
                        setDraftRouting((prev) => ({
                          ...prev,
                          workflow_id: e.target.value || null,
                        }));
                        setDirty(true);
                      }}
                    >
                      <option value="">Auto-emit lead_created event</option>
                      {(snapshot?.workflows || []).map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.status})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Tags editor */}
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11,
                      fontWeight: 600,
                      marginBottom: 6,
                      color: "var(--lcs-text-2)",
                    }}
                  >
                    Auto-Applied Tags
                  </label>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 6,
                      marginBottom: 8,
                    }}
                  >
                    {draftRouting.tag_names.map((tag) => (
                      <span
                        key={tag}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "3px 9px",
                          borderRadius: 8,
                          fontSize: 12,
                          border: "1px solid var(--lcs-border-strong)",
                          background: "var(--lcs-glass-raised)",
                          color: "var(--lcs-accent)",
                        }}
                      >
                        <Tag size={10} />
                        {tag}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => removeTag(tag)}
                            style={{
                              border: 0,
                              background: "transparent",
                              color: "inherit",
                              cursor: "pointer",
                              padding: 0,
                            }}
                            aria-label={`Remove tag ${tag}`}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  {canManage && (
                    <div style={{ display: "flex", gap: 8, maxWidth: 340 }}>
                      <input
                        type="text"
                        className="lcs-input"
                        placeholder="Add tag (e.g. fb-lead, spring-eval)"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addTag();
                          }
                        }}
                      />
                      <button type="button" className="lcs-btn" onClick={addTag}>
                        Add
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: "14px 20px",
                borderTop: "1px solid var(--lcs-border)",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div>
                {canManage && !modalForm.active && (
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 12,
                      color: "var(--lcs-text)",
                      cursor: draftSummary.has_contact_identifier ? "pointer" : "not-allowed",
                      opacity: draftSummary.has_contact_identifier ? 1 : 0.5,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={activateOnSave && draftSummary.has_contact_identifier}
                      disabled={!draftSummary.has_contact_identifier}
                      onChange={(e) => setActivateOnSave(e.target.checked)}
                    />
                    Connect &amp; activate form on save
                  </label>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button type="button" className="lcs-btn" onClick={closeMapFieldsModal}>
                  Close
                </button>
                {canManage && (
                  <button
                    type="button"
                    className="lcs-cta"
                    disabled={busy !== null}
                    onClick={() => void handleConfirmMapping()}
                  >
                    <UserCheck size={14} />
                    {busy === "save_form"
                      ? "Saving..."
                      : dirty || modalForm.mapping_summary?.status === "needs_review" || activateOnSave
                        ? "Confirm & Save"
                        : "Save"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
