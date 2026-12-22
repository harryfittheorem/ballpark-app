import { ownerPage } from '@/lib/owner/scope';
import { ChecklistPage } from '@/components/checklist/ChecklistPage';

export const metadata = { title: 'Daily checklist — Clubhouse' };

function AdminChecklistPage() {
  return <ChecklistPage />;
}

export default ownerPage(AdminChecklistPage);
