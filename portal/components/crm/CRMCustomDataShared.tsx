"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CUSTOM_TYPES, type CustomDefinition, type CustomFolder, type CustomSnapshot, type CustomValue, type CustomType } from "@/lib/crm/custom-data";
import "./custom-data.css";

export type CustomScope = Exclude<CustomDefinition["scope"], "location">;
export type { CustomType };
export type CustomData = Pick<CustomSnapshot, "definitions" | "folders" | "values" | "manage">;
export type CustomOption = CustomDefinition["options"][number];
export type CustomDataProps = { locationId: string; preview: boolean };
export type LocationValueUsage = {
  definition_id: string;
  key: string;
  label: string;
  scope: string;
  has_stored_value: boolean;
  workflows: Array<{ id: string; name: string; status: string }>;
  templates: number;
  smart_lists: number;
};
export { CUSTOM_TYPES };
export const typeLabel = (value: string) => value.replaceAll("_", " ");
export const valueLabel = (value: unknown) => value === "" ? "Empty string" : Array.isArray(value) && value.length === 0 ? "Empty selection" : value === false ? "False" : value === 0 ? "Zero" : String(value);

export function useCustomCatalog({ locationId, preview }: CustomDataProps, scope?: CustomScope, subjectId?: string) {
  const [catalog, setCatalog] = useState<CustomData | null>(null);
  const [loadedUrl, setLoadedUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const query = new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}) });
  if (scope && subjectId) { query.set("scope", scope); query.set("subject_id", subjectId); }
  const url = `/api/crm/custom-data?${query.toString()}`;
  const reload = useCallback(async () => {
    const requestId = ++sequence.current;
    setLoading(true); setError("");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000), credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const payload = await response.json() as { data?: CustomData; error?: string };
      if (requestId !== sequence.current) return null;
      if (!response.ok || !payload.data) throw new Error(payload.error || `Custom data unavailable (${response.status}).`);
      setCatalog(payload.data); setLoadedUrl(url); return payload.data;
    } catch (e) {
      if (requestId === sequence.current) setError(e instanceof Error ? e.message : "Custom data unavailable.");
      return null;
    } finally { if (requestId === sequence.current) setLoading(false); }
  }, [url]);
  useEffect(() => { setCatalog(null); setLoadedUrl(""); void reload(); return () => { sequence.current++; }; }, [reload, locationId, preview, scope, subjectId]);
  const post = useCallback(async (command: Record<string, unknown>) => {
    const query = new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}) });
    const response = await fetch(`/api/crm/custom-data?${query.toString()}`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ location_id: locationId, command }),
    });
    const payload = await response.json() as {
      data?: CustomData;
      error?: string;
      preview?: { text: string; errors: string[] };
      usage?: LocationValueUsage;
    };
    if (response.status === 409) throw Object.assign(new Error(payload.error || "This value changed elsewhere. Refresh before saving; your draft is retained."), { conflict: true });
    if (!response.ok || payload.error) throw new Error(payload.error || `Custom data action failed (${response.status}).`);
    return payload;
  }, [locationId, preview]);
  return { catalog: loadedUrl === url ? catalog : null, loading, error, reload, post };
}

export function snapshotValues(catalog: CustomData | null) {
  return catalog?.values ?? ([] as CustomValue[]);
}
export type { CustomDefinition, CustomFolder, CustomSnapshot, CustomValue };
