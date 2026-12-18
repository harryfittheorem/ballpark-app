/**
 * Role sessions for the regression suite.
 * Owner, front desk, and coach use a service-role magic link.
 * A password is optional: when REGRESSION_*_PASSWORD is set, that role
 * signs in with it instead. Passwords are never logged.
 * The member booking specs sign in with REGRESSION_MEMBER_PASSWORD.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { buildSupabaseCookies } from '../e2e/harness.mjs';
import { assertSafeRegressionEnvironment, roleCredentialStatus } from './env-guard.mjs';

export const ROLE_FIXTURES = ['ownerPage', 'frontDeskPage', 'memberPage'];

export function regressionAuthClient(creds) {
  return createClient(creds.supabaseUrl, creds.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

async function magicLinkSession(role, creds) {
  const admin = createClient(creds.supabaseUrl, creds.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data: link, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: creds.email,
  });
  if (error || !link?.properties?.hashed_token) {
    throw new Error(`Could not generate a test magic link for ${role}: ${error?.message ?? 'missing token'}`);
  }
  const client = regressionAuthClient(creds);
  const { data, error: verifyError } = await client.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: 'magiclink',
  });
  if (verifyError || !data?.session) {
    throw new Error(`Could not verify the test session for ${role}: ${verifyError?.message ?? 'no session'}`);
  }
  return { client, session: data.session };
}

/**
 * Returns the signed-in client and session. RPC calls must use this client.
 */
export async function signInRole(role, env = process.env) {
  assertSafeRegressionEnvironment(env);
  const creds = roleCredentialStatus(role, env);
  if (!creds.ok) {
    throw new Error(`Missing regression credentials: ${creds.missing.join(', ')}`);
  }
  if (creds.password) {
    const client = regressionAuthClient(creds);
    const { data, error } = await client.auth.signInWithPassword({
      email: creds.email,
      password: creds.password,
    });
    if (error || !data?.session) {
      throw new Error(`Could not sign in the ${role} test account: ${error?.message ?? 'no session'}`);
    }
    return { client, session: data.session };
  }
  return magicLinkSession(role, creds);
}

export async function createRoleSession(role, env = process.env) {
  const signedIn = await signInRole(role, env);
  return signedIn.session;
}

export async function cookiesForRole(role, baseUrl, env = process.env) {
  const creds = roleCredentialStatus(role, env);
  const session = await createRoleSession(role, env);
  return buildSupabaseCookies(session, baseUrl, creds.supabaseUrl);
}
