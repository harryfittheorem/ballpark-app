export const opsScenarios = [
  {
    id: 'OPS-01',
    suite: 'ops',
    title: 'Calendar Hub & Schedule',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/calendar', { settleMs: 900 });
        await harness.visitAndVerify(s, '/owner/schedule', { settleMs: 900 });
        return '/owner/calendar and /owner/schedule rendered cleanly';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'OPS-02',
    suite: 'ops',
    title: 'Facility Settings (Coaches, Settings, Cages, Capacity)',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const routes = ['/owner/coaches', '/owner/settings', '/owner/settings/cages', '/owner/settings/capacity'];
        for (const r of routes) {
          await harness.visitAndVerify(s, r, { settleMs: 600 });
        }
        return `All ${routes.length} facility settings routes rendered cleanly`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'OPS-03',
    suite: 'ops',
    title: 'Marketing & Ad Reporting',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/marketing', { settleMs: 1000 });
        return '/owner/marketing rendered cleanly with zero 5xx';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'OPS-04',
    suite: 'ops',
    title: 'Training Playbook',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/training', { settleMs: 1000 });
        return '/training rendered cleanly with zero 5xx';
      } finally {
        await s.close();
      }
    },
  },
];
