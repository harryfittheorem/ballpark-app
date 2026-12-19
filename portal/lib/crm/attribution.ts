import type { LeadAttribution } from "./forms-types";

/**
 * Copyable Meta Ads URL Parameters template carrying both human-readable UTMs
 * and stable Meta object IDs so website & embedded forms link deterministically
 * to saved Ads Manager rows without relying on ad names alone.
 */
export const META_DYNAMIC_URL_PARAMS =
  "utm_source=meta&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}&fb_campaign_id={{campaign.id}}&fb_adset_id={{adset.id}}&fb_ad_id={{ad.id}}";

export const TRACKING_STORAGE_KEY = "clubhouse_lead_tracking_v1";

/** Allowlisted query parameters forwarded from parent pages to cross-origin iframes. */
export const ALLOWLISTED_TRACKING_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "fb_campaign_id",
  "fb_adset_id",
  "fb_ad_id",
  "fb_placement",
  "campaign_id",
  "adset_id",
  "ad_id",
  "meta_campaign_id",
  "meta_adset_id",
  "meta_ad_id",
  "placement",
] as const;

const SAFE_META_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const UNRESOLVED_MACRO_RE = /\{\{[^}]+\}\}/;
const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_LIKE_RE = /^\+?[0-9][0-9\s().-]{7,18}$/;

export interface HierarchyAdRow {
  id: string;
  name?: string | null;
  adset_id?: string | null;
  adset_name?: string | null;
  campaign_id?: string | null;
  campaign_name?: string | null;
  date?: string;
}

export interface HierarchyIndex {
  ads: Map<string, {
    id: string;
    name: string | null;
    adset_ids: Set<string>;
    adset_name: string | null;
    campaign_ids: Set<string>;
    campaign_name: string | null;
    latest_date: string;
  }>;
  adsets: Map<string, {
    id: string;
    name: string | null;
    campaign_ids: Set<string>;
    campaign_name: string | null;
    latest_date: string;
  }>;
  campaigns: Map<string, {
    id: string;
    name: string | null;
    latest_date: string;
  }>;
}

export function isValidMetaObjectId(value: unknown): value is string {
  return typeof value === "string" && SAFE_META_ID_RE.test(value.trim());
}

/**
 * Strip query strings, fragments, and credentials from landing_page/referrer URLs
 * so arbitrary query parameters, tokens, or personal data never enter tracking fields.
 */
export function sanitizeTrackingUrl(raw: unknown, maxLen = 500): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    if (parsed.username || parsed.password) return undefined;
    const clean = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, parsed.pathname === "/" ? "/" : "");
    return clean.slice(0, maxLen);
  } catch {
    return undefined;
  }
}

/**
 * Clean a text tracking field while rejecting obvious PII (emails/phones)
 * and unresolved template macros.
 */
export function sanitizeTrackingText(raw: unknown, maxLen = 200): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (EMAIL_LIKE_RE.test(trimmed)) return undefined;
  if (PHONE_LIKE_RE.test(trimmed)) return undefined;
  return trimmed.slice(0, maxLen);
}

/**
 * Sanitize a Meta object ID parameter (campaign, adset, ad, page, form, leadgen).
 * Rejects unresolved macros like `{{ad.id}}`, PII, and unsafe characters.
 */
export function sanitizeMetaId(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed || UNRESOLVED_MACRO_RE.test(trimmed)) return undefined;
  return SAFE_META_ID_RE.test(trimmed) ? trimmed : undefined;
}

export function hasUnresolvedMacro(raw: unknown): boolean {
  return typeof raw === "string" && UNRESOLVED_MACRO_RE.test(raw);
}

/**
 * Extract only allowlisted tracking parameters from a URLSearchParams or query string.
 */
