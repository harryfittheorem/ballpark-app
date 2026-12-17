'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import type { AdAccountLinkView } from '@/lib/marketing/adAccountLinks';

const CRMFacebookLeadAds = dynamic(() => import('@/components/crm/CRMFacebookLeadAds'), {
  ssr: false,
  loading: () => (
    <p className="text-sm text-text-light">Loading Facebook Lead Forms…</p>
  ),
});

interface Props {
  returnView?: 'owner_settings' | 'owner_ad_account';
}

export function OwnerFacebookLeadFormsPanel({ returnView = 'owner_settings' }: Props) {
  const [locations, setLocations] = useState<{ id: string; name: string }[]>([]);
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const urlLocationId =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('location_id') || ''
        : '';

    setLoading(true);
    setError(null);
    fetch('/api/marketing/ad-account-links', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('Could not load locations for Facebook Lead Forms.');
        }
        const body = (await res.json()) as { locations?: AdAccountLinkView[] };
        const rows = Array.isArray(body.locations)
          ? body.locations.map((l) => ({ id: l.location_id, name: l.location_name }))
          : [];
        if (controller.signal.aborted) return;
        setLocations(rows);
        if (urlLocationId && rows.some((r) => r.id === urlLocationId)) {
          setSelectedLocationId(urlLocationId);
        } else if (rows[0]?.id) {
          setSelectedLocationId(rows[0].id);
        }
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load locations.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  const selectedLocation = locations.find((l) => l.id === selectedLocationId) || locations[0] || null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-light">
          Connect your facility&apos;s Facebook Page via the shared Meta Business integration, choose
          which Facebook &amp; Instagram Instant Forms are connected, and map form questions to
          Clubhouse CRM fields.
        </p>
        {locations.length > 1 && (
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-text-light">
            Location
            <select
              aria-label="Select location for Facebook Lead Forms"
              className="rounded-md border border-border-gold bg-darkest px-3 py-1.5 text-sm font-normal normal-case text-cream-light focus:border-gold focus:outline-none"
              value={selectedLocationId}
              onChange={(e) => setSelectedLocationId(e.target.value)}
            >
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {loading && <p className="text-sm text-text-light">Loading locations…</p>}
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {!loading && !error && !selectedLocation && (
        <p className="text-sm text-text-light">No locations are assigned to this login.</p>
      )}
      {!loading && !error && selectedLocation && (
        <CRMFacebookLeadAds
          key={`owner-meta:${selectedLocation.id}`}
          locationId={selectedLocation.id}
          locationName={selectedLocation.name}
          returnView={returnView}
        />
      )}
    </div>
  );
}
