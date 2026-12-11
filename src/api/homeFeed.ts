import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

const db = supabase as unknown as SupabaseClient;

export type AnnouncementCategory = 'announcement' | 'location_update' | 'news' | 'camp';

export type FamilyAnnouncement = {
  id: string;
  location_id: string | null;
  category: AnnouncementCategory;
  title: string;
  body: string;
  camp_event_id: string | null;
  is_pinned: boolean;
  published_at: string;
  expires_at: string | null;
};

export type UpcomingCampDay = {
  id: string;
  day_number: number;
  starts_at: string;
  ends_at: string;
  cage_number: string | null;
};

export type FamilyUpcomingCamp = {
  id: string;
  name: string;
  offering_category: 'camp' | 'clinic';
  description: string | null;
  price_cents: number;
  capacity: number;
  enrolled_count: number;
  remaining_spots: number;
  already_enrolled: boolean;
  location_id: string;
  location_name: string;
  stripe_ready: boolean;
  days: UpcomingCampDay[];
};

export async function fetchFamilyAnnouncements(): Promise<FamilyAnnouncement[]> {
  const { data, error } = await db
    .from('announcements')
    .select('id, location_id, category, title, body, camp_event_id, is_pinned, published_at, expires_at')
    .eq('is_published', true)
    .order('is_pinned', { ascending: false })
    .order('published_at', { ascending: false })
    .limit(20);

  if (error) throw new Error(error.message);
  return (data ?? []) as FamilyAnnouncement[];
}

export async function fetchFamilyUpcomingCamps(kidId: string | null | undefined): Promise<FamilyUpcomingCamp[]> {
  const { data, error } = await db.rpc('get_family_upcoming_camps', {
    p_kid_id: kidId ?? null,
  });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as FamilyUpcomingCamp[]) : [];
}

export type CampCheckoutIntentResponse = {
  ok: true;
  already_enrolled?: boolean;
  checkout_intent_id: string;
  payment_intent_id?: string;
  client_secret?: string;
  customer_id?: string;
  ephemeral_key_secret?: string;
  connected_account_id?: string;
  publishable_key?: string;
  amount_cents?: number;
  event_name?: string;
  enrollment_id?: string;
  payment_status?: string;
};

export type CampConfirmResponse = {
  ok: true;
  already_fulfilled: boolean;
  confirmation_id: string;
  enrollment_id: string;
  booking_ids: string[];
};

async function campPortalPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('Please sign in to register for a camp.');

  const base = process.env.EXPO_PUBLIC_PORTAL_URL?.replace(/\/$/, '');
  if (!base) throw new Error('Portal URL is not configured for camp checkout.');

  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Server error (HTTP ${res.status}). Please try again.`);
  }

  if (!res.ok) {
    throw new Error((json.error as string | undefined) ?? `Checkout request failed (${res.status}).`);
  }

  return json as T;
}

export function createCampCheckoutIntent(input: {
  eventId: string;
  kidId: string;
  idempotencyKey: string;
}): Promise<CampCheckoutIntentResponse> {
  return campPortalPost<CampCheckoutIntentResponse>('/api/mobile/camps/checkout', {
    event_id: input.eventId,
    kid_id: input.kidId,
    idempotency_key: input.idempotencyKey,
  });
}

export function confirmCampCheckout(input: {
  checkoutIntentId: string;
  paymentIntentId?: string;
}): Promise<CampConfirmResponse> {
  return campPortalPost<CampConfirmResponse>('/api/mobile/camps/confirm', {
    checkout_intent_id: input.checkoutIntentId,
    payment_intent_id: input.paymentIntentId,
  });
}
