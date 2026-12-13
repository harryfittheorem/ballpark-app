import type { CRMContact, ContactFilters } from "./contacts-model";
import { resolveCustom, type CustomDefinition, type CustomScope, type CustomValue } from "./custom-data";

export type BulkChannel = "sms" | "email" | "workflow_enroll";
export type BulkDeliveryMode = "immediate" | "scheduled" | "drip";
export type BulkBatchStatus = "queued" | "sending" | "paused" | "completed" | "cancelled" | "failed";
export type BulkRecipientStatus =
  | "queued"
  | "claiming"
  | "sent"
  | "skipped"
  | "skipped_dnd"
  | "skipped_missing_endpoint"
  | "failed"
  | "cancelled";

export const LARGE_BATCH_DRIP_THRESHOLD = 50;
export const BULK_SMS_MAX_LENGTH = 1600;
export const BULK_EMAIL_MAX_LENGTH = 4000;
export const BULK_SUBJECT_MAX_LENGTH = 200;

export const BUILTIN_MERGE_FIELDS = [
  { token: "{{contact.name}}", label: "Contact full name", scope: "contact" as const },
  { token: "{{contact.first_name}}", label: "Contact first name", scope: "contact" as const },
  { token: "{{location.name}}", label: "Location name", scope: "location" as const },
] as const;

export type BulkSelectionInput = {
  selection_mode: "ids" | "filters";
  contact_ids?: string[];
  filters?: ContactFilters;
  selection_summary?: string;
};

export type BulkDndLookup = {
  threads: Set<string>;
  phones: Set<string>;
  emails: Set<string>;
};

export type BulkChannelStatus = {
  mode: string;
  sender?: string | null;
  ready: boolean;
  reason?: string | null;
  daily_cap: number;
  used_today: number;
  remaining_today: number;
};

export type BulkSkippedItem = {
  contact_id: string;
  name: string;
  status: "skipped_dnd" | "skipped_missing_endpoint";
  reason: string;
};

export type BulkSampleContact = {
  id: string;
  name: string;
  first_name: string;
  phone: string;
  email: string;
  custom_values: CustomValue[];
};

export type BulkPreviewResponse = {
  channel: BulkChannel;
  location_name: string;
  location_timezone: string;
  counts: {
    selected: number;
    eligible: number;
    skipped_dnd: number;
    skipped_missing_endpoint: number;
  };
  skipped: BulkSkippedItem[];
  skipped_truncated: boolean;
  sample_contacts: BulkSampleContact[];
  custom_definitions: CustomDefinition[];
  location_custom_values: CustomValue[];
  channel_status: BulkChannelStatus;
  drip_recommended: boolean;
  preview_rendered?: {
    contact_id: string;
    contact_name: string;
    subject: string;
    body: string;
    errors: string[];
  };
};

export type BulkBatchSummary = {
  id: string;
  tenant_id: string;
  location_id: string;
  actor_id: string;
  action_key: string;
  name: string;
  channel: BulkChannel;
  delivery_mode: BulkDeliveryMode;
  status: BulkBatchStatus;
  pause_reason: string | null;
  subject_template: string | null;
  body_template: string;
  location_timezone: string;
  scheduled_at: string | null;
  drip_batch_size: number | null;
  drip_interval_minutes: number | null;
  target_workflow_id?: string | null;
  allowed_days?: number[] | null;
  selection_mode: "ids" | "filters";
  selection_summary: string | null;
  total_selected: number;
  eligible_count: number;
  skipped_dnd_count: number;
  skipped_missing_endpoint_count: number;
  sent_count: number;
  queued_count: number;
  failed_count: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
};

export type BulkRecipientRecord = {
  id: string;
  contact_id: string;
  thread_id: string | null;
  contact_name: string;
  endpoint: string | null;
  status: BulkRecipientStatus;
  skip_or_error_reason: string | null;
  scheduled_for: string;
  attempt_id: string | null;
  workflow_run_id?: string | null;
  provider_id: string | null;
  sent_at: string | null;
  created_at: string;
};

export type BulkClassifiedRecipient = {
  contact_id: string;
  family_id: string | null;
  thread_id: string | null;
  contact_name: string;
  endpoint: string | null;
  status: "queued" | "skipped_dnd" | "skipped_missing_endpoint";
  reason: string | null;
};

