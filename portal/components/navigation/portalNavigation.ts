export type PortalSection = 'Home' | 'Front Desk' | 'Leads' | 'Members' | 'Reports' | 'Operations' | 'Training Playbook' | 'Settings';
export type PortalDestination = { label: string; href: string; section: PortalSection; group?: string; aliases?: string[]; secondary?: boolean };

export const followupPages = [
  { label: 'Failed payments', path: '/failed-payments', category: 'Payments', detail: 'Review failed payments and payment-paused memberships.' },
  { label: 'At-risk members', path: '/at-risk', category: 'Retention & attendance', detail: 'Review members flagged for retention follow-up.' },
  { label: 'Missing in Action', path: '/missing-in-action', category: 'Retention & attendance', detail: 'Find members who have not attended recently.' },
  { label: 'Cancellations', path: '/cancellations', category: 'Retention & attendance', detail: 'Review cancellations and their existing follow-up actions.' },
  { label: 'Expiring Packs', path: '/expiring-packs', category: 'Session packs', detail: 'Review packs approaching their expiration date.' },
  { label: 'Low-balance Packs', path: '/low-balance-packs', category: 'Session packs', detail: 'Review packs running low on remaining sessions.' },
];

type DestinationOptions = { hub?: boolean };

/** Navigation only: destinations keep their own authorization and page layouts. */
export function portalDestinations(role: 'owner' | 'admin', options?: DestinationOptions): PortalDestination[] {
  const hub = options?.hub !== false;
  const base = `/${role}`;
  const page = (section: PortalSection, label: string, path: string, extra: Partial<PortalDestination> = {}): PortalDestination =>
    ({ section, label, href: `${base}${path}`, ...extra });
  const crm = (section: PortalSection, label: string, view: string, group?: string): PortalDestination =>
    ({ section, label, href: `${base}/crm?view=${view}`, group });
  const desk: PortalSection = hub ? 'Front Desk' : 'Leads';
  const calendar = (label: string, query: string, extra: Partial<PortalDestination> = {}): PortalDestination =>
    ({ section: 'Front Desk', label, href: `${base}/calendar?${query}`, group: 'Calendar', secondary: true, ...extra });
  return [
    ...(role === 'owner' ? [
      page('Home', 'Dashboard', ''),
      page('Home', 'Today', '/dashboard', { aliases: ['/owner/today'] }),
    ] : [page('Home', 'Home', '')]),
    crm(desk, hub ? 'Today' : 'Overview', 'overview'),
    crm(desk, 'Conversations', 'inbox', 'Conversations'),
    ...(hub ? [page('Front Desk', 'Calendar', '/calendar', { group: 'Calendar' })] : []),
    page(desk, 'Quick Sale (POS)', '/pos'),
    crm(desk, 'Contacts', 'contacts'),
    crm(desk, 'Lead Capture', 'forms'),
    crm(desk, 'Google reviews', 'reviews'),
    crm(desk, 'Pipeline', 'pipeline'),
    ...(hub ? [
      calendar('Calendar', 'view=calendar'),
      calendar('Upcoming', 'view=upcoming'),
      calendar('Calendars', 'view=calendars'),
      calendar('Session Schedule', 'view=calendar'),
      calendar('Appointments', 'view=upcoming&type=lead'),
      calendar('Check-In', 'view=upcoming&list=today'),
      calendar('Evaluations Due', 'view=upcoming&list=evals-due'),
      calendar('Lead Calendars', 'view=calendars'),
    ] : []),
    ...(role === 'owner' ? [
      page('Members', 'Member Directory', '/members', { aliases: ['/owner/players/'] }),
      page('Members', 'Memberships & Billing', '/billing'),
      page('Members', 'Follow-up', '/follow-up', { group: 'Follow-up' }),
      ...followupPages.map(item => page('Members', item.label, item.path, { group: 'Follow-up', secondary: true })),
      page('Members', 'Session Packs', '/packs'),
      ...(!hub ? [
        page('Operations', 'Appointments', '/appointments'),
        page('Operations', 'Evaluations Due', '/evaluations'),
      ] : []),
    ] : []),
    { section: 'Settings', label: 'Membership Plans', href: '/admin/memberships/plans' },
    ...(role === 'owner' ? [
      page('Reports', 'Revenue Reports', '/revenue-reports'),
      // Hidden from the menu for now: page('Reports', 'Coach Hours', '/coach-hours'),
      page('Reports', 'Retention', '/retention'),
      // Hidden from the menu for now: page('Reports', 'Churn Analysis', '/churn-analysis'),
      page('Reports', 'Engagement', '/engagement'),
    ] : []),
    crm('Reports', 'Lead Conversion', 'reports'),
    page('Reports', 'Marketing', '/marketing'),
    page('Operations', 'Daily Checklist', '/checklist'),
    ...(!hub ? [page('Operations', 'Session Schedule', '/schedule')] : []),
    ...(!hub ? [{ section: 'Operations' as const, label: 'Check-In', href: '/admin/check-in' }] : []),
    page('Operations', 'Announcements', '/announcements'),
    page('Operations', 'Camps & Clinics', '/schedule/camps'),
    ...(role === 'owner' ? [page('Operations', 'Coaches', '/coaches')] : []),
    { section: 'Training Playbook', label: 'Training Playbook', href: '/training' },
    ...(!hub ? [crm('Operations', 'Lead Calendars', 'calendars')] : []),
    { ...crm(desk, 'Conversation tools', 'conversation-tools'), secondary: true, group: 'Conversations' },
    ...(role === 'admin' ? [
      { section: 'Operations' as const, label: 'Rewards & Redemptions', href: '/admin/redemptions' },
      page('Operations', 'Coaches', '/coaches'),
      page('Operations', 'Waivers', '/waivers'),
      page('Operations', 'Member Receipts', '/receipts'),
      page('Operations', 'Training Videos', '/training-videos'),
      page('Operations', 'Messages', '/messages'),
    ] : []),
    { section: 'Settings', label: 'Promo Codes', href: '/admin/promo-codes' },
    page('Settings', 'Homework Rules', '/homework-rules'),
    page('Settings', 'Agent Connectors', '/agents'),
    ...(role === 'owner' ? [
      page('Settings', 'Payments & Payouts', '/payments'),
      page('Settings', 'Points & Rewards setup', '/points-rewards'),
      page('Settings', 'Assistant Learning', '/assistant'),
    ] : []),
    crm('Settings', 'Workflows', 'workflows', 'Automations'),
    crm('Settings', 'Tags & audiences', 'audiences', 'Automations'),
    crm('Settings', 'AI Bots', 'ai-bots', 'Automations'),
    crm('Settings', 'Recovery', 'recovery'),
    crm('Settings', 'Rollout', 'rollout'),
    crm('Settings', 'Communication Channels', 'settings'),
    page('Settings', 'Ad account', '/settings/ad-account'),
    page('Settings', 'General', '/settings'),
  ];
}

