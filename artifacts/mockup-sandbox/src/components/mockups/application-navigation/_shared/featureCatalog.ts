export type Feature = { label: string; href: string; group: string; detail: string; ownerOnly?: boolean; staging?: boolean };

const owner: Feature[] = [
  ['Dashboard', '/owner', 'Home', 'Owner overview retained.'],
  ['Franchisor Overview', '/owner/franchisor', 'Home', 'Existing franchisor overview retained from the original owner role switch.'],
  ['Today', '/owner/dashboard', 'Home', 'Today view retained.'],
  ['Members', '/owner/members', 'Members', 'Existing member list and filters.'],
  ['Staff CRM', '/owner/crm', 'Leads', 'Existing destination retained; this screen is not extracted here.'],
  ['Schedule', '/owner/schedule', 'Operations', 'Member Session Schedule — not a lead appointment calendar.'],
  ['Check-In', '/admin/check-in', 'Operations', 'Existing check-in destination.'],
  ['Coaches', '/owner/coaches', 'Operations', 'Existing coaches destination.'],
  ['Training Playbook', '/training', 'Operations', 'Existing training playbook destination.'],
  ['Billing', '/owner/billing', 'Members', 'Existing billing destination.'],
  ['Failed Payments', '/owner/failed-payments', 'Members', 'Existing failed-payment review destination.'],
  ['Revenue Reports', '/owner/revenue-reports', 'Reports', 'Existing report; no metrics invented in this preview.'],
  ['Coach Hours', '/owner/coach-hours', 'Reports', 'Existing coach-hours report.'],
  ['Retention', '/owner/retention', 'Reports', 'Existing retention report.'],
  ['Missing in Action', '/owner/missing-in-action', 'Members', 'Existing attendance follow-up destination.'],
  ['At-Risk', '/owner/at-risk', 'Members', 'Existing at-risk destination.'],
  ['Churn Analysis', '/owner/churn-analysis', 'Reports', 'Existing churn report.'],
  ['Cancellations', '/owner/cancellations', 'Members', 'Existing cancellations destination.'],
  ['Expiring Packs', '/owner/expiring-packs', 'Members', 'Existing expiring-packs destination.'],
  ['Low Balance Packs', '/owner/low-balance-packs', 'Members', 'Existing low-balance destination.'],
  ['Marketing', '/owner/marketing', 'Marketing', 'Existing marketing destination.'],
  ['Engagement', '/owner/engagement', 'Reports', 'Existing engagement destination.'],
  ['Points & Rewards', '/owner/points-rewards', 'Settings', 'Existing rewards configuration.'],
  ['Payments', '/owner/payments', 'Settings', 'Existing payment settings destination.'],
  ['Settings', '/owner/settings', 'Settings', 'Existing owner settings destination.'],
].map(([label, href, group, detail]) => ({ label, href, group, detail, ownerOnly: true }));

const admin: Feature[] = [
  ['Training Playbook', '/training', 'Operations', 'Existing destination.'],
  ['Check-In', '/admin/check-in', 'Operations', 'Existing destination.'],
  ['Marketing', '/admin/marketing', 'Marketing', 'Existing destination.'],
  ['Schedule', '/admin/schedule', 'Operations', 'Existing destination.'],
  ['Redemptions', '/admin/redemptions', 'Operations', 'Existing destination.'],
  ['Training Videos', '/admin/training-videos', 'Operations', 'Existing destination.'],
  ['Messages', '/admin/messages', 'Operations', 'Existing destination.'],
  ['Staff CRM', '/admin/crm', 'Leads', 'Existing staff CRM destination.'],
  ['Promo Codes', '/admin/promo-codes', 'Settings', 'Existing destination.'],
  ['Settings', '/admin/settings', 'Settings', 'Existing destination.'],
].map(([label, href, group, detail]) => ({ label, href, group, detail }));

const crmViews = [
  ['Overview', 'overview'], ['Inbox', 'inbox'], ['Pipeline', 'pipeline'], ['Workflows', 'workflows'],
  ['Contacts', 'contacts'], ['Lead Appointment Calendars', 'calendars'], ['Journey builder', 'journeys'],
  ['Tags & audiences', 'audiences'], ['Reports', 'reports'], ['Recovery', 'recovery'], ['Rollout', 'rollout'], ['Settings', 'settings'],
].map(([label, view]) => ({
  label, href: `/crm-staging?view=${view}`, group: 'Leads',
  detail: view === 'calendars'
    ? 'Lead appointment calendars. This is separate from member Session Schedule.'
    : `CRM ${label.toLowerCase()} is staging-only; not integrated or published production access.`,
  staging: true,
}));

const marketingTabs: Feature[] = [
  { label: 'Campaign Calendar', href: '/owner/marketing?tab=calendar', group: 'Marketing', detail: 'Marketing campaign calendar tab retained for discovery. Not the member Session Schedule or lead appointment calendar.' },
  { label: 'Ads Manager', href: '/owner/marketing?tab=ads-manager', group: 'Marketing', detail: 'Ads Manager tab retained for discovery.' },
  { label: 'Resources', href: '/owner/marketing?tab=resources', group: 'Marketing', detail: 'Marketing Resources tab retained for discovery.' },
];

export const FEATURES: Feature[] = [...owner, ...admin, ...crmViews, ...marketingTabs];
export const OWNER_HREFS = new Set(owner.map((item) => item.href).filter((href) => !admin.some((item) => item.href === href)));
