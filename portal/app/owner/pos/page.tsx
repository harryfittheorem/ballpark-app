import { requireOwnerContext } from '@/lib/ownerAccess';
import { PosCheckoutContent } from '@/components/pos/PosCheckoutContent';

export const dynamic = 'force-dynamic';

export default async function OwnerPosPage() {
  await requireOwnerContext();
  return <PosCheckoutContent role="owner" />;
}
