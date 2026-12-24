"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Calendar,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  GitBranch,
  Globe,
  GripVertical,
  Inbox,
  Layers,
  Monitor,
  Pause,
  Play,
  Plus,
  QrCode,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  FORM_TEMPLATES,
  STANDARD_FIELD_CATALOG,
  mapCustomTypeToInputType,
  slugifyFormName,
  submissionsToCsv,
  type LeadForm,
  type LeadFormField,
  type LeadFormSurface,
  type LeadFormTemplate,
  type LeadFormsSnapshot,
} from "@/lib/crm/forms-types";
import { META_DYNAMIC_URL_PARAMS } from "@/lib/crm/attribution";
import type { MetaLeadAdsSnapshot } from "@/lib/crm/meta-lead-ads-types";
import { generateQrSvg } from "@/lib/crm/qr-svg";
import { readJsonResponse } from "@/lib/crm/safe-json";
import CRMFacebookLeadAds from "./CRMFacebookLeadAds";
import "./lead-capture.css";

interface CRMLeadCaptureStudioProps {
  locationId: string;
  locationName?: string;
  preview?: boolean;
  onOpenContact?: (contactId: string) => void;
}

type StudioTab = "hub" | "studio" | "facebook" | "submissions";
type PreviewDevice = "desktop" | "mobile";

