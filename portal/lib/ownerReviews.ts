/** Shown on the phone. Google OAuth secrets and approval flags are not set here. */
export const REVIEWS_NOT_CONNECTED =
  "Google reviews aren't connected for this gym yet. A Google Business Profile sign-in is still needed on the front desk before this phone can read or answer reviews.";

export interface OwnerReviewsStatus {
  ok: true;
  connected: false;
  average: null;
  readyCount: 0;
  unrepliedCount: 0;
  sent: false;
  replied: false;
  message: string;
}

export function disconnectedReviews(): OwnerReviewsStatus {
  return {
    ok: true,
    connected: false,
    average: null,
    readyCount: 0,
    unrepliedCount: 0,
    sent: false,
    replied: false,
    message: REVIEWS_NOT_CONNECTED,
  };
}
