import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { CampManager } from '@/app/owner/schedule/camps/CampManager';

async function AdminCampsPage() {
  await schedulingActor();
  return <CampManager basePath="/admin/schedule" />;
}

export default ownerPage(AdminCampsPage);
