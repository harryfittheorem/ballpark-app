export const WAITLIST_PORTAL_MISSING =
  'Waitlist: This phone is not connected to the front desk yet. The portal address is missing.';

export const WAITLIST_CONNECTION_FAILED =
  'Waitlist: Could not load the waitlist. Check the connection and try again.';

export function waitlistLoadError(input: {
  portalUrl?: string | null;
  status?: number;
  threw?: boolean;
  message?: string;
}): string {
  const portal = (input.portalUrl ?? '').trim();
  if (!portal) return WAITLIST_PORTAL_MISSING;
  if (input.threw || input.status === 0) return WAITLIST_CONNECTION_FAILED;
  return input.message?.trim() || WAITLIST_CONNECTION_FAILED;
}

export function isWaitlistNotice(notice: string | null | undefined): boolean {
  return Boolean(notice && notice.startsWith('Waitlist:'));
}
