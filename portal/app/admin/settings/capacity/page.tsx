import { ownerPage } from '@/lib/owner/scope';
import { SchedulingToolPage } from '@/components/calendar/SchedulingToolPage';

function AdminCapacitySettingsPage() {
  return <SchedulingToolPage tool="capacity" roleBase="/admin" />;
}

export default ownerPage(AdminCapacitySettingsPage);