/** Hub on uses Front Desk. Hub off keeps the previous Leads group so the kill switch can restore it. */
export function portalSectionList(hub = true): PortalSection[] {
  return ['Home', 'Members', hub ? 'Front Desk' : 'Leads', 'Reports', 'Operations', 'Training Playbook', 'Settings'];
}

export const portalSections: PortalSection[] = portalSectionList(true);

export function activeDestination(items: PortalDestination[], pathname: string, search: string): PortalDestination | undefined {
  const params = new URLSearchParams(search);
  if (params.get('view') === 'calendars' && pathname.endsWith('/crm')) {
    const calendar = items.find(item => item.label === 'Calendar' && !item.secondary && item.href === `${pathname.replace(/\/crm$/, '/calendar')}`);
    if (calendar) return calendar;
  }
  // Historical nav_section hints must not override the canonical destination.
  // The longest query wins so a redirected list (Check-In, Appointments) stays specific.
  const exact = items.filter(item => {
    const [path, query] = item.href.split('?');
    return pathname === path && !!query && [...new URLSearchParams(query)].every(([key, value]) => params.get(key) === value);
  }).sort((a, b) => (b.href.split('?')[1]?.length ?? 0) - (a.href.split('?')[1]?.length ?? 0))[0];
  return exact ?? items.find(item => item.href === pathname || item.aliases?.some(alias => pathname === alias || (alias.endsWith('/') && pathname.startsWith(alias))))
    ?? items.find(item => item.href === `${pathname}?view=overview`)
    ?? items.filter(item => !item.href.includes('?') && pathname.startsWith(`${item.href}/`) && !['/owner', '/admin'].includes(item.href)).sort((a, b) => b.href.length - a.href.length)[0];
}
