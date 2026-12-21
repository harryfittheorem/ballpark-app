export type PlayerTabId = 'profile' | 'videos' | 'sessions' | 'packages' | 'payments';

export interface PlayerTabDefinition {
  id: PlayerTabId;
  label: string;
  panelId: string;
  tabId: string;
  hash: string;
}

export const PLAYER_TAB_DEFINITIONS: ReadonlyArray<PlayerTabDefinition> = [
  { id: 'profile', label: 'Profile', panelId: 'player-details', tabId: 'player-tab-profile', hash: '#player-details' },
  { id: 'videos', label: 'Videos', panelId: 'player-videos', tabId: 'player-tab-videos', hash: '#player-videos' },
  { id: 'sessions', label: 'Session history', panelId: 'lesson-history', tabId: 'player-tab-sessions', hash: '#lesson-history' },
  { id: 'packages', label: 'Package history', panelId: 'package-history', tabId: 'player-tab-packages', hash: '#package-history' },
  { id: 'payments', label: 'Payment history', panelId: 'payment-history', tabId: 'player-tab-payments', hash: '#payment-history' },
];

export function resolvePlayerTabFromHash(hash: string | null | undefined): PlayerTabId | null {
  if (!hash) return null;
  const normalized = hash.trim().replace(/^#/, '').toLowerCase();
  switch (normalized) {
    case 'player-details':
    case 'activity-timeline':
    case 'profile':
      return 'profile';
    case 'player-videos':
    case 'videos':
      return 'videos';
    case 'lesson-history':
    case 'session-history':
    case 'sessions':
      return 'sessions';
    case 'package-history':
    case 'packages':
      return 'packages';
    case 'payment-history':
    case 'payments':
      return 'payments';
    default:
      return null;
  }
}

export function resolvePlayerTabFromSearchParams(params: {
  section?: string | null;
  lessonsPage?: string | null;
  paymentsPage?: string | null;
}): PlayerTabId {
  const fromSection = resolvePlayerTabFromHash(params.section);
  if (fromSection) return fromSection;

  const hasLessonsPage = params.lessonsPage != null && params.lessonsPage !== '';
  const hasPaymentsPage = params.paymentsPage != null && params.paymentsPage !== '';
  const lessonsNum = Number(params.lessonsPage ?? 1);
  const paymentsNum = Number(params.paymentsPage ?? 1);

  if (hasLessonsPage && lessonsNum > 1 && !(hasPaymentsPage && paymentsNum > 1)) return 'sessions';
  if (hasPaymentsPage && paymentsNum > 1 && !(hasLessonsPage && lessonsNum > 1)) return 'payments';
  if (hasLessonsPage && !hasPaymentsPage) return 'sessions';
  if (hasPaymentsPage && !hasLessonsPage) return 'payments';
  return 'profile';
}
