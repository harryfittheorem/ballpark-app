import { NextResponse } from "next/server";
import { completeCalendarOAuthCallback } from "@/lib/crm/calendar-connections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const redirectUrl = await completeCalendarOAuthCallback(request);
  return NextResponse.redirect(redirectUrl, 302);
}
