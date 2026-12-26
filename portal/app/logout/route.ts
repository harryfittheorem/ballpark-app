import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Sign-out endpoint. Implemented as a Route Handler (not invoked from a
 * Server Component) because cookie writes are only allowed in Route
 * Handlers and Server Actions. Anything that needs to evict a session
 * (e.g. a parent who reached a coach/admin route) redirects here.
 *
 * `?reason=parent` is preserved so the login screen can show the
 * "this portal is for coaches and admins" message after the redirect.
 *
 * The redirect is relative on purpose: the browser resolves it against the
 * address it is already using, so it cannot break on (or be steered by) the
 * host and protocol headers added by the proxies in front of the portal.
 */
async function handler(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut();
    if (error) console.error("[logout] sign-out was not confirmed:", error.name);
  } catch (error) {
    console.error("[logout] sign-out failed:", error instanceof Error ? error.name : "unknown");
  }

  // signOut() keeps the cookies when the auth server cannot be reached. Always
  // clear them, or the person is still signed in on the login page.
  const store = await cookies();
  for (const { name } of store.getAll()) {
    if (/^sb-.+-auth-token/.test(name)) store.delete(name);
  }

  const reason = request.nextUrl.searchParams.get("reason") ?? "signedout";
  return new NextResponse(null, {
    status: 303,
    headers: { Location: `/login?reason=${encodeURIComponent(reason)}`, "Cache-Control": "no-store" },
  });
}

export const GET = handler;
export const POST = handler;
