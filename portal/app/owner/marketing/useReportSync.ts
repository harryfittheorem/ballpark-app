'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { ReportSync } from '@/lib/marketing/types';

/** Poll OUR saved-report endpoints only while an import is outstanding.
 * Polls never contain refresh=1 and never call Facebook. Stop on unmount,
 * account change, completion, failure, or hidden tab. */
export function useReportSync(locationId: string) {
  const pending = useRef(new Map<string, { url: string; apply: (value: never) => void }>());
  useEffect(() => {
    pending.current.clear();
    const controller = new AbortController();
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        for (const [key, item] of pending.current) {
          try {
            const response = await fetch(item.url, { signal: controller.signal });
            if (!response.ok || controller.signal.aborted) continue;
            const body = await response.json() as { sync?: ReportSync };
            if (controller.signal.aborted || pending.current.get(key) !== item) continue;
            if (!body.sync || ['ready', 'error'].includes(body.sync.state)) pending.current.delete(key);
            item.apply(body as never);
          } catch { /* Keep existing results; the next database poll can retry. */ }
        }
      } finally { busy = false; }
    }, 10_000);
    return () => { clearInterval(timer); controller.abort(); pending.current.clear(); };
  }, [locationId]);
  return useCallback(<T extends { sync?: ReportSync }>(key: string, url: string, body: T, apply: (value: T) => void) => {
    if (!body.sync || ['ready', 'error'].includes(body.sync.state)) {
      pending.current.delete(key);
      return;
    }
    const parsed = new URL(url, window.location.origin);
    parsed.searchParams.delete('refresh');
    pending.current.set(key, { url: `${parsed.pathname}${parsed.search}`, apply: apply as (value: never) => void });
  }, []);
}
