'use client';

import { useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  LayoutDashboard, Users, Calendar, TrendingDown, TrendingUp, Sparkles,
  Bot, MessageSquare, BookOpen, LogOut, ClipboardCheck,
  Home, UserRound, BarChart3, ClipboardList, Settings, ShieldCheck, Network, Rocket,
} from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { PortalFollowupNavigation } from './navigation/PortalSectionNavigation';
import { useNavigationSearch } from './navigation/useNavigationSearch';
import { legacyPortalNavigation } from './navigation/legacyPortalNavigation';
import { activeDestination, portalDestinations, portalSectionList } from './navigation/portalNavigation';
import type { GlassItem, GlassSector } from './navigation/GlassNavigation';
import dynamic from 'next/dynamic';
import type { JumpDestination } from './navigation/AskOrJump';
const AskOrJump = dynamic(() => import('./navigation/AskOrJump').then(m => m.AskOrJump));
import { GlassShellFrame, type Crumb } from './navigation/GlassShellFrame';
import { UserMenu } from './navigation/UserMenu';
import { LocationSwitcher } from './navigation/LocationSwitcher';
import type { PortalLocation } from '@/lib/portalLocation';

import Link from 'next/link';
import { RouteProgress, startRouteProgress } from './glass/RouteProgress';
import { FormSubmit } from "@/components/ui/FormSubmit";

const SECTOR_ICONS: Record<string, React.ElementType> = {
  Home, Leads: UserRound, 'Front Desk': UserRound, Members: Users, Reports: BarChart3, Operations: ClipboardList, 'Training Playbook': BookOpen, Settings,
  Network, Analytics: TrendingUp, Revenue: BarChart3, Retention: ShieldCheck, Growth: Rocket,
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

// Personal to each coach, so it is shown whatever the owner's staff access settings are.
const COACH_SETTINGS: NavSection = {
  label: 'Settings',
  items: [{ label: 'Agent Connectors', href: '/coach/agents', icon: Bot }],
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
    return isStaff ? [COACH_BASE_NAV, COACH_STAFF_EXTRA, COACH_SETTINGS] : [COACH_BASE_NAV, { label: 'Operations', items: [{ label: 'Training Playbook', href: '/training', icon: BookOpen }] }, COACH_SETTINGS];
  }

  const allowedHrefs = new Set(allowedKeys.map(k => SECTION_KEY_MAP[k]).filter(Boolean));

  // Filter staff extra items to those in allowedHrefs.
  const filteredExtra: NavItem[] = COACH_STAFF_EXTRA.items.filter(item => allowedHrefs.has(item.href));
  if (filteredExtra.length === 0) {
    return [COACH_BASE_NAV, COACH_SETTINGS];
  }
  return [COACH_BASE_NAV, { label: 'Operations', items: filteredExtra }, COACH_SETTINGS];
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
      // Hidden from the menu for now: { label: 'Churn Analysis', href: '/owner/churn-analysis', icon: TrendingDown },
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
  locations?: PortalLocation[];
  locationId?: string;
  isStaff?: boolean;
  paymentPausedCount?: number;
  /** Server-controlled navigation selection only; never changes page permissions. */
  enableGroupedNavigation?: boolean;
  /** Staff access config from tenant settings — applied when role === 'coach' */
  staffAccessConfig?: { instructor?: string[]; staff?: string[] } | null;
  /** Server-read CALENDAR_HUB_ENABLED. Default on. */
  calendarHub?: boolean;
}

