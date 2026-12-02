'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  LayoutDashboard, Users, Calendar, TrendingDown, TrendingUp, Sparkles,
  MessageSquare, BookOpen, Menu, X, LogOut, ClipboardCheck, Search,
  Home, UserRound, Megaphone, BarChart3, ClipboardList, Settings, ShieldCheck, Network, Wrench, Rocket,
} from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { PortalFollowupNavigation } from './navigation/PortalSectionNavigation';
import { useNavigationSearch, usePortalNavigate } from './navigation/useNavigationSearch';
import { legacyPortalNavigation } from './navigation/legacyPortalNavigation';
import { activeDestination, portalDestinations, portalSections } from './navigation/portalNavigation';
import { GlassNavigation, type GlassItem, type GlassSector } from './navigation/GlassNavigation';
import { AskOrJump, type JumpDestination } from './navigation/AskOrJump';
import { RouteProgress, startRouteProgress } from './glass/RouteProgress';

const SECTOR_ICONS: Record<string, React.ElementType> = {
  Home, Leads: UserRound, Members: Users, Marketing: Megaphone, Reports: BarChart3, Operations: ClipboardList, Settings,
  Network, Analytics: TrendingUp, Revenue: BarChart3, Retention: ShieldCheck, Growth: Rocket, Config: Wrench,
};

interface NavItem {
  label: string;
  href: string;
  icon: React.ElementType;
  badge?: number;
}

interface NavSection {
  label?: string;
  items: NavItem[];
}

const COACH_BASE_NAV: NavSection = {
  items: [
    { label: 'Inbox', href: '/coach/inbox', icon: MessageSquare },
    { label: 'My Sessions', href: '/coach/sessions', icon: ClipboardCheck },
    { label: 'Assignments', href: '/coach/assignments', icon: BookOpen },
  ],
};

const COACH_STAFF_EXTRA: NavSection = {
  label: 'Operations',
  items: [
    { label: 'Schedule',    href: '/coach/schedule',    icon: Calendar },
    { label: 'Check-In',   href: '/coach/check-in',    icon: ClipboardCheck },
    { label: 'Families',   href: '/coach/families',    icon: Users },
    { label: 'Redemptions', href: '/coach/redemptions', icon: Sparkles },
    { label: 'Training Playbook', href: '/training', icon: BookOpen },
  ],
};

const SECTION_KEY_MAP: Record<string, string> = {
  schedule: '/coach/schedule',
  checkin: '/coach/check-in',
  families: '/coach/families',
  redemptions: '/coach/redemptions',
  playbook: '/training',
};

function buildCoachNav(isStaff: boolean, accessConfig?: { instructor?: string[]; staff?: string[] } | null): NavSection[] {
  const preset = isStaff ? 'staff' : 'instructor';
  const allowedKeys = accessConfig?.[preset];

  if (!allowedKeys) {
    // No config: use defaults.
    return isStaff ? [COACH_BASE_NAV, COACH_STAFF_EXTRA] : [COACH_BASE_NAV, { label: 'Operations', items: [{ label: 'Training Playbook', href: '/training', icon: BookOpen }] }];
  }

  const allowedHrefs = new Set(allowedKeys.map(k => SECTION_KEY_MAP[k]).filter(Boolean));

  // Filter staff extra items to those in allowedHrefs.
  const filteredExtra: NavItem[] = COACH_STAFF_EXTRA.items.filter(item => allowedHrefs.has(item.href));
  if (filteredExtra.length === 0) {
    return [COACH_BASE_NAV];
  }
  return [COACH_BASE_NAV, { label: 'Operations', items: filteredExtra }];
}

const FRANCHISOR_NAV: NavSection[] = [
  {
    label: 'Network',
    items: [
      { label: 'Overview', href: '/owner/franchisor', icon: LayoutDashboard },
    ],
  },
  {
    label: 'Analytics',
    items: [
      { label: 'Retention', href: '/owner/retention', icon: TrendingUp },
      { label: 'Churn Analysis', href: '/owner/churn-analysis', icon: TrendingDown },
    ],
  },
];

function isActive(pathname: string, href: string): boolean {
  if (href === '/owner') return pathname === '/owner';
  if (href === '/owner/members' && pathname.startsWith('/owner/players/')) return true;
  if (href === '/owner/franchisor') return pathname === '/owner/franchisor';
  return pathname === href || pathname.startsWith(`${href}/`);
}

