import './_group.css';
import { PortalShell } from './_shared/ExtractedPortalShell';
import { PreviewRouter } from './_shared/PreviewRouter';
import PlayerPage from './_shared/PlayerPage';

export function CurrentMemberDetail() {
  return <div className="futuristic-baseline min-h-screen">
    <PreviewRouter initialPath="/owner/players/k02">
      <PortalShell role="owner" userName="Clubhouse Owner" email="owner@infinitehitting.example" locationName="Infinite Hitting · Frisco">
        <PlayerPage />
      </PortalShell>
    </PreviewRouter>
  </div>;
}
