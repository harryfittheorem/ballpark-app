import { redirect } from 'next/navigation';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createClient } from '@/lib/supabase/server';
import { listGrantsForUser } from '@/lib/agent/grants';
import { listOperations } from '@/lib/agent/operations';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { ConnectedAgents } from '@/components/agents/ConnectedAgents';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connected agents — Clubhouse by Infinite Hitting' };

export default async function ConnectedAgentsPage() {
  await requireOwnerContext();
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect('/login?reason=unauthenticated');
  const [grants, operations] = await Promise.all([listGrantsForUser(user.id), listOperations(user.id, { limit: 30 })]);
  return (
    <StaffPage>
      <StaffPageHeader eyebrow="Settings" title="Connected agents" description="AI agents you have allowed to act for you. Stop or disconnect any of them at any time." />
      <ConnectedAgents
        connections={grants.map(g => ({ id: g.id, label: g.label, client: g.agent_clients?.client_name ?? 'Agent', full: !g.capability_groups, groups: g.capability_groups ?? [], stopped: Boolean(g.stopped_at), revoked: Boolean(g.revoked_at), expiresAt: g.expires_at, lastUsedAt: g.last_used_at, createdAt: g.created_at }))}
        operations={operations.operations.map(o => ({ id: o.id, summary: o.summary?.[0] ?? o.command, status: o.status, error: o.error, connection: o.client_label, createdAt: o.created_at, reported: Boolean(o.reported_approval) }))}
      />
    </StaffPage>
  );
}
