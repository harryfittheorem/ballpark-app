'use client';

import { useNavigationSearch } from '@/components/navigation/useNavigationSearch';
import { parseReportRangeId, type ReportRangeId } from '@/lib/marketing/metrics';

export function useReportRange() {
  const search = useNavigationSearch();
  const params = new URLSearchParams(search);
  const rangeId: ReportRangeId = parseReportRangeId(params.get('range')) ?? 'last_7';
  const from = params.get('from');
  const to = params.get('to');

  function setRange(next: { id: ReportRangeId; from?: string | null; to?: string | null }) {
    // Use the live URL, not a potentially stale Next router snapshot. The
    // surrounding portal changes tabs with lightweight history navigation.
    const query = new URLSearchParams(window.location.search);
    query.set('range', next.id);
    if (next.id === 'custom') {
      if (next.from) query.set('from', next.from);
      else query.delete('from');
      if (next.to) query.set('to', next.to);
      else query.delete('to');
    } else {
      query.delete('from');
      query.delete('to');
    }
    // Presets slice saved daily rows locally; no server navigation or new
    // provider request is needed just to change the selected dates.
    window.history.replaceState(window.history.state, '',
      `${window.location.pathname}?${query.toString()}${window.location.hash}`);
    window.dispatchEvent(new Event('portal-navigation'));
  }

  return { rangeId, from, to, setRange };
}
