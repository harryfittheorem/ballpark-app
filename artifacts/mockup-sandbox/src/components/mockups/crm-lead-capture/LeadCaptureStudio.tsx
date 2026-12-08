import React, { useState } from "react";
import {
  Sparkles,
  Globe,
  Share2,
  Plus,
  Code2,
  QrCode,
  CheckCircle2,
  ArrowRight,
  Sliders,
  Smartphone,
  Monitor,
  Sun,
  Moon,
  RefreshCw,
  Copy,
  Check,
  Tag,
  GitBranch,
  Calendar,
  Zap,
  ShieldCheck,
  Layers,
  ExternalLink,
  X,
  Activity,
} from "lucide-react";
import "./_group.css";

type ActiveTab = "hub" | "studio" | "facebook";
type PreviewSurface = "gold-glass" | "light-site" | "dark-site";
type PreviewDevice = "desktop" | "mobile";

interface FormFieldItem {
  id: string;
  label: string;
  placeholder: string;
  type: "text" | "tel" | "email" | "select" | "number";
  group: "facility" | "custom";
  required: boolean;
  halfWidth?: boolean;
  enabled: boolean;
}

const INITIAL_FIELDS: FormFieldItem[] = [
  { id: "guardian", label: "Parent / Guardian Name", placeholder: "Sarah Rivera", type: "text", group: "facility", required: true, halfWidth: true, enabled: true },
  { id: "phone", label: "Mobile Phone", placeholder: "(469) 555-0192", type: "tel", group: "facility", required: true, halfWidth: true, enabled: true },
  { id: "email", label: "Email Address", placeholder: "sarah@example.com", type: "email", group: "facility", required: true, enabled: true },
  { id: "athlete", label: "Athlete Name", placeholder: "Marcus Rivera", type: "text", group: "facility", required: true, halfWidth: true, enabled: true },
  { id: "age", label: "Athlete Age", placeholder: "14", type: "number", group: "custom", required: true, halfWidth: true, enabled: true },
  { id: "sport", label: "Primary Focus", placeholder: "Hitting Evaluation", type: "select", group: "custom", required: true, enabled: true },
  { id: "time_window", label: "Preferred Day / Window", placeholder: "Weekday Evenings", type: "select", group: "custom", required: false, enabled: false },
];

const SOURCES = [
  {
    id: "src-1",
    kind: "website" as const,
    name: "Free HitTrax Evaluation",
    slug: "free-evaluation",
    status: "Live",
    leads30d: 142,
    bookedPct: 44,
    tags: ["web-eval", "hittrax"],
    stage: "New inquiry",
    updated: "2m ago",
  },
  {
    id: "src-2",
    kind: "facebook" as const,
    name: "Spring Velocity Eval · Meta Instant Form",
    slug: "fb-spring-velocity",
    status: "Live",
    leads30d: 218,
    bookedPct: 38,
    tags: ["fb-lead", "spring-2026"],
    stage: "New inquiry",
    updated: "11m ago",
    campaign: "DFW · 12U–16U Velocity Eval",
  },
  {
    id: "src-3",
    kind: "website" as const,
    name: "Summer Elite Camp Waitlist",
    slug: "summer-camp-2026",
    status: "Live",
    leads30d: 89,
    bookedPct: 51,
    tags: ["summer-camp", "waitlist"],
    stage: "Camp interest",
    updated: "1h ago",
  },
  {
    id: "src-4",
    kind: "facebook" as const,
    name: "Frisco Pitching Lab · IG Lead Form",
    slug: "fb-pitching-lab",
    status: "Paused",
    leads30d: 64,
    bookedPct: 31,
    tags: ["fb-lead", "pitching"],
    stage: "New inquiry",
    updated: "2d ago",
    campaign: "Frisco · Pitching Lab Retargeting",
  },
];

const FB_MAPPINGS = [
  { fbKey: "full_name", fbLabel: "Parent Full Name", sample: "Jessica Carter", target: "Contact · Guardian Name", confidence: "Auto-matched", type: "Standard" },
  { fbKey: "phone_number", fbLabel: "Phone Number", sample: "+1 (214) 555-0148", target: "Contact · Mobile Phone", confidence: "Auto-matched", type: "Standard" },
  { fbKey: "email", fbLabel: "Email", sample: "jcarter@example.com", target: "Contact · Email", confidence: "Auto-matched", type: "Standard" },
  { fbKey: "what_is_your_athletes_age", fbLabel: "What is your athlete's age?", sample: "13U", target: "Custom Field · Athlete Age", confidence: "Auto-matched", type: "Custom" },
  { fbKey: "primary_goal", fbLabel: "Primary Training Goal", sample: "Exit Velo + Swing Path", target: "Custom Field · Program Focus", confidence: "Review", type: "Custom" },
];

