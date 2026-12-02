// Explicit sandbox API boundary: no requests or mutations reach the portal.
export async function previewFetch(_input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!init?.method || init.method === 'GET') {
    return Response.json({ games: [] });
  }
  return Response.json({ ok: false, error: 'Reference preview only — changes are not saved.' }, { status: 403 });
}
export async function getSchedulingOptions(_athleteId?: string) {
  return {
    initialAthlete: { id: 'k02', name: 'Tyler Johnson', locationId: 'frisco' },
    locations: [{ id: 'frisco', name: 'Infinite Hitting · Frisco' }],
    types: [{ id: 'team', name: 'Team Training', type_category: 'private', duration_minutes: 60 }],
    resources: [] as { id: string; location_id: string; purpose: string; name: string; cage_number: string }[],
    capacities: [] as { location_id: string; capacity_source: string; approved_at: string | null; rental_capacity: number | null; lesson_capacity: number | null }[],
  };
}
export async function searchSchedulingAthletes(_location: string, _search: string) {
  return [{ id: 'k02', name: 'Tyler Johnson' }];
}
