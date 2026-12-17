import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { CRMContext } from "./http";
import { assertUUID } from "./local";
import { applicationOrigin } from "./connections";
import { openCredential, sealCredential } from "./credentialVault";
import { createServiceClient } from "../supabase/serviceClient";
import {
  ALL_CONNECTION_PROVIDERS,
  providerCategory,
  type CalendarConnectionView,
  type CalendarConnectionsSnapshot,
  type ConnectionProviderId,
  type ExternalCalendarItem,
  type SyncMode,
} from "./calendar-connections-types";

type StoredRow = {
  id: string;
  tenant_id: string;
  location_id: string;
  user_id: string;
  provider: ConnectionProviderId;
  category: "calendar" | "video";
  status: "connected" | "authorizing" | "error" | "disconnected";
  account_email: string | null;
  account_name: string | null;
  epoch: string;
  encrypted_grant: string | null;
  oauth_state_hash: string | null;
  oauth_verifier_encrypted: string | null;
  oauth_expires_at: string | null;
  linked_calendar_id: string | null;
  linked_calendar_name: string | null;
  conflict_calendar_ids: string[] | null;
  available_calendars: ExternalCalendarItem[] | null;
  sync_mode: SyncMode;
  auto_create_meeting_link: boolean;
  last_synced_at: string | null;
  last_error: string | null;
};

type OAuthGrant = {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  scope?: string;
};

type ICloudGrant = {
  apple_id: string;
  app_password: string;
};

type CalendlyGrant = {
  token: string;
  user_uri?: string;
};

const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
].join(" ");

const MICROSOFT_CALENDAR_SCOPES = [
  "offline_access",
  "User.Read",
  "Calendars.ReadWrite",
].join(" ");

const MICROSOFT_TEAMS_SCOPES = [
  "offline_access",
  "User.Read",
  "OnlineMeetings.ReadWrite",
].join(" ");

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function credentialScope(tenantId: string, locationId: string, userId: string, provider: string, epoch: string) {
  return `crm:cal:${tenantId}:${locationId}:${userId}:${provider}:${epoch}`;
}

export function providerReadiness(provider: ConnectionProviderId): { ready: boolean; setupHint: string | null } {
  switch (provider) {
    case "google_calendar":
    case "google_meet": {
      const ok = Boolean(process.env.CRM_GOOGLE_CLIENT_ID && process.env.CRM_GOOGLE_CLIENT_SECRET);
      return {
        ready: ok,
        setupHint: ok ? null : "Configure CRM_GOOGLE_CLIENT_ID and CRM_GOOGLE_CLIENT_SECRET in workspace secrets to enable Google Calendar OAuth.",
      };
    }
    case "outlook_calendar":
    case "microsoft_teams": {
      const ok = Boolean(process.env.CRM_MICROSOFT_CLIENT_ID && process.env.CRM_MICROSOFT_CLIENT_SECRET);
      return {
        ready: ok,
        setupHint: ok ? null : "Add CRM_MICROSOFT_CLIENT_ID and CRM_MICROSOFT_CLIENT_SECRET in workspace secrets to enable Microsoft OAuth.",
      };
    }
    case "zoom": {
      const ok = Boolean(process.env.CRM_ZOOM_CLIENT_ID && process.env.CRM_ZOOM_CLIENT_SECRET);
      return {
        ready: ok,
        setupHint: ok ? null : "Add CRM_ZOOM_CLIENT_ID and CRM_ZOOM_CLIENT_SECRET in workspace secrets to enable Zoom OAuth.",
      };
    }
    case "icloud_calendar":
      return { ready: true, setupHint: null };
    case "calendly":
      return { ready: true, setupHint: null };
  }
}

export function isConnectionProvider(value: unknown): value is ConnectionProviderId {
  return typeof value === "string" && (ALL_CONNECTION_PROVIDERS as string[]).includes(value);
}

