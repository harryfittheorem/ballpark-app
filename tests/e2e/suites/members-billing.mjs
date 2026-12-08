export const membersBillingScenarios = [
  {
    id: 'MEM-01',
    suite: 'members',
    title: 'Members directory & player profile drill-down',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/members', { settleMs: 900 });
        const playerLink = s.page.locator('a[href^="/owner/players/"]').first();
        if ((await playerLink.count()) > 0) {
          const href = await playerLink.getAttribute('href');
          if (href) {
            await harness.visitAndVerify(s, href, { settleMs: 900 });
            return `Members list and player profile (${href}) loaded cleanly`;
          }
        }
        return 'Members directory loaded cleanly (no player links to drill into)';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'MEM-02',
    suite: 'members',
    title: 'Billing, Payments & Revenue Reports',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const routes = ['/owner/billing', '/owner/payments', '/owner/failed-payments', '/owner/revenue-reports'];
        for (const r of routes) {
          await harness.visitAndVerify(s, r, {
            forbidText: ['Application error:', 'Unhandled Runtime Error', 'NaN'],
            settleMs: 700,
          });
        }
        return `All ${routes.length} billing/revenue routes loaded cleanly`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'MEM-03',
    suite: 'members',
    title: 'Retention & Member Health queues',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const routes = ['/owner/at-risk', '/owner/expiring-packs', '/owner/cancellations', '/owner/retention'];
        for (const r of routes) {
          await harness.visitAndVerify(s, r, { settleMs: 700 });
        }
        return `All ${routes.length} retention & member-health routes loaded cleanly`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'MEM-04',
    suite: 'members',
    title: 'Enrollment Kiosk initial screen',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/enroll', { settleMs: 800 });
        return '/owner/enroll rendered step 1 cleanly';
      } finally {
        await s.close();
      }
    },
  },
];
