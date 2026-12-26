"use server";

import { ownerAction } from '@/lib/owner/scope';
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from "@/lib/email";
import { readAppRole, readTenantId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/serviceClient";

/**
 * Publish a new waiver version.
 *
 * Atomicity guarantee:
 *   The actual deactivate+insert work is delegated to the
 *   `publish_waiver_version` PL/pgSQL function, which runs both steps inside
 *   a single DB transaction.  This means the unique partial index
 *   idx_waivers_one_active_per_tenant is never violated and the tenant is
 *   never left with zero active waivers — even under transient failures.
 */
export const publishNewWaiverVersion = ownerAction({ tenantWide: true, soft: true }, async function publishNewWaiverVersion(
  _prev: unknown,
  formData: FormData,
): Promise<{ ok?: boolean; version?: number; error?: string }> {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) redirect("/login?reason=unauthenticated");
  if (!["admin", "owner"].includes(readAppRole(session))) redirect("/logout?reason=forbidden");

  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const bodyText = (formData.get("body_text") as string | null)?.trim();
  const effectiveDate =
    (formData.get("effective_date") as string | null) ||
    new Date().toISOString().slice(0, 10);

  if (!bodyText) {
    return { error: "Contract text cannot be empty." };
  }

  const svc = createServiceClient();

  const { data, error } = await svc.rpc("publish_waiver_version", {
    p_tenant_id: tenantId,
    p_body_text: bodyText,
    p_effective_date: effectiveDate,
  });

  if (error) return { error: error.message };

  const newVersion = (data as Array<{ new_version: number }>)?.[0]?.new_version;

  revalidatePath("/admin/waivers");
  return { ok: true, version: newVersion };
});

/**
 * Send a waiver-reminder email to a family.
 *
 * The email body includes:
 *   - A Ballpark deep-link (ballpark:///) that opens the app directly.
 *   - App store fallback instructions for families without the app.
 */
export const sendWaiverReminder = ownerAction({ args: ['family_id'], soft: true }, async function sendWaiverReminder(
  familyId: string,
): Promise<{ ok?: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return { error: "Unauthenticated" };
  if (!["admin", "owner"].includes(readAppRole(session))) return { error: "Forbidden" };

  const tenantId = readTenantId(session);
  if (!tenantId) return { error: "No tenant" };

  const svc = createServiceClient();

  const { data: family } = await svc
    .from("families")
    .select("parent_first_name, parent_email")
    .eq("id", familyId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!family?.parent_email) {
    return { error: "No email on file for this family." };
  }

  const branding = await resolveEmailBranding(svc, {
    tenantId,
    fallbackBusinessName: "Clubhouse",
  });
  const businessName = branding.businessName;

  // Deep link that opens the mobile app on iOS and Android.
  // The app routes unsigned/outdated families to the waiver prompt from the home screen.
  const deepLink = "ballpark:///";

  const { from } = buildEmailSender({ businessName });

  const textBody = [
    `Hi ${family.parent_first_name},`,
    ``,
    `Your membership agreement with ${businessName} needs your signature before you can book sessions.`,
    ``,
    `Open the app to review and sign:`,
    `  ${deepLink}`,
    ``,
    `Don't have the app yet? Download it from the App Store or Google Play, then sign in with this email address.`,
    ``,
    `If you have any questions, just reply to this email.`,
    ``,
    `Thank you,`,
    businessName,
  ].join("\n");

  const htmlBody = renderEmailLayout({
    theme: branding.theme,
    businessName,
    logoUrl: branding.logoUrl,
    eyebrow: "Action Required",
    heading: "Sign your membership agreement",
    paragraphs: [
      `Hi ${family.parent_first_name},`,
      `Your membership agreement with ${businessName} needs your signature before you can book sessions.`,
    ],
    cta: { label: "Sign Your Membership Agreement", url: deepLink },
    callout: {
      title: "Need the App?",
      text: "The button above opens the mobile app directly. If it doesn't open, launch the app manually — the agreement prompt will appear on your home screen. If you haven't installed it yet, download it from the App Store or Google Play and sign in with this email address.",
      tone: "info",
    },
    footerNote: `Questions? Reply directly to this email · ${businessName}`,
  });

  return sendResendEmail({
    to: family.parent_email,
    from,
    subject: `Action required: Sign your membership agreement`,
    text: textBody,
    html: htmlBody,
  });
});