export type SmsSegmentInfo = {
  encoding: "GSM-7" | "UCS-2";
  characters: number;
  segments: number;
  perSegment: number;
  remainingInSegment: number;
};

const GSM7_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà".split(""),
);
const GSM7_EXTENDED = new Set("^{}\\[~]|€".split(""));

export function calculateSmsSegments(text: string): SmsSegmentInfo {
  if (!text.length) {
    return { encoding: "GSM-7", characters: 0, segments: 0, perSegment: 160, remainingInSegment: 160 };
  }
  let gsmUnits = 0;
  let isGsm = true;
  for (const ch of text) {
    if (GSM7_BASIC.has(ch)) {
      gsmUnits += 1;
    } else if (GSM7_EXTENDED.has(ch)) {
      gsmUnits += 2;
    } else {
      isGsm = false;
      break;
    }
  }
  if (isGsm) {
    const single = 160;
    const multi = 153;
    const segments = gsmUnits <= single ? 1 : Math.ceil(gsmUnits / multi);
    const perSegment = segments <= 1 ? single : multi;
    const capacity = segments * perSegment;
    return {
      encoding: "GSM-7",
      characters: gsmUnits,
      segments,
      perSegment,
      remainingInSegment: Math.max(0, capacity - gsmUnits),
    };
  }
  const units = text.length;
  const single = 70;
  const multi = 67;
  const segments = units <= single ? 1 : Math.ceil(units / multi);
  const perSegment = segments <= 1 ? single : multi;
  const capacity = segments * perSegment;
  return {
    encoding: "UCS-2",
    characters: units,
    segments,
    perSegment,
    remainingInSegment: Math.max(0, capacity - units),
  };
}

export function extractFirstName(fullName: string): string {
  const cleaned = String(fullName || "").trim();
  if (!cleaned) return "";
  return cleaned.split(/\s+/)[0] || "";
}

export function normalizeBulkPhone(phone: string | null | undefined): string | null {
  const trimmed = String(phone || "").trim();
  if (!trimmed || trimmed.startsWith("email:")) return null;
  if (/^\+[1-9][0-9]{7,14}$/.test(trimmed)) return trimmed;
  return null;
}

export function normalizeBulkEmail(email: string | null | undefined): string | null {
  const trimmed = String(email || "").trim().toLowerCase();
  if (!trimmed || trimmed.length > 254) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return trimmed;
  return null;
}

export type BulkMergeContext = {
  contactName: string;
  locationName: string;
  locationId: string;
  contactId?: string;
  definitions?: CustomDefinition[];
  values?: CustomValue[];
};

/**
 * Resolves built-in bulk merge tokens ({{contact.name}}, {{contact.first_name}}, {{location.name}})
 * and custom field tokens ({{custom.<uuid>}}) in one safe pass without recursive expansion.
 */
