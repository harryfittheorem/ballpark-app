import {
  buildHierarchyIndex,
  resolveAttributionAgainstHierarchy,
  sanitizeLeadAttribution,
  type HierarchyAdRow,
  type HierarchyIndex,
  type HierarchyMatchStatus,
} from "./attribution";
import type { LeadAttribution, LeadFormSourceKind } from "./forms-types";

export interface RawSubmissionRow {
  id: string;
  form_id: string | null;
  form_name?: string | null;
  source_kind: LeadFormSourceKind | string;
  dedupe_action: string;
  contact_id: string | null;
  thread_id: string | null;
  opportunity_id: string | null;
  attribution: LeadAttribution | Record<string, unknown> | null;
  created_at: string;
}

export interface ContactSubmissionTouch {
  id: string;
  submitted_at: string;
  recorded_at: string;
  source_kind: string;
  source_label: string;
  dedupe_action: string;
  is_test: boolean;
  is_organic: boolean;
  form_id: string | null;
  form_name: string | null;
  page_id: string | null;
  page_name: string | null;
  platform: string | null;
  capture_surface: string | null;
  fb_leadgen_id: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  ad_id: string | null;
  ad_name: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  landing_page: string | null;
  referrer: string | null;
  hierarchy_status: HierarchyMatchStatus;
  missing_reason: string | null;
  saved_ad_href: string | null;
}

export interface ContactAttributionSummary {
  original_acquisition: ContactSubmissionTouch | null;
  later_submissions: ContactSubmissionTouch[];
  test_submissions_count: number;
}

function sourceLabelFor(sourceKind: string, attr: LeadAttribution, formName: string | null): string {
  if (sourceKind === "facebook_lead_ad") {
    const plat = attr.fb_platform?.toLowerCase() === "instagram" || attr.fb_platform?.toLowerCase() === "ig"
      ? "Instagram Lead Form"
      : "Facebook Lead Form";
    return attr.fb_is_organic ? `${plat} (Organic)` : plat;
  }
  if (sourceKind === "website_form") {
    if (attr.capture_surface === "embedded") return formName ? `Embedded Form · ${formName}` : "Embedded Website Form";
    return formName ? `Website Form · ${formName}` : "Hosted Website Form";
  }
  return formName || "Direct / Native Inquiry";
}

function effectiveTimestamp(row: RawSubmissionRow, attr: LeadAttribution): string {
  if (attr.submitted_at && Number.isFinite(Date.parse(attr.submitted_at))) {
    return new Date(attr.submitted_at).toISOString();
  }
  return row.created_at;
}

/**
 * Pure builder: computes immutable Original Acquisition (earliest non-test submission)
 * and a dated history of later submissions (never letting a second submission replace the first).
 */
export function buildContactAttributionView(
  rows: RawSubmissionRow[],
  hierarchy: HierarchyIndex | null,
  locationId: string
): ContactAttributionSummary {
  const touches: ContactSubmissionTouch[] = rows.map((row) => {
    const sanitized = sanitizeLeadAttribution(row.attribution || {});
    const resolved = resolveAttributionAgainstHierarchy(sanitized, hierarchy, row.source_kind);
    const attr = resolved.attribution;
    const formName = row.form_name || attr.fb_form_name || attr.form_name || null;
    const submittedAt = effectiveTimestamp(row, attr);
    const adId = resolved.matched_ad_id || attr.fb_ad_id || null;
    const savedAdHref =
      resolved.status === "matched" && resolved.matched_ad_id
        ? `/owner/marketing?tab=ads&view=creatives&ad_id=${encodeURIComponent(resolved.matched_ad_id)}&location=${encodeURIComponent(locationId)}`
        : null;

    return {
      id: row.id,
      submitted_at: submittedAt,
      recorded_at: row.created_at,
      source_kind: row.source_kind,
      source_label: sourceLabelFor(row.source_kind, attr, formName),
      dedupe_action: row.dedupe_action,
      is_test: Boolean(attr.is_test),
      is_organic: Boolean(attr.fb_is_organic),
      form_id: row.form_id || attr.fb_form_id || null,
      form_name: formName,
      page_id: attr.fb_page_id || null,
      page_name: attr.fb_page_name || null,
      platform: attr.fb_platform || null,
      capture_surface: attr.capture_surface || null,
      fb_leadgen_id: attr.fb_leadgen_id || null,
      campaign_id: resolved.matched_campaign_id || attr.fb_campaign_id || null,
      campaign_name: attr.fb_campaign || attr.utm_campaign || null,
      adset_id: resolved.matched_adset_id || attr.fb_adset_id || null,
      adset_name: attr.fb_adset || attr.utm_term || null,
      ad_id: adId,
      ad_name: attr.fb_ad || attr.utm_content || null,
      utm_source: attr.utm_source || null,
      utm_medium: attr.utm_medium || null,
      utm_campaign: attr.utm_campaign || null,
      utm_content: attr.utm_content || null,
      utm_term: attr.utm_term || null,
      landing_page: attr.landing_page || attr.page_url || null,
      referrer: attr.referrer || null,
      hierarchy_status: resolved.status,
      missing_reason: resolved.missing_reason,
      saved_ad_href: savedAdHref,
    };
  });

  // Sort chronologically by submitted_at, then recorded_at, then id for determinism.
  touches.sort((a, b) => {
    const tA = Date.parse(a.submitted_at) || 0;
    const tB = Date.parse(b.submitted_at) || 0;
    if (tA !== tB) return tA - tB;
    const rA = Date.parse(a.recorded_at) || 0;
    const rB = Date.parse(b.recorded_at) || 0;
    if (rA !== rB) return rA - rB;
    return a.id.localeCompare(b.id);
  });

  const nonTest = touches.filter((t) => !t.is_test);
  const testCount = touches.length - nonTest.length;
  const original = nonTest[0] ?? null;
  const later = touches.filter((t) => !original || t.id !== original.id);

  return {
    original_acquisition: original,
    later_submissions: later,
    test_submissions_count: testCount,
  };
}

