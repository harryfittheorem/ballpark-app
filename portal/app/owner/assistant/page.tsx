import { ownerPage } from '@/lib/owner/scope';
import { redirect } from 'next/navigation';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { frequentQuestions, managedKnowledge, reviewQueue } from '@/lib/assistant/knowledge';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { AssistantLearning } from '@/components/assistant/AssistantLearning';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Assistant Learning — Clubhouse by Infinite Hitting' };

async function OwnerAssistantLearningPage() {
  await requireOwnerContext();
  const ctx = await assistantContextFromCookies().catch(() => null);
  if (!ctx) redirect('/login?reason=unauthenticated');
  const [queue, frequent, knowledge] = await Promise.all([reviewQueue(ctx), frequentQuestions(ctx), managedKnowledge(ctx)]);
  return (
    <StaffPage>
      <StaffPageHeader eyebrow="Settings" title="Assistant Learning" description="Teach the Ask or jump assistant the answers your team needs." />
      <AssistantLearning scope="location" queue={queue} frequent={frequent} knowledge={knowledge} />
    </StaffPage>
  );
}

export default ownerPage(OwnerAssistantLearningPage);
