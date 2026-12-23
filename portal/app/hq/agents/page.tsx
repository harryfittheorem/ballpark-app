import AgentPage from '@/components/agents/AgentPage';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole } from '@/lib/auth';

// Layout and page start concurrently. Let the layout own redirects, but
// never start the HQ dashboard for someone it is about to redirect.
export default async function HQAgents() {
  const { user, session } = await getRequestAuth();
  if (!user || readAppRole(session) !== 'super_admin') return null;
  return <AgentPage />;
}
export const dynamic = 'force-dynamic';