/**
 * Server-side loader for Contact Workspace attribution (reads saved snapshots only — zero Meta calls).
 */
export async function loadContactAttributionSummary(params: {
  locationId: string;
  contactId: string;
  threadIds: string[];
  preview: boolean;
}): Promise<ContactAttributionSummary> {
  const { locationId, contactId, threadIds, preview } = params;
  const empty: ContactAttributionSummary = {
    original_acquisition: null,
    later_submissions: [],
    test_submissions_count: 0,
  };

  if (preview) {
    try {
      const { assertUUID, literal, localSQL, previewReady } = await import("./local");
      if (!previewReady()) return empty;
      const loc = assertUUID(locationId);
      const contactIds = [...new Set([contactId, ...threadIds.map((t) => `thread:${t}`)])];
      const rows = (await localSQL(
        `SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', s.id, 'form_id', s.form_id, 'form_name', f.name,
          'source_kind', s.source_kind, 'dedupe_action', s.dedupe_action,
          'contact_id', s.contact_id, 'thread_id', s.thread_id,
          'opportunity_id', s.opportunity_id, 'attribution', s.attribution,
          'created_at', s.created_at
        ) ORDER BY s.created_at ASC), '[]'::jsonb)
        FROM public.crm_lead_form_submissions s
        LEFT JOIN public.crm_lead_forms f ON f.id = s.form_id
        WHERE s.location_id = '${loc}'::uuid
          AND (s.contact_id = ANY(ARRAY(SELECT jsonb_array_elements_text(${literal(contactIds)})))
            OR (s.thread_id IS NOT NULL AND s.thread_id::text = ANY(ARRAY(SELECT jsonb_array_elements_text(${literal(threadIds)})))))`
      )) as RawSubmissionRow[] | null;
      return buildContactAttributionView(Array.isArray(rows) ? rows : [], null, locationId);
    } catch {
      return empty;
    }
  }

  try {
    const [{ createServiceClient }, { loadScopedReportingMap }, { accountForLocation }, { savedReportKey }] = await Promise.all([
      import("../supabase/serviceClient"),
      import("../marketing/adAccountLinkStore"),
      import("../marketing/accounts"),
      import("../marketing/meta/savedReports"),
    ]);
    const db = createServiceClient();
    const contactIds = [...new Set([contactId, ...threadIds.map((t) => `thread:${t}`)])];

    // Fetch submissions matching either thread_id or contact_id within this location.
    const queries: PromiseLike<{ data: unknown[] | null; error: unknown }>[] = [
      db
        .from("crm_lead_form_submissions")
        .select("id, form_id, source_kind, dedupe_action, contact_id, thread_id, opportunity_id, attribution, created_at")
        .eq("location_id", locationId)
        .in("contact_id", contactIds)
        .order("created_at", { ascending: true }),
    ];
    if (threadIds.length > 0) {
      queries.push(
        db
          .from("crm_lead_form_submissions")
          .select("id, form_id, source_kind, dedupe_action, contact_id, thread_id, opportunity_id, attribution, created_at")
          .eq("location_id", locationId)
          .in("thread_id", threadIds)
          .order("created_at", { ascending: true })
      );
    }

    const [subResults, mapResult] = await Promise.all([
      Promise.all(queries),
      loadScopedReportingMap([locationId]).catch(() => ({ map: {} as Record<string, string>, error: null })),
    ]);

    const seen = new Map<string, RawSubmissionRow>();
    for (const res of subResults) {
      if (Array.isArray(res.data)) {
        for (const item of res.data as RawSubmissionRow[]) {
          if (item?.id && !seen.has(item.id)) seen.set(item.id, item);
        }
      }
    }
    const rows = [...seen.values()];
    if (rows.length === 0) return empty;

    // Resolve website form names if any form_ids exist
    const formIds = [...new Set(rows.map((r) => r.form_id).filter((id): id is string => Boolean(id)))];
    const formNames = new Map<string, string>();
    if (formIds.length > 0) {
      const { data: forms } = await db
        .from("crm_lead_forms")
        .select("id, name")
        .eq("location_id", locationId)
        .in("id", formIds);
      for (const f of (forms as { id: string; name: string }[] | null) || []) {
        formNames.set(f.id, f.name);
      }
    }
    for (const row of rows) {
      if (row.form_id && formNames.has(row.form_id)) {
        row.form_name = formNames.get(row.form_id);
      }
    }

    // Load saved Meta ad hierarchy (zero live Meta API calls)
    let hierarchy: HierarchyIndex | null = null;
    const accountId = accountForLocation(locationId, mapResult.map);
    if (accountId) {
      const { data: snap } = await db
        .from("marketing_report_snapshots")
        .select("payload")
        .eq("cache_key", savedReportKey(accountId, "ads-daily"))
        .maybeSingle();
      const adRows = (snap as { payload?: { value?: { rows?: HierarchyAdRow[] } } } | null)?.payload?.value?.rows;
      if (Array.isArray(adRows) && adRows.length > 0) {
        hierarchy = buildHierarchyIndex(adRows);
      }
    }

    return buildContactAttributionView(rows, hierarchy, locationId);
  } catch {
    return empty;
  }
}
