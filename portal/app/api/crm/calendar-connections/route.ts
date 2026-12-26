import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from "next/server";
import { crmContext } from "@/lib/crm/context";
import {
  connectCalendlyToken,
  connectICloudCalendar,
  disconnectCalendarConnection,
  getCalendarConnectionsSnapshot,
  isConnectionProvider,
  startCalendarOAuth,
  syncCalendarConnection,
  toggleGoogleMeet,
  updateCalendarConnectionSettings,
} from "@/lib/crm/calendar-connections";
import type { SyncMode } from "@/lib/crm/calendar-connections-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function onGET(request: Request) {
  try {
    const ctx = await crmContext(request);
    const locationId = new URL(request.url).searchParams.get("location_id") || "";
    if (!locationId) return fail("location_id is required.", 400);
    const snapshot = await getCalendarConnectionsSnapshot(ctx, locationId);
    return NextResponse.json({ snapshot });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not load calendar connections.";
    const status = /sign-in/i.test(msg) ? 401 : /authorized/i.test(msg) ? 403 : 400;
    return fail(msg, status);
  }
}

async function onPOST(request: Request) {
  try {
    const ctx = await crmContext(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return fail("Invalid JSON body.");
    const locationId = typeof body.location_id === "string" ? body.location_id : "";
    const action = typeof body.action === "string" ? body.action : "";
    if (!locationId) return fail("location_id is required.");

    if (action === "start_oauth") {
      if (!isConnectionProvider(body.provider)) return fail("Valid provider is required.");
      const result = await startCalendarOAuth(ctx, locationId, body.provider, request);
      return NextResponse.json(result);
    }

    if (action === "connect_icloud") {
      const appleId = typeof body.apple_id === "string" ? body.apple_id : "";
      const appPassword = typeof body.app_password === "string" ? body.app_password : "";
      const snapshot = await connectICloudCalendar(ctx, locationId, appleId, appPassword);
      return NextResponse.json({ snapshot });
    }

    if (action === "connect_calendly_token") {
      const token = typeof body.token === "string" ? body.token : "";
      const snapshot = await connectCalendlyToken(ctx, locationId, token);
      return NextResponse.json({ snapshot });
    }

    if (action === "toggle_google_meet") {
      const enabled = Boolean(body.enabled);
      const snapshot = await toggleGoogleMeet(ctx, locationId, enabled);
      return NextResponse.json({ snapshot });
    }

    if (action === "update_settings") {
      if (!isConnectionProvider(body.provider)) return fail("Valid provider is required.");
      const snapshot = await updateCalendarConnectionSettings(ctx, locationId, body.provider, {
        linked_calendar_id:
          body.linked_calendar_id === null || typeof body.linked_calendar_id === "string"
            ? body.linked_calendar_id
            : undefined,
        linked_calendar_name:
          body.linked_calendar_name === null || typeof body.linked_calendar_name === "string"
            ? body.linked_calendar_name
            : undefined,
        conflict_calendar_ids: Array.isArray(body.conflict_calendar_ids)
          ? (body.conflict_calendar_ids.filter((v): v is string => typeof v === "string"))
          : undefined,
        sync_mode:
          typeof body.sync_mode === "string" ? (body.sync_mode as SyncMode) : undefined,
        auto_create_meeting_link:
          typeof body.auto_create_meeting_link === "boolean" ? body.auto_create_meeting_link : undefined,
      });
      return NextResponse.json({ snapshot });
    }

    if (action === "sync_now") {
      if (!isConnectionProvider(body.provider)) return fail("Valid provider is required.");
      const snapshot = await syncCalendarConnection(ctx, locationId, body.provider);
      return NextResponse.json({ snapshot });
    }

    if (action === "disconnect") {
      if (!isConnectionProvider(body.provider)) return fail("Valid provider is required.");
      const snapshot = await disconnectCalendarConnection(ctx, locationId, body.provider);
      return NextResponse.json({ snapshot });
    }

    return fail(`Unknown action "${action}".`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Calendar connection action failed.";
    const status = /sign-in/i.test(msg) ? 401 : /authorized/i.test(msg) ? 403 : 400;
    return fail(msg, status);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
export const POST = ownerRoute(onPOST, { crm: true });
