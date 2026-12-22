import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from "next/server";
import { accountIsShared, reportingMode } from "@/lib/marketing/accounts";
import { coverageWindow, parseIsoDate } from "@/lib/marketing/metrics";
import { MarketingAuthError } from "@/lib/marketing/meta/access";
import { requireMarketingReporting } from "@/lib/marketing/meta/reportingAccount";
import { loadSavedReport } from "@/lib/marketing/meta/savedReports";
import type { SavedAdHierarchy } from "@/lib/marketing/meta/hierarchy";
import {
  calculateMembershipRoas,
  type RoasMembershipInput,
  type RoasPaymentInput,
  type RoasSubmissionInput,
} from "@/lib/marketing/roas";
import { fixtureReturnsResponse, type MarketingReturnsResponse } from "@/lib/marketing/roasFixtures";
import { getPaymentAdjustments } from "@/lib/billing/adjustments";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import type { AdDailyPoint } from "@/lib/marketing/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

async function pagedSelect<T>(
  queryPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const { data, error } = await queryPage(offset, offset + 999);
    if (error) throw new Error(error.message || "Database query failed");
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}

async function onGET(request: Request) {
  const url = new URL(request.url);
  let scope;
  try {
    scope = await requireMarketingReporting(url.searchParams.get("location"));
  } catch (error) {
    if (error instanceof MarketingAuthError) return json({ error: error.message }, error.status);
    return json({ error: "Could not load authorized locations" }, 500);
  }

  const preview = url.searchParams.get("preview") === "1";
  const mode = reportingMode(preview);
  const now = new Date();
  const customFrom = parseIsoDate(url.searchParams.get("from"));
  const customTo = parseIsoDate(url.searchParams.get("to"));
  const custom = customFrom && customTo && customFrom <= customTo ? { from: customFrom, to: customTo } : null;

  if (mode === "sample") {
    const win = coverageWindow("America/Chicago", now, custom ?? undefined);
    if ("error" in win) return json({ error: win.error }, 400);
    return json(
      fixtureReturnsResponse({
        locationId: scope.location?.id ?? null,
        from: custom?.from ?? win.from,
        to: custom?.to ?? win.to,
        now,
      })
    );
  }

  const { location, accountId, map, configError } = scope;
  if (configError || !location || !accountId) {
    const tz = location?.timezone ?? "UTC";
    const win = coverageWindow(tz, now, custom ?? undefined);
    if ("error" in win) return json({ error: win.error }, 400);
    const empty = calculateMembershipRoas({
      window: { from: custom?.from ?? win.from, to: custom?.to ?? win.to },
      timezone: tz,
      asOf: now,
      spendCurrency: null,
      spendRows: [],
      submissions: [],
      memberships: [],
      payments: [],
    });
    const body: MarketingReturnsResponse = {
      ...empty,
      mode: "live",
      location_id: location?.id ?? null,
      connection: "not_connected",
      ad_account_id: null,
      last_sync_at: null,
      shared_account: false,
      config_error: configError,
    };
    return json(body);
  }

  // Strictly read-only from saved Meta snapshots — ZERO live Meta Graph API calls on report views.
  let profileSaved;
  let adsSaved;
  try {
    [profileSaved, adsSaved] = await Promise.all([
      loadSavedReport<{ timezone: string | null; currency: string | null; name: string | null }>(accountId, "profile"),
      loadSavedReport<SavedAdHierarchy>(accountId, "ads-daily"),
    ]);
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Stored Meta reporting could not be loaded" },
      503
    );
  }

  const timezone = profileSaved.value?.timezone || location.timezone || "UTC";
  const spendCurrency = adsSaved.value?.currency || profileSaved.value?.currency || null;
  const win = coverageWindow(timezone, now, custom ?? undefined);
  if ("error" in win) return json({ error: win.error }, 400);
  const from = custom?.from ?? win.from;
  const to = custom?.to ?? win.to;

  const db = createServiceClient();

  try {
    // Load location tenant_id so family & payment queries stay strictly tenant + location scoped.
    const { data: locRow, error: locErr } = await db
      .from("locations")
      .select("id, tenant_id")
      .eq("id", location.id)
      .maybeSingle();
    if (locErr || !locRow?.tenant_id) {
      return json({ error: "Location scope could not be verified" }, 403);
    }
    const tenantId = locRow.tenant_id as string;

    // Load ALL CRM submissions, threads, location families, memberships, and payment_events
    // across all dates/sources BEFORE applying the report date range filter.
    const [rawSubmissions, threads, locationFamilies] = await Promise.all([
      pagedSelect<{
        id: string;
        location_id: string;
        form_id: string | null;
        source_kind: string;
        contact_id: string | null;
        thread_id: string | null;
        attribution: Record<string, unknown> | null;
        created_at: string;
      }>((start, end) =>
        db
          .from("crm_lead_form_submissions")
          .select("id, location_id, form_id, source_kind, contact_id, thread_id, attribution, created_at")
          .eq("location_id", location.id)
          .order("created_at", { ascending: true })
          .range(start, end)
      ),
      pagedSelect<{ id: string; family_id: string | null }>((start, end) =>
        db
          .from("crm_threads")
          .select("id, family_id")
          .eq("location_id", location.id)
          .order("id")
          .range(start, end)
      ),
      pagedSelect<{ id: string }>((start, end) =>
        db
          .from("families")
          .select("id")
          .eq("tenant_id", tenantId)
          .eq("primary_location_id", location.id)
          .order("id")
          .range(start, end)
      ),
    ]);

    const threadToFamily = new Map<string, string>();
    const scopedFamilyIds = new Set<string>(locationFamilies.map((f) => f.id));
    for (const t of threads) {
      if (t.family_id) {
        threadToFamily.set(t.id, t.family_id);
        scopedFamilyIds.add(t.family_id);
      }
    }

    // Verify all thread-linked family_ids belong to this tenant (cross-tenant/location guard).
    const verifiedFamilyIds = new Set<string>();
    const candidateFamilyIds = [...scopedFamilyIds];
    for (let i = 0; i < candidateFamilyIds.length; i += 200) {
      const chunk = candidateFamilyIds.slice(i, i + 200);
      const { data: fams, error: famErr } = await db
        .from("families")
        .select("id")
        .eq("tenant_id", tenantId)
        .in("id", chunk);
      if (famErr) throw new Error("Could not verify family links");
      for (const f of (fams as { id: string }[] | null) || []) {
        verifiedFamilyIds.add(f.id);
      }
    }

    const submissions: RoasSubmissionInput[] = rawSubmissions.map((s) => {
      let familyId: string | null = null;
      if (s.thread_id && threadToFamily.has(s.thread_id)) {
        const candidate = threadToFamily.get(s.thread_id)!;
        if (verifiedFamilyIds.has(candidate)) familyId = candidate;
      } else if (s.contact_id?.startsWith("family:")) {
        const candidate = s.contact_id.slice(7);
        if (verifiedFamilyIds.has(candidate)) familyId = candidate;
      }
      return {
        id: s.id,
        location_id: s.location_id,
        source_kind: s.source_kind,
        contact_id: s.contact_id,
        thread_id: s.thread_id,
        family_id: familyId,
        attribution: s.attribution,
        created_at: s.created_at,
      };
    });

    // Load memberships and payment_events strictly for verified families in this location,
    // using pagedSelect per chunk so PostgREST's 1,000-row cap never silently truncates history.
    const verifiedList = [...verifiedFamilyIds];
    const memberships: RoasMembershipInput[] = [];
    const payments: RoasPaymentInput[] = [];

    for (let i = 0; i < verifiedList.length; i += 200) {
      const chunk = verifiedList.slice(i, i + 200);
      const [memRows, payRows] = await Promise.all([
        pagedSelect<RoasMembershipInput>((start, end) =>
          db
            .from("memberships")
            .select("id, family_id, kid_id, plan_name, plan_type, status, started_at")
            .eq("tenant_id", tenantId)
            .in("family_id", chunk)
            .order("id")
            .range(start, end)
        ),
        pagedSelect<RoasPaymentInput>((start, end) =>
          db
            .from("payment_events")
            .select("id, family_id, membership_id, amount_cents, status, revenue_category, stripe_payment_intent_id, created_at")
            .eq("tenant_id", tenantId)
            .in("family_id", chunk)
            .order("id")
            .range(start, end)
        ),
      ]);
      memberships.push(...memRows);
      payments.push(...payRows);
    }

    const paidIds = payments.filter((p) => p.status === "paid" && p.membership_id).map((p) => p.id);
    const adjustmentsResult =
      paidIds.length > 0
        ? await getPaymentAdjustments(db, tenantId, { paymentEventIds: paidIds })
        : null;

    const rawAdjustments = adjustmentsResult
      ? [...adjustmentsResult.byPaymentId.values()].flatMap((summary) =>
          summary.items.map((item) => ({
            id: item.id,
            tenant_id: tenantId,
            payment_event_id: item.paymentEventId,
            stripe_account_id: "",
            kind: item.kind,
            amount_cents: item.amountCents,
            reason: item.reason,
            stripe_object_id: item.stripeObjectId,
            state: item.state,
            created_at: item.createdAt,
            updated_at: item.updatedAt,
          }))
        )
      : [];

    const spendRows: AdDailyPoint[] = (adsSaved.value?.rows ?? []).map((r) => ({
      date: r.date,
      id: r.id,
      name: r.name,
      campaign_id: r.campaign_id ?? null,
      campaign_name: r.campaign_name ?? null,
      adset_id: r.adset_id ?? null,
      adset_name: r.adset_name ?? null,
      spend_minor: r.spend_minor,
      impressions: r.impressions,
      inline_link_clicks: r.inline_link_clicks,
      leads: r.leads,
    }));

    const shared = accountIsShared(accountId, map);
    const report = calculateMembershipRoas({
      window: { from, to },
      timezone,
      asOf: now,
      spendCurrency,
      paymentCurrency: "USD",
      incompleteSpend: !adsSaved.value || Boolean(adsSaved.value.incomplete),
      spendCoverage: adsSaved.coverage,
      spendRows,
      submissions,
      memberships,
      payments,
      adjustments: rawAdjustments,
    });

    if (shared) {
      report.notes.push(
        "This ad account is mapped to more than one location. Spend reflects the full ad account while CRM leads and collections reflect this location."
      );
    }

    const response: MarketingReturnsResponse = {
      ...report,
      mode: "live",
      location_id: location.id,
      connection: "connected",
      ad_account_id: accountId,
      last_sync_at: adsSaved.sync.last_success_at ?? profileSaved.sync.last_success_at,
      sync: adsSaved.sync,
      shared_account: shared,
      config_error: null,
    };

    return json(response);
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Membership Returns report could not be loaded" },
      500
    );
  }
}

export const GET = ownerRoute(onGET);
