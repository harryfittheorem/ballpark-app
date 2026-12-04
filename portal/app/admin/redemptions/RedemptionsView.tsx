/**
 * Shared Gold Glass layout for the front-desk redemption surfaces
 * (/admin/redemptions and /coach/redemptions). Presentational only: each
 * page keeps its own auth guard, queries and server actions.
 */

import { CheckCircle2, Gift, ScanLine } from "lucide-react";

import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/Button";
import { Notice, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";
import { QRScanner } from "./QRScanner";

export type RedemptionPendingRow = {
  id: string;
  redemption_code: string;
  created_at: string;
  amount_paid_points: number | null;
  product: { name: string | null } | null;
  kid: { first_name: string | null; last_name: string | null } | null;
};

export type RedemptionRecentRow = {
  id: string;
  redemption_code: string;
  fulfilled_at: string | null;
  amount_paid_points: number | null;
  product: { name: string | null } | null;
  kid: { first_name: string | null; last_name: string | null } | null;
};

type FormAction = (formData: FormData) => void | Promise<void>;

export function RedemptionsView({
  ok,
  error,
  pending,
  recent,
  fulfillByCode,
  fulfillById,
}: {
  ok?: string;
  error?: string;
  pending: RedemptionPendingRow[];
  recent: RedemptionRecentRow[];
  fulfillByCode: FormAction;
  fulfillById: FormAction;
}) {
  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Front desk rewards"
        title="Redemptions"
        description={<>Type the 8-character code shown on the parent&apos;s phone, or click &quot;Mark fulfilled&quot; on the matching pending row.</>}
      />

      {ok ? (
        <Notice tone="success">
          Marked code <span className="font-mono">{ok}</span> as fulfilled.
        </Notice>
      ) : null}
      {error ? <Notice tone="danger">{decodeURIComponent(error)}</Notice> : null}

      <Card accent padding="lg">
        <div className="flex items-center gap-3">
          <span className="st-tile-icon" aria-hidden="true"><ScanLine size={19} /></span>
          <div>
            <h2 className="ui-card-title">Scan or enter code</h2>
            <p className="ui-card-subtitle">Scanning fills the code and submits it for you.</p>
          </div>
        </div>
        <div className="mt-5 grid gap-4">
          <QRScanner formId="redemption-fulfill-form" />
          <form id="redemption-fulfill-form" action={fulfillByCode} className="flex flex-wrap items-stretch gap-3">
            <label htmlFor="redemption-code" className="sr-only">Redemption code</label>
            <input
              id="redemption-code"
              name="code"
              required
              autoFocus
              placeholder="ABCD1234"
              maxLength={8}
              className="st-code-input min-w-[220px] flex-1"
              autoComplete="off"
            />
            <Button type="submit" size="lg" className="min-h-[56px] px-7" loadingLabel="Fulfilling…" icon={<CheckCircle2 size={17} aria-hidden="true" />}>
              Fulfill
            </Button>
          </form>
        </div>
      </Card>

      <StaffSection title="Pending" count={pending.length}>
        {pending.length === 0 ? (
          <EmptyState icon={<Gift size={20} />} title="Nothing pending">
            Nothing pending — every redemption has been handed off.
          </EmptyState>
        ) : (
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {pending.map((row) => (
                <li key={row.id} className="st-row is-hoverable flex-wrap items-center">
                  <div className="st-row-main min-w-[200px]">
                    <p className="st-row-title text-base">{row.product?.name ?? "—"}</p>
                    <p className="st-row-meta">
                      {row.kid?.first_name ?? ""} {row.kid?.last_name ?? ""} · {row.amount_paid_points} pts ·{" "}
                      {new Date(row.created_at).toLocaleString()}
                    </p>
                  </div>
                  <span className="st-code">{row.redemption_code}</span>
                  <form action={fulfillById}>
                    <input type="hidden" name="code" value={row.redemption_code} />
                    <Button type="submit" variant="secondary" loadingLabel="Saving…">
                      Mark fulfilled
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </StaffSection>

      <StaffSection title="Recently fulfilled" muted>
        {recent.length === 0 ? (
          <EmptyState icon={<CheckCircle2 size={20} />} title="No fulfilled orders yet." />
        ) : (
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {recent.map((row) => (
                <li key={row.id} className="st-row flex-wrap items-center text-sm">
                  <CheckCircle2 size={16} className="shrink-0 text-success" aria-hidden="true" />
                  <span className="font-medium text-cream-light">{row.product?.name ?? "—"}</span>
                  <span className="text-fg-2">
                    {row.kid?.first_name ?? ""} {row.kid?.last_name ?? ""}
                  </span>
                  <span className="text-fg-2">{row.amount_paid_points} pts</span>
                  <span className="st-code st-code--sm ml-auto">{row.redemption_code}</span>
                  <span className="text-xs text-fg-3">
                    {row.fulfilled_at ? new Date(row.fulfilled_at).toLocaleString() : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </StaffSection>
    </StaffPage>
  );
}
