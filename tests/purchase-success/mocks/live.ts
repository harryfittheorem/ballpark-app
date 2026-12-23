/** Real owner calls (they hit the intercepted portal); only the database loaders are replaced. */
import { createOwnerState } from '../../../src/owner/fixtures';
import { detailFromPreviewMember } from '../../../src/owner/memberDetail';

export * from '../../../src/owner/live';

export async function loadLiveOwner() {
  const state = createOwnerState();
  // The booking screen only loads calendars for a real location id.
  const locationId = (window as any).__locationId ?? state.locationId;
  return { state: { ...state, locationId, nowIso: new Date().toISOString(), money: { ...state.money, source: 'live' as const } }, notices: [] };
}
export async function liveFetchMembershipPlans() { return []; }
export async function liveFetchMemberProfile(_location: string, memberId: string) {
  const member = createOwnerState().members.find((row) => row.id === memberId)!;
  const base = detailFromPreviewMember(member);
  return {
    ok: true as const,
    timeline: [],
    record: null,
    detail: { ...base, membershipId: 'mem-1', program: 'Youth Unlimited', ...((window as any).__detail ?? {}) },
  };
}
export async function liveBook(input: unknown) {
  ((window as any).__booked ??= []).push(input);
  return 'booking-1';
}
