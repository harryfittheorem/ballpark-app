'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { Badge, Button, Modal, Select } from '@/components/ui';
import type { HQTeamMember } from '@/lib/supabase/hqQueries';

interface Props {
  member: HQTeamMember;
  onClose: () => void;
}

/**
 * Returns the set of roles the member can be reassigned to via this modal.
 *
 * Rules:
 * - super_admin: role cannot be changed (no editable roles)
 * - coach: can be promoted to admin or owner (their coaches row is deactivated)
 * - admin/owner: lateral moves between admin and owner only
 *   (demoting to coach is handled by the Invite flow, not this modal)
 */
function editableRolesFor(currentRole: string): Array<'coach' | 'admin' | 'owner'> {
  if (currentRole === 'super_admin') return [];
  return ['admin', 'owner'];
}

export function HQEditTeamMemberModal({ member, onClose }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editableRoles = editableRolesFor(member.role);
  const canEditRole = editableRoles.length > 0;

  const [selectedRole, setSelectedRole] = useState<typeof editableRoles[number]>(
    editableRoles.includes(member.role as 'admin' | 'owner') ? member.role as 'admin' | 'owner' : editableRoles[0],
  );
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);

  const isDeactivated = member.banned;

  async function callTeamApi(body: object) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/hq/team', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Request failed');
      setSuccess(true);
      router.refresh();
      setTimeout(onClose, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveRole(e: React.FormEvent) {
    e.preventDefault();
    if (selectedRole === member.role) { onClose(); return; }
    await callTeamApi({
      userId: member.userId,
      action: 'update_role',
      fromRole: member.role,
      role: selectedRole,
    });
  }

  async function handleToggleBan() {
    const action = isDeactivated ? 'unban' : 'ban';
    await callTeamApi({ userId: member.userId, action });
  }

  const DeactivateSection = () => (
    <>
      {showDeactivateConfirm && !isDeactivated && (
        <div className="mb-4 rounded-lg border px-4 py-3.5" style={{ background: 'var(--ui-danger-bg)', borderColor: 'color-mix(in srgb, var(--ui-danger) 35%, transparent)' }}>
          <div className="mb-2 flex items-center gap-1.5">
            <AlertTriangle size={13} style={{ color: 'var(--ui-danger-text)' }} />
            <span className="text-xs font-bold" style={{ color: 'var(--ui-danger-text)' }}>
              Deactivate {member.name}?
            </span>
          </div>
          <p className="m-0 mb-2.5 text-[11px]" style={{ color: 'var(--ui-text-2)' }}>
            They won&apos;t be able to log in until reactivated.
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="danger" loading={loading} onClick={handleToggleBan}>Confirm Deactivate</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowDeactivateConfirm(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {!showDeactivateConfirm && (
        <Button
          type="button"
          size="sm"
          variant={isDeactivated ? 'secondary' : 'danger'}
          loading={loading}
          onClick={() => isDeactivated ? handleToggleBan() : setShowDeactivateConfirm(true)}
        >
          {isDeactivated ? 'Reactivate' : 'Deactivate'}
        </Button>
      )}
    </>
  );

  return (
    <Modal open onClose={onClose} title="Edit Team Member" size="sm">
      {success ? (
        <div className="py-8 text-center" role="status">
          <CheckCircle2 size={40} className="mx-auto mb-3" style={{ color: 'var(--ui-success)' }} />
          <p className="m-0 font-semibold" style={{ color: 'var(--ui-text)' }}>Updated successfully.</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {/* Member info */}
          <div className="flex items-center gap-3 rounded-lg px-3.5 py-3" style={{ background: 'var(--ui-raised)' }}>
            <div className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-lg font-display text-[13px]" style={{ background: 'rgb(var(--ui-gold-deep-rgb) / 0.16)', color: 'var(--ui-accent)' }}>
              {member.name.trim().split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold" style={{ color: 'var(--ui-text)' }}>{member.name}</span>
                {isDeactivated && <Badge tone="danger" pill>DEACTIVATED</Badge>}
              </div>
              <div className="truncate text-xs" style={{ color: 'var(--ui-text-2)' }}>{member.email}</div>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-lg px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--ui-danger-bg)', color: 'var(--ui-danger-text)' }}>
              {error}
            </div>
          )}

          {/* Role editor — available for coach, admin, owner (not super_admin) */}
          {canEditRole && (
            <form onSubmit={handleSaveRole} className="grid gap-4">
              <div>
                <Select id="hq-edit-member-role" label="Role" value={selectedRole} onChange={e => setSelectedRole(e.target.value as typeof selectedRole)}>
                  {editableRoles.map(r => (
                    <option key={r} value={r}>
                      {r === 'admin' ? 'Admin' : 'Owner'}
                    </option>
                  ))}
                </Select>
                {member.role === 'coach' && (
                  <div className="mt-2 flex items-start gap-1.5 rounded-md px-2.5 py-2 text-[11px]" style={{ background: 'var(--ui-info-bg)', color: 'var(--ui-info)' }}>
                    <Info size={12} className="mt-px shrink-0" />
                    Promoting a coach removes their coach profile. To add a new coach, use the Invite button.
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div><DeactivateSection /></div>
                <div className="flex gap-2.5">
                  <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
                  <Button type="submit" loading={loading}>Save Role</Button>
                </div>
              </div>
            </form>
          )}

          {/* Super admin — deactivate only (role cannot be changed) */}
          {!canEditRole && (
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div><DeactivateSection /></div>
              <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
