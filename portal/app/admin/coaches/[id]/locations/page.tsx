import { ownerPage } from '@/lib/owner/scope';
/**
 * Admin page: manage which locations a coach is assigned to.
 *
 * Route: /admin/coaches/[id]/locations
 *
 * Shows:
 *   - Coach name and primary location
 *   - List of currently assigned locations (from coach_locations)
 *   - Add button for locations not yet assigned
 *   - Remove button for each assigned location (except primary if it's the last one)
 */

import { redirect } from "next/navigation";
import { Card, CardSectionLabel } from "@/components/ui/Card";
import { createClient } from "@/lib/supabase/server";
import { readAppRole, readTenantId } from "@/lib/auth";
import { assignCoachToLocation, removeCoachFromLocation } from "./actions";
import { MapPin, Plus, UserX } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Select } from "@/components/ui/Input";
import { BackLink, Notice, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; removed?: string }>;
};

async function CoachLocationsPage({ params, searchParams }: Props) {
  const { id: coachId } = await params;
  const sp = await searchParams;

  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) redirect("/login?reason=unauthenticated");
  const role = readAppRole(session);
  if (role !== "admin" && role !== "owner") redirect("/logout?reason=forbidden");
  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  // Fetch the coach.
  const { data: coach } = await supabase
    .from("coaches")
    .select("id, first_name, last_name, primary_location_id, is_active")
    .eq("id", coachId)
    .maybeSingle();

  if (!coach) {
    return (
      <StaffPage>
        <BackLink href="/admin">Admin</BackLink>
        <EmptyState icon={<UserX size={20} />} title="Coach not found.">
          The coach may have been removed. Return to the coaches list and try again.
        </EmptyState>
      </StaffPage>
    );
  }

  // Fetch all tenant locations.
  const { data: allLocations } = await supabase
    .from("locations")
    .select("id, name, city, state")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("name");

  const locations = allLocations ?? [];

  // Fetch currently assigned coach_locations rows.
  const { data: assignedRows } = await supabase
    .from("coach_locations")
    .select("id, location_id, is_primary")
    .eq("coach_id", coachId);

  type AssignedRow = { id: string; location_id: string; is_primary: boolean };
  type LocationRow = { id: string; name: string; city: string | null; state: string | null };

  const assigned: AssignedRow[] = (assignedRows ?? []) as AssignedRow[];
  const assignedLocationIds = new Set(assigned.map((r: AssignedRow) => r.location_id));

  const locRows: LocationRow[] = (locations as LocationRow[]);
  const assignedLocations = locRows.filter((l: LocationRow) => assignedLocationIds.has(l.id));
  const unassignedLocations = locRows.filter((l: LocationRow) => !assignedLocationIds.has(l.id));

  const coachName = `${coach.first_name} ${coach.last_name}`;
  const errorMsg = sp.error ? decodeURIComponent(sp.error) : null;
  const saved = sp.saved === "1";
  const removed = sp.removed === "1";

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin/coaches", label: "Coaches" }}
        eyebrow={coachName}
        title="Coach Locations"
        description={`${coachName} · ${coach.is_active ? "Active" : "Inactive"}`}
      />

      {saved && <Notice tone="success">Location assigned successfully.</Notice>}
      {removed && <Notice tone="success">Location removed successfully.</Notice>}
      {errorMsg && <Notice tone="danger">{errorMsg}</Notice>}

      <StaffSection title="Assigned Locations" count={assignedLocations.length}>
        {assignedLocations.length === 0 ? (
          <EmptyState icon={<MapPin size={20} />} title="No locations assigned yet.">
            Add one below.
          </EmptyState>
        ) : (
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {assignedLocations.map((loc: LocationRow) => {
                const isPrimary = loc.id === coach.primary_location_id;
                return (
                  <li key={loc.id} className="st-row is-hoverable items-center">
                    <span className="st-tile-icon" aria-hidden="true"><MapPin size={17} /></span>
                    <div className="st-row-main">
                      <p className="st-row-title flex flex-wrap items-center gap-2">
                        {loc.name}
                        {isPrimary && <Badge tone="accent" pill>primary</Badge>}
                      </p>
                      <p className="st-row-meta">
                        {loc.city}, {loc.state}
                      </p>
                    </div>
                    <form action={removeCoachFromLocation}>
                      <input type="hidden" name="coach_id" value={coachId} />
                      <input type="hidden" name="location_id" value={loc.id} />
                      <Button type="submit" variant="danger" size="sm" loadingLabel="Removing…">
                        Remove
                      </Button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </StaffSection>

      {unassignedLocations.length > 0 && (
        <Card accent padding="lg">
          <CardSectionLabel>Add Location</CardSectionLabel>
          <form action={assignCoachToLocation} className="mt-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="coach_id" value={coachId} />
            <div className="min-w-[240px] flex-1">
              <Select id="location_id" name="location_id" label="Select a location to assign" required>
                {unassignedLocations.map((loc: LocationRow) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} — {loc.city}, {loc.state}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" loadingLabel="Assigning…" icon={<Plus size={15} aria-hidden="true" />}>
              Assign
            </Button>
          </form>
        </Card>
      )}

      {unassignedLocations.length === 0 && assignedLocations.length > 0 && (
        <Notice tone="info">This coach is already assigned to all active locations.</Notice>
      )}
    </StaffPage>
  );
}

export default ownerPage(CoachLocationsPage, { ids: { id: 'coach' } });
