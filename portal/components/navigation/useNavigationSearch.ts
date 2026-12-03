'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/** React to both Next navigation and lightweight, same-workspace history changes. */
export function useNavigationSearch() {
  const pathname = usePathname();
  const nextSearch = useSearchParams().toString();
  const [search, setSearch] = useState(nextSearch ? `?${nextSearch}` : '');
  useEffect(() => {
    const sync = () => setSearch(window.location.search);
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('portal-navigation', sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('portal-navigation', sync); };
  }, [pathname, nextSearch]);
  return search;
}

export function usePortalNavigate() {
  const router = useRouter();
  return (href: string) => {
    const next = new URL(href, window.location.origin);
    if (next.pathname === window.location.pathname) {
      window.history.pushState(null, '', next.pathname + next.search);
      window.dispatchEvent(new Event('portal-navigation'));
    } else router.push(href);
  };
}
