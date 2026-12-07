'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, Search, X } from 'lucide-react';
import { GlassNavigation, type GlassItem, type GlassSector } from './GlassNavigation';
import { useNavigationSearch, usePortalNavigate } from './useNavigationSearch';
import { readRecentPages, recordRecentPage } from './commandSearch';
import { RouteProgress, startRouteProgress } from '@/components/glass/RouteProgress';

export interface Crumb { label: string; href?: string }

export interface PaletteRenderProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (href: string) => void;
  recentHrefs: string[];
}

interface GlassShellFrameProps {
  /** Storage scope for the remembered rail state and recent pages (e.g. "owner", "hq"). */
  scope: string;
  sectors: GlassSector[];
  /** Sector holding the current page, as decided by the area's own route rules. */
  currentSector?: string;
  isItemActive: (item: GlassItem) => boolean;
  brandHref: string;
  railLeading?: ReactNode;
  railHeader?: ReactNode;
  footerLabel: string;
  breadcrumbs: Crumb[];
  /** Location / tenant chip shown in the top bar. */
  contextLabel?: string;
  topbarEnd: ReactNode;
  palette: (props: PaletteRenderProps) => ReactNode;
  beforeContent?: ReactNode;
  /** Lets the area react to a navigation it starts (e.g. the owner/franchisor switch). */
  navigateRef?: React.MutableRefObject<((href: string) => void) | null>;
  children: ReactNode;
}

const COLLAPSE_KEY = 'portal-nav-collapsed';
type Pending = { href: string; label?: string };

/**
 * Shared Gold Glass app frame: rail, mobile drawer, top bar, palette hotkey,
 * route progress, instant active state and page-enter transition. Navigation only;
 * every destination keeps its own permissions.
 */
