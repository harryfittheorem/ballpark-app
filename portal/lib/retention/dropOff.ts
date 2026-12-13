export type CancelledMembershipTenureRow = {
  started_at: string | null;
  cancel_effective_at: string | null;
  cancelled_at: string | null;
};

export type CancellationDropOffBucket = {
  month: number;
  label: string;
  count: number;
  percentage: number;
  isPeak: boolean;
};

export type CancellationDropOffData = {
  totalCancelled: number;
  buckets: CancellationDropOffBucket[];
  peakMonths: string[];
  peakCount: number;
  peakPercentage: number;
};

const AVG_MONTH_MS = 30.44 * 86_400_000;
const MAX_INDIVIDUAL_MONTH = 12;

export function computeCancellationDropOff(
  rows: CancelledMembershipTenureRow[],
): CancellationDropOffData {
  const counts = new Map<number, number>();
  let totalCancelled = 0;
  let maxMonth = 0;

  for (const row of rows) {
    if (!row.started_at) continue;
    const endIso = row.cancel_effective_at || row.cancelled_at;
    if (!endIso) continue;

    const startMs = Date.parse(row.started_at);
    const endMs = Date.parse(endIso);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) continue;

    const rawMonth = Math.floor((endMs - startMs) / AVG_MONTH_MS) + 1;
    const bucketMonth = rawMonth > MAX_INDIVIDUAL_MONTH ? MAX_INDIVIDUAL_MONTH + 1 : Math.max(1, rawMonth);
    counts.set(bucketMonth, (counts.get(bucketMonth) ?? 0) + 1);
    totalCancelled += 1;
    if (bucketMonth > maxMonth) maxMonth = bucketMonth;
  }

  if (totalCancelled === 0) {
    return {
      totalCancelled: 0,
      buckets: [],
      peakMonths: [],
      peakCount: 0,
      peakPercentage: 0,
    };
  }

  const hasOverflow = counts.has(MAX_INDIVIDUAL_MONTH + 1);
  const topIndividual = Math.min(maxMonth, MAX_INDIVIDUAL_MONTH);

  let peakCount = 0;
  for (const c of counts.values()) {
    if (c > peakCount) peakCount = c;
  }

  const buckets: CancellationDropOffBucket[] = [];
  for (let m = 1; m <= topIndividual; m++) {
    const count = counts.get(m) ?? 0;
    buckets.push({
      month: m,
      label: `Month ${m}`,
      count,
      percentage: Math.round((count / totalCancelled) * 1000) / 10,
      isPeak: peakCount > 0 && count === peakCount,
    });
  }

  if (hasOverflow) {
    const count = counts.get(MAX_INDIVIDUAL_MONTH + 1) ?? 0;
    buckets.push({
      month: MAX_INDIVIDUAL_MONTH + 1,
      label: `Month ${MAX_INDIVIDUAL_MONTH + 1}+`,
      count,
      percentage: Math.round((count / totalCancelled) * 1000) / 10,
      isPeak: peakCount > 0 && count === peakCount,
    });
  }

  const peakBuckets = buckets.filter(b => b.isPeak);
  const peakMonths = peakBuckets.map(b => b.label);
  const peakPercentage = peakBuckets[0]?.percentage ?? 0;

  return {
    totalCancelled,
    buckets,
    peakMonths,
    peakCount,
    peakPercentage,
  };
}
