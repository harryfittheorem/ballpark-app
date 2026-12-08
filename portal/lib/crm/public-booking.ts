import { createHash, createHmac } from "node:crypto";
import { assertUUID } from "./local";
import { presetForTenant, publicBookingCopy, type PublicBookingCopy } from "../labels";

export const PUBLIC_BOOKING_SIGNING_ENV = "CRM_LEAD_BOOKING_SIGNING_KEY";
const SIGNING_PREFIX = "lead-booking:v1";
const SLUG = /^[a-z0-9][a-z0-9-]{2,99}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+[1-9][0-9]{7,14}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const KINDS = new Set(["book", "manage", "cancel", "reschedule"]);
const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export interface PublicBookingClient {
  rpc(name: string, args: Record<string, unknown>): Promise<{
    data: unknown;
    error: { message: string; code?: string } | null;
  }>;
}

export class BookingClosedError extends Error {}

const attempts = new Map<string, { count: number; until: number }>();

/** Per-process flood guard. The database caps are the real limit across instances. */
export function throttlePublicBooking(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0] || "unknown";
  const hash = createHash("sha256").update(ip).digest("hex");
  const now = Date.now();
  for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
  const previous = attempts.get(hash);
  if ((previous?.count || 0) >= 90 || attempts.size > 5000) throw new Error("Too many requests. Try again in a minute.");
  attempts.set(hash, { count: (previous?.count || 0) + 1, until: previous?.until || now + 60000 });
}

export function bookingSigningKey(env: NodeJS.ProcessEnv = process.env): string {
  const key = env[PUBLIC_BOOKING_SIGNING_ENV] || env.SESSION_SECRET;
  if (!key || key.length < 32) throw new BookingClosedError("Booking is temporarily unavailable.");
  return key;
}

export function publicBookingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CALENDAR_PUBLIC_BOOKING_ENABLED === "true";
}

export function signLeadBooking(key: string, slug: string, bookingKey: string) {
  return createHmac("sha256", key).update(`${SIGNING_PREFIX}:${slug}:${bookingKey}`).digest("base64url");
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: noStore });
}

function sanitize(raw: string) {
  const message = raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim()
    : raw.startsWith("Command failed:") ? "Calendar storage is unavailable. Please retry." : raw;
  if (/slot no longer available|resource_conflict|lead_or_member_resource_conflict/i.test(message)) {
    return "That time was just taken. Choose another.";
  }
  if (/booking_limit/i.test(message)) return "Too many booking attempts. Try again tomorrow.";
  if (message === "Calendar unavailable") return "This calendar is not accepting bookings.";
  if (/PGRST202|schema cache|could not find the function/i.test(message)) return "Booking is not set up yet.";
  return message;
}

function statusFor(message: string, error: unknown) {
  if (error instanceof BookingClosedError || /temporarily unavailable|not set up yet/i.test(message)) return 503;
  if (/too many/i.test(message)) return 429;
  if (/authorized|permission|sign-in/i.test(message)) return 403;
  return 409;
}

function fail(error: unknown) {
  const raw = error instanceof Error ? error.message : "Booking request failed";
  const message = sanitize(raw);
  return json({ error: message.slice(0, 240) }, statusFor(message, error));
}

