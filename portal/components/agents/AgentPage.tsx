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
        <ConnectedAgents
          key={[ctx.userId, ctx.effectiveRole, ...ctx.effectiveLocationIds].join(':')}
          data={await dashboard(ctx)}
        />
      ) : (
        <p role="alert">Active staff access and an authorized location are required.</p>
      )}
    </StaffPage>
  );
}
