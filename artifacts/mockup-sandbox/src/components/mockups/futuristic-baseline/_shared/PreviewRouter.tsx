'use client';
import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode, AnchorHTMLAttributes } from 'react';

type RouterValue = { pathname: string; push: (path: string) => void; back: () => void; refresh: () => void };
const RouterContext = createContext<RouterValue | null>(null);

export function PreviewRouter({ children, initialPath = '/owner/members' }: { children: ReactNode; initialPath?: string }) {
  const [pathname, setPathname] = useState(initialPath);
  const [history, setHistory] = useState<string[]>([]);
  const value = useMemo(() => ({
    pathname,
    refresh: () => undefined,
    push: (path: string) => {
      setHistory((current) => [...current, pathname]);
      setPathname(path);
    },
    back: () => setHistory((current) => {
      if (!current.length) { setPathname('/owner/members'); return current; }
      const next = [...current];
      setPathname(next.pop() || '/owner/members');
      return next;
    }),
  }), [pathname]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function usePathname() { return useContext(RouterContext)?.pathname ?? '/owner/members'; }
export function useRouter() {
  const router = useContext(RouterContext);
  return router ?? { push: (_path: string) => undefined, back: () => undefined, refresh: () => undefined };
}
export function Link({ href, children, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const router = useContext(RouterContext);
  return <a {...props} href={href} onClick={(event) => {
    onClick?.(event);
    if (!event.defaultPrevented && router && href.startsWith('/')) {
      event.preventDefault();
      router.push(href);
    }
  }}>{children}</a>;
}
