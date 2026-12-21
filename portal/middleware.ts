import { type NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

function devExpoWebCorsOrigin(request: NextRequest, path: string): string | null {
  if (process.env.NODE_ENV === "production") return null;
  if (!path.startsWith("/api/owner/") && !path.startsWith("/api/crm") && !path.startsWith("/api/mobile/")) {
    return null;
  }
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const replitDevDomain = process.env.REPLIT_DEV_DOMAIN;
  const allowed = new Set<string>([
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    ...(replitDevDomain ? [`https://${replitDevDomain}:8080`] : []),
  ]);
  return allowed.has(origin) ? origin : null;
}

function applyCorsHeaders(headers: Headers, origin: string) {
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Vary", "Origin");
}

export async function middleware(request: NextRequest) {
  if (request.headers.get("expo-platform")) {
    return NextResponse.next();
  }

  const path = request.nextUrl.pathname;
  if (path === "/dashboard-review") {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }

  const devCorsOrigin = devExpoWebCorsOrigin(request, path);
  if (devCorsOrigin && request.method === "OPTIONS") {
    const preflight = new NextResponse(null, { status: 204 });
    applyCorsHeaders(preflight.headers, devCorsOrigin);
    return preflight;
  }

  // Deployment healthcheck — must return 200 immediately with no auth/DB calls.
  if (path === "/api/health") {
    return NextResponse.next();
  }

  // Agent OAuth metadata, token endpoints and delegated MCP calls carry their
  // own credentials; there is no portal session to refresh.
  if (path.startsWith("/.well-known/") || /^\/api\/oauth\/(token|register|revoke)$/.test(path)) {
    return NextResponse.next();
  }
  if (path === "/api/mcp" && /^Bearer\s+cha_/i.test(request.headers.get("authorization") ?? "")) {
    return NextResponse.next();
  }

  // Public booking pages require no authentication.
  if (path.startsWith("/book")) {
    return NextResponse.next();
  }
  if (path === "/api/crm/lead-booking") {
    return NextResponse.next();
  }

  // Public embeddable lead capture forms and auto-resize script require no authentication.
  if (path.startsWith("/forms") || path.startsWith("/api/crm/forms/public") || path.startsWith("/embed/")) {
    return NextResponse.next();
  }

  // Meta Lead Ads webhook verification & leadgen delivery carry their own HMAC signature.
  if (path === "/api/crm/ingress/meta") {
    return NextResponse.next();
  }

  // /platform/setup is the one-time bootstrap page — intentionally accessible
  // without authentication. The page itself (and its API route) enforce the
  // platform_init guard server-side on every request. Once initialized, the
  // page redirects to /login so no further middleware action is needed here.
  if (path.startsWith("/platform/setup")) {
    return NextResponse.next();
  }

  // /auth/claim is the invite claim page — accessible without prior auth.
  if (path.startsWith("/auth/claim")) {
    return NextResponse.next();
  }

  // /auth/accept-invite is the callback page for owner/admin/coach invite links.
  if (path.startsWith("/auth/accept-invite")) {
    return NextResponse.next();
  }

  // Public legal / support pages — no auth required (Apple App Store review).
  if (path === "/privacy" || path === "/support") {
    return NextResponse.next();
  }

  const response = await updateSession(request);
  if (devCorsOrigin) {
    applyCorsHeaders(response.headers, devCorsOrigin);
  }
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - image files
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
