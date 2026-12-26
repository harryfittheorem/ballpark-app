import { ownerPage } from '@/lib/owner/scope';
/**
 * Admin coaches listing page.
 *
 * Shows all active coaches in the tenant with a link to manage their
 * location assignments.
 */

import { redirect } from "next/navigation";
import { MapPin, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Initials, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";
import { CoachAvailabilityButton } from "@/components/coaches/CoachAvailabilityModal";
import { createClient } from "@/lib/supabase/server";
import { readAppRole, readTenantId } from "@/lib/auth";

type Coach = {
  id: string;
  first_name: string;
  last_name: string;
  specialty: string | null;
  is_active: boolean;
  primary_location_id: string | null;
};

type CoachWithLocation = Coach & {
  primary_location_name: string | null;
};

async function AdminCoachesPage() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) redirect("/login?reason=unauthenticated");
  const role = readAppRole(session);
  if (role !== "admin" && role !== "owner") redirect("/logout?reason=forbidden");
  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const { data: coaches } = await supabase
    .from("coaches")
    .select("id, first_name, last_name, specialty, is_active, primary_location_id")
    .eq("tenant_id", tenantId)
    .order("last_name");

  const { data: locations } = await supabase
    .from("locations")
    .select("id, name")
    .eq("tenant_id", tenantId);

  type LocRow = { id: string; name: string };
  type CoachRow = { id: string; first_name: string; last_name: string; specialty: string | null; is_active: boolean; primary_location_id: string | null };

  const locationMap = new Map((locations ?? []).map((l: LocRow) => [l.id, l.name]));

  const rows: CoachWithLocation[] = ((coaches ?? []) as CoachRow[]).map((c: CoachRow) => {
    const locName = c.primary_location_id
      ? String(locationMap.get(c.primary_location_id) ?? "")
      : null;
    return { ...c, primary_location_name: locName || null };
  });

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin", label: "Admin" }}
        eyebrow="Staff"
        title="Coaches"
        description="Manage coach location assignments."
      />

      {rows.length === 0 ? (
        <EmptyState icon={<Users size={20} />} title="No coaches found.">
          Coaches added by the owner will appear here.
        </EmptyState>
      ) : (
        <StaffSection title="Roster" count={rows.length}>
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {rows.map((coach) => {
                const name = `${coach.first_name} ${coach.last_name}`;
                return (
                  <li key={coach.id} className="st-row is-hoverable items-center">
                    <Initials name={name} />
                    <div className="st-row-main">
                      <p className="st-row-title flex flex-wrap items-center gap-2">
                        {name}
                        {!coach.is_active && <Badge tone="neutral" pill>inactive</Badge>}
                      </p>
                      <p className="st-row-meta flex items-center gap-1.5">
                        <MapPin size={12} aria-hidden="true" />
                        {coach.primary_location_name
                          ? `Primary: ${coach.primary_location_name}`
                          : "No primary location"}
                        {coach.specialty ? ` · ${coach.specialty}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <CoachAvailabilityButton coachId={coach.id} coachName={name} />
                      <LinkButton href={`/admin/coaches/${coach.id}/locations`} variant="secondary" size="sm">
                        Manage locations
                      </LinkButton>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        </StaffSection>
      )}
    </StaffPage>
  );
}

export default ownerPage(AdminCoachesPage);