interface PortalShellProps {
  children: ReactNode;
  role: 'coach' | 'admin' | 'owner';
  email?: string | null;
  userName?: string;
  locationName?: string;
  isStaff?: boolean;
  paymentPausedCount?: number;
  /** Server-controlled navigation selection only; never changes page permissions. */
  enableGroupedNavigation?: boolean;
  /** Staff access config from tenant settings — applied when role === 'coach' */
  staffAccessConfig?: { instructor?: string[]; staff?: string[] } | null;
}

export function PortalShell({
  children,
  role,
  email,
  userName,
  locationName,
  isStaff = false,
  paymentPausedCount = 0,
  enableGroupedNavigation = false,
  staffAccessConfig,
}: PortalShellProps) {
  const pathname = usePathname();
  const navigationSearch = useNavigationSearch();
  const portalNavigate = usePortalNavigate();
  const [askOpen, setAskOpen] = useState(false);
  const arrivalRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileDialogRef = useRef<HTMLDivElement>(null);
  const previousPathRef = useRef(pathname);
  const [ownerSubRole, setOwnerSubRole] = useState<'owner' | 'franchisor'>(
    pathname?.startsWith('/owner/franchisor') ? 'franchisor' : 'owner',
  );

  useEffect(() => {
    setMobileOpen(false);
    const destination = `${pathname}${navigationSearch}`;
    if (previousPathRef.current !== destination) {
      previousPathRef.current = destination;
      mobileTriggerRef.current?.focus();
    }
  }, [pathname, navigationSearch]);

  useEffect(() => {
    if (!mobileOpen) return;
    setCollapsed(false);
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
        const items = Array.from(getFocusable() ?? []);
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

  // Ctrl/Cmd+K opens Ask or jump from anywhere in the portal.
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

  // Keep each role's established sidebar intact when the rollout flag is off.
  const sections = role === 'coach' ? buildCoachNav(isStaff, staffAccessConfig)
    : role === 'owner' && ownerSubRole === 'franchisor' ? FRANCHISOR_NAV
    : legacyPortalNavigation(role, paymentPausedCount);

  const homeHref =
    role === 'coach' ? '/coach/inbox' : role === 'admin' ? '/admin' : '/owner';
  const groupedNavigation = enableGroupedNavigation && role !== 'coach';

  const displayName = userName ?? email ?? (role === 'owner' ? 'Owner' : role === 'coach' ? 'Coach' : 'Admin');
  const initial = displayName.charAt(0).toUpperCase();

  // Gold Glass navigation: the same destinations as before, grouped into rail sectors.
  const groupedItems = groupedNavigation ? portalDestinations(role as 'owner' | 'admin') : [];
  const currentDestination = groupedNavigation ? activeDestination(groupedItems, pathname ?? '', navigationSearch) : undefined;
  const sectors: GlassSector[] = groupedNavigation
    ? portalSections.map(section => {
      const pages = groupedItems.filter(item => item.section === section);
      const shown = role === 'owner' ? pages : pages.filter(item => !item.group || item.group === item.label || item.group === 'Automations');
      return {
        key: section,
        label: section,
        icon: SECTOR_ICONS[section],
        items: shown.map(item => ({
          label: item.label, href: item.href, group: item.group, staging: item.staging,
          badge: item.label === 'Payment Follow-up' ? paymentPausedCount : undefined,
        })),
      };
    }).filter(sector => sector.items.length > 0)
    : sections.map((section, index) => ({
      key: `${section.label ?? 'Workspace'}-${index}`,
      label: section.label ?? (role === 'coach' ? 'Coaching' : 'Workspace'),
      icon: SECTOR_ICONS[section.label ?? ''] ?? section.items[0]?.icon ?? LayoutDashboard,
      items: section.items.map(item => ({ label: item.label, href: item.href, badge: item.badge })),
    }));

  const isItemActive = (item: GlassItem) => {
    if (groupedNavigation) {
      if (!currentDestination) return false;
      if (currentDestination.href === item.href && currentDestination.label === item.label) return true;
      return !!item.group && item.group === currentDestination.group && item.group !== 'Automations';
    }
    return isActive(pathname ?? '', item.href);
  };
  const currentSector = groupedNavigation
    ? currentDestination?.section
    : sectors.find(sector => sector.items.some(item => isActive(pathname ?? '', item.href)))?.key;
  const allItems = sectors.flatMap(sector => sector.items.map(item => ({ item, sector })));
  // Breadcrumb: prefer the exact page over a sibling in the same sidebar group.
  const currentItem = (groupedNavigation && currentDestination
    ? allItems.find(({ item }) => item.href === currentDestination.href && item.label === currentDestination.label)
    : undefined) ?? allItems.find(({ item }) => isItemActive(item));

  const jumpDestinations: JumpDestination[] = sectors.flatMap(sector => sector.items.map(item => ({ label: item.label, href: item.href, section: sector.label })));

  const navigate = (href: string) => {
    const next = new URL(href, window.location.origin);
    if (next.pathname !== window.location.pathname || next.search !== window.location.search) startRouteProgress();
    portalNavigate(href);
  };

  const roleSwitcher = role === 'owner' ? (
    <div className="gx-role-switch" role="group" aria-label="Portal view">
      {(['owner', 'franchisor'] as const).map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={ownerSubRole === r}
          onClick={() => {
            setOwnerSubRole(r);
            navigate(r === 'franchisor' ? '/owner/franchisor' : '/owner');
          }}
          className={ownerSubRole === r ? 'is-active' : ''}
        >
          {r === 'owner' ? 'Owner' : 'Franchisor'}
        </button>
      ))}
    </div>
  ) : (
    <div className="gx-role-badge">{role}</div>
  );

  const navigationPanel = (mobile: boolean) => (
    <GlassNavigation
      sectors={sectors}
      currentSector={currentSector}
      isItemActive={isItemActive}
      collapsed={mobile ? false : collapsed}
      onToggleCollapsed={() => setCollapsed(value => !value)}
      onExpand={() => setCollapsed(false)}
      onNavigate={navigate}
      onAsk={() => { setMobileOpen(false); setAskOpen(true); }}
      brandHref={homeHref}
      header={roleSwitcher}
      footerLabel={locationName ? locationName.toUpperCase() : `${role.toUpperCase()} PORTAL`}
    />
  );

  return (
    <div className="gx-shell flex min-h-[100dvh] h-[100dvh] w-full overflow-hidden">
      <RouteProgress />

      {/* Desktop navigation */}
      <div className="hidden md:flex h-full flex-col flex-shrink-0">
        {navigationPanel(false)}
      </div>

      {/* Mobile navigation overlay */}
      {mobileOpen && (
        <div id="portal-mobile-navigation" ref={mobileDialogRef} className="gx-mobile-nav fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Mobile navigation">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => { setMobileOpen(false); mobileTriggerRef.current?.focus(); }}
            aria-hidden="true"
          />
          <div className="relative flex h-full w-[min(92vw,320px)] flex-col">
            <button type="button" onClick={() => { setMobileOpen(false); mobileTriggerRef.current?.focus(); }} aria-label="Close navigation" className="gx-iconbutton absolute right-4 top-5 z-10">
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
              <li><Link href={homeHref}>{role === 'owner' ? (ownerSubRole === 'franchisor' ? 'Franchisor' : 'Owner') : role === 'coach' ? 'Coach' : 'Admin'}</Link></li>
              {currentItem && currentItem.sector.label !== currentItem.item.label && <li aria-hidden={false}><span>{currentItem.sector.label}</span></li>}
              {currentItem && <li><b>{currentItem.item.label}</b></li>}
            </ol>
          </nav>

          <button type="button" className="gx-topsearch" onClick={() => setAskOpen(true)} aria-haspopup="dialog" aria-label="Ask or jump (Ctrl or Command K)">
            <Search size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Ask or jump</span>
            <kbd className="hidden sm:inline">⌘ K</kbd>
          </button>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="gx-avatar hidden sm:grid" aria-hidden="true">{initial}</div>
              <div className="hidden lg:block text-right leading-tight">
                {locationName && <div className="text-[10px] text-text-light truncate max-w-[160px]">{locationName}</div>}
                {email && <div className="text-[11px] text-text-light/80 truncate max-w-[160px]">{email}</div>}
              </div>
            </div>
            <form action={signOut}>
              <button type="submit" className="gx-signout">
                <LogOut size={12} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          </div>
        </div>

        {/* Page content */}
        <main id="portal-main" tabIndex={-1} className="gx-main flex-1 overflow-y-auto min-h-0 scroll-smooth">
          <a className="portal-skip-link" href="#portal-main">Skip to main content</a>
          <div ref={arrivalRef} className="gx-arrival">
            {groupedNavigation && <PortalFollowupNavigation role={role as 'owner' | 'admin'} />}
            {children}
          </div>
        </main>
      </div>

      <AskOrJump
        open={askOpen}
        onClose={() => setAskOpen(false)}
        role={role}
        destinations={jumpDestinations}
        features={groupedNavigation
          ? groupedItems.map(item => ({ label: item.label, href: item.href, section: item.section, group: item.group, staging: item.staging }))
          : jumpDestinations}
        paymentPausedCount={paymentPausedCount}
        onNavigate={navigate}
      />
    </div>
  );
}
