import { ownerPage } from '@/lib/owner/scope';
import { redirect } from 'next/navigation';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { PosCheckoutContent } from '@/components/pos/PosCheckoutContent';

export const dynamic = 'force-dynamic';

async function AdminPosPage() {
  const { user, session } = await getRequestAuth();
  if (!user) redirect('/login?reason=unauthenticated');
  let role = readAppRole(session);
  if (role === 'parent' && user.app_metadata?.app_role) {
    role = user.app_metadata.app_role as typeof role;
  }
  if (role !== 'admin' && role !== 'owner' && role !== 'super_admin') {
    redirect('/logout?reason=parent');
  }
  const tenantId = readTenantId(session);
  if (!tenantId) redirect('/login?reason=missing-tenant');

  return <PosCheckoutContent role={role === 'owner' ? 'owner' : 'admin'} />;
}

export default ownerPage(AdminPosPage);
