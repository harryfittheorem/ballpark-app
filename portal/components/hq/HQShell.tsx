'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Globe2, LogOut, Settings } from 'lucide-react';
import type { GlassItem, GlassSector } from '@/components/navigation/GlassNavigation';
import { GlassShellFrame, type Crumb } from '@/components/navigation/GlassShellFrame';
import dynamic from 'next/dynamic';
import type { JumpDestination } from '@/components/navigation/AskOrJump';
const AskOrJump = dynamic(() => import('@/components/navigation/AskOrJump').then(m => m.AskOrJump));
import { UserMenu } from '@/components/navigation/UserMenu';

// The HQ console's existing destinations, unchanged.
const HQ_SECTORS: GlassSector[] = [
  {
    key: 'Network',
    label: 'Network',
    icon: Globe2,
    items: [
      { label: 'Locations', href: '/hq/locations' },
      { label: 'Team', href: '/hq/team' },
      { label: 'Revenue', href: '/hq/revenue' },
      { label: 'Monthly Royalties', href: '/hq/royalties' },
      { label: 'Network Churn & LTV', href: '/hq/churn-analysis' },
      { label: 'Leaderboards', href: '/hq/leaderboards' },
      { label: 'Owner Profiles', href: '/hq/owners' },
      { label: 'Engagement', href: '/hq/engagement' },
      { label: 'Marketing', href: '/admin/marketing' },
    ],
  },
  {
    key: 'Settings',
    label: 'Settings',
    icon: Settings,
    items: [
      { label: 'Assistant Learning', href: '/hq/assistant' },
      { label: 'Settings', href: '/hq/settings' },
      {label:'Agent Connectors',href:'/hq/agents'},
      { label: 'Ad accounts', href: '/hq/settings/ad-accounts' },
    ],
  },
];

const HQ_DESTINATIONS: JumpDestination[] = HQ_SECTORS.flatMap(sector => sector.items.map(item => ({ label: item.label, href: item.href, section: sector.label })));

const HQ_QUICK_ACTIONS: JumpDestination[] = [
  { label: 'Run monthly royalties', href: '/hq/royalties', section: 'Network' },
  { label: 'Review network revenue', href: '/hq/revenue', section: 'Network' },
  { label: 'Open location list', href: '/hq/locations', section: 'Network' },
  { label: 'Manage HQ team', href: '/hq/team', section: 'Network' },
];

interface HQShellProps {
  children: ReactNode;
  email: string;
}

export function HQShell({ children, email }: HQShellProps) {
  const pathname = usePathname() ?? '';
  const isItemActive = (item: GlassItem) => pathname === item.href || pathname.startsWith(`${item.href}/`);
  const current = HQ_SECTORS.flatMap(sector => sector.items.map(item => ({ item, sector }))).find(({ item }) => isItemActive(item));

  const breadcrumbs: Crumb[] = [{ label: 'HQ', href: '/hq' }];
  if (current && current.sector.label !== current.item.label) breadcrumbs.push({ label: current.sector.label });
  if (current) breadcrumbs.push({ label: current.item.label });

  return (
    <GlassShellFrame
      scope="hq"
      sectors={HQ_SECTORS}
      currentSector={current?.sector.key}
      isItemActive={isItemActive}
      brandHref="/hq"
      railHeader={<div className="gx-role-badge">HQ console · Super admin</div>}
      footerLabel="INFINITE HITTING HQ"
      breadcrumbs={breadcrumbs}
      contextLabel="Infinite Hitting HQ"
      topbarEnd={(
        <UserMenu
          displayName={email || 'Super admin'}
          email={email}
          roleLabel="Super admin"
          signOut={(
            <a href="/logout" className="gx-signout w-full">
              <LogOut size={12} />
              <span>Sign out</span>
            </a>
          )}
        />
      )}
      palette={({ open, onClose, onNavigate, recentHrefs }) => (
        open && <AskOrJump
          open={open}
          onClose={onClose}
          role="hq"
          destinations={HQ_DESTINATIONS}
          quickActions={HQ_QUICK_ACTIONS}
          recentHrefs={recentHrefs}
          features={HQ_DESTINATIONS}
          paymentPausedCount={0}
          onNavigate={onNavigate}
        />
      )}
    >
      {children}
    </GlassShellFrame>
  );
}
