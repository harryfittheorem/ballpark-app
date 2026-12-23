'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, KeyRound, OctagonX, Play, Unplug } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Notice, StaffSection } from '@/components/staff/StaffUI';

import type { Dashboard } from '@/lib/agent/connectors';
import { CAPABILITY_GROUPS, TEAM_ROLE_NAME, isTeamRole } from '@/lib/agent/scopes';
import { TeamTokenForm } from './TeamTokenForm';
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'never';
/** null is an explicit "Never". */
const expiry = (iso: string | null) => (iso === null ? 'Never expires' : `Expires ${when(iso)}`);
const STATUS: Record<string, string> = {
  succeeded: 'Done',
  failed: 'Failed',
  blocked: 'Blocked',
  needs_reconciliation: 'Result uncertain',
  cancelled: 'Closed',
  running: 'Running',
  queued: 'Queued',
};

type Connection = Dashboard['myConnections'][number];
const roleName = (role: string | null | undefined) => (isTeamRole(role) ? TEAM_ROLE_NAME[role] : (role ?? 'Inactive'));
/** A team token is described by its own role, never by the role of the person who issued it. */
const holder = (c: Connection) =>
  c.teamRole
    ? `${roleName(c.teamRole)} · issued by ${c.issuerActive ? c.email : 'someone who is no longer a super admin'}`
    : `${c.email} · ${c.effectiveRole ?? 'Inactive'}`;

