'use client';

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Notice, StaffSection } from '@/components/staff/StaffUI';
import type { Dashboard } from '@/lib/agent/connectors';
import { CAPABILITY_GROUPS, TEAM_ROLES, TEAM_ROLE_NAME, isTeamRole, type CapabilityGroup, type TeamRole } from '@/lib/agent/scopes';
import { setupInstructions, type TeamTokenDetails } from '@/lib/agent/teamInstructions';

/** Superadmins only: create a token to give to someone else. The server re-checks every choice. */
export function TeamTokenForm({
  locations,
  teamRoles,
  onCreated,
}: {
  locations: Dashboard['actor']['allowedLocations'];
  teamRoles: NonNullable<Dashboard['teamRoles']>;
  onCreated: () => void;
}) {
  const [label, setLabel] = useState('');
  const [role, setRole] = useState<TeamRole | ''>('');
  const [selected, setSelected] = useState<string[]>([]);
  const [groups, setGroups] = useState<CapabilityGroup[]>([]);
  const [readOnly, setReadOnly] = useState(false);
  const [ceiling, setCeiling] = useState('');
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<TeamTokenDetails | null>(null);
  const [copied, setCopied] = useState('');
  const [manual, setManual] = useState('');
  const payments = !readOnly && groups.includes('payments');
  const ready = label.trim() && role && selected.length && (readOnly || groups.length);

  const create = async () => {
    if (!role) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/agents/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_header_token',
          team_role: role,
          label,
          location_ids: selected,
          capability_groups: readOnly ? ['read'] : groups,
          read_only: readOnly,
          max_amount: payments ? ceiling : null,
          expires_days: days === 'never' ? 'never' : Number(days),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not create the token.');
      setCreated({
        label: data.label,
        role,
        locations: data.locationNames,
        accessToken: data.accessToken,
        mcpUrl: data.mcpUrl,
        expiresAt: data.expiresAt,
      });
      setCopied('');
      setManual('');
      setLabel('');
      setRole('');
      setGroups([]);
      setSelected([]);
      setCeiling('');
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the token.');
    } finally {
      setBusy(false);
    }
  };
  const copy = async (what: 'token' | 'instructions') => {
    if (!created) return;
    const text = what === 'token' ? created.accessToken : setupInstructions(created);
    setCopied('');
    setManual('');
    try {
      if (!navigator.clipboard) throw new Error('No clipboard');
      await navigator.clipboard.writeText(text);
      setCopied(what === 'token' ? 'Token copied.' : 'Setup instructions copied.');
    } catch {
      setManual(text);
    }
  };

  if (created)
    return (
      <StaffSection title="Team token created">
        <Notice tone="warning">
          <div className="grid gap-3 text-sm">
            <div>
              <strong>{created.label}</strong> · {TEAM_ROLE_NAME[created.role]} · {created.locations.join(', ')}
            </div>
            <div>
              Copy this token now. It cannot be shown again. If it is lost, revoke it and create a new one.
              Anyone holding it has this access.
            </div>
            <code className="break-all select-all">{created.accessToken}</code>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => copy('token')}>
                Copy token
              </Button>
              <Button size="sm" variant="secondary" onClick={() => copy('instructions')}>
                Copy setup instructions
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setCreated(null)}>
                Done
              </Button>
            </div>
            <div role="status">{copied}</div>
            {manual && (
              <label className="grid gap-1">
                Copying is blocked in this browser. Select the text below and copy it.
                <textarea
                  className="ui-input"
                  readOnly
                  autoFocus
                  rows={Math.min(14, manual.split('\n').length + 1)}
                  value={manual}
                  onFocus={(e) => e.target.select()}
                />
              </label>
            )}
          </div>
        </Notice>
      </StaffSection>
    );

  return (
    <StaffSection title="Create team token">
      <Card padding="md">
        <p className="text-sm opacity-80 mb-4">
          Give someone access to Clubhouse through their AI agent. They can only do what the role allows, at the
          locations you choose, and do not need a Clubhouse login.
        </p>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) void create();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              id="team-token-name"
              label="Token name"
              placeholder="Frisco front desk – Sarah"
              value={label}
              required
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
            />
            <label className="ui-field">
              <span className="ui-label">Role</span>
              <select
                className="ui-input"
                required
                value={role}
                onChange={(e) => {
                  setRole(isTeamRole(e.target.value) ? e.target.value : '');
                  setGroups([]);
                  setCeiling('');
                }}
              >
                <option value="">Choose a role</option>
                {TEAM_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {TEAM_ROLE_NAME[r]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="grid gap-2 text-sm">
            <legend className="font-semibold mb-2">Locations</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {locations.map((l) => (
                <label key={l.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(l.id)}
                    onChange={(e) =>
                      setSelected(e.target.checked ? [...selected, l.id] : selected.filter((id) => id !== l.id))
                    }
                  />{' '}
                  {l.tenantName} · {l.name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="grid gap-2 text-sm">
            <legend className="font-semibold mb-2">Permissions</legend>
            {!role ? (
              <p className="opacity-75">Choose a role to see what it can do.</p>
            ) : (
              <>
                <label>
                  <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />{' '}
                  Read-only
                </label>
                {!readOnly &&
                  teamRoles[role].map((g) => (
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
                {payments && (
                  <Input
                    id="team-token-ceiling"
                    type="number"
                    label="Optional ceiling per payment ($)"
                    value={ceiling}
                    onChange={(e) => setCeiling(e.target.value)}
                  />
                )}
              </>
            )}
          </fieldset>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm grid gap-1">
              Expires after
              <select className="ui-input" value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="never">Never</option>
              </select>
            </label>
            <Button type="submit" icon={<KeyRound size={14} />} loading={busy} disabled={!ready}>
              Create team token
            </Button>
          </div>
          {days === 'never' && <p className="text-sm opacity-80">This token works until it is revoked.</p>}
          {error && <Notice tone="danger">{error}</Notice>}
        </form>
      </Card>
    </StaffSection>
  );
}
