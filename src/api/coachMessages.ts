/**
 * Coach messages API helpers.
 *
 * v0.4 Step 4.9 added the read-side helper for the recipient picker. Step 4.10
 * adds the write side (`sendCoachMessage`) plus a small `getVideo` lookup so
 * the Send Confirmation screen can poll for the Mux poster as soon as the
 * webhook flips status to `ready`.
 *
 * RLS already lets a coach SELECT every kid + family in their tenant via the
 * `kids_select_coach_stub` / `families_select_coach_stub` policies
 * (see 20260505040800_rename_role_to_app_role_in_jwt.sql), so this file
 * doesn't need to filter by tenant_id client-side on the read paths.
 *
 * For inserts, the coach_messages_insert_own_coach RLS policy
 * (see 20260505080000_v04_videos_coach_messages.sql) requires
 * `tenant_id = (auth.jwt() ->> 'tenant_id')::uuid` AND
 * `sender_user_id = auth.uid()`. The client must therefore pass both —
 * tenant_id is supplied by the caller (read from `public.coaches.tenant_id`
 * via `useCoach`), and sender_user_id is taken from `useAuth().user.id`.
 */

import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';

/**
 * Flat row returned by `listTenantKids`, denormalised so the recipient
 * picker can render a row + group by family without an N+1 fetch.
 */
export type TenantKid = {
  kidId: string;
  firstName: string;
  lastName: string | null;
  ageGroup: string | null;
  avatarUrl: string | null;
  familyId: string;
  familyLastName: string;
  parentFirstName: string;
  parentLastName: string;
  primaryLocationId: string | null;
};

type KidWithFamilyRow = Pick<
  Tables<'kids'>,
  'id' | 'first_name' | 'last_name' | 'age_group' | 'avatar_url' | 'family_id'
> & {
  family:
    | Pick<
        Tables<'families'>,
        'id' | 'parent_first_name' | 'parent_last_name' | 'primary_location_id'
      >
    | null;
};

/**
 * Fetch every kid the coach can see (RLS scopes by tenant) along with the
 * family info needed to group + label rows. Sorted by family last name,
 * then kid first name — sorting happens client-side because PostgREST can't
 * `order` by an embedded resource's column.
 */
export async function listTenantKids(): Promise<TenantKid[]> {
  const { data, error } = await supabase
    .from('kids')
    .select(
      'id, first_name, last_name, age_group, avatar_url, family_id, family:families!inner(id, parent_first_name, parent_last_name, primary_location_id)',
    );
  if (error) throw error;

  const rows = (data ?? []) as unknown as KidWithFamilyRow[];

  const seen = new Set<string>();
  const mapped: TenantKid[] = rows
    .filter((r): r is KidWithFamilyRow & { family: NonNullable<KidWithFamilyRow['family']> } => !!r.family)
    .filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    })
    .map((r) => ({
      kidId: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      ageGroup: r.age_group,
      avatarUrl: r.avatar_url,
      familyId: r.family.id,
      familyLastName: r.family.parent_last_name,
      parentFirstName: r.family.parent_first_name,
      parentLastName: r.family.parent_last_name,
      primaryLocationId: r.family.primary_location_id ?? null,
    }));

  mapped.sort((a, b) => {
    const fam = a.familyLastName.localeCompare(b.familyLastName, undefined, {
      sensitivity: 'base',
    });
    if (fam !== 0) return fam;
    return a.firstName.localeCompare(b.firstName, undefined, {
      sensitivity: 'base',
    });
  });

  return mapped;
}

/**
 * Lightweight projection of `public.videos` used by the Send Confirmation
 * preview. We only need the lifecycle status + playback id (for the Mux
 * poster URL) + duration for an optional caption.
 */
export type VideoPreview = Pick<
  Tables<'videos'>,
  'id' | 'status' | 'mux_playback_id' | 'duration_seconds'
>;

/**
 * Fetch a single video row by id. Returns null when the row is not visible
 * to the caller (RLS) or doesn't exist; callers branch on null to render a
 * generic "couldn't load preview" state.
 */
