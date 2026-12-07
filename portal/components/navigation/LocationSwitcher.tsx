'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MapPin } from 'lucide-react';
import { setPortalLocation } from '@/app/location/actions';
import type { PortalLocation } from '@/lib/portalLocation';

export function LocationSwitcher({ locations, value }: { locations: PortalLocation[]; value: string }) {
  const router = useRouter();
  const [current, setCurrent] = useState(value || locations[0]?.id || '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function choose(next: string) {
    if (!next || next === current || pending) return;
    setPending(true);
    setError('');
    const previous = current;
    setCurrent(next);
    try {
      await setPortalLocation(next);
      router.refresh();
    } catch (cause) {
      setCurrent(previous);
      setError(cause instanceof Error ? cause.message : 'Location was not changed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <label className="gx-location-switch">
      <span><MapPin size={14} aria-hidden="true" /> Location</span>
      <select aria-label="Location" value={current} disabled={pending} onChange={event => void choose(event.target.value)}>
        {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
      </select>
      {error && <small role="alert">{error}</small>}
    </label>
  );
}
