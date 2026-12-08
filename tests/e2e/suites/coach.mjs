export const coachScenarios = [
  {
    id: 'COACH-01',
    suite: 'coach',
    title: 'Coach Sessions, Schedule & Inbox',
    role: 'coach',
    async run(harness) {
      const s = await harness.openPage('coach');
      try {
        const routes = ['/coach/sessions', '/coach/schedule', '/coach/inbox'];
        for (const r of routes) {
          await harness.visitAndVerify(s, r, { settleMs: 700 });
        }
        return `All ${routes.length} coach core routes rendered cleanly`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'COACH-02',
    suite: 'coach',
    title: 'Coach Assignments, Families & Redemptions',
    role: 'coach',
    async run(harness) {
      const s = await harness.openPage('coach');
      try {
        const routes = ['/coach/assignments', '/coach/families', '/coach/redemptions'];
        for (const r of routes) {
          await harness.visitAndVerify(s, r, { settleMs: 700 });
        }
        return `All ${routes.length} coach secondary routes rendered cleanly`;
      } finally {
        await s.close();
      }
    },
  },
];
