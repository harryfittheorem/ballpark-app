'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { parseReportRangeId, type ReportRangeId } from '@/lib/marketing/metrics';

export function useReportRange() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const rangeId: ReportRangeId = parseReportRangeId(params.get('range')) ?? 'last_7';
  const from = params.get('from');
  const to = params.get('to');

  function setRange(next: { id: ReportRangeId; from?: string | null; to?: string | null }) {
    const query = new URLSearchParams(params.toString());
    query.set('range', next.id);
    if (next.id === 'custom' && next.from && next.to) {
      query.set('from', next.from);
      query.set('to', next.to);
    } else {
      query.delete('from');
      query.delete('to');
    }
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }

  return { rangeId, from, to, setRange };
}
