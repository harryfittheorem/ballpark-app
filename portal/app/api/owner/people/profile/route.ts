import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type TimelineKind = 'message' | 'call' | 'visit' | 'payment' | 'drill' | 'note' | 'video';

interface TimelineEvent {
  id: string;
  kind: TimelineKind;
  title: string;
  detail: string;
  atLabel: string;
  atMs: number;
}

function whenLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

function event(id: string, kind: TimelineKind, title: string, detail: string, iso: string | null | undefined): TimelineEvent {
  const atMs = iso ? new Date(iso).getTime() : 0;
  return { id, kind, title, detail, atLabel: whenLabel(iso), atMs: Number.isNaN(atMs) ? 0 : atMs };
}

/**
 * GET /api/owner/people/profile?location_id=&id=
 * One athlete or lead profile with a combined timeline. HitTrax is not used.
 */
export async function GET(req: Request, _ctx?: unknown, lookup?: UserLookup) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const url = new URL(req.url);
  const locationId = url.searchParams.get('location_id') ?? '';
  const id = url.searchParams.get('id') ?? '';
  if (!locationId || !id) return NextResponse.json({ error: 'location_id and id are required.' }, { status: 400 });

  const service = createServiceClient();
  const location = await service.from('locations').select('id').eq('id', locationId).eq('tenant_id', auth.tenantId).maybeSingle();
  if (!location.data) return NextResponse.json({ error: 'Location not found.' }, { status: 404 });

  const timeline: TimelineEvent[] = [];

  if (id.startsWith('lead:')) {
    const threadId = id.slice(5);
    const thread = await service.from('crm_threads').select('id, phone, data, family_id').eq('id', threadId).eq('tenant_id', auth.tenantId).eq('location_id', locationId).maybeSingle();
    if (!thread.data) return NextResponse.json({ error: 'That lead is not on this location’s list.' }, { status: 404 });
    const data = (thread.data.data ?? {}) as Record<string, unknown>;
    const activity = await service.from('crm_activity').select('id, kind, evidence, created_at').eq('thread_id', threadId).order('created_at', { ascending: false }).limit(40);
    for (const row of activity.data ?? []) {
      const evidence = (row.evidence ?? {}) as Record<string, unknown>;
      const body = typeof evidence.body === 'string' ? evidence.body : typeof evidence.text === 'string' ? evidence.text : row.kind;
      const kind: TimelineKind = /call/i.test(row.kind) ? 'call' : 'message';
      timeline.push(event(row.id, kind, kind === 'call' ? 'Call' : 'Message', body, row.created_at));
    }
    timeline.sort((a, b) => b.atMs - a.atMs);
    return NextResponse.json({
      ok: true,
      profile: {
        id,
        contact_kind: 'lead',
        name: typeof data.parent === 'string' ? data.parent : 'Lead',
        phone: thread.data.phone,
        email: typeof data.email === 'string' ? data.email : null,
        timeline,
      },
    });
  }

  const kid = await service.from('kids').select('id, family_id, first_name, last_name').eq('id', id).maybeSingle();
  if (!kid.data) return NextResponse.json({ error: 'That member is not on this location’s list.' }, { status: 404 });
  const family = await service.from('families').select('id, tenant_id, primary_location_id, parent_first_name, parent_last_name, parent_phone, parent_email').eq('id', kid.data.family_id).maybeSingle();
  if (!family.data || family.data.tenant_id !== auth.tenantId || family.data.primary_location_id !== locationId) {
    return NextResponse.json({ error: 'That member is not on this location’s list.' }, { status: 404 });
  }

  const [bookings, payments, assignments, messages, threads] = await Promise.all([
    service.from('bookings').select('id, scheduled_start, status, coach_id').eq('kid_id', kid.data.id).order('scheduled_start', { ascending: false }).limit(30),
    service.from('payment_events').select('id, amount_cents, created_at, status').eq('family_id', family.data.id).order('created_at', { ascending: false }).limit(30),
    service.from('assignments').select('id, title, status, feedback, created_at, submitted_video_url, drill_video_id').eq('kid_id', kid.data.id).order('created_at', { ascending: false }).limit(30),
    service.from('coach_messages').select('id, message_text, created_at, sender_display').eq('recipient_kid_id', kid.data.id).order('created_at', { ascending: false }).limit(30),
    service.from('crm_threads').select('id').eq('tenant_id', auth.tenantId).eq('location_id', locationId).eq('family_id', family.data.id).limit(5),
  ]);

  for (const row of bookings.data ?? []) {
    timeline.push(event(row.id, 'visit', 'Visit', row.status, row.scheduled_start));
  }
  for (const row of payments.data ?? []) {
    timeline.push(event(row.id, 'payment', 'Payment', `${row.status} · $${((row.amount_cents ?? 0) / 100).toFixed(2)}`, row.created_at));
  }
  for (const row of assignments.data ?? []) {
    timeline.push(event(row.id, 'drill', row.title || 'Drill', row.status, row.created_at));
    if (row.feedback) timeline.push(event(`${row.id}-note`, 'note', 'Coach note', row.feedback, row.created_at));
    if (row.submitted_video_url || row.drill_video_id) {
      timeline.push(event(`${row.id}-video`, 'video', 'Video', row.title || 'Drill video', row.created_at));
    }
  }
  for (const row of messages.data ?? []) {
    timeline.push(event(row.id, 'message', row.sender_display || 'Coach message', row.message_text || '', row.created_at));
  }
  for (const thread of threads.data ?? []) {
    const activity = await service.from('crm_activity').select('id, kind, evidence, created_at').eq('thread_id', thread.id).order('created_at', { ascending: false }).limit(30);
    for (const row of activity.data ?? []) {
      const evidence = (row.evidence ?? {}) as Record<string, unknown>;
      const body = typeof evidence.body === 'string' ? evidence.body : typeof evidence.summary === 'string' ? evidence.summary : row.kind;
      const kind: TimelineKind = /call/i.test(row.kind) ? 'call' : /note/i.test(row.kind) ? 'note' : 'message';
      timeline.push(event(row.id, kind, kind === 'call' ? 'Call' : kind === 'note' ? 'Note' : 'Message', body, row.created_at));
    }
  }

  timeline.sort((a, b) => b.atMs - a.atMs);
  return NextResponse.json({
    ok: true,
    profile: {
      id: kid.data.id,
      kid_id: kid.data.id,
      family_id: family.data.id,
      contact_kind: 'member',
      name: [kid.data.first_name, kid.data.last_name].filter(Boolean).join(' '),
      parent_name: [family.data.parent_first_name, family.data.parent_last_name].filter(Boolean).join(' '),
      phone: family.data.parent_phone,
      email: family.data.parent_email,
      timeline,
    },
  });
}
