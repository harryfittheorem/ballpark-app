import { ownerPage } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { SettingsContent } from './SettingsContent';

function OwnerSettingsPage() {
  return <SettingsContent locationIds={activeOwnerScope()?.ids ?? null} />;
}

export default ownerPage(OwnerSettingsPage);
