import { blankCheckout, blankSignup, emptyPipeline } from './money';
import type { MoneyDesk, OwnerState } from './types';

/** Live mode starts empty. Fixture rows stay in `createOwnerState()` for QA preview only. */
export function createEmptyMoney(): MoneyDesk {
  return {
    gapNote: null,
    source: 'live',
    weekLabel: '',
    pointsPerDollar: 100,
    books: [],
    catalog: [],
    taxRateBps: 0,
    billing: {
      taxRateBps: 0,
      stripeConnected: false,
      stripeOnboardingStatus: 'not_connected',
      stripePayoutInterval: null,
    },
    promos: [],
    pipeline: emptyPipeline(),
    pipelineNote: null,
    tasks: [],
    reviews: {
      average: null,
      readyCount: 0,
      unrepliedCount: 0,
      connected: false,
      requestsSent: false,
      replied: false,
    },
    checkout: blankCheckout('', ''),
    drafts: [],
    signup: blankSignup(''),
    waiverId: null,
  };
}

export function createEmptyOwnerState(): OwnerState {
  return {
    locations: [],
    locationId: '',
    coachFilterId: null,
    todayByLocation: {},
    members: [],
    threads: [],
    announcements: [],
    callRecaps: [],
    money: createEmptyMoney(),
    nowIso: null,
  };
}
