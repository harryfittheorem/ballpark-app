'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';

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

export interface PlayerDetailTabsProps {
  playerName: string;
  initialTab: PlayerTabId;
  packageSwitcher?: ReactNode;
  counts?: {
    sessions?: number;
    packages?: number;
    payments?: number;
  };
  panels: {
    profile: ReactNode;
    videos: ReactNode;
    sessions: ReactNode;
    packages: ReactNode;
    payments: ReactNode;
  };
}

export function PlayerDetailTabs({
  playerName,
  initialTab,
  packageSwitcher,
  counts,
  panels,
}: PlayerDetailTabsProps) {
  const [activeTab, setActiveTab] = useState<PlayerTabId>(initialTab);
  const tabRefs = useRef<Partial<Record<PlayerTabId, HTMLButtonElement | null>>>({});

  useEffect(() => {
    const hashTab = typeof window !== 'undefined' ? resolvePlayerTabFromHash(window.location.hash) : null;
    setActiveTab(hashTab ?? initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleHashChange = () => {
      const nextTab = resolvePlayerTabFromHash(window.location.hash);
      if (nextTab) setActiveTab(nextTab);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const selectTab = useCallback((nextTab: PlayerTabId, opts?: { focusTab?: boolean; scrollToTop?: boolean }) => {
    setActiveTab(nextTab);
    const def = PLAYER_TAB_DEFINITIONS.find(t => t.id === nextTab);
    if (def && typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('section');
        url.hash = def.hash;
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // Ignore history restrictions in non-standard browsing contexts.
      }
    }
    if (opts?.focusTab) {
      tabRefs.current[nextTab]?.focus();
    }
    if (opts?.scrollToTop && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleTabKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = PLAYER_TAB_DEFINITIONS.findIndex(t => t.id === activeTab);
    if (currentIndex === -1) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % PLAYER_TAB_DEFINITIONS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + PLAYER_TAB_DEFINITIONS.length) % PLAYER_TAB_DEFINITIONS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = PLAYER_TAB_DEFINITIONS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      selectTab(PLAYER_TAB_DEFINITIONS[nextIndex].id, { focusTab: true });
    }
  }, [activeTab, selectTab]);

  const handleContainerClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = anchor.getAttribute('href');
    if (!rawHref || !rawHref.startsWith('#')) return;
    const targetTab = resolvePlayerTabFromHash(rawHref);
    if (!targetTab) return;

    event.preventDefault();
    selectTab(targetTab, { scrollToTop: true });
  }, [selectTab]);

  const countForTab = (id: PlayerTabId): number | undefined => {
    if (id === 'sessions') return counts?.sessions;
    if (id === 'packages') return counts?.packages;
    if (id === 'payments') return counts?.payments;
    return undefined;
  };

  return (
    <div onClick={handleContainerClick}>
      <nav aria-label="Player history" className="owner-profile-nav">
        <div className="owner-profile-nav__meta">
          <strong>{playerName}</strong>
          <Link href="/owner/members" className="owner-profile-nav__back">All members</Link>
        </div>
        <div
          role="tablist"
          aria-label="Player detail sections"
          className="owner-profile-tabs"
          onKeyDown={handleTabKeyDown}
        >
          {PLAYER_TAB_DEFINITIONS.map(tab => {
            const isActive = activeTab === tab.id;
            const count = countForTab(tab.id);
            return (
              <button
                key={tab.id}
                ref={el => { tabRefs.current[tab.id] = el; }}
                id={tab.tabId}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={tab.panelId}
                tabIndex={isActive ? 0 : -1}
                className={`owner-profile-tab${isActive ? ' owner-profile-tab--active' : ''}`}
                onClick={() => selectTab(tab.id)}
              >
                <span>{tab.label}</span>
                {count != null && <span className="owner-profile-tab__count">{count}</span>}
              </button>
            );
          })}
        </div>
      </nav>

      {packageSwitcher}

      <section
        id="player-details"
        role="tabpanel"
        aria-labelledby="player-tab-profile"
        hidden={activeTab !== 'profile'}
        className="owner-profile-tabpanel"
      >
        {panels.profile}
      </section>

      <div
        id="player-videos"
        role="tabpanel"
        aria-labelledby="player-tab-videos"
        hidden={activeTab !== 'videos'}
        className="owner-profile-tabpanel"
      >
        {panels.videos}
      </div>

      <section
        id="lesson-history"
        role="tabpanel"
        aria-labelledby="player-tab-sessions"
        hidden={activeTab !== 'sessions'}
        className="owner-history-section owner-profile-tabpanel"
      >
        {panels.sessions}
      </section>

      <section
        id="package-history"
        role="tabpanel"
        aria-labelledby="player-tab-packages"
        hidden={activeTab !== 'packages'}
        className="owner-history-section owner-profile-tabpanel"
      >
        {panels.packages}
      </section>

      <section
        id="payment-history"
        role="tabpanel"
        aria-labelledby="player-tab-payments"
        hidden={activeTab !== 'payments'}
        className="owner-history-section owner-profile-tabpanel"
      >
        {panels.payments}
      </section>
    </div>
  );
}
