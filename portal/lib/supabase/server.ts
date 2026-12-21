import { scopedTransport } from '@/lib/agent/scopedFetch';
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { delegatedCookieStore } from "@/lib/agent/delegatedSession";

type CookieWrite = { name: string; value: string; options: CookieOptions };

export async function createClient() {
  // An authorized agent operation runs as the delegating person's own
  // server-held session (see lib/agent/delegatedSession.ts), never the
  // agent's own credentials and never the incoming request's cookies.
  const cookieStore = delegatedCookieStore() ?? await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      ...scopedTransport(),
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: CookieWrite[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component — cookies cannot be set here.
            // The middleware refreshes the session cookie on every request,
            // so missing writes here are harmless.
          }
        },
      },
    },
  );
}
