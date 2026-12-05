import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { GlassAlert, GlassPanel, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole } from '@/lib/auth';
import { checkConsentRequest } from '@/lib/agent/consent';
import { CAPABILITY_GROUPS } from '@/lib/agent/scopes';

export const dynamic = 'force-dynamic';

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', admin: 'Admin', coach: 'Coach', super_admin: 'HQ' };

export default async function AuthorizeAgentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto')?.split(',')[0] ?? 'https'}://${h.get('x-forwarded-host')?.split(',')[0] ?? h.get('host')}`;
  const check = await checkConsentRequest(params, origin);
  if (!check.ok) {
    if (check.redirect) redirect(check.redirect);
    return (
      <GlassPublicFrame showBrand>
        <GlassPanel><GlassAlert role="alert">{check.message}</GlassAlert></GlassPanel>
      </GlassPublicFrame>
    );
  }

  const { user, session } = await getRequestAuth();
  if (!user || !session) {
    const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === 'string')).toString();
    redirect(`/login?reason=unauthenticated&next=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  }
  let role: string = readAppRole(session);
  if (role === 'parent' && typeof user.app_metadata?.app_role === 'string') role = user.app_metadata.app_role;
  const req = check.request;
  const host = new URL(req.redirectUri).host;

  if (!ROLE_LABEL[role]) {
    return (
      <GlassPublicFrame showBrand>
        <GlassPanel><GlassAlert role="alert">Only staff accounts can connect an agent to Clubhouse.</GlassAlert></GlassPanel>
      </GlassPublicFrame>
    );
  }

  return (
    <GlassPublicFrame showBrand>
      <GlassPanel>
        <form method="post" action="/api/oauth/authorize" className="space-y-4">
          <h1 className="text-xl font-semibold">Connect “{req.clientName}”</h1>
          <p className="text-sm">
            Signed in as <strong>{user.email}</strong> ({ROLE_LABEL[role]}). After you approve, this agent can do anything
            your account can currently do in Clubhouse, without asking you to confirm in the portal. If your role or
            locations change, the agent’s access changes with them.
          </p>
          <p className="text-sm">
            It will return to <strong>{host}</strong>. It never receives your password, card numbers or other
            services’ keys. Families’ texting consent, opt-outs and payment rules still apply.
          </p>
          <input type="hidden" name="client_id" value={req.clientId} />
          <input type="hidden" name="redirect_uri" value={req.redirectUri} />
          <input type="hidden" name="code_challenge" value={req.codeChallenge} />
          <input type="hidden" name="resource" value={req.resource} />
          {req.state ? <input type="hidden" name="state" value={req.state} /> : null}

          <label className="block text-sm">
            <span className="font-medium">Name for this connection</span>
            <input name="label" defaultValue={req.clientName} maxLength={120} className="mt-1 w-full rounded-lg border px-3 py-2" />
          </label>

          <fieldset className="space-y-2 text-sm">
            <legend className="font-medium">Access</legend>
            <label className="flex gap-2"><input type="radio" name="access" value="full" defaultChecked /> Everything my account can do (recommended)</label>
            <label className="flex gap-2"><input type="radio" name="access" value="limited" /> Only the areas ticked below</label>
            <div className="grid gap-1 pl-6">
              {Object.entries(CAPABILITY_GROUPS).map(([key, text]) => (
                <label key={key} className="flex gap-2"><input type="checkbox" name="groups" value={key} defaultChecked={key === 'read'} /> {text}</label>
              ))}
            </div>
          </fieldset>

          <label className="block text-sm">
            <span className="font-medium">Optional limit per payment action (USD)</span>
            <input name="max_amount" type="number" min="1" step="1" placeholder="No limit" className="mt-1 w-full rounded-lg border px-3 py-2" />
          </label>

          <label className="block text-sm">
            <span className="font-medium">Connection lasts</span>
            <select name="expires_days" defaultValue="90" className="mt-1 w-full rounded-lg border px-3 py-2">
              <option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option>
            </select>
          </label>

          <p className="text-xs">You can revoke or emergency-stop this agent at any time from the agent itself or from Connected agents in Clubhouse.</p>
          <div className="flex gap-3">
            <button type="submit" name="decision" value="approve" className="gx-btn gx-btn--primary rounded-lg px-4 py-2 font-semibold">Approve</button>
            <button type="submit" name="decision" value="deny" className="rounded-lg border px-4 py-2">Deny</button>
          </div>
        </form>
      </GlassPanel>
    </GlassPublicFrame>
  );
}
