import { ownerPage } from '@/lib/owner/scope';
import { SchedulingToolPage } from '@/components/calendar/SchedulingToolPage';

function AdminCagesSettingsPage() {
  return <SchedulingToolPage tool="cages" roleBase="/admin" />;
}

export default ownerPage(AdminCagesSettingsPage);
