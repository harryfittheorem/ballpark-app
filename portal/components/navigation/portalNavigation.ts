export type PortalSection = 'Home' | 'Leads' | 'Members' | 'Marketing' | 'Reports' | 'Operations' | 'Settings';
export type PortalDestination = { label: string; href: string; section: PortalSection; group?: string; staging?: boolean; aliases?: string[] };

/** Navigation only: destinations keep their own authorization and page layouts. */
export function portalDestinations(role: 'owner' | 'admin'): PortalDestination[] {
  const base = `/${role}`;
  const page = (section: PortalSection, label: string, path: string, extra: Partial<PortalDestination> = {}): PortalDestination =>
    ({ section, label, href: `${base}${path}`, ...extra });
  const crm = (section: PortalSection, label: string, view: string, staging = false, group?: string): PortalDestination =>
    ({ section, label, href: `${staging ? '/crm-staging' : `${base}/crm`}?view=${view}`, staging, group });
  return [
    ...(role === 'owner' ? [
      page('Home', 'Dashboard', ''),
      page('Home', 'Today', '/dashboard', { aliases: ['/owner/today'] }),
    ] : [page('Home', 'Home', '')]),
    crm('Leads', 'Overview', 'overview'),
    crm('Leads', 'Conversations', 'inbox'),
    crm('Leads', 'Contacts', 'contacts'),
    crm('Leads', 'Pipeline', 'pipeline'),
    { ...crm('Leads', 'Appointment Calendars', 'calendars'), staging: true },
    ...(role === 'owner' ? [
      page('Members', 'Member Directory', '/members', { aliases: ['/owner/players/'] }),
      page('Members', 'Memberships & Billing', '/billing'),
      page('Members', 'Payment Follow-up', '/failed-payments', { group: 'Payment Follow-up' }),
      page('Members', 'Expiring Packs', '/expiring-packs', { group: 'Payment Follow-up' }),
      page('Members', 'Low-balance Packs', '/low-balance-packs', { group: 'Payment Follow-up' }),
      page('Members', 'Retention Follow-up', '/at-risk', { group: 'Retention Follow-up' }),
      page('Members', 'Missing in Action', '/missing-in-action', { group: 'Retention Follow-up' }),
      page('Members', 'Cancellations', '/cancellations', { group: 'Retention Follow-up' }),
      page('Members', 'Session Packs', '/packs'),
      page('Members', 'Appointments', '/appointments'),
      page('Members', 'Evaluations Due', '/evaluations'),
    ] : [page('Members', 'Membership Plans', '/memberships/plans')]),
    page('Marketing', 'Overview', '/marketing?tab=ads', { aliases: [`${base}/marketing`] }),
    page('Marketing', 'Ads Manager', '/marketing?tab=ads'),
    page('Marketing', 'Campaign Calendar', '/marketing?tab=calendar'),
    page('Marketing', 'Resources', '/marketing?tab=resources'),
    ...(role === 'owner' ? [
      page('Reports', 'Revenue Reports', '/revenue-reports'),
      page('Reports', 'Coach Hours', '/coach-hours'),
      page('Reports', 'Retention', '/retention'),
      page('Reports', 'Churn Analysis', '/churn-analysis'),
      page('Reports', 'Engagement', '/engagement'),
    ] : []),
    crm('Reports', 'Lead Conversion', 'reports'),
    page('Reports', 'Marketing Performance', '/marketing?tab=ads&nav_section=Reports'),
    page('Operations', 'Session Schedule', '/schedule'),
    { section: 'Operations', label: 'Check-In', href: '/admin/check-in' },
    ...(role === 'owner' ? [page('Operations', 'Coaches', '/coaches')] : []),
    { section: 'Operations', label: 'Training Playbook', href: '/training' },
    { section: 'Operations', label: 'Rewards & Redemptions', href: '/admin/redemptions' },
    ...(role === 'admin' ? [
      page('Operations', 'Coaches', '/coaches'),
      page('Operations', 'Waivers', '/waivers'),
      page('Operations', 'Training Videos', '/training-videos'),
      page('Operations', 'Messages', '/messages'),
      page('Settings', 'Promo Codes', '/promo-codes'),
    ] : []),
    ...(role === 'owner' ? [
      page('Settings', 'Payments & Payouts', '/payments'),
      page('Settings', 'Points & Rewards setup', '/points-rewards'),
    ] : []),
    crm('Settings', 'Workflows', 'workflows', false, 'Automations'),
    crm('Settings', 'Journey builder', 'journeys', false, 'Automations'),
    crm('Settings', 'Tags & audiences', 'audiences', false, 'Automations'),
    crm('Settings', 'Recovery', 'recovery'),
    crm('Settings', 'Rollout', 'rollout'),
    page('Settings', 'General', '/settings'),
  ];
}

export const portalSections: PortalSection[] = ['Home', 'Leads', 'Members', 'Marketing', 'Reports', 'Operations', 'Settings'];

export function activeDestination(items: PortalDestination[], pathname: string, search: string): PortalDestination | undefined {
  const params = new URLSearchParams(search);
  const candidates = items.filter(item => !params.has('nav_section') || item.section === params.get('nav_section'));
  const exact = candidates.find(item => {
    const [path, query] = item.href.split('?');
    return pathname === path && !!query && [...new URLSearchParams(query)].every(([key, value]) => params.get(key) === value);
  });
  return exact ?? items.find(item => item.href === pathname || item.aliases?.some(alias => pathname === alias || (alias.endsWith('/') && pathname.startsWith(alias))))
    ?? items.find(item => item.href === `${pathname}?view=overview`)
    ?? items.find(item => !item.href.includes('?') && pathname.startsWith(`${item.href}/`) && item.href !== '/owner');
}