async function readBody(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new Error("JSON required");
  if (Number(request.headers.get("content-length") || 0) > 32000) throw new Error("Request too large");
  const text = await request.text();
  if (text.length > 32000) throw new Error("Request too large");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error("JSON required"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON required");
  return parsed as Record<string, unknown>;
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const forwarded = request.headers.get("x-forwarded-host");
  if (origin !== new URL(request.url).origin && new URL(origin).host !== forwarded) {
    throw new Error("Cross-origin action denied");
  }
}

function honeypotFilled(input: Record<string, unknown>) {
  const value = input.company_website;
  if (typeof value === "string") return value.trim() !== "";
  return value != null && value !== "";
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeName(value: unknown) {
  return text(value).replace(/\s+/g, " ");
}

function normalizeEmail(value: unknown) {
  return text(value).toLowerCase();
}

export function normalizePhoneE164(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  const cleaned = raw.replace(/[\s().-]/g, "");
  if (/^\+[1-9][0-9]{7,14}$/.test(cleaned)) return cleaned;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (raw.startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return cleaned;
}

function ageText(value: unknown) {
  const raw = typeof value === "number" && Number.isInteger(value) ? String(value) : text(value);
  if (!/^\d+$/.test(raw)) return "";
  const age = Number(raw);
  return age >= 1 && age <= 120 ? raw : "";
}

interface BookingContext {
  tenant_id?: string;
  tenant_slug?: string;
  tenant_name?: string;
  active?: boolean;
}

function tenantFrom(context: BookingContext | null) {
  return { id: context?.tenant_id, slug: context?.tenant_slug, name: context?.tenant_name };
}

function asContext(value: unknown): BookingContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as BookingContext;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function callRpc(client: PublicBookingClient, name: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    const closed = error.code === "PGRST202" || /schema cache|could not find the function/i.test(error.message);
    throw new Error(closed ? "Booking is not set up yet." : error.message);
  }
  return data;
}

function publicView(row: Record<string, unknown>, copy: PublicBookingCopy) {
  const slots = Array.isArray(row.slots) ? row.slots : [];
  return {
    name: row.name ?? "",
    description: row.description ?? "",
    kind: row.kind ?? "",
    duration: row.duration ?? null,
    timezone: row.timezone ?? "UTC",
    active: row.active === true,
    location: row.location ?? "",
    slots,
    preset: copy.preset,
    copy,
  };
}

function assertAttendee(copy: PublicBookingCopy, athlete: string, age: string) {
  if (!copy.fieldsRequired) return;
  if (!athlete || athlete.length > 120 || !age) {
    throw new Error(copy.attendeeRequired
      ? "Athlete name and age are required."
      : "Attendee name and age are still required to save this booking.");
  }
}

/**
 * Live public booking. Fails closed unless CALENDAR_PUBLIC_BOOKING_ENABLED=true
 * and CRM_LEAD_BOOKING_SIGNING_KEY is set (32+ characters). Rotating that key
 * invalidates existing management links. The key is never returned or logged.
 */
export async function livePublicBooking(request: Request, client: PublicBookingClient, env: NodeJS.ProcessEnv = process.env) {
  try {
    if (!publicBookingEnabled(env)) throw new BookingClosedError("Online booking is not open yet.");
    const signingKey = bookingSigningKey(env);
    throttlePublicBooking(request);
    if (request.method === "GET") {
      const url = new URL(request.url);
      const slug = url.searchParams.get("slug") || "";
      const date = url.searchParams.get("date") || "";
      if (!SLUG.test(slug) || !DAY.test(date)) throw new Error("Calendar slug and date required");
      const calendar = asRecord(await callRpc(client, "crm_calendar_public", { p_slug: slug, p_date: date }));
      if (!calendar) throw new Error("Calendar unavailable");
      const copy = publicBookingCopy(presetForTenant(tenantFrom(asContext(await callRpc(client, "crm_calendar_booking_context", { p_slug: slug })))));
      return json({ calendar: publicView(calendar, copy) });
    }
    sameOrigin(request);
    const input = await readBody(request);
    if (honeypotFilled(input)) throw new Error("Booking could not be completed.");
    const slug = text(input.slug);
    const kind = text(input.kind);
    if (!SLUG.test(slug)) throw new Error("Calendar slug required");
    if (!KINDS.has(kind)) throw new Error("Unknown appointment action");
    if (kind !== "manage") assertUUID(text(input.key));
    const context = asContext(await callRpc(client, "crm_calendar_booking_context", { p_slug: slug }));
    if (!context || context.active !== true) throw new Error("Calendar unavailable");
    const copy = publicBookingCopy(presetForTenant(tenantFrom(context)));
    const command: Record<string, string> = { kind };
    if (kind !== "manage") command.key = text(input.key);
    if (kind === "book" || kind === "reschedule") {
      const starts = text(input.starts_at);
      if (!starts || Number.isNaN(Date.parse(starts)) || starts.length > 40) throw new Error("Choose an available time.");
      command.starts_at = starts;
    }
    if (kind === "book") {
      const adult = normalizeName(input.adult_name);
      const email = normalizeEmail(input.email);
      const phone = normalizePhoneE164(input.phone);
      const athlete = normalizeName(input.athlete_name);
      const age = ageText(input.age);
      if (!adult || adult.length > 120) throw new Error("Contact name is required.");
      if (!EMAIL.test(email) || email.length > 254) throw new Error("Valid email required");
      if (!PHONE.test(phone)) throw new Error("Enter a valid 10-digit phone number (or international number with +).");
      if ((text(input.age) || typeof input.age === "number") && !age) throw new Error("Enter a valid age.");
      assertAttendee(copy, athlete, age);
      command.adult_name = adult;
      command.email = email;
      command.phone = phone;
      if (athlete) command.athlete_name = athlete;
      if (age) command.age = age;
      await callRpc(client, "crm_lead_booking_allow", { p_slug: slug, p_phone: phone });
    }
    const token = kind === "book" ? signLeadBooking(signingKey, slug, command.key) : text(input.token);
    if (!TOKEN.test(token)) throw new Error("Management link invalid");
    const hash = createHash("sha256").update(token).digest("hex");
    const appointment = await callRpc(client, "crm_lead_execute", { p_slug: slug, p_cmd: command, p_hash: hash });
    return json({ appointment, copy, ...(kind === "book" ? { token } : {}) });
  } catch (error) {
    return fail(error);
  }
}