export function parseAllowlistedTrackingParams(search: string | URLSearchParams): Partial<LeadAttribution> {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const out: Partial<LeadAttribution> = {};

  const utmSource = sanitizeTrackingText(params.get("utm_source"));
  const utmMedium = sanitizeTrackingText(params.get("utm_medium"));
  const utmCampaign = sanitizeTrackingText(params.get("utm_campaign"));
  const utmContent = sanitizeTrackingText(params.get("utm_content"));
  const utmTerm = sanitizeTrackingText(params.get("utm_term"));
  const placement = sanitizeTrackingText(params.get("fb_placement") ?? params.get("placement"));

  if (utmSource) out.utm_source = utmSource;
  if (utmMedium) out.utm_medium = utmMedium;
  if (utmCampaign) out.utm_campaign = utmCampaign;
  if (utmContent) out.utm_content = utmContent;
  if (utmTerm) out.utm_term = utmTerm;
  if (placement) out.fb_placement = placement;

  const rawAdId = params.get("fb_ad_id") ?? params.get("meta_ad_id") ?? params.get("ad_id");
  const rawAdsetId = params.get("fb_adset_id") ?? params.get("meta_adset_id") ?? params.get("adset_id");
  const rawCampaignId = params.get("fb_campaign_id") ?? params.get("meta_campaign_id") ?? params.get("campaign_id");

  const adId = sanitizeMetaId(rawAdId);
  const adsetId = sanitizeMetaId(rawAdsetId);
  const campaignId = sanitizeMetaId(rawCampaignId);

  if (adId) out.fb_ad_id = adId;
  if (adsetId) out.fb_adset_id = adsetId;
  if (campaignId) out.fb_campaign_id = campaignId;

  if (hasUnresolvedMacro(rawAdId) || hasUnresolvedMacro(rawAdsetId) || hasUnresolvedMacro(rawCampaignId)) {
    out.missing_reason = "Unresolved Meta URL macro (e.g. {{ad.id}}) was received instead of a numeric Meta ID.";
  }

  return out;
}

/**
 * Normalize and sanitize a LeadAttribution object for server-side persistence.
 */
export function sanitizeLeadAttribution(input?: Partial<LeadAttribution> | Record<string, unknown> | null): LeadAttribution {
  if (!input || typeof input !== "object") return {};
  const src = input as Record<string, unknown>;
  const result: LeadAttribution = {};

  const utmSource = sanitizeTrackingText(src.utm_source);
  const utmMedium = sanitizeTrackingText(src.utm_medium);
  const utmCampaign = sanitizeTrackingText(src.utm_campaign);
  const utmTerm = sanitizeTrackingText(src.utm_term);
  const utmContent = sanitizeTrackingText(src.utm_content);
  const fbPlatform = sanitizeTrackingText(src.fb_platform, 80);
  const fbPlacement = sanitizeTrackingText(src.fb_placement, 120);
  const fbCampaign = sanitizeTrackingText(src.fb_campaign);
  const fbAdset = sanitizeTrackingText(src.fb_adset);
  const fbAd = sanitizeTrackingText(src.fb_ad);
  const fbPageName = sanitizeTrackingText(src.fb_page_name);
  const fbFormName = sanitizeTrackingText(src.fb_form_name);
  const formName = sanitizeTrackingText(src.form_name);
  const formSlug = sanitizeTrackingText(src.form_slug, 100);
  const formId = typeof src.form_id === "string" && src.form_id.trim() ? src.form_id.trim().slice(0, 80) : undefined;
  const missingReason = sanitizeTrackingText(src.missing_reason, 280);

  if (utmSource) result.utm_source = utmSource;
  if (utmMedium) result.utm_medium = utmMedium;
  if (utmCampaign) result.utm_campaign = utmCampaign;
  if (utmTerm) result.utm_term = utmTerm;
  if (utmContent) result.utm_content = utmContent;
  if (fbPlatform) result.fb_platform = fbPlatform;
  if (fbPlacement) result.fb_placement = fbPlacement;
  if (fbCampaign) result.fb_campaign = fbCampaign;
  if (fbAdset) result.fb_adset = fbAdset;
  if (fbAd) result.fb_ad = fbAd;
  if (fbPageName) result.fb_page_name = fbPageName;
  if (fbFormName) result.fb_form_name = fbFormName;
  if (formName) result.form_name = formName;
  if (formSlug) result.form_slug = formSlug;
  if (formId) result.form_id = formId;
  if (missingReason) result.missing_reason = missingReason;

  // Sanitized URLs: strip query strings & fragments to prevent arbitrary query strings or PII.
  const landingPage = sanitizeTrackingUrl(src.landing_page ?? src.page_url);
  const referrer = sanitizeTrackingUrl(src.referrer);
  if (landingPage) {
    result.landing_page = landingPage;
    result.page_url = landingPage;
  }
  if (referrer) result.referrer = referrer;

  // Strict numeric Meta IDs (also accept legacy alias keys when posted from web forms).
  const fbPageId = sanitizeMetaId(src.fb_page_id);
  const fbFormId = sanitizeMetaId(src.fb_form_id);
  const fbLeadgenId = sanitizeMetaId(src.fb_leadgen_id);
  const fbAdId = sanitizeMetaId(src.fb_ad_id ?? src.meta_ad_id ?? src.ad_id);
  const fbAdsetId = sanitizeMetaId(src.fb_adset_id ?? src.meta_adset_id ?? src.adset_id);
  const fbCampaignId = sanitizeMetaId(src.fb_campaign_id ?? src.meta_campaign_id ?? src.campaign_id);
  const fbWebhookAdgroupId = sanitizeMetaId(src.fb_webhook_adgroup_id);

  if (fbPageId) result.fb_page_id = fbPageId;
  if (fbFormId) result.fb_form_id = fbFormId;
  if (fbLeadgenId) result.fb_leadgen_id = fbLeadgenId;
  if (fbAdId) result.fb_ad_id = fbAdId;
  if (fbAdsetId) result.fb_adset_id = fbAdsetId;
  if (fbCampaignId) result.fb_campaign_id = fbCampaignId;
  if (fbWebhookAdgroupId) result.fb_webhook_adgroup_id = fbWebhookAdgroupId;

  if (
    !result.missing_reason &&
    (hasUnresolvedMacro(src.fb_ad_id ?? src.ad_id) ||
      hasUnresolvedMacro(src.fb_adset_id ?? src.adset_id) ||
      hasUnresolvedMacro(src.fb_campaign_id ?? src.campaign_id))
  ) {
    result.missing_reason = "Unresolved Meta URL macro was received instead of a numeric Meta ID.";
  }

  if (typeof src.fb_is_organic === "boolean") {
    result.fb_is_organic = src.fb_is_organic;
  }

  if (src.is_test === true || src.test_mode === true) {
    result.is_test = true;
  }

  if (typeof src.submitted_at === "string" && Number.isFinite(Date.parse(src.submitted_at))) {
    result.submitted_at = new Date(src.submitted_at).toISOString();
  }

  if (
    src.capture_surface === "hosted" ||
    src.capture_surface === "embedded" ||
    src.capture_surface === "meta_instant_form"
  ) {
    result.capture_surface = src.capture_surface;
  }

  return result;
}