function mergeFieldsWithCustomDefinitions(
  existingFields: LeadFormField[],
  customDefs: LeadFormsSnapshot["custom_definitions"]
): LeadFormField[] {
  const byTarget = new Map<string, LeadFormField>();
  const byCustomId = new Map<string, LeadFormField>();
  for (const f of existingFields) {
    if (f.kind === "standard") byTarget.set(f.target_key, f);
    if (f.kind === "custom" && f.custom_definition_id) byCustomId.set(f.custom_definition_id, f);
  }

  const ordered: LeadFormField[] = [...existingFields].map((f, idx) => ({
    ...f,
    order: typeof f.order === "number" ? f.order : idx,
  }));

  let nextOrder = ordered.length;
  for (const std of STANDARD_FIELD_CATALOG) {
    if (!byTarget.has(std.target_key)) {
      ordered.push({ ...std, enabled: false, order: nextOrder++ });
    }
  }
  for (const def of customDefs) {
    if (!def.archived && !byCustomId.has(def.id)) {
      ordered.push({
        id: `custom_${def.id}`,
        kind: "custom",
        target_key: def.key,
        custom_definition_id: def.id,
        label: def.label,
        placeholder: def.type === "single_select" ? `Select ${def.label}` : `Enter ${def.label}`,
        type: mapCustomTypeToInputType(def.type),
        required: false,
        half_width: def.type !== "long_text" && def.type !== "multi_select",
        enabled: false,
        order: nextOrder++,
        options: def.options
          .filter((o) => !o.archived)
          .map((o) => ({ id: o.id, label: o.label })),
      });
    }
  }

  return ordered.sort((a, b) => a.order - b.order);
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "No leads yet";
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return "Just now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function CRMLeadCaptureStudio({
  locationId,
  locationName,
  preview = false,
  onOpenContact,
}: CRMLeadCaptureStudioProps) {
  const [tab, setTab] = useState<StudioTab>(() => {
    if (typeof window !== "undefined") {
      const requested = new URLSearchParams(window.location.search).get("tab");
      if (requested === "facebook" || requested === "studio" || requested === "submissions") {
        return requested;
      }
    }
    return "hub";
  });
  const [snapshot, setSnapshot] = useState<LeadFormsSnapshot | null>(null);
  const [metaSnapshot, setMetaSnapshot] = useState<MetaLeadAdsSnapshot | null>(null);
  const [selectedMetaFormId, setSelectedMetaFormId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Template picker modal
  const [templateModalOpen, setTemplateModalOpen] = useState(false);

  // Studio editing state
  const [draft, setDraft] = useState<LeadForm | null>(null);
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("desktop");
  const [expandedFieldId, setExpandedFieldId] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [newTagInput, setNewTagInput] = useState("");

  // Embed & QR modal
  const [embedForm, setEmbedForm] = useState<LeadForm | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Submissions filters
  const [subFormFilter, setSubFormFilter] = useState<string>("all");
  const [subStatusFilter, setSubStatusFilter] = useState<string>("all");
  const [subSearch, setSubSearch] = useState("");

  const loadSnapshot = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}) });
      const res = await fetch(`/api/crm/forms?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const parsed = await readJsonResponse<{ data?: LeadFormsSnapshot; error?: string }>(
        res,
        "Could not load Lead Capture Studio"
      );
      if (!parsed.ok || parsed.data?.error || !parsed.data?.data) {
        throw new Error(parsed.error || parsed.data?.error || "Lead Capture Studio unavailable.");
      }
      setSnapshot(parsed.data.data);
      // Also fetch cached Meta Lead Ads metadata (zero Graph API calls) for Hub cards.
      try {
        const metaRes = await fetch(`/api/crm/meta-lead-ads?${qs.toString()}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const metaParsed = await readJsonResponse<{ data?: MetaLeadAdsSnapshot }>(
          metaRes,
          "Meta Lead Ads unavailable"
        );
        if (metaParsed.ok && metaParsed.data?.data) {
          setMetaSnapshot(metaParsed.data.data);
        }
      } catch {
        // Non-blocking: Website Forms Studio still works even if Meta table isn't initialized yet.
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load Lead Capture Studio.");
    } finally {
      setLoading(false);
    }
  }, [locationId, preview]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const runCommand = useCallback(
    async (command: Record<string, unknown>): Promise<LeadFormsSnapshot | null> => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const qs = new URLSearchParams(preview ? { preview: "1" } : {});
        const res = await fetch(`/api/crm/forms${qs.size ? `?${qs.toString()}` : ""}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ location_id: locationId, command }),
        });
        const parsed = await readJsonResponse<{ data?: LeadFormsSnapshot; error?: string }>(
          res,
          "Could not save form"
        );
        if (!parsed.ok || parsed.data?.error || !parsed.data?.data) {
          throw new Error(parsed.error || parsed.data?.error || "Action failed.");
        }
        setSnapshot(parsed.data.data);
        return parsed.data.data;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Action failed.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [locationId, preview]
  );

  const openFormInStudio = (form: LeadForm) => {
    const mergedFields = mergeFieldsWithCustomDefinitions(
      form.fields || [],
      snapshot?.custom_definitions || []
    );
    setDraft({
      ...form,
      fields: mergedFields,
      styling: { surface: form.styling?.surface || "gold-glass", show_powered_by: form.styling?.show_powered_by ?? true },
      post_submit: {
        mode: form.post_submit?.mode || "thankyou",
        calendar_slug: form.post_submit?.calendar_slug || snapshot?.calendars?.[0]?.slug || "",
        thank_you_title: form.post_submit?.thank_you_title || "Thank You",
        thank_you_message: form.post_submit?.thank_you_message || "Your submission has been received.",
        redirect_url: form.post_submit?.redirect_url || "",
      },
      routing: {
        pipeline_id: form.routing?.pipeline_id ?? snapshot?.pipelines?.[0]?.id ?? null,
        stage_id: form.routing?.stage_id ?? null,
        stage_name: form.routing?.stage_name || "New inquiry",
        tag_names: Array.isArray(form.routing?.tag_names) ? form.routing.tag_names : [],
        owner_id: form.routing?.owner_id ?? null,
        workflow_id: form.routing?.workflow_id ?? null,
        source_label: form.routing?.source_label || form.name,
        program_default: form.routing?.program_default || "Evaluation",
      },
    });
    setExpandedFieldId(null);
    setTab("studio");
  };

  const createFromTemplate = (tpl: LeadFormTemplate) => {
    const suffix = Math.random().toString(36).slice(2, 6);
    const existingSlugs = new Set((snapshot?.forms || []).map((f) => f.slug));
    let slug = tpl.defaults.slug;
    if (existingSlugs.has(slug)) slug = `${slug}-${suffix}`;

    const defaultPipeline = snapshot?.pipelines?.find((p) => p.is_default) || snapshot?.pipelines?.[0];
    const defaultStage = defaultPipeline
      ? snapshot?.stages?.find((s) => s.pipeline_id === defaultPipeline.id)
      : undefined;

    const newDraft: LeadForm = {
      id: "",
      location_id: locationId,
      version: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...tpl.defaults,
      slug,
      fields: mergeFieldsWithCustomDefinitions(
        tpl.defaults.fields,
        snapshot?.custom_definitions || []
      ),
      post_submit: {
        ...tpl.defaults.post_submit,
        calendar_slug: snapshot?.calendars?.[0]?.slug || "",
      },
      routing: {
        ...tpl.defaults.routing,
        pipeline_id: defaultPipeline?.id ?? null,
        stage_id: defaultStage?.id ?? null,
        stage_name: defaultStage?.name || tpl.defaults.routing.stage_name || "New inquiry",
      },
    };
    setDraft(newDraft);
    setTemplateModalOpen(false);
    setTab("studio");
  };

  const saveDraft = async (overrideStatus?: LeadForm["status"]) => {
    if (!draft) return;
    const status = overrideStatus || draft.status;
    const orderedFields = draft.fields.map((f, idx) => ({ ...f, order: idx }));
    const res = await runCommand({
      kind: "save_form",
      ...(draft.id ? { id: draft.id, version: draft.version } : {}),
      name: draft.name.trim() || "Untitled Form",
      slug: slugifyFormName(draft.slug || draft.name),
      status,
      template_key: draft.template_key,
      headline: draft.headline,
      subheadline: draft.subheadline,
      submit_label: draft.submit_label || "Submit",
      fields: orderedFields,
      styling: draft.styling,
      post_submit: draft.post_submit,
      routing: draft.routing,
    });
    if (res) {
      const saved = res.forms.find((f) => f.id === res.saved_form_id) || res.forms[0];
      if (saved) openFormInStudio(saved);
      setNotice(status === "published" ? "Form saved and published live." : "Form changes saved.");
    }
  };

  const moveField = (fromIdx: number, toIdx: number) => {
    if (!draft || toIdx < 0 || toIdx >= draft.fields.length || fromIdx === toIdx) return;
    const next = [...draft.fields];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDraft({ ...draft, fields: next.map((f, idx) => ({ ...f, order: idx })) });
  };

  const updateField = (id: string, patch: Partial<LeadFormField>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      fields: draft.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    });
  };

  const addTag = (tag: string) => {
    if (!draft) return;
    const cleaned = tag.trim().toLowerCase().slice(0, 40);
    if (!cleaned || draft.routing.tag_names.includes(cleaned)) return;
    setDraft({
      ...draft,
      routing: { ...draft.routing, tag_names: [...draft.routing.tag_names, cleaned] },
    });
    setNewTagInput("");
  };

  const removeTag = (tag: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      routing: { ...draft.routing, tag_names: draft.routing.tag_names.filter((t) => t !== tag) },
    });
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setError("Could not copy to clipboard.");
    }
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "https://ih.fittcoaching.ai";

  const embedInfo = useMemo(() => {
    if (!embedForm) return null;
    const qs = preview ? "?preview=1" : "";
    const directUrl = `${origin}/forms/${embedForm.slug}${qs}`;
    const iframeUrl = `${origin}/forms/${embedForm.slug}?embed=1${preview ? "&preview=1" : ""}`;
    const snippet = `<iframe src="${iframeUrl}" data-clubhouse-form="${embedForm.slug}" style="width:100%;border:0;min-height:560px" title="${embedForm.name.replace(/"/g, "&quot;")}" loading="lazy"></iframe>\n<script src="${origin}/embed/auto-resize.js" async></script>`;
    const testVerifyParams = new URLSearchParams({
      ...(preview ? { preview: "1" } : {}),
      test: "1",
      utm_source: "meta",
      utm_medium: "paid_social",
      utm_campaign: "Test_Verification_Campaign",
      utm_term: "Test_Ad_Set",
      utm_content: "Test_Ad",
      fb_campaign_id: "120200000001",
      fb_adset_id: "120200000002",
      fb_ad_id: "120200000003",
    });
    const testVerifyUrl = `${origin}/forms/${embedForm.slug}?${testVerifyParams.toString()}`;
    const qrSvg = generateQrSvg(directUrl, { size: 220 });
    return { directUrl, iframeUrl, snippet, testVerifyUrl, qrSvg };
  }, [embedForm, origin, preview]);

  const downloadQrSvg = () => {
    if (!embedForm || !embedInfo) return;
    const blob = new Blob([embedInfo.qrSvg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${embedForm.slug}-qr.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredSubmissions = useMemo(() => {
    const list = snapshot?.submissions || [];
    const q = subSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (subFormFilter !== "all" && s.form_id !== subFormFilter) return false;
      if (subStatusFilter !== "all" && s.dedupe_action !== subStatusFilter) return false;
      if (!q) return true;
      const hay = [
        s.form_name,
        s.normalized_fields?.adult_name,
        s.normalized_fields?.athlete_name,
        s.normalized_fields?.phone,
        s.normalized_fields?.email,
        s.attribution?.utm_source,
        s.attribution?.utm_campaign,
        ...(s.applied_tags || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [snapshot?.submissions, subFormFilter, subStatusFilter, subSearch]);

  const exportCsv = () => {
    const csv = submissionsToCsv(filteredSubmissions);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lead-submissions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const previewSurface: LeadFormSurface = draft?.styling?.surface || "gold-glass";
  const previewCardStyle =
    previewSurface === "light-site"
      ? { background: "#ffffff", color: "#18181b", borderColor: "rgba(24,24,27,0.14)" }
      : previewSurface === "dark-site"
        ? { background: "#141416", color: "#f4f4f5", borderColor: "rgba(255,255,255,0.14)" }
        : {
            background: "linear-gradient(160deg, rgba(35,33,30,0.94), rgba(20,19,18,0.97))",
            color: "#faf6e8",
            borderColor: "rgba(241,229,173,0.32)",
          };
  const previewInputStyle =
    previewSurface === "light-site"
      ? { background: "#f4f4f5", color: "#18181b", borderColor: "#e4e4e7" }
      : previewSurface === "dark-site"
        ? { background: "#222226", color: "#f4f4f5", borderColor: "#333338" }
        : { background: "rgba(241,229,173,0.06)", color: "#faf6e8", borderColor: "rgba(241,229,173,0.20)" };

  const stagesForSelectedPipeline = useMemo(() => {
    if (!snapshot?.stages) return [];
    if (!draft?.routing?.pipeline_id) return snapshot.stages;
    return snapshot.stages.filter((s) => s.pipeline_id === draft.routing.pipeline_id);
  }, [snapshot?.stages, draft?.routing?.pipeline_id]);

  if (loading && !snapshot) {
    return (
      <div className="lcs-studio">
        <div className="lcs-card" style={{ padding: 28, textAlign: "center", color: "var(--lcs-text-2)" }}>
          Loading Lead Capture Studio…
        </div>
      </div>
    );
  }

  const metrics = snapshot?.metrics || {
    active_sources: 0,
    total_forms: 0,
    leads_30d: 0,
    dedupe_rate: 100,
    booking_conversion_pct: 0,
  };
  const canManage = snapshot?.manage === true;
  const displayLocName = snapshot?.location?.name || locationName || "Facility";

  return (
    <div className="lcs-studio">
      {/* Top Gold Glass Studio Header */}
      <header className="lcs-card lcs-header">
        <div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.14em",
              color: "var(--lcs-text-2)",
            }}
          >
            <span>Clubhouse CRM</span>
            <span>/</span>
            <span style={{ color: "var(--lcs-accent)" }}>Lead Capture Studio</span>
          </div>
          <h1 className="lcs-display" style={{ fontSize: 22, fontWeight: 700, margin: "2px 0 0" }}>
            UNIFIED LEAD INTAKE &amp; FORMS · {displayLocName.toUpperCase()}
          </h1>
        </div>

        <nav className="lcs-tabs" aria-label="Lead Capture Studio tabs">
          {(
            [
              ["hub", "Lead Capture Hub", Layers],
              ["studio", "Website Form Studio", Sliders],
              ["facebook", "Facebook Lead Ads", Share2],
              ["submissions", `Submissions (${snapshot?.submissions?.length || 0})`, Inbox],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === "studio" && !draft) {
                  if (snapshot?.forms?.[0]) openFormInStudio(snapshot.forms[0]);
                  else setTemplateModalOpen(true);
                } else {
                  setTab(id);
                }
              }}
              className={`lcs-tab-btn${tab === id ? " active" : ""}`}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {draft?.id && (
            <button
              type="button"
              className="lcs-btn lcs-btn-accent"
              onClick={() => setEmbedForm(draft)}
            >
              <Code2 size={14} />
              Embed &amp; QR
            </button>
          )}
          {canManage && (
            <button
              type="button"
              className="lcs-cta"
              onClick={() => setTemplateModalOpen(true)}
            >
              <Plus size={14} />
              New Form
            </button>
          )}
        </div>
      </header>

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

      {/* Top Live Telemetry Signal Strip */}
      <section className="lcs-telemetry-grid" aria-label="Lead Capture telemetry">
        {[
          {
            label: "Active Sources",
            value: `${metrics.active_sources} Live`,
            sub: `${metrics.total_forms} website form${metrics.total_forms === 1 ? "" : "s"} configured`,
            accent: "var(--lcs-success)",
            Icon: Activity,
          },
          {
            label: "30d Leads Captured",
            value: String(metrics.leads_30d),
            sub: "Zero dropped · idempotent intake",
            accent: "var(--lcs-accent)",
            Icon: Sparkles,
          },
          {
            label: "Auto-Dedupe Rate",
            value: metrics.leads_30d > 0 ? `${metrics.dedupe_rate}%` : "—",
            sub: "Matched by phone or email into Contacts",
            accent: "var(--lcs-info)",
            Icon: ShieldCheck,
          },
          {
            label: "Booking Conversion",
            value: `${metrics.booking_conversion_pct}%`,
            sub: "Pre-filled /book evaluation handoff",
            accent: "var(--lcs-accent)",
            Icon: Calendar,
          },
        ].map(({ label, value, sub, accent, Icon }) => (
          <div
            key={label}
            className="lcs-card"
            style={{ padding: "14px 16px", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}
          >
            <div>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.09em", color: "var(--lcs-text-2)" }}>
                {label}
              </p>
              <p className="lcs-display" style={{ margin: "4px 0 0", fontSize: 26, fontWeight: 700, lineHeight: 1.1 }}>
                {value}
              </p>
              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--lcs-text-3)" }}>{sub}</p>
            </div>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                display: "grid",
                placeItems: "center",
                background: "var(--lcs-glass-raised)",
                color: accent,
                flexShrink: 0,
              }}
            >
              <Icon size={16} />
            </div>
          </div>
        ))}
      </section>

      {/* TAB 1: LEAD CAPTURE HUB */}
      {tab === "hub" && (
        <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>All Lead Capture Sources</h2>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                Embeddable Website Forms and Facebook Lead Ads share one deduplicated intake pipeline, custom fields, and tags.
              </p>
            </div>
            {!canManage && (
              <span style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                Read-only view · Manager permission required to edit forms
              </span>
            )}
          </div>

          <div className="lcs-sources-grid">
            {(snapshot?.forms || []).map((form) => {
              const leads = form.leads_30d || 0;
              const bookedPct = leads > 0 ? Math.round(((form.booked_30d || 0) / leads) * 100) : 0;
              const live = form.status === "published";
              return (
                <article
                  key={form.id}
                  className="lcs-card-strong"
                  style={{ padding: 18, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                      <div
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 11,
                          display: "grid",
                          placeItems: "center",
                          border: "1px solid var(--lcs-border-strong)",
                          background: "var(--lcs-glass-raised)",
                          color: "var(--lcs-accent)",
                          flexShrink: 0,
                        }}
                      >
                        <Globe size={19} />
                      </div>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span
                            className="lcs-pill"
                            style={{ background: "rgba(241,229,173,0.14)", color: "var(--lcs-accent)" }}
                          >
                            Website Form
                          </span>
                          <span
                            className="lcs-pill"
                            style={{
                              background: live ? "rgba(168,198,127,0.18)" : "rgba(168,163,160,0.16)",
                              color: live ? "var(--lcs-success)" : "var(--lcs-text-2)",
                            }}
                          >
                            {form.status}
                          </span>
                        </div>
                        <h3 style={{ margin: "6px 0 0", fontSize: 15, fontWeight: 700 }}>{form.name}</h3>
                        <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                          Hosted URL: /forms/{form.slug}
                        </p>
                      </div>
                    </div>
                    <span style={{ fontSize: 12, color: "var(--lcs-text-3)", whiteSpace: "nowrap" }}>
                      {formatRelativeTime(form.last_submission_at)}
                    </span>
                  </div>

                  {/* Mini Funnel Metrics */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                      gap: 10,
                      padding: 12,
                      borderRadius: 11,
                      border: "1px solid var(--lcs-border)",
                      background: "var(--lcs-surface-1)",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 12, textTransform: "uppercase", color: "var(--lcs-text-3)" }}>30d Leads</div>
                      <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>{leads}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, textTransform: "uppercase", color: "var(--lcs-text-3)" }}>Booked Eval</div>
                      <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2, color: "var(--lcs-success)" }}>{bookedPct}%</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, textTransform: "uppercase", color: "var(--lcs-text-3)" }}>Pipeline Stage</div>
                      <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {form.routing?.stage_name || "New inquiry"}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {(form.routing?.tag_names || []).map((t) => (
                        <span
                          key={t}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            fontSize: 12,
                            padding: "2px 8px",
                            borderRadius: 6,
                            border: "1px solid var(--lcs-border)",
                            color: "var(--lcs-text-2)",
                          }}
                        >
                          <Tag size={10} />
                          {t}
                        </span>
                      ))}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            className="lcs-btn"
                            disabled={busy}
                            title={live ? "Pause form" : "Publish form live"}
                            onClick={() =>
                              void runCommand({
                                kind: "set_status",
                                id: form.id,
                                status: live ? "paused" : "published",
                              })
                            }
                          >
                            {live ? <Pause size={12} /> : <Play size={12} />}
                            {live ? "Pause" : "Publish"}
                          </button>
                          <button
                            type="button"
                            className="lcs-btn"
                            disabled={busy}
                            title="Duplicate form"
                            onClick={() => void runCommand({ kind: "duplicate_form", id: form.id })}
                          >
                            <Copy size={12} />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="lcs-btn"
                        onClick={() => setEmbedForm(form)}
                      >
                        <QrCode size={12} />
                        Embed / QR
                      </button>
                      <button
                        type="button"
                        className="lcs-btn lcs-btn-accent"
                        onClick={() => openFormInStudio(form)}
                      >
                        Open Studio →
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}

            {/* Facebook Lead Ads live source cards or Connect card */}
            {metaSnapshot?.forms?.length ? (
              metaSnapshot.forms.map((fbForm) => (
                <article
                  key={fbForm.id}
                  className="lcs-card-strong"
                  style={{ padding: 18, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                      <div
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 11,
                          display: "grid",
                          placeItems: "center",
                          border: "1px solid var(--lcs-border-strong)",
                          background: "rgba(142,197,252,0.12)",
                          color: "var(--lcs-info)",
                          flexShrink: 0,
                        }}
                      >
                        <Share2 size={19} />
                      </div>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span
                            className="lcs-pill"
                            style={{ background: "rgba(142,197,252,0.16)", color: "var(--lcs-info)" }}
                          >
                            Facebook Lead Ad
                          </span>
                          <span
                            className="lcs-pill"
                            style={{
                              background: fbForm.active ? "rgba(168,198,127,0.18)" : "rgba(168,163,160,0.16)",
                              color: fbForm.active ? "var(--lcs-success)" : "var(--lcs-text-2)",
                            }}
                          >
                            {fbForm.active ? "Live" : "Paused"}
                          </span>
                        </div>
                        <h3 style={{ margin: "6px 0 0", fontSize: 15, fontWeight: 700 }}>{fbForm.name}</h3>
                        <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                          Page: {metaSnapshot.connection?.page_name || fbForm.page_id} · Form ID {fbForm.meta_form_id}
                        </p>
                      </div>
                    </div>
                    <span style={{ fontSize: 12, color: "var(--lcs-text-3)" }}>
                      {fbForm.leads_count} leads
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {(fbForm.routing?.tag_names || []).slice(0, 3).map((t) => (
                        <span
                          key={t}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            fontSize: 12,
                            padding: "2px 7px",
                            borderRadius: 6,
                            border: "1px solid var(--lcs-border)",
                            color: "var(--lcs-text-2)",
                          }}
                        >
                          <Tag size={10} />
                          {t}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="lcs-btn"
                      style={{ color: "var(--lcs-info)", borderColor: "var(--lcs-border-strong)" }}
                      onClick={() => {
                        setSelectedMetaFormId(fbForm.id);
                        setTab("facebook");
                      }}
                    >
                      Field Mapping →
                    </button>
                  </div>
                </article>
              ))
            ) : (
              <article
                className="lcs-card"
                style={{
                  padding: 18,
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: 14,
                  borderStyle: "dashed",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 11,
                      display: "grid",
                      placeItems: "center",
                      border: "1px solid var(--lcs-border-strong)",
                      background: "rgba(142,197,252,0.12)",
                      color: "var(--lcs-info)",
                      flexShrink: 0,
                    }}
                  >
                    <Share2 size={19} />
                  </div>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span
                        className="lcs-pill"
                        style={{ background: "rgba(142,197,252,0.16)", color: "var(--lcs-info)" }}
                      >
                        Facebook Lead Ads
                      </span>
                      <span
                        className="lcs-pill"
                        style={{
                          background: metaSnapshot?.connection?.webhook_subscribed
                            ? "rgba(168,198,127,0.18)"
                            : "rgba(241,229,173,0.12)",
                          color: metaSnapshot?.connection?.webhook_subscribed
                            ? "var(--lcs-success)"
                            : "var(--lcs-text-2)",
                        }}
                      >
                        {metaSnapshot?.connection?.webhook_subscribed
                          ? "Webhook Connected"
                          : metaSnapshot?.connection?.page_name
                            ? "Page Selected"
                            : "Ready to Connect"}
                      </span>
                    </div>
                    <h3 style={{ margin: "6px 0 0", fontSize: 15, fontWeight: 700 }}>
                      Meta Instant Forms &amp; Ads Manager Attribution
                    </h3>
                    <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--lcs-text-2)", lineHeight: 1.5 }}>
                      Connect your facility&apos;s Facebook Page via Meta OAuth to map Lead Ad questions into Clubhouse Contacts, Custom Fields, Tags, and Pipelines.
                    </p>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, color: "var(--lcs-text-3)" }}>
                  <span>Unified deduplication &amp; Ads Manager attribution</span>
                  <button
                    type="button"
                    className="lcs-btn lcs-btn-accent"
                    onClick={() => setTab("facebook")}
                  >
                    Open Facebook Lead Ads →
                  </button>
                </div>
              </article>
            )}
          </div>

          {(snapshot?.forms?.length || 0) === 0 && (
            <div className="lcs-card-strong" style={{ padding: 28, textAlign: "center" }}>
              <h3 className="lcs-display" style={{ margin: 0, fontSize: 20 }}>
                LAUNCH YOUR FIRST EMBEDDABLE FORM
              </h3>
              <p style={{ margin: "6px auto 16px", maxWidth: 460, fontSize: 13, color: "var(--lcs-text-2)" }}>
                Start from a facility template like Free HitTrax Evaluation or Camp Waitlist, customize with your CRM Custom Fields, and drop it onto WordPress, Webflow, Wix, or Squarespace.
              </p>
              {canManage && (
                <button type="button" className="lcs-cta" onClick={() => setTemplateModalOpen(true)}>
                  <Plus size={14} />
                  Choose a Starter Template
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: WEBSITE FORM STUDIO (3-ZONE LIVE WORKSPACE) */}
      {tab === "studio" && draft && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Studio Top Save Bar */}
          <div
            className="lcs-card"
            style={{
              padding: "10px 14px",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flex: 1 }}>
              <input
                aria-label="Form Name"
                className="lcs-input"
                style={{ maxWidth: 240, fontWeight: 600 }}
                value={draft.name}
                disabled={!canManage}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Form Name"
              />
              <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--lcs-text-2)" }}>
                <span>/forms/</span>
                <input
                  aria-label="Form URL Slug"
                  className="lcs-input"
                  style={{ width: 170, fontFamily: "monospace" }}
                  value={draft.slug}
                  disabled={!canManage}
                  onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })}
                />
              </div>
              <select
                aria-label="Form Status"
                className="lcs-select"
                style={{ width: 120 }}
                value={draft.status}
                disabled={!canManage}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as LeadForm["status"] })}
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="paused">Paused</option>
              </select>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {draft.id && canManage && (
                <button
                  type="button"
                  className="lcs-btn"
                  disabled={busy}
                  style={{ color: "var(--lcs-danger)" }}
                  onClick={async () => {
                    const res = await runCommand({ kind: "delete_form", id: draft.id });
                    if (res) {
                      setDraft(null);
                      setTab("hub");
                      setNotice("Form archived.");
                    }
                  }}
                >
                  <Trash2 size={13} />
                  Archive
                </button>
              )}
              {canManage && (
                <>
                  <button
                    type="button"
                    className="lcs-btn"
                    disabled={busy}
                    onClick={() => void saveDraft()}
                  >
                    <Save size={13} />
                    Save Draft
                  </button>
                  <button
                    type="button"
                    className="lcs-cta"
                    disabled={busy}
                    onClick={() => void saveDraft("published")}
                  >
                    <Sparkles size={13} />
                    {draft.status === "published" ? "Save Live Form" : "Publish Form"}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="lcs-studio-grid">
            {/* LEFT RAIL: SMART FACILITY BLOCKS + CRM CUSTOM FIELDS */}
            <aside className="lcs-card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--lcs-accent)" }}>
                  Form Copy &amp; Fields
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Toggle, drag, or reorder smart facility blocks and CRM custom fields.
                </p>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Headline
                  <input
                    className="lcs-input"
                    style={{ marginTop: 4 }}
                    value={draft.headline}
                    disabled={!canManage}
                    onChange={(e) => setDraft({ ...draft, headline: e.target.value })}
                  />
                </label>
                <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Subheadline
                  <textarea
                    className="lcs-textarea"
                    rows={2}
                    style={{ marginTop: 4 }}
                    value={draft.subheadline}
                    disabled={!canManage}
                    onChange={(e) => setDraft({ ...draft, subheadline: e.target.value })}
                  />
                </label>
                <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Submit Button Text
                  <input
                    className="lcs-input"
                    style={{ marginTop: 4 }}
                    value={draft.submit_label}
                    disabled={!canManage}
                    onChange={(e) => setDraft({ ...draft, submit_label: e.target.value })}
                  />
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                {draft.fields.map((field, idx) => {
                  const isExpanded = expandedFieldId === field.id;
                  return (
                    <div
                      key={field.id}
                      draggable={canManage}
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIndex !== null) moveField(dragIndex, idx);
                        setDragIndex(null);
                      }}
                      style={{
                        borderRadius: 11,
                        border: `1px solid ${field.enabled ? "var(--lcs-border-strong)" : "var(--lcs-border)"}`,
                        background: field.enabled ? "var(--lcs-glass-raised)" : "transparent",
                        padding: "8px 10px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                          <GripVertical size={13} style={{ color: "var(--lcs-text-3)", flexShrink: 0, cursor: "grab" }} />
                          <button
                            type="button"
                            onClick={() => setExpandedFieldId(isExpanded ? null : field.id)}
                            style={{
                              background: "none",
                              border: 0,
                              padding: 0,
                              textAlign: "left",
                              color: "inherit",
                              cursor: "pointer",
                              minWidth: 0,
                            }}
                          >
                            <div style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {field.label}
                            </div>
                            <div style={{ fontSize: 12, color: "var(--lcs-text-3)" }}>
                              {field.kind === "custom" ? "CRM Custom Field" : "Core Contact Field"}
                              {field.required ? " · Required" : ""}
                              {field.half_width ? " · 1/2" : " · Full"}
                            </div>
                          </button>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                aria-label={`Move ${field.label} up`}
                                disabled={idx === 0}
                                onClick={() => moveField(idx, idx - 1)}
                                style={{ background: "none", border: 0, color: "var(--lcs-text-3)", padding: 2, cursor: "pointer" }}
                              >
                                <ArrowUp size={12} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${field.label} down`}
                                disabled={idx === draft.fields.length - 1}
                                onClick={() => moveField(idx, idx + 1)}
                                style={{ background: "none", border: 0, color: "var(--lcs-text-3)", padding: 2, cursor: "pointer" }}
                              >
                                <ArrowDown size={12} />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={!canManage}
                            onClick={() => updateField(field.id, { enabled: !field.enabled })}
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: 6,
                              border: 0,
                              fontWeight: 700,
                              fontSize: 12,
                              cursor: canManage ? "pointer" : "default",
                              background: field.enabled ? "var(--lcs-accent)" : "var(--lcs-surface-2)",
                              color: field.enabled ? "#2b2416" : "var(--lcs-text-3)",
                            }}
                          >
                            {field.enabled ? "✓" : "+"}
                          </button>
                        </div>
                      </div>

                      {isExpanded && canManage && (
                        <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--lcs-border)", display: "flex", flexDirection: "column", gap: 6 }}>
                          <input
                            className="lcs-input"
                            value={field.label}
                            onChange={(e) => updateField(field.id, { label: e.target.value })}
                            placeholder="Field label"
                          />
                          <input
                            className="lcs-input"
                            value={field.placeholder}
                            onChange={(e) => updateField(field.id, { placeholder: e.target.value })}
                            placeholder="Placeholder hint"
                          />
                          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12 }}>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                              <input
                                type="checkbox"
                                checked={field.required}
                                onChange={(e) => updateField(field.id, { required: e.target.checked })}
                              />
                              Required
                            </label>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                              <input
                                type="checkbox"
                                checked={field.half_width}
                                onChange={(e) => updateField(field.id, { half_width: e.target.checked })}
                              />
                              Half width
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div
                style={{
                  padding: 10,
                  borderRadius: 11,
                  border: "1px solid var(--lcs-border)",
                  background: "var(--lcs-surface-1)",
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, color: "var(--lcs-success)" }}>
                  <ShieldCheck size={14} />
                  Built-in Protection
                </div>
                <p style={{ margin: "4px 0 0", color: "var(--lcs-text-2)", lineHeight: 1.45 }}>
                  Hidden UTM attribution, honeypot spam shield, rate limits, and duplicate-submit lock are enabled automatically.
                </p>
              </div>
            </aside>

            {/* CENTER: LIVE ADAPTIVE PREVIEW */}
            <div className="lcs-card-strong" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  paddingBottom: 12,
                  borderBottom: "1px solid var(--lcs-border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {(
                    [
                      ["gold-glass", "Gold Glass"],
                      ["light-site", "Light Site"],
                      ["dark-site", "Dark Site"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDraft({ ...draft, styling: { ...draft.styling, surface: id } })}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 8,
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        border: `1px solid ${previewSurface === id ? "var(--lcs-accent)" : "var(--lcs-border)"}`,
                        background: previewSurface === id ? "var(--lcs-glass-raised)" : "transparent",
                        color: previewSurface === id ? "var(--lcs-accent)" : "var(--lcs-text-2)",
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                    padding: 3,
                    borderRadius: 9,
                    border: "1px solid var(--lcs-border)",
                  }}
                >
                  <button
                    type="button"
                    aria-label="Desktop preview"
                    onClick={() => setPreviewDevice("desktop")}
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      border: 0,
                      cursor: "pointer",
                      background: previewDevice === "desktop" ? "var(--lcs-glass-raised)" : "transparent",
                      color: previewDevice === "desktop" ? "var(--lcs-accent)" : "var(--lcs-text-3)",
                    }}
                  >
                    <Monitor size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label="Mobile preview"
                    onClick={() => setPreviewDevice("mobile")}
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      border: 0,
                      cursor: "pointer",
                      background: previewDevice === "mobile" ? "var(--lcs-glass-raised)" : "transparent",
                      color: previewDevice === "mobile" ? "var(--lcs-accent)" : "var(--lcs-text-3)",
                    }}
                  >
                    <Smartphone size={14} />
                  </button>
                </div>
              </div>

              {/* Simulated External Website Backdrop */}
              <div
                style={{
                  borderRadius: 12,
                  padding: 20,
                  display: "flex",
                  justifyContent: "center",
                  background:
                    previewSurface === "light-site"
                      ? "repeating-linear-gradient(45deg, #f3f4f6, #f3f4f6 10px, #e5e7eb 10px, #e5e7eb 20px)"
                      : "rgba(0,0,0,0.28)",
                }}
              >
                <div
                  style={{
                    ...previewCardStyle,
                    borderWidth: 1,
                    borderStyle: "solid",
                    borderRadius: 16,
                    padding: 22,
                    width: "100%",
                    maxWidth: previewDevice === "mobile" ? 350 : 520,
                    boxShadow: "0 20px 40px -20px rgba(0,0,0,0.5)",
                  }}
                >
                  <p style={{ margin: 0, fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.18em", opacity: 0.72 }}>
                    {displayLocName}
                  </p>
                  <h3 className="lcs-display" style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 700 }}>
                    {draft.headline || draft.name}
                  </h3>
                  {draft.subheadline && (
                    <p style={{ margin: "4px 0 0", fontSize: 12, opacity: 0.78 }}>{draft.subheadline}</p>
                  )}

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: previewDevice === "mobile" ? "1fr" : "repeat(2, minmax(0, 1fr))",
                      gap: 10,
                      marginTop: 16,
                    }}
                  >
                    {draft.fields
                      .filter((f) => f.enabled)
                      .map((f) => (
                        <div
                          key={f.id}
                          style={{
                            gridColumn: f.half_width && previewDevice === "desktop" ? "span 1" : "1 / -1",
                          }}
                        >
                          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4, opacity: 0.88 }}>
                            {f.label}
                            {f.required && <span style={{ color: "#d4af37", marginLeft: 3 }}>*</span>}
                          </div>
                          <div
                            style={{
                              ...previewInputStyle,
                              borderWidth: 1,
                              borderStyle: "solid",
                              borderRadius: 8,
                              padding: f.type === "textarea" ? "10px 10px 24px" : "8px 10px",
                              fontSize: 12,
                              opacity: 0.82,
                            }}
                          >
                            {f.placeholder || f.label}
                          </div>
                        </div>
                      ))}
                  </div>

                  <button
                    type="button"
                    className="lcs-cta"
                    style={{ width: "100%", marginTop: 16, padding: "10px 14px" }}
                  >
                    {draft.submit_label || "Submit"}
                    <ArrowRight size={14} />
                  </button>
                  <p style={{ margin: "10px 0 0", fontSize: 12, opacity: 0.6, textAlign: "center" }}>
                    Powered by Clubhouse · Auto-resizes cleanly inside any website
                  </p>
                </div>
              </div>
            </div>

            {/* RIGHT INSPECTOR: POST-SUBMIT INTELLIGENCE FLOW */}
            <aside className="lcs-card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--lcs-accent)" }}>
                  Post-Submit Intelligence Flow
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Automatic CRM routing the moment a visitor submits.
                </p>
              </div>

              {/* Step 1: Dedupe */}
              <div style={{ padding: 11, borderRadius: 11, border: "1px solid var(--lcs-border)", background: "var(--lcs-surface-1)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700 }}>
                  <ShieldCheck size={14} style={{ color: "var(--lcs-accent)" }} />
                  1. Dedupe &amp; Enrich Contact
                </div>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Matches existing contacts by E.164 phone or email within {displayLocName}, saves custom fields &amp; UTM attribution.
                </p>
              </div>

              {/* Step 2: Pipeline, Stage, Tags, Owner */}
              <div style={{ padding: 11, borderRadius: 11, border: "1px solid var(--lcs-border)", background: "var(--lcs-surface-1)", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700 }}>
                  <GitBranch size={14} style={{ color: "var(--lcs-accent)" }} />
                  2. Pipeline, Tags &amp; Owner
                </div>

                {(snapshot?.pipelines?.length || 0) > 0 && (
                  <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                    Pipeline
                    <select
                      className="lcs-select"
                      style={{ marginTop: 3 }}
                      disabled={!canManage}
                      value={draft.routing.pipeline_id || ""}
                      onChange={(e) => {
                        const pid = e.target.value || null;
                        const firstStage = snapshot?.stages?.find((s) => s.pipeline_id === pid);
                        setDraft({
                          ...draft,
                          routing: {
                            ...draft.routing,
                            pipeline_id: pid,
                            stage_id: firstStage?.id ?? null,
                            stage_name: firstStage?.name || draft.routing.stage_name,
                          },
                        });
                      }}
                    >
                      <option value="">Default Inquiry Board</option>
                      {snapshot?.pipelines.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Stage
                  {stagesForSelectedPipeline.length > 0 ? (
                    <select
                      className="lcs-select"
                      style={{ marginTop: 3 }}
                      disabled={!canManage}
                      value={draft.routing.stage_id || ""}
                      onChange={(e) => {
                        const sid = e.target.value || null;
                        const found = stagesForSelectedPipeline.find((s) => s.id === sid);
                        setDraft({
                          ...draft,
                          routing: {
                            ...draft.routing,
                            stage_id: sid,
                            stage_name: found?.name || "New inquiry",
                          },
                        });
                      }}
                    >
                      <option value="">New inquiry</option>
                      {stagesForSelectedPipeline.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="lcs-input"
                      style={{ marginTop: 3 }}
                      disabled={!canManage}
                      value={draft.routing.stage_name || "New inquiry"}
                      onChange={(e) =>
                        setDraft({ ...draft, routing: { ...draft.routing, stage_name: e.target.value } })
                      }
                    />
                  )}
                </label>

                <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Assigned Owner
                  <select
                    className="lcs-select"
                    style={{ marginTop: 3 }}
                    disabled={!canManage}
                    value={draft.routing.owner_id || ""}
                    onChange={(e) =>
                      setDraft({ ...draft, routing: { ...draft.routing, owner_id: e.target.value || null } })
                    }
                  >
                    <option value="">Unassigned (Front Desk Pool)</option>
                    {(snapshot?.owners || []).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <div style={{ fontSize: 12, color: "var(--lcs-text-2)", marginBottom: 4 }}>Tags Applied</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 6 }}>
                    {draft.routing.tag_names.map((tag) => (
                      <span
                        key={tag}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          fontSize: 12,
                          padding: "2px 7px",
                          borderRadius: 6,
                          border: "1px solid var(--lcs-border-strong)",
                          background: "var(--lcs-glass-raised)",
                        }}
                      >
                        {tag}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => removeTag(tag)}
                            style={{ background: "none", border: 0, color: "var(--lcs-text-2)", padding: 0, cursor: "pointer" }}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  {canManage && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        className="lcs-input"
                        placeholder="Add tag (e.g. web-eval)"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addTag(newTagInput);
                          }
                        }}
                      />
                      <button type="button" className="lcs-btn" onClick={() => addTag(newTagInput)}>
                        Add
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Step 3: Workflow Trigger */}
              <div style={{ padding: 11, borderRadius: 11, border: "1px solid var(--lcs-border)", background: "var(--lcs-surface-1)", display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700 }}>
                  <Zap size={14} style={{ color: "var(--lcs-accent)" }} />
                  3. Workflow Trigger
                </div>
                <select
                  className="lcs-select"
                  disabled={!canManage}
                  value={draft.routing.workflow_id || ""}
                  onChange={(e) =>
                    setDraft({ ...draft, routing: { ...draft.routing, workflow_id: e.target.value || null } })
                  }
                >
                  <option value="">All active lead_created workflows</option>
                  {(snapshot?.workflows || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.status})
                    </option>
                  ))}
                </select>
                <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-3)" }}>
                  Respects STOP/DND and location channel settings automatically.
                </p>
              </div>

              {/* Step 4: Instant Visitor Handoff */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--lcs-text-2)" }}>
                  4. Instant Visitor Handoff
                </div>
                {(
                  [
                    ["book_calendar", "Pre-fill /book Calendar (Recommended)", "Passes parent & athlete info into live evaluation slots."],
                    ["thankyou", "Custom Thank-You Card", "Show a branded confirmation right inside the form."],
                    ["redirect_url", "External Redirect URL", "Send visitors to a custom landing or confirmation page."],
                  ] as const
                ).map(([mode, title, desc]) => {
                  const active = draft.post_submit.mode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={!canManage}
                      onClick={() => setDraft({ ...draft, post_submit: { ...draft.post_submit, mode } })}
                      style={{
                        textAlign: "left",
                        padding: 10,
                        borderRadius: 11,
                        border: `1px solid ${active ? "var(--lcs-accent)" : "var(--lcs-border)"}`,
                        background: active ? "var(--lcs-glass-raised)" : "transparent",
                        color: "inherit",
                        cursor: canManage ? "pointer" : "default",
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700 }}>{title}</div>
                      <div style={{ fontSize: 12, color: "var(--lcs-text-2)", marginTop: 2 }}>{desc}</div>
                    </button>
                  );
                })}

                {draft.post_submit.mode === "book_calendar" && (
                  <label style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                    Target Lead Calendar
                    <select
                      className="lcs-select"
                      style={{ marginTop: 3 }}
                      disabled={!canManage}
                      value={draft.post_submit.calendar_slug || ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          post_submit: { ...draft.post_submit, calendar_slug: e.target.value },
                        })
                      }
                    >
                      <option value="">Tenant default (/book/{snapshot?.location?.tenant_slug || "facility"})</option>
                      {(snapshot?.calendars || []).map((c) => (
                        <option key={c.id} value={c.slug}>
                          {c.name} (/book-lead/{c.slug})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {draft.post_submit.mode === "thankyou" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <input
                      className="lcs-input"
                      disabled={!canManage}
                      placeholder="Thank-you heading"
                      value={draft.post_submit.thank_you_title || ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          post_submit: { ...draft.post_submit, thank_you_title: e.target.value },
                        })
                      }
                    />
                    <textarea
                      className="lcs-textarea"
                      rows={2}
                      disabled={!canManage}
                      placeholder="Thank-you message"
                      value={draft.post_submit.thank_you_message || ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          post_submit: { ...draft.post_submit, thank_you_message: e.target.value },
                        })
                      }
                    />
                  </div>
                )}

                {draft.post_submit.mode === "redirect_url" && (
                  <input
                    className="lcs-input"
                    type="url"
                    disabled={!canManage}
                    placeholder="https://example.com/thank-you"
                    value={draft.post_submit.redirect_url || ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        post_submit: { ...draft.post_submit, redirect_url: e.target.value },
                      })
                    }
                  />
                )}
              </div>
            </aside>
          </div>
        </section>
      )}

      {/* TAB 3: FACEBOOK LEAD ADS */}
      {tab === "facebook" && (
        <CRMFacebookLeadAds
          locationId={locationId}
          locationName={displayLocName}
          preview={preview}
          returnView="forms"
          initialFormId={selectedMetaFormId}
          onOpenContact={onOpenContact}
          onSnapshotLoaded={setMetaSnapshot}
        />
      )}

      {/* TAB 4: SUBMISSIONS LOG + CSV EXPORT */}
      {tab === "submissions" && (
        <section className="lcs-card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Form Submissions Log</h2>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                Every lead submission with deduplication outcome, UTM attribution, and direct Contact link.
              </p>
            </div>
            <button type="button" className="lcs-btn lcs-btn-accent" onClick={exportCsv}>
              <FileSpreadsheet size={14} />
              Export CSV ({filteredSubmissions.length})
            </button>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <div style={{ position: "relative", flex: "1 1 220px" }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: 10, color: "var(--lcs-text-3)" }} />
              <input
                className="lcs-input"
                style={{ paddingLeft: 30 }}
                placeholder="Search by guardian, athlete, phone, email, tag, or UTM…"
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
              />
            </div>
            <select
              className="lcs-select"
              style={{ width: 200 }}
              value={subFormFilter}
              onChange={(e) => setSubFormFilter(e.target.value)}
            >
              <option value="all">All Forms</option>
              {(snapshot?.forms || []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <select
              className="lcs-select"
              style={{ width: 180 }}
              value={subStatusFilter}
              onChange={(e) => setSubStatusFilter(e.target.value)}
            >
              <option value="all">All Dedupe States</option>
              <option value="created">New Contact Created</option>
              <option value="matched_phone">Matched by Phone</option>
              <option value="matched_email">Matched by Email</option>
            </select>
          </div>

          {filteredSubmissions.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", color: "var(--lcs-text-2)", fontSize: 13 }}>
              No submissions match your current filters.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--lcs-border)", textAlign: "left", color: "var(--lcs-text-3)", fontSize: 12, textTransform: "uppercase" }}>
                    <th style={{ padding: "8px 10px" }}>Contact</th>
                    <th style={{ padding: "8px 10px" }}>Form</th>
                    <th style={{ padding: "8px 10px" }}>Dedupe</th>
                    <th style={{ padding: "8px 10px" }}>Stage &amp; Tags</th>
                    <th style={{ padding: "8px 10px" }}>Attribution</th>
                    <th style={{ padding: "8px 10px" }}>Submitted</th>
                    <th style={{ padding: "8px 10px", textAlign: "right" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSubmissions.map((s) => (
                    <tr key={s.id} style={{ borderBottom: "1px solid var(--lcs-border)" }}>
                      <td style={{ padding: "10px" }}>
                        <div style={{ fontWeight: 600 }}>
                          {String(s.normalized_fields?.adult_name || "Lead")}
                          {s.normalized_fields?.athlete_name ? ` · ${s.normalized_fields.athlete_name}` : ""}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--lcs-text-2)" }}>
                          {[s.normalized_fields?.phone, s.normalized_fields?.email].filter(Boolean).join(" · ")}
                        </div>
                      </td>
                      <td style={{ padding: "10px" }}>{s.form_name}</td>
                      <td style={{ padding: "10px" }}>
                        <span
                          className="lcs-pill"
                          style={{
                            background:
                              s.dedupe_action === "created"
                                ? "rgba(168,198,127,0.16)"
                                : "rgba(142,197,252,0.16)",
                            color:
                              s.dedupe_action === "created" ? "var(--lcs-success)" : "var(--lcs-info)",
                          }}
                        >
                          {s.dedupe_action.replace("_", " ")}
                        </span>
                      </td>
                      <td style={{ padding: "10px" }}>
                        <div>{s.applied_stage || "New inquiry"}</div>
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                          {(s.applied_tags || []).map((t) => (
                            <span
                              key={t}
                              style={{
                                fontSize: 12,
                                padding: "1px 6px",
                                borderRadius: 5,
                                border: "1px solid var(--lcs-border)",
                                color: "var(--lcs-text-2)",
                              }}
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td style={{ padding: "10px", fontSize: 12, color: "var(--lcs-text-2)" }}>
                        {[s.attribution?.utm_source, s.attribution?.utm_campaign].filter(Boolean).join(" / ") || "Direct"}
                      </td>
                      <td style={{ padding: "10px", fontSize: 12, color: "var(--lcs-text-2)", whiteSpace: "nowrap" }}>
                        {formatRelativeTime(s.created_at)}
                      </td>
                      <td style={{ padding: "10px", textAlign: "right" }}>
                        {s.contact_id && onOpenContact && (
                          <button
                            type="button"
                            className="lcs-btn lcs-btn-accent"
                            onClick={() => onOpenContact(s.contact_id!)}
                          >
                            Open Contact →
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* STARTER TEMPLATE PICKER MODAL */}
      {templateModalOpen && (
        <div className="lcs-modal-backdrop" role="dialog" aria-modal="true" aria-label="Choose a form template">
          <div className="lcs-card-strong" style={{ maxWidth: 740, width: "100%", padding: 22, display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <h3 className="lcs-display" style={{ margin: 0, fontSize: 20 }}>CREATE A NEW LEAD FORM</h3>
                <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Pick a facility starter template or start blank — every field and routing rule is customizable.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setTemplateModalOpen(false)}
                style={{ background: "none", border: 0, color: "var(--lcs-text-2)", cursor: "pointer" }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="lcs-sources-grid">
              {FORM_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.key}
                  type="button"
                  onClick={() => createFromTemplate(tpl)}
                  style={{
                    textAlign: "left",
                    padding: 14,
                    borderRadius: 12,
                    border: "1px solid var(--lcs-border)",
                    background: "var(--lcs-surface-1)",
                    color: "inherit",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontSize: 14, fontWeight: 700 }}>{tpl.label}</span>
                    <span className="lcs-pill" style={{ background: "rgba(241,229,173,0.14)", color: "var(--lcs-accent)" }}>
                      {tpl.badge}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)", lineHeight: 1.45 }}>
                    {tpl.description}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* EMBED & QR MODAL */}
      {embedForm && embedInfo && (
        <div className="lcs-modal-backdrop" role="dialog" aria-modal="true" aria-label="Embed or share form">
          <div className="lcs-card-strong" style={{ maxWidth: 640, width: "100%", padding: 22, display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <h3 className="lcs-display" style={{ margin: 0, fontSize: 20 }}>EMBED OR SHARE · {embedForm.name.toUpperCase()}</h3>
                <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--lcs-text-2)" }}>
                  Drop onto WordPress, Webflow, Wix, or Squarespace — auto-resizes cleanly with zero double scrollbars.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setEmbedForm(null)}
                style={{ background: "none", border: 0, color: "var(--lcs-text-2)", cursor: "pointer" }}
              >
                <X size={18} />
              </button>
            </div>

            {embedForm.status !== "published" && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid rgba(240,184,108,0.4)",
                  background: "rgba(240,184,108,0.10)",
                  color: "var(--lcs-warn)",
                  fontSize: 12,
                }}
              >
                This form is currently <strong>{embedForm.status}</strong>. Publish it before sharing so external visitors can load and submit it.
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, fontWeight: 700 }}>
                <span>Auto-Resizing &amp; Attribution-Aware Embed Snippet</span>
                <button
                  type="button"
                  onClick={() => void copyText("iframe", embedInfo.snippet)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "none", border: 0, color: "var(--lcs-accent)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                >
                  {copiedKey === "iframe" ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey === "iframe" ? "Copied" : "Copy Snippet"}
                </button>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: 12,
                  borderRadius: 10,
                  border: "1px solid var(--lcs-border)",
                  background: "var(--lcs-surface-1)",
                  color: "var(--lcs-text-2)",
                  fontSize: 12,
                  overflowX: "auto",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-all",
                }}
              >
                {embedInfo.snippet}
              </pre>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, fontWeight: 700 }}>
                <span>Meta Dynamic URL Parameters (Paste in Ads Manager → URL Parameters)</span>
                <button
                  type="button"
                  onClick={() => void copyText("meta_params", META_DYNAMIC_URL_PARAMS)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "none", border: 0, color: "var(--lcs-accent)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                >
                  {copiedKey === "meta_params" ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey === "meta_params" ? "Copied" : "Copy Parameters"}
                </button>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid var(--lcs-border)",
                  background: "var(--lcs-surface-1)",
                  color: "var(--lcs-text-2)",
                  fontSize: 11,
                  overflowX: "auto",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-all",
                }}
              >
                {META_DYNAMIC_URL_PARAMS}
              </pre>
              <div style={{ fontSize: 11, color: "var(--lcs-text-2)", lineHeight: 1.5 }}>
                <strong>Existing installations &amp; multi-page websites:</strong> Include <code>&lt;script src=&quot;{origin}/embed/auto-resize.js&quot; async&gt;&lt;/script&gt;</code> on your landing pages and embed pages. It captures allowlisted UTMs and Meta IDs on landing, preserves them across pages in <code>sessionStorage</code>, and forwards only sanitized tracking fields (never arbitrary query strings or personal data) into the cross-origin iframe.
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--lcs-border)", background: "var(--lcs-surface-1)" }}>
              <div style={{ fontSize: 12, color: "var(--lcs-text-2)", lineHeight: 1.4 }}>
                <strong style={{ color: "var(--lcs-text-1)" }}>Verify attribution without counting in ROAS</strong>
                <div>Opens this form in test mode with sample Meta parameters so you can check the contact&apos;s attribution history safely.</div>
              </div>
              <a
                href={embedInfo.testVerifyUrl}
                target="_blank"
                rel="noreferrer"
                className="lcs-btn lcs-btn-accent"
                style={{ whiteSpace: "nowrap", textDecoration: "none" }}
              >
                Open Test Form ↗
              </a>
            </div>

            <div className="lcs-sources-grid">
              <div style={{ padding: 12, borderRadius: 12, border: "1px solid var(--lcs-border)", background: "var(--lcs-surface-1)", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700 }}>
                  <ExternalLink size={14} style={{ color: "var(--lcs-accent)" }} />
                  Direct Hosted Link
                </div>
                <div style={{ fontSize: 12, fontFamily: "monospace", color: "var(--lcs-text-2)", wordBreak: "break-all" }}>
                  {embedInfo.directUrl}
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => void copyText("link", embedInfo.directUrl)}
                    style={{ background: "none", border: 0, padding: 0, color: "var(--lcs-accent)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                  >
                    {copiedKey === "link" ? "✓ Copied Link" : "Copy Link"}
                  </button>
                  <a
                    href={embedInfo.directUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--lcs-text-2)", fontSize: 12, textDecoration: "underline" }}
                  >
                    Open Form ↗
                  </a>
                </div>
              </div>

              <div style={{ padding: 12, borderRadius: 12, border: "1px solid var(--lcs-border)", background: "var(--lcs-surface-1)", display: "flex", alignItems: "center", gap: 12 }}>
                <div
                  style={{ width: 84, height: 84, borderRadius: 8, overflow: "hidden", background: "#ffffff", flexShrink: 0 }}
                  dangerouslySetInnerHTML={{ __html: embedInfo.qrSvg.replace('width="220" height="220"', 'width="84" height="84"') }}
                />
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>Front Desk / Flyer QR</div>
                  <p style={{ margin: 0, fontSize: 12, color: "var(--lcs-text-2)" }}>
                    Print-ready SVG for tournaments, banners &amp; desk signs.
                  </p>
                  <button type="button" className="lcs-btn lcs-btn-accent" onClick={downloadQrSvg}>
                    <Download size={12} />
                    Download SVG
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
