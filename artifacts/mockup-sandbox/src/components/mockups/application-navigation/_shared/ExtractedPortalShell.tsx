'use client';

import { useState, useEffect, useRef } from 'react';
import { Link, usePathname, useRouter } from './PreviewRouter';
import type { ReactNode } from 'react';
import { FEATURES } from './featureCatalog';
import {
  LayoutDashboard, Users, Calendar, CreditCard, TrendingDown, TrendingUp,
  UserCog, Sparkles, AlertCircle, Clock, AlertTriangle, BarChart3,
  MessageSquare, BookOpen, Video, Settings, ChevronLeft, ChevronRight,
  Menu, X, LogOut, ClipboardCheck, ClipboardList, Tag, XCircle, Battery,
  Megaphone, Activity, Search,
} from 'lucide-react';

type PreviewProps = {
  groupedNavigation?: boolean;
  previewLabel?: boolean;
  previewRole?: 'owner' | 'manager';
  onOpenCatalog?: () => void;
  onRoleChange?: (role: 'owner' | 'manager') => void;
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

const ADMIN_NAV: NavSection[] = [
  { label: 'Operations', items: [{ label: 'Training Playbook', href: '/training', icon: BookOpen }] },
  {
    items: [
      { label: 'Check-In', href: '/admin/check-in', icon: ClipboardCheck },
      { label: 'Marketing', href: '/admin/marketing', icon: Megaphone },
      { label: 'Schedule', href: '/admin/schedule', icon: Calendar },
      { label: 'Redemptions', href: '/admin/redemptions', icon: Sparkles },
      { label: 'Training Videos', href: '/admin/training-videos', icon: Video },
      { label: 'Messages', href: '/admin/messages', icon: MessageSquare },
      { label: 'Staff CRM', href: '/admin/crm', icon: MessageSquare },
      { label: 'Promo Codes', href: '/admin/promo-codes', icon: Tag },
      { label: 'Settings', href: '/admin/settings', icon: Settings },
    ],
  },
];

const OWNER_NAV: NavSection[] = [
  {
    label: 'Operations',
    items: [
      { label: 'Dashboard', href: '/owner', icon: LayoutDashboard },
      { label: 'Today',     href: '/owner/dashboard',  icon: LayoutDashboard },
      { label: 'Members',   href: '/owner/members',    icon: Users },
      { label: 'Staff CRM', href: '/owner/crm',        icon: MessageSquare },
      { label: 'Schedule',  href: '/owner/schedule',   icon: Calendar },
      { label: 'Check-In',  href: '/admin/check-in',   icon: ClipboardCheck },
      { label: 'Coaches',   href: '/owner/coaches',    icon: UserCog },
      { label: 'Training Playbook',  href: '/training', icon: BookOpen },
    ],
  },
  {
    label: 'Revenue',
    items: [
      { label: 'Billing', href: '/owner/billing', icon: CreditCard },
      { label: 'Failed Payments', href: '/owner/failed-payments', icon: AlertCircle },
      { label: 'Revenue Reports', href: '/owner/revenue-reports', icon: BarChart3 },
      { label: 'Coach Hours', href: '/owner/coach-hours', icon: ClipboardList },
    ],
  },
  {
    label: 'Retention',
    items: [
      { label: 'Retention', href: '/owner/retention', icon: TrendingUp },
      { label: 'Missing in Action', href: '/owner/missing-in-action', icon: Clock },
      { label: 'At-Risk', href: '/owner/at-risk', icon: AlertTriangle },
      { label: 'Churn Analysis', href: '/owner/churn-analysis', icon: TrendingDown },
      { label: 'Cancellations', href: '/owner/cancellations', icon: XCircle },
      { label: 'Expiring Packs', href: '/owner/expiring-packs', icon: Clock },
      { label: 'Low Balance Packs', href: '/owner/low-balance-packs', icon: Battery },
    ],
  },
  {
    label: 'Growth',
    items: [
      { label: 'Marketing', href: '/owner/marketing', icon: Megaphone },
      { label: 'Engagement', href: '/owner/engagement', icon: Activity },
    ],
  },
  {
    label: 'Config',
    items: [
      { label: 'Points & Rewards', href: '/owner/points-rewards', icon: Sparkles },
      { label: 'Payments', href: '/owner/payments', icon: CreditCard },
      { label: 'Settings', href: '/owner/settings', icon: Settings },
    ],
  },
];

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
  staffAccessConfig,
  groupedNavigation = false,
  previewLabel = false,
  previewRole = 'owner',
  onOpenCatalog,
  onRoleChange,
}: PortalShellProps & PreviewProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileDialogRef = useRef<HTMLDivElement>(null);
  const previousPathRef = useRef(pathname);
  const [ownerSubRole, setOwnerSubRole] = useState<'owner' | 'franchisor'>(
    pathname?.startsWith('/owner/franchisor') ? 'franchisor' : 'owner',
  );
  const [activeGroup, setActiveGroup] = useState('Members');

  useEffect(() => {
    if (!groupedNavigation) return;
    const match = FEATURES.find(item => item.href === pathname);
    if (match) setActiveGroup(match.group);
  }, [pathname, groupedNavigation]);

  useEffect(() => {
    setMobileOpen(false);
    if (previousPathRef.current !== pathname) {
      previousPathRef.current = pathname;
      mobileTriggerRef.current?.focus();
    }
  }, [pathname]);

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

  const baseOwnerNav: NavSection[] = role === 'owner' ? OWNER_NAV.map(section => ({
    ...section,
    items: section.items.map(item => {
      if (item.href === '/owner/failed-payments' && paymentPausedCount > 0) {
        return { ...item, badge: paymentPausedCount };
      }
      return item;
    }),
  })) : OWNER_NAV;

  const sections =
    role === 'owner'
      ? ownerSubRole === 'franchisor'
        ? FRANCHISOR_NAV
        : baseOwnerNav
      : role === 'coach'
        ? buildCoachNav(isStaff, staffAccessConfig)
        : ADMIN_NAV;

  const allOwnerItems = OWNER_NAV.flatMap((section) => section.items);
  const managerItems = ADMIN_NAV.flatMap((section) => section.items);
  const groupedLabels = ['Home', 'Members', 'Leads', 'Marketing', 'Reports', 'Operations', 'Settings'];
  const groupedItems: Record<string, NavItem[]> = {
    Home: allOwnerItems.filter((item) => ['Dashboard', 'Today'].includes(item.label)),
    Members: allOwnerItems.filter((item) => ['Members', 'Billing', 'Failed Payments', 'Missing in Action', 'At-Risk', 'Cancellations', 'Expiring Packs', 'Low Balance Packs'].includes(item.label)),
    Leads: [
      { label: 'Staff CRM', href: '/owner/crm', icon: MessageSquare },
      ...FEATURES.filter(item => item.staging).map(item => ({label: item.label, href: item.href, icon: item.label.includes('Calendar') ? Calendar : MessageSquare})),
    ],
    Marketing: [
      ...allOwnerItems.filter((item) => item.label === 'Marketing'),
      ...FEATURES.filter(item => item.href.startsWith('/owner/marketing?')).map(item => ({label: item.label, href: item.href, icon: Megaphone})),
    ],
    Reports: [
      ...allOwnerItems.filter((item) => ['Revenue Reports', 'Coach Hours', 'Retention', 'Churn Analysis', 'Engagement'].includes(item.label)),
      { label: 'Marketing Performance', href: '/owner/marketing?tab=ads-manager', icon: BarChart3 },
      { label: 'Lead Reports · staging', href: '/crm-staging?view=reports', icon: BarChart3 },
    ],
    Operations: allOwnerItems.filter((item) => ['Schedule', 'Check-In', 'Training Playbook', 'Coaches'].includes(item.label)),
    Settings: allOwnerItems.filter((item) => ['Points & Rewards', 'Payments', 'Settings'].includes(item.label)),
  };
  const managerCategory: Record<string, string[]> = {
    Home: [], Members: [], Leads: ['Staff CRM'], Marketing: ['Marketing'],
    Reports: [], Operations: ['Training Playbook', 'Check-In', 'Schedule', 'Redemptions', 'Training Videos', 'Messages'],
    Settings: ['Promo Codes', 'Settings'],
  };
  const visibleSections: NavSection[] = groupedNavigation
    ? [{ label: previewRole === 'owner' ? activeGroup : `${activeGroup} · manager menu`, items:
      previewRole === 'owner'
        ? (groupedItems[activeGroup] ?? [])
        : [
          ...managerItems.filter((item) => (managerCategory[activeGroup] ?? []).includes(item.label)),
          ...(activeGroup === 'Leads' ? groupedItems.Leads.filter(item => item.href.startsWith('/crm-staging')) : []),
          ...(activeGroup === 'Marketing' ? groupedItems.Marketing.filter(item => item.href.includes('?')).map(item => ({...item, href:item.href.replace('/owner/', '/admin/')})) : []),
          ...(activeGroup === 'Reports' ? [{label:'Marketing Performance',href:'/admin/marketing?tab=ads-manager',icon:BarChart3}] : []),
        ] }]
    : sections;

  const homeHref =
    role === 'coach' ? '/coach/inbox' : role === 'admin' ? '/admin' : '/owner';

  const displayName = userName ?? email ?? (role === 'owner' ? 'Owner' : role === 'coach' ? 'Coach' : 'Admin');
  const initial = displayName.charAt(0).toUpperCase();

  const SidebarContent = (
    <div
      className={[
        'flex h-full flex-col bg-darker border-r border-border-gold transition-[width] duration-200 overflow-hidden',
        collapsed ? 'w-[68px]' : 'w-[250px]',
      ].join(' ')}
    >
      {/* Logo */}
      <div
        className={[
          'flex items-center border-b border-border-gold flex-shrink-0',
          collapsed ? 'justify-center px-3 py-4' : 'gap-2.5 px-4 py-5',
        ].join(' ')}
      >
        <Link href={homeHref} aria-label="Clubhouse by Infinite Hitting home" className="flex items-center gap-2.5 group">
          <span className="inline-block h-2.5 w-2.5 flex-shrink-0 rounded-full bg-gold shadow-[0_0_12px_rgba(241,229,173,0.7)] transition-transform group-hover:scale-110" />
          {!collapsed && (
            <span className="font-display text-xl font-semibold uppercase tracking-[0.18em] text-cream-light whitespace-nowrap">
              <span className="block text-[15px] leading-tight tracking-[0.12em]">Clubhouse</span>
              <span className="block text-[9px] leading-tight tracking-[0.14em] text-gold">BY INFINITE HITTING</span>
            </span>
          )}
        </Link>
      </div>

      {/* Role badge + owner role switcher */}
      {!collapsed && (
        <div className="px-3 pt-3 pb-2 flex-shrink-0 space-y-2">
          <span className="inline-flex rounded-full border border-border-gold-strong bg-darkest px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-gold">
            {role === 'owner' ? ownerSubRole : role}
          </span>
          {role === 'owner' && (
            <div className="flex gap-1 rounded-lg border border-border-gold bg-darkest p-1">
              {(['owner', 'franchisor'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setOwnerSubRole(r);
                    router.push(r === 'franchisor' ? '/owner/franchisor' : '/owner');
                  }}
                  className={[
                    'flex-1 rounded-md px-2 py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] transition-all',
                    ownerSubRole === r
                      ? 'bg-darker text-gold'
                      : 'text-text-light hover:text-cream-light',
                  ].join(' ')}
                >
                  {r === 'owner' ? 'Owner' : 'Franchisor'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Nav */}
      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto overflow-x-hidden py-2 min-h-0">
        {groupedNavigation && !collapsed && (
          <div className="px-3 pb-2">
            <div className="mb-1 px-2 text-[9px] font-bold uppercase tracking-[0.15em] text-text-light">Workspace</div>
            <div className="grid grid-cols-2 gap-1">
              {groupedLabels.map((label) => (
                <button key={label} type="button" onClick={() => setActiveGroup(label)} aria-pressed={activeGroup === label}
                  className={`rounded-md border px-2 py-2 text-left text-[11px] font-semibold transition-colors ${activeGroup === label ? 'border-gold/40 bg-gold/10 text-gold' : 'border-transparent text-text-light hover:bg-darkest/60 hover:text-cream-light'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {visibleSections.map((section, si) => (
          <div key={si} className="mb-4">
            {section.label && !collapsed && (
              <div className="px-5 pb-1.5 text-[9px] font-bold uppercase tracking-[0.15em] text-text-light">
                {section.label}
              </div>
            )}
            {section.items.map((item) => {
              const active = isActive(pathname ?? '', item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={[
                    'portal-nav-link flex items-center gap-2.5 border-l-[3px] py-2.5 transition-all',
                    collapsed ? 'justify-center px-[22px]' : 'px-5',
                    active
                      ? 'border-gold bg-gold/10 text-gold'
                      : 'border-transparent text-text-light hover:bg-darkest/60 hover:text-cream-light',
                  ].join(' ')}
                >
                  <item.icon size={16} strokeWidth={2.2} className="flex-shrink-0" />
                  {!collapsed && (
                    <>
                      <span
                        className={[
                          'text-[13px] whitespace-nowrap flex-1',
                          active ? 'font-bold' : 'font-medium',
                        ].join(' ')}
                      >
                        {item.label}
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] rounded-full text-[9px] font-bold text-white px-1" style={{ background: '#e74c3c' }}>
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      )}
                    </>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
        {groupedNavigation && !collapsed && (
          <div className="px-3 pb-3">
            {activeGroup === 'Leads' && <p className="px-2 pb-2 text-[10px] leading-relaxed text-text-light">Lead CRM tools are in staging. Member Session Schedule is separate.</p>}
            {!visibleSections[0]?.items.length && <p className="px-2 pb-2 text-[10px] leading-relaxed text-text-light">{previewRole === 'manager' ? 'No additional manager destinations in this section.' : 'See every retained destination in All features.'}</p>}
            <button type="button" onClick={onOpenCatalog} className="portal-nav-link flex w-full items-center gap-2.5 border-l-[3px] border-transparent px-5 py-2.5 text-left text-[13px] font-medium text-text-light hover:bg-darkest/60 hover:text-cream-light">
              <Search size={16} /><span>All features</span>
            </button>
          </div>
        )}
      </nav>

      {/* Collapse toggle (desktop only) */}
      <button
        type="button"
        aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
        onClick={() => setCollapsed((c) => !c)}
        className="hidden md:flex items-center justify-center gap-1.5 border-t border-border-gold px-3 py-3 text-[11px] text-text-light hover:text-cream-light transition-colors flex-shrink-0"
      >
        {collapsed ? (
          <ChevronRight size={14} />
        ) : (
          <>
            <ChevronLeft size={14} />
            <span>Collapse</span>
          </>
        )}
      </button>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] h-[100dvh] w-full overflow-hidden bg-darkest">
      {/* Desktop sidebar */}
      <div className="hidden md:flex h-full flex-col flex-shrink-0">
        {SidebarContent}
      </div>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div id="portal-mobile-navigation" ref={mobileDialogRef} className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Mobile navigation">
          <div
            className="absolute inset-0 bg-black/60"
            onClick={() => { setMobileOpen(false); mobileTriggerRef.current?.focus(); }}
            aria-hidden="true"
          />
          <div className="relative flex h-full w-[min(86vw,280px)] flex-col">
            <button type="button" onClick={() => { setMobileOpen(false); mobileTriggerRef.current?.focus(); }} aria-label="Close navigation" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-lg text-text-light hover:bg-darkest hover:text-cream-light">
              <X size={20} />
            </button>
            {SidebarContent}
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        {/* Top bar */}
        <div className="portal-topbar flex flex-shrink-0 items-center justify-between gap-3 border-b border-border-gold bg-darker px-4">
          {/* Hamburger (mobile only) */}
          <button
            ref={mobileTriggerRef}
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            aria-expanded={mobileOpen}
            aria-controls="portal-mobile-navigation"
            className="md:hidden flex h-11 w-11 items-center justify-center rounded-lg text-text-light hover:text-cream-light transition-colors"
          >
            <Menu size={20} />
          </button>

          <div className="flex-1" />
          {previewLabel && !groupedNavigation && <span className="hidden md:inline mr-auto text-[10px] font-semibold uppercase tracking-[.12em] text-gold">Preview only · sample data</span>}
          {groupedNavigation && (
            <div className="mr-auto flex flex-wrap items-center gap-2">
              <span className="hidden lg:inline text-[10px] font-semibold uppercase tracking-[.12em] text-gold">Preview only · sample data</span>
              <button type="button" className="nav-preview-control rounded-lg px-2.5 py-2 text-[11px] font-semibold" onClick={onOpenCatalog}>All features</button>
              <div className="flex rounded-lg border border-border-gold bg-darkest p-0.5">
                {(['owner', 'manager'] as const).map((roleOption) => <button key={roleOption} type="button" aria-pressed={previewRole === roleOption}
                  onClick={() => { onRoleChange?.(roleOption); if (roleOption === 'owner') setOwnerSubRole('owner'); }}
                  className={`rounded-md px-2 py-1.5 text-[10px] font-bold uppercase tracking-[.08em] ${previewRole === roleOption ? 'bg-dark text-gold' : 'text-text-light hover:text-cream-light'}`}>
                  {roleOption === 'owner' ? 'Owner view' : 'Manager view'}
                </button>)}
              </div>
            </div>
          )}

          {/* User info + avatar + sign out */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="hidden sm:flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-gold/20 border border-border-gold text-sm font-bold text-gold font-display">
                {initial}
              </div>
              <div className="hidden sm:block text-right leading-tight">
                {locationName && (
                  <div className="text-[10px] text-text-light truncate max-w-[160px]">
                    {locationName}
                  </div>
                )}
                {email && (
                  <div className="text-[11px] text-text-light/80 truncate max-w-[160px]">
                    {email}
                  </div>
                )}
              </div>
            </div>
            <form action={() => undefined}>
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-lg border border-border-gold bg-darkest px-3 py-1.5 text-xs font-medium text-cream transition-colors hover:border-gold hover:text-gold"
              >
                <LogOut size={12} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          </div>
        </div>

        {/* Page content */}
        <main id="portal-main" tabIndex={-1} className="flex-1 overflow-y-auto min-h-0 scroll-smooth">
          <a className="portal-skip-link" href="#portal-main">Skip to main content</a>
          {children}
        </main>
      </div>
    </div>
  );
}