/**
 * Build a lookup index from a location's saved Meta ad hierarchy rows.
 */
export function buildHierarchyIndex(rows: HierarchyAdRow[]): HierarchyIndex {
  const ads: HierarchyIndex["ads"] = new Map();
  const adsets: HierarchyIndex["adsets"] = new Map();
  const campaigns: HierarchyIndex["campaigns"] = new Map();

  for (const row of rows) {
    const date = row.date || "";
    if (row.id) {
      let ad = ads.get(row.id);
      if (!ad) {
        ad = {
          id: row.id,
          name: null,
          adset_ids: new Set(),
          adset_name: null,
          campaign_ids: new Set(),
          campaign_name: null,
          latest_date: "",
        };
        ads.set(row.id, ad);
      }
      if (row.adset_id) ad.adset_ids.add(row.adset_id);
      if (row.campaign_id) ad.campaign_ids.add(row.campaign_id);
      if (date >= ad.latest_date) {
        ad.latest_date = date;
        if (row.name?.trim()) ad.name = row.name.trim();
        if (row.adset_name?.trim()) ad.adset_name = row.adset_name.trim();
        if (row.campaign_name?.trim()) ad.campaign_name = row.campaign_name.trim();
      }
    }

    if (row.adset_id) {
      let adset = adsets.get(row.adset_id);
      if (!adset) {
        adset = {
          id: row.adset_id,
          name: null,
          campaign_ids: new Set(),
          campaign_name: null,
          latest_date: "",
        };
        adsets.set(row.adset_id, adset);
      }
      if (row.campaign_id) adset.campaign_ids.add(row.campaign_id);
      if (date >= adset.latest_date) {
        adset.latest_date = date;
        if (row.adset_name?.trim()) adset.name = row.adset_name.trim();
        if (row.campaign_name?.trim()) adset.campaign_name = row.campaign_name.trim();
      }
    }

    if (row.campaign_id) {
      let campaign = campaigns.get(row.campaign_id);
      if (!campaign) {
        campaign = { id: row.campaign_id, name: null, latest_date: "" };
        campaigns.set(row.campaign_id, campaign);
      }
      if (date >= campaign.latest_date) {
        campaign.latest_date = date;
        if (row.campaign_name?.trim()) campaign.name = row.campaign_name.trim();
      }
    }
  }

  return { ads, adsets, campaigns };
}

export type HierarchyMatchStatus =
  | "matched"
  | "organic"
  | "unscoped_id"
  | "conflicting_ids"
  | "name_only"
  | "missing_ids"
  | "not_meta";

