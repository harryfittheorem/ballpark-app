import { portalDestinations } from '@/components/navigation/portalNavigation';
import { legacyPortalNavigation } from '@/components/navigation/legacyPortalNavigation';
import type { AssistantContext } from './context';

export interface Feature { label: string; href: string; section: string; about?: string }

/** What each area of the portal is for, so the assistant can explain "how do I…" questions. */
const ABOUT: Record<string, string> = {
  Dashboard: 'Location overview: monthly recurring revenue, active members, failed payments, at-risk members, today’s sessions and collections.',
  Today: 'Today at a glance: today’s and upcoming bookings, check-ins, re-evaluations due before the next charge, membership anniversaries.',
  'Daily Checklist': 'Today’s must-do and nice-to-have GM checklist, generated from location rules. Owners and managers can edit those rules.',
  'Network Overview': 'Franchisor view comparing the owner’s locations.',
  Overview: 'Leads CRM overview of new leads, conversations and pipeline.',
  Conversations: 'Leads inbox for SMS/email conversations with prospects.',
  Contacts: 'Lead contact list with filters and Smart Lists.',
  Pipeline: 'Lead pipeline stages from inquiry to enrolled.',
  'Member Directory': 'Every player and family. Open a player to see memberships, payments, packages, coaching notes and to message the parent, pause or edit a membership.',
  'Memberships & Billing': 'All memberships with plan, status, next billing date and auto-pay.',
  'Payment Follow-up': 'Failed membership and store payments; retry a payment, reset failure count or contact the family.',
  'Expiring Packs': 'Session packs that expire soon or recently expired.',
  'Low-balance Packs': 'Session packs with few sessions left.',
  'Retention Follow-up': 'Members at risk of cancelling (low attendance, failed payments).',
  'Missing in Action': 'Members who have not trained recently, grouped by how long they have been away.',
  Cancellations: 'Cancelled memberships with reasons and exit interviews.',
  'Session Packs': 'Pack products and pack sales.',
  Appointments: 'Assessment and lead appointments.',
  'Evaluations Due': 'Players due for a re-evaluation.',
  'Membership Plans': 'Create and edit membership plans and prices.',
  'Ads Manager': 'Meta ads performance and campaigns.',
  'Campaign Calendar': 'Planned marketing campaigns.',
  Resources: 'Marketing assets provided by HQ.',
  'Revenue Reports': 'Collected revenue by month, payment method and plan, with transactions export.',
  'Coach Hours': 'Hours coached per coach for payroll.',
  Retention: 'Retention cohorts and monthly retention rate.',
  'Churn Analysis': 'Churn and lifetime value analysis.',
  Engagement: 'App engagement, points and activity of members.',
  'Lead Conversion': 'Lead-to-member conversion reporting.',
  'Session Schedule': 'Daily cage/lesson schedule; create bookings, recurring series, cancel bookings.',
  Schedule: 'Daily cage/lesson schedule.',
  'Check-In': 'Check athletes in for their sessions (QR or manual).',
  Coaches: 'Coach roster, invites, capabilities (instructor or staff).',
  'Training Playbook': 'Staff training modules, lessons, videos and checklists.',
  'Rewards & Redemptions': 'Approve reward redemptions from the points program.',
  Waivers: 'Waiver templates and signed waivers.',
  'Training Videos': 'Drill and training video library for families.',
  Messages: 'Coach-to-family messages.',
  'Promo Codes': 'Discount codes for enrollment and store.',
  'Payments & Payouts': 'Stripe Connect payouts and payment setup per location.',
  'Points & Rewards setup': 'Configure the points program and reward catalogue.',
  Workflows: 'Automations for lead follow-up.',
  General: 'Location settings: business details, staff access, sender email.',
  Inbox: 'Coach inbox: messages from families and assignments to review.',
  'My Sessions': 'The coach’s sessions today with players, notes and assignments.',
  Assignments: 'Drills and homework assigned to players.',
  Families: 'Family lookup for front-desk staff.',
  Redemptions: 'Reward redemptions to hand out.',
  Locations: 'All network locations, owners and Stripe status.',
  Team: 'HQ team members and invites.',
  Revenue: 'Network revenue, MRR and royalties by location.',
  'Network Churn & LTV': 'Network-wide churn and lifetime value.',
  Leaderboards: 'National athlete leaderboards.',
  'Owner Profiles': 'Location owner profiles.',
  Settings: 'HQ settings.',
  'Assistant Learning': 'Review questions the assistant could not answer and teach it approved answers.',
  'Agent Connectors': 'AI agents (e.g. Grok, a Slack bot) you allowed to act for you: see their activity, stop or disconnect them.',
};

function coachFeatures(ctx: AssistantContext): Feature[] {
  const items: Feature[] = [
    { label: 'Inbox', href: '/coach/inbox', section: 'Coaching' },
    { label: 'My Sessions', href: '/coach/sessions', section: 'Coaching' },
    { label: 'Assignments', href: '/coach/assignments', section: 'Coaching' },
    { label: 'Training Playbook', href: '/training', section: 'Operations' },
  ];
  if (ctx.isStaff) items.push(
    { label: 'Schedule', href: '/coach/schedule', section: 'Operations' },
    { label: 'Check-In', href: '/coach/check-in', section: 'Operations' },
    { label: 'Families', href: '/coach/families', section: 'Operations' },
    { label: 'Redemptions', href: '/coach/redemptions', section: 'Operations' },
  );
  return items;
}