export async function getVideo(videoId: string): Promise<VideoPreview | null> {
  const { data, error } = await supabase
    .from('videos')
    .select('id, status, mux_playback_id, duration_seconds')
    .eq('id', videoId)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/**
 * Input shape for `sendCoachMessage`.
 *
 * `messageText` is normalised by the caller — pass `null` for an empty note
 * so the row's `message_text` column is NULL (not an empty string), which
 * keeps the UI's "video-only" detection trivial. tenant_id and
 * sender_user_id are looked up server-side from the current Supabase
 * session + the caller's `public.coaches` row, so callers can't accidentally
 * pass mismatched values that would trip the
 * coach_messages_insert_own_coach RLS policy.
 */
export type SendCoachMessageInput = {
  videoId: string;
  recipientFamilyId: string;
  recipientKidId: string;
  messageText: string | null;
};

export type SentCoachMessage = Tables<'coach_messages'>;

/**
 * Flat row returned by `listSentCoachMessages()` for the coach "My Videos"
 * list. Denormalised so each row can render without extra fetches.
 */
export type SentCoachMessageRow = {
  id: string;
  createdAt: string;
  viewedAt: string | null;
  messageText: string | null;
  kidFirstName: string;
  kidLastName: string;
  familyLastName: string;
  videoStatus: Tables<'videos'>['status'] | null;
  muxPlaybackId: string | null;
  durationSeconds: number | null;
};

type SentCoachMessageJoinRow = Pick<
  Tables<'coach_messages'>,
  'id' | 'created_at' | 'viewed_at' | 'message_text'
> & {
  kid: Pick<Tables<'kids'>, 'first_name' | 'last_name'> | null;
  family: Pick<Tables<'families'>, 'parent_last_name'> | null;
  video: Pick<
    Tables<'videos'>,
    'status' | 'mux_playback_id' | 'duration_seconds'
  > | null;
};

/**
 * Fetch every coach_messages row sent by `userId`, joined to the recipient
 * kid + family (for display labels) and the attached video (for the Mux
 * poster). Sorted newest first.
 *
 * RLS already restricts SELECT to the caller's own sent messages via
 * `coach_messages_select_own_coach`; the explicit `sender_user_id` filter
 * keeps the planner honest (and matches the index on sender_user_id).
 */
export async function listSentCoachMessages(
  userId: string,
): Promise<SentCoachMessageRow[]> {
  const { data, error } = await supabase
    .from('coach_messages')
    .select(
      'id, created_at, viewed_at, message_text, kid:kids(first_name, last_name), family:families(parent_last_name), video:videos(status, mux_playback_id, duration_seconds)',
    )
    .eq('sender_user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;

  const rows = (data ?? []) as unknown as SentCoachMessageJoinRow[];
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    viewedAt: r.viewed_at,
    messageText: r.message_text,
    kidFirstName: r.kid?.first_name ?? 'Unknown',
    kidLastName: r.kid?.last_name ?? '',
    familyLastName: r.family?.parent_last_name ?? '',
    videoStatus: r.video?.status ?? null,
    muxPlaybackId: r.video?.mux_playback_id ?? null,
    durationSeconds: r.video?.duration_seconds ?? null,
  }));
}

/**
 * Latest coach message addressed to a kid, denormalised for the Home card.
 * `video` is null when the row hasn't been linked to a video yet (defensive
 * — coach_messages.video_id is nullable in the schema). `coach` is null
 * when the sender isn't found in `public.coaches` (e.g. the row was sent
 * by a deactivated coach whose row was hard-deleted).
 */
export type LatestCoachMessage = {
  id: string;
  createdAt: string;
  viewedAt: string | null;
  messageText: string | null;
  video: {
    status: Tables<'videos'>['status'];
    muxPlaybackId: string | null;
    durationSeconds: number | null;
  } | null;
  coach: { firstName: string; lastName: string } | null;
};

/**
 * Fetch the most recent coach_message addressed to the given kid, with the
 * related video (status + Mux playback id + duration) and the sending
 * coach's name attached. Returns null when no message exists.
 *
 * Two round-trips because there is no FK between
 * `coach_messages.sender_user_id` (-> auth.users) and
 * `coaches.user_id`, so PostgREST can't auto-embed the relation. Doing the
 * coach lookup as a second query keeps the join explicit and lets RLS on
 * `public.coaches` (tenant-scoped) handle visibility.
 *
 * RLS on `coach_messages` already restricts parents to messages addressed
 * to their family, so no extra filter beyond `recipient_kid_id` is needed.
 */
