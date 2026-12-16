/**
 * Owner dashboard Stripe banner, built from every location's status.
 * Pure so the dashboard and its tests share one rule.
 */
export type StripeBannerLocation = {
  id: string;
  name: string;
  stripe_onboarding_status: 'not_connected' | 'pending' | 'connected' | 'restricted';
};

export type StripeBanner = {
  title: string;
  /** Locations that take card payments. */
  connected: string[];
  /** Locations that cannot take card payments yet, with their status. */
  notReady: Array<{ name: string; status: StripeBannerLocation['stripe_onboarding_status'] }>;
  /** The location in use (from the location switcher), when known. */
  selected: { name: string; connected: boolean } | null;
};

const STATUS_LABEL: Record<StripeBannerLocation['stripe_onboarding_status'], string> = {
  not_connected: 'not connected',
  pending: 'setup pending',
  connected: 'connected',
  restricted: 'restricted',
};

export function stripeStatusLabel(status: StripeBannerLocation['stripe_onboarding_status']): string {
  return STATUS_LABEL[status] ?? status;
}

/** Returns null when every location takes card payments (no banner). */
export function buildStripeBanner(locations: StripeBannerLocation[], selectedLocationId: string | null): StripeBanner | null {
  if (locations.length === 0) return null;
  const connected = locations.filter(l => l.stripe_onboarding_status === 'connected').map(l => l.name);
  const notReady = locations
    .filter(l => l.stripe_onboarding_status !== 'connected')
    .map(l => ({ name: l.name, status: l.stripe_onboarding_status }));
  if (notReady.length === 0) return null;
  const selectedRow = selectedLocationId ? locations.find(l => l.id === selectedLocationId) ?? null : null;
  const selected = selectedRow
    ? { name: selectedRow.name, connected: selectedRow.stripe_onboarding_status === 'connected' }
    : null;
  let title: string;
  if (connected.length === 0) {
    title = locations.length === 1
      ? `Card payments are not yet enabled at ${locations[0].name}.`
      : 'Card payments are not yet enabled at any location.';
  } else {
    title = `Card payments are enabled at ${connected.join(', ')} but not at ${notReady.map(l => l.name).join(', ')}.`;
  }
  return { title, connected, notReady, selected };
}
