"use client";

import { useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/Button";
import { BallLoader } from "@/components/ui/Loader";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4;
    if (pad) b64 += "=".repeat(4 - pad);
    return JSON.parse(atob(b64)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getRoleDestination(accessToken: string, userMeta: Record<string, unknown>): string {
  const payload = decodeJwtPayload(accessToken);
  const jwtRole = payload?.app_role as string | undefined;
  const metaRole = userMeta?.app_role as string | undefined;
  const role = (jwtRole && jwtRole !== "parent") ? jwtRole : (metaRole ?? "parent");

  if (role === "owner") return "/owner";
  if (role === "admin") return "/admin";
  if (role === "super_admin") return "/hq";
  if (role === "coach") return "/coach/inbox";
  return null as unknown as string;
}

/** Only the agent-connection consent page may be a post-login return path. */
export function safeReturnPath(value: string | undefined): string | null {
  // The phone app's "Complete Enrollment" button: exactly one enrollment, nothing else.
  if (value && /^\/owner\/enroll\?resume=[0-9a-f-]{36}$/i.test(value)) return value;
  if (!value || !value.startsWith("/oauth/authorize?") || value.includes("//") || value.includes("\\")) return null;
  return value;
}

export function LoginForm({ initialError, next }: { initialError?: string; next?: string }) {
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [loading, setLoading] = useState(false);
  const [entering, setEntering] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const form = e.currentTarget;
    const email = (form.elements.namedItem("email") as HTMLInputElement).value.trim();
    const password = (form.elements.namedItem("password") as HTMLInputElement).value;

    if (!email || !password) {
      setError("Please enter both email and password.");
      setLoading(false);
      return;
    }

    const auth = await import('@/lib/supabase/client').catch(() => null);
    if (!auth) {
      setError('Sign-in could not load. You were not signed in. Refresh and try again.');
      setLoading(false);
      return;
    }
    const supabase = auth.createClient();
    const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });

    if (authError || !data.session) {
      setError("Email or password is incorrect.");
      setLoading(false);
      return;
    }

    const meta = (data.user?.user_metadata ?? {}) as Record<string, unknown>;
    const destination = getRoleDestination(data.session.access_token, meta);

    if (!destination) {
      // Same exit as every other parent: /logout clears the session, then shows the parent message.
      window.location.href = "/logout?reason=parent";
      return;
    }

    // Visual hand-off while the portal loads; navigation is unchanged.
    setEntering(true);
    // Full page navigate so the browser sends the newly-set cookies with the
    // next request — avoids the Next.js server-action cookie timing issue.
    window.location.href = safeReturnPath(next) ?? destination;
  }

  const isParentError = error?.includes("Parents please");

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-warning/40 bg-warning-bg px-4 py-3 text-sm text-warning"
        >
          {error}
        </div>
      ) : null}

      <Input
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        required
        label="Email"
        disabled={loading}
      />
      <PasswordInput
        id="password"
        name="password"
        autoComplete="current-password"
        required
        label="Password"
        disabled={loading}
      />
      {!isParentError && (
        <Button type="submit" size="lg" block loading={loading} loadingLabel="Signing in…">
          Sign in
        </Button>
      )}
      {entering && typeof document !== "undefined"
        ? createPortal(
            <div className="gx-signin-veil">
              <BallLoader label="Signing in" />
            </div>,
            document.body,
          )
        : null}
    </form>
  );
}
