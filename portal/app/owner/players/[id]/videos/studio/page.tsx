import { ownerPage } from '@/lib/owner/scope';
import { notFound } from 'next/navigation';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getScopedPlayer } from '@/lib/supabase/playerProfile';
import { SwingStudio } from '@/components/player-videos/SwingStudio';

export const metadata = { title: 'Swing studio — Clubhouse by Infinite Hitting' };

async function PlayerVideoStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ left?: string; right?: string }>;
}) {
  const [{ id }, query, { client, tenantId }] = await Promise.all([params, searchParams, requireOwnerContext()]);
  const player = await getScopedPlayer(client, tenantId, id);
  if (!player) notFound();
  const playerName = [player.kid.first_name, player.kid.last_name].filter(Boolean).join(' ');
  return (
    <SwingStudio
      playerId={id}
      playerName={playerName}
      initialLeft={query.left}
      initialRight={query.right}
    />
  );
}

export default ownerPage(PlayerVideoStudioPage, { ids: { id: 'kid' } });
