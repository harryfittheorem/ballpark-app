/**
 * Role sessions for the regression Playwright suite.
 * Magic links are created only after the safety guard accepts the target.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { buildSupabaseCookies } from '../e2e/harness.mjs';
import { assertSafeRegressionEnvironment, roleCredentialStatus } from './env-guard.mjs';

const ROLE_EMAIL_KEYS = {
  owner: 'REGRESSION_OWNER_EMAIL',
  front_desk: 'REGRESSION_FRONT_DESK_EMAIL',
  member: 'REGRESSION_MEMBER_EMAIL',
  coach: 'REGRESSION_COACH_EMAIL',
};

export const ROLE_FIXTURES = ['ownerPage', 'frontDeskPage', 'memberPage'];

export async function createRoleSession(role, env = process.env) {
  assertSafeRegressionEnvironment(env);
  const creds = roleCredentialStatus(role, env);
  if (!creds.ok) {
    throw new Error(`Missing regression credentials: ${creds.missing.join(', ')}`);
  }
  if (!ROLE_EMAIL_KEYS[role]) throw new Error(`Unknown regression role: ${role}`);

  const admin = createClient(creds.supabaseUrl, creds.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data: link, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: creds.email,
  });
  if (error || !link?.properties?.hashed_token) {
    throw new Error(`Could not generate a staging magic link for ${role}: ${error?.message ?? 'missing token'}`);
  }

  const client = createClient(creds.supabaseUrl, creds.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data, error: verifyError } = await client.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: 'magiclink',
  });
  if (verifyError || !data?.session) {
    throw new Error(`Could not verify the staging session for ${role}: ${verifyError?.message ?? 'no session'}`);
  }
  return data.session;
}

export async function cookiesForRole(role, baseUrl, env = process.env) {
  const creds = roleCredentialStatus(role, env);
  const session = await createRoleSession(role, env);
  return buildSupabaseCookies(session, baseUrl, creds.supabaseUrl);
}
