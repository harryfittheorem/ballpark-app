"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import {
  parseAllowlistedTrackingParams,
  sanitizeLeadAttribution,
  sanitizeTrackingUrl,
  TRACKING_STORAGE_KEY,
} from "@/lib/crm/attribution";
import type { LeadAttribution, LeadFormField, LeadFormSurface, PublicLeadFormSafeView } from "@/lib/crm/forms-types";

interface PublicLeadFormClientProps {
  form: PublicLeadFormSafeView;
  preview?: boolean;
  embedded?: boolean;
  surfaceOverride?: LeadFormSurface;
}

export default function PublicLeadFormClient({
  form,
  preview = false,
  embedded = false,
  surfaceOverride,
}: PublicLeadFormClientProps) {
  const surface: LeadFormSurface = surfaceOverride || form.styling?.surface || "gold-glass";
  const containerRef = useRef<HTMLDivElement>(null);
  const idempotencyKey = useRef<string>("");

  const enabledFields = useMemo(
    () =>
      [...(form.fields || [])]
        .filter((f) => f.enabled)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [form.fields]
  );

  const customDefsById = useMemo(
    () => new Map((form.custom_definitions || []).map((d) => [d.id, d])),
    [form.custom_definitions]
  );

  const [values, setValues] = useState<Record<string, string | boolean | string[]>>({});
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ title: string; message: string; redirectUrl?: string | null } | null>(null);
  const [parentAttribution, setParentAttribution] = useState<Partial<LeadAttribution> | null>(null);
  const [isTestMode, setIsTestMode] = useState(false);

  // Capture allowlisted tracking parameters from parent page (when embedded cross-origin)
  // or persist across landing pages via sessionStorage (when hosted).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setIsTestMode(params.get("test") === "1");

    const ownTracking = parseAllowlistedTrackingParams(params);
    if (Object.keys(ownTracking).length > 0) {
      try {
        const existingRaw = window.sessionStorage.getItem(TRACKING_STORAGE_KEY);
        const existing = existingRaw ? (JSON.parse(existingRaw) as Partial<LeadAttribution>) : {};
        window.sessionStorage.setItem(
          TRACKING_STORAGE_KEY,
          JSON.stringify({
            ...existing,
            ...ownTracking,
            landing_page: sanitizeTrackingUrl(window.location.href),
          })
        );
      } catch {
        // Ignore storage errors in privacy-restricted frames.
      }
    }

    if (window.parent && window.parent !== window) {
      const handleMessage = (event: MessageEvent) => {
        if (event.source !== window.parent) return;
        const data = event.data as { type?: string; slug?: string; attribution?: Record<string, unknown> } | null;
        if (!data || data.type !== "clubhouse:form:attribution") return;
        if (data.slug && data.slug !== form.slug) return;
        if (data.attribution && typeof data.attribution === "object") {
          setParentAttribution(sanitizeLeadAttribution(data.attribution));
        }
      };
      window.addEventListener("message", handleMessage);
      window.parent.postMessage({ type: "clubhouse:form:ready", slug: form.slug }, "*");
      return () => window.removeEventListener("message", handleMessage);
    }
    return undefined;
  }, [form.slug]);

  // Auto-resize embedded iframe via postMessage
  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof window === "undefined") return;
    const notify = () => {
      const height = Math.ceil(node.getBoundingClientRect().height + (embedded ? 16 : 32));
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "clubhouse:form:resize", slug: form.slug, height }, "*");
      }
    };
    notify();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => notify());
      observer.observe(node);
      return () => observer.disconnect();
    }
    const timer = window.setInterval(notify, 500);
    return () => window.clearInterval(timer);
  }, [embedded, form.slug, done, error]);

  const setFieldValue = (id: string, val: string | boolean | string[]) => {
    setValues((prev) => ({ ...prev, [id]: val }));
  };

  const toggleMultiOption = (fieldId: string, optionId: string) => {
    setValues((prev) => {
      const current = Array.isArray(prev[fieldId]) ? (prev[fieldId] as string[]) : [];
      const next = current.includes(optionId)
        ? current.filter((x) => x !== optionId)
        : [...current, optionId];
      return { ...prev, [fieldId]: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    if (!idempotencyKey.current) {
      idempotencyKey.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `sub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
    const ownTracking = parseAllowlistedTrackingParams(params);
    let storedTracking: Partial<LeadAttribution> = {};
    if (typeof window !== "undefined") {
      try {
        const raw = window.sessionStorage.getItem(TRACKING_STORAGE_KEY);
        if (raw) storedTracking = sanitizeLeadAttribution(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        storedTracking = {};
      }
    }
    const sanitizedSelfUrl = typeof window !== "undefined" ? sanitizeTrackingUrl(window.location.href) : undefined;
    const sanitizedReferrer = typeof document !== "undefined" ? sanitizeTrackingUrl(document.referrer) : undefined;
    // Parent-page tracking (received via postMessage in cross-origin embed) takes precedence over the iframe's own URL.
    const attribution: LeadAttribution = sanitizeLeadAttribution({
      ...storedTracking,
      ...ownTracking,
      referrer: sanitizedReferrer,
      landing_page: sanitizedSelfUrl,
      page_url: sanitizedSelfUrl,
      ...(parentAttribution || {}),
      form_id: form.id,
      form_slug: form.slug,
      form_name: form.name,
      capture_surface: embedded ? "embedded" : "hosted",
      submitted_at: new Date().toISOString(),
      ...(isTestMode ? { is_test: true } : {}),
    });

    try {
      const qs = new URLSearchParams();
      if (preview) qs.set("preview", "1");
      if (isTestMode) qs.set("test", "1");
      const querySuffix = qs.size > 0 ? `?${qs.toString()}` : "";
      const res = await fetch(
        `/api/crm/forms/public/${encodeURIComponent(form.slug)}${querySuffix}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            idempotency_key: idempotencyKey.current,
            company_website: honeypot,
            values,
            attribution,
          }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Could not submit the form. Please check your entries.");
      }

      if (data?.redirect_url) {
        const targetUrl = data.redirect_url.startsWith("/")
          ? `${window.location.origin}${data.redirect_url}`
          : data.redirect_url;
        setDone({
          title: data.thank_you?.title || "Redirecting to Booking…",
          message: "Taking you straight to available times with your details pre-filled.",
          redirectUrl: targetUrl,
        });
        if (window.top && window.top !== window) {
          try {
            window.top.location.href = targetUrl;
          } catch {
            window.location.href = targetUrl;
          }
        } else {
          window.location.href = targetUrl;
        }
        return;
      }

      setDone({
        title: data?.thank_you?.title || "Thank You",
        message: data?.thank_you?.message || "Your submission has been received. Our team will follow up shortly.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit form.");
    } finally {
      setSubmitting(false);
    }
  };

  const surfaceStyles =
    surface === "light-site"
      ? {
          pageBg: embedded ? "transparent" : "#f5f4f0",
          cardBg: "#ffffff",
          cardColor: "#18181b",
          cardBorder: "rgba(24,24,27,0.12)",
          inputBg: "#f4f4f5",
          inputColor: "#18181b",
          inputBorder: "#d4d4d8",
          muted: "#52525b",
          accent: "#b89844",
        }
      : surface === "dark-site"
        ? {
            pageBg: embedded ? "transparent" : "#0b0b0c",
            cardBg: "#141416",
            cardColor: "#f4f4f5",
            cardBorder: "rgba(255,255,255,0.12)",
            inputBg: "#202024",
            inputColor: "#f4f4f5",
            inputBorder: "#323238",
            muted: "#a1a1aa",
            accent: "#f1e5ad",
          }
        : {
            pageBg: embedded
              ? "transparent"
              : "radial-gradient(circle at 20% 0%, rgba(241,229,173,0.10), transparent 46%), #0f0e0e",
            cardBg: "linear-gradient(160deg, rgba(35,33,30,0.94), rgba(20,19,18,0.97))",
            cardColor: "#faf6e8",
            cardBorder: "rgba(241,229,173,0.30)",
            inputBg: "rgba(241,229,173,0.06)",
            inputColor: "#faf6e8",
            inputBorder: "rgba(241,229,173,0.20)",
            muted: "#a8a3a0",
            accent: "#f1e5ad",
          };

  const renderField = (field: LeadFormField) => {
    const def = field.custom_definition_id ? customDefsById.get(field.custom_definition_id) : undefined;
    const options =
      field.kind === "custom" && def
        ? def.options.filter((o) => !o.archived).map((o) => ({ id: o.id, label: o.label }))
        : field.options || [];

    const inputStyle: React.CSSProperties = {
      width: "100%",
      padding: "10px 12px",
      borderRadius: 10,
      border: `1px solid ${surfaceStyles.inputBorder}`,
      background: surfaceStyles.inputBg,
      color: surfaceStyles.inputColor,
      fontSize: 14,
      outline: "none",
    };

    const currentVal = values[field.id];

    if (field.type === "textarea") {
      return (
        <textarea
          id={`field-${field.id}`}
          rows={3}
          required={field.required}
          placeholder={field.placeholder}
          value={typeof currentVal === "string" ? currentVal : ""}
          onChange={(e) => setFieldValue(field.id, e.target.value)}
          style={{ ...inputStyle, resize: "vertical" }}
        />
      );
    }

    if (field.type === "select") {
      return (
        <select
          id={`field-${field.id}`}
          required={field.required}
          value={typeof currentVal === "string" ? currentVal : ""}
          onChange={(e) => setFieldValue(field.id, e.target.value)}
          style={inputStyle}
        >
          <option value="">{field.placeholder || "Select an option…"}</option>
          {options.map((opt) => (
            <option key={opt.id} value={opt.id} style={{ color: "#18181b", background: "#ffffff" }}>
              {opt.label}
            </option>
          ))}
        </select>
      );
    }

    if (field.type === "multi_select") {
      const selectedList = Array.isArray(currentVal) ? currentVal : [];
      return (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {options.map((opt) => {
            const active = selectedList.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleMultiOption(field.id, opt.id)}
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: `1px solid ${active ? surfaceStyles.accent : surfaceStyles.inputBorder}`,
                  background: active ? "rgba(241,229,173,0.18)" : surfaceStyles.inputBg,
                  color: active ? surfaceStyles.accent : surfaceStyles.inputColor,
                }}
              >
                {active ? "✓ " : ""}
                {opt.label}
              </button>
            );
          })}
        </div>
      );
    }

    if (field.type === "boolean") {
      const checked = currentVal === true;
      return (
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          <input
            id={`field-${field.id}`}
            type="checkbox"
            checked={checked}
            onChange={(e) => setFieldValue(field.id, e.target.checked)}
          />
          <span>{field.placeholder || "Yes"}</span>
        </label>
      );
    }

    return (
      <input
        id={`field-${field.id}`}
        type={field.type === "tel" ? "tel" : field.type}
        required={field.required}
        placeholder={field.placeholder}
        min={field.type === "number" && field.target_key === "age" ? 1 : undefined}
        max={field.type === "number" && field.target_key === "age" ? 120 : undefined}
        value={typeof currentVal === "string" ? currentVal : ""}
        onChange={(e) => setFieldValue(field.id, e.target.value)}
        style={inputStyle}
      />
    );
  };

  return (
    <div
      style={{
        minHeight: embedded ? "auto" : "100vh",
        background: surfaceStyles.pageBg,
        display: "flex",
        alignItems: embedded ? "flex-start" : "center",
        justifyContent: "center",
        padding: embedded ? "8px 4px" : "28px 16px",
        fontFamily: "var(--font-body), Inter, system-ui, sans-serif",
      }}
    >
      <div
        ref={containerRef}
        style={{
          width: "100%",
          maxWidth: 560,
          borderRadius: 18,
          border: `1px solid ${surfaceStyles.cardBorder}`,
          background: surfaceStyles.cardBg,
          color: surfaceStyles.cardColor,
          padding: embedded ? "22px 20px" : "28px 26px",
          boxShadow: embedded ? "none" : "0 20px 50px -20px rgba(0,0,0,0.45)",
        }}
      >
        <p
          style={{
            fontSize: 12,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: "0.18em",
            color: surfaceStyles.accent,
            margin: 0,
          }}
        >
          {form.tenant_name} · {form.location_name}
        </p>

        <h1
          style={{
            fontFamily: "var(--font-display), Oswald, system-ui, sans-serif",
            fontSize: 26,
            fontWeight: 700,
            letterSpacing: "0.02em",
            margin: "6px 0 0",
            lineHeight: 1.15,
          }}
        >
          {form.headline || form.name}
        </h1>

        {form.subheadline && (
          <p style={{ fontSize: 13, color: surfaceStyles.muted, margin: "8px 0 0", lineHeight: 1.5 }}>
            {form.subheadline}
          </p>
        )}

        {isTestMode && (
          <div
            role="status"
            style={{
              marginTop: 12,
              padding: "8px 12px",
              borderRadius: 10,
              border: "1px solid rgba(240,184,108,0.45)",
              background: "rgba(240,184,108,0.12)",
              color: "#f0b86c",
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            <strong>Test verification mode:</strong> Submissions here verify CRM attribution and contact capture, and are automatically excluded from ROAS reporting.
          </div>
        )}

        {done ? (
          <div
            role="status"
            style={{
              marginTop: 22,
              padding: "20px 18px",
              borderRadius: 14,
              border: `1px solid ${surfaceStyles.cardBorder}`,
              background: surfaceStyles.inputBg,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: "#a8c67f", fontWeight: 700, fontSize: 16 }}>
              <CheckCircle2 size={20} />
              <span>{done.title}</span>
            </div>
            <p style={{ fontSize: 13, color: surfaceStyles.muted, margin: "8px 0 0", lineHeight: 1.5 }}>
              {done.message}
            </p>
            {done.redirectUrl && (
              <a
                href={done.redirectUrl}
                target="_top"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 14,
                  padding: "10px 16px",
                  borderRadius: 10,
                  background: "linear-gradient(135deg, #f1e5ad 0%, #cdb778 100%)",
                  color: "#2b2416",
                  fontWeight: 700,
                  fontSize: 13,
                  textDecoration: "none",
                }}
              >
                Continue to Calendar
                <ArrowRight size={15} />
              </a>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ marginTop: 20 }}>
            {/* Honeypot spam trap — hidden from real visitors */}
            <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}>
              <label htmlFor="company-website-hp">Company Website</label>
              <input
                id="company-website-hp"
                name="company_website"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: 12,
              }}
            >
              {enabledFields.map((field) => (
                <div
                  key={field.id}
                  style={{ gridColumn: field.half_width ? "span 1" : "1 / -1" }}
                >
                  <label
                    htmlFor={`field-${field.id}`}
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      marginBottom: 5,
                      color: surfaceStyles.cardColor,
                    }}
                  >
                    {field.label}
                    {field.required && <span style={{ color: "#d4af37", marginLeft: 3 }}>*</span>}
                  </label>
                  {renderField(field)}
                </div>
              ))}
            </div>

            {error && (
              <div
                role="alert"
                style={{
                  marginTop: 14,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(239, 68, 68, 0.14)",
                  border: "1px solid rgba(239, 68, 68, 0.35)",
                  color: "#fca5a5",
                  fontSize: 13,
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              style={{
                marginTop: 18,
                width: "100%",
                padding: "12px 16px",
                borderRadius: 11,
                border: 0,
                background: "linear-gradient(135deg, #f1e5ad 0%, #cdb778 100%)",
                color: "#2b2416",
                fontWeight: 700,
                fontSize: 14,
                cursor: submitting ? "wait" : "pointer",
                opacity: submitting ? 0.7 : 1,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
              }}
            >
              {submitting ? "Submitting…" : form.submit_label || "Submit"}
              {!submitting && <ArrowRight size={16} />}
            </button>

            {form.styling?.show_powered_by !== false && (
              <p
                style={{
                  marginTop: 12,
                  marginBottom: 0,
                  fontSize: 12,
                  color: surfaceStyles.muted,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                }}
              >
                <ShieldCheck size={13} />
                Powered by Clubhouse · Protected against spam
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
