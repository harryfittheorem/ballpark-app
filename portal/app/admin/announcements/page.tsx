import { schedulingActor } from '@/lib/scheduling';
import { AnnouncementsManager } from '@/app/owner/announcements/AnnouncementsManager';

export default async function AdminAnnouncementsPage() {
  await schedulingActor();
  return <AnnouncementsManager campsHref="/admin/schedule/camps" />;
}
