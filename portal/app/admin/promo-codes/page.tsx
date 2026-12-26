import { ownerPage } from '@/lib/owner/scope';
/**
 * /admin/promo-codes — Promo code management (Task #241).
 *
 * Lists all tenant promo codes with redemption counts. Lets staff create
 * new codes (Stripe Coupon + PromotionCode are created automatically) and
 * toggle codes active/inactive. Toggle also updates the Stripe PromotionCode.
 */

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readAppRole, readTenantId } from "@/lib/auth";
import { BadgePercent, Plus } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Select, TextArea } from "@/components/ui/Input";
import { Notice, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";
import { createPromoCode, togglePromoCode } from "./actions";

type PromoRow = {
  id: string;
  code: string;
  discount_type: "percent" | "fixed";
  discount_value: number;
  max_redemptions: number | null;
  redemptions_used: number;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
  stripe_coupon_id: string | null;
  stripe_promotion_code_id: string | null;
};

function fmtDiscount(row: PromoRow): string {
  if (row.discount_type === "percent") return `${row.discount_value}% off`;
  return `$${(row.discount_value / 100).toFixed(2)} off`;
}

function fmtExpiry(expiresAt: string | null): string {
  if (!expiresAt) return "Never";
  const d = new Date(expiresAt);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fmtRedemptions(row: PromoRow): string {
  const used = row.redemptions_used;
  if (row.max_redemptions == null) return `${used} used`;
  return `${used} / ${row.max_redemptions} redemptions`;
}

async function PromoCodesPage({
  searchParams,
}: {
  searchParams?: Promise<{ ok?: string; error?: string }>;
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

  const { data, error } = await supabase
    .from("promo_codes")
    .select(
      "id, code, discount_type, discount_value, max_redemptions, redemptions_used, expires_at, is_active, created_at, stripe_coupon_id, stripe_promotion_code_id",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });

  const rows = (data ?? []) as PromoRow[];
  const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY);

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin", label: "Back to admin" }}
        eyebrow="Memberships"
        title="Promo Codes"
        description="Create discount codes for membership signups. Each code creates a matching Stripe Coupon and PromotionCode."
      />
      {!stripeConfigured && (
        <Notice tone="warning">
          STRIPE_SECRET_KEY is not configured — codes will be saved to the
          database only, without Stripe integration.
        </Notice>
      )}

      {sp.ok === "created" && <Notice tone="success">Promo code created successfully.</Notice>}
      {sp.ok === "updated" && <Notice tone="success">Promo code updated.</Notice>}
      {sp.error && <Notice tone="danger">{sp.error}</Notice>}
      {error && <Notice tone="danger">Failed to load codes: {error.message}</Notice>}

      {/* ── Create Code Form ───────────────────────────────────────────── */}
      <Card accent padding="lg">
        <CardHeader title="Create Code" subtitle="Codes are uppercased and synced to Stripe when it is configured." />
        <form action={createPromoCode} className="mt-5 grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="code"
              name="code"
              label="Code"
              placeholder="SUMMER25"
              required
              maxLength={50}
              pattern="[A-Za-z0-9_-]+"
              helper="Letters, numbers, hyphens, underscores only. Will be uppercased."
            />
            <Select
              id="discount_type"
              name="discount_type"
              label="Discount Type"
              required
            >
              <option value="percent">Percent off (%)</option>
              <option value="fixed">Fixed amount off (cents)</option>
            </Select>
            <Input
              id="discount_value"
              name="discount_value"
              label="Discount Value"
              type="number"
              min={1}
              max={10000}
              required
              placeholder="25"
              helper="For percent: 25 = 25%. For fixed: enter cents (2500 = $25)."
            />
            <Input
              id="max_redemptions"
              name="max_redemptions"
              label="Max Redemptions"
              type="number"
              min={1}
              placeholder="Leave blank for unlimited"
              optional
            />
            <Input
              id="expires_at"
              name="expires_at"
              label="Expiry Date"
              type="date"
              optional
            />
          </div>
          <TextArea
            id="applicable_plan_names"
            name="applicable_plan_names"
            rows={2}
            label="Restrict to specific plan names"
            optional
            placeholder={
              "Leave blank to allow for any plan.\n" +
              "Or enter plan names (one per line) — e.g. Elite Monthly, Standard EFT."
            }
            helper={
              <>
                When set, only memberships with a matching plan name can redeem this code (
                <code className="text-gold-deep">PLAN_MISMATCH</code> otherwise). Must match
                exactly — case-sensitive.
              </>
            }
          />
          <div className="st-form-foot">
            <Button type="submit" variant="primary" loadingLabel="Creating…" icon={<Plus size={15} aria-hidden="true" />}>
              Create Code
            </Button>
          </div>
        </form>
      </Card>

      {/* ── Code list ──────────────────────────────────────────────────── */}
      <StaffSection title="Codes" count={rows.length}>
        {rows.length === 0 ? (
          <EmptyState icon={<BadgePercent size={20} />} title="No promo codes yet.">
            Use the form above to create your first code.
          </EmptyState>
        ) : (
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {rows.map((row) => (
                <li key={row.id} className={`st-row is-hoverable flex-col gap-3 sm:flex-row sm:items-center ${row.is_active ? "" : "opacity-80"}`}>
                  <div className="st-row-main space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="st-code">{row.code}</span>
                      {row.is_active ? (
                        <Badge tone="success" pill dot>Active</Badge>
                      ) : (
                        <Badge tone="neutral" pill>Inactive</Badge>
                      )}
                    </div>
                    <p className="m-0 text-sm text-cream-light">
                      {fmtDiscount(row)} · {fmtRedemptions(row)} · Expires{" "}
                      {fmtExpiry(row.expires_at)}
                    </p>
                    {row.stripe_promotion_code_id && (
                      <p className="m-0 font-mono text-xs text-fg-3">
                        Stripe: {row.stripe_promotion_code_id}
                      </p>
                    )}
                  </div>

                  <form action={togglePromoCode} className="shrink-0">
                    <input type="hidden" name="id" value={row.id} />
                    <input
                      type="hidden"
                      name="is_active"
                      value={row.is_active ? "false" : "true"}
                    />
                    <Button type="submit" size="sm" variant={row.is_active ? "danger" : "secondary"}>
                      {row.is_active ? "Deactivate" : "Reactivate"}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </StaffSection>
    </StaffPage>
  );
}

export default ownerPage(PromoCodesPage);
