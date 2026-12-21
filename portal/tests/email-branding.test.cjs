const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '../..');
const PORTAL_ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath, extraMocks = {}) {
  const fullPath = path.join(PORTAL_ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(fullPath);

  function customRequire(specifier) {
    if (Object.prototype.hasOwnProperty.call(extraMocks, specifier)) {
      return extraMocks[specifier];
    }
    let resolved = null;
    if (specifier.startsWith('@/')) {
      const candidate = path.join(PORTAL_ROOT, specifier.slice(2));
      if (fs.existsSync(candidate + '.ts')) resolved = path.relative(PORTAL_ROOT, candidate + '.ts');
      else if (fs.existsSync(path.join(candidate, 'index.ts'))) resolved = path.relative(PORTAL_ROOT, path.join(candidate, 'index.ts'));
    } else if (specifier.startsWith('.')) {
      const candidate = path.resolve(dir, specifier);
      if (fs.existsSync(candidate + '.ts')) resolved = path.relative(PORTAL_ROOT, candidate + '.ts');
      else if (fs.existsSync(candidate)) resolved = path.relative(PORTAL_ROOT, candidate);
    }
    if (resolved) {
      return loadTsModule(resolved, extraMocks);
    }
    return require(specifier);
  }

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(customRequire, mod, mod.exports, fullPath, dir);
  return mod.exports;
}

function makeFakeSupabase(tables = {}, throwTables = new Set()) {
  return {
    from(table) {
      let filterCol = null;
      let filterVal = null;
      const chain = {
        select() { return chain; },
        eq(col, val) { filterCol = col; filterVal = val; return chain; },
        maybeSingle() {
          if (throwTables.has(table)) {
            return Promise.reject(new Error(`simulated failure on ${table}`));
          }
          const rows = tables[table] ?? [];
          const match = filterCol
            ? rows.find((r) => r[filterCol] === filterVal) ?? null
            : rows[0] ?? null;
          return Promise.resolve({ data: match, error: null });
        },
        single() {
          return chain.maybeSingle();
        },
      };
      return chain;
    },
  };
}

test('Light and Dark palettes align with portal/app/theme.css Obsidian & Gold tokens', () => {
  const emailTheme = loadTsModule('lib/emailTheme.ts');
  const themeCss = fs.readFileSync(path.join(PORTAL_ROOT, 'app/theme.css'), 'utf8');

  assert.equal(emailTheme.DEFAULT_EMAIL_THEME, 'light');
  assert.equal(emailTheme.normalizeEmailTheme(undefined), 'light');
  assert.equal(emailTheme.normalizeEmailTheme('invalid'), 'light');
  assert.equal(emailTheme.normalizeEmailTheme('dark'), 'dark');
  assert.equal(emailTheme.normalizeEmailTheme('light'), 'light');

  const light = emailTheme.getEmailPalette('light');
  const dark = emailTheme.getEmailPalette('dark');

  // Verify key tokens are sourced directly from portal/app/theme.css
  assert.equal(light.canvas, '#f7f6f2');
  assert.equal(light.surface, '#ffffff');
  assert.equal(light.surface2, '#f2efe8');
  assert.equal(light.accent, '#8a5f14');
  assert.equal(light.headerBg, '#141311');
  assert.equal(light.headerGold, '#e5b85b');

  assert.equal(dark.canvas, '#0f0e0d');
  assert.equal(dark.surface, '#181715');
  assert.equal(dark.surface2, '#211f1c');
  assert.equal(dark.accent, '#e5b85b');
  assert.equal(dark.ctaBg, '#e5b85b');
  assert.equal(dark.ctaText, '#14120e');

  for (const hex of ['#f7f6f2', '#f2efe8', '#8a5f14', '#141311', '#0f0e0d', '#181715', '#211f1c', '#e5b85b']) {
    assert.ok(themeCss.toLowerCase().includes(hex), `Expected ${hex} to exist in portal/app/theme.css`);
  }
});

test('renderEmailLayout renders Light and Dark themes with dynamic branding, logo fallback, and XSS escaping', () => {
  const emailTheme = loadTsModule('lib/emailTheme.ts');

  const lightHtml = emailTheme.renderEmailLayout({
    theme: 'light',
    businessName: 'Summit Sluggers <Academy>',
    locationName: 'Northside Cage',
    logoUrl: 'https://cdn.example.com/logo.png',
    eyebrow: 'Booking Confirmed',
    heading: "You're all set!",
    paragraphs: ['Hi Jordan,', 'Your cage rental is confirmed for Friday at 5:00 PM.'],
    details: [
      { label: 'Athlete', value: 'Alex <script>alert(1)</script>' },
      { label: 'Total', value: '$75.00', emphasize: true, tone: 'accent' },
    ],
    callout: { title: 'Reminder', text: 'Arrive 10 minutes early.', tone: 'info' },
    cta: { label: 'Open in App', url: 'ballpark://bookings/123' },
  });

  // Light palette colors present
  assert.ok(lightHtml.includes('#f7f6f2'), 'Light canvas color missing');
  assert.ok(lightHtml.includes('#ffffff'), 'Light surface color missing');
  assert.ok(lightHtml.includes('#8a5f14'), 'Light accent color missing');
  // Logo rendered when valid https URL
  assert.ok(lightHtml.includes('<img src="https://cdn.example.com/logo.png"'), 'Logo img missing');
  // Dynamic business name + location, no legacy Ballpark/IHBA copy
  assert.ok(lightHtml.includes('Summit Sluggers &lt;Academy&gt;'), 'Escaped business name missing');
  assert.ok(lightHtml.includes('Northside Cage'), 'Location name missing');
  assert.ok(!lightHtml.includes('<script>'), 'XSS payload was not escaped');
  assert.ok(!/infinite hitting baseball academy/i.test(lightHtml), 'Legacy hardcoded footer leaked');
  assert.ok(!/BALLPARK SPORTS/i.test(lightHtml), 'Legacy BALLPARK SPORTS header leaked');
  // Deep link preserved for CTA
  assert.ok(lightHtml.includes('href="ballpark://bookings/123"'), 'App deep link CTA missing');

  // Dark theme + unsafe logo URL falls back to styled wordmark
  const darkHtml = emailTheme.renderEmailLayout({
    theme: 'dark',
    businessName: 'Coastal Batting Lab',
    logoUrl: 'javascript:alert(1)',
    heading: 'Payment Receipt',
    paragraphs: ['Thanks for visiting Coastal Batting Lab.'],
    cta: { label: 'View Receipt', url: 'https://portal.example.com/receipt/1' },
  });

  assert.ok(darkHtml.includes('#0f0e0d'), 'Dark canvas color missing');
  assert.ok(darkHtml.includes('#181715'), 'Dark surface color missing');
  assert.ok(darkHtml.includes('#e5b85b'), 'Dark gold accent missing');
  assert.ok(darkHtml.includes('#14120e'), 'Dark CTA text color missing');
  assert.ok(!darkHtml.includes('<img'), 'Unsafe logoUrl must not render an <img> tag');
  assert.ok(!darkHtml.includes('javascript:alert'), 'Unsafe logoUrl leaked into HTML');
  assert.ok(darkHtml.includes('Coastal Batting Lab'), 'Wordmark fallback missing');
});

test('resolveEmailBranding enforces logo fallback priority and graceful DB degradation', async () => {
  const email = loadTsModule('lib/email.ts');

  // 1. Facility logo takes precedence over network logo; dark theme from tenant_config
  const dbFacilityLogo = makeFakeSupabase({
    tenant_config: [
      {
        tenant_id: email.HQ_PRIMARY_TENANT_ID,
        network_name: 'National Network',
        network_logo_url: 'https://cdn.example.com/network.png',
        email_theme: 'dark',
      },
    ],
    tenants: [
      {
        id: 'tenant-1',
        name: 'Clearwater Facility',
        brand_logo_url: 'https://cdn.example.com/facility.png',
      },
    ],
    locations: [
      { id: 'loc-1', name: 'Clearwater Main', email: 'desk@clearwater.test' },
    ],
  });

  const resolved1 = await email.resolveEmailBranding(dbFacilityLogo, {
    tenantId: 'tenant-1',
    locationId: 'loc-1',
  });
  assert.equal(resolved1.theme, 'dark');
  assert.equal(resolved1.logoUrl, 'https://cdn.example.com/facility.png');
  assert.equal(resolved1.businessName, 'Clearwater Facility');
  assert.equal(resolved1.locationName, 'Clearwater Main');
  assert.equal(resolved1.replyToEmail, 'desk@clearwater.test');

  // 2. Falls back to network logo when facility has no brand_logo_url
  const dbNetworkFallback = makeFakeSupabase({
    tenant_config: [
      {
        tenant_id: email.HQ_PRIMARY_TENANT_ID,
        network_name: 'National Network',
        network_logo_url: 'https://cdn.example.com/network.png',
        email_theme: 'light',
      },
    ],
    tenants: [{ id: 'tenant-2', name: 'Tampa Facility', brand_logo_url: null }],
  });
  const resolved2 = await email.resolveEmailBranding(dbNetworkFallback, { tenantId: 'tenant-2' });
  assert.equal(resolved2.theme, 'light');
  assert.equal(resolved2.logoUrl, 'https://cdn.example.com/network.png');
  assert.equal(resolved2.businessName, 'Tampa Facility');

  // 3. Falls back to null logo (wordmark) & default light theme when both logos are missing or DB errors
  const dbError = makeFakeSupabase({}, new Set(['tenant_config', 'tenants', 'locations']));
  const resolved3 = await email.resolveEmailBranding(dbError, {
    tenantId: 'tenant-3',
    fallbackBusinessName: 'Fallback Club',
  });
  assert.equal(resolved3.theme, 'light');
  assert.equal(resolved3.logoUrl, null);
  assert.equal(resolved3.businessName, 'Fallback Club');
});

test('Portal receipt, spend-alert, and follow-up builders honor Light and Dark themes', () => {
  const posCalc = loadTsModule('lib/pos/calculations.ts');
  const spendAlert = loadTsModule('lib/crm/ai-bots/spend-alert-email.ts');
  const followupStore = loadTsModule('lib/followupEmailStore.ts');

  const receiptDark = posCalc.buildPosReceiptEmail({
    orderId: '12345678-90ab-cdef-1234-567890abcdef',
    businessName: 'Emerald Coast Training',
    locationName: 'Destin',
    customerName: 'Sam',
    items: [{ name: 'Cage Pass', quantity: 1, unitPriceCents: 4500, lineTotalCents: 4500 }],
    subtotalCents: 4500,
    discountCents: 0,
    taxCents: 0,
    totalCents: 4500,
    paymentMethod: 'card',
    cardBrand: 'Visa',
    cardLast4: '4242',
    paidAtIso: '2026-12-20T18:00:00.000Z',
    theme: 'dark',
    logoUrl: 'https://cdn.example.com/emerald.png',
  });
  assert.ok(receiptDark.html.includes('#0f0e0d'));
  assert.ok(receiptDark.html.includes('Emerald Coast Training'));
  assert.ok(receiptDark.html.includes('https://cdn.example.com/emerald.png'));
  assert.ok(receiptDark.text.includes('12345678'));

  const alertLight = spendAlert.alertEmailContent(
    {
      id: 'alert-1',
      kind: 'warning',
      scope: 'bot',
      period: 'month',
      limit_usd: 50,
      spent_usd: 40,
      on_cap: 'pause_handoff',
      bot_name: 'Front Desk Bot',
      location_name: 'Destin',
      recipients: ['owner@example.com'],
    },
    {
      theme: 'light',
      businessName: 'Emerald Coast Training',
    },
  );
  assert.ok(alertLight.html.includes('#f7f6f2'));
  assert.ok(alertLight.html.includes('Emerald Coast Training'));
  assert.ok(alertLight.text.includes('$40.00'));

  const followupDark = followupStore.buildFollowUpEmailTemplate(
    'at_risk',
    {
      parentName: 'Taylor',
      memberName: 'Jordan',
    },
    'Emerald Coast Training',
    {
      theme: 'dark',
      logoUrl: 'https://cdn.example.com/emerald.png',
    },
  );
  assert.ok(followupDark.html.includes('#0f0e0d'));
  assert.ok(followupDark.html.includes('Emerald Coast Training'));
  assert.ok(followupDark.html.includes('Jordan'));
});

test('Edge Function shared email helper mirrors portal Obsidian & Gold palettes and all 13 functions are migrated', () => {
  const emailTheme = loadTsModule('lib/emailTheme.ts');
  const edgeEmailSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/functions/_shared/email.ts'),
    'utf8',
  );

  // Verify every Light and Dark hex token from portal/lib/emailTheme.ts appears in Edge Function mirror
  for (const theme of ['light', 'dark']) {
    const palette = emailTheme.getEmailPalette(theme);
    for (const [key, val] of Object.entries(palette)) {
      if (typeof val === 'string' && val.startsWith('#')) {
        assert.ok(
          edgeEmailSrc.includes(`'${val}'`),
          `Edge Function _shared/email.ts missing ${theme}.${key} token ${val}`,
        );
      }
    }
  }

  for (const fnName of [
    'renderEmailLayout',
    'resolveEmailBranding',
    'getEmailPalette',
    'normalizeEmailTheme',
    'sanitizeEmailUrl',
    'escapeEmailHtml',
  ]) {
    assert.ok(edgeEmailSrc.includes(`export function ${fnName}`) || edgeEmailSrc.includes(`export async function ${fnName}`),
      `Edge Function _shared/email.ts missing export ${fnName}`);
  }

  const edgeFunctions = [
    'booking-confirmation',
    'collect-scheduled-charges',
    'enforce-payment-pause',
    'notify-cancel-requested',
    'notify-waiver-signed',
    'pause-membership',
    'process-membership-cancellations',
    'promote-waitlist',
    'request-membership-upgrade',
    'resume-paused-memberships',
    'send-booking-reminders',
    'send-coach-video-notification',
    'stripe-webhook',
  ];

  for (const fn of edgeFunctions) {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/functions', fn, 'index.ts'),
      'utf8',
    );
    assert.ok(src.includes('renderEmailLayout'), `${fn} must use renderEmailLayout`);
    assert.ok(src.includes('resolveEmailBranding'), `${fn} must use resolveEmailBranding`);
    assert.ok(!/#1C1B1A|#2D2B2A|#F1E5AD/i.test(src), `${fn} still has legacy Ballpark hex colors`);
    assert.ok(!/BALLPARK SPORTS/i.test(src), `${fn} still has hardcoded BALLPARK SPORTS header`);
    assert.ok(!/Infinite Hitting Baseball Academy/i.test(src), `${fn} still has hardcoded Infinite Hitting Baseball Academy footer`);
  }
});