export function LeadCaptureStudio() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [tab, setTab] = useState<ActiveTab>("hub");
  const [fields, setFields] = useState<FormFieldItem[]>(INITIAL_FIELDS);
  const [previewSurface, setPreviewSurface] = useState<PreviewSurface>("gold-glass");
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("desktop");
  const [postSubmit, setPostSubmit] = useState<"calendar" | "thankyou">("calendar");
  const [embedOpen, setEmbedOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [fbSynced, setFbSynced] = useState("Synced 14m ago");
  const [selectedFbForm, setSelectedFbForm] = useState("Spring Velocity Eval · Meta Instant Form");

  const toggleField = (id: string) => {
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f)));
  };

  const copySnippet = (key: string) => {
    setCopied(key);
    setTimeout(() => setCopied(null), 1600);
  };

  const embedCode = `<iframe src="https://ih.fittcoaching.ai/forms/free-evaluation" style="width:100%;border:0;min-height:560px" title="Free HitTrax Evaluation"></iframe>\n<script src="https://ih.fittcoaching.ai/embed/auto-resize.js" async></script>`;

  const previewCardStyle =
    previewSurface === "light-site"
      ? { background: "#ffffff", color: "#18181b", borderColor: "rgba(24,24,27,0.12)" }
      : previewSurface === "dark-site"
        ? { background: "#141416", color: "#f4f4f5", borderColor: "rgba(255,255,255,0.12)" }
        : {
            background: "linear-gradient(160deg, rgba(35,33,30,0.92), rgba(20,19,18,0.96))",
            color: "#faf6e8",
            borderColor: "rgba(241,229,173,0.32)",
          };

  const previewInputStyle =
    previewSurface === "light-site"
      ? { background: "#f4f4f5", color: "#18181b", borderColor: "#e4e4e7" }
      : previewSurface === "dark-site"
        ? { background: "#222226", color: "#f4f4f5", borderColor: "#333338" }
        : { background: "rgba(241,229,173,0.06)", color: "#faf6e8", borderColor: "rgba(241,229,173,0.18)" };

  return (
    <div className="lcs-root flex flex-col" data-theme={theme}>
      {/* Top Gold Glass Shell Bar */}
      <header
        className="flex items-center justify-between px-6 py-3.5 border-b"
        style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-glass)", backdropFilter: "blur(22px)" }}
      >
        <div className="flex items-center gap-3.5">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm"
            style={{ background: "linear-gradient(135deg, #f1e5ad, #cdb778)", color: "#2b2416" }}
          >
            IH
          </div>
          <div>
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-widest" style={{ color: "var(--lcs-text-2)" }}>
              <span>Clubhouse CRM</span>
              <span>/</span>
              <span style={{ color: "var(--lcs-accent)" }}>Lead Capture Studio</span>
            </div>
            <h1 className="lcs-display text-xl font-bold leading-tight">UNIFIED LEAD INTAKE &amp; FORMS</h1>
          </div>
        </div>

        {/* Mode Switcher Tabs */}
        <nav
          className="flex items-center gap-1 p-1 rounded-xl border"
          style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}
        >
          {(
            [
              ["hub", "Lead Capture Hub", Layers],
              ["studio", "Website Form Studio", Sliders],
              ["facebook", "Facebook Lead Ads", Share2],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer"
                style={
                  active
                    ? { background: "linear-gradient(135deg, #f1e5ad, #cdb778)", color: "#2b2416" }
                    : { color: "var(--lcs-text-2)" }
                }
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="p-2 rounded-lg border cursor-pointer"
            style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)", color: "var(--lcs-text-2)" }}
            title="Toggle Gold Glass Dark / Light"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setEmbedOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer"
            style={{ borderColor: "var(--lcs-border-strong)", color: "var(--lcs-accent)", background: "var(--lcs-glass-raised)" }}
          >
            <Code2 className="w-3.5 h-3.5" />
            Embed &amp; QR
          </button>
          <button onClick={() => setTab("studio")} className="lcs-cta flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer">
            <Plus className="w-3.5 h-3.5" />
            New Form
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto space-y-5">
        {/* Live Telemetry Signal Strip */}
        <section className="grid grid-cols-4 gap-3.5">
          {[
            { label: "Active Capture Sources", value: "3 Live", sub: "2 Website · 1 Facebook Page", accent: "var(--lcs-success)", icon: Activity },
            { label: "Leads Captured (30d)", value: "513", sub: "+24% vs prior 30d · 0 dropped", accent: "var(--lcs-accent)", icon: Sparkles },
            { label: "Auto-Dedupe & Enrich", value: "98.6%", sub: "Matched by phone/email into Contacts", accent: "var(--lcs-info)", icon: ShieldCheck },
            { label: "Eval Booking Rate", value: "41.8%", sub: "Instant /book handoff + FB attribution", accent: "var(--lcs-accent)", icon: Calendar },
          ].map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div key={kpi.label} className="lcs-glass-card px-4 py-3.5 flex items-start justify-between">
                <div>
                  <p className="text-[11px] uppercase tracking-wider font-medium" style={{ color: "var(--lcs-text-2)" }}>
                    {kpi.label}
                  </p>
                  <p className="lcs-display text-2xl font-bold mt-1" style={{ color: "var(--lcs-text)" }}>
                    {kpi.value}
                  </p>
                  <p className="text-[11px] mt-0.5" style={{ color: "var(--lcs-text-3)" }}>
                    {kpi.sub}
                  </p>
                </div>
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center"
                  style={{ background: "var(--lcs-glass-raised)", color: kpi.accent }}
                >
                  <Icon className="w-4 h-4" />
                </div>
              </div>
            );
          })}
        </section>

        {/* TAB 1: UNIFIED LEAD CAPTURE HUB */}
        {tab === "hub" && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">All Lead Capture Sources · Frisco Academy</h2>
                <p className="text-xs" style={{ color: "var(--lcs-text-2)" }}>
                  Website forms and Facebook Lead Ads share one intake pipeline, custom fields, tags, and Ads Manager attribution.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border"
                  style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)", color: "var(--lcs-success)" }}
                >
                  <span className="w-2 h-2 rounded-full lcs-pill-pulse" style={{ background: "var(--lcs-success)" }} />
                  Meta Webhook Connected
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {SOURCES.map((src) => (
                <div key={src.id} className="lcs-glass-card-strong p-5 flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
                        style={{
                          borderColor: "var(--lcs-border-strong)",
                          background: "var(--lcs-glass-raised)",
                          color: src.kind === "facebook" ? "var(--lcs-info)" : "var(--lcs-accent)",
                        }}
                      >
                        {src.kind === "facebook" ? <Share2 className="w-5 h-5" /> : <Globe className="w-5 h-5" />}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
                            style={{
                              background: src.kind === "facebook" ? "rgba(142,197,252,0.14)" : "rgba(241,229,173,0.14)",
                              color: src.kind === "facebook" ? "var(--lcs-info)" : "var(--lcs-accent)",
                            }}
                          >
                            {src.kind === "facebook" ? "Facebook Lead Ad" : "Website Form"}
                          </span>
                          <span
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                            style={{
                              background: src.status === "Live" ? "rgba(168,198,127,0.16)" : "rgba(168,163,160,0.14)",
                              color: src.status === "Live" ? "var(--lcs-success)" : "var(--lcs-text-2)",
                            }}
                          >
                            {src.status}
                          </span>
                        </div>
                        <h3 className="font-semibold text-[15px] mt-1.5">{src.name}</h3>
                        <p className="text-xs mt-0.5" style={{ color: "var(--lcs-text-2)" }}>
                          {src.campaign ? `Campaign: ${src.campaign}` : `Hosted URL: /forms/${src.slug}`}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px]" style={{ color: "var(--lcs-text-3)" }}>
                      Last lead {src.updated}
                    </span>
                  </div>

                  {/* Mini Funnel Metrics */}
                  <div
                    className="grid grid-cols-3 gap-2 p-3 rounded-xl border"
                    style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}
                  >
                    <div>
                      <p className="text-[10px] uppercase" style={{ color: "var(--lcs-text-3)" }}>
                        30d Leads
                      </p>
                      <p className="font-bold text-sm mt-0.5">{src.leads30d}</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase" style={{ color: "var(--lcs-text-3)" }}>
                        Booked Eval
                      </p>
                      <p className="font-bold text-sm mt-0.5" style={{ color: "var(--lcs-success)" }}>
                        {src.bookedPct}%
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase" style={{ color: "var(--lcs-text-3)" }}>
                        Pipeline Stage
                      </p>
                      <p className="font-semibold text-xs mt-1 truncate">{src.stage}</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {src.tags.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md border"
                          style={{ borderColor: "var(--lcs-border)", color: "var(--lcs-text-2)" }}
                        >
                          <Tag className="w-2.5 h-2.5" />
                          {t}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      {src.kind === "website" ? (
                        <>
                          <button
                            onClick={() => setEmbedOpen(true)}
                            className="px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer"
                            style={{ borderColor: "var(--lcs-border)", color: "var(--lcs-text-2)" }}
                          >
                            Embed / QR
                          </button>
                          <button
                            onClick={() => setTab("studio")}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                            style={{ background: "var(--lcs-glass-raised)", color: "var(--lcs-accent)", border: "1px solid var(--lcs-border-strong)" }}
                          >
                            Open Studio →
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => {
                            setSelectedFbForm(src.name);
                            setTab("facebook");
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                          style={{ background: "var(--lcs-glass-raised)", color: "var(--lcs-info)", border: "1px solid var(--lcs-border-strong)" }}
                        >
                          Field Mapping →
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* TAB 2: WEBSITE FORM STUDIO (3-ZONE LIVE WORKSPACE) */}
        {tab === "studio" && (
          <section className="grid grid-cols-12 gap-4 items-start">
            {/* LEFT RAIL: SMART FACILITY BLOCKS + CRM CUSTOM FIELDS */}
            <aside className="col-span-3 lcs-glass-card p-4 space-y-4">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--lcs-accent)" }}>
                  Smart Blocks &amp; Custom Fields
                </h3>
                <p className="text-[11px] mt-1" style={{ color: "var(--lcs-text-2)" }}>
                  Toggle fields on/off to see the live embeddable form update instantly.
                </p>
              </div>

              <div className="space-y-2">
                {fields.map((field) => (
                  <button
                    key={field.id}
                    onClick={() => toggleField(field.id)}
                    className="w-full text-left p-2.5 rounded-xl border flex items-center justify-between transition-all cursor-pointer"
                    style={{
                      borderColor: field.enabled ? "var(--lcs-border-strong)" : "var(--lcs-border)",
                      background: field.enabled ? "var(--lcs-glass-raised)" : "transparent",
                    }}
                  >
                    <div>
                      <div className="text-xs font-semibold">{field.label}</div>
                      <div className="text-[10px] mt-0.5" style={{ color: "var(--lcs-text-3)" }}>
                        {field.group === "custom" ? "CRM Custom Field" : "Core Contact Field"}
                        {field.required ? " · Required" : ""}
                      </div>
                    </div>
                    <span
                      className="w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold"
                      style={{
                        background: field.enabled ? "var(--lcs-accent)" : "var(--lcs-surface-2)",
                        color: field.enabled ? "#2b2416" : "var(--lcs-text-3)",
                      }}
                    >
                      {field.enabled ? "✓" : "+"}
                    </span>
                  </button>
                ))}
              </div>

              <div
                className="p-3 rounded-xl border text-[11px] space-y-1"
                style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}
              >
                <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--lcs-success)" }}>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Built-in Protection
                </div>
                <p style={{ color: "var(--lcs-text-2)" }}>
                  Hidden UTM capture (`utm_source`, `utm_campaign`), honeypot spam shield, and duplicate-submit lock enabled automatically.
                </p>
              </div>
            </aside>

            {/* CENTER: LIVE ADAPTIVE PREVIEW */}
            <div className="col-span-6 lcs-glass-card-strong p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--lcs-border)" }}>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ["gold-glass", "Gold Glass"],
                      ["light-site", "Light Site"],
                      ["dark-site", "Dark Site"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setPreviewSurface(id)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer border"
                      style={
                        previewSurface === id
                          ? { borderColor: "var(--lcs-accent)", background: "var(--lcs-glass-raised)", color: "var(--lcs-accent)" }
                          : { borderColor: "var(--lcs-border)", color: "var(--lcs-text-2)" }
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 p-0.5 rounded-lg border" style={{ borderColor: "var(--lcs-border)" }}>
                  <button
                    onClick={() => setPreviewDevice("desktop")}
                    className="p-1.5 rounded-md cursor-pointer"
                    style={{
                      background: previewDevice === "desktop" ? "var(--lcs-glass-raised)" : "transparent",
                      color: previewDevice === "desktop" ? "var(--lcs-accent)" : "var(--lcs-text-3)",
                    }}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setPreviewDevice("mobile")}
                    className="p-1.5 rounded-md cursor-pointer"
                    style={{
                      background: previewDevice === "mobile" ? "var(--lcs-glass-raised)" : "transparent",
                      color: previewDevice === "mobile" ? "var(--lcs-accent)" : "var(--lcs-text-3)",
                    }}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Simulated External Website Backdrop */}
              <div
                className="rounded-xl p-5 flex justify-center transition-all"
                style={{
                  background:
                    previewSurface === "light-site"
                      ? "repeating-linear-gradient(45deg, #f3f4f6, #f3f4f6 10px, #e5e7eb 10px, #e5e7eb 20px)"
                      : "rgba(0,0,0,0.28)",
                }}
              >
                <div
                  className="rounded-2xl border p-6 shadow-2xl transition-all w-full"
                  style={{
                    ...previewCardStyle,
                    maxWidth: previewDevice === "mobile" ? 360 : 520,
                  }}
                >
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-70">Infinite Hitting · Frisco</p>
                  <h3 className="lcs-display text-2xl font-bold mt-1">BOOK YOUR FREE HITTRAX EVALUATION</h3>
                  <p className="text-xs opacity-75 mt-1">
                    30-minute swing &amp; exit-velocity assessment with a certified hitting coach.
                  </p>

                  <div className={`grid gap-3 mt-5 ${previewDevice === "mobile" ? "grid-cols-1" : "grid-cols-2"}`}>
                    {fields
                      .filter((f) => f.enabled)
                      .map((f) => (
                        <div key={f.id} className={f.halfWidth && previewDevice === "desktop" ? "col-span-1" : "col-span-full"}>
                          <label className="block text-[11px] font-semibold mb-1 opacity-85">
                            {f.label} {f.required && <span style={{ color: "#d4af37" }}>*</span>}
                          </label>
                          <div className="px-3 py-2 rounded-lg border text-xs opacity-80" style={previewInputStyle}>
                            {f.placeholder}
                          </div>
                        </div>
                      ))}
                  </div>

                  <button className="lcs-cta w-full py-2.5 text-xs mt-5 flex items-center justify-center gap-2 cursor-pointer">
                    {postSubmit === "calendar" ? "Continue to Pick Evaluation Time" : "Request My Evaluation"}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <p className="text-[10px] opacity-60 text-center mt-2.5">
                    Powered by Clubhouse · Auto-resizes cleanly inside any website
                  </p>
                </div>
              </div>
            </div>

            {/* RIGHT INSPECTOR: VISUAL POST-SUBMIT FLOW */}
            <aside className="col-span-3 lcs-glass-card p-4 space-y-4">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--lcs-accent)" }}>
                  Post-Submit Intelligence Flow
                </h3>
                <p className="text-[11px] mt-1" style={{ color: "var(--lcs-text-2)" }}>
                  What happens the millisecond a parent submits this form.
                </p>
              </div>

              <div className="space-y-2.5">
                {[
                  { icon: ShieldCheck, title: "1. Dedupe & Enrich Contact", detail: "Match by phone or email · Save custom fields & UTMs" },
                  { icon: GitBranch, title: "2. Pipeline & Tag Routing", detail: "Stage: New Inquiry · Tags: web-eval, hittrax · Owner: Frisco Desk" },
                  { icon: Zap, title: "3. Workflow Trigger", detail: "Enroll in Evaluation Speed-to-Lead (respects STOP/DND)" },
                ].map((step) => {
                  const Icon = step.icon;
                  return (
                    <div
                      key={step.title}
                      className="p-3 rounded-xl border"
                      style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Icon className="w-3.5 h-3.5" style={{ color: "var(--lcs-accent)" }} />
                        {step.title}
                      </div>
                      <p className="text-[11px] mt-1" style={{ color: "var(--lcs-text-2)" }}>
                        {step.detail}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 pt-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--lcs-text-2)" }}>
                  4. Instant Visitor Handoff
                </p>
                <div className="grid grid-cols-1 gap-2">
                  <button
                    onClick={() => setPostSubmit("calendar")}
                    className="p-2.5 rounded-xl border text-left cursor-pointer"
                    style={{
                      borderColor: postSubmit === "calendar" ? "var(--lcs-accent)" : "var(--lcs-border)",
                      background: postSubmit === "calendar" ? "var(--lcs-glass-raised)" : "transparent",
                    }}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" style={{ color: "var(--lcs-accent)" }} />
                      Pre-fill /book Calendar (Recommended)
                    </div>
                    <p className="text-[10px] mt-0.5" style={{ color: "var(--lcs-text-2)" }}>
                      Passes parent &amp; athlete details straight into live evaluation slots.
                    </p>
                  </button>
                  <button
                    onClick={() => setPostSubmit("thankyou")}
                    className="p-2.5 rounded-xl border text-left cursor-pointer"
                    style={{
                      borderColor: postSubmit === "thankyou" ? "var(--lcs-accent)" : "var(--lcs-border)",
                      background: postSubmit === "thankyou" ? "var(--lcs-glass-raised)" : "transparent",
                    }}
                  >
                    <div className="text-xs font-semibold">Custom Thank-You Card / URL</div>
                    <p className="text-[10px] mt-0.5" style={{ color: "var(--lcs-text-2)" }}>
                      Show branded confirmation message or redirect to external page.
                    </p>
                  </button>
                </div>
              </div>
            </aside>
          </section>
        )}

        {/* TAB 3: FACEBOOK LEAD ADS HUB */}
        {tab === "facebook" && (
          <section className="space-y-4">
            {/* Single Glass Connection Card */}
            <div className="lcs-glass-card-strong p-5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center border"
                  style={{ borderColor: "var(--lcs-border-strong)", background: "rgba(142,197,252,0.12)", color: "var(--lcs-info)" }}
                >
                  <Share2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-bold text-base">Infinite Hitting · Frisco Facebook Page</h2>
                    <span
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
                      style={{ background: "rgba(168,198,127,0.16)", color: "var(--lcs-success)" }}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Webhook Subscribed
                    </span>
                  </div>
                  <p className="text-xs mt-0.5" style={{ color: "var(--lcs-text-2)" }}>
                    Page ID 1084920194812 · Encrypted location token · Cached forms ({fbSynced}) — zero background API polling
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => setFbSynced("Synced just now")}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border cursor-pointer"
                  style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)", color: "var(--lcs-text)" }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh Forms
                </button>
                <button className="lcs-cta px-3.5 py-2 text-xs cursor-pointer">Send Test Lead</button>
              </div>
            </div>

            {/* Auto-Mapping Canvas + Live Payload Preview */}
            <div className="grid grid-cols-12 gap-4">
              <div className="col-span-8 lcs-glass-card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold text-sm">Auto-Mapped Fields · {selectedFbForm}</h3>
                    <p className="text-xs mt-0.5" style={{ color: "var(--lcs-text-2)" }}>
                      Clubhouse automatically matches Facebook questions to your Contact &amp; Custom Fields. Review and activate.
                    </p>
                  </div>
                  <span
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border"
                    style={{ borderColor: "var(--lcs-border-strong)", color: "var(--lcs-accent)" }}
                  >
                    5 / 5 Fields Mapped
                  </span>
                </div>

                <div className="space-y-2">
                  {FB_MAPPINGS.map((m) => (
                    <div
                      key={m.fbKey}
                      className="grid grid-cols-12 items-center gap-3 p-3 rounded-xl border"
                      style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}
                    >
                      <div className="col-span-4">
                        <div className="text-xs font-semibold">{m.fbLabel}</div>
                        <div className="text-[10px] font-mono mt-0.5" style={{ color: "var(--lcs-text-3)" }}>
                          {m.fbKey}
                        </div>
                      </div>
                      <div className="col-span-1 flex justify-center" style={{ color: "var(--lcs-accent)" }}>
                        <ArrowRight className="w-4 h-4" />
                      </div>
                      <div className="col-span-4">
                        <div
                          className="px-2.5 py-1.5 rounded-lg border text-xs font-medium"
                          style={{ borderColor: "var(--lcs-border-strong)", background: "var(--lcs-glass-raised)" }}
                        >
                          {m.target}
                        </div>
                      </div>
                      <div className="col-span-3 flex justify-end">
                        <span
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                          style={{
                            background: m.confidence === "Auto-matched" ? "rgba(168,198,127,0.16)" : "rgba(240,184,108,0.18)",
                            color: m.confidence === "Auto-matched" ? "var(--lcs-success)" : "var(--lcs-warn)",
                          }}
                        >
                          {m.confidence}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Column: Live Payload + Ad Attribution Chain */}
              <div className="col-span-4 space-y-4">
                <div className="lcs-glass-card p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--lcs-accent)" }}>
                      Latest Lead Preview
                    </h3>
                    <span className="text-[10px]" style={{ color: "var(--lcs-success)" }}>
                      Deduplicated · Created Contact
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {FB_MAPPINGS.map((m) => (
                      <div key={m.fbKey} className="flex justify-between gap-2 py-1 border-b" style={{ borderColor: "var(--lcs-border)" }}>
                        <span style={{ color: "var(--lcs-text-2)" }}>{m.fbLabel}</span>
                        <span className="font-medium text-right">{m.sample}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lcs-glass-card p-4 space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--lcs-info)" }}>
                    Ads Manager Attribution Chain
                  </h3>
                  <p className="text-[11px]" style={{ color: "var(--lcs-text-2)" }}>
                    Saved automatically on every Facebook lead so Marketing Reports track true Cost per Booked Eval.
                  </p>
                  <div className="space-y-1.5 text-[11px] font-mono p-2.5 rounded-lg" style={{ background: "var(--lcs-surface-1)" }}>
                    <div>campaign: DFW_12U_16U_Velocity</div>
                    <div>adset: Parents_Frisco_10mi</div>
                    <div>ad: HitTrax_BeforeAfter_Reel_v3</div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Smart Embed & QR Modal */}
      {embedOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.68)", backdropFilter: "blur(8px)" }}
        >
          <div className="lcs-glass-card-strong max-w-xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="lcs-display text-xl font-bold">EMBED OR SHARE FORM</h3>
                <p className="text-xs" style={{ color: "var(--lcs-text-2)" }}>
                  Drop onto WordPress, Webflow, Wix, Squarespace — auto-resizes with zero double scrollbars.
                </p>
              </div>
              <button onClick={() => setEmbedOpen(false)} className="p-1.5 rounded-lg cursor-pointer" style={{ color: "var(--lcs-text-2)" }}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Auto-Resizing Iframe Snippet</span>
                <button
                  onClick={() => copySnippet("iframe")}
                  className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                  style={{ color: "var(--lcs-accent)" }}
                >
                  {copied === "iframe" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied === "iframe" ? "Copied" : "Copy Snippet"}
                </button>
              </div>
              <pre
                className="p-3 rounded-xl text-[11px] font-mono overflow-x-auto border"
                style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)", color: "var(--lcs-text-2)" }}
              >
                {embedCode}
              </pre>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border space-y-2" style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}>
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <ExternalLink className="w-3.5 h-3.5" style={{ color: "var(--lcs-accent)" }} />
                  Direct Hosted Link
                </div>
                <div className="text-[11px] font-mono truncate" style={{ color: "var(--lcs-text-2)" }}>
                  https://ih.fittcoaching.ai/forms/free-evaluation
                </div>
                <button
                  onClick={() => copySnippet("link")}
                  className="text-[11px] font-semibold cursor-pointer"
                  style={{ color: "var(--lcs-accent)" }}
                >
                  {copied === "link" ? "✓ Copied Link" : "Copy Link"}
                </button>
              </div>

              <div className="p-3 rounded-xl border flex items-center gap-3" style={{ borderColor: "var(--lcs-border)", background: "var(--lcs-surface-1)" }}>
                <div
                  className="w-12 h-12 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: "#ffffff", color: "#111111" }}
                >
                  <QrCode className="w-8 h-8" />
                </div>
                <div>
                  <div className="text-xs font-semibold">Front Desk / Flyer QR</div>
                  <p className="text-[10px] mt-0.5" style={{ color: "var(--lcs-text-2)" }}>
                    Print-ready SVG for tournaments &amp; banners.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default LeadCaptureStudio;