function assertAuthorizedLocation(ctx: CRMContext, locationId: string): string {
  const id = assertUUID(locationId);
  if (!ctx.locations.some(loc => loc.id === id)) {
    throw new Error("Location not authorized.");
  }
  return id;
}

function toView(provider: ConnectionProviderId, row?: StoredRow | null): CalendarConnectionView {
  const readiness = providerReadiness(provider);
  return {
    provider,
    category: providerCategory(provider),
    status: row?.status ?? "disconnected",
    account_email: row?.account_email ?? null,
    account_name: row?.account_name ?? null,
    linked_calendar_id: row?.linked_calendar_id ?? null,
    linked_calendar_name: row?.linked_calendar_name ?? null,
    conflict_calendar_ids: Array.isArray(row?.conflict_calendar_ids) ? row.conflict_calendar_ids : [],
    available_calendars: Array.isArray(row?.available_calendars) ? row.available_calendars : [],
    sync_mode: row?.sync_mode ?? "two_way",
    auto_create_meeting_link: Boolean(row?.auto_create_meeting_link),
    last_synced_at: row?.last_synced_at ?? null,
    last_error: row?.last_error ?? null,
    ready: readiness.ready,
    setup_hint: readiness.setupHint,
  };
}

export async function getCalendarConnectionsSnapshot(
  ctx: CRMContext,
  locationId: string,
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const service = createServiceClient();
  const { data, error } = await service
    .from("crm_calendar_connections")
    .select(
      "id,tenant_id,location_id,user_id,provider,category,status,account_email,account_name,epoch,linked_calendar_id,linked_calendar_name,conflict_calendar_ids,available_calendars,sync_mode,auto_create_meeting_link,last_synced_at,last_error",
    )
    .eq("tenant_id", ctx.tenantId)
    .eq("location_id", locId)
    .eq("user_id", ctx.userId);
  if (error) {
    throw new Error(`Calendar connections could not be loaded: ${error.message}`);
  }
  const byProvider = new Map<ConnectionProviderId, StoredRow>();
  for (const row of (data ?? []) as StoredRow[]) {
    byProvider.set(row.provider, row);
  }
  return {
    location_id: locId,
    connections: ALL_CONNECTION_PROVIDERS.map(p => toView(p, byProvider.get(p))),
  };
}

function callbackUrl(request: Request): string {
  return `${applicationOrigin(request)}/api/crm/calendar-connections/callback`;
}

