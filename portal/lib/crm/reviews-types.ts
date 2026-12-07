export type GoogleReview = {
  reviewId: string; name?: string; reviewer?: { displayName?: string; profilePhotoUrl?: string; isAnonymous?: boolean };
  starRating: string; comment?: string; createTime: string; updateTime: string;
  reviewReply?: { comment: string; updateTime: string };
};
export type ReviewsPage = { reviews?: GoogleReview[]; averageRating?: number; totalReviewCount?: number; nextPageToken?: string };
export type ReviewsStatus = {
  state: string; revision: number; can_manage: boolean; can_reply: boolean;
  readiness: { project: boolean; oauth: boolean; storage: boolean; retention: boolean; authorization: boolean; public_replies: boolean; blockers: string[] };
  mapping?: { account: string; location: string };
  page?: ReviewsPage; page_key: string; observed_at?: string; last_successful_sync?: string;
  next_refresh_at?: string; error?: string; synthetic: boolean;
  content_expires_at?: string;
  operation?: { id: string; reviewId: string; kind: string; status: string };
  accounts?: { name: string; accountName?: string }[]; accounts_next?: string;
  locations?: { name: string; title?: string; storefrontAddress?: { addressLines?: string[]; locality?: string; postalCode?: string } }[];
  locations_next?: string; authorization_url?: string;
};