export function resolveBulkMergeText(
  template: string,
  ctx: BulkMergeContext,
): { text: string; errors: string[] } {
  if (!template) return { text: "", errors: [] };
  const errors: string[] = [];
  const builtins: Record<string, { label: string; value: string }> = {
    "contact.name": { label: "Contact full name", value: String(ctx.contactName || "").trim() },
    "contact.first_name": { label: "Contact first name", value: extractFirstName(ctx.contactName) },
    "location.name": { label: "Location name", value: String(ctx.locationName || "").trim() },
  };

  // First replace built-in tokens while preserving {{custom.*}} for resolveCustom.
  let pass1 = "";
  let cursor = 0;
  const tokenPattern = /\{\{([^{}]+)\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(template)) !== null) {
    pass1 += template.slice(cursor, match.index);
    const fullToken = match[0];
    const ref = match[1].trim();
    if (ref in builtins) {
      const entry = builtins[ref];
      if (!entry.value) {
        errors.push(`${entry.label}: required value is empty`);
        pass1 += fullToken;
      } else if (/\{\{|\}\}/.test(entry.value)) {
        errors.push(`${entry.label}: nested references are not allowed`);
        pass1 += fullToken;
      } else {
        pass1 += entry.value;
      }
    } else if (ref.startsWith("custom.")) {
      // Delegate to resolveCustom below using exact token.
      pass1 += `{{${ref}}}`;
    } else {
      errors.push(`${ref}: unknown merge field`);
      pass1 += fullToken;
    }
    cursor = match.index + fullToken.length;
  }
  pass1 += template.slice(cursor);

  // If custom tokens remain, resolve them with the shared custom-data resolver.
  if (/\{\{custom\./.test(pass1)) {
    const subjects: Partial<Record<CustomScope, string>> = { location: ctx.locationId };
    if (ctx.contactId) subjects.contact = ctx.contactId;
    const customResult = resolveCustom(
      pass1,
      ctx.definitions || [],
      ctx.values || [],
      subjects,
    );
    // Filter out errors already reported for built-in tokens that stayed unresolved.
    const builtinSet = new Set(Object.keys(builtins));
    const filteredErrors = customResult.errors.filter(err => {
      const prefix = err.split(":")[0]?.trim();
      return !builtinSet.has(prefix);
    });
    return {
      text: customResult.text,
      errors: [...errors, ...filteredErrors],
    };
  }

  if (/\{\{|\}\}/.test(pass1) && errors.length === 0) {
    errors.push("Malformed merge reference");
  }
  return { text: pass1, errors };
}

export function classifyBulkRecipients(
  contacts: CRMContact[],
  channel: BulkChannel,
  dnd: BulkDndLookup,
): {
  recipients: BulkClassifiedRecipient[];
  counts: {
    selected: number;
    eligible: number;
    skipped_dnd: number;
    skipped_missing_endpoint: number;
  };
  skipped: BulkSkippedItem[];
} {
  const recipients: BulkClassifiedRecipient[] = [];
  const skipped: BulkSkippedItem[] = [];
  let eligible = 0;
  let skipped_dnd = 0;
  let skipped_missing_endpoint = 0;

  for (const contact of contacts) {
    const phone = normalizeBulkPhone(contact.phone);
    const email = normalizeBulkEmail(contact.email);
    const threadIds = [
      ...(contact.id.startsWith("thread:") ? [contact.id.slice(7)] : []),
      ...(contact.opportunities || []).map(o => o.thread_id).filter(Boolean),
    ];
    const primaryThreadId = threadIds[0] || null;

    const isDnd =
      String(contact.sms_permission || "").toLowerCase() === "stop" ||
      threadIds.some(tid => dnd.threads.has(tid)) ||
      (phone !== null && dnd.phones.has(phone)) ||
      (email !== null && dnd.emails.has(email));

    if (isDnd) {
      skipped_dnd += 1;
      const reason = "Contact is on DND (replied STOP)";
      recipients.push({
        contact_id: contact.id,
        family_id: contact.family_id || null,
        thread_id: primaryThreadId,
        contact_name: contact.name || "Contact",
        endpoint: channel === "sms" ? phone : email,
        status: "skipped_dnd",
        reason,
      });
      skipped.push({
        contact_id: contact.id,
        name: contact.name || "Contact",
        status: "skipped_dnd",
        reason,
      });
      continue;
    }

    const endpoint = channel === "sms" ? phone : channel === "email" ? email : (phone || email);
    if (channel !== "workflow_enroll" && !endpoint) {
      skipped_missing_endpoint += 1;
      const reason = channel === "sms" ? "Missing valid phone number" : "Missing valid email address";
      recipients.push({
        contact_id: contact.id,
        family_id: contact.family_id || null,
        thread_id: primaryThreadId,
        contact_name: contact.name || "Contact",
        endpoint: null,
        status: "skipped_missing_endpoint",
        reason,
      });
      skipped.push({
        contact_id: contact.id,
        name: contact.name || "Contact",
        status: "skipped_missing_endpoint",
        reason,
      });
      continue;
    }
    if (channel === "workflow_enroll" && !endpoint && !primaryThreadId) {
      skipped_missing_endpoint += 1;
      const reason = "Missing phone, email, or conversation thread to enroll";
      recipients.push({
        contact_id: contact.id,
        family_id: contact.family_id || null,
        thread_id: null,
        contact_name: contact.name || "Contact",
        endpoint: null,
        status: "skipped_missing_endpoint",
        reason,
      });
      skipped.push({
        contact_id: contact.id,
        name: contact.name || "Contact",
        status: "skipped_missing_endpoint",
        reason,
      });
      continue;
    }

    eligible += 1;
    recipients.push({
      contact_id: contact.id,
      family_id: contact.family_id || null,
      thread_id: primaryThreadId,
      contact_name: contact.name || "Contact",
      endpoint,
      status: "queued",
      reason: null,
    });
  }

  return {
    recipients,
    counts: {
      selected: contacts.length,
      eligible,
      skipped_dnd,
      skipped_missing_endpoint,
    },
    skipped,
  };
}

function localWeekdayInTz(date: Date, timeZone: string): number {
  const tz = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone }).format(date);
      return timeZone;
    } catch {
      return "UTC";
    }
  })();
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(date);
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[weekday] ?? date.getUTCDay();
}

