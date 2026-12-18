import { test } from 'node:test';
import assert from 'node:assert/strict';
import { E2EHarness } from '../e2e/harness.mjs';

const PRODUCTION_URL = 'https://exjcwvvglthnxerzpukw.supabase.co';

function withEnv(values, fn) {
  const previous = new Map();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('the e2e harness allows the current test portal and refuses a configured blocked host', () => {
  assert.throws(
    () => new E2EHarness({ baseUrl: 'https://ih.fittcoaching.ai' }),
    (error) => {
      assert.equal(error.code, undefined);
      assert.match(error.message, /SUPABASE_SERVICE_ROLE_KEY|required/);
      assert.equal(/REFUSING TO RUN/.test(error.message), false);
      return true;
    },
  );
  withEnv({ REGRESSION_BLOCKED_HOSTS: 'ih.fittcoaching.ai' }, () => {
    assert.throws(
      () => new E2EHarness({ baseUrl: 'https://ih.fittcoaching.ai' }),
      (error) => {
        assert.equal(error.code, 'UNSAFE_REGRESSION_TARGET');
        assert.match(error.message, /blocked host ih.fittcoaching.ai/);
        return true;
      },
    );
  });
});

test('the e2e harness allows the shared test Supabase project', () => {
  withEnv({
    EXPO_PUBLIC_SUPABASE_URL: PRODUCTION_URL,
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-not-a-live-key',
  }, () => {
    assert.doesNotThrow(() => new E2EHarness({ baseUrl: 'http://127.0.0.1:5000' }));
  });
});

test('the e2e harness refuses a live Stripe key even for localhost', () => {
  withEnv({ STRIPE_SECRET_KEY: 'sk_live_not_a_real_key' }, () => {
    assert.throws(
      () => new E2EHarness({ baseUrl: 'http://127.0.0.1:5000' }),
      (error) => {
        assert.match(error.message, /live Stripe secret/);
        assert.equal(error.message.includes('not_a_real_key'), false);
        return true;
      },
    );
  });
});
