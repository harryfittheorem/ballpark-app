import {
  buildHierarchyIndex,
  resolveAttributionAgainstHierarchy,
  type HierarchyAdRow,
} from "./attribution";
import type { CustomDefinition } from "./custom-data";
import { normalizeAndValidateLeadIntake, normalizePhoneE164 } from "./forms-intake";
import {
  mapCustomTypeToInputType,
  STANDARD_FIELD_CATALOG,
  type LeadAttribution,
  type LeadFormField,
  type LeadFormRouting,
  type NormalizedLeadIntake,
  type StandardFieldKey,
} from "./forms-types";
import type {
  MetaFieldMapping,
  MetaFormQuestion,
  MetaGraphLeadDetail,
  MetaLeadSamplePayload,
} from "./meta-lead-ads-types";

export { computeMetaFormMappingStatus } from "./meta-lead-ads-status";

function normToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function tokenSet(value: string): Set<string> {
  return new Set(
    normToken(value)
      .split("_")
      .filter((t) => t.length >= 2 && !["what", "your", "the", "for", "and", "with", "is", "are", "you"].includes(t))
  );
}

const STANDARD_KEY_MATCHERS: {
  target: StandardFieldKey;
  exactKeys: string[];
  fuzzyTerms: string[];
}[] = [
  {
    target: "adult_name",
    exactKeys: ["full_name", "first_name", "last_name", "parent_name", "guardian_name", "parent_full_name", "name"],
    fuzzyTerms: ["parent", "guardian", "full_name", "your_name"],
  },
  {
    target: "phone",
    exactKeys: ["phone_number", "phone", "mobile_phone", "mobile_number", "cell_phone", "cell"],
    fuzzyTerms: ["phone", "mobile", "cell", "sms"],
  },
  {
    target: "email",
    exactKeys: ["email", "email_address", "work_email", "parent_email"],
    fuzzyTerms: ["email", "e_mail"],
  },
  {
    target: "athlete_name",
    exactKeys: ["athlete_name", "player_name", "child_name", "kid_name", "student_name", "athletes_name"],
    fuzzyTerms: ["athlete", "player", "child", "kid", "son", "daughter"],
  },
  {
    target: "age",
    exactKeys: ["athlete_age", "player_age", "child_age", "kid_age", "age", "age_group", "what_is_your_athletes_age"],
    fuzzyTerms: ["age", "years_old", "age_group"],
  },
  {
    target: "program",
    exactKeys: ["program", "primary_focus", "sport", "training_goal", "interest", "service"],
    fuzzyTerms: ["program", "evaluation", "hitting", "pitching", "camp", "clinic", "focus", "goal"],
  },
  {
    target: "notes",
    exactKeys: ["notes", "comments", "message", "questions", "additional_info"],
    fuzzyTerms: ["note", "comment", "question", "tell_us", "anything_else"],
  },
];

/**
 * GoHighLevel-style auto-mapper: matches Facebook Lead Ad form questions to
 * Clubhouse standard Contact fields and location CRM Custom Fields with confidence pills.
 */
