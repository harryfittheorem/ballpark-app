import type { WorkflowSmsAttachment } from "./suite-types";

export const MAX_SMS_ATTACHMENTS = 10;
export const MAX_SMS_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB (Twilio MMS carrier limit)

export const ALLOWED_SMS_ATTACHMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/3gpp",
] as const;

export const SMS_ATTACHMENT_ACCEPT =
  "image/jpeg,image/png,image/gif,video/mp4,video/quicktime,video/3gpp,.jpg,.jpeg,.png,.gif,.mp4,.mov,.3gp";

export const TEST_SMS_COUNTRY_CODES: Array<{ code: string; label: string }> = [
  { code: "+1", label: "US / CA (+1)" },
  { code: "+44", label: "UK (+44)" },
  { code: "+61", label: "AU (+61)" },
  { code: "+52", label: "MX (+52)" },
  { code: "+91", label: "IN (+91)" },
];

const BLOCKED_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/i;

export function validateAttachmentUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Enter an attachment URL." };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: "Attachment URL must be 2048 characters or fewer." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid https:// URL for the attachment." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Attachment URLs must start with https:// so carriers can fetch them." };
  }
  if (!parsed.hostname || BLOCKED_HOST_RE.test(parsed.hostname)) {
    return { ok: false, error: "Attachment URL must point to a public https:// host." };
  }
  return { ok: true, url: parsed.toString() };
}

export function validateSmsAttachments(
  attachments?: WorkflowSmsAttachment[] | null,
): string | null {
  if (!attachments || attachments.length === 0) return null;
  if (!Array.isArray(attachments)) {
    return "SMS attachments must be a list.";
  }
  if (attachments.length > MAX_SMS_ATTACHMENTS) {
    return `You can attach at most ${MAX_SMS_ATTACHMENTS} files to an SMS step.`;
  }
  for (const item of attachments) {
    if (!item || typeof item !== "object" || typeof item.url !== "string") {
      return "Each SMS attachment must include a valid URL.";
    }
    const checked = validateAttachmentUrl(item.url);
    if (!checked.ok) return checked.error;
  }
  return null;
}

export function extractMediaUrls(attachments?: WorkflowSmsAttachment[] | null): string[] {
  if (!Array.isArray(attachments)) return [];
  const out: string[] = [];
  for (const item of attachments) {
    if (!item || typeof item.url !== "string") continue;
    const checked = validateAttachmentUrl(item.url);
    if (checked.ok && !out.includes(checked.url)) {
      out.push(checked.url);
    }
    if (out.length >= MAX_SMS_ATTACHMENTS) break;
  }
  return out;
}

export function isVideoAttachment(att: WorkflowSmsAttachment): boolean {
  if (att.content_type && att.content_type.startsWith("video/")) return true;
  return /\.(mp4|mov|3gp)(\?.*)?$/i.test(att.url || "");
}

export function isImageAttachment(att: WorkflowSmsAttachment): boolean {
  if (att.content_type && att.content_type.startsWith("image/")) return true;
  return /\.(jpe?g|png|gif|webp)(\?.*)?$/i.test(att.url || "");
}

export function attachmentDisplayName(att: WorkflowSmsAttachment): string {
  if (att.name && att.name.trim()) return att.name.trim();
  try {
    const parsed = new URL(att.url);
    const segment = parsed.pathname.split("/").filter(Boolean).pop();
    return segment ? decodeURIComponent(segment) : parsed.hostname;
  } catch {
    return att.url.slice(0, 60);
  }
}

export function formatAttachmentSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function normalizePhoneWithCountryCode(
  countryCode: string,
  localNumber: string,
): { ok: true; e164: string } | { ok: false; error: string } {
  const raw = String(localNumber || "").trim();
  if (!raw) {
    return { ok: false, error: "Enter a test phone number." };
  }
  let candidate: string;
  if (raw.startsWith("+")) {
    candidate = "+" + raw.slice(1).replace(/\D/g, "");
  } else {
    const ccDigits = String(countryCode || "+1").replace(/\D/g, "") || "1";
    const localDigits = raw.replace(/\D/g, "");
    if (!localDigits) {
      return { ok: false, error: "Enter a valid phone number." };
    }
    candidate = `+${ccDigits}${localDigits}`;
  }
  if (!/^\+[1-9]\d{7,14}$/.test(candidate)) {
    return {
      ok: false,
      error: "Enter a valid phone number with country code (e.g. +1 201-555-0123).",
    };
  }
  return { ok: true, e164: candidate };
}
