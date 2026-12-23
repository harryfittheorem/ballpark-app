import { Suspense } from 'react';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { ConnectedAgents } from './ConnectedAgents';
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { dashboard } from '@/lib/agent/connectors';
export default async function AgentPage() {
  const ctx = await assistantContextFromCookies().catch(() => null);
  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Settings"
        title="Agent Connectors"
        description="Manage access to Clubhouse and review activity."
      />
      {ctx ? (
        <Suspense fallback={<div role="status" className="animate-pulse h-48 rounded-xl border p-5">Loading connections and activity…</div>}>
          <Lists ctx={ctx} />
        </Suspense>
      ) : (
        <p role="alert">Active staff access and an authorized location are required.</p>
      )}
    </StaffPage>
  );
}

async function Lists({ctx}:{ctx:Awaited<ReturnType<typeof assistantContextFromCookies>>}) {
  const data = await dashboard(ctx);
  return <ConnectedAgents key={[ctx.userId,ctx.effectiveRole,...ctx.effectiveLocationIds,data.operations[0]?.id].join(':')} data={data} />;
}
