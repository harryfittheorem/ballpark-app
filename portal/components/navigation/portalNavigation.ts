export type PortalSection = 'Home' | 'Leads' | 'Members' | 'Reports' | 'Operations' | 'Training Playbook' | 'Settings';
export type PortalDestination = { label: string; href: string; section: PortalSection; group?: string; staging?: boolean; aliases?: string[]; secondary?: boolean };

export const followupPages = [
  { label: 'Failed payments', path: '/failed-payments', category: 'Payments', detail: 'Review failed payments and payment-paused memberships.' },
  { label: 'At-risk members', path: '/at-risk', category: 'Retention & attendance', detail: 'Review members flagged for retention follow-up.' },
  { label: 'Missing in Action', path: '/missing-in-action', category: 'Retention & attendance', detail: 'Find members who have not attended recently.' },
  { label: 'Cancellations', path: '/cancellations', category: 'Retention & attendance', detail: 'Review cancellations and their existing follow-up actions.' },
  { label: 'Expiring Packs', path: '/expiring-packs', category: 'Session packs', detail: 'Review packs approaching their expiration date.' },
  { label: 'Low-balance Packs', path: '/low-balance-packs', category: 'Session packs', detail: 'Review packs running low on remaining sessions.' },
];

/** Navigation only: destinations keep their own authorization and page layouts. */
export function portalDestinations(role: 'owner' | 'admin'): PortalDestination[] {
  const base = `/${role}`;
  const page = (section: PortalSection, label: string, path: string, extra: Partial<PortalDestination> = {}): PortalDestination =>
    ({ section, label, href: `${base}${path}`, ...extra });
  const crm = (section: PortalSection, label: string, view: string, group?: string): PortalDestination =>
    ({ section, label, href: `${base}/crm?view=${view}`, group });
  return [
    ...(role === 'owner' ? [
      page('Home', 'Dashboard', ''),
      page('Home', 'Today', '/dashboard', { aliases: ['/owner/today'] }),
    ] : [page('Home', 'Home', '')]),
    crm('Leads', 'Overview', 'overview'),
    crm('Leads', 'Conversations', 'inbox', 'Conversations'),
    crm('Leads', 'Contacts', 'contacts'),
    crm('Leads', 'Pipeline', 'pipeline'),
    ...(role === 'owner' ? [
      page('Members', 'Member Directory', '/members', { aliases: ['/owner/players/'] }),
      page('Members', 'Memberships & Billing', '/billing'),
      page('Members', 'Follow-up', '/follow-up', { group: 'Follow-up' }),
      ...followupPages.map(item => page('Members', item.label, item.path, { group: 'Follow-up', secondary: true })),
      page('Members', 'Session Packs', '/packs'),
      page('Operations', 'Appointments', '/appointments'),
      page('Operations', 'Evaluations Due', '/evaluations'),
    ] : []),
    { section: 'Settings', label: 'Membership Plans', href: '/admin/memberships/plans' },
    ...(role === 'owner' ? [
      page('Reports', 'Revenue Reports', '/revenue-reports'),
      page('Reports', 'Coach Hours', '/coach-hours'),
      page('Reports', 'Retention', '/retention'),
      page('Reports', 'Churn Analysis', '/churn-analysis'),
      page('Reports', 'Engagement', '/engagement'),
    ] : []),
    crm('Reports', 'Lead Conversion', 'reports'),
    page('Reports', 'Marketing', '/marketing'),
    page('Operations', 'Session Schedule', '/schedule'),
    { section: 'Operations', label: 'Check-In', href: '/admin/check-in' },
    ...(role === 'owner' ? [page('Operations', 'Coaches', '/coaches')] : []),
    { section: 'Training Playbook', label: 'Training Playbook', href: '/training' },
    crm('Operations', 'Lead Calendars', 'calendars'),
    { ...crm('Leads', 'Conversation tools', 'conversation-tools'), secondary: true, group: 'Conversations' },
    ...(role === 'admin' ? [
      { section: 'Operations' as const, label: 'Rewards & Redemptions', href: '/admin/redemptions' },
      page('Operations', 'Coaches', '/coaches'),
      page('Operations', 'Waivers', '/waivers'),
      page('Operations', 'Training Videos', '/training-videos'),
      page('Operations', 'Messages', '/messages'),
    ] : []),
    { section: 'Settings', label: 'Promo Codes', href: '/admin/promo-codes' },
    ...(role === 'owner' ? [
      page('Settings', 'Payments & Payouts', '/payments'),
      page('Settings', 'Points & Rewards setup', '/points-rewards'),
      page('Settings', 'Assistant Learning', '/assistant'),
      page('Settings', 'Connected agents', '/agents'),
    ] : []),
    crm('Settings', 'Workflows', 'workflows', 'Automations'),
    crm('Settings', 'Journey builder', 'journeys', 'Automations'),
    crm('Settings', 'Tags & audiences', 'audiences', 'Automations'),
    crm('Settings', 'Recovery', 'recovery'),
    crm('Settings', 'Rollout', 'rollout'),
    crm('Settings', 'Communication Channels', 'settings'),
    page('Settings', 'Ad account', '/settings/ad-account'),
    page('Settings', 'General', '/settings'),
  ];
}

export const portalSections: PortalSection[] = ['Home', 'Members', 'Leads', 'Reports', 'Operations', 'Training Playbook', 'Settings'];

export function activeDestination(items: PortalDestination[], pathname: string, search: string): PortalDestination | undefined {
  const params = new URLSearchParams(search);
  // Historical nav_section hints must not override the canonical destination.
  const exact = items.find(item => {
    const [path, query] = item.href.split('?');
    return pathname === path && !!query && [...new URLSearchParams(query)].every(([key, value]) => params.get(key) === value);
  });
  return exact ?? items.find(item => item.href === pathname || item.aliases?.some(alias => pathname === alias || (alias.endsWith('/') && pathname.startsWith(alias))))
    ?? items.find(item => item.href === `${pathname}?view=overview`)
    ?? items.filter(item => !item.href.includes('?') && pathname.startsWith(`${item.href}/`) && !['/owner', '/admin'].includes(item.href)).sort((a, b) => b.href.length - a.href.length)[0];
}
