export const authScenarios = [
  {
    id: 'AUTH-01',
    suite: 'auth',
    title: 'Unauthenticated route protection',
    role: 'anon',
    async run(harness) {
      const s = await harness.openPage('anon');
      try {
        const protectedRoutes = ['/owner', '/owner/crm', '/admin', '/coach/sessions'];
        for (const route of protectedRoutes) {
          await harness.visitAndVerify(s, route, {
            allowRedirectTo: /\/login/,
            settleMs: 300,
          });
        }
        return `All ${protectedRoutes.length} protected routes redirected to /login cleanly`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'AUTH-02',
    suite: 'auth',
    title: 'Owner sign-in & single-location pilot lock',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner', { settleMs: 800 });
        // Single active location (Plano Training Center) should hide the location switcher
        const switcherCount = await s.page.locator('select[aria-label*="Location" i], select[aria-label*="Facility" i]').count();
        if (switcherCount > 0) {
          throw new Error(`Expected single-location pilot to hide top-level location switcher, found ${switcherCount}`);
        }
        return 'Owner authenticated cleanly; single-location switcher hidden';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'AUTH-03',
    suite: 'auth',
    title: 'Coach role boundary enforcement',
    role: 'coach',
    async run(harness) {
      const s = await harness.openPage('coach');
      try {
        await harness.visitAndVerify(s, '/owner', {
          allowRedirectTo: /\/(coach|login|logout)/,
          settleMs: 400,
        });
        await harness.visitAndVerify(s, '/admin', {
          allowRedirectTo: /\/(coach|login|logout)/,
          settleMs: 400,
        });
        return 'Coach blocked from /owner and /admin';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'AUTH-04',
    suite: 'auth',
    title: 'Public health & legal pages',
    role: 'anon',
    async run(harness) {
      const res = await fetch(`${harness.baseUrl}/api/health`);
      if (!res.ok) throw new Error(`/api/health returned ${res.status}`);
      const json = await res.json();
      if (!json?.ok) throw new Error(`/api/health body was not { ok: true }: ${JSON.stringify(json)}`);

      const s = await harness.openPage('anon');
      try {
        await harness.visitAndVerify(s, '/privacy', { settleMs: 300 });
        await harness.visitAndVerify(s, '/support', { settleMs: 300 });
        return '/api/health, /privacy, and /support all returned 200';
      } finally {
        await s.close();
      }
    },
  },
];
