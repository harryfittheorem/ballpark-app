import { ownerPage } from '@/lib/owner/scope';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { PosCheckoutContent } from '@/components/pos/PosCheckoutContent';

export const dynamic = 'force-dynamic';

async function OwnerPosPage() {
  await requireOwnerContext();
  return <PosCheckoutContent role="owner" />;
}

export default ownerPage(OwnerPosPage);