export function ConnectedAgents({ data }: { data: Dashboard }) {
  const { actor, permittedGroups } = data;
  const [tab, setTab] = useState('My Tokens');
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState(actor.allowedLocations.map((l) => l.id));
  const [groups, setGroups] = useState(permittedGroups);
  const [readOnly, setReadOnly] = useState(true);
  const [ceiling, setCeiling] = useState('');
  const [location, setLocation] = useState('');
  const [status, setStatus] = useState('');
  const [activity,setActivity] = useState(data.operations);
  const [before,setBefore] = useState(data.next);
  const [loading,setLoading] = useState(false);
  const more = async () => {
    if (!before || loading) return;
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/agents/tokens?before='+encodeURIComponent(before),{cache:'no-store'});
      if (!res.ok) throw Error();
      const page:Dashboard = await res.json();
      if (page.actor.userId !== actor.userId || page.actor.effectiveRole !== actor.effectiveRole ||
          JSON.stringify(page.actor.allowedLocations)!==JSON.stringify(actor.allowedLocations)) { router.refresh(); return; }
      setActivity(rows=>[...rows,...page.operations.filter(o=>!rows.some(r=>r.id===o.id))]);
      setBefore(page.next);
    } catch { setError('Activity could not be loaded. Nothing changed. Please retry.'); }
    finally { setLoading(false); }
  };
  const operations = activity.filter(
    (o) => (!location || o.covered_location_ids?.includes(location)) && (!status || status === o.status),
  );
  const tabs = [
    'My Tokens',
    ...(actor.manager ? ['Team Tokens'] : []),
    'Audit Log',
  ];
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const act = async (grantId: string, action: 'stop' | 'resume' | 'revoke', team = false) => {
    if (
      action === 'revoke' &&
      !window.confirm(
        team
          ? 'Revoke this team token? It stops working straight away and cannot be turned back on.'
          : 'Disconnect this agent? It will need to be connected again to act for you.',
      )
    )
      return;
    setCreated(null);
    setBusy(grantId + action);
    setError('');
    try {
      const response = await fetch('/api/agents/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, grant_id: grantId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(typeof data.error === 'string' ? data.error : 'Could not update the connection.');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the connection.');
    } finally {
      setBusy('');
    }
  };
  const [tokenLabel, setTokenLabel] = useState('');
  const [tokenDays, setTokenDays] = useState('30');
  const [created, setCreated] = useState<{ accessToken: string; mcpUrl: string; expiresAt: string | null } | null>(
    null,
  );
  const createToken = async () => {
    setBusy('token');
    setError('');
    setCreated(null);
    try {
      const response = await fetch('/api/agents/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_header_token',
          label: tokenLabel,
          client_name: tokenLabel,
          location_ids: all ? null : selected,
          capability_groups: readOnly ? ['read'] : groups,
          read_only: readOnly,
          max_amount: readOnly || !groups.includes('payments') ? null : ceiling,
          expires_days: tokenDays === 'never' ? 'never' : Number(tokenDays),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(typeof data.error === 'string' ? data.error : 'Could not create the token.');
      setCreated({ accessToken: data.accessToken, mcpUrl: data.mcpUrl, expiresAt: data.expiresAt });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the token.');
    } finally {
      setBusy('');
    }
  };
  const list = (items: Connection[], title: string, revokedTitle = 'Revoked') => {
    const active = items.filter((c) => !c.revoked);
    const past = items.filter((c) => c.revoked);
    return (
        <>
          <StaffSection title={title} count={active.length}>
            {active.length === 0 ? (
              <EmptyState
                icon={<Bot size={20} />}
                title={items === data.teamConnections ? 'No team tokens' : 'No agents connected'}
              >
                {items === data.teamConnections
                  ? 'Create one above to give someone access.'
                  : data.teamRoles && items === data.managedConnections
                    ? 'Nobody else has connected an agent.'
                    : 'Add Clubhouse as an MCP server in your agent (Grok, a Slack bot or another MCP client). You will be asked to sign in and approve it once.'}
              </EmptyState>
            ) : (
              <div className="grid gap-3">
                {active.map((c) => (
                  <Card key={c.id} padding="md">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold">
                          {c.label}
                          {!c.teamRole && <span className="opacity-60 font-normal"> · {c.client}</span>}
                        </div>
                        <div className="text-sm opacity-75 mt-1">
                          {holder(c)} ·{' '}
                          {c.locationNames.join(', ') || 'No active locations'} · {c.tokenPrefix || '—'} ·{' '}
                          {c.readOnly ? 'Read-only' : (c.capabilityGroups?.join(', ') ?? 'Full access')} ·{' '}
                          {c.teamRole ? 'created' : 'connected'} {when(c.createdAt)} · last used {when(c.lastUsedAt)} ·{' '}
                          {expiry(c.expiresAt)}
                        </div>
                        {c.teamRole && !c.issuerActive && (
                          <div className="mt-2">
                            <Notice tone="warning">Not working. The person who issued it is no longer a super admin.</Notice>
                          </div>
                        )}
                        {c.stopped && (
                          <div className="mt-2">
                            <Notice tone="warning">
                              Stopped. It can read but cannot change anything until you resume it.
                            </Notice>
                          </div>
                        )}
                      </div>
                      {c.canManage && (
                        <div className="flex gap-2">
                          {c.stopped ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<Play size={14} />}
                              loading={busy === c.id + 'resume'}
                              onClick={() => act(c.id, 'resume')}
                            >
                              Resume
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<OctagonX size={14} />}
                              loading={busy === c.id + 'stop'}
                              onClick={() => act(c.id, 'stop')}
                            >
                              Stop
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="danger"
                            icon={<Unplug size={14} />}
                            loading={busy === c.id + 'revoke'}
                            onClick={() => act(c.id, 'revoke', !!c.teamRole)}
                          >
                            Revoke
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </StaffSection>
          {past.length > 0 && (
            <StaffSection title={revokedTitle} count={past.length} muted>
              <ul className="text-sm opacity-75 grid gap-1">
                {past.map((c) => (
                  <li key={c.id}>
                    {c.label} · {c.tokenPrefix} · {holder(c)} · {c.locationNames.join(', ')}{' '}
                    · {c.readOnly ? 'Read-only' : (c.capabilityGroups?.join(', ') ?? 'Full')} · last used{' '}
                    {when(c.lastUsedAt)} · {expiry(c.expiresAt)} · {c.teamRole ? 'created' : 'connected'} {when(c.createdAt)}
                  </li>
                ))}
              </ul>
            </StaffSection>
          )}
        </>
    );
  };
  return (
    <div className="grid gap-6">
      <Card padding="md">
        <div className="flex flex-wrap gap-2 items-center">
          <strong>{actor.email}</strong>
          <span className="rounded-full border px-3 py-1 text-sm capitalize">
            {actor.effectiveRole.replace('_', ' ')}
          </span>
          {actor.allLocations
            ? 'All Locations'
            : actor.allowedLocations.map((l) => (
                <span className="rounded-full border px-3 py-1 text-sm" key={l.id}>
                  {l.name}
                </span>
              ))}
        </div>
      </Card>
      <div className="flex gap-2 flex-wrap">
        {tabs.map((t) => (
          <Button
            key={t}
            variant={tab === t ? 'primary' : 'secondary'}
            onClick={() => {
              setTab(t);
              setCreated(null);
            }}
          >
            {t}
          </Button>
        ))}
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      {tab === 'My Tokens' && list(data.myConnections, 'Active connections')}
      {tab === 'Team Tokens' && data.teamRoles && (
        <>
          <TeamTokenForm
            locations={actor.allowedLocations}
            teamRoles={data.teamRoles}
            onCreated={() => router.refresh()}
          />
          {list(data.teamConnections, 'Team tokens', 'Revoked team tokens')}
          {list(data.managedConnections, 'Personal connections', 'Revoked personal connections')}
        </>
      )}
      {tab === 'Team Tokens' && !data.teamRoles && list(data.managedConnections, 'Active connections')}
      {tab === 'My Tokens' && (
        <StaffSection title="Create external connector token">
          <Card padding="md">
            <p className="text-sm opacity-80 mb-3">
              Agents that support sign-in (MCP with OAuth) connect themselves: add the server URL below and
              approve them once. Some agents, such as a server-side Grok call, only accept a fixed token.
              Create one here; it uses the permissions you select until it expires or you revoke it.
            </p>
            <fieldset className="grid gap-2 mb-4 text-sm">
              <legend className="font-semibold mb-2">Location scope</legend>
              {actor.allLocations && (
                <label>
                  <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All
                  Locations (including HQ and future locations)
                </label>
              )}
              {actor.allowedLocations.map((l) => (
                <label key={l.id}>
                  <input
                    type="checkbox"
                    disabled={all || actor.allowedLocations.length === 1}
                    checked={all || selected.includes(l.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? [...selected, l.id] : selected.filter((id) => id !== l.id),
                      )
                    }
                  />{' '}
                  {actor.allLocations ? `${l.tenantName} · ` : ''}
                  {l.name}
                </label>
              ))}
            </fieldset>
            <div className="grid gap-2 text-sm mb-5">
              <label>
                <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />{' '}
                Read-only
              </label>
              {!readOnly &&
                permittedGroups.map((g) => (
                  <label key={g}>
                    <input
                      type="checkbox"
                      checked={groups.includes(g)}
                      onChange={(e) =>
                        setGroups(e.target.checked ? [...groups, g] : groups.filter((x) => x !== g))
                      }
                    />{' '}
                    <strong className="capitalize">{g}</strong> · {CAPABILITY_GROUPS[g]}
                  </label>
                ))}
              {!readOnly && groups.includes('payments') && (
                <Input
                  type="number"
                  label="Optional ceiling per payment ($)"
                  value={ceiling}
                  onChange={(e) => setCeiling(e.target.value)}
                />
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px]">
                <Input
                  label="Agent name"
                  value={tokenLabel}
                  maxLength={80}
                  onChange={(event) => setTokenLabel(event.target.value)}
                />
              </div>
              <label className="text-sm grid gap-1">
                Expires after
                <select
                  className="ui-input"
                  value={tokenDays}
                  onChange={(event) => setTokenDays(event.target.value)}
                >
                  <option value="7">7 days</option>
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="never">Never</option>
                </select>
              </label>
              <Button
                size="sm"
                icon={<KeyRound size={14} />}
                loading={busy === 'token'}
                disabled={!tokenLabel.trim() || (!all && !selected.length) || (!readOnly && !groups.length)}
                onClick={createToken}
              >
                Create token
              </Button>
            </div>
            {tokenDays === 'never' && (
              <p className="text-sm opacity-80 mt-3">This token works until it is revoked.</p>
            )}
            {created && (
              <div className="mt-3">
                <Notice tone="warning">
                  <div className="grid gap-1 text-sm">
                    <div>Copy this token now. It is not shown again.</div>
                    <div>
                      Server URL: <code>{created.mcpUrl}</code>
                    </div>
                    <div className="break-all">
                      Token: <code>{created.accessToken}</code>
                    </div>
                    <div>
                      {expiry(created.expiresAt)}
                      {created.expiresAt === null && '. It works until you revoke it.'}
                    </div>
                    <Button
                      onClick={() =>
                        (navigator.clipboard?.writeText(created.accessToken) ?? Promise.reject()).catch(() =>
                          setError('Select and copy the token manually.'),
                        )
                      }
                    >
                      Copy Token
                    </Button>
                    <details>
                      <summary>How to connect</summary>
                      <code>
                        MCP URL: {created.mcpUrl}
                        <br />
                        Authorization: Bearer &lt;token&gt;
                      </code>
                    </details>
                    <Button variant="secondary" onClick={() => setCreated(null)}>
                      Hide token
                    </Button>
                  </div>
                </Notice>
              </div>
            )}
          </Card>
        </StaffSection>
      )}
      {tab === 'Audit Log' && (
        <StaffSection title="Recent agent activity" count={operations.length}>
          <div className="flex gap-3 mb-4">
            <select
              aria-label="Location"
              className="ui-input"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            >
              <option value="">All locations</option>
              {actor.allowedLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Status"
              className="ui-input"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          {operations.length === 0 ? (
            <p className="text-sm opacity-70">Nothing yet.</p>
          ) : (
            <div className="grid gap-2">
              {operations.map((o) => (
                <Card key={o.id} padding="sm">
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {o.command} · {o.team ? (o.connection ?? 'Team token') : o.actor} (
                        {o.team ? roleName(o.effective_role) : o.effective_role})
                      </div>
                      <div className="opacity-70">
                        {o.team ? `Team token issued by ${o.actor}` : (o.connection ?? 'Agent')} · {o.token_prefix} · {o.source} ·{' '}
                        {actor.allowedLocations
                          .filter((l) => o.covered_location_ids?.includes(l.id))
                          .map((l) => l.name)
                          .join(', ')}{' '}
                        · {when(o.created_at)}
                      </div>
                      {o.error && <div className="opacity-80 mt-1">{o.error}</div>}
                    </div>
                    <div className="font-semibold">{STATUS[o.status] ?? o.status}</div>
                  </div>
                </Card>
              ))}
            </div>
          )}
          {before && <Button disabled={loading} onClick={more}>{loading?'Loading…':'Load more'}</Button>}
        </StaffSection>
      )}
    </div>
  );
}
