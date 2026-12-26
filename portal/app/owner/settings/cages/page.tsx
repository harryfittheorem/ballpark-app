import { ownerPage } from '@/lib/owner/scope';
import { SchedulingToolPage } from '@/components/calendar/SchedulingToolPage';

function OwnerCagesSettingsPage() {
  return <SchedulingToolPage tool="cages" roleBase="/owner" />;
}

export default ownerPage(OwnerCagesSettingsPage);
