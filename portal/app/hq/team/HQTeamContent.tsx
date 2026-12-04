'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Users, Plus, Shield, UserCog, Crown, Pencil, Mail, X } from 'lucide-react';
import { Badge, Button, IconButton, Table, Tabs, Td, Th, Tr, type BadgeTone } from '@/components/ui';
import { HQPageHeader } from '@/components/hq/HQPageHeader';
import type { HQTeamMember, HQLocation, HQPendingInvite } from '@/lib/supabase/hqQueries';
import { HQInviteModal } from './HQInviteModal';
import { HQEditTeamMemberModal } from './HQEditTeamMemberModal';

interface Props {
  team: HQTeamMember[];
  locations: HQLocation[];
  pendingInvites: HQPendingInvite[];
}

const roleConfig: Record<string, { label: string; tone: BadgeTone; icon: React.ElementType }> = {
  super_admin: { label: 'HQ Admin', tone: 'accent',  icon: Crown },
  owner:       { label: 'Owner',    tone: 'info',    icon: Shield },
  admin:       { label: 'Admin',    tone: 'warning', icon: Shield },
  coach:       { label: 'Coach',    tone: 'success', icon: UserCog },
};

type FilterRole = 'all' | 'coach' | 'owner' | 'admin' | 'super_admin';

function RoleChip({ role }: { role: string }) {
  const cfg = roleConfig[role] ?? roleConfig.coach;
  const Icon = cfg.icon;
  return (
    <Badge tone={cfg.tone} pill className="inline-flex items-center gap-1">
      <Icon size={11} />
      {cfg.label}
    </Badge>
  );
}

const avatarStyle: React.CSSProperties = { background: 'rgb(var(--ui-gold-deep-rgb) / 0.16)', color: 'var(--ui-accent)' };

function formatLastSignIn(ts: string | null) {
  if (!ts) return 'Never';
  const d = new Date(ts);
  const diffDays = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return '1d ago';
  if (diffDays < 30) return `${diffDays}d ago`;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[d.getMonth()]} ${d.getFullYear()}`;
}

function formatJoined(ts: string) {
  const d = new Date(ts);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[d.getMonth()]} ${d.getFullYear()}`;
}

function formatExpiry(ts: string) {
  const d = new Date(ts);
  const diffMs = d.getTime() - Date.now();
  const diffHrs = Math.ceil(diffMs / 3_600_000);
  if (diffHrs <= 0) return 'Expired';
  if (diffHrs < 24) return `${diffHrs}h`;
  return `${Math.ceil(diffHrs / 24)}d`;
}

