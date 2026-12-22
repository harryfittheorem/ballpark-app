import { ownerPage } from '@/lib/owner/scope';
/**
 * /admin/memberships/plans/[id]/edit — Edit an existing membership plan.
 *
 * Lets staff update the name, plan type, price, description, sort order,
 * and sessions-per-week allowance. Active/inactive toggle stays on the
 * list page.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readAppRole, readTenantId } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select, TextArea } from "@/components/ui/Input";
import { Notice, StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";
import { updateMembershipPlan } from "../../actions";

type PlanRow = {
  id: string;
  name: string;
  plan_type: "eft" | "otc";
  amount_cents: number;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  sessions_per_week: number | null;
};

async function EditMembershipPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string }>;
}) {
  const { id } = await params;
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

  const { data, error } = await (supabase as unknown as import("@supabase/supabase-js").SupabaseClient)
    .from("membership_plans")
    .select("id, name, plan_type, amount_cents, description, sort_order, is_active, sessions_per_week")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error || !data) {
    notFound();
  }
  const row = data as PlanRow;
  const amountDollars = (row.amount_cents / 100).toFixed(2);

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin/memberships/plans?view=upgrades", label: "Back to plans" }}
        eyebrow={row.name}
        title="Edit Plan"
        description={
          <>
            Update the name, type, price, description, display order, or weekly
            session allowance. Active/inactive status is toggled from the{" "}
            <Link href="/admin/memberships/plans?view=upgrades" className="text-gold underline-offset-4 hover:underline">
              plans list
            </Link>
            .
          </>
        }
      />

      {sp.error && <Notice tone="danger">{sp.error}</Notice>}

      <Card accent padding="lg">
        <form action={updateMembershipPlan} className="grid gap-4">
          <input type="hidden" name="id" value={row.id} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="name"
              name="name"
              label="Plan Name"
              required
              maxLength={100}
              defaultValue={row.name}
            />
            <Select
              id="plan_type"
              name="plan_type"
              label="Plan Type"
              required
              defaultValue={row.plan_type}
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
              defaultValue={amountDollars}
              helper="Enter the dollar amount — e.g. 149.00 for $149/month."
            />
            <Input
              id="sort_order"
              name="sort_order"
              label="Sort Order"
              type="number"
              min={0}
              required
              defaultValue={row.sort_order}
              helper="Lower numbers appear first."
            />
            <Input
              id="sessions_per_week"
              name="sessions_per_week"
              label="Sessions / Week (EFT only)"
              type="number"
              min={1}
              step={1}
              defaultValue={row.sessions_per_week ?? undefined}
              placeholder="Leave blank for unlimited"
              helper="Blank = unlimited. Only applies to EFT — ignored for OTC."
            />
          </div>
          <TextArea
            id="description"
            name="description"
            rows={2}
            label="Description"
            optional
            defaultValue={row.description ?? ""}
            placeholder="Two private lessons per month plus unlimited cage access."
          />
          <div className="st-form-foot justify-between">
            <div className="flex items-center gap-2">
              {row.is_active ? (
                <Badge tone="success" pill dot>Active</Badge>
              ) : (
                <Badge tone="neutral" pill>Inactive</Badge>
              )}
              <span className="text-xs text-fg-3">
                Toggle visibility from the plans list.
              </span>
            </div>
            <Button type="submit" variant="primary" loadingLabel="Saving…">
              Save Changes
            </Button>
          </div>
        </form>
      </Card>
    </StaffPage>
  );
}

export default ownerPage(EditMembershipPlanPage);
