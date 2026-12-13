import type { WorkflowStep } from "./suite-types";
import { dedupeTagNames } from "./workflow-tags";

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
const MERGE_TOKEN_RE = /^\{\{[a-zA-Z0-9_.-]+\}\}$/;

export type EmailStepFieldErrors = {
  label?: string;
  from_email?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  body?: string;
  interaction_tags?: string;
};

/**
 * Convert stored HTML email body into a readable plain-text fallback.
 */
export function htmlToPlainText(html: string): string {
  const raw = String(html || "");
  if (!raw.trim()) return "";
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Convert legacy plain-text email wording into basic HTML paragraphs.
 */
export function plainTextToHtml(text: string): string {
  const clean = String(text || "").trim();
  if (!clean) return "";
  if (/<[a-z][\s\S]*>/i.test(clean)) return clean;
  const escaped = clean
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .split(/\n{2,}/)
    .map(para => `<p>${para.replace(/\n/g, "<br />")}</p>`)
    .join("");
}

export function countTextStats(htmlOrText: string): { characters: number; words: number } {
  const plain = htmlToPlainText(htmlOrText);
  if (!plain) return { characters: 0, words: 0 };
  const words = plain.split(/\s+/).filter(Boolean).length;
  return { characters: plain.length, words };
}

export function isValidEmailAddress(raw: string): boolean {
  const value = String(raw || "").trim();
  return Boolean(value && value.length <= 254 && EMAIL_RE.test(value) && !/[\r\n]/.test(value));
}

export function parseEmailList(raw: string): { valid: string[]; invalid: string[] } {
  const tokens = String(raw || "")
    .split(/[,;\n\s]+/)
    .map(s => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (isValidEmailAddress(token)) valid.push(token);
    else invalid.push(token);
  }
  return { valid, invalid };
}

/**
 * Validate all fields of a Send email step and return field-keyed messages so
 * the UI can show errors directly next to each invalid field.
 */
export function validateEmailStepFields(step: Partial<WorkflowStep>): EmailStepFieldErrors {
  const errors: EmailStepFieldErrors = {};

  if (!String(step.label || "").trim()) {
    errors.label = "Enter an action name.";
  }

  const fromEmail = String(step.from_email || "").trim();
  if (fromEmail && !MERGE_TOKEN_RE.test(fromEmail) && !isValidEmailAddress(fromEmail)) {
    errors.from_email = "Enter a valid From Email address or merge token.";
  }

  const checkAddressList = (raw: string | undefined, fieldLabel: string): string | undefined => {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return undefined;
    const parts = trimmed.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    const bad = parts.filter(p => !MERGE_TOKEN_RE.test(p) && !isValidEmailAddress(p));
    if (bad.length > 0) {
      return `Invalid ${fieldLabel} address: ${bad.join(", ")}`;
    }
    return undefined;
  };

  const ccErr = checkAddressList(step.cc, "Cc");
  if (ccErr) errors.cc = ccErr;

  const bccErr = checkAddressList(step.bcc, "Bcc");
  if (bccErr) errors.bcc = bccErr;

  const subject = String(step.subject || "").trim();
  if (!subject || /[\r\n]/.test(String(step.subject || ""))) {
    errors.subject = "Enter a single-line subject.";
  } else if (subject.length > 240) {
    errors.subject = "Subject must be 240 characters or fewer.";
  }

  const plainBody = htmlToPlainText(step.body_html || step.text || "");
  if (!plainBody) {
    errors.body = "Enter an email body.";
  } else if (plainBody.length > 8000) {
    errors.body = "Email body must be 8,000 characters or fewer.";
  }

  if (step.interaction_tags?.enabled) {
    const openTags = dedupeTagNames(step.interaction_tags.on_open || []);
    const clickTags = dedupeTagNames(step.interaction_tags.on_click || []);
    if (openTags.length === 0 && clickTags.length === 0) {
      errors.interaction_tags = "Select at least one tag for email open or link click.";
    }
  }

  return errors;
}

export function firstEmailStepError(step: Partial<WorkflowStep>): string {
  const errs = validateEmailStepFields(step);
  return (
    errs.label ||
    errs.from_email ||
    errs.cc ||
    errs.bcc ||
    errs.subject ||
    errs.body ||
    errs.interaction_tags ||
    ""
  );
}

/**
 * Inject standard hidden preview text (pre-header) at the top of an HTML email.
 */
export function injectPreheader(html: string, preheader?: string): string {
  const clean = String(preheader || "").trim();
  if (!clean) return html;
  const escaped = clean
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const preheaderBlock = `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escaped}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>`;
  return `${preheaderBlock}${html}`;
}

/**
 * Append default UTM tracking query parameters to https:// links in HTML.
 */
export function applyUtmParameters(
  html: string,
  params: { source?: string; medium?: string; campaign?: string } = {},
): string {
  const source = params.source || "clubhouse_workflow";
  const medium = params.medium || "email";
  const campaign = params.campaign || "workflow_email";
  return html.replace(/href=(["'])(https:\/\/[^"']+)\1/gi, (match, quote, rawUrl) => {
    try {
      const parsed = new URL(rawUrl);
      if (!parsed.searchParams.has("utm_source")) parsed.searchParams.set("utm_source", source);
      if (!parsed.searchParams.has("utm_medium")) parsed.searchParams.set("utm_medium", medium);
      if (!parsed.searchParams.has("utm_campaign")) parsed.searchParams.set("utm_campaign", campaign);
      return `href=${quote}${parsed.toString()}${quote}`;
    } catch {
      return match;
    }
  });
}

/**
 * Fill common merge tokens using sample contact & location values for Test Email.
 */
export function renderSampleMergeTokens(
  input: string,
  sample: {
    contactName?: string;
    contactEmail?: string;
    contactPhone?: string;
    locationName?: string;
    locationEmail?: string;
    customValues?: Record<string, string>;
  },
): string {
  const fullName = String(sample.contactName || "Alex Rivera").trim();
  const [firstName, ...rest] = fullName.split(/\s+/);
  const lastName = rest.join(" ") || "Rivera";
  const map: Record<string, string> = {
    "contact.first_name": firstName || "Alex",
    "contact.last_name": lastName,
    "contact.name": fullName,
    "contact.full_name": fullName,
    "contact.email": sample.contactEmail || "alex.rivera@example.com",
    "contact.phone": sample.contactPhone || "(555) 010-2026",
    "location.name": sample.locationName || "Clubhouse",
    "location.email": sample.locationEmail || "team@clubhouse.example",
  };
  if (sample.customValues) {
    for (const [key, val] of Object.entries(sample.customValues)) {
      map[key] = val;
      map[`custom_values.${key}`] = val;
    }
  }
  return String(input || "").replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, tokenKey) => {
    const normalized = String(tokenKey || "").trim();
    if (normalized in map) return map[normalized];
    const lower = normalized.toLowerCase();
    if (lower in map) return map[lower];
    return match;
  });
}
