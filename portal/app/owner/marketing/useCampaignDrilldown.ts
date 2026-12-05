'use client';

import { useEffect, useRef, useState } from 'react';
import type { MarketingMetaResponse } from '@/lib/marketing/types';

interface DrillState {
  url: string | null;
  report: MarketingMetaResponse | null;
  loading: boolean;
  error: string | null;
}

/** Each drill owns its request/poll lifetime. Read saved reports only; never
 * treat the first empty import response as a completed, empty report. */
export function useCampaignDrilldown(url: string | null, refresh: number) {
  const [state, setState] = useState<DrillState>({
    url: null, report: null, loading: false, error: null,
  });
  const [attempt, setAttempt] = useState(0);
  const previousRefresh = useRef(refresh);
  useEffect(() => {
    const force = previousRefresh.current !== refresh;
    previousRefresh.current = refresh;
    if (!url) return;
    const controller = new AbortController();
    let timer: number | undefined;
    setState((previous) => ({
      url, report: previous.url === url ? previous.report : null, loading: true, error: null,
    }));
    async function read(first = false) {
      try {
        const requestUrl = new URL(url!, window.location.origin);
        if (first && force) requestUrl.searchParams.set('refresh', '1');
        const response = await fetch(`${requestUrl.pathname}${requestUrl.search}`, { signal: controller.signal });
        const body = await response.json() as MarketingMetaResponse & { error?: string };
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(body.error || 'Campaign details could not be loaded.');
        if (!Array.isArray(body.entities)) throw new Error('Campaign details returned an invalid report.');
        setState({ url, report: body, loading: false, error: null });
        if (body.sync?.state === 'importing' || body.sync?.state === 'refreshing') {
          timer = window.setTimeout(() => { void read(); }, 10_000);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          url, report: previous.url === url ? previous.report : null, loading: false,
          error: cause instanceof Error ? cause.message : 'Campaign details could not be loaded.',
        }));
      }
    }
    void read(true);
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [url, refresh, attempt]);

  // Hide the previous parent's rows immediately, before the effect runs.
  const current = state.url === url ? state : { url, report: null, loading: Boolean(url), error: null };
  const sync = current.report?.sync;
  const error = current.error ?? (sync?.state === 'error'
    ? sync.message || 'Facebook details are delayed. An automatic retry is scheduled.' : null);
  const importing = Boolean(url && !error && (current.loading && !current.report
    || sync?.state === 'importing' && !sync.last_success_at));
  return {
    ...current, error, importing,
    refreshing: sync?.state === 'refreshing',
    retry: () => setAttempt((value) => value + 1),
  };
}
