import { ownerPage } from '@/lib/owner/scope';
import { redirect } from 'next/navigation';
import { AdAccountSettings } from '@/components/marketing/AdAccountSettings';
import { Card, CardSectionLabel } from '@/components/ui/Card';
import { readAppRole, type AppRole } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const metadata = { title: 'Ad account — Clubhouse' };

/**
 * Tenant admins see their tenant. Super admins see every location and can
 * mark an account as shared. The admin layout already allows both roles.
 */
async function AdminAdAccountPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: { session } } = await supabase.auth.getSession();
  if (!user || !session) redirect('/login?reason=unauthenticated');

  let role = readAppRole(session);
  if (role === 'parent' && typeof user.app_metadata?.app_role === 'string') {
    const meta = user.app_metadata.app_role;
    const known: AppRole[] = ['owner', 'admin', 'super_admin'];
    if (known.includes(meta as AppRole)) role = meta as AppRole;
  }
  if (role !== 'admin' && role !== 'owner' && role !== 'super_admin') {
    redirect('/logout?reason=forbidden');
  }

  return (
    <Card padding="lg" accent>
      <CardSectionLabel>Ad account</CardSectionLabel>
      <div className="mt-4">
        <AdAccountSettings mode={role === 'super_admin' ? 'hq' : 'location'} />
      </div>
    </Card>
  );
}

export default ownerPage(AdminAdAccountPage);
