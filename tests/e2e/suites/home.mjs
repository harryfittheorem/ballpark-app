export const homeScenarios = [
  {
    id: 'HOME-01',
    suite: 'home',
    title: 'Owner Dashboard KPIs & layout',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const { bodyText } = await harness.visitAndVerify(s, '/owner', {
          forbidText: ['Application error:', 'Unhandled Runtime Error', 'NaN', 'undefined'],
          settleMs: 900,
        });
        const hasNav = await s.page.locator('nav, aside').count();
        if (hasNav === 0) throw new Error('Expected portal sidebar navigation to render on /owner');
        if (bodyText.length < 100) throw new Error('Owner dashboard rendered unexpectedly sparse content');
        return 'Dashboard KPIs and sidebar rendered with zero NaN/undefined/5xx';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'HOME-02',
    suite: 'home',
    title: 'Today & Follow-Up Hub',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/today', {
          forbidText: ['Application error:', 'Unhandled Runtime Error', 'NaN'],
          settleMs: 700,
        });
        await harness.visitAndVerify(s, '/owner/follow-up', {
          forbidText: ['Application error:', 'Unhandled Runtime Error', 'NaN'],
          settleMs: 700,
        });
        return '/owner/today and /owner/follow-up rendered cleanly';
      } finally {
        await s.close();
      }
    },
  },
];