export function autoMapMetaQuestions(
  questions: MetaFormQuestion[],
  customDefinitions: CustomDefinition[],
  existingMappings: MetaFieldMapping[] = []
): MetaFieldMapping[] {
  const existingByKey = new Map(existingMappings.map((m) => [m.fb_key, m]));
  const activeCustom = customDefinitions.filter((d) => !d.archived && (d.scope === "contact" || d.scope === "opportunity"));

  return questions.map((q) => {
    const existing = existingByKey.get(q.key);
    if (existing) {
      return {
        ...existing,
        fb_label: q.label || existing.fb_label,
      };
    }

    const keyNorm = normToken(q.key);
    const labelNorm = normToken(q.label);
    const typeUpper = (q.type || "").toUpperCase();

    // 1. Direct Meta built-in question types
    if (typeUpper === "FULL_NAME" || typeUpper === "FIRST_NAME" || typeUpper === "LAST_NAME") {
      return {
        fb_key: q.key,
        fb_label: q.label,
        target_kind: "standard",
        target_key: "adult_name",
        custom_definition_id: null,
        confidence: "auto",
      };
    }
    if (typeUpper === "PHONE") {
      return {
        fb_key: q.key,
        fb_label: q.label,
        target_kind: "standard",
        target_key: "phone",
        custom_definition_id: null,
        confidence: "auto",
      };
    }
    if (typeUpper === "EMAIL") {
      return {
        fb_key: q.key,
        fb_label: q.label,
        target_kind: "standard",
        target_key: "email",
        custom_definition_id: null,
        confidence: "auto",
      };
    }

    // 2. Exact custom field key/label match takes priority for custom facility questions
    for (const def of activeCustom) {
      const defKey = normToken(def.key);
      const defLabel = normToken(def.label);
      if (keyNorm === defKey || labelNorm === defLabel || keyNorm === defLabel) {
        return {
          fb_key: q.key,
          fb_label: q.label,
          target_kind: "custom",
          target_key: def.key,
          custom_definition_id: def.id,
          confidence: "auto",
        };
      }
    }

    // 3. Exact standard key match
    for (const matcher of STANDARD_KEY_MATCHERS) {
      if (matcher.exactKeys.includes(keyNorm) || matcher.exactKeys.includes(labelNorm)) {
        return {
          fb_key: q.key,
          fb_label: q.label,
          target_kind: "standard",
          target_key: matcher.target,
          custom_definition_id: null,
          confidence: "auto",
        };
      }
    }

    // 4. Fuzzy custom field token overlap
    const qTokens = tokenSet(`${q.key} ${q.label}`);
    let bestCustom: { def: CustomDefinition; overlap: number } | null = null;
    for (const def of activeCustom) {
      const dTokens = tokenSet(`${def.key} ${def.label}`);
      let overlap = 0;
      for (const tok of qTokens) {
        if (dTokens.has(tok)) overlap++;
      }
      if (overlap > 0 && (!bestCustom || overlap > bestCustom.overlap)) {
        bestCustom = { def, overlap };
      }
    }
    if (bestCustom) {
      return {
        fb_key: q.key,
        fb_label: q.label,
        target_kind: "custom",
        target_key: bestCustom.def.key,
        custom_definition_id: bestCustom.def.id,
        confidence: bestCustom.overlap >= 2 ? "auto" : "review",
      };
    }

    // 5. Fuzzy standard term match
    for (const matcher of STANDARD_KEY_MATCHERS) {
      if (matcher.fuzzyTerms.some((term) => keyNorm.includes(term) || labelNorm.includes(term))) {
        return {
          fb_key: q.key,
          fb_label: q.label,
          target_kind: "standard",
          target_key: matcher.target,
          custom_definition_id: null,
          confidence: "review",
        };
      }
    }

    // 6. Unmatched -> ignore (needs review)
    return {
      fb_key: q.key,
      fb_label: q.label,
      target_kind: "ignore",
      target_key: "",
      custom_definition_id: null,
      confidence: "review",
    };
  });
}

function parseAgeValue(raw: string): string {
  const match = raw.match(/\d{1,3}/);
  return match ? match[0] : raw.trim();
}

function resolveSelectOptionValue(def: CustomDefinition, raw: string): string | string[] {
  if (def.type === "single_select") {
    const trimmed = raw.trim();
    const byId = def.options.find((o) => !o.archived && o.id === trimmed);
    if (byId) return byId.id;
    const byLabel = def.options.find(
      (o) => !o.archived && normToken(o.label) === normToken(trimmed)
    );
    if (byLabel) return byLabel.id;
    return trimmed;
  }
  if (def.type === "multi_select") {
    const parts = raw
      .split(/[,;|]/)
      .map((p) => p.trim())
      .filter(Boolean);
    return parts.map((part) => {
      const byId = def.options.find((o) => !o.archived && o.id === part);
      if (byId) return byId.id;
      const byLabel = def.options.find(
        (o) => !o.archived && normToken(o.label) === normToken(part)
      );
      return byLabel ? byLabel.id : part;
    });
  }
  return raw;
}

