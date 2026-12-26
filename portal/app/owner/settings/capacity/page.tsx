import { ownerPage } from '@/lib/owner/scope';
import { SchedulingToolPage } from '@/components/calendar/SchedulingToolPage';

function OwnerCapacitySettingsPage() {
  return <SchedulingToolPage tool="capacity" roleBase="/owner" />;
}

export default ownerPage(OwnerCapacitySettingsPage);
