import { calculateMembershipRoas, type MarketingReturnsReport } from "./roas";
import { FIXTURE_TIMEZONE } from "./meta/fixtures";
import type { AdDailyPoint, LocationConnection, ReportingMode, ReportSync } from "./types";

export interface MarketingReturnsResponse extends MarketingReturnsReport {
  mode: ReportingMode;
  location_id: string | null;
  connection: LocationConnection;
  ad_account_id: string | null;
  last_sync_at: string | null;
  sync?: ReportSync;
  shared_account: boolean;
  config_error: string | null;
}

export function fixtureReturnsResponse(params: {
  locationId: string | null;
  from: string;
  to: string;
  now: Date;
}): MarketingReturnsResponse {
  const { locationId, from, to, now } = params;

  const spendRows: AdDailyPoint[] = [
    {
      date: from,
      id: "23853000000000001",
      name: "Exit Velo Before & After Reel",
      campaign_id: "12020000000000001",
      campaign_name: "Free HitTrax Evaluations",
      adset_id: "12020000000000011",
      adset_name: "Parents 10mi · Travel Ball",
      spend_minor: 45_000,
      impressions: 12_400,
      inline_link_clicks: 248,
      leads: 12,
    },
    {
      date: from,
      id: "23853000000000002",
      name: "Coach Breakdown Carousel",
      campaign_id: "12020000000000001",
      campaign_name: "Free HitTrax Evaluations",
      adset_id: "12020000000000011",
      adset_name: "Parents 10mi · Travel Ball",
      spend_minor: 30_000,
      impressions: 9_100,
      inline_link_clicks: 140,
      leads: 6,
    },
    {
      date: from,
      id: "23853000000000003",
      name: "Winter Cage Pass Static",
      campaign_id: "12020000000000002",
      campaign_name: "Brand Awareness & Local Reach",
      adset_id: "12020000000000021",
      adset_name: "Local Broad 15mi",
      spend_minor: 25_000,
      impressions: 18_000,
      inline_link_clicks: 110,
      leads: 0,
    },
  ];

  const leadTs = `${from}T16:00:00Z`;
  const payUpfrontTs = new Date(Date.parse(leadTs) + 5 * 86_400_000).toISOString();
  const payRenewalTs = new Date(Date.parse(leadTs) + 35 * 86_400_000).toISOString();

  const report = calculateMembershipRoas({
    window: { from, to },
    timezone: FIXTURE_TIMEZONE,
    asOf: now,
    spendCurrency: "USD",
    paymentCurrency: "USD",
    spendCoverage: { from, to },
    spendRows,
    submissions: [
      {
        id: "sample-sub-1",
        location_id: locationId || "sample-loc",
        source_kind: "facebook_lead_ad",
        contact_id: "family:sample-fam-1",
        thread_id: "sample-thr-1",
        family_id: "sample-fam-1",
        form_name: "Spring Velocity Eval · Meta Instant Form",
        attribution: {
          fb_campaign_id: "12020000000000001",
          fb_adset_id: "12020000000000011",
          fb_ad_id: "23853000000000001",
          submitted_at: leadTs,
        },
        created_at: leadTs,
      },
      {
        id: "sample-sub-2",
        location_id: locationId || "sample-loc",
        source_kind: "website_form",
        contact_id: "family:sample-fam-2",
        thread_id: "sample-thr-2",
        family_id: "sample-fam-2",
        form_name: "Free HitTrax Evaluation",
        attribution: {
          utm_source: "meta",
          utm_medium: "paid_social",
          fb_campaign_id: "12020000000000001",
          fb_adset_id: "12020000000000011",
          fb_ad_id: "23853000000000001",
          submitted_at: leadTs,
        },
        created_at: leadTs,
      },
      {
        id: "sample-sub-3",
        location_id: locationId || "sample-loc",
        source_kind: "website_form",
        contact_id: "thread:sample-thr-3",
        thread_id: "sample-thr-3",
        family_id: null,
        form_name: "Free HitTrax Evaluation",
        attribution: {
          utm_source: "meta",
          utm_medium: "paid_social",
          fb_campaign_id: "12020000000000001",
          fb_adset_id: "12020000000000011",
          fb_ad_id: "23853000000000002",
          submitted_at: leadTs,
        },
        created_at: leadTs,
      },
    ],
    memberships: [
      {
        id: "sample-mem-1",
        family_id: "sample-fam-1",
        kid_id: "sample-kid-1",
        plan_name: "Elite Hitting EFT",
        plan_type: "eft",
        status: "active",
        started_at: payUpfrontTs,
      },
      {
        id: "sample-mem-2",
        family_id: "sample-fam-2",
        kid_id: "sample-kid-2",
        plan_name: "10-Session OTC Pack",
        plan_type: "otc",
        status: "active",
        started_at: payUpfrontTs,
      },
    ],
    payments: [
      {
        id: "sample-pay-1",
        family_id: "sample-fam-1",
        membership_id: "sample-mem-1",
        amount_cents: 29_900,
        status: "paid",
        revenue_category: "membership",
        created_at: payUpfrontTs,
      },
      {
        id: "sample-pay-2",
        family_id: "sample-fam-1",
        membership_id: "sample-mem-1",
        amount_cents: 29_900,
        status: "paid",
        revenue_category: "membership",
        created_at: payRenewalTs,
      },
      {
        id: "sample-pay-3",
        family_id: "sample-fam-2",
        membership_id: "sample-mem-2",
        amount_cents: 59_500,
        status: "paid",
        revenue_category: "membership",
        created_at: payUpfrontTs,
      },
    ],
  });

  return {
    ...report,
    mode: "sample",
    location_id: locationId,
    connection: "sample",
    ad_account_id: null,
    last_sync_at: now.toISOString(),
    shared_account: false,
    config_error: null,
  };
}