function advanceToAllowedDay(date: Date, allowedSet: Set<number>, timeZone: string): Date {
  let cursor = new Date(date.getTime());
  for (let guard = 0; guard < 8; guard++) {
    if (allowedSet.has(localWeekdayInTz(cursor, timeZone))) {
      return cursor;
    }
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
  }
  return cursor;
}

export function computeScheduledTimestamps(
  count: number,
  mode: BulkDeliveryMode,
  opts: {
    now: Date;
    scheduledAt?: Date | null;
    dripBatchSize?: number;
    dripIntervalMinutes?: number;
    allowedDays?: number[] | null;
    timeZone?: string;
  },
): string[] {
  if (count <= 0) return [];
  const tz = opts.timeZone || "UTC";
  const allowedList = Array.isArray(opts.allowedDays)
    ? opts.allowedDays.filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
    : [];
  const allowedSet = allowedList.length > 0 ? new Set(allowedList) : null;

  const baseMs =
    mode === "scheduled" && opts.scheduledAt
      ? opts.scheduledAt.getTime()
      : mode === "drip" && opts.scheduledAt
        ? opts.scheduledAt.getTime()
        : opts.now.getTime();

  if (mode !== "drip") {
    const target = allowedSet ? advanceToAllowedDay(new Date(baseMs), allowedSet, tz) : new Date(baseMs);
    const iso = target.toISOString();
    return Array.from({ length: count }, () => iso);
  }

  const batchSize = Math.max(1, Math.min(500, Math.floor(opts.dripBatchSize || 25)));
  const intervalMs = Math.max(1, Math.min(10080, Math.floor(opts.dripIntervalMinutes || 15))) * 60_000;
  const totalWaves = Math.ceil(count / batchSize);
  const waveTimestamps: string[] = [];

  let currentWaveDate = allowedSet ? advanceToAllowedDay(new Date(baseMs), allowedSet, tz) : new Date(baseMs);
  for (let w = 0; w < totalWaves; w++) {
    if (w > 0) {
      const nextRaw = new Date(currentWaveDate.getTime() + intervalMs);
      currentWaveDate = allowedSet ? advanceToAllowedDay(nextRaw, allowedSet, tz) : nextRaw;
    }
    waveTimestamps.push(currentWaveDate.toISOString());
  }

  return Array.from({ length: count }, (_, index) => waveTimestamps[Math.floor(index / batchSize)]);
}

/**
 * Converts a local date ("YYYY-MM-DD") and time ("HH:MM") in an IANA timezone
 * into a UTC ISO-8601 timestamp string.
 */
export function localDateTimeToUtcIso(dateStr: string, timeStr: string, timeZone: string): string {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dm || !tm) throw new Error("Choose a valid date and time.");
  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error("Choose a valid date and time.");
  }

  const tz = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
      return timeZone;
    } catch {
      return "UTC";
    }
  })();

  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const partsToUtcMs = (ms: number) => {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(ms)).map(p => [p.type, p.value]),
    );
    const h = Number(parts.hour) === 24 ? 0 : Number(parts.hour);
    return Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      h,
      Number(parts.minute),
      Number(parts.second),
    );
  };

  // Two-step convergence resolves standard time and DST offsets accurately.
  let guess = targetAsUtcMs;
  for (let i = 0; i < 3; i++) {
    const observed = partsToUtcMs(guess);
    const diff = targetAsUtcMs - observed;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString();
}
