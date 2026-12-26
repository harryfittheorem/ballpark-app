import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { featuresFor, isAllowedHref } from './catalogue';
import type { AssistantContext } from './context';
import { shortDay, type Subject } from './subject';
import type { MessageLink } from './userMessages';

export type LinkKind = 'calendar' | 'own-schedule' | 'player' | 'conversation' | 'failed-payments' | 'payments' | 'payouts' | 'crm-settings' | 'agents' | 'sign-in' | 'plans' | 'packs' | 'announcements' | 'camps' | 'waivers' | 'pos';

const menu = (ctx: AssistantContext, ...labels: string[]): MessageLink | null => {
  const page = featuresFor(ctx).find(item => labels.includes(item.label));
  return page ? { label: `Open ${page.label}`, href: page.href } : null;
};

/** Candidates from most to least exact; the first one this role can open is used. */
function candidates(ctx: AssistantContext, kind: LinkKind, s: Subject): (MessageLink | null)[] {
  const staffDesk = ctx.role === 'owner' || ctx.role === 'admin';
  const calendarQuery = new URLSearchParams({ view: 'calendar', ...(s.day ? { span: 'day', date: s.day } : {}), ...(s.locationId && s.day ? { location: s.locationId } : {}), ...(s.bookingId && s.day ? { booking: s.bookingId } : {}) });
  const dayLabel = s.day ? ` for ${shortDay(s.day)}` : '';
  const calendar: (MessageLink | null)[] = [
    staffDesk ? { label: s.bookingId ? 'Open the booking' : `Open calendar${dayLabel}`, href: `/${ctx.role}/calendar?${calendarQuery}` } : null,
    ctx.role === 'coach' && ctx.isStaff ? { label: `Open schedule${dayLabel}`, href: `/coach/schedule${s.day ? `?date=${s.day}` : ''}` } : null,
    ctx.role === 'coach' ? { label: 'Open my sessions', href: '/coach/sessions' } : null,
    ctx.role === 'hq' && s.locationId ? { label: `Open ${s.location ?? 'the location'} schedule`, href: `/hq/agents/location?location_id=${s.locationId}` } : null,
  ];
  const player: (MessageLink | null)[] = [
    s.kidId && ctx.role === 'owner' ? { label: `Open ${s.player ?? 'player'}'s profile`, href: `/owner/players/${s.kidId}${s.membershipId ? `?membership=${s.membershipId}` : ''}` } : null,
    s.kidId && ctx.role !== 'owner' && !(ctx.role === 'coach' && !ctx.isStaff) ? { label: `Open ${s.player ?? 'player'}`, href: `/${ctx.role}/agents/member?kid=${s.kidId}` } : null,
    ctx.role === 'owner' ? { label: 'Open Member Directory', href: '/owner/members' } : null,
    ctx.role === 'coach' && ctx.isStaff ? { label: 'Open Families', href: '/coach/families' } : null,
    ...calendar,
  ];
  const settings = staffDesk ? { label: 'Open CRM settings', href: `/${ctx.role}/crm?view=settings` } : null;
  switch (kind) {
    case 'calendar': return calendar;
    case 'own-schedule': return ctx.role === 'coach' ? (ctx.isStaff ? calendar : [{ label: 'Open my sessions', href: '/coach/sessions' }]) : [...calendar, menu(ctx, 'Locations')];
    case 'player': return player;
    case 'conversation': return [
      s.kidId && ctx.role === 'coach' ? { label: `Open the conversation${s.player ? ` about ${s.player}` : ''}`, href: `/coach/inbox/${s.kidId}` } : null,
      s.kidId && ctx.role === 'admin' ? { label: `Open the conversation${s.player ? ` about ${s.player}` : ''}`, href: `/admin/messages/${s.kidId}` } : null,
      staffDesk ? { label: 'Open Conversations', href: `/${ctx.role}/crm?view=inbox` } : null,
      ctx.role === 'coach' ? { label: 'Open Inbox', href: '/coach/inbox' } : null,
    ];
    case 'failed-payments': return [ctx.role === 'owner' ? { label: 'Open failed payments', href: '/owner/failed-payments' } : null, ...player];
    case 'payments': return [ctx.role === 'owner' ? { label: 'Open Billing', href: '/owner/billing' } : null, ...player];
    case 'payouts': return [ctx.role === 'owner' ? { label: 'Open Payments & Payouts', href: '/owner/payments' } : null];
    case 'crm-settings': return [settings];
    case 'agents': return [{ label: 'Open connected agents', href: `/${ctx.role}/agents` }];
    case 'sign-in': return [{ label: 'Sign in', href: '/login' }];
    case 'plans': return [{ label: 'Open Membership Plans', href: '/admin/memberships/plans' }];
    case 'packs': return [...player.slice(0, 2), menu(ctx, 'Session Packs')];
    case 'announcements': return [menu(ctx, 'Announcements')];
    case 'camps': return [menu(ctx, 'Camps & Clinics'), ...calendar];
    case 'waivers': return [menu(ctx, 'Waivers')];
    case 'pos': return [menu(ctx, 'Quick Sale (POS)')];
  }
}