export async function getLatestCoachMessageForKid(
  kidId: string,
): Promise<LatestCoachMessage | null> {
  const { data: msg, error: msgErr } = await supabase
    .from('coach_messages')
    .select(
      'id, created_at, viewed_at, message_text, sender_user_id, video:videos(status, mux_playback_id, duration_seconds)',
    )
    .eq('recipient_kid_id', kidId)
    // Only coach→family messages on the Home card. Parent→coach messages
    // (recipient_coach_user_id IS NOT NULL) are in the Work tab thread and
    // should not surface here as "latest video from coach".
    .is('recipient_coach_user_id', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (msgErr) throw msgErr;
  if (!msg) return null;

  // Supabase typings model the embedded video as either array | object | null
  // depending on inferred cardinality; normalise to a single record.
  const videoRaw = msg.video as
    | { status: Tables<'videos'>['status']; mux_playback_id: string | null; duration_seconds: number | null }
    | { status: Tables<'videos'>['status']; mux_playback_id: string | null; duration_seconds: number | null }[]
    | null;
  const v = Array.isArray(videoRaw) ? videoRaw[0] ?? null : videoRaw;

  let coach: LatestCoachMessage['coach'] = null;
  if (msg.sender_user_id) {
    const { data: c, error: coachErr } = await supabase
      .from('coaches')
      .select('first_name, last_name')
      .eq('user_id', msg.sender_user_id)
      .maybeSingle();
    if (coachErr) throw coachErr;
    if (c) coach = { firstName: c.first_name, lastName: c.last_name };
  }

  return {
    id: msg.id,
    createdAt: msg.created_at,
    viewedAt: msg.viewed_at,
    messageText: msg.message_text,
    video: v
      ? {
          status: v.status,
          muxPlaybackId: v.mux_playback_id,
          durationSeconds: v.duration_seconds,
        }
      : null,
    coach,
  };
}

/**
 * List every coach_message addressed to the given kid, newest first. Used
 * by the parent Videos → Messages sub-tab to render the full coach-video
 * rail (latest at the top + history below). RLS already restricts the
 * row set to the parent's own family. Coach-name lookup is batched into
 * a single second round-trip for the union of distinct sender ids so the
 * payload stays O(1) round-trips even for chatty coaches.
 */
export async function listCoachMessagesForKid(
  kidId: string,
  opts: { limit?: number } = {},
): Promise<LatestCoachMessage[]> {
  const limit = opts.limit ?? 100;
  const { data: rows, error } = await supabase
    .from('coach_messages')
    .select(
      'id, created_at, viewed_at, message_text, sender_user_id, video:videos(status, mux_playback_id, duration_seconds)',
    )
    .eq('recipient_kid_id', kidId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  if (!rows || rows.length === 0) return [];

  const senderIds = Array.from(
    new Set(rows.map((r) => r.sender_user_id).filter((x): x is string => !!x)),
  );
  const coachByUserId = new Map<string, { firstName: string; lastName: string }>();
  if (senderIds.length > 0) {
    const { data: coaches, error: cErr } = await supabase
      .from('coaches')
      .select('user_id, first_name, last_name')
      .in('user_id', senderIds);
    if (cErr) throw cErr;
    (coaches ?? []).forEach((c) => {
      if (!c.user_id) return;
      coachByUserId.set(c.user_id, { firstName: c.first_name, lastName: c.last_name });
    });
  }

  return rows.map((r) => {
    const videoRaw = r.video as
      | { status: Tables<'videos'>['status']; mux_playback_id: string | null; duration_seconds: number | null }
      | { status: Tables<'videos'>['status']; mux_playback_id: string | null; duration_seconds: number | null }[]
      | null;
    const v = Array.isArray(videoRaw) ? videoRaw[0] ?? null : videoRaw;
    return {
      id: r.id,
      createdAt: r.created_at,
      viewedAt: r.viewed_at,
      messageText: r.message_text,
      video: v
        ? {
            status: v.status,
            muxPlaybackId: v.mux_playback_id,
            durationSeconds: v.duration_seconds,
          }
        : null,
      coach: r.sender_user_id ? coachByUserId.get(r.sender_user_id) ?? null : null,
    };
  });
}

/**
 * Single coach_message row joined with the attached video — the projection
 * the parent's playback screen needs (Step 4.13). RLS already restricts
 * SELECT to messages addressed to the caller's family, so no extra filter
 * is required.
 */
export type CoachMessageDetail = {
  id: string;
  recipientKidId: string;
  viewedAt: string | null;
  video: {
    id: string;
    status: Tables<'videos'>['status'];
    muxPlaybackId: string | null;
    durationSeconds: number | null;
  } | null;
};

type CoachMessageDetailRow = Pick<
  Tables<'coach_messages'>,
  'id' | 'recipient_kid_id' | 'viewed_at'
> & {
  video: Pick<
    Tables<'videos'>,
    'id' | 'status' | 'mux_playback_id' | 'duration_seconds'
  > | null;
};

/**
 * Fetch a single coach_message row + its attached video by message id.
 * Returns null if the row isn't visible (RLS) or doesn't exist.
 */
export async function getCoachMessageById(
  messageId: string,
): Promise<CoachMessageDetail | null> {
  const { data, error } = await supabase
    .from('coach_messages')
    .select(
      'id, recipient_kid_id, viewed_at, video:videos(id, status, mux_playback_id, duration_seconds)',
    )
    .eq('id', messageId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as unknown as CoachMessageDetailRow;
  // PostgREST may model the embedded video as object | array | null.
  const videoRaw = row.video as
    | CoachMessageDetailRow['video']
    | NonNullable<CoachMessageDetailRow['video']>[];
  const v = Array.isArray(videoRaw) ? videoRaw[0] ?? null : videoRaw;

  return {
    id: row.id,
    recipientKidId: row.recipient_kid_id,
    viewedAt: row.viewed_at,
    video: v
      ? {
          id: v.id,
          status: v.status,
          muxPlaybackId: v.mux_playback_id,
          durationSeconds: v.duration_seconds,
        }
      : null,
  };
}

/**
 * Idempotently mark a coach_message as viewed. The `viewed_at IS NULL`
 * filter means re-opening an already-viewed message is a no-op (0 rows
 * updated, no error). The column-level GRANT on `coach_messages` from
 * Step 4.1 means an UPDATE that touched any other column would be
 * rejected by Postgres before RLS even runs.
 */
export async function markCoachMessageViewed(messageId: string): Promise<void> {
  // Routed through the `mark_coach_message_viewed` SQL function (see
  // 20260505100000_v04_mark_coach_message_viewed_rpc.sql) so `viewed_at`
  // is stamped with the database's `now()` instead of the client's wall
  // clock. Avoids clock-skew drift between phones and the server. RLS +
  // the column-level UPDATE GRANT still apply (SECURITY INVOKER).
  //
  // Cast to `any` because the generated `Database` types haven't been
  // regenerated to include this RPC yet; the migration is the source of
  // truth and the function signature is fixed.
  const { error } = await (
    supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ error: unknown }>
  )('mark_coach_message_viewed', { p_message_id: messageId });
  if (error) throw error;
}

/**
 * Decode a single string claim from a JWT payload (base64url).
 * Server-side RLS independently validates the same claims, so a plain
 * decode without re-verification is safe for client-side UX use.
 */
function jwtStringClaim(token: string | undefined | null, key: string): string | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4;
    if (pad) b64 += '='.repeat(4 - pad);
    const payload = JSON.parse(globalThis.atob(b64)) as Record<string, unknown>;
    const val = payload[key];
    return typeof val === 'string' ? val : null;
  } catch {
    return null;
  }
}

