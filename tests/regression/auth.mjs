/**
 * Role sessions for the regression suite.
 * Passwords are read only from REGRESSION_*_PASSWORD. They are never logged.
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

export async function signInRole(role, env = process.env) {
  assertSafeRegressionEnvironment(env);
  const creds = roleCredentialStatus(role, env);
  if (!creds.ok) {
    throw new Error(`Missing regression credentials: ${creds.missing.join(', ')}`);
  }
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

export async function createRoleSession(role, env = process.env) {
  const { session } = await signInRole(role, env);
  return session;
}

export async function cookiesForRole(role, baseUrl, env = process.env) {
  const creds = roleCredentialStatus(role, env);
  const session = await createRoleSession(role, env);
  return buildSupabaseCookies(session, baseUrl, creds.supabaseUrl);
}
