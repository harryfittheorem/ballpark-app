'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useReportSync } from './useReportSync';
import { useCampaignDrilldown } from './useCampaignDrilldown';
import { useAdInspection, PREVIEW_OPTIONS } from './useAdInspection';
import { SavedAdDetails } from './SavedAdDetails';
import { loadedAdHierarchy, savedHierarchyEntities } from '@/lib/marketing/meta/hierarchy';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Chip, KPICard, OCard, SectionHeader } from '@/components/owner/ui';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import { useNavigationSearch, usePortalNavigate } from '@/components/navigation/useNavigationSearch';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import {
  UTM_TEMPLATE,
  cplStanding,
  cplStandingLabel,
  isCreativeFatigue,
  isSparseDelivery,
  parseAdsManagerView,
  topAdsEmptyMessage,
  type AdsManagerView,
  type CplStanding,
} from '@/lib/marketing/adQuality';
import {
  adRangeOutsideDaily,
  formatCount,
  formatCpl,
  formatFrequency,
  formatIsoDate,
  formatMinor,
  formatPercent,
  needsAdDailyFetch,
  needsSeriesFetch,
  resolveReportRange,
  type ReportRangeId,
} from '@/lib/marketing/metrics';
import { locationGroups } from '@/lib/marketing/access';
import { comparePeriods, dailyCpl, kpiDeltaProps } from '@/lib/marketing/compare';
import { audienceCsv, dailyCsv, downloadCsv, entityCsv, exportFilename, topAdsCsv } from '@/lib/marketing/csv';
import { loadLocationReports, locationsToFetch, seriesRequestUrl } from '@/lib/marketing/portfolio';
import { aggregateAdDaily, REACH_TOOLTIP, REACH_UNAVAILABLE, SHOW_REACH_FREQUENCY, slicesFromAdTotals, viewForRange, visibleAdSlices, type AdSortKey } from '@/lib/marketing/series';
import { CRM_TRACKING_LABEL, SAMPLE_LABEL, type AdCreativeSummary, type DailyPoint, type EntityLevel, type EntityRow, type MarketingAdsResponse, type MarketingAudienceResponse, type MarketingMetaResponse } from '@/lib/marketing/types';
import { AudiencePanel } from './AudiencePanel';
import { ReportDetails } from './ReportDetails';
import { ReturnsPanel } from './ReturnsPanel';
import type { MarketingReturnsResponse } from '@/lib/marketing/roasFixtures';
import { DollarSign, Download, ExternalLink, Eye, MousePointerClick, Radio, TrendingUp, Users } from 'lucide-react';
import { PortfolioSection } from './PortfolioSection';
import './ads.css';

type Drill =
  | { level: 'campaign' }
  | { level: 'adset'; campaignId: string; campaignName: string }
  | { level: 'ad'; campaignId: string; campaignName: string; adsetId: string; adsetName: string };

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 13,
  fontFamily: fonts.body,
};

function isPhone(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
}

function ExportButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} style={{ ...controlStyle, cursor: 'pointer', minHeight: 36, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Download size={13} />
      {label}
    </button>
  );
}

function measuredAds(ads: MarketingAdsResponse | null, from: string, to: string, sort: AdSortKey) {
  if (!ads || !from || !to) return [];
  const slices = ads.aggregate ? slicesFromAdTotals(ads.aggregate) : aggregateAdDaily(ads.daily, from, to);
  return visibleAdSlices(slices, sort);
}

function DailyBars({
  days,
  label,
  color,
  value,
  formatValue,
  gapWhenNull = false,
}: {
  days: DailyPoint[];
  label: string;
  color: string;
  value: (day: DailyPoint) => number | null;
  formatValue: (amount: number | null) => string;
  gapWhenNull?: boolean;
}) {
  const amounts = days.map(value);
  const max = Math.max(...amounts.filter((item): item is number => item !== null && item > 0), 1);
  return (
    <div className={`mkt-trend${days.length > 14 ? ' is-dense' : ''}`} role="img" aria-label={label}>
      {days.map((day, index) => {
        const amount = amounts[index];
        const gap = gapWhenNull && amount === null;
        const height = amount === null ? 0 : Math.max(2, (amount / max) * 100);
        return (
          <div key={day.date} className="mkt-trend-col" title={`${day.date}: ${formatValue(amount)}`}>
            <div
              className={gap ? 'mkt-trend-bar is-gap' : 'mkt-trend-bar'}
              style={{ height: gap ? 0 : `${height}%`, background: gap ? 'transparent' : amount === null ? brand.border : color }}
            />
            <span style={{ color: brand.textMuted }}>{day.date.slice(5)}</span>
          </div>
        );
      })}
    </div>
  );
}

function drillLabel(level: EntityLevel): string {
  if (level === 'adset') return 'Ad sets';
  if (level === 'ad') return 'Ads';
  return 'Campaigns';
}

const FUNNEL_FIELDS = ['Showed', 'Signed up', 'Revenue', 'ROAS', 'ROI'] as const;

function formatName(format: AdCreativeSummary['format']): string | null {
  if (format === 'video') return 'Video';
  if (format === 'carousel') return 'Carousel';
  if (format === 'image') return 'Image';
  return null;
}

function flexibleLabel(creative: AdCreativeSummary): string | null {
  if (!creative.flexible) return null;
  const count = creative.variations > 0 ? creative.variations : 1;
  return `Flexible · ${count} variations`;
}

function standingColor(standing: CplStanding): 'success' | 'warning' | 'default' {
  if (standing === 'strong') return 'success';
  if (standing === 'weak') return 'warning';
  return 'default';
}

const VIEWS: Array<{ id: AdsManagerView; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'returns', label: 'Returns' },
  { id: 'creatives', label: 'Creatives' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'audience', label: 'Audience' },
];

function instagramHref(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') return null;
    if (host !== 'instagram.com' && host !== 'www.instagram.com') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function AdThumb({ src, name, compact = false, onExpire }: { src: string | null; name: string; compact?: boolean; onExpire?: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (!src || failed) {
    return <div className={compact ? 'mkt-ad-fallback is-compact' : 'mkt-ad-fallback'} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</div>;
  }
  // Creative hosts vary and the URLs expire, so this stays a plain img.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      onError={() => {
        setFailed(true);
        onExpire?.();
      }}
    />
  );
}

