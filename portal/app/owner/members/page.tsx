import { ownerPage } from '@/lib/owner/scope';
import { memberPage } from '@/lib/owner/memberPage';
import { MembersContent } from './MembersContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export const dynamic = 'force-dynamic';

async function MembersPage() {
  const { tenantId } = await requireOwnerContext();
  try {
    const initial = await memberPage(tenantId,{});
    return <MembersContent members={initial.members} initial={initial} />;
  } catch {
    return <MembersContent members={[]} initialError="Members unavailable. Please retry." />;
  }
}

export default ownerPage(MembersPage);
