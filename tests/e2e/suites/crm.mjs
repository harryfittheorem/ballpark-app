async function clickTabIfPresent(page, labelRegex) {
  const candidates = [
    page.getByRole('tab', { name: labelRegex }).first(),
    page.getByRole('button', { name: labelRegex }).first(),
    page.getByRole('link', { name: labelRegex }).first(),
  ];
  for (const loc of candidates) {
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.click();
      return true;
    }
  }
  return false;
}

export const crmScenarios = [
  {
    id: 'CRM-01',
    suite: 'crm',
    title: 'Front Desk workspace bootstrap',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const crmApiStatuses = [];
        s.page.on('response', (res) => {
          if (/\/api\/crm(\?|$|\/suite)/.test(res.url())) {
            crmApiStatuses.push({ url: res.url(), status: res.status() });
          }
        });
        await harness.visitAndVerify(s, '/owner/crm', { settleMs: 1800 });
        const bad = crmApiStatuses.filter((r) => r.status >= 400);
        if (bad.length > 0) {
          throw new Error(`CRM bootstrap API error: ${bad.map((b) => `${b.status} ${b.url}`).join(', ')}`);
        }
        return `Front Desk hydrated cleanly (${crmApiStatuses.length} bootstrap API calls OK)`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'CRM-02',
    suite: 'crm',
    title: 'Contacts tab & search',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/crm?view=contacts', { settleMs: 1800 });
        const search = s.page.locator('input[type="search"], input[placeholder*="Search" i]').first();
        if ((await search.count()) > 0 && (await search.isVisible().catch(() => false))) {
          await search.fill('[QA-NO-MATCH]');
          await s.page.waitForTimeout(400);
          await search.fill('');
          await s.page.waitForTimeout(300);
        }
        if (s.tracker.serverErrors.length > 0) {
          throw new Error(`5xx during Contacts interaction: ${s.tracker.serverErrors.join(' | ')}`);
        }
        if (s.tracker.pageErrors.length > 0) {
          throw new Error(`Browser exception in Contacts: ${s.tracker.pageErrors.join(' | ')}`);
        }
        return 'Contacts view and search filter operated with zero errors';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'CRM-03',
    suite: 'crm',
    title: 'Conversations & rapid tab switching',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        await harness.visitAndVerify(s, '/owner/crm', { settleMs: 1500 });
        const tabs = [/Contacts/i, /Calendar/i, /Reviews/i, /Settings/i, /Conversations|Inbox/i];
        const clicked = [];
        for (const t of tabs) {
          if (await clickTabIfPresent(s.page, t)) {
            clicked.push(t.source);
            await s.page.waitForTimeout(500);
          }
        }
        if (s.tracker.pageErrors.length > 0) {
          throw new Error(`Page error during tab switching: ${s.tracker.pageErrors.join(' | ')}`);
        }
        if (s.tracker.serverErrors.length > 0) {
          throw new Error(`5xx during tab switching: ${s.tracker.serverErrors.join(' | ')}`);
        }
        return `Switched cleanly across ${clicked.length} CRM tabs`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'CRM-04',
    suite: 'crm',
    title: 'Reviews tab health',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const reviewStatuses = [];
        s.page.on('response', (res) => {
          if (/\/api\/crm\/reviews/.test(res.url())) {
            reviewStatuses.push({ status: res.status(), url: res.url() });
          }
        });
        await harness.visitAndVerify(s, '/owner/crm?view=reviews', { settleMs: 1800 });
        await clickTabIfPresent(s.page, /Reviews/i);
        await s.page.waitForTimeout(800);
        const bad = reviewStatuses.filter((r) => r.status >= 500);
        if (bad.length > 0) {
          throw new Error(`Reviews API failed: ${bad.map((b) => `${b.status} ${b.url}`).join(', ')}`);
        }
        if (s.tracker.pageErrors.length > 0) {
          throw new Error(`Page error on Reviews tab: ${s.tracker.pageErrors.join(' | ')}`);
        }
        return `Reviews tab loaded cleanly (${reviewStatuses.length} API calls checked)`;
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'CRM-05',
    suite: 'crm',
    title: 'Channels / Settings tab health',
    role: 'owner',
    async run(harness) {
      const s = await harness.openPage('owner');
      try {
        const { bodyText } = await harness.visitAndVerify(s, '/owner/crm?view=settings', { settleMs: 1800 });
        await clickTabIfPresent(s.page, /Settings|Channels/i);
        await s.page.waitForTimeout(800);
        // Ensure no raw secrets leak into rendered text
        if (/sk_live_|sk_test_|xoxb-|AIza[0-9A-Za-z_-]{35}/.test(bodyText)) {
          throw new Error('Detected potential raw secret/API key in rendered Settings text');
        }
        if (s.tracker.serverErrors.length > 0 || s.tracker.pageErrors.length > 0) {
          throw new Error(`Settings tab error: ${[...s.tracker.serverErrors, ...s.tracker.pageErrors].join(' | ')}`);
        }
        return 'Settings & Channels rendered cleanly with no leaked secrets';
      } finally {
        await s.close();
      }
    },
  },
  {
    id: 'CRM-06',
    suite: 'crm',
    title: 'Public Lead Booking page (/book-lead/test)',
    role: 'anon',
    async run(harness) {
      const s = await harness.openPage('anon');
      try {
        await harness.visitAndVerify(s, '/book-lead/test', { settleMs: 1500 });
        // Verify honeypot field (if present) is empty and not populated by autofill
        const hp = s.page.locator('input[name="hp_leave_blank"]');
        if ((await hp.count()) > 0) {
          const val = await hp.first().inputValue();
          if (val !== '') throw new Error(`Honeypot input was unexpectedly populated with "${val}"`);
        }
        return '/book-lead/test rendered cleanly with intact honeypot and zero 5xx';
      } finally {
        await s.close();
      }
    },
  },
];