export function GlassShellFrame({
  scope, sectors, currentSector, isItemActive, brandHref, railLeading, railHeader, footerLabel,
  breadcrumbs, contextLabel, topbarEnd, palette, beforeContent, navigateRef, children,
}: GlassShellFrameProps) {
  const pathname = usePathname();
  const navigationSearch = useNavigationSearch();
  const portalNavigate = usePortalNavigate();
  const [askOpen, setAskOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [recentHrefs, setRecentHrefs] = useState<string[]>([]);
  const arrivalRef = useRef<HTMLDivElement>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileDialogRef = useRef<HTMLDivElement>(null);
  const previousPathRef = useRef(pathname);

  // Remember the compact/expanded choice across visits (read after mount to keep hydration stable).
  useEffect(() => {
    try { setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === '1'); } catch { /* storage unavailable */ }
    setRecentHrefs(readRecentPages(scope));
  }, [scope]);
  const toggleCollapsed = () => setCollapsed(value => {
    const next = !value;
    try { window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch { /* storage unavailable */ }
    return next;
  });

  // A page arrived: drop the optimistic highlight, close the drawer, restore focus.
  useEffect(() => {
    setPending(null);
    setMobileOpen(false);
    const destination = `${pathname}${navigationSearch}`;
    if (previousPathRef.current !== destination) {
      previousPathRef.current = destination;
      mobileTriggerRef.current?.focus();
    }
  }, [pathname, navigationSearch]);

  // Safety: never leave a highlight stuck if a navigation is abandoned.
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setPending(null), 12000);
    return () => clearTimeout(timer);
  }, [pending]);

  useEffect(() => {
    if (!mobileOpen) return;
    const dialog = mobileDialogRef.current;
    const getFocusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter(element => element.getClientRects().length > 0);
    getFocusable()?.[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileOpen(false);
        mobileTriggerRef.current?.focus();
      } else if (event.key === 'Tab') {
        const items = getFocusable();
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  // Ctrl/Cmd+K opens the palette from anywhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setMobileOpen(false);
        setAskOpen(open => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Soft arrival when the page changes; the animation leaves no lasting transform.
  useEffect(() => {
    const element = arrivalRef.current;
    if (!element) return;
    element.classList.remove('is-arriving');
    void element.offsetWidth;
    element.classList.add('is-arriving');
  }, [pathname]);

  const actualItem = sectors.flatMap(sector => sector.items).find(item => isItemActive(item));
  useEffect(() => {
    if (actualItem) setRecentHrefs(recordRecentPage(scope, actualItem.href));
  }, [scope, actualItem?.href]); // eslint-disable-line react-hooks/exhaustive-deps

  const matchesPending = (item: GlassItem) => !!pending && item.href === pending.href && (!pending.label || pending.label === item.label);
  const pendingVisible = !!pending && sectors.some(sector => sector.items.some(matchesPending));
  const shownActive = (item: GlassItem) => pendingVisible ? matchesPending(item) : isItemActive(item);
  const shownSector = pendingVisible ? sectors.find(sector => sector.items.some(matchesPending))?.key : currentSector;

  const navigate = (href: string, label?: string) => {
    const next = new URL(href, window.location.origin);
    if (next.pathname !== window.location.pathname || next.search !== window.location.search) {
      startRouteProgress();
      setPending({ href, label });
    }
    portalNavigate(href);
  };
  if (navigateRef) navigateRef.current = href => navigate(href);

  const closeMobile = () => { setMobileOpen(false); mobileTriggerRef.current?.focus(); };

  const navigationPanel = (mobile: boolean) => (
    <GlassNavigation
      sectors={sectors}
      currentSector={shownSector}
      isItemActive={shownActive}
      isItemPending={matchesPending}
      collapsed={mobile ? false : collapsed}
      onToggleCollapsed={toggleCollapsed}
      onExpand={() => { if (collapsed) toggleCollapsed(); }}
      onNavigate={navigate}
      onAsk={() => { setMobileOpen(false); setAskOpen(true); }}
      brandHref={brandHref}
      leading={railLeading}
      header={railHeader}
      footerLabel={footerLabel}
    />
  );

  return (
    <div className="gx-shell flex min-h-[100dvh] h-[100dvh] w-full overflow-hidden">
      <RouteProgress />

      {/* Desktop navigation */}
      <div className="hidden md:flex h-full flex-col flex-shrink-0">
        {navigationPanel(false)}
      </div>

      {/* Mobile navigation drawer */}
      {mobileOpen && (
        <div id="portal-mobile-navigation" ref={mobileDialogRef} className="gx-mobile-nav fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Mobile navigation">
          <div className="gx-mobile-backdrop absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={closeMobile} aria-hidden="true" />
          <div className="gx-mobile-panel relative flex h-full w-[min(92vw,320px)] flex-col">
            <button type="button" onClick={closeMobile} aria-label="Close navigation" className="gx-iconbutton absolute right-4 top-5 z-10">
              <X size={18} />
            </button>
            {navigationPanel(true)}
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        <div className="portal-topbar gx-topbar flex flex-shrink-0 items-center justify-between gap-3 px-4">
          <button
            ref={mobileTriggerRef}
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            aria-expanded={mobileOpen}
            aria-controls="portal-mobile-navigation"
            className="gx-iconbutton md:hidden"
          >
            <Menu size={19} />
          </button>

          <nav aria-label="Breadcrumb" className="gx-breadcrumb min-w-0 flex-1">
            <ol>
              {breadcrumbs.map((crumb, index) => {
                const last = index === breadcrumbs.length - 1;
                return (
                  <li key={`${crumb.label}-${index}`}>
                    {last && index > 0 ? <b>{crumb.label}</b> : crumb.href ? <Link href={crumb.href}>{crumb.label}</Link> : <span>{crumb.label}</span>}
                  </li>
                );
              })}
            </ol>
          </nav>

          {contextLabel && <span className="gx-context hidden md:inline-flex" title={contextLabel}><i aria-hidden="true" />{contextLabel}</span>}

          <button type="button" className="gx-topsearch" onClick={() => setAskOpen(true)} aria-haspopup="dialog" aria-label="Ask or jump (Ctrl or Command K)">
            <Search size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Ask or jump</span>
            <kbd className="hidden sm:inline">⌘ K</kbd>
          </button>

          <div className="flex items-center gap-2">{topbarEnd}</div>
        </div>

        {/* Page content */}
        <main id="portal-main" tabIndex={-1} className="gx-main flex-1 overflow-y-auto min-h-0 scroll-smooth">
          <a className="portal-skip-link" href="#portal-main">Skip to main content</a>
          <div ref={arrivalRef} className="gx-arrival">
            {beforeContent}
            {children}
          </div>
        </main>
      </div>

      {palette({ open: askOpen, onClose: () => setAskOpen(false), onNavigate: href => navigate(href), recentHrefs })}
    </div>
  );
}
