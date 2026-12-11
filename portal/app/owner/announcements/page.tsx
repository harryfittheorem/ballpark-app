import { schedulingActor } from '@/lib/scheduling';
import { AnnouncementsManager } from './AnnouncementsManager';

export default async function OwnerAnnouncementsPage() {
  await schedulingActor();
  return <AnnouncementsManager campsHref="/owner/schedule/camps" />;
}