test('HQ Settings migration, API route, and UI expose email_theme selector and live preview', () => {
  const migrationSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/20270103000000_hq_email_theme.sql'),
    'utf8',
  );
  assert.ok(migrationSrc.includes('email_theme'));
  assert.ok(migrationSrc.includes("DEFAULT 'light'"));
  assert.ok(migrationSrc.includes("('light', 'dark')"));

  const apiSrc = fs.readFileSync(
    path.join(PORTAL_ROOT, 'app/api/hq/settings/route.ts'),
    'utf8',
  );
  assert.ok(apiSrc.includes('email_theme'), 'HQ settings API must handle email_theme');
  assert.ok(apiSrc.includes('emailTheme must be "light" or "dark"'), 'HQ settings API must validate emailTheme');

  const uiSrc = fs.readFileSync(
    path.join(PORTAL_ROOT, 'app/hq/settings/HQSettingsContent.tsx'),
    'utf8',
  );
  assert.ok(uiSrc.includes('Obsidian & Gold (Light)'), 'HQ settings UI missing Light option');
  assert.ok(uiSrc.includes('Obsidian & Gold (Dark)'), 'HQ settings UI missing Dark option');
  assert.ok(uiSrc.includes('Email Theme'), 'HQ settings UI missing Email Theme section');
  assert.ok(uiSrc.includes('getEmailPalette'), 'HQ settings UI missing live preview palette');
});
