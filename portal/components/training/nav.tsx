'use client';

import type { AnchorHTMLAttributes, MouseEvent } from 'react';

/**
 * In-module navigation without a server round trip. Every Training URL renders
 * the same client app, so we update the URL with the History API (which the
 * Next.js router keeps in sync with usePathname/useSearchParams) and let the
 * cached data render the next screen immediately.
 */
export function navigateTraining(href: string, replace = false) {
  if (replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
  document.getElementById('portal-main')?.scrollTo({ top: 0 });
}

export function TrainingLink({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  function handle(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target) return;
    event.preventDefault();
    navigateTraining(href);
  }
  return <a href={href} onClick={handle} {...rest}/>;
}
