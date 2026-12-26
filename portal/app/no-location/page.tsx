import { GlassPanel, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';

export const metadata = { title: 'No location assigned — Clubhouse by Infinite Hitting' };

/** Where an owner lands when their location access is empty or could not be checked. Loads no data. */
export default async function NoLocationPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const unverified = (await searchParams).reason === 'unverified';
  return (
    <GlassPublicFrame showBrand>
      <GlassPanel>
        <h1 className="mb-3 text-2xl font-bold text-gold">{unverified ? 'Location access could not be checked' : 'No location assigned'}</h1>
        <p className="mb-6 text-text-light">
          {unverified
            ? 'We could not confirm which locations you can open, so nothing was loaded. Please try again in a moment.'
            : 'Your account is not assigned to a location yet, so there is nothing to show. Ask your administrator to assign one, then sign in again.'}
        </p>
        <div className="flex gap-6">
          {/* Plain links: both must reach the server, and sign-out must not be prefetched. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="text-gold underline" href="/owner/dashboard">Try again</a>
          <a className="text-gold underline" href="/logout">Sign out</a>
        </div>
      </GlassPanel>
    </GlassPublicFrame>
  );
}
