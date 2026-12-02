'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useNavigationSearch } from '@/components/navigation/useNavigationSearch';

export const PROGRESS_START_EVENT = 'portal-progress-start';

/** Signal the top progress bar that a navigation has begun. */
export function startRouteProgress() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PROGRESS_START_EVENT));
}

/**
 * Thin gold progress thread shown while moving between portal pages.
 * Purely visual: starts on internal link clicks or explicit navigation, ends when the URL changes.
 */
export function RouteProgress() {
  const pathname = usePathname();
  const search = useNavigationSearch();
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const safety = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const begin = () => {
      if (settle.current) clearTimeout(settle.current);
      if (safety.current) clearTimeout(safety.current);
      setState('running');
      safety.current = setTimeout(() => setState('idle'), 12000);
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      begin();
    };
    window.addEventListener(PROGRESS_START_EVENT, begin);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener(PROGRESS_START_EVENT, begin);
      document.removeEventListener('click', onClick);
      if (safety.current) clearTimeout(safety.current);
      if (settle.current) clearTimeout(settle.current);
    };
  }, []);

  const running = useRef(false);
  running.current = state === 'running';
  useEffect(() => {
    if (!running.current) return;
    if (safety.current) clearTimeout(safety.current);
    setState('done');
    settle.current = setTimeout(() => setState('idle'), 420);
  }, [pathname, search]);

  return <div className="gx-progress" data-state={state} aria-hidden="true"><span /></div>;
}