/**
 * Converts a Meta Graph API lead payload + saved form mappings into a validated
 * NormalizedLeadIntake ready for `crm_lead_intake_commit`.
 */
export function buildMetaLeadIntake(params: {
  lead: MetaGraphLeadDetail;
  mappings: MetaFieldMapping[];
  customDefinitions: CustomDefinition[];
  routing: Partial<LeadFormRouting>;
  pageId: string;
  pageName?: string | null;
  metaFormId: string;
  formName: string;
  webhookAdgroupId?: string | null;
  savedHierarchyRows?: HierarchyAdRow[] | null;
  isTest?: boolean;
}): {
  intake: NormalizedLeadIntake;
  sample: MetaLeadSamplePayload;
  warnings: string[];
} {
  const {
    lead,
    mappings,
    customDefinitions,
    routing,
    pageId,
    pageName,
    metaFormId,
    formName,
    webhookAdgroupId,
    savedHierarchyRows,
    isTest,
  } = params;
  const warnings: string[] = [];
  const rawFields: Record<string, string> = {};

  for (const item of lead.field_data || []) {
    if (!item?.name) continue;
    const val = Array.isArray(item.values) ? item.values.filter(Boolean).join(", ").trim() : "";
    if (val) rawFields[item.name] = val;
  }

  const values: Record<string, unknown> = {};
  const nameParts: string[] = [];
  const noteParts: string[] = [];
  const customById = new Map(customDefinitions.map((d) => [d.id, d]));

  for (const mapping of mappings) {
    if (mapping.target_kind === "ignore") continue;
    const rawVal = rawFields[mapping.fb_key];
    if (!rawVal) continue;

    if (mapping.target_kind === "standard") {
      if (mapping.target_key === "adult_name") {
        nameParts.push(rawVal);
      } else if (mapping.target_key === "notes") {
        noteParts.push(`${mapping.fb_label}: ${rawVal}`);
      } else if (mapping.target_key === "age") {
        const parsed = parseAgeValue(rawVal);
        const n = Number(parsed);
        if (Number.isInteger(n) && n >= 1 && n <= 120) {
          values.age = String(n);
        } else {
          warnings.push(`Could not parse age from "${rawVal}"`);
        }
      } else if (mapping.target_key === "phone") {
        const normalized = normalizePhoneE164(rawVal);
        if (normalized) {
          values.phone = normalized;
        } else {
          warnings.push(`Phone value "${rawVal}" is not a valid phone number`);
        }
      } else {
        values[mapping.target_key] = rawVal;
      }
    } else if (mapping.target_kind === "custom" && mapping.custom_definition_id) {
      const def = customById.get(mapping.custom_definition_id);
      if (!def || def.archived) {
        warnings.push(`Custom field "${mapping.fb_label}" is archived or missing`);
        continue;
      }
      const key = `custom_${def.id}`;
      if (def.type === "single_select" || def.type === "multi_select") {
        const resolved = resolveSelectOptionValue(def, rawVal);
        const valid =
          def.type === "single_select"
            ? def.options.some((o) => !o.archived && o.id === resolved)
            : Array.isArray(resolved) &&
              resolved.length > 0 &&
              resolved.every((id) => def.options.some((o) => !o.archived && o.id === id));
        if (valid) {
          values[key] = resolved;
        } else {
          warnings.push(`Unmatched option "${rawVal}" for custom field "${def.label}"`);
          noteParts.push(`${def.label}: ${rawVal}`);
        }
      } else if (def.type === "number") {
        const numMatch = rawVal.match(/-?\d+(\.\d+)?/);
        if (numMatch) {
          values[key] = Number(numMatch[0]);
        } else {
          warnings.push(`Non-numeric value "${rawVal}" for custom field "${def.label}"`);
        }
      } else {
        values[key] = rawVal;
      }
    }
  }

  if (nameParts.length > 0) {
    values.adult_name = nameParts.join(" ").trim().slice(0, 120);
  }
  if (noteParts.length > 0) {
    values.notes = noteParts.join(" | ").slice(0, 2000);
  }

  // Build synthetic field list matching the standard & custom fields populated above
  const fields: LeadFormField[] = [
    ...STANDARD_FIELD_CATALOG.map((f) => ({
      ...f,
      enabled: true,
      required: false,
    })),
    ...customDefinitions
      .filter((d) => !d.archived && values[`custom_${d.id}`] !== undefined)
      .map((d, idx) => ({
        id: `custom_${d.id}`,
        kind: "custom" as const,
        target_key: d.key,
        custom_definition_id: d.id,
        label: d.label,
        placeholder: "",
        type: mapCustomTypeToInputType(d.type),
        required: false,
        half_width: false,
        enabled: true,
        order: 100 + idx,
      })),
  ];

  const rawAttribution: LeadAttribution = {
    utm_source: lead.platform || "facebook",
    utm_medium: lead.is_organic ? "organic" : "lead_ad",
    utm_campaign: lead.campaign_name || lead.campaign_id || formName,
    utm_content: lead.ad_name || lead.ad_id,
    submitted_at: lead.created_time || undefined,
    capture_surface: "meta_instant_form",
    form_name: formName || undefined,
    fb_page_id: pageId,
    fb_page_name: pageName || undefined,
    fb_form_id: metaFormId,
    fb_form_name: formName || undefined,
    fb_leadgen_id: lead.id,
    fb_ad_id: lead.ad_id,
    fb_adset_id: lead.adset_id,
    fb_campaign_id: lead.campaign_id,
    fb_webhook_adgroup_id: webhookAdgroupId || undefined,
    fb_platform: lead.platform || "facebook",
    fb_is_organic: typeof lead.is_organic === "boolean" ? lead.is_organic : undefined,
    fb_campaign: lead.campaign_name || undefined,
    fb_adset: lead.adset_name || undefined,
    fb_ad: lead.ad_name || undefined,
    ...(isTest ? { is_test: true } : {}),
  };

  // Resolve missing labels and parent IDs unambiguously from the location's saved ad hierarchy
  // without making live Meta API calls or guessing adgroup_id as adset_id.
  const hierarchyIndex =
    Array.isArray(savedHierarchyRows) && savedHierarchyRows.length > 0
      ? buildHierarchyIndex(savedHierarchyRows)
      : null;
  const resolvedAttr = hierarchyIndex
    ? resolveAttributionAgainstHierarchy(rawAttribution, hierarchyIndex, "facebook_lead_ad")
    : null;
  const attribution: LeadAttribution = resolvedAttr ? resolvedAttr.attribution : rawAttribution;

  const intake = normalizeAndValidateLeadIntake({
    source_kind: "facebook_lead_ad",
    idempotency_key: `meta:${lead.id}`,
    form_id: null,
    values,
    attribution,
    routing: {
      ...routing,
      source_label: routing.source_label?.trim() || `Facebook Lead Ad · ${formName}`.slice(0, 80),
      tag_names: Array.isArray(routing.tag_names) && routing.tag_names.length > 0
        ? routing.tag_names
        : ["fb-lead"],
    },
    fields,
    custom_definitions: customDefinitions,
  });

  // Preserve the original Meta field_data inside raw_payload for audit/replay visibility.
  intake.raw_payload = {
    ...rawFields,
    _meta: {
      leadgen_id: lead.id,
      page_id: pageId,
      page_name: pageName || null,
      form_id: metaFormId,
      form_name: formName || null,
      created_time: lead.created_time || null,
      platform: lead.platform || "facebook",
      is_organic: typeof lead.is_organic === "boolean" ? lead.is_organic : null,
      webhook_adgroup_id: webhookAdgroupId || null,
      is_test: Boolean(isTest),
    },
  };

  const sample: MetaLeadSamplePayload = {
    leadgen_id: lead.id,
    received_at: lead.created_time || new Date().toISOString(),
    fields: rawFields,
    attribution: intake.attribution,
  };

  return { intake, sample, warnings };
}
