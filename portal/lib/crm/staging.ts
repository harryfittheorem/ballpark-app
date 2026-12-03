/** Local fixture authentication. Never authenticates against shared Supabase,
 * never elevates a real user and never runs in a production build. */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { localSQL, literal, previewReady, rehearsalBase, assertUUID, fixtureTenant } from './local';
import type { CRMContext } from './http';
export const stagingCookie = 'crm_staging_session';
type Access = { key: string };
async function access() {
  if (!previewReady()) throw new Error('Isolated staging unavailable');
  return JSON.parse(await readFile(path.join(rehearsalBase, 'staging-access.json'), 'utf8')) as Access;
}
function signature(id: string, key: string) { return createHmac('sha256', key).update(id).digest('hex'); }
function equal(a: string, b: string) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }
export async function stagingContext(request: Request): Promise<CRMContext | null> {
  if (!previewReady()) return null;
  const token = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(`${stagingCookie}=`))?.slice(stagingCookie.length + 1);
  if (!token || !/^[a-f0-9]{48}\.[a-f0-9]{64}$/.test(token)) return null;
  const [id, mac] = token.split('.'), config = await access();
  if (!equal(mac, signature(id, config.key))) return null;
  const actor = await localSQL(`SELECT jsonb_build_object('user_id',a.user_id,'claims',
    custom_access_token_hook(jsonb_build_object('user_id',a.user_id,'claims','{}'::jsonb))->'claims')
    FROM crm_staging_sessions s JOIN crm_staging_accounts a ON a.user_id=s.user_id
    WHERE s.id=${literal(id)}#>>'{}' AND s.expires_at>now() AND a.active;`) as { user_id: string; claims: { app_role: string; tenant_id: string } } | null;
  if (!actor || actor.claims.tenant_id !== fixtureTenant || !['owner','admin','coach'].includes(actor.claims.app_role)) return null;
  const ctx = { preview: true, staging: true, userId: assertUUID(actor.user_id), role: actor.claims.app_role, tenantId: fixtureTenant };
  const locations = await localSQL('SELECT crm_authorized_locations();', ctx);
  return { ...ctx, locations: locations || [] };
}
export async function stagingLogin(request: Request) {
  try {
    const config = await access();
    if (!request.headers.get('content-type')?.includes('application/json')) return Response.json({ error: 'JSON sign-in required' }, { status: 415 });
    const raw = await request.text();
    if (raw.length > 2000) return Response.json({ error: 'Invalid credentials' }, { status: 400 });
    const body = JSON.parse(raw), email = String(body.email || '').trim().toLowerCase(), password = String(body.password || '');
    if (email.length > 180 || password.length > 200) return Response.json({ error: 'Invalid credentials' }, { status: 400 });
    const identity = createHmac('sha256', config.key).update(email).digest('hex');
    const attempts = await localSQL(`INSERT INTO crm_staging_attempts VALUES('${identity}',now(),1)
      ON CONFLICT(identity_hash) DO UPDATE SET attempts=CASE WHEN crm_staging_attempts.window_at<now()-interval '15 minutes' THEN 1 ELSE crm_staging_attempts.attempts+1 END,
      window_at=CASE WHEN crm_staging_attempts.window_at<now()-interval '15 minutes' THEN now() ELSE crm_staging_attempts.window_at END RETURNING attempts;`);
    if (attempts > 10) return Response.json({ error: 'Too many attempts; try again after 15 minutes' }, { status: 429 });
    const account = await localSQL(`SELECT jsonb_build_object('user_id',user_id,'password_hash',password_hash) FROM crm_staging_accounts
      WHERE email=${literal(email)}#>>'{}' AND active;`) as { user_id: string; password_hash: string } | null;
    const [salt, hash] = (account?.password_hash || 'missing:' + '0'.repeat(128)).split(':');
    const digest = scryptSync(password, salt, 64).toString('hex');
    if (!account || !equal(hash, digest)) return Response.json({ error: 'Invalid credentials' }, { status: 401 });
    const id = randomBytes(24).toString('hex');
    await localSQL(`INSERT INTO crm_staging_sessions VALUES('${id}','${assertUUID(account.user_id)}',now()+interval '8 hours'); SELECT true;`);
    return Response.json({ ok: true, redirect: '/crm-staging' }, { headers: {
      'Set-Cookie': `${stagingCookie}=${id}.${signature(id, config.key)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800${request.headers.get('x-forwarded-proto') === 'https' ? '; Secure' : ''}`,
      'Cache-Control': 'no-store',
    } });
  } catch { return Response.json({ error: 'Isolated staging is unavailable; no shared account was changed' }, { status: 503 }); }
}
export async function stagingLogout(request: Request) {
  if (!previewReady()) return Response.json({ error: 'Staging disabled' }, { status: 404 });
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)crm_staging_session=([a-f0-9]{48})\./)?.[1];
  if (token) await localSQL(`DELETE FROM crm_staging_sessions WHERE id='${token}'; SELECT true;`);
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': `${stagingCookie}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`, 'Cache-Control': 'no-store' } });
}