export function AdsTab({ preview = false, rangeId = 'last_7', customFrom = null, customTo = null, initialReport = null, initialAds = null, hq = false }: {
  preview?: boolean;
  rangeId?: ReportRangeId;
  customFrom?: string | null;
  customTo?: string | null;
  initialReport?: MarketingMetaResponse | null;
  initialAds?: MarketingAdsResponse | null;
  /** Admin and HQ marketing. Owners with more than one location also see the portfolio. */
  hq?: boolean;
}) {
  const pathname = usePathname();
  const navigationSearch = useNavigationSearch();
  const navigate = usePortalNavigate();
  const managerView = parseAdsManagerView(new URLSearchParams(navigationSearch.replace(/^\?/, '')).get('view'));
  const adAccountSettingsPath = pathname.startsWith('/hq')
    ? '/hq/settings/ad-accounts'
    : pathname.startsWith('/admin') ? '/admin/settings/ad-account' : '/owner/settings/ad-account';
  const [report, setReport] = useState<MarketingMetaResponse | null>(initialReport);
  const [ads, setAds] = useState<MarketingAdsResponse | null>(initialAds);
  const [rangeAds, setRangeAds] = useState<MarketingAdsResponse | null>(null);
  const [loading, setLoading] = useState(!initialReport);
  const [error, setError] = useState<string | null>(null);
  const [adsError, setAdsError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [locationId, setLocationId] = useState(initialReport?.location_id ?? '');
  const watchSync = useReportSync(locationId);
  const [drill, setDrill] = useState<Drill>({ level: 'campaign' });
  const [drawer, setDrawer] = useState<EntityRow | null>(null);
  const [adSort, setAdSort] = useState<AdSortKey>('spend');
  const inspection = useAdInspection(locationId, preview);
  const [audience, setAudience] = useState<MarketingAudienceResponse | null>(null);
  const [audienceError, setAudienceError] = useState<string | null>(null);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [returnsData, setReturnsData] = useState<MarketingReturnsResponse | null>(null);
  const [returnsError, setReturnsError] = useState<string | null>(null);
  const [returnsLoading, setReturnsLoading] = useState(false);
  const [rangeFrequency, setRangeFrequency] = useState<Record<string, number | null>>({});
  const [utmCopied, setUtmCopied] = useState(false);
  const appliedRefresh = useRef(0);
  const appliedAdsRefresh = useRef(0);
  const appliedRangeRefresh = useRef(0);
  const appliedPortfolioRefresh = useRef(0);
  const rangeCache = useRef(new Map<string, MarketingAdsResponse>());
  const seriesCache = useRef(new Map<string, MarketingMetaResponse>());
  const [portfolioErrors, setPortfolioErrors] = useState<Record<string, string>>({});
  const [portfolioPending, setPortfolioPending] = useState<string[]>([]);
  const [portfolioTick, setPortfolioTick] = useState(0);
  const imageRefresh = useRef(false);
  const appliedAudienceRefresh = useRef(0);
  const coverageRef = useRef(report?.coverage ?? null);
  const adsCoverageRef = useRef(initialAds?.coverage ?? null);
  const adsLocationRef = useRef(locationId);
  coverageRef.current = report?.coverage ?? null;
  if (report?.location_id && report.connection !== 'not_connected') {
    seriesCache.current.set(report.location_id, report);
  }
  if (adsLocationRef.current !== locationId) {
    adsLocationRef.current = locationId;
    adsCoverageRef.current = null;
  }
  const rangeKey = `${rangeId}|${customFrom ?? ''}|${customTo ?? ''}`;
  const [drillRange, setDrillRange] = useState(rangeKey);
  if (drillRange !== rangeKey) {
    setDrillRange(rangeKey);
    setDrill({ level: 'campaign' });
  }

  useEffect(() => {
    const refreshing = refresh !== appliedRefresh.current;
    if (!needsSeriesFetch(coverageRef.current, {
      rangeId,
      from: customFrom,
      to: customTo,
      refresh: refreshing || report?.sync?.state === 'importing',
    })) return undefined;
    if (refreshing) appliedRefresh.current = refresh;
    const params = new URLSearchParams();
    if (preview) params.set('preview', '1');
    if (locationId) params.set('location', locationId);
    if (rangeId === 'custom' && customFrom && customTo) {
      params.set('from', customFrom);
      params.set('to', customTo);
      // Keep the stored history so presets and period comparison stay local.
      params.set('coverage', 'full');
    }
    if (refreshing) params.set('refresh', '1');
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/owner/marketing/meta?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as MarketingMetaResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Ads could not be loaded');
        return body;
      })
      .then((body) => {
        setReport(body);
        setLocationId((current) => current || body.location_id || '');
        watchSync('report', `/api/owner/marketing/meta?${params.toString()}`, body, setReport);
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setError(cause instanceof Error ? cause.message : 'Ads could not be loaded');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [preview, locationId, rangeId, customFrom, customTo, refresh]);

  useEffect(() => {
    const refreshing = refresh !== appliedAdsRefresh.current;
    if (!needsAdDailyFetch(adsCoverageRef.current, refreshing || ads?.sync?.state === 'importing')) return undefined;
    if (refreshing) {
      appliedAdsRefresh.current = refresh;
      rangeCache.current.clear();
    }
    const params = new URLSearchParams();
    if (preview) params.set('preview', '1');
    if (locationId) params.set('location', locationId);
    if (refreshing) params.set('refresh', '1');
    const controller = new AbortController();
    setAdsError(null);
    fetch(`/api/owner/marketing/meta/ads?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as MarketingAdsResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Top ads could not be loaded');
        return body;
      })
      .then((body) => {
        adsCoverageRef.current = body.coverage ?? null;
        setAds(body);
        watchSync('ads', `/api/owner/marketing/meta/ads?${params.toString()}`, body, (value) => {
          adsCoverageRef.current = value.coverage;
          setAds(value);
        });
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setAdsError(cause instanceof Error ? cause.message : 'Top ads could not be loaded');
      });
    return () => controller.abort();
  }, [preview, locationId, refresh]);

  const showPortfolio = hq || (report?.locations.length ?? 0) > 1;
  useEffect(() => {
    if (!showPortfolio || !report) return undefined;
    const refreshing = refresh !== appliedPortfolioRefresh.current;
    if (refreshing) appliedPortfolioRefresh.current = refresh;
    const request = { rangeId, from: customFrom, to: customTo, refresh: refreshing };
    const todo = locationsToFetch(report.locations, seriesCache.current, request)
      .filter((id) => id !== report.location_id);
    setPortfolioPending(todo);
    if (todo.length === 0) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    loadLocationReports({
      locations: report.locations.filter((location) => todo.includes(location.id)),
      cache: seriesCache.current,
      request,
      fetchReport: async (id) => {
        const url = seriesRequestUrl({
          locationId: id,
          preview,
          refresh: refreshing,
          rangeId,
          from: customFrom,
          to: customTo,
        });
        const response = await fetch(url, { signal: controller.signal });
        const body = await response.json() as MarketingMetaResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Ads could not be loaded');
        watchSync(`portfolio:${id}`, url, body, (value) => {
          if (value.sync && !value.sync.last_success_at) return;
          seriesCache.current.set(id, value);
          setPortfolioErrors((current) => {
            const next = { ...current };
            delete next[id];
            return next;
          });
          setPortfolioTick((tick) => tick + 1);
        });
        if (body.sync && !body.sync.last_success_at) throw new Error('Facebook reporting is importing; results are not yet available.');
        return body;
      },
    }).then((outcome) => {
      if (cancelled) {
        setPortfolioTick((value) => value + 1);
        return;
      }
      setPortfolioErrors((current) => {
        const next = { ...current };
        for (const row of outcome) {
          if (row.aborted) continue;
          if (row.error) next[row.id] = row.error;
          else delete next[row.id];
        }
        return next;
      });
      setPortfolioPending([]);
      setPortfolioTick((value) => value + 1);
    }).catch((cause: unknown) => {
      if (cause instanceof Error && cause.name === 'AbortError') return;
      if (!cancelled) setPortfolioPending([]);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [showPortfolio, report, rangeId, customFrom, customTo, refresh, preview]);

  const zone = report?.timezone || 'UTC';
  const resolved = resolveReportRange(rangeId, zone, new Date(), { from: customFrom, to: customTo });
  const rangeFrom = 'error' in resolved ? '' : resolved.from;
  const rangeTo = 'error' in resolved ? '' : resolved.to;
  const view = report && report.connection !== 'not_connected' && rangeFrom
    ? viewForRange(report, rangeFrom, rangeTo)
    : null;
  const comparison = report && report.connection !== 'not_connected' && rangeFrom && rangeTo
    ? comparePeriods({ daily: report.daily, coverage: report.coverage, from: rangeFrom, to: rangeTo })
    : null;
  const outsideDaily = Boolean(rangeFrom && rangeTo && adRangeOutsideDaily(ads?.coverage ?? null, rangeFrom, rangeTo));
  if (outsideDaily && rangeAds && (rangeAds.coverage.from !== rangeFrom || rangeAds.coverage.to !== rangeTo)) {
    setRangeAds(null);
  }

  useEffect(() => {
    if (!rangeFrom || !rangeTo || !report || report.connection === 'not_connected') return undefined;
    const refreshing = refresh !== appliedRangeRefresh.current;
    const key = `${locationId}|${rangeFrom}|${rangeTo}`;
    if (!refreshing && rangeCache.current.has(key)) {
      const cached = rangeCache.current.get(key) ?? null;
      if (outsideDaily) setRangeAds(cached);
      if (cached?.frequencies) setRangeFrequency(cached.frequencies);
      return undefined;
    }
    if (refreshing) appliedRangeRefresh.current = refresh;
    const params = new URLSearchParams();
    params.set('aggregate', '1');
    params.set('from', rangeFrom);
    params.set('to', rangeTo);
    if (preview) params.set('preview', '1');
    if (locationId) params.set('location', locationId);
    if (refreshing) params.set('refresh', '1');
    const controller = new AbortController();
    if (outsideDaily) setAdsError(null);
    fetch(`/api/owner/marketing/meta/ads?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as MarketingAdsResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Top ads could not be loaded');
        return body;
      })
      .then((body) => {
        rangeCache.current.set(key, body);
        if (outsideDaily) setRangeAds(body);
        setRangeFrequency(body.frequencies ?? {});
        watchSync('range', `/api/owner/marketing/meta/ads?${params.toString()}`, body, (value) => {
          rangeCache.current.set(key, value);
          if (outsideDaily) setRangeAds(value);
          setRangeFrequency(value.frequencies ?? {});
        });
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        if (outsideDaily) setAdsError(cause instanceof Error ? cause.message : 'Top ads could not be loaded');
      });
    return () => controller.abort();
  }, [outsideDaily, rangeFrom, rangeTo, refresh, locationId, preview, report]);

  const childrenUrl = (() => {
    if (drill.level === 'campaign' || !rangeFrom || !rangeTo || !report || report.connection === 'not_connected') return null;
    const params = new URLSearchParams();
    if (preview) params.set('preview', '1');
    if (locationId) params.set('location', locationId);
    params.set('from', rangeFrom);
    params.set('to', rangeTo);
    params.set('level', drill.level);
    params.set('parent', drill.level === 'ad' ? drill.adsetId : drill.campaignId);
    return `/api/owner/marketing/meta?${params.toString()}`;
  })();
  const localChildren = useMemo(() => {
    if (drill.level === 'campaign' || !rangeFrom || !rangeTo) return null;
    const hierarchy = loadedAdHierarchy(ads, report, rangeFrom, rangeTo);
    return hierarchy ? savedHierarchyEntities(
      hierarchy, drill.level, drill.level === 'ad' ? drill.adsetId : drill.campaignId, rangeFrom, rangeTo,
    ) : null;
  }, [ads, report, drill, rangeFrom, rangeTo]);
  const childReport = useCampaignDrilldown(localChildren !== null ? null : childrenUrl, refresh);
  const children = localChildren ?? childReport.report?.entities ?? null;

  useEffect(() => {
    if (managerView !== 'audience' || !rangeFrom || !rangeTo || !report || report.connection === 'not_connected') return undefined;
    const refreshing = refresh !== appliedAudienceRefresh.current;
    if (refreshing) appliedAudienceRefresh.current = refresh;
    const params = new URLSearchParams();
    params.set('from', rangeFrom);
    params.set('to', rangeTo);
    if (preview) params.set('preview', '1');
    if (locationId) params.set('location', locationId);
    if (refreshing) params.set('refresh', '1');
    const controller = new AbortController();
    setAudienceLoading(true);
    setAudienceError(null);
    fetch(`/api/owner/marketing/meta/audience?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as MarketingAudienceResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Audience could not be loaded');
        return body;
      })
      .then((body) => {
        setAudience(body);
        watchSync('audience', `/api/owner/marketing/meta/audience?${params.toString()}`, body, setAudience);
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setAudienceError(cause instanceof Error ? cause.message : 'Audience could not be loaded');
      })
      .finally(() => {
        if (!controller.signal.aborted) setAudienceLoading(false);
      });
    return () => controller.abort();
  }, [managerView, preview, locationId, rangeFrom, rangeTo, refresh, report]);

  useEffect(() => {
    if (managerView !== 'returns' || !rangeFrom || !rangeTo || !report || report.connection === 'not_connected') return undefined;
    const params = new URLSearchParams();
    params.set('from', rangeFrom);
    params.set('to', rangeTo);
    if (preview) params.set('preview', '1');
    if (locationId) params.set('location', locationId);
    const controller = new AbortController();
    setReturnsLoading(true);
    setReturnsError(null);
    fetch(`/api/owner/marketing/meta/returns?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as MarketingReturnsResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Membership returns could not be loaded');
        return body;
      })
      .then((body) => setReturnsData(body))
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setReturnsError(cause instanceof Error ? cause.message : 'Membership returns could not be loaded');
      })
      .finally(() => {
        if (!controller.signal.aborted) setReturnsLoading(false);
      });
    return () => controller.abort();
  }, [managerView, preview, locationId, rangeFrom, rangeTo, refresh, report]);

  // Support deep-link from CRM Contact Attribution (?ad_id=...&location=...)
  const deepLinkedLocRef = useRef<string | null>(null);
  const deepLinkedAdRef = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(navigationSearch.replace(/^\?/, ''));
    const targetLoc = params.get('location');
    if (
      targetLoc &&
      deepLinkedLocRef.current !== targetLoc &&
      report?.locations.some((l) => l.id === targetLoc)
    ) {
      deepLinkedLocRef.current = targetLoc;
      if (targetLoc !== locationId) {
        setLocationId(targetLoc);
      }
    }
    const targetAdId = params.get('ad_id');
    if (!targetAdId || deepLinkedAdRef.current === targetAdId || !ads) return;
    const found = ads.creatives.find((c) => c.id === targetAdId);
    if (found) {
      deepLinkedAdRef.current = targetAdId;
      inspection.open(found);
    }
  }, [navigationSearch, ads, locationId, report, inspection]);

  const summary = view?.summary ?? null;
  const rows = drill.level === 'campaign' ? (view?.campaigns ?? []) : (children ?? []);
  const childPending = drill.level !== 'campaign' && childReport.importing;
  const childError = drill.level !== 'campaign' ? childReport.error : null;
  const currency = report?.currency ?? null;
  const reachLabel = view?.reachAvailable ? formatCount(summary?.reach ?? null) : REACH_UNAVAILABLE;
  const frequencyLabel = view?.reachAvailable ? formatFrequency(summary?.frequency ?? null) : REACH_UNAVAILABLE;

  function resetDrill() {
    setDrill({ level: 'campaign' });
    setDrawer(null);
  }

  function openLocation(id: string) {
    const cached = seriesCache.current.get(id);
    const covered = Boolean(cached && !needsSeriesFetch(cached.coverage, {
      rangeId,
      from: customFrom,
      to: customTo,
      refresh: false,
    }));
    setAds(null);
    setRangeAds(null);
    setAudience(null);
    setReturnsData(null);
    setRangeFrequency({});
    resetDrill();
    setLocationId(id);
    setReport(covered && cached ? cached : null);
  }

  function saveCsv(kind: string, csv: string) {
    if (!rangeFrom || !rangeTo) return;
    const locationName = report?.locations.find((item) => item.id === (locationId || report.location_id))?.name ?? 'location';
    downloadCsv(exportFilename(locationName, rangeFrom, rangeTo, kind), csv);
  }

  const portfolioReports: Record<string, MarketingMetaResponse> = {};
  seriesCache.current.forEach((value, id) => {
    portfolioReports[id] = value;
  });
  void portfolioTick;

  function openRow(row: EntityRow) {
    if (isPhone()) {
      setDrawer(row);
      return;
    }
    goDeeper(row);
  }

  function goDeeper(row: EntityRow) {
    setDrawer(null);
    if (row.level === 'campaign') {
      setDrill({ level: 'adset', campaignId: row.id, campaignName: row.name });
      return;
    }
    if (row.level === 'adset' && drill.level !== 'campaign') {
      const campaignId = drill.level === 'ad' ? drill.campaignId : drill.campaignId;
      const campaignName = drill.level === 'ad' ? drill.campaignName : drill.campaignName;
      setDrill({ level: 'ad', campaignId, campaignName, adsetId: row.id, adsetName: row.name });
    }
  }

  function refreshCreativesOnce() {
    if (imageRefresh.current) return;
    imageRefresh.current = true;
    setRefresh((value) => value + 1);
  }

  function setManagerView(next: AdsManagerView) {
    const params = new URLSearchParams(window.location.search);
    if (next === 'overview') params.delete('view');
    else params.set('view', next);
    const query = params.toString();
    navigate(query ? `${pathname}?${query}` : pathname);
  }

  function copyUtm() {
    const write = navigator.clipboard?.writeText(UTM_TEMPLATE);
    if (!write) return;
    void write.then(() => {
      setUtmCopied(true);
      window.setTimeout(() => setUtmCopied(false), 1600);
    }, () => setUtmCopied(false));
  }

  function creativeFor(id: string, name: string): AdCreativeSummary {
    const source = (outsideDaily ? rangeAds : ads)?.creatives ?? [];
    return source.find((item) => item.id === id) ?? {
      id,
      name,
      status: null,
      format: null,
      flexible: false,
      variations: 0,
      copy: null,
      image_url: null,
      instagram_url: null,
    };
  }

  const currentAdData = outsideDaily
    ? rangeAds?.coverage.from === rangeFrom && rangeAds.coverage.to === rangeTo ? rangeAds : null
    : ads;
  const inspectedAd = inspection.ad
    ? currentAdData?.creatives.find(ad => ad.id === inspection.ad!.id) ?? inspection.ad : null;
  const inspectedSlice = inspectedAd
    ? measuredAds(currentAdData, rangeFrom, rangeTo, adSort).find(row => row.id === inspectedAd.id) ?? null : null;
  const inspectedMetrics = inspectedSlice
    ? { ...inspectedSlice, reach: null, frequency: rangeFrequency[inspectedSlice.id] ?? null } : null;

  return (
    <div className="mkt" style={{ ['--mkt-line' as string]: brand.border, ['--mkt-muted' as string]: brand.textMuted }}>
      {(report?.mode === 'sample' || ads?.mode === 'sample') && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '12px 16px', background: brand.surfaceAlt, border: `1px solid ${brand.goldDeep}`, borderRadius: 8, marginBottom: 16 }}>
          <Chip color="gold" size="sm">Sample data</Chip>
          <span style={{ fontSize: 13, color: brand.text }}>{SAMPLE_LABEL}</span>
        </div>
      )}

      <div className="mkt-filters">
        <label style={{ color: brand.textMuted, fontSize: 12, fontWeight: 700, letterSpacing: 0.4 }}>
          Location
          <select
            aria-label="Location"
            value={locationId}
            style={controlStyle}
            onChange={(event) => openLocation(event.target.value)}
          >
            {(() => {
              const locations = report?.locations ?? [];
              const groups = locationGroups(locations);
              if (!groups) {
                return locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ));
              }
              return groups.map((group) => (
                <optgroup key={group.tenant} label={group.tenant}>
                  {group.locations.map((location) => (
                    <option key={location.id} value={location.id}>{location.name}</option>
                  ))}
                </optgroup>
              ));
            })()}
          </select>
        </label>
        <div className="mkt-views" role="tablist" aria-label="Ads manager views">
          {VIEWS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={managerView === item.id}
              onClick={() => setManagerView(item.id)}
              style={{
                ...controlStyle,
                cursor: 'pointer',
                minHeight: 36,
                borderColor: managerView === item.id ? brand.goldDeep : brand.border,
                background: managerView === item.id ? brand.goldDeep : brand.surface,
                color: managerView === item.id ? brand.dark : brand.textMuted,
                fontFamily: fonts.display,
                fontWeight: 700,
                letterSpacing: 0.4,
                textTransform: 'uppercase',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {(() => {
        const health = report?.config_error
          || (report?.mode === 'live' && report.connection === 'not_connected' ? 'This location is not linked to an ad account.' : null)
          || (error && /token|code 190|not configured|ad account mapping|could not read ad account/i.test(error) ? error : null);
        if (!health) return null;
        return (
          <div className="mkt-health" role="status">
            <strong>Connection needs attention.</strong>
            <span>{health}</span>
          </div>
        );
      })()}

      {report && (
        <ReportDetails
          report={report}
          ads={ads}
          adAccountSettingsPath={adAccountSettingsPath}
          loading={loading}
          partial={!('error' in resolved) && resolved.partial}
          utmCopied={utmCopied}
          onRefresh={() => setRefresh((value) => value + 1)}
          onCopyUtm={copyUtm}
        />
      )}

      {error && (
        <OCard style={{ marginBottom: 16 }}>
          <div role="alert" style={{ fontSize: 13, color: brand.text }}>{error}</div>
          <button type="button" disabled={loading} onClick={() => setRefresh((value) => value + 1)} style={{ ...controlStyle, marginTop: 10, cursor: loading ? 'wait' : 'pointer' }}>{loading ? 'Retrying…' : 'Retry'}</button>
        </OCard>
      )}

      {'error' in resolved && <div style={{ fontSize: 13, color: brand.textMuted, marginBottom: 12 }}>{resolved.error}</div>}

      {loading && !report && <GlassInlineLoading label="Loading ads…" />}

      {report && (!report.sync || report.sync.last_success_at) && (
        <>
          {managerView === 'overview' && showPortfolio && (
            <PortfolioSection
              locations={report.locations}
              reports={portfolioReports}
              errors={portfolioErrors}
              pending={portfolioPending}
              from={rangeFrom}
              to={rangeTo}
              onOpen={openLocation}
            />
          )}

          {report.connection === 'not_connected' ? (
            <OCard>
              <SectionHeader title="Connect your Meta ad account" />
              <div style={{ fontSize: 13, color: brand.textMuted, lineHeight: 1.5 }}>
                Link an ad account to {report.locations.find((item) => item.id === report.location_id)?.name ?? 'this location'} to see actual Facebook and Instagram ad spend, impressions, clicks, and leads.
              </div>
              <Link
                href={adAccountSettingsPath}
                className="gx-btn gx-btn--primary gx-btn--md"
                style={{ marginTop: 16, minHeight: 44 }}
              >
                Set up ad account <span aria-hidden="true">→</span>
              </Link>
              <p style={{ marginTop: 12, marginBottom: 0, fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
                Only accounts available to your organization can be linked. If yours isn’t listed, contact your administrator.
              </p>
            </OCard>
          ) : managerView === 'overview' && view?.noDelivery ? (
            <OCard>
              <SectionHeader title="No ads running in this period" subtitle={!('error' in resolved) ? `${formatIsoDate(resolved.from)} – ${formatIsoDate(resolved.to)}` : undefined} />
              <div style={{ fontSize: 13, color: brand.textMuted, lineHeight: 1.5 }}>
                This account has no spend and no impressions for the selected dates.
              </div>
              {rangeFrom && rangeTo && (
                <div style={{ marginTop: 12 }}>
                  <ExportButton label="Export daily CSV" onClick={() => saveCsv('daily', dailyCsv(view?.daily ?? [], currency))} />
                </div>
              )}
            </OCard>
          ) : managerView === 'overview' && summary && (
            <>
              <SectionHeader
                title="Meta ads"
                subtitle={`${'error' in resolved ? '' : `${formatIsoDate(resolved.from)} – ${formatIsoDate(resolved.to)} · `}${report.timezone ?? 'timezone unavailable'}`}
              />
              <div className="mkt-kpis">
                <KPICard label="Ad spend" value={formatMinor(summary.spend_minor, currency)} icon={DollarSign} color="gold" {...kpiDeltaProps(comparison?.deltas.spend ?? null)} />
                <KPICard label="Meta leads" value={formatCount(summary.leads)} icon={Users} href="/owner/crm" {...kpiDeltaProps(comparison?.deltas.leads ?? null)} deltaLabel={kpiDeltaProps(comparison?.deltas.leads ?? null).delta === undefined ? 'Typed lead actions only' : 'vs previous period'} />
                <KPICard label="Meta CPL" value={formatCpl(summary.spend_minor, summary.leads, currency)} icon={TrendingUp} deltaInvert {...kpiDeltaProps(comparison?.deltas.cpl ?? null)} />
                <KPICard label="Link CTR" value={formatPercent(summary.link_ctr)} icon={MousePointerClick} {...kpiDeltaProps(comparison?.deltas.ctr ?? null)} />
              </div>
              <div className="mkt-kpis">
                <KPICard label="Clicks" value={formatCount(summary.inline_link_clicks)} icon={MousePointerClick} {...kpiDeltaProps(comparison?.deltas.clicks ?? null)} />
                <KPICard label="CPC" value={formatMinor(summary.cpc_minor, currency)} icon={DollarSign} deltaInvert {...(kpiDeltaProps(comparison?.deltas.cpc ?? null).delta === undefined ? { deltaLabel: 'Spend / link clicks' } : kpiDeltaProps(comparison?.deltas.cpc ?? null))} />
                <KPICard label="Impressions" value={formatCount(summary.impressions)} icon={Eye} {...kpiDeltaProps(comparison?.deltas.impressions ?? null)} />
                {SHOW_REACH_FREQUENCY && (
                  <>
                    <KPICard label="Reach" value={reachLabel} icon={Radio} deltaLabel={view?.reachAvailable ? 'Window total, not summed' : REACH_TOOLTIP} />
                    <KPICard label="Frequency" value={frequencyLabel} icon={TrendingUp} deltaLabel={view?.reachAvailable ? 'Impressions / reach' : REACH_TOOLTIP} />
                  </>
                )}
              </div>

              <SectionHeader
                title="Daily spend"
                subtitle={SHOW_REACH_FREQUENCY ? 'Each bar is one account day. Reach is not added across days.' : 'Each bar is one account day.'}
                action={rangeFrom && rangeTo ? <ExportButton label="Export daily CSV" onClick={() => saveCsv('daily', dailyCsv(view?.daily ?? [], currency))} /> : undefined}
              />
              <OCard style={{ marginBottom: 20 }}>
                <DailyBars
                  days={view?.daily ?? []}
                  label="Daily ad spend"
                  color={brand.goldDeep}
                  value={(day) => day.spend_minor}
                  formatValue={(amount) => formatMinor(amount, currency)}
                />
              </OCard>
              <SectionHeader title="Daily leads" subtitle="Each bar is one account day. A missing lead count is a gap, not zero." />
              <OCard style={{ marginBottom: 20 }}>
                <DailyBars
                  days={view?.daily ?? []}
                  label="Daily leads"
                  color={brand.info}
                  value={(day) => day.leads}
                  formatValue={(amount) => formatCount(amount)}
                  gapWhenNull
                />
              </OCard>
              <SectionHeader title="Daily CPL" subtitle="Spend divided by that day's leads. Days with no leads are gaps, not a zero cost." />
              <OCard style={{ marginBottom: 20 }}>
                <DailyBars
                  days={view?.daily ?? []}
                  label="Daily cost per lead"
                  color={brand.gold}
                  value={(day) => dailyCpl(day)}
                  formatValue={(amount) => (amount === null ? '—' : formatMinor(amount, currency))}
                  gapWhenNull
                />
              </OCard>
              {isSparseDelivery(summary) && (
                <div className="mkt-sparse" role="status">
                  Spend or impressions are low for this range, so CPL and audience splits can swing.
                </div>
              )}
            </>
          )}

          {managerView === 'creatives' && report.connection !== 'not_connected' && !view?.noDelivery && rangeFrom && (
            <TopAds
              ads={outsideDaily ? rangeAds : ads}
              from={rangeFrom}
              to={rangeTo}
              currency={currency}
              averageCpl={summary?.cpl_minor ?? null}
              frequencies={rangeFrequency}
              sort={adSort}
              onSort={setAdSort}
              error={adsError}
              onRetry={() => setRefresh((value) => value + 1)}
              onPreview={inspection.open}
              onImageExpire={refreshCreativesOnce}
              onExport={(exported) => saveCsv('top-ads', topAdsCsv(exported, currency))}
            />
          )}

          {managerView === 'campaigns' && report.connection !== 'not_connected' && !view?.noDelivery && (
            <>
              <div className="mkt-crumb">
                <button type="button" onClick={resetDrill} style={{ color: drill.level === 'campaign' ? brand.gold : brand.textMuted, fontFamily: fonts.display, fontWeight: 700, fontSize: 13 }}>Campaigns</button>
                {drill.level !== 'campaign' && (
                  <>
                    <span style={{ color: brand.textMuted }}>/</span>
                    <button
                      type="button"
                      style={{ color: drill.level === 'adset' ? brand.gold : brand.textMuted, fontFamily: fonts.display, fontWeight: 700, fontSize: 13 }}
                      onClick={() => {
                        if (drill.level === 'ad') setDrill({ level: 'adset', campaignId: drill.campaignId, campaignName: drill.campaignName });
                        setDrawer(null);
                      }}
                    >{drill.campaignName}</button>
                  </>
                )}
                {drill.level === 'ad' && (
                  <>
                    <span style={{ color: brand.textMuted }}>/</span>
                    <span style={{ color: brand.gold, fontFamily: fonts.display, fontWeight: 700, fontSize: 13 }}>{drill.adsetName}</span>
                  </>
                )}
              </div>
              <SectionHeader
                title={drillLabel(drill.level === 'campaign' ? 'campaign' : drill.level)}
                subtitle={childPending ? 'Importing saved details; this view updates automatically.'
                  : drill.level !== 'campaign' && childReport.refreshing ? 'Updating saved details…'
                    : loading ? 'Loading…' : drill.level === 'ad' ? 'Select a row to view saved ad details' : 'Select a row to open the next level'}
                action={rangeFrom && rangeTo && (!childPending && !childError || rows.length > 0) ? (
                  <ExportButton
                    label="Export CSV"
                    onClick={() => saveCsv(
                      drill.level === 'adset' ? 'ad-sets' : drill.level === 'ad' ? 'ads' : 'campaigns',
                      entityCsv(rows, currency),
                    )}
                  />
                ) : undefined}
              />
              {childError && (
                <div className="mkt-health" role="alert">
                  <span>{childError}</span>
                  <button type="button" onClick={childReport.retry} style={{ ...controlStyle, cursor: 'pointer' }}>
                    Check again
                  </button>
                </div>
              )}
              <div className="mkt-table-scroll gx-table-wrap">
                <table className="mkt-entity-table gx-table" aria-busy={childPending}>
                  <thead>
                    <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                      {['Name', 'Spend', 'Leads', 'Meta CPL', 'Link CTR', 'CPC', 'Impressions', ...(SHOW_REACH_FREQUENCY ? ['Reach', 'Frequency'] : []), ''].map((label) => (
                        <th key={label || 'details'}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={SHOW_REACH_FREQUENCY ? 10 : 8} style={{ color: brand.textMuted }}>
                          {childPending
                            ? <GlassInlineLoading label={`Importing ${drill.level === 'adset' ? 'ad sets' : 'ads'}…`} />
                            : childError ? 'Saved details are currently unavailable.'
                              : 'No rows in this window.'}
                        </td>
                      </tr>
                    )}
                    {rows.map((row) => {
                      const creative = row.level === 'ad' ? creativeFor(row.id, row.name) : null;
                      const standing = creative ? cplStanding(row.cpl_minor, row.leads, summary?.cpl_minor ?? null) : null;
                      const fatigued = creative ? isCreativeFatigue(rangeFrequency[row.id] ?? row.frequency) : false;
                      const format = creative ? formatName(creative.format) : null;
                      const flexible = creative ? flexibleLabel(creative) : null;
                      return (
                      <tr
                        key={row.id}
                        onClick={() => {
                          if (creative) {
                            inspection.open(creative);
                            return;
                          }
                          openRow(row);
                        }}
                        style={{ borderTop: `1px solid ${brand.border}`, cursor: 'pointer', color: brand.text }}
                      >
                        <td data-label="Name" style={{ fontWeight: 700 }}>
                          <div className="mkt-name-cell">
                            {creative && (
                              <div className="mkt-row-thumb">
                                <AdThumb src={creative.image_url} name={creative.name} compact onExpire={refreshCreativesOnce} />
                              </div>
                            )}
                            <button
                              type="button"
                              className="mkt-entity-name"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (creative) inspection.open(creative);
                                else goDeeper(row);
                              }}
                            >{row.name}</button>
                            {format && <Chip size="sm" color="gold">{format}</Chip>}
                            {flexible && <Chip size="sm">{flexible}</Chip>}
                            {standing && <Chip size="sm" color={standingColor(standing)}>{cplStandingLabel(standing)}</Chip>}
                            {fatigued && <Chip size="sm" color="warning">Fatigue</Chip>}
                          </div>
                        </td>
                        <td data-label="Spend">{formatMinor(row.spend_minor, currency)}</td>
                        <td data-label="Leads">{formatCount(row.leads)}</td>
                        <td data-label="Meta CPL">{formatCpl(row.spend_minor, row.leads, currency)}</td>
                        <td data-label="Link CTR">{formatPercent(row.link_ctr)}</td>
                        <td data-label="CPC">{formatMinor(row.cpc_minor, currency)}</td>
                        <td data-label="Impressions">{formatCount(row.impressions)}</td>
                        {SHOW_REACH_FREQUENCY && (
                          <>
                            <td data-label="Reach" title={REACH_TOOLTIP}>{drill.level === 'campaign' ? REACH_UNAVAILABLE : formatCount(row.reach)}</td>
                            <td data-label="Frequency" title={REACH_TOOLTIP}>{drill.level === 'campaign' ? REACH_UNAVAILABLE : formatFrequency(row.frequency)}</td>
                          </>
                        )}
                        <td data-label="Details">
                          {row.level !== 'ad' && (
                            <button type="button" className="mkt-details-btn" style={{ ...controlStyle, cursor: 'pointer' }} onClick={(event) => { event.stopPropagation(); setDrawer(row); }}>
                              Details
                            </button>
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {managerView === 'returns' && report.connection !== 'not_connected' && (
            <ReturnsPanel
              data={returnsData}
              loading={returnsLoading}
              error={returnsError}
              onRetry={() => setRefresh((value) => value + 1)}
              onInspectAd={(adId, adName) => inspection.open(creativeFor(adId, adName))}
            />
          )}

          {managerView === 'audience' && report.connection !== 'not_connected' && (
            <AudiencePanel
              audience={audience}
              loading={audienceLoading || audience?.sync?.state === 'importing'}
              error={audienceError ?? audience?.sync?.message ?? null}
              currency={currency}
              onRetry={() => setRefresh((value) => value + 1)}
              onExport={() => {
                if (audience) saveCsv('audience', audienceCsv(audience.groups, currency));
              }}
            />
          )}

          {managerView === 'overview' && (
          <OCard style={{ marginTop: 20 }}>
            <SectionHeader
              title="Membership returns & ROAS"
              subtitle="Compare upfront cash recovery, 30/60/90-day cohort returns, and lifetime net collections by campaign, ad set, and ad."
              action={(
                <button
                  type="button"
                  onClick={() => setManagerView('returns')}
                  style={{ ...controlStyle, cursor: 'pointer', background: brand.goldDeep, color: brand.dark, fontFamily: fonts.display, fontWeight: 700 }}
                >
                  Open Returns view →
                </button>
              )}
            />
          </OCard>
          )}
        </>
      )}

      {drawer && (
        <div className="mkt-drawer">
          <button type="button" className="mkt-drawer-backdrop" aria-label="Close details" onClick={() => setDrawer(null)} />
          <aside className="mkt-drawer-panel" role="dialog" aria-modal="true" aria-label={`${drawer.name} details`} style={{ background: brand.surface, color: brand.text, borderTop: `1px solid ${brand.border}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontFamily: fonts.display, fontSize: 22 }}>{drawer.name}</h2>
              <button type="button" onClick={() => setDrawer(null)} style={{ ...controlStyle, cursor: 'pointer' }}>Close</button>
            </div>
            <dl style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '16px 0' }}>
              {[
                ['Spend', formatMinor(drawer.spend_minor, currency)],
                ['Leads', formatCount(drawer.leads)],
                ['Meta CPL', formatCpl(drawer.spend_minor, drawer.leads, currency)],
                ['Link CTR', formatPercent(drawer.link_ctr)],
                ['CPC', formatMinor(drawer.cpc_minor, currency)],
                ['Impressions', formatCount(drawer.impressions)],
                ...(SHOW_REACH_FREQUENCY ? [
                  ['Reach', drawer.level === 'campaign' ? REACH_UNAVAILABLE : formatCount(drawer.reach)],
                  ['Frequency', drawer.level === 'campaign' ? REACH_UNAVAILABLE : formatFrequency(drawer.frequency)],
                ] : []),
              ].map(([label, value]) => (
                <div key={label}>
                  <dt style={{ fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', color: brand.textMuted }}>{label}</dt>
                  <dd style={{ margin: '4px 0 0', fontFamily: fonts.display, fontSize: 20 }}>{value}</dd>
                </div>
              ))}
            </dl>
            {drawer.level !== 'ad' && (
              <button type="button" onClick={() => goDeeper(drawer)} style={{ ...controlStyle, cursor: 'pointer', background: brand.gold, color: brand.dark, fontFamily: fonts.display, fontWeight: 700 }}>
                {drawer.level === 'campaign' ? 'View ad sets' : 'View ads'}
              </button>
            )}
          </aside>
        </div>
      )}

      {inspectedAd && (
        <div className="mkt-modal">
          <button type="button" className="mkt-modal-backdrop" aria-label="Close ad details" onClick={inspection.close} />
          <div className="mkt-modal-panel mkt-ad-details-panel" role="dialog" aria-modal="true" aria-label={`${inspectedAd.name} ad details`} style={{ background: brand.surface, color: brand.text, border: `1px solid ${brand.border}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontFamily: fonts.display, fontSize: 22 }}>Ad details</h2>
              <button type="button" onClick={inspection.close} style={{ ...controlStyle, cursor: 'pointer' }}>Close</button>
            </div>
            <div className="mkt-placements" role="group" aria-label="Ad detail view">
              <button type="button" style={controlStyle} aria-pressed={inspection.mode === 'saved'} onClick={inspection.saved}>Saved details</button>
              <button type="button" style={controlStyle} aria-pressed={inspection.mode === 'live'} onClick={() => inspection.live()}>Live Meta preview</button>
            </div>
            {inspection.mode === 'saved' ? (
              <SavedAdDetails
                creative={inspectedAd}
                metrics={inspectedMetrics}
                currency={currency}
                from={rangeFrom} to={rangeTo}
                savedAt={currentAdData?.creative_sync?.last_success_at ?? null}
                importing={['importing', 'refreshing'].includes(currentAdData?.creative_sync?.state ?? '')}
                error={currentAdData?.creative_sync?.message ?? null}
              />
            ) : <>
            <div className="mkt-placements" role="group" aria-label="Preview placement">
              {PREVIEW_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={inspection.placement === option.id}
                  onClick={() => inspection.live(option.id)}
                  style={{
                    ...controlStyle,
                    cursor: 'pointer',
                    minHeight: 36,
                    background: inspection.placement === option.id ? brand.goldDeep : brand.surface,
                    color: inspection.placement === option.id ? brand.dark : brand.text,
                    borderColor: inspection.placement === option.id ? brand.goldDeep : brand.border,
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p style={{ color: brand.textMuted, fontSize: 12 }}>Live rendering supplied by Meta. This view contacts Facebook.</p>
            {inspection.loading && <GlassInlineLoading label="Loading live preview…" />}
            {inspection.error && <div role="alert" style={{ fontSize: 13, color: brand.text }}>{inspection.error}</div>}
            {!inspection.loading && !inspection.error && inspection.src && (
              <iframe className="mkt-preview-frame" src={inspection.src} title={`${inspectedAd.name} live preview`} />
            )}
            {!inspection.loading && !inspection.error && !inspection.src && (
              <div style={{ fontSize: 13, color: brand.textMuted }}>Preview is unavailable.</div>
            )}
            </>}
          </div>
        </div>
      )}
    </div>
  );
}

function TopAds({ ads, from, to, currency, averageCpl, frequencies, sort, onSort, error, onRetry, onPreview, onImageExpire, onExport }: {
  ads: MarketingAdsResponse | null;
  from: string;
  to: string;
  currency: string | null;
  averageCpl: number | null;
  frequencies: Record<string, number | null>;
  sort: AdSortKey;
  onSort: (sort: AdSortKey) => void;
  error: string | null;
  onRetry: () => void;
  onPreview: (creative: AdCreativeSummary) => void;
  onImageExpire: () => void;
  onExport: (rows: Parameters<typeof topAdsCsv>[0]) => void;
}) {
  const cards = measuredAds(ads, from, to, sort).map((row) => ({
    row,
    creative: ads?.creatives.find((item) => item.id === row.id) ?? {
      id: row.id,
      name: row.name,
      status: null,
      format: null,
      flexible: false,
      variations: 0,
      copy: null,
      image_url: null,
      instagram_url: null,
    },
  }));
  const emptyMessage = topAdsEmptyMessage({
    error,
    connected: Boolean(ads) && ads?.connection !== 'not_connected',
    configError: ads?.config_error ?? null,
    count: cards.length,
    cplSort: sort === 'cpl',
  });
  const exportRows = cards.map(({ row, creative }) => ({
    ...row,
    reach: null,
    frequency: null,
    status: creative.status,
    format: creative.format,
  }));

  return (
    <section className="mkt-top-ads" aria-label="Top ads">
      <SectionHeader
        title="Top ads"
        subtitle="Creative and Meta delivery for the selected dates"
        action={(
          <div className="mkt-actions">
            <label style={{ color: brand.textMuted, fontSize: 12, fontWeight: 700, letterSpacing: 0.4 }}>
              Sort
              <select aria-label="Sort top ads" value={sort} style={{ ...controlStyle, marginLeft: 8 }} onChange={(event) => onSort(event.target.value as AdSortKey)}>
                <option value="spend">Spend</option>
                <option value="leads">Leads</option>
                <option value="cpl">CPL</option>
                <option value="ctr">CTR</option>
              </select>
            </label>
            <ExportButton label="Export top ads CSV" onClick={() => onExport(exportRows)} />
          </div>
        )}
      />
      {ads?.range_note && (
        <div style={{ fontSize: 12, color: brand.textMuted, marginTop: -6, marginBottom: 12 }}>{ads.range_note}</div>
      )}
      {ads?.incomplete && (
        <div style={{ fontSize: 12, color: brand.textMuted, marginTop: -6, marginBottom: 12 }}>Some ad rows were left out, so this list can be short.</div>
      )}
      {error && (
        <OCard style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, color: brand.text }}>{error}</div>
          <button type="button" onClick={onRetry} style={{ ...controlStyle, marginTop: 10, cursor: 'pointer' }}>Retry</button>
        </OCard>
      )}
      {!ads && !error && <div style={{ marginBottom: 16 }}><GlassInlineLoading label="Loading top ads…" /></div>}
      {ads && ads.connection === 'not_connected' && !error && (
        <div style={{ fontSize: 13, color: brand.text, marginBottom: 16 }}>This location is not connected to an ad account, so creatives are unavailable.</div>
      )}
      {ads?.config_error && !error && (
        <div style={{ fontSize: 13, color: brand.text, marginBottom: 16 }}>{ads.config_error}</div>
      )}
      {emptyMessage && (
        <div style={{ fontSize: 13, color: brand.textMuted, marginBottom: 16 }}>{emptyMessage}</div>
      )}
      <div className="mkt-ad-grid">
        {cards.map(({ row, creative }) => {
          const format = formatName(creative.format);
          const flexible = flexibleLabel(creative);
          const standing = cplStanding(row.cpl_minor, row.leads, averageCpl);
          const fatigued = isCreativeFatigue(frequencies[row.id]);
          const instagram = instagramHref(creative.instagram_url);
          return (
            <article key={row.id} className="mkt-ad-card" style={{ background: brand.surface, border: `1px solid ${brand.border}` }}>
              <div className="mkt-ad-thumb">
                <AdThumb src={creative.image_url} name={creative.name} onExpire={onImageExpire} />
                <div className="mkt-ad-badges">
                  {format && <Chip size="sm" color="gold">{format}</Chip>}
                  {flexible && <Chip size="sm">{flexible}</Chip>}
                  <Chip size="sm" color={standingColor(standing)}>{cplStandingLabel(standing)}</Chip>
                  {fatigued && <Chip size="sm" color="warning">Fatigue</Chip>}
                </div>
                <button type="button" className="mkt-ad-play" onClick={() => onPreview(creative)}>
                  View details
                </button>
              </div>
              <h3 style={{ margin: '10px 0 4px', fontSize: 15, fontFamily: fonts.display, letterSpacing: 0.2 }}>{creative.name}</h3>
              {creative.copy && <p className="mkt-ad-copy" style={{ color: brand.textMuted }}>{creative.copy}</p>}
              <dl className="mkt-ad-metrics">
                <div><dt>Spend</dt><dd>{formatMinor(row.spend_minor, currency)}</dd></div>
                <div><dt>Leads</dt><dd>{formatCount(row.leads)}</dd></div>
                <div><dt>CPL</dt><dd>{formatCpl(row.spend_minor, row.leads, currency)}</dd></div>
                <div><dt>CTR</dt><dd>{formatPercent(row.link_ctr)}</dd></div>
              </dl>
              <dl className="mkt-ad-funnel">
                {FUNNEL_FIELDS.map((label) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{CRM_TRACKING_LABEL}</dd>
                  </div>
                ))}
              </dl>
              {instagram && (
                <a className="mkt-ad-ig" href={instagram} target="_blank" rel="noopener noreferrer" style={{ color: brand.goldDeep }}>
                  <ExternalLink size={13} /> Instagram
                </a>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