export function linkFor(ctx: AssistantContext, kind: LinkKind, subject: Subject = {}): MessageLink[] {
  const found = candidates(ctx, kind, subject).find((link): link is MessageLink => !!link && isAllowedHref(ctx, link.href));
  return found ? [found] : [];
}

const PERSON = /\/(?:players|inbox|messages)\/([0-9a-f-]{36})$/i;

/** Drop links to pages this role cannot open and to records outside the caller's locations. One batched check. */
export async function verifiedLinks(ctx: AssistantContext, links: MessageLink[]): Promise<MessageLink[]> {
  const seen = new Set<string>();
  const allowed = links.filter(link => typeof link?.href === 'string' && typeof link.label === 'string' && isAllowedHref(ctx, link.href) && !seen.has(link.href) && seen.add(link.href));
  const parsed = allowed.map(link => {
    const url = new URL(link.href, 'https://portal.invalid');
    return { link, kid: url.pathname.match(PERSON)?.[1] ?? url.searchParams.get('kid'), booking: url.searchParams.get('booking'), membership: url.searchParams.get('membership') };
  });
  const ids = (key: 'kid' | 'booking' | 'membership') => [...new Set(parsed.map(p => p[key]).filter((v): v is string => !!v))];
  const kids = ids('kid'), bookings = ids('booking'), memberships = ids('membership');
  if (!kids.length && !bookings.length && !memberships.length) return allowed;
  const db = createServiceClient() as unknown as SupabaseClient;
  const read = async (table: string, columns: string, values: string[]) => {
    if (!values.length) return [];
    const { data, error } = await db.from(table).select(columns).in('id', values);
    return error ? [] : (data ?? []) as unknown as Record<string, string | null>[];
  };
  const [kidRows, bookingRows, membershipRows] = await Promise.all([read('kids', 'id,family_id', kids), read('bookings', 'id,location_id', bookings), read('memberships', 'id,kid_id', memberships)]);
  const families = await read('families', 'id,primary_location_id', kidRows.map(k => k.family_id).filter((v): v is string => !!v));
  const mine = (location?: string | null) => !!location && ctx.effectiveLocationIds.includes(location);
  const kidOk = (kid: string) => mine(families.find(f => f.id === kidRows.find(k => k.id === kid)?.family_id)?.primary_location_id);
  return parsed.filter(p => (!p.kid || kidOk(p.kid))
    && (!p.booking || mine(bookingRows.find(b => b.id === p.booking)?.location_id))
    && (!p.membership || membershipRows.some(m => m.id === p.membership && m.kid_id === p.kid))).map(p => p.link);
}

/** External agents get full URLs. */
export const absoluteLinks = (origin: string, links: MessageLink[]) => links.map(link => ({ ...link, href: `${origin.replace(/\/$/, '')}${link.href}` }));
