import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TEST_SUPABASE_REF,
  assertSafeRegressionEnvironment,
  blockedHosts,
  findSafetyViolations,
  mentionsSupabaseRef,
  missingGithubSecrets,
  regressionReadiness,
  roleCredentialStatus,
} from './env-guard.mjs';
import { assertAllowlistedTestCard, testCard } from './test-cards.mjs';
import { FRISCO_LOCATION_ID, regressionLocationId } from './member-session.mjs';

const CLEAN = {
  REGRESSION_BASE_URL: 'https://staging.clubhouse.test',
  REGRESSION_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
  STRIPE_SECRET_KEY: 'sk_test_123',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_123',
};

test('a staging URL, staging Supabase project, and test Stripe keys are allowed', () => {
  assert.deepEqual(findSafetyViolations(CLEAN), []);
  assert.doesNotThrow(() => assertSafeRegressionEnvironment(CLEAN));
});

test('an empty environment is allowed and is not a configured staging target', () => {
  assert.deepEqual(findSafetyViolations({}), []);
  const readiness = regressionReadiness({});
  assert.equal(readiness.configured, false);
  assert.match(readiness.notice, /Skipping regression e2e/);
  assert.match(readiness.notice, /REGRESSION_BASE_URL/);
  assert.match(readiness.notice, /REGRESSION_SUPABASE_URL/);
});

test('localhost and loopback portal URLs are allowed', () => {
  for (const base of ['http://127.0.0.1:5000', 'http://localhost:3000', 'http://[::1]:5000']) {
    assert.deepEqual(
      findSafetyViolations({ REGRESSION_BASE_URL: base, E2E_BASE_URL: base }),
      [],
      base,
    );
  }
});

test('the current portal and Supabase project are allowed when the block list is empty', () => {
  for (const base of [
    'https://ih.fittcoaching.ai',
    'http://ih.fittcoaching.ai/owner',
    'https://ballpark-app.replit.app/api/health',
  ]) {
    assert.deepEqual(findSafetyViolations({
      REGRESSION_BASE_URL: base,
      REGRESSION_SUPABASE_URL: `https://${TEST_SUPABASE_REF}.supabase.co`,
    }, { blockedHosts: [], blockedSupabaseRefs: [] }), [], base);
  }
  assert.equal(blockedHosts({}, { blockedHosts: [] }).size, 0);
});

test('a host on the configurable block list is refused', () => {
  const env = { REGRESSION_BLOCKED_HOSTS: 'prod.example.test, ih.fittcoaching.ai' };
  const violations = findSafetyViolations({
    ...env,
    REGRESSION_BASE_URL: 'https://ih.fittcoaching.ai/owner',
  }, { blockedSupabaseRefs: [] });
  assert.match(violations.join('\n'), /blocked host ih.fittcoaching.ai/);
  assert.throws(
    () => assertSafeRegressionEnvironment({}, {
      baseUrl: 'https://future-prod.example.test',
      blockedHosts: ['future-prod.example.test'],
      blockedSupabaseRefs: [],
    }),
    (error) => {
      assert.equal(error.code, 'UNSAFE_REGRESSION_TARGET');
      assert.match(error.message, /future-prod.example.test/);
      return true;
    },
  );
});

test('a blocked Supabase ref is refused and the current test project is not', () => {
  assert.equal(mentionsSupabaseRef(`https://${TEST_SUPABASE_REF}.supabase.co`, TEST_SUPABASE_REF), true);
  assert.deepEqual(findSafetyViolations({
    REGRESSION_SUPABASE_URL: `https://${TEST_SUPABASE_REF}.supabase.co`,
  }, { blockedHosts: [], blockedSupabaseRefs: [] }), []);
  const violations = findSafetyViolations({
    REGRESSION_SUPABASE_URL: 'https://prodprojectrefaaaaaaaa.supabase.co',
  }, { blockedHosts: [], blockedSupabaseRefs: ['prodprojectrefaaaaaaaa'] });
  assert.match(violations.join('\n'), /prodprojectrefaaaaaaaa/);
});

test('live Stripe secret, restricted, and publishable keys are refused without echoing the secret', () => {
  const secret = 'sk_live_super_secret_value';
  const restricted = 'rk_live_super_secret_value';
  const publishable = 'pk_live_super_secret_value';
  const violations = findSafetyViolations({
    STRIPE_SECRET_KEY: secret,
    STRIPE_RESTRICTED_KEY: restricted,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: publishable,
    REGRESSION_BASE_URL: 'https://staging.clubhouse.test',
  });
  assert.equal(violations.length, 3);
  const error = new Error('unset');
  try {
    assertSafeRegressionEnvironment({
      STRIPE_SECRET_KEY: `"${secret}"`,
      EXPO_PUBLIC_STRIPE_KEY: publishable,
    });
  } catch (caught) {
    assert.equal(caught.code, 'UNSAFE_REGRESSION_TARGET');
    assert.equal(caught.message.includes(secret), false);
    assert.equal(caught.message.includes('super_secret_value'), false);
    assert.match(caught.message, /sk_live or rk_live/);
    assert.match(caught.message, /pk_live/);
    return;
  }
  assert.fail(error.message);
});

