import type { ElementType } from 'react';
import { Activity, AlertCircle, Bot, AlertTriangle, BarChart3, Battery, BookOpen, Calendar, CalendarClock, ClipboardCheck, ClipboardList, Clock, CreditCard, FileSearch, GraduationCap, LayoutDashboard, Megaphone, MessageSquare, Package, Settings, ShoppingBag, Sparkles, Tag, TrendingDown, TrendingUp, UserCog, Users, Video, XCircle } from 'lucide-react';

interface NavSection { label?: string; items: { label: string; href: string; icon: ElementType; badge?: number }[] }

// Preserve the established sidebars until the grouped navigation is explicitly enabled.
const ADMIN_NAV: NavSection[] = [
  { label: 'Operations', items: [{ label: 'Training Playbook', href: '/training', icon: BookOpen }] },
  {
    items: [
      { label: 'Check-In', href: '/admin/check-in', icon: ClipboardCheck },
      { label: 'Daily Checklist', href: '/admin/checklist', icon: ClipboardList },
      { label: 'Quick Sale (POS)', href: '/admin/pos', icon: ShoppingBag },
      { label: 'Member Receipts', href: '/admin/receipts', icon: CreditCard },
      { label: 'Marketing', href: '/admin/marketing', icon: Megaphone },
      { label: 'Announcements', href: '/admin/announcements', icon: Megaphone },
      { label: 'Schedule', href: '/admin/schedule', icon: Calendar },
      { label: 'Redemptions', href: '/admin/redemptions', icon: Sparkles },
      { label: 'Training Videos', href: '/admin/training-videos', icon: Video },
      { label: 'Homework Rules', href: '/admin/homework-rules', icon: ClipboardList },
      { label: 'Messages', href: '/admin/messages', icon: MessageSquare },
      { label: 'Staff CRM', href: '/admin/crm', icon: MessageSquare },
      { label: 'Promo Codes', href: '/admin/promo-codes', icon: Tag },
    ],
  },
  {
    label: 'Settings',
    items: [
      { label: 'Settings', href: '/admin/settings', icon: Settings },
      { label: 'Agent Connectors', href: '/admin/agents', icon: Bot },
    ],
  },
];

const OWNER_NAV: NavSection[] = [
  {
    label: 'Operations',
    items: [
      { label: 'Dashboard', href: '/owner', icon: LayoutDashboard },
      { label: 'Today',     href: '/owner/dashboard',  icon: LayoutDashboard },
      { label: 'Daily Checklist', href: '/owner/checklist', icon: ClipboardList },
      { label: 'Members',   href: '/owner/members',    icon: Users },
      { label: 'Staff CRM', href: '/owner/crm',        icon: MessageSquare },
      { label: 'Schedule',  href: '/owner/schedule',   icon: Calendar },
      { label: 'Announcements', href: '/owner/announcements', icon: Megaphone },
      { label: 'Check-In',  href: '/admin/check-in',   icon: ClipboardCheck },
      { label: 'Coaches',   href: '/owner/coaches',    icon: UserCog },
      { label: 'Training Playbook',  href: '/training', icon: BookOpen },
    ],
  },
  {
    label: 'Revenue',
    items: [
      { label: 'Quick Sale (POS)', href: '/owner/pos', icon: ShoppingBag },
      { label: 'Billing', href: '/owner/billing', icon: CreditCard },
      { label: 'Failed Payments', href: '/owner/failed-payments', icon: AlertCircle },
      { label: 'Session Packs', href: '/owner/packs', icon: Package },
      { label: 'Appointments', href: '/owner/appointments', icon: CalendarClock },
      { label: 'Revenue Reports', href: '/owner/revenue-reports', icon: BarChart3 },
      // Hidden from the menu for now: { label: 'Coach Hours', href: '/owner/coach-hours', icon: ClipboardList },
    ],
  },
  {
    label: 'Retention',
    items: [
      { label: 'Retention', href: '/owner/retention', icon: TrendingUp },
      { label: 'Missing in Action', href: '/owner/missing-in-action', icon: Clock },
      { label: 'At-Risk', href: '/owner/at-risk', icon: AlertTriangle },
      { label: 'Evaluations Due', href: '/owner/evaluations', icon: FileSearch },
      // Hidden from the menu for now: { label: 'Churn Analysis', href: '/owner/churn-analysis', icon: TrendingDown },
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
    label: 'Settings',
    items: [
      { label: 'Points & Rewards', href: '/owner/points-rewards', icon: Sparkles },
      { label: 'Homework Rules', href: '/owner/homework-rules', icon: ClipboardList },
      { label: 'Payments', href: '/owner/payments', icon: CreditCard },
      { label: 'Settings', href: '/owner/settings', icon: Settings },
      { label: 'Assistant Learning', href: '/owner/assistant', icon: GraduationCap },
      { label: 'Agent Connectors', href: '/owner/agents', icon: Bot },
    ],
  },
];


export function legacyPortalNavigation(role: 'owner' | 'admin', paymentPausedCount = 0): NavSection[] {
  if (role === 'admin') return ADMIN_NAV;
  return OWNER_NAV.map(section => ({ ...section, items: section.items.map(item =>
    item.href === '/owner/failed-payments' && paymentPausedCount > 0 ? { ...item, badge: paymentPausedCount } : item,
  ) }));
}