export async function startCalendarOAuth(
  ctx: CRMContext,
  locationId: string,
  provider: ConnectionProviderId,
  request: Request,
): Promise<{ auth_url: string }> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const readiness = providerReadiness(provider);
  if (!readiness.ready) {
    throw new Error(readiness.setupHint || `${provider} OAuth is not configured.`);
  }
  const effectiveProvider: ConnectionProviderId =
    provider === "google_meet" ? "google_calendar" : provider;

  const state = randomBytes(32).toString("hex");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const redirectUri = callbackUrl(request);
  const epoch = randomUUID();
  const encryptedVerifier = await sealCredential(
    verifier,
    credentialScope(ctx.tenantId, locId, ctx.userId, effectiveProvider, epoch),
    false,
  );
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  let authUrl: URL;
  if (effectiveProvider === "google_calendar") {
    authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.search = new URLSearchParams({
      client_id: process.env.CRM_GOOGLE_CLIENT_ID!,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GOOGLE_CALENDAR_SCOPES,
      access_type: "offline",
      prompt: "consent select_account",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
  } else if (effectiveProvider === "outlook_calendar" || effectiveProvider === "microsoft_teams") {
    authUrl = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    authUrl.search = new URLSearchParams({
      client_id: process.env.CRM_MICROSOFT_CLIENT_ID!,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: effectiveProvider === "microsoft_teams" ? MICROSOFT_TEAMS_SCOPES : MICROSOFT_CALENDAR_SCOPES,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
  } else if (effectiveProvider === "zoom") {
    authUrl = new URL("https://zoom.us/oauth/authorize");
    authUrl.search = new URLSearchParams({
      client_id: process.env.CRM_ZOOM_CLIENT_ID!,
      redirect_uri: redirectUri,
      response_type: "code",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
  } else {
    throw new Error(`Use the direct credentials form to connect ${effectiveProvider}.`);
  }

  const service = createServiceClient();
  const { error } = await service.from("crm_calendar_connections").upsert(
    {
      tenant_id: ctx.tenantId,
      location_id: locId,
      user_id: ctx.userId,
      provider: effectiveProvider,
      category: providerCategory(effectiveProvider),
      status: "authorizing",
      epoch,
      oauth_state_hash: sha256(state),
      oauth_verifier_encrypted: encryptedVerifier,
      oauth_expires_at: expiresAt,
      last_error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "location_id,user_id,provider" },
  );
  if (error) {
    throw new Error(`Could not start authorization: ${error.message}`);
  }
  return { auth_url: authUrl.toString() };
}

async function fetchGoogleCalendars(accessToken: string): Promise<ExternalCalendarItem[]> {
  const res = await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as {
    items?: Array<{ id?: string; summary?: string; primary?: boolean; accessRole?: string }>;
  } | null;
  return (json?.items ?? [])
    .filter(item => typeof item.id === "string" && item.id.length > 0)
    .map(item => ({
      id: item.id!,
      name: item.summary || item.id!,
      primary: Boolean(item.primary),
      accessRole: item.accessRole,
    }));
}

async function fetchMicrosoftCalendars(accessToken: string): Promise<ExternalCalendarItem[]> {
  const res = await fetch("https://graph.microsoft.com/v1.0/me/calendars?$select=id,name,isDefaultCalendar,canEdit", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as {
    value?: Array<{ id?: string; name?: string; isDefaultCalendar?: boolean; canEdit?: boolean }>;
  } | null;
  return (json?.value ?? [])
    .filter(item => typeof item.id === "string" && item.id.length > 0)
    .map(item => ({
      id: item.id!,
      name: item.name || "Calendar",
      primary: Boolean(item.isDefaultCalendar),
      accessRole: item.canEdit ? "writer" : "reader",
    }));
}

export async function completeCalendarOAuthCallback(request: Request): Promise<string> {
  const url = new URL(request.url);
  const origin = applicationOrigin(request);
  const returnBase = `${origin}/owner/calendar?view=connections`;
  const oauthError = url.searchParams.get("error");
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";

  if (oauthError) {
    return `${returnBase}&cal_error=${encodeURIComponent(`Authorization was cancelled (${oauthError}).`)}`;
  }
  if (!state || !code) {
    return `${returnBase}&cal_error=${encodeURIComponent("Missing OAuth state or authorization code.")}`;
  }

  const service = createServiceClient();
  const { data: row, error: lookupErr } = await service
    .from("crm_calendar_connections")
    .select("*")
    .eq("oauth_state_hash", sha256(state))
    .maybeSingle();

  if (lookupErr || !row) {
    return `${returnBase}&cal_error=${encodeURIComponent("Calendar authorization state expired or was already used. Please try Connect again.")}`;
  }
  const stored = row as StoredRow;
  if (!stored.oauth_expires_at || Date.parse(stored.oauth_expires_at) < Date.now()) {
    return `${returnBase}&cal_error=${encodeURIComponent("Calendar authorization timed out. Please try Connect again.")}`;
  }

  const scope = credentialScope(stored.tenant_id, stored.location_id, stored.user_id, stored.provider, stored.epoch);
  const verifier = stored.oauth_verifier_encrypted
    ? await openCredential(stored.oauth_verifier_encrypted, scope, false)
    : "";
  const redirectUri = callbackUrl(request);

  try {
    let grant: OAuthGrant;
    let accountEmail: string | null = null;
    let accountName: string | null = null;
    let calendars: ExternalCalendarItem[] = [];

    if (stored.provider === "google_calendar") {
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.CRM_GOOGLE_CLIENT_ID!,
          client_secret: process.env.CRM_GOOGLE_CLIENT_SECRET!,
          code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const tokenJson = (await tokenRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!tokenRes.ok || !tokenJson?.access_token) {
        throw new Error("Google token exchange failed.");
      }
      grant = {
        access_token: String(tokenJson.access_token),
        refresh_token: tokenJson.refresh_token ? String(tokenJson.refresh_token) : undefined,
        expires_at: Date.now() + Number(tokenJson.expires_in || 3600) * 1000,
        scope: tokenJson.scope ? String(tokenJson.scope) : undefined,
      };
      const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${grant.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      const profile = (await profileRes.json().catch(() => null)) as { email?: string; name?: string } | null;
      accountEmail = profile?.email ?? null;
      accountName = profile?.name ?? null;
      calendars = await fetchGoogleCalendars(grant.access_token);
    } else if (stored.provider === "outlook_calendar" || stored.provider === "microsoft_teams") {
      const tokenRes = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.CRM_MICROSOFT_CLIENT_ID!,
          client_secret: process.env.CRM_MICROSOFT_CLIENT_SECRET!,
          code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const tokenJson = (await tokenRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!tokenRes.ok || !tokenJson?.access_token) {
        throw new Error("Microsoft token exchange failed.");
      }
      grant = {
        access_token: String(tokenJson.access_token),
        refresh_token: tokenJson.refresh_token ? String(tokenJson.refresh_token) : undefined,
        expires_at: Date.now() + Number(tokenJson.expires_in || 3600) * 1000,
      };
      const meRes = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", {
        headers: { Authorization: `Bearer ${grant.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      const me = (await meRes.json().catch(() => null)) as { displayName?: string; mail?: string; userPrincipalName?: string } | null;
      accountEmail = me?.mail || me?.userPrincipalName || null;
      accountName = me?.displayName || null;
      if (stored.provider === "outlook_calendar") {
        calendars = await fetchMicrosoftCalendars(grant.access_token);
      }
    } else if (stored.provider === "zoom") {
      const basic = Buffer.from(`${process.env.CRM_ZOOM_CLIENT_ID}:${process.env.CRM_ZOOM_CLIENT_SECRET}`).toString("base64");
      const tokenRes = await fetch("https://zoom.us/oauth/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const tokenJson = (await tokenRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!tokenRes.ok || !tokenJson?.access_token) {
        throw new Error("Zoom token exchange failed.");
      }
      grant = {
        access_token: String(tokenJson.access_token),
        refresh_token: tokenJson.refresh_token ? String(tokenJson.refresh_token) : undefined,
        expires_at: Date.now() + Number(tokenJson.expires_in || 3600) * 1000,
      };
      const meRes = await fetch("https://api.zoom.us/v2/users/me", {
        headers: { Authorization: `Bearer ${grant.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      const me = (await meRes.json().catch(() => null)) as { email?: string; first_name?: string; last_name?: string } | null;
      accountEmail = me?.email ?? null;
      accountName = [me?.first_name, me?.last_name].filter(Boolean).join(" ") || null;
    } else {
      throw new Error("Unsupported OAuth provider.");
    }

    const primaryCal = calendars.find(c => c.primary) || calendars[0] || null;
    const encryptedGrant = await sealCredential(JSON.stringify(grant), scope, false);
    const nowIso = new Date().toISOString();

    await service
      .from("crm_calendar_connections")
      .update({
        status: "connected",
        account_email: accountEmail,
        account_name: accountName,
        encrypted_grant: encryptedGrant,
        oauth_state_hash: null,
        oauth_verifier_encrypted: null,
        oauth_expires_at: null,
        linked_calendar_id: stored.linked_calendar_id || primaryCal?.id || null,
        linked_calendar_name: stored.linked_calendar_name || primaryCal?.name || null,
        conflict_calendar_ids:
          stored.conflict_calendar_ids?.length
            ? stored.conflict_calendar_ids
            : primaryCal
              ? [primaryCal.id]
              : [],
        available_calendars: calendars,
        last_synced_at: nowIso,
        last_error: null,
        updated_at: nowIso,
      })
      .eq("id", stored.id);

    return `${returnBase}&connected=${encodeURIComponent(stored.provider)}`;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not complete OAuth connection.";
    await service
      .from("crm_calendar_connections")
      .update({
        status: "error",
        oauth_state_hash: null,
        oauth_verifier_encrypted: null,
        oauth_expires_at: null,
        last_error: message,
        updated_at: new Date().toISOString(),
      })
      .eq("id", stored.id);
    return `${returnBase}&cal_error=${encodeURIComponent(message)}`;
  }
}

export async function connectICloudCalendar(
  ctx: CRMContext,
  locationId: string,
  appleId: string,
  appPassword: string,
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const email = appleId.trim().toLowerCase();
  const pass = appPassword.trim();
  if (!email || !email.includes("@")) throw new Error("Enter a valid Apple ID email address.");
  if (pass.length < 8) throw new Error("Enter a valid Apple app-specific password.");

  const basic = Buffer.from(`${email}:${pass}`).toString("base64");
  const res = await fetch("https://caldav.icloud.com/", {
    method: "PROPFIND",
    headers: {
      Authorization: `Basic ${basic}`,
      Depth: "0",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`,
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error("iCloud rejected those credentials. Make sure you use an App-Specific Password from appleid.apple.com.");
  }
  if (!res.ok && res.status !== 207) {
    throw new Error(`Could not reach iCloud CalDAV (HTTP ${res.status}).`);
  }

  const epoch = randomUUID();
  const grant: ICloudGrant = { apple_id: email, app_password: pass };
  const encryptedGrant = await sealCredential(
    JSON.stringify(grant),
    credentialScope(ctx.tenantId, locId, ctx.userId, "icloud_calendar", epoch),
    false,
  );
  const defaultCals: ExternalCalendarItem[] = [
    { id: "icloud:primary", name: "iCloud Calendar (Primary)", primary: true, accessRole: "owner" },
  ];
  const nowIso = new Date().toISOString();
  const service = createServiceClient();
  const { error } = await service.from("crm_calendar_connections").upsert(
    {
      tenant_id: ctx.tenantId,
      location_id: locId,
      user_id: ctx.userId,
      provider: "icloud_calendar",
      category: "calendar",
      status: "connected",
      account_email: email,
      account_name: email,
      epoch,
      encrypted_grant: encryptedGrant,
      linked_calendar_id: "icloud:primary",
      linked_calendar_name: "iCloud Calendar (Primary)",
      conflict_calendar_ids: ["icloud:primary"],
      available_calendars: defaultCals,
      sync_mode: "two_way",
      last_synced_at: nowIso,
      last_error: null,
      updated_at: nowIso,
    },
    { onConflict: "location_id,user_id,provider" },
  );
  if (error) throw new Error(`Could not save iCloud connection: ${error.message}`);
  return getCalendarConnectionsSnapshot(ctx, locId);
}

export async function connectCalendlyToken(
  ctx: CRMContext,
  locationId: string,
  token: string,
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const trimmed = token.trim();
  if (trimmed.length < 20) throw new Error("Enter a valid Calendly Personal Access Token.");

  const meRes = await fetch("https://api.calendly.com/users/me", {
    headers: { Authorization: `Bearer ${trimmed}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (meRes.status === 401 || meRes.status === 403) {
    throw new Error("Calendly rejected that Personal Access Token. Generate a fresh token in Calendly Integrations → API & Webhooks.");
  }
  const meJson = (await meRes.json().catch(() => null)) as {
    resource?: { uri?: string; email?: string; name?: string };
  } | null;
  if (!meRes.ok || !meJson?.resource?.uri) {
    throw new Error("Could not verify Calendly account.");
  }

  let eventTypes: ExternalCalendarItem[] = [];
  try {
    const etRes = await fetch(
      `https://api.calendly.com/event_types?user=${encodeURIComponent(meJson.resource.uri)}&active=true`,
      { headers: { Authorization: `Bearer ${trimmed}`, Accept: "application/json" }, signal: AbortSignal.timeout(15000) },
    );
    const etJson = (await etRes.json().catch(() => null)) as {
      collection?: Array<{ uri?: string; name?: string }>;
    } | null;
    eventTypes = (etJson?.collection ?? [])
      .filter(e => e.uri)
      .map((e, idx) => ({ id: e.uri!, name: e.name || "Calendly Event Type", primary: idx === 0, accessRole: "owner" }));
  } catch {
    eventTypes = [];
  }
  if (!eventTypes.length) {
    eventTypes = [{ id: meJson.resource.uri, name: "All Calendly Events", primary: true, accessRole: "owner" }];
  }

  const epoch = randomUUID();
  const grant: CalendlyGrant = { token: trimmed, user_uri: meJson.resource.uri };
  const encryptedGrant = await sealCredential(
    JSON.stringify(grant),
    credentialScope(ctx.tenantId, locId, ctx.userId, "calendly", epoch),
    false,
  );
  const nowIso = new Date().toISOString();
  const service = createServiceClient();
  const { error } = await service.from("crm_calendar_connections").upsert(
    {
      tenant_id: ctx.tenantId,
      location_id: locId,
      user_id: ctx.userId,
      provider: "calendly",
      category: "calendar",
      status: "connected",
      account_email: meJson.resource.email ?? null,
      account_name: meJson.resource.name ?? null,
      epoch,
      encrypted_grant: encryptedGrant,
      linked_calendar_id: eventTypes[0].id,
      linked_calendar_name: eventTypes[0].name,
      conflict_calendar_ids: eventTypes.map(e => e.id),
      available_calendars: eventTypes,
      sync_mode: "one_way",
      last_synced_at: nowIso,
      last_error: null,
      updated_at: nowIso,
    },
    { onConflict: "location_id,user_id,provider" },
  );
  if (error) throw new Error(`Could not save Calendly connection: ${error.message}`);
  return getCalendarConnectionsSnapshot(ctx, locId);
}

export async function toggleGoogleMeet(
  ctx: CRMContext,
  locationId: string,
  enabled: boolean,
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const service = createServiceClient();
  const { data: gcal } = await service
    .from("crm_calendar_connections")
    .select("status,account_email,account_name")
    .eq("tenant_id", ctx.tenantId)
    .eq("location_id", locId)
    .eq("user_id", ctx.userId)
    .eq("provider", "google_calendar")
    .maybeSingle();

  if (enabled && gcal?.status !== "connected") {
    throw new Error("Google Meet requires Google Calendar to be connected first.");
  }

  const nowIso = new Date().toISOString();
  const { error } = await service.from("crm_calendar_connections").upsert(
    {
      tenant_id: ctx.tenantId,
      location_id: locId,
      user_id: ctx.userId,
      provider: "google_meet",
      category: "video",
      status: enabled ? "connected" : "disconnected",
      account_email: enabled ? (gcal?.account_email ?? null) : null,
      account_name: enabled ? (gcal?.account_name ?? null) : null,
      auto_create_meeting_link: enabled,
      last_synced_at: enabled ? nowIso : null,
      last_error: null,
      updated_at: nowIso,
    },
    { onConflict: "location_id,user_id,provider" },
  );
  if (error) throw new Error(`Could not update Google Meet: ${error.message}`);
  return getCalendarConnectionsSnapshot(ctx, locId);
}

export async function updateCalendarConnectionSettings(
  ctx: CRMContext,
  locationId: string,
  provider: ConnectionProviderId,
  patch: {
    linked_calendar_id?: string | null;
    linked_calendar_name?: string | null;
    conflict_calendar_ids?: string[];
    sync_mode?: SyncMode;
    auto_create_meeting_link?: boolean;
  },
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  if (patch.sync_mode && !["two_way", "one_way", "read_only"].includes(patch.sync_mode)) {
    throw new Error("Invalid sync mode.");
  }
  const service = createServiceClient();
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.linked_calendar_id !== undefined) update.linked_calendar_id = patch.linked_calendar_id;
  if (patch.linked_calendar_name !== undefined) update.linked_calendar_name = patch.linked_calendar_name;
  if (patch.conflict_calendar_ids !== undefined) {
    update.conflict_calendar_ids = patch.conflict_calendar_ids.filter(v => typeof v === "string" && v.trim().length > 0);
  }
  if (patch.sync_mode !== undefined) update.sync_mode = patch.sync_mode;
  if (patch.auto_create_meeting_link !== undefined) update.auto_create_meeting_link = Boolean(patch.auto_create_meeting_link);

  const { error } = await service
    .from("crm_calendar_connections")
    .update(update)
    .eq("tenant_id", ctx.tenantId)
    .eq("location_id", locId)
    .eq("user_id", ctx.userId)
    .eq("provider", provider);
  if (error) throw new Error(`Could not save calendar settings: ${error.message}`);
  return getCalendarConnectionsSnapshot(ctx, locId);
}

export async function syncCalendarConnection(
  ctx: CRMContext,
  locationId: string,
  provider: ConnectionProviderId,
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const service = createServiceClient();
  const { data: row, error } = await service
    .from("crm_calendar_connections")
    .select("*")
    .eq("tenant_id", ctx.tenantId)
    .eq("location_id", locId)
    .eq("user_id", ctx.userId)
    .eq("provider", provider)
    .maybeSingle();
  if (error || !row || (row as StoredRow).status !== "connected") {
    throw new Error("Connect this calendar first before syncing.");
  }
  const stored = row as StoredRow;
  let calendars = stored.available_calendars ?? [];
  if (stored.encrypted_grant && (provider === "google_calendar" || provider === "outlook_calendar")) {
    const scope = credentialScope(stored.tenant_id, stored.location_id, stored.user_id, stored.provider, stored.epoch);
    const grant = JSON.parse(await openCredential(stored.encrypted_grant, scope, false)) as OAuthGrant;
    if (provider === "google_calendar" && grant.access_token) {
      const fresh = await fetchGoogleCalendars(grant.access_token);
      if (fresh.length) calendars = fresh;
    } else if (provider === "outlook_calendar" && grant.access_token) {
      const fresh = await fetchMicrosoftCalendars(grant.access_token);
      if (fresh.length) calendars = fresh;
    }
  }
  const nowIso = new Date().toISOString();
  await service
    .from("crm_calendar_connections")
    .update({
      available_calendars: calendars,
      last_synced_at: nowIso,
      last_error: null,
      updated_at: nowIso,
    })
    .eq("id", stored.id);
  return getCalendarConnectionsSnapshot(ctx, locId);
}

export async function disconnectCalendarConnection(
  ctx: CRMContext,
  locationId: string,
  provider: ConnectionProviderId,
): Promise<CalendarConnectionsSnapshot> {
  const locId = assertAuthorizedLocation(ctx, locationId);
  const service = createServiceClient();
  const providersToDisconnect: ConnectionProviderId[] =
    provider === "google_calendar" ? ["google_calendar", "google_meet"] : [provider];

  const nowIso = new Date().toISOString();
  const { error } = await service
    .from("crm_calendar_connections")
    .update({
      status: "disconnected",
      account_email: null,
      account_name: null,
      encrypted_grant: null,
      oauth_state_hash: null,
      oauth_verifier_encrypted: null,
      oauth_expires_at: null,
      linked_calendar_id: null,
      linked_calendar_name: null,
      conflict_calendar_ids: [],
      available_calendars: [],
      auto_create_meeting_link: false,
      last_error: null,
      updated_at: nowIso,
    })
    .eq("tenant_id", ctx.tenantId)
    .eq("location_id", locId)
    .eq("user_id", ctx.userId)
    .in("provider", providersToDisconnect);
  if (error) throw new Error(`Could not disconnect calendar: ${error.message}`);
  return getCalendarConnectionsSnapshot(ctx, locId);
}
