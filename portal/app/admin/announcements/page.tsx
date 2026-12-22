import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { AnnouncementsManager } from '@/app/owner/announcements/AnnouncementsManager';

async function AdminAnnouncementsPage() {
  await schedulingActor();
  return <AnnouncementsManager campsHref="/admin/schedule/camps" />;
}

export default ownerPage(AdminAnnouncementsPage);
