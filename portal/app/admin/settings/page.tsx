import { ownerPage } from '@/lib/owner/scope';
/**
 * Admin tenant settings page.
 *
 * Lets operators view and update per-tenant configuration fields:
 * - HitTrax Facility ID
 * - Public booking link
 * - Per-location cage rental toggle
 */
import { Activity, Link2, MapPin } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Notice, StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";
import { createClient } from "@/lib/supabase/server";
import { readAppRole, readTenantId } from "@/lib/auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { saveFacilityId, toggleCageRental } from "./actions";
import { LocationAdAccountPanel } from "@/components/marketing/AdAccountSettings";
import { CopyBookingLink } from "./CopyBookingLink";
import { FormSubmit } from "@/components/ui/FormSubmit";

type Location = {
  id: string;
  name: string;
  cage_rental_enabled: boolean;
};

async function AdminSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) redirect("/login?reason=unauthenticated");
  const role = readAppRole(session);
  if (role !== "admin" && role !== "owner") redirect("/logout?reason=forbidden");

  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const { data } = await supabase
    .from("tenants")
    .select("name, slug, hittrax_facility_id")
    .eq("id", tenantId)
    .maybeSingle();

  const facilityId = data?.hittrax_facility_id ?? null;
  const tenantName = data?.name ?? null;
  const tenantSlug = data?.slug ?? null;

  // Fetch all locations for this tenant to show cage rental toggles
  const { data: locationsRaw } = await (supabase as unknown as import("@supabase/supabase-js").SupabaseClient)
    .from("locations")
    .select("id, name, cage_rental_enabled")
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true });

  const locations: Location[] = (locationsRaw ?? []) as Location[];

  // Build the public booking URL from the current request host
  const reqHeaders = await headers();
  const host = reqHeaders.get("host") ?? "localhost:3000";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  const bookingUrl = tenantSlug
    ? `${protocol}://${host}/book/${tenantSlug}`
    : null;

  const sp = await searchParams;
  const errorMsg = sp.error ? decodeURIComponent(sp.error) : null;
  const saved = sp.saved === "1";

  return (
    <StaffPage>
      <StaffPageHeader eyebrow="Configuration" title="Tenant Settings" description={tenantName ?? undefined} />

      {saved && <Notice tone="success">Settings saved successfully.</Notice>}
      {errorMsg && <Notice tone="danger">{errorMsg}</Notice>}

      {bookingUrl && (
        <Card padding="lg" accent>
          <CardHeader
            title={<span className="inline-flex items-center gap-2"><Link2 size={17} className="text-gold" aria-hidden="true" />Public Booking Link</span>}
            subtitle="Share this URL so prospective members can browse availability and book sessions online — no login required."
          />
          <div className="mt-4">
            <CopyBookingLink url={bookingUrl} />
          </div>
        </Card>
      )}

      <Card padding="lg" accent>
        <CardHeader
          title={<span className="inline-flex items-center gap-2"><Activity size={17} className="text-gold" aria-hidden="true" />HitTrax Integration</span>}
          subtitle={
            <>
              The Facility ID scopes data pulls to this franchise location. It is
              passed as the <code className="text-gold">FacilityID</code> query
              parameter in every HitTrax polling request. Leave blank to poll
              without a facility filter.
            </>
          }
        />

        <form
          action={saveFacilityId}
          className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <Input
              id="hittrax_facility_id"
              name="hittrax_facility_id"
              type="text"
              label="HitTrax Facility ID"
              defaultValue={facilityId ?? ""}
              placeholder="e.g. 6514"
            />
          </div>
          <Button type="submit" loadingLabel="Saving…">
            Save
          </Button>
        </form>
      </Card>

      {locations.length > 0 && (
        <Card padding="lg" accent>
          <CardHeader
            title={<span className="inline-flex items-center gap-2"><MapPin size={17} className="text-gold" aria-hidden="true" />Location Settings</span>}
            subtitle={<>Enable cage rentals per location. When enabled, members see a &ldquo;Cage Rentals&rdquo; tab alongside Hitting Lessons in the app.</>}
          />
          <div className="mt-5 grid gap-2.5">
            {locations.map((loc) => (
              <div key={loc.id} className="st-setting-row">
                <div className="min-w-0">
                  <p className="m-0 text-sm font-medium text-cream-light">{loc.name}</p>
                  <p className="m-0 text-xs text-fg-3">
                    Cage rentals {loc.cage_rental_enabled ? "on" : "off"}
                  </p>
                </div>
                <form action={toggleCageRental}>
                  <input type="hidden" name="location_id" value={loc.id} />
                  <input
                    type="hidden"
                    name="enabled"
                    value={loc.cage_rental_enabled ? "false" : "true"}
                  />
                  <FormSubmit
                    className="ui-switch"
                    role="switch"
                    aria-checked={loc.cage_rental_enabled}
                    aria-label={`Cage rentals for ${loc.name}`}
                  >
                    {null}
                  </FormSubmit>
                </form>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card padding="lg" accent>
        <CardHeader title="Scheduling" subtitle="Cage setup, capacity, and camps stay available from Settings." />
        <nav aria-label="Scheduling tools" className="mt-4 flex flex-wrap gap-4">
          <a className="text-gold" href="/admin/settings/cages">Cages</a>
          <a className="text-gold" href="/admin/settings/capacity">Capacity</a>
          <a className="text-gold" href="/admin/schedule/camps">Camps & clinics</a>
        </nav>
      </Card>
      <Card padding="lg" accent>
        <CardHeader title="Ad account" />
        <div className="mt-4">
          <LocationAdAccountPanel />
        </div>
      </Card>
    </StaffPage>
  );
}

export default ownerPage(AdminSettingsPage);
