import { playerHref } from '@/lib/playerLinks';

export interface ChecklistLink { label: string; href: string }

export function itemLinks(role: 'owner' | 'admin' | 'coach' | 'hq', item: {
  sourceKey: string;
  kidId?: string | null;
  membershipId?: string | null;
}): ChecklistLink[] {
  if (role === 'coach') {
    if (item.sourceKey === 'appointments_to_confirm' || item.sourceKey === 'first_day_members' || item.sourceKey === 'reeval_due') {
      return [{ label: 'Schedule', href: '/coach/schedule' }];
    }
    return [];
  }
  const base = role === 'admin' ? '/admin' : '/owner';
  const links: ChecklistLink[] = [];
  const member = role === 'owner' ? playerHref({ kidId: item.kidId, membershipId: item.membershipId }) : null;
  if (member) links.push({ label: 'Open member', href: member });
  if (member && (item.sourceKey === 'first_day_members' || item.sourceKey === 'declined_payments' || item.sourceKey === 'reeval_due' || item.sourceKey === 'pack_renewals')) {
    links.push({ label: 'Email parent', href: member });
  }
  if (item.sourceKey === 'appointments_to_confirm') {
    links.push({ label: 'Open appointments', href: `${base}/calendar?view=upcoming&type=lead` });
  }
  if (item.sourceKey === 'declined_payments' && role === 'owner') {
    links.push({ label: 'Failed payments', href: '/owner/failed-payments' });
  }
  if (item.sourceKey === 'reeval_due') {
    links.push({ label: 'Book re-eval', href: `${base}/calendar?view=upcoming` });
  }
  if (item.sourceKey === 'pack_renewals' && role === 'owner') {
    links.push({ label: 'Low balance packs', href: '/owner/low-balance-packs' });
  }
  if (item.sourceKey === 'first_day_members' && role === 'admin') {
    links.push({ label: 'Schedule', href: '/admin/calendar?view=upcoming' });
  }
  return links;
}