const HQ: Feature[] = [
  { label: 'Locations', href: '/hq/locations', section: 'Network' },
  { label: 'Team', href: '/hq/team', section: 'Network' },
  { label: 'Revenue', href: '/hq/revenue', section: 'Network' },
  { label: 'Network Churn & LTV', href: '/hq/churn-analysis', section: 'Network' },
  { label: 'Leaderboards', href: '/hq/leaderboards', section: 'Network' },
  { label: 'Owner Profiles', href: '/hq/owners', section: 'Network' },
  { label: 'Engagement', href: '/hq/engagement', section: 'Network' },
  { label: 'Marketing', href: '/admin/marketing', section: 'Network' },
  { label: 'Assistant Learning', href: '/hq/assistant', section: 'Settings' },
  { label: 'Settings', href: '/hq/settings', section: 'Settings' },
];

/** Grouped and classic navigation can both be active (rollout flag), so include both lists. */
function staffFeatures(role: 'owner' | 'admin'): Feature[] {
  const seen = new Set<string>();
  const out: Feature[] = [];
  const add = (item: Feature) => { if (!seen.has(item.href)) { seen.add(item.href); out.push(item); } };
  portalDestinations(role).forEach(({ label, href, section }) => add({ label, href, section }));
  legacyPortalNavigation(role).forEach(group => group.items.forEach(item => add({ label: item.label, href: item.href, section: group.label ?? 'Workspace' })));
  return out;
}

/** Pages this person can already open — the same lists their navigation shows. */
export function featuresFor(ctx: AssistantContext): Feature[] {
  const base = ctx.role === 'hq' ? HQ
    : ctx.role === 'coach' ? coachFeatures(ctx)
    : staffFeatures(ctx.role);
  const extra:Feature[]=ctx.role==='hq'?(ctx.allowedLocations??[]).map(l=>({label:`${l.name} · Overview and schedule`,section:'Locations',href:`/hq/agents/location?location_id=${l.id}`})):[];
  const pages=[...(ctx.role==='hq'&&ctx.network===false?[]:base),...extra];
  if(!pages.some(p=>p.href===`/${ctx.role}/agents`))pages.push({label:'Agent Connectors',section:'Settings',href:`/${ctx.role}/agents`});
  return pages.filter(p=>!(ctx.role==='admin'&&(/^\/owner/.test(p.href)||/Assistant Learning|Payments & Payouts/.test(p.label)))&&!(p.href==='/owner/assistant'&&ctx.tenantWide===false)).map(item => ({
    ...item,
    about: item.href.includes('view=overview')
      ? 'Front desk today: conversations, callbacks and visits that need a person.'
      : item.href.includes('/calendar')
        ? 'Calendar, upcoming visits and the calendars families book on.'
        : ABOUT[item.label],
  }));
}

const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
type Params = Record<string, (value: string, ctx: AssistantContext) => boolean>;
const id = (value: string) => ID.test(value);
const day = (value: string) => DAY.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
const site = (value: string, ctx: AssistantContext) => !ctx.effectiveLocationIds || ctx.effectiveLocationIds.includes(value);
const one = (...values: string[]) => (value: string) => values.includes(value);

/** Record pages and the query parameters each one really reads. */
function recordPage(ctx: AssistantContext, path: string): Params | null {
  const record = path.replace(/\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, '/:id');
  const calendar: Params = { view: one('calendar', 'upcoming'), span: one('day', 'week', 'month'), date: day, location: site, booking: id };
  const pages = featuresFor(ctx);
  const has = (href: string) => pages.some(item => item.href.split('?')[0] === href);
  if (path === '/login') return {};
  if (ctx.role === 'owner' || ctx.role === 'admin') {
    const base = `/${ctx.role}`;
    if (path === `${base}/calendar`) return has(`${base}/calendar`) || has(`${base}/schedule`) ? calendar : null;
    if (path === `${base}/crm`) return has(`${base}/crm`) ? { view: one('settings', 'overview', 'inbox', 'contacts') } : null;
    if (path === '/admin/memberships/plans') return has(path) ? {} : null;
    if (ctx.role === 'owner' && record === '/owner/players/:id') return { membership: id };
    if (ctx.role === 'admin' && (record === '/admin/messages/:id' || path === '/admin/messages')) return {};
    if (path === '/admin/agents/member' && ctx.role === 'admin') return { kid: id };
  }
  if (ctx.role === 'coach') {
    if (record === '/coach/inbox/:id') return {};
    if (ctx.isStaff && path === '/coach/schedule') return { date: day };
    if (ctx.isStaff && path === '/staff/crm') return {};
    if (ctx.isStaff && path === '/coach/agents/member') return { kid: id };
  }
  if (ctx.role === 'hq' && path === '/hq/agents/member') return { kid: id };
  return null;
}

/**
 * Only links to pages this person can already open: their own menu, or a
 * record page of their role with parameters that page reads. Record ownership
 * is checked separately (see links.ts), because it needs the database.
 */
export function isAllowedHref(ctx: AssistantContext, href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//') || /[\s\\#]/.test(href)) return false;
  if (featuresFor(ctx).some(item => item.href === href)) return true;
  let url: URL;
  try { url = new URL(href, 'https://portal.invalid'); } catch { return false; }
  // A path that URL parsing rewrote (dot segments, encoding) is never one of ours.
  if (url.pathname !== href.split('?')[0]) return false;
  const rules = recordPage(ctx, url.pathname);
  if (!rules) return false;
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (seen.has(key) || !Object.hasOwn(rules, key) || !rules[key](value, ctx)) return false;
    seen.add(key);
  }
  return true;
}
