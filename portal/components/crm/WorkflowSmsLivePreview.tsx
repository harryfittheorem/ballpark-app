"use client";

import { useMemo } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { useCustomCatalog } from "./CRMCustomDataShared";
import { resolveWorkflowSmsWithGuard } from "@/lib/crm/workflow-merge";

type Props = {
  locationId: string;
  locationName: string;
  preview: boolean;
  text: string;
  sampleContactName?: string;
};

export default function WorkflowSmsLivePreview({
  locationId,
  locationName,
  preview,
  text,
  sampleContactName = "Alex",
}: Props) {
  const { catalog, loading, error, reload } = useCustomCatalog({ locationId, preview });

  const trimmed = String(text || "").trim();

  const resolved = useMemo(() => {
    if (!trimmed) return null;
    return resolveWorkflowSmsWithGuard(trimmed, {
      contactName: sampleContactName,
      contactMatched: true,
      locationName: locationName || "Location",
      locationId,
      definitions: catalog?.definitions ?? [],
      values: catalog?.values ?? [],
    });
  }, [trimmed, sampleContactName, locationName, locationId, catalog]);

  if (!trimmed) return null;

  return (
    <div
      data-testid="workflow-sms-live-preview"
      style={{
        display: "grid",
        gap: 6,
        padding: "10px 12px",
        borderRadius: 8,
        border: "1px solid var(--cg-border)",
        background: "var(--cg-surface-subtle, rgba(0, 0, 0, 0.02))",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.05em",
            color: "var(--cg-muted)",
            textTransform: "uppercase",
          }}
        >
          Live SMS preview
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 11, color: "var(--cg-muted)" }}>
            Sample contact: {sampleContactName}
          </span>
          <button
            type="button"
            className="cg-button"
            disabled={loading}
            onClick={() => void reload()}
            title="Refresh saved location custom values"
            style={{ padding: "2px 7px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
          >
            <RefreshCw size={11} />
            {loading ? "Loading…" : "Refresh values"}
          </button>
        </div>
      </div>

      {error && (
        <p style={{ margin: 0, fontSize: 12, color: "var(--cg-danger, #b91c1c)" }}>
          Could not load location custom values: {error}
        </p>
      )}

      {resolved && !resolved.ok && (
        <div
          role="alert"
          style={{
            display: "grid",
            gap: 4,
            padding: "8px 10px",
            borderRadius: 6,
            background: "rgba(185, 28, 28, 0.08)",
            color: "var(--cg-danger, #b91c1c)",
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
            <AlertTriangle size={14} />
            <span>Send blocked — unresolved or malformed merge token(s)</span>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {resolved.errors.map((err, i) => (
              <li key={`${i}:${err}`}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {resolved && resolved.ok && (
        <>
          <div
            aria-live="polite"
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              background: "var(--cg-surface, #ffffff)",
              border: "1px solid var(--cg-border)",
              fontSize: 13,
              lineHeight: 1.45,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {resolved.text}
          </div>

          {resolved.warnings.length > 0 ? (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 6,
                padding: "6px 8px",
                borderRadius: 6,
                background: "rgba(217, 119, 6, 0.1)",
                color: "#92400e",
                fontSize: 12,
              }}
            >
              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>Unset field(s): {resolved.warnings.join(", ")}</span>
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11,
                color: "var(--cg-success, #15803d)",
              }}
            >
              <CheckCircle2 size={12} />
              <span>All merge tokens resolved using this location&apos;s saved values.</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
