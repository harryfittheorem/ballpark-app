import { ownerPage } from '@/lib/owner/scope';
/**
 * /admin/memberships/plans — Membership plan tier management.
 *
 * Lists all tenant membership plans (active + inactive). Staff can create a
 * new plan, edit an existing one, and toggle plans active/inactive. Changes
 * are immediately reflected in what parents see on the Upgrade Plan screen.
 */

import OfferingManager from './OfferingManager';
import {readCatalog} from '@/lib/tenantOfferings';
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readAppRole, readTenantId } from "@/lib/auth";
import { Eye, EyeOff, Layers, Pencil, Plus } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button, LinkButton } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Select, TextArea } from "@/components/ui/Input";
import { Notice, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";
import { createMembershipPlan, toggleMembershipPlan } from "./actions";

type PlanRow = {
  id: string;
  name: string;
  plan_type: "eft" | "otc";
  amount_cents: number;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  sessions_per_week: number | null;
  created_at: string;
};

function fmtPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function fmtPlanType(row: PlanRow): string {
  if (row.plan_type === "otc") return "OTC (Pack)";
  if (row.sessions_per_week) return `EFT · ${row.sessions_per_week} sessions/week`;
  return "EFT (Unlimited)";
}

async function MembershipPlansPage({
  searchParams,
}: {
  searchParams?: Promise<{ ok?: string; error?: string; view?:string }>;
}) {
  const sp = (await searchParams) ?? {};
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) redirect("/login?reason=unauthenticated");
  if (!["admin", "owner"].includes(readAppRole(session))) {
    redirect("/logout?reason=forbidden");
  }
  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  if(sp.view!=='upgrades'&&!sp.ok&&!sp.error){
    const result=await readCatalog(supabase,tenantId).catch(()=>null);
    return <StaffPage>
      <StaffPageHeader eyebrow="Settings · Member enrollment" title="Membership Plans" description="Manage the offerings shown in Enroll New Member. Parent upgrade plans are managed separately." actions={<LinkButton variant="secondary" href="/admin/memberships/plans?view=upgrades">Parent upgrade plans</LinkButton>}/>
      {result?<OfferingManager initial={result.catalog}/>:<Notice tone="danger">Could not load enrollment plans. Reload to try again.</Notice>}
    </StaffPage>;
  }

  const { data, error } = await (supabase as unknown as import("@supabase/supabase-js").SupabaseClient)
    .from("membership_plans")
    .select("id, name, plan_type, amount_cents, description, sort_order, is_active, sessions_per_week, created_at")
    .eq("tenant_id", tenantId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  const rows = (data ?? []) as PlanRow[];
  const activePlans = rows.filter((r) => r.is_active);
  const inactivePlans = rows.filter((r) => !r.is_active);

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin/memberships/plans", label: "Member enrollment plans" }}
        eyebrow="Memberships"
        title="Parent upgrade plans"
        description="Manage the plan tiers shown to parents on the Upgrade Plan screen. Active plans are visible to members; inactive plans are hidden."
      />

      {sp.ok === "created" && <Notice tone="success">Plan created successfully.</Notice>}
      {sp.ok === "updated" && <Notice tone="success">Plan updated.</Notice>}
      {sp.error && <Notice tone="danger">{sp.error}</Notice>}
      {error && <Notice tone="danger">Failed to load plans: {error.message}</Notice>}

      {/* ── Create Plan Form ────────────────────────────────────────────── */}
      <Card accent padding="lg">
        <CardHeader title="Add a Plan" subtitle="New plans are active and visible to parents straight away." />
        <form action={createMembershipPlan} className="mt-5 grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="name"
              name="name"
              label="Plan Name"
              placeholder="Elite — Unlimited"
              required
              maxLength={100}
            />
            <Select
              id="plan_type"
              name="plan_type"
              label="Plan Type"
              required
            >
              <option value="eft">EFT (Recurring monthly)</option>
              <option value="otc">OTC (Session pack)</option>
            </Select>
            <Input
              id="amount_dollars"
              name="amount_dollars"
              label="Price (USD)"
              type="number"
              min={0}
              step={0.01}
              required
              placeholder="149.00"
              helper="Enter the dollar amount — e.g. 149.00 for $149/month."
            />
            <Input
              id="sort_order"
              name="sort_order"
              label="Sort Order"
              type="number"
              min={0}
              defaultValue={10}
              required
              helper="Lower numbers appear first. Use 10, 20, 30… to leave room."
            />
            <Input
              id="sessions_per_week"
              name="sessions_per_week"
              label="Sessions / Week (EFT only)"
              type="number"
              min={1}
              step={1}
              placeholder="e.g. 2"
              helper="Leave blank for unlimited. Only applies to EFT plans — ignored for OTC."
            />
          </div>
          <TextArea
            id="description"
            name="description"
            rows={2}
            label="Description"
            optional
            placeholder="Two private lessons per month plus unlimited cage access."
          />
          <div className="st-form-foot">
            <Button type="submit" variant="primary" loadingLabel="Creating…" icon={<Plus size={15} aria-hidden="true" />}>
              Create Plan
            </Button>
          </div>
        </form>
      </Card>

      {/* ── Active Plans ────────────────────────────────────────────────── */}
      <StaffSection title="Active Plans" count={activePlans.length}>
        {activePlans.length === 0 ? (
          <EmptyState icon={<Layers size={20} />} title="No active plans yet.">
            Use the form above to create your first plan.
          </EmptyState>
        ) : (
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {activePlans.map((row) => (
                <PlanCard key={row.id} row={row} />
              ))}
            </ul>
          </Card>
        )}
      </StaffSection>

      {/* ── Inactive Plans ──────────────────────────────────────────────── */}
      {inactivePlans.length > 0 && (
        <StaffSection title="Inactive Plans" count={inactivePlans.length} muted>
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {inactivePlans.map((row) => (
                <PlanCard key={row.id} row={row} />
              ))}
            </ul>
          </Card>
        </StaffSection>
      )}
    </StaffPage>
  );
}

function PlanCard({ row }: { row: PlanRow }) {
  return (
    <li className={`st-row is-hoverable flex-col gap-3 sm:flex-row sm:items-center ${row.is_active ? "" : "opacity-80"}`}>
      <div className="st-row-main space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="st-row-title text-base">{row.name}</span>
          {row.is_active ? (
            <Badge tone="success" pill dot>Active</Badge>
          ) : (
            <Badge tone="neutral" pill>Inactive</Badge>
          )}
        </div>
        <p className="m-0 text-sm text-gold">
          <span className="font-display text-lg tracking-wide">{fmtPrice(row.amount_cents)}</span>{" "}
          <span className="text-fg-3">·</span>{" "}
          {fmtPlanType(row)}{" "}
          <span className="text-fg-3">· Sort {row.sort_order}</span>
        </p>
        {row.description && (
          <p className="m-0 text-xs text-fg-2">{row.description}</p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <LinkButton href={`/admin/memberships/plans/${row.id}/edit`} variant="secondary" size="sm" icon={<Pencil size={13} aria-hidden="true" />}>
          Edit
        </LinkButton>
        <form action={toggleMembershipPlan}>
          <input type="hidden" name="id" value={row.id} />
          <input
            type="hidden"
            name="is_active"
            value={row.is_active ? "false" : "true"}
          />
          <Button
            type="submit"
            size="sm"
            variant={row.is_active ? "danger" : "secondary"}
            icon={row.is_active ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
          >
            {row.is_active ? "Hide" : "Show"}
          </Button>
        </form>
      </div>
    </li>
  );
}

export default ownerPage(MembershipPlansPage);
