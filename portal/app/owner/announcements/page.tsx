import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { AnnouncementsManager } from './AnnouncementsManager';

async function OwnerAnnouncementsPage() {
  await schedulingActor();
  return <AnnouncementsManager campsHref="/owner/schedule/camps" />;
}

export default ownerPage(OwnerAnnouncementsPage);
