import PortalVitals from '@/components/PortalVitals';
import { redirect } from "next/navigation";
import { getRequestAuth, getSessionHint } from "@/lib/supabase/requestAuth";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { readAppRole } from "@/lib/auth";
import { HQShell } from "@/components/hq/HQShell";
import type { ReactNode } from "react";

export const metadata = {
  title: "HQ — Clubhouse by Infinite Hitting",
};

export default async function HQLayout({ children }: { children: ReactNode }) {
  // The super_admins lookup starts alongside identity verification, keyed by
  // the session's user id. Its result only counts when it matches the
  // verified user; the checks below run in the same order as before.
  const serviceClient = createServiceClient();
  const superAdminRow = async (userId: string) =>
    await serviceClient.from("super_admins").select("id").eq("user_id", userId).maybeSingle();
  const hint = await getSessionHint();
  const early = hint.userId && hint.role === 'super_admin' ? superAdminRow(hint.userId) : null;
  early?.catch(() => {});

  const { user, session } = await getRequestAuth();
  if (!user) redirect("/login?reason=unauthenticated");

  const role = readAppRole(session);

  if (role !== "super_admin") {
    if (role === "owner") redirect("/owner");
    if (role === "admin") redirect("/admin");
    if (role === "coach") redirect("/coach/inbox");
    redirect("/logout?reason=parent");
  }

  // DB-level verification: confirm a super_admins row actually exists for this
  // user. JWT claims are trusted for routing but the DB row is the authoritative
  // enforcement boundary — protects against stale/tampered tokens.
  const { data: saRow } = await (early && hint.userId === user.id ? early : superAdminRow(user.id));

  if (!saRow) {
    // JWT says super_admin but no DB row — boot to login.
    redirect("/login?reason=unauthorized");
  }

  return <HQShell email={user.email ?? ""}>{process.env.REPLIT_DEPLOYMENT==='1' && <PortalVitals/>}{children}</HQShell>;
}
