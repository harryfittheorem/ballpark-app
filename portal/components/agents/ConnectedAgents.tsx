'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, KeyRound, OctagonX, Play, Unplug } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Notice, StaffSection } from '@/components/staff/StaffUI';

export interface ConnectionView {
  id: string; label: string; client: string; full: boolean; groups: string[];
  stopped: boolean; revoked: boolean; expiresAt: string; lastUsedAt: string | null; createdAt: string;
}
export interface OperationView {
  id: string; summary: string; status: string; error: string | null; connection: string | null; createdAt: string; reported: boolean;
}

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';
const STATUS: Record<string, string> = {
  succeeded: 'Done', failed: 'Failed', blocked: 'Blocked', needs_reconciliation: 'Result uncertain', cancelled: 'Closed', running: 'Running', queued: 'Queued',
};

export function ConnectedAgents({ connections, operations }: { connections: ConnectionView[]; operations: OperationView[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const act = async (grantId: string, action: 'stop' | 'resume' | 'revoke') => {
    if (action === 'revoke' && !window.confirm('Disconnect this agent? It will need to be connected again to act for you.')) return;
    setBusy(grantId + action); setError('');
    try {
      const response = await fetch('/api/owner/agents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, grant_id: grantId }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not update the connection.');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the connection.');
    } finally { setBusy(''); }
  };
  const [tokenLabel, setTokenLabel] = useState('Grok (xAI API)');
  const [tokenDays, setTokenDays] = useState('30');
  const [created, setCreated] = useState<{ accessToken: string; mcpUrl: string; expiresAt: string } | null>(null);
  const createToken = async () => {
    setBusy('token'); setError(''); setCreated(null);
    try {
      const response = await fetch('/api/owner/agents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create_header_token', label: tokenLabel, client_name: tokenLabel, expires_days: Number(tokenDays) }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not create the token.');
      setCreated({ accessToken: data.accessToken, mcpUrl: data.mcpUrl, expiresAt: data.expiresAt });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the token.');
    } finally { setBusy(''); }
  };
  const active = connections.filter(c => !c.revoked);
  const past = connections.filter(c => c.revoked);
  return (
    <div className="grid gap-6">
      {error && <Notice tone="danger">{error}</Notice>}
      <StaffSection title="Connections" count={active.length}>
        {active.length === 0 ? (
          <EmptyState icon={<Bot size={20} />} title="No agents connected">
            Add Clubhouse as an MCP server in your agent (Grok, a Slack bot or another MCP client). You will be asked to sign in and approve it once.
          </EmptyState>
        ) : (
          <div className="grid gap-3">
            {active.map(c => (
              <Card key={c.id} padding="md">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold">{c.label} <span className="opacity-60 font-normal">· {c.client}</span></div>
                    <div className="text-sm opacity-75 mt-1">
                      {c.full ? 'Can do everything your account can do' : `Limited to: ${c.groups.join(', ')}`} · connected {when(c.createdAt)} · last used {when(c.lastUsedAt)} · expires {when(c.expiresAt)}
                    </div>
                    {c.stopped && <div className="mt-2"><Notice tone="warning">Stopped. It can read but cannot change anything until you resume it.</Notice></div>}
                  </div>
                  <div className="flex gap-2">
                    {c.stopped
                      ? <Button size="sm" variant="secondary" icon={<Play size={14} />} loading={busy === c.id + 'resume'} onClick={() => act(c.id, 'resume')}>Resume</Button>
                      : <Button size="sm" variant="secondary" icon={<OctagonX size={14} />} loading={busy === c.id + 'stop'} onClick={() => act(c.id, 'stop')}>Stop</Button>}
                    <Button size="sm" variant="danger" icon={<Unplug size={14} />} loading={busy === c.id + 'revoke'} onClick={() => act(c.id, 'revoke')}>Disconnect</Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </StaffSection>
      <StaffSection title="Connect an agent that needs a token">
        <Card padding="md">
          <p className="text-sm opacity-80 mb-3">Agents that support sign-in (MCP with OAuth) connect themselves: add the server URL below and approve them once. Some agents, such as a server-side Grok call, only accept a fixed token. Create one here; it acts as you with full access until it expires or you disconnect it.</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px]"><Input label="Agent name" value={tokenLabel} maxLength={80} onChange={event => setTokenLabel(event.target.value)} /></div>
            <label className="text-sm grid gap-1">Expires after
              <select className="ui-input" value={tokenDays} onChange={event => setTokenDays(event.target.value)}>
                <option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option>
              </select>
            </label>
            <Button size="sm" icon={<KeyRound size={14} />} loading={busy === 'token'} disabled={!tokenLabel.trim()} onClick={createToken}>Create token</Button>
          </div>
          {created && (
            <div className="mt-3"><Notice tone="warning">
              <div className="grid gap-1 text-sm">
                <div>Copy this token now. It is not shown again.</div>
                <div>Server URL: <code>{created.mcpUrl}</code></div>
                <div className="break-all">Token: <code>{created.accessToken}</code></div>
                <div>Expires {when(created.expiresAt)}</div>
              </div>
            </Notice></div>
          )}
        </Card>
      </StaffSection>
      <StaffSection title="Recent agent activity" count={operations.length}>
        {operations.length === 0 ? <p className="text-sm opacity-70">Nothing yet.</p> : (
          <div className="grid gap-2">
            {operations.map(o => (
              <Card key={o.id} padding="sm">
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{o.summary}</div>
                    <div className="opacity-70">{o.connection ?? 'Agent'} · {when(o.createdAt)}{o.reported ? ' · agent reported an approval (not verified by Clubhouse)' : ''}</div>
                    {o.error && <div className="opacity-80 mt-1">{o.error}</div>}
                  </div>
                  <div className="font-semibold">{STATUS[o.status] ?? o.status}</div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </StaffSection>
      {past.length > 0 && (
        <StaffSection title="Disconnected" count={past.length} muted>
          <ul className="text-sm opacity-75 grid gap-1">
            {past.map(c => <li key={c.id}>{c.label} · {c.client} · connected {when(c.createdAt)}</li>)}
          </ul>
        </StaffSection>
      )}
    </div>
  );
}