test('Stripe test keys are allowed', () => {
  assert.deepEqual(
    findSafetyViolations({
      STRIPE_SECRET_KEY: 'sk_test_abc',
      STRIPE_RESTRICTED_KEY: 'rk_test_abc',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
    }),
    [],
  );
});

test('the current test portal is a configured target and is not refused', () => {
  const env = {
    REGRESSION_BASE_URL: 'https://ih.fittcoaching.ai',
    REGRESSION_SUPABASE_URL: `https://${TEST_SUPABASE_REF}.supabase.co`,
    STRIPE_SECRET_KEY: 'sk_test_123',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_123',
  };
  assert.equal(regressionReadiness(env).configured, true);
  assert.doesNotThrow(() => assertSafeRegressionEnvironment(env, { blockedHosts: [], blockedSupabaseRefs: [] }));
});

test('a pk_live key served by the portal is refused and a pk_test key is not', () => {
  const live = findSafetyViolations({}, {
    servedText: '<script>const key = "pk_live_from_the_portal";</script>',
    blockedHosts: [],
    blockedSupabaseRefs: [],
  });
  assert.match(live.join('\n'), /portal response serves a live Stripe publishable key/);
  const testKey = findSafetyViolations({}, {
    servedPublishableKey: 'pk_test_from_the_portal',
    servedText: 'pk_test_from_the_portal',
    blockedHosts: [],
    blockedSupabaseRefs: [],
  });
  assert.deepEqual(testKey, []);
});

test('an allowlisted Stripe test card is accepted and a fake number is refused before use', () => {
  assert.equal(testCard('success'), '4242 4242 4242 4242');
  assert.throws(
    () => assertAllowlistedTestCard('0000000000000000'),
    (error) => {
      assert.equal(error.code, 'UNALLOWLISTED_TEST_CARD');
      assert.equal(error.message.includes('0000000000000000'), false);
      return true;
    },
  );
  const violations = findSafetyViolations({
    REGRESSION_CARD_NUMBER: '0000 0000 0000 0000',
  }, { blockedHosts: [], blockedSupabaseRefs: [] });
  assert.match(violations.join('\n'), /not an official Stripe test card/);
  const locationId = findSafetyViolations({
    REGRESSION_LOCATION_ID: 'a1180001-0000-0000-0000-000000000002',
  }, { blockedHosts: [], blockedSupabaseRefs: [] });
  assert.deepEqual(locationId, []);
});

test('CI names each missing GitHub secret', () => {
  const missing = missingGithubSecrets({});
  assert.equal(missing.length, 8);
  for (const name of [
    'REGRESSION_OWNER_PASSWORD',
    'REGRESSION_FRONT_DESK_PASSWORD',
    'REGRESSION_COACH_PASSWORD',
    'REGRESSION_MEMBER_PASSWORD',
  ]) {
    assert.equal(missing.some((secret) => secret.name === name), false, name);
  }
  assert.ok(missing.some((secret) => secret.name === 'REGRESSION_STRIPE_SECRET_KEY'));
  assert.ok(missing.some((secret) => secret.name === 'REGRESSION_SUPABASE_SERVICE_ROLE_KEY'));
});

test('role credentials report the missing names and never require a live key', () => {
  const missing = roleCredentialStatus('owner', {});
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missing, [
    'REGRESSION_OWNER_EMAIL',
    'REGRESSION_SUPABASE_URL',
    'REGRESSION_SUPABASE_ANON_KEY',
    'REGRESSION_SUPABASE_SERVICE_ROLE_KEY',
  ]);
  const ready = roleCredentialStatus('front_desk', {
    REGRESSION_FRONT_DESK_EMAIL: 'front.desk@staging.test',
    REGRESSION_FRONT_DESK_PASSWORD: 'from-secret-store',
    REGRESSION_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    REGRESSION_SUPABASE_ANON_KEY: 'anon',
    REGRESSION_SUPABASE_SERVICE_ROLE_KEY: 'service',
  });
  assert.equal(ready.ok, true);
  assert.equal(ready.email, 'front.desk@staging.test');
});

test('a GitHub runner id is not treated as a card number', () => {
  const violations = findSafetyViolations({
    ...CLEAN,
    RUNNER_TRACKING_ID: 'github_4000-1111-2222-3333',
  });
  assert.equal(violations.some((line) => line.includes('RUNNER_TRACKING_ID')), false);
  const configured = findSafetyViolations({
    ...CLEAN,
    REGRESSION_CARD_NOTE: '4000-1111-2222-3333',
  });
  assert.equal(configured.some((line) => line.includes('REGRESSION_CARD_NOTE')), true);
});

test('the member location defaults to Frisco Academy', () => {
  assert.equal(FRISCO_LOCATION_ID, 'a1180001-0000-0000-0000-000000000002');
  assert.equal(regressionLocationId({}), FRISCO_LOCATION_ID);
  assert.equal(regressionLocationId({ REGRESSION_LOCATION_ID: '  a1180001-0000-0000-0000-000000000009  ' }), 'a1180001-0000-0000-0000-000000000009');
});