/**
 * Insert a row into `public.coach_messages`. Mirrors `createBooking` in
 * `bookings.ts` — relies on RLS to reject any attempt to smuggle a row
 * into another tenant or impersonate another sender.
 *
 * tenant_id is read from the caller's `public.coaches` row when available.
 * For admin / owner / super_admin callers who have no coaches row by design,
 * falls back to the tenant_id claim in the JWT access token (same value,
 * different source — the server enforces RLS using the JWT claim directly).
 * sender_user_id is taken from `supabase.auth.getUser()` so the value
 * matches what auth.uid() will resolve to inside the RLS policy.
 * We `.select().single()` so callers get the freshly-inserted row
 * (id + created_at) for cache priming on the sent-videos list later.
 */
/**
 * Send a text-only reply from a coach to a family thread.
 * Unlike `sendCoachMessage` (which requires a videoId for the initial
 * video message), this is used for follow-up text replies in an existing thread.
 */
export async function sendCoachTextReply(input: {
  recipientFamilyId: string;
  recipientKidId: string;
  messageText: string;
}): Promise<SentCoachMessage> {
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr) throw userErr;
  if (!user) throw new Error('You appear to be signed out. Sign back in and try again.');

  const { data: coach, error: coachErr } = await supabase
    .from('coaches')
    .select('tenant_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (coachErr) throw coachErr;
  if (!coach) throw new Error('Coach profile not found for the current user.');

  const { data, error } = await supabase
    .from('coach_messages')
    .insert({
      tenant_id: coach.tenant_id,
      sender_user_id: user.id,
      video_id: null,
      recipient_family_id: input.recipientFamilyId,
      recipient_kid_id: input.recipientKidId,
      message_text: input.messageText,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function sendCoachMessage(
  input: SendCoachMessageInput,
): Promise<SentCoachMessage> {
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr) throw userErr;
  if (!user) throw new Error('You appear to be signed out. Sign back in and try again.');

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  const appRole = jwtStringClaim(accessToken, 'app_role');
  const staffRoles = ['admin', 'owner', 'super_admin'];

  const { data: coach, error: coachErr } = await supabase
    .from('coaches')
    .select('tenant_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (coachErr) throw coachErr;

  // Admin / owner / super_admin users have no coaches row by design.
  // Fall back to the JWT tenant_id claim so they can send messages.
  const tenantId =
    coach?.tenant_id ??
    (staffRoles.includes(appRole ?? '') ? jwtStringClaim(accessToken, 'tenant_id') : null);
  if (!tenantId) {
    throw new Error('Could not resolve tenant. Sign out, sign back in, and try again.');
  }

  const { data, error } = await supabase
    .from('coach_messages')
    .insert({
      tenant_id: tenantId,
      sender_user_id: user.id,
      video_id: input.videoId,
      recipient_family_id: input.recipientFamilyId,
      recipient_kid_id: input.recipientKidId,
      message_text: input.messageText,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

