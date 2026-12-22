import { ownerRoute } from '@/lib/owner/scope';
/**
 * GET /api/admin/waivers/[familyId]/pdf
 *
 * Admin-only route that generates a signed-agreement PDF on the fly using
 * pdf-lib. Renders the stored body_text, family_waivers metadata, and the
 * captured parent signature PNG from the `waiver-signatures` bucket (when
 * present) and streams the PDF directly to the browser.
 */
import { NextResponse } from "next/server";

import { readAppRole, readTenantId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import {
  buildSignedWaiverPdf,
  normalizeSignatureStoragePath,
} from "@/lib/waiverSignaturePdf";
import { formatAthleteBirthday, formatAthleteSport } from "@/lib/athleteProfile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function onGET(
  req: Request,
  { params }: { params: Promise<{ familyId: string }> },
) {
  const phone = req.headers.get('authorization') != null
    ? await (await import('@/lib/phoneStaff')).phoneStaff(req)
    : null;
  const supabase = phone?.client ?? await createClient();
  const session = phone ? phone.session : (await supabase.auth.getSession()).data.session;

  if (!session) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }

  const role = readAppRole(session);
  if (role !== "admin" && role !== "owner" && role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const tenantId = readTenantId(session);
  if (!tenantId) {
    return NextResponse.json({ error: "No tenant" }, { status: 400 });
  }

  const { familyId } = await params;
  const svc = createServiceClient();

  type FamilyWaiverRow = {
    id: string;
    signed_at: string;
    app_version: string | null;
    ip_address: string | null;
    signature_image_path: string | null;
    waiver: { body_text: string; version: number; effective_date: string } | null;
    family: {
      parent_first_name: string;
      parent_last_name: string | null;
      parent_email: string;
      tenant_id: string;
    } | null;
  };

  const { data: fw } = await svc
    .from("family_waivers")
    .select(
      `id, signed_at, app_version, ip_address, signature_image_path,
       waiver:waiver_id(body_text, version, effective_date),
       family:family_id(parent_first_name, parent_last_name, parent_email, tenant_id)`,
    )
    .eq("family_id", familyId)
    .order("signed_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!fw) {
    return NextResponse.json(
      { error: "No signed waiver found for this family." },
      { status: 404 },
    );
  }

  const fwTyped = fw as unknown as FamilyWaiverRow;
  const family = fwTyped.family;

  if (!family || family.tenant_id !== tenantId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const waiver = fwTyped.waiver;
  if (!waiver) {
    return NextResponse.json({ error: "Waiver not found" }, { status: 404 });
  }

  const [{ data: kids }, signaturePngBytes] = await Promise.all([
    svc
      .from("kids")
      .select("first_name, last_name, birthday, sport_type")
      .eq("family_id", familyId)
      .limit(10),
    (async (): Promise<Uint8Array | null> => {
      if (!fwTyped.signature_image_path) return null;
      const storagePath = normalizeSignatureStoragePath(fwTyped.signature_image_path);
      if (!storagePath) return null;
      const { data: blob, error: dlErr } = await svc.storage
        .from("waiver-signatures")
        .download(storagePath);
      if (dlErr || !blob) {
        console.warn("[waiver-pdf] failed to download signature image:", storagePath, dlErr?.message);
        return null;
      }
      const arrayBuf = await blob.arrayBuffer();
      return new Uint8Array(arrayBuf);
    })(),
  ]);

  const parentName = `${family.parent_first_name} ${family.parent_last_name ?? ""}`.trim();
  const kidRows = (kids ?? []) as Array<{
    first_name: string;
    last_name: string | null;
    birthday: string | null;
    sport_type: string | null;
  }>;
  const kidNames =
    kidRows
      .map((k) => `${k.first_name}${k.last_name ? ` ${k.last_name}` : ""}`)
      .join(", ") || "—";
  const kidBirthdays = kidRows
    .map((k) => (k.birthday ? formatAthleteBirthday(k.birthday) : null))
    .filter((v): v is string => Boolean(v && v !== "—"));
  const kidSports = kidRows
    .map((k) => (k.sport_type ? formatAthleteSport(k.sport_type) : null))
    .filter((v): v is string => Boolean(v && v !== "—"));

  const pdfBytes = await buildSignedWaiverPdf({
    parentName,
    parentEmail: family.parent_email,
    kidNames,
    kidBirthday: kidBirthdays.length > 0 ? kidBirthdays.join(", ") : null,
    kidSport: kidSports.length > 0 ? kidSports.join(", ") : null,
    signedAtIso: fwTyped.signed_at,
    ipAddress: fwTyped.ip_address,
    appVersion: fwTyped.app_version,
    waiverVersion: waiver.version,
    effectiveDate: waiver.effective_date,
    bodyText: waiver.body_text,
    signaturePngBytes,
  });

  const safeParent = parentName.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
  const filename = `agreement-${safeParent}-v${waiver.version}.pdf`;

  return new Response(Buffer.from(pdfBytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = ownerRoute(onGET);