export interface ResolvedAttributionResult {
  attribution: LeadAttribution;
  status: HierarchyMatchStatus;
  missing_reason: string | null;
  matched_ad_id: string | null;
  matched_adset_id: string | null;
  matched_campaign_id: string | null;
}

function isMetaSignal(attr: LeadAttribution, sourceKind?: string): boolean {
  if (sourceKind === "facebook_lead_ad") return true;
  if (attr.fb_leadgen_id || attr.fb_form_id || attr.fb_page_id || attr.fb_ad_id || attr.fb_adset_id || attr.fb_campaign_id) {
    return true;
  }
  const src = (attr.utm_source || "").toLowerCase();
  const med = (attr.utm_medium || "").toLowerCase();
  return ["meta", "facebook", "fb", "instagram", "ig"].includes(src) || med === "lead_ad";
}

/**
 * Resolve missing labels and parent IDs unambiguously from the location's saved ad hierarchy,
 * and validate website/Meta identifiers against the scoped ad account (never matching by names alone).
 */
export function resolveAttributionAgainstHierarchy(
  rawAttr: LeadAttribution,
  hierarchy: HierarchyIndex | null,
  sourceKind?: string
): ResolvedAttributionResult {
  const attr: LeadAttribution = { ...rawAttr };

  if (attr.fb_is_organic === true) {
    return {
      attribution: { ...attr, acquisition_origin: "organic" },
      status: "organic",
      missing_reason: "Marked as an organic Meta lead (no paid ad attribution).",
      matched_ad_id: null,
      matched_adset_id: null,
      matched_campaign_id: null,
    };
  }

  const metaSignal = isMetaSignal(attr, sourceKind);
  if (!metaSignal) {
    return {
      attribution: attr,
      status: "not_meta",
      missing_reason: null,
      matched_ad_id: null,
      matched_adset_id: null,
      matched_campaign_id: null,
    };
  }

  // Note: Meta webhook `adgroup_id` is NOT assumed to be an adset_id.
  // Only if `fb_ad_id` is absent and `fb_webhook_adgroup_id` unambiguously matches a saved Ad ID,
  // we can use it as the ad_id; never blindly promote adgroup_id to adset_id.
  let adId = sanitizeMetaId(attr.fb_ad_id) ?? null;
  let adsetId = sanitizeMetaId(attr.fb_adset_id) ?? null;
  let campaignId = sanitizeMetaId(attr.fb_campaign_id) ?? null;

  if (!adId && attr.fb_webhook_adgroup_id && hierarchy?.ads.has(attr.fb_webhook_adgroup_id)) {
    adId = attr.fb_webhook_adgroup_id;
    attr.fb_ad_id = adId;
  }

  const hasAnyId = Boolean(adId || adsetId || campaignId);

  if (!hasAnyId) {
    const hasNameOnly = Boolean(attr.fb_ad || attr.fb_adset || attr.fb_campaign || attr.utm_campaign || attr.utm_content);
    const reason =
      attr.missing_reason ||
      (hasNameOnly
        ? "Only campaign or ad names were captured (no numeric Meta IDs). Names alone are never matched to paid ad spend."
        : "No Meta ad, ad set, or campaign IDs were present on this submission.");
    return {
      attribution: { ...attr, missing_reason: reason },
      status: hasNameOnly ? "name_only" : "missing_ids",
      missing_reason: reason,
      matched_ad_id: null,
      matched_adset_id: null,
      matched_campaign_id: null,
    };
  }

  // Without a saved hierarchy for this location's ad account, we cannot verify scope.
  if (!hierarchy || (hierarchy.ads.size === 0 && hierarchy.adsets.size === 0 && hierarchy.campaigns.size === 0)) {
    return {
      attribution: attr,
      status: "unscoped_id",
      missing_reason: "Saved Meta ad hierarchy is not synced for this location's ad account yet.",
      matched_ad_id: null,
      matched_adset_id: null,
      matched_campaign_id: null,
    };
  }

  // 1. Validate & enrich from Ad ID when present
  if (adId) {
    const adNode = hierarchy.ads.get(adId);
    if (!adNode) {
      return {
        attribution: attr,
        status: "unscoped_id",
        missing_reason: `Meta Ad ID ${adId} was not found in this location's saved ad account hierarchy.`,
        matched_ad_id: null,
        matched_adset_id: null,
        matched_campaign_id: null,
      };
    }

    const parentAdsetId = adNode.adset_ids.size === 1 ? [...adNode.adset_ids][0] : null;
    const parentCampaignId = adNode.campaign_ids.size === 1 ? [...adNode.campaign_ids][0] : null;

    // Detect conflicting IDs (e.g. a tampered/mismatched adset_id or campaign_id in URL params)
    if (adsetId && adNode.adset_ids.size > 0 && !adNode.adset_ids.has(adsetId)) {
      return {
        attribution: attr,
        status: "conflicting_ids",
        missing_reason: `Conflicting Meta IDs: Ad ${adId} does not belong to Ad Set ${adsetId} in this location's ad account.`,
        matched_ad_id: null,
        matched_adset_id: null,
        matched_campaign_id: null,
      };
    }
    if (campaignId && adNode.campaign_ids.size > 0 && !adNode.campaign_ids.has(campaignId)) {
      return {
        attribution: attr,
        status: "conflicting_ids",
        missing_reason: `Conflicting Meta IDs: Ad ${adId} does not belong to Campaign ${campaignId} in this location's ad account.`,
        matched_ad_id: null,
        matched_adset_id: null,
        matched_campaign_id: null,
      };
    }

    if (!adsetId && parentAdsetId) {
      adsetId = parentAdsetId;
      attr.fb_adset_id = adsetId;
    }
    if (!campaignId && parentCampaignId) {
      campaignId = parentCampaignId;
      attr.fb_campaign_id = campaignId;
    }
    if (!attr.fb_ad && adNode.name) attr.fb_ad = adNode.name;
    if (!attr.fb_adset && adNode.adset_name) attr.fb_adset = adNode.adset_name;
    if (!attr.fb_campaign && adNode.campaign_name) attr.fb_campaign = adNode.campaign_name;

    return {
      attribution: { ...attr, acquisition_origin: "paid_meta" },
      status: "matched",
      missing_reason: null,
      matched_ad_id: adId,
      matched_adset_id: adsetId,
      matched_campaign_id: campaignId,
    };
  }

  // 2. Validate & enrich from Ad Set ID when Ad ID is absent
  if (adsetId) {
    const adsetNode = hierarchy.adsets.get(adsetId);
    if (!adsetNode) {
      return {
        attribution: attr,
        status: "unscoped_id",
        missing_reason: `Meta Ad Set ID ${adsetId} was not found in this location's saved ad account hierarchy.`,
        matched_ad_id: null,
        matched_adset_id: null,
        matched_campaign_id: null,
      };
    }
    if (campaignId && adsetNode.campaign_ids.size > 0 && !adsetNode.campaign_ids.has(campaignId)) {
      return {
        attribution: attr,
        status: "conflicting_ids",
        missing_reason: `Conflicting Meta IDs: Ad Set ${adsetId} does not belong to Campaign ${campaignId}.`,
        matched_ad_id: null,
        matched_adset_id: null,
        matched_campaign_id: null,
      };
    }
    const parentCampaignId = adsetNode.campaign_ids.size === 1 ? [...adsetNode.campaign_ids][0] : null;
    if (!campaignId && parentCampaignId) {
      campaignId = parentCampaignId;
      attr.fb_campaign_id = campaignId;
    }
    if (!attr.fb_adset && adsetNode.name) attr.fb_adset = adsetNode.name;
    if (!attr.fb_campaign && adsetNode.campaign_name) attr.fb_campaign = adsetNode.campaign_name;

    return {
      attribution: { ...attr, acquisition_origin: "paid_meta" },
      status: "matched",
      missing_reason: "Exact Ad ID was not provided; attributed at Ad Set level.",
      matched_ad_id: null,
      matched_adset_id: adsetId,
      matched_campaign_id: campaignId,
    };
  }

  // 3. Validate & enrich from Campaign ID only
  if (campaignId) {
    const campaignNode = hierarchy.campaigns.get(campaignId);
    if (!campaignNode) {
      return {
        attribution: attr,
        status: "unscoped_id",
        missing_reason: `Meta Campaign ID ${campaignId} was not found in this location's saved ad account hierarchy.`,
        matched_ad_id: null,
        matched_adset_id: null,
        matched_campaign_id: null,
      };
    }
    if (!attr.fb_campaign && campaignNode.name) attr.fb_campaign = campaignNode.name;
    return {
      attribution: { ...attr, acquisition_origin: "paid_meta" },
      status: "matched",
      missing_reason: "Ad Set and Ad IDs were not provided; attributed at Campaign level.",
      matched_ad_id: null,
      matched_adset_id: null,
      matched_campaign_id: campaignId,
    };
  }

  return {
    attribution: attr,
    status: "missing_ids",
    missing_reason: "No valid Meta IDs were present.",
    matched_ad_id: null,
    matched_adset_id: null,
    matched_campaign_id: null,
  };
}