function initials(name: string) {
  const parts = name.trim().split(' ');
  return (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
}

export function HQTeamContent({ team, locations, pendingInvites }: Props) {
  const router = useRouter();
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [editMember, setEditMember] = useState<HQTeamMember | null>(null);
  const [filter, setFilter] = useState<FilterRole>('all');
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const filtered = filter === 'all' ? team : team.filter(m => m.role === filter);

  const tabs: { key: FilterRole; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'super_admin', label: 'HQ Admins' },
    { key: 'owner', label: 'Owners' },
    { key: 'admin', label: 'Admins' },
    { key: 'coach', label: 'Coaches' },
  ];

  async function handleRevoke(inviteId: string) {
    if (!confirm('Revoke this invitation? The link will stop working immediately.')) return;
    setRevokingId(inviteId);
    try {
      const res = await fetch(`/api/hq/invite/${inviteId}/revoke`, { method: 'POST' });
      if (!res.ok) {
        const b = await res.json() as { error?: string };
        throw new Error(b.error ?? 'Failed to revoke');
      }
      router.refresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to revoke invite');
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="grid gap-5" style={{ padding: 28 }}>
      <HQPageHeader
        title="Team"
        subtitle={`${team.length} member${team.length !== 1 ? 's' : ''} across all locations`}
        actions={<Button icon={<Plus size={15} />} onClick={() => setShowInviteModal(true)}>Invite</Button>}
      />

      <Tabs
        label="Filter team by role"
        value={filter}
        onChange={setFilter}
        items={tabs.map(tab => ({ value: tab.key, label: tab.label, count: tab.key === 'all' ? undefined : team.filter(m => m.role === tab.key).length }))}
      />

      <Table caption="Team members">
        <thead>
          <tr>
            {['Member', 'Role', 'Location', 'Franchise', 'Last Sign-In', 'Joined'].map(h => <Th key={h}>{h}</Th>)}
            <Th><span className="sr-only">Actions</span></Th>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <tr>
              <Td colSpan={7} align="center" className="py-10" style={{ color: 'var(--ui-text-2)' }}>
                No team members found. Click &ldquo;Invite&rdquo; to add someone.
              </Td>
            </tr>
          ) : (
            filtered.map(m => (
              <Tr key={m.id} style={{ opacity: m.banned ? 0.6 : 1 }}>
                <Td>
                  <div className="flex items-center gap-2.5">
                    <div className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg font-display text-xs" style={avatarStyle}>
                      {initials(m.name).toUpperCase() || <Users size={14} />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold" style={{ color: 'var(--ui-text)' }}>{m.name}</span>
                        {m.banned && <Badge tone="danger" pill>DEACTIVATED</Badge>}
                      </div>
                      {m.email && <div className="text-[11px]" style={{ color: 'var(--ui-text-2)' }}>{m.email}</div>}
                    </div>
                  </div>
                </Td>
                <Td><RoleChip role={m.role} /></Td>
                <Td style={{ color: 'var(--ui-text-2)' }}>{m.locationName ?? '—'}</Td>
                <Td>{m.tenantName ?? '—'}</Td>
                <Td style={{ color: 'var(--ui-text-2)' }}>{formatLastSignIn(m.lastSignIn)}</Td>
                <Td style={{ color: 'var(--ui-text-2)' }}>{formatJoined(m.createdAt)}</Td>
                <Td align="right">
                  <IconButton label="Edit member" size="sm" variant="secondary" icon={<Pencil size={12} />} onClick={() => setEditMember(m)} />
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </Table>

      {/* Pending HQ Admin Invites */}
      {pendingInvites.length > 0 && (
        <section className="grid gap-3">
          <h2 className="m-0 flex items-center gap-2 font-display text-base" style={{ color: 'var(--ui-text)' }}>
            Pending HQ Admin Invitations
            <Badge tone="accent" pill>{pendingInvites.length}</Badge>
          </h2>
          <Table caption="Pending HQ admin invitations">
            <thead>
              <tr>
                {['Email', 'Invited By', 'Expires In', 'Sent'].map(h => <Th key={h}>{h}</Th>)}
                <Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {pendingInvites.map(inv => (
                <Tr key={inv.id}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="grid h-7 w-7 shrink-0 place-items-center rounded-md" style={avatarStyle}>
                        <Mail size={12} />
                      </div>
                      <div>
                        <div className="font-semibold" style={{ color: 'var(--ui-text)' }}>{inv.email}</div>
                        <div className="text-[11px]" style={{ color: 'var(--ui-accent)' }}>HQ Admin</div>
                      </div>
                    </div>
                  </Td>
                  <Td className="text-xs" style={{ color: 'var(--ui-text-2)' }}>{inv.invitedByName ?? '—'}</Td>
                  <Td><Badge tone="warning" pill>{formatExpiry(inv.expiresAt)}</Badge></Td>
                  <Td className="text-xs" style={{ color: 'var(--ui-text-2)' }}>{formatJoined(inv.createdAt)}</Td>
                  <Td align="right">
                    <Button size="sm" variant="danger" icon={<X size={10} />} loading={revokingId === inv.id} onClick={() => handleRevoke(inv.id)} title="Revoke invitation">
                      Revoke
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      {showInviteModal && <HQInviteModal onClose={() => setShowInviteModal(false)} locations={locations} />}
      {editMember && <HQEditTeamMemberModal member={editMember} onClose={() => setEditMember(null)} />}
    </div>
  );
}
