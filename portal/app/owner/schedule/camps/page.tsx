import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { CampManager } from './CampManager';

async function CampsPage() {
  await schedulingActor();
  return <CampManager />;
}

export default ownerPage(CampsPage);
