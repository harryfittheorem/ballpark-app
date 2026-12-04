import { redirect } from 'next/navigation';
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { frequentQuestions, managedKnowledge, reviewQueue } from '@/lib/assistant/knowledge';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { AssistantLearning } from '@/components/assistant/AssistantLearning';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Assistant Learning — Clubhouse by Infinite Hitting' };

export default async function HQAssistantLearningPage() {
  const ctx = await assistantContextFromCookies().catch(() => null);
  if (!ctx) redirect('/login?reason=unauthenticated');
  const [queue, frequent, knowledge] = await Promise.all([reviewQueue(ctx), frequentQuestions(ctx), managedKnowledge(ctx)]);
  return (
    <StaffPage>
      <StaffPageHeader eyebrow="Settings" title="Assistant Learning" description="Teach the Ask or jump assistant answers for every location in the network." />
      <AssistantLearning scope="network" queue={queue} frequent={frequent} knowledge={knowledge} />
    </StaffPage>
  );
}
