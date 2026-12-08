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

export type ReviewRequestChannel = 'sms' | 'email';

export type ReviewRequestSettings = {
  review_url: string;
  sms_template: string;
  email_subject: string;
  email_template: string;
  updated_at?: string;
  updated_by?: string;
};

export type ReviewRequestRecord = {
  id: string;
  thread_id: string;
  contact_name: string;
  destination: string;
  channel: ReviewRequestChannel;
  status: string;
  sent_at: string;
  actor_id: string;
  review_url: string;
  message_preview: string;
  error?: string;
};

export type ReviewRequestChannelStatus = {
  ready: boolean;
  mode?: string;
  sender?: string;
  reason?: string;
};

export type ReviewRequestsResponse = {
  revision: number;
  can_manage: boolean;
  settings: ReviewRequestSettings;
  requests: ReviewRequestRecord[];
  channels: {
    sms: ReviewRequestChannelStatus;
    email: ReviewRequestChannelStatus;
  };
  record?: ReviewRequestRecord;
  error?: string;
};

export const DEFAULT_REVIEW_REQUEST_SETTINGS: ReviewRequestSettings = {
  review_url: '',
  sms_template:
    "Hi {{contact_name}}, thanks for visiting {{location_name}}! If you have a moment, we'd love your feedback on Google: {{review_link}}",
  email_subject: 'How was your experience at {{location_name}}?',
  email_template:
    "Hi {{contact_name}},\n\nThank you for training with {{location_name}}! Your feedback helps other families find us.\n\nLeave a Google review here: {{review_link}}\n\nThank you,\n{{location_name}}",
};

export function renderReviewRequestTemplate(
  template: string,
  values: { contactName?: string; locationName?: string; reviewLink?: string },
): string {
  const contactName = (values.contactName || '').trim() || 'there';
  const locationName = (values.locationName || '').trim() || 'our facility';
  const reviewLink = (values.reviewLink || '').trim();
  return template
    .replace(/\{\{\s*contact_name\s*\}\}/gi, contactName)
    .replace(/\{\{\s*location_name\s*\}\}/gi, locationName)
    .replace(/\{\{\s*review_link\s*\}\}/gi, reviewLink);
}