export function PortalShell({
  children,
  role,
  email,
  userName,
  locationName,
  locations = [],
  locationId = '',
  isStaff = false,
  paymentPausedCount = 0,
  enableGroupedNavigation = false,
  staffAccessConfig,
  calendarHub = true,
}: PortalShellProps) {
  const pathname = usePathname();
  const navigationSearch = useNavigationSearch();
  const navigateRef = useRef<((href: string) => void) | null>(null);
  const [ownerSubRole, setOwnerSubRole] = useState<'owner' | 'franchisor'>(
    pathname?.startsWith('/owner/franchisor') ? 'franchisor' : 'owner',
  );

  // Keep each role's established sidebar intact when the rollout flag is off.
  const sections = role === 'coach' ? buildCoachNav(isStaff, staffAccessConfig)
    : role === 'owner' && ownerSubRole === 'franchisor' ? FRANCHISOR_NAV
    : legacyPortalNavigation(role, paymentPausedCount);

  const homeHref =
    role === 'coach' ? '/coach/inbox' : role === 'admin' ? '/admin' : '/owner';
  const groupedNavigation = enableGroupedNavigation && role !== 'coach' && ownerSubRole !== 'franchisor';

  const displayName = userName ?? email ?? (role === 'owner' ? 'Owner' : role === 'coach' ? 'Coach' : 'Admin');
  const roleLabel = role === 'owner' ? (ownerSubRole === 'franchisor' ? 'Franchisor' : 'Owner') : role === 'coach' ? 'Coach' : 'Admin';

  // Gold Glass navigation: the same destinations as before, grouped into rail sectors.
  const groupedItems = groupedNavigation ? portalDestinations(role as 'owner' | 'admin', { hub: calendarHub }) : [];
  const sectionOrder = portalSectionList(calendarHub);
  const currentDestination = groupedNavigation ? activeDestination(groupedItems, pathname ?? '', navigationSearch) : undefined;
  const sectors: GlassSector[] = groupedNavigation
    ? sectionOrder.map(section => {
      const pages = groupedItems.filter(item => item.section === section && !item.secondary);
      const shown = role === 'owner' ? pages : pages.filter(item => !item.group || item.group === item.label || item.group === 'Automations');
      return {
        key: section,
        label: section,
        icon: SECTOR_ICONS[section],
        items: shown.map(item => ({
          label: item.label, href: item.href, group: item.group,
          badge: item.label === 'Follow-up' ? paymentPausedCount : undefined,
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

  const breadcrumbs: Crumb[] = [{ label: roleLabel, href: homeHref }];
  if (currentItem && currentItem.sector.label !== currentItem.item.label) breadcrumbs.push({ label: currentItem.sector.label });
  if (currentItem) breadcrumbs.push({ label: currentItem.item.label });
  if (currentDestination?.secondary && currentDestination.label !== currentItem?.item.label) breadcrumbs.push({ label: currentDestination.label });

  const jumpDestinations: JumpDestination[] = groupedNavigation
    ? groupedItems.map(item => ({ label: item.label, href: item.href, section: item.section }))
    : sectors.flatMap(sector => sector.items.map(item => ({ label: item.label, href: item.href, section: sector.label })));
  const quickActions = portalQuickActions(role, ownerSubRole, jumpDestinations);

  const activeLocation = locations.find(location => location.id === locationId) ?? locations[0];
  const locationSwitcher = (role === 'owner' || role === 'admin') && locations.length > 1
    ? <LocationSwitcher locations={locations} value={activeLocation?.id ?? ''} />
    : null;
  const placeName = activeLocation?.name || locationName;

  const roleSwitcher = role === 'owner' ? (
    <div className="gx-role-switch" role="group" aria-label="Portal view">
      {(['owner', 'franchisor'] as const).map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={ownerSubRole === r}
          onClick={() => {
            setOwnerSubRole(r);
            navigateRef.current?.(r === 'franchisor' ? '/owner/franchisor' : '/owner');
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

  return (
    <GlassShellFrame
      scope={role}
      sectors={sectors}
      currentSector={currentSector}
      isItemActive={isItemActive}
      brandHref={homeHref}
      railLeading={locationSwitcher}
      railHeader={roleSwitcher}
      footerLabel={placeName ? placeName.toUpperCase() : `${role.toUpperCase()} PORTAL`}
      breadcrumbs={breadcrumbs}
      contextLabel={placeName}
      navigateRef={navigateRef}
      topbarEnd={(
        <UserMenu
          displayName={displayName}
          email={email}
          locationName={placeName}
          roleLabel={roleLabel}
          signOut={(
            <form action={signOut}>
              <FormSubmit className="gx-signout w-full">
                <LogOut size={12} />
                <span>Sign out</span>
              </FormSubmit>
            </form>
          )}
        />
      )}
      beforeContent={groupedNavigation ? <PortalFollowupNavigation role={role as 'owner' | 'admin'} /> : undefined}
      palette={({ open, onClose, onNavigate, recentHrefs }) => (
        open && <AskOrJump
          open={open}
          onClose={onClose}
          role={role}
          destinations={jumpDestinations}
          quickActions={quickActions}
          recentHrefs={recentHrefs}
          features={groupedNavigation
            ? groupedItems.map(item => ({ label: item.label, href: item.href, section: item.section, group: item.group }))
            : jumpDestinations}
          paymentPausedCount={paymentPausedCount}
          onNavigate={onNavigate}
        />
      )}
    >
      {children}
    </GlassShellFrame>
  );
}

/**
 * Palette shortcuts. Each one opens an existing page the role can already reach;
 * nothing is created or changed from the palette.
 */
function portalQuickActions(role: 'coach' | 'admin' | 'owner', ownerSubRole: 'owner' | 'franchisor', destinations: JumpDestination[]): JumpDestination[] {
  const find = (...labels: string[]) => {
    for (const label of labels) {
      const hit = destinations.find(item => item.label === label);
      if (hit) return hit;
    }
  };
  const actions: JumpDestination[] = [];
  const add = (label: string, target: JumpDestination | undefined) => { if (target) actions.push({ label, href: target.href, section: target.section }); };
  if (role === 'owner' && ownerSubRole === 'owner') actions.push({ label: 'New family enrollment', href: '/owner/enroll', section: 'Members' });
  add('Open schedule', find('Calendar', 'Session Schedule', 'Schedule'));
  add('Check in an athlete', find('Check-In'));
  add('Find a member', find('Member Directory', 'Members', 'Families'));
   add('Review failed payments', find('Failed payments', 'Failed Payments'));
  add('Open coach inbox', find('Inbox'));
  add('Open my sessions', find('My Sessions'));
  add('Open the Training Playbook', find('Training Playbook'));
  return actions;
}
