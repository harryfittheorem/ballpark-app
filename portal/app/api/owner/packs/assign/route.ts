import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  readIdempotencyKey,
  releaseIdempotencyKey,
} from '@/lib/actionGuard';

const TEN_MINUTES_MS = 10 * 60_000;

export async function POST(req: NextRequest) {
  let scopedIdemKey: string | null = null;
  try {
    const { tenantId } = await requireOwnerContext();
    const body = await req.json() as {
      athleteName: string;
      email: string;
      phone?: string | null;
      sessionTypeId: string;
      sessions: number;
      priceCents: number;
      notes?: string | null;
      idempotencyKey?: string;
    };

    if (!body.athleteName?.trim()) return NextResponse.json({ error: 'Athlete name required' }, { status: 400 });
    if (!body.email?.trim()) return NextResponse.json({ error: 'Email required' }, { status: 400 });
    if (!body.sessionTypeId) return NextResponse.json({ error: 'Session type required' }, { status: 400 });
    const sessions = Math.max(1, Math.min(52, Math.floor(body.sessions ?? 0)));
    if (sessions < 1) return NextResponse.json({ error: 'At least 1 session required' }, { status: 400 });

    const rawIdemKey = readIdempotencyKey(req, body);
    scopedIdemKey = rawIdemKey ? `packs-assign:${tenantId}:${rawIdemKey}` : null;
    if (scopedIdemKey) {
      const claim = claimIdempotencyKey(scopedIdemKey, TEN_MINUTES_MS);
      if (claim.state === 'in_flight') {
        return NextResponse.json({ error: 'This session pack is already being assigned.' }, { status: 409 });
      }
      if (claim.state === 'replay') {
        return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
      }
    }

    const supabase = createServiceClient();

    // Look up session type to get name
    const { data: sessionType } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('session_types')
      .select('name, duration_minutes')
      .eq('id', body.sessionTypeId)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (!sessionType) return NextResponse.json({ error: 'Session type not found' }, { status: 400 });

    // Find or create family by email
    const nameParts = body.athleteName.trim().split(' ');
    const kidFirst = nameParts[0] ?? body.athleteName.trim();
    const kidLast = nameParts.slice(1).join(' ') || null;
    const parentFirst = body.email.split('@')[0] ?? 'Parent';

    // Look for existing family
    let familyId: string | null = null;
    let kidId: string | null = null;

    const { data: existingFamily } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('families')
      .select('id, kids(id)')
      .eq('tenant_id', tenantId)
      .eq('parent_email', body.email.toLowerCase().trim())
      .maybeSingle();

    if (existingFamily) {
      familyId = existingFamily.id;
      const kids = existingFamily.kids as Array<{ id: string }> | null;
      kidId = kids?.[0]?.id ?? null;
    }

    if (!familyId) {
      // Create new family
      const { data: newFamily, error: familyErr } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
        .from('families')
        .insert({
          tenant_id: tenantId,
          parent_first_name: parentFirst,
          parent_last_name: '',
          parent_email: body.email.toLowerCase().trim(),
          parent_phone: body.phone ?? null,
        })
        .select('id')
        .single();
      if (familyErr || !newFamily) return NextResponse.json({ error: `Could not create family: ${familyErr?.message ?? 'unknown'}` }, { status: 500 });
      familyId = newFamily.id;
    }

    if (!kidId) {
      // Create kid record
      const { data: newKid, error: kidErr } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
        .from('kids')
        .insert({
          tenant_id: tenantId,
          family_id: familyId,
          first_name: kidFirst,
          last_name: kidLast,
        })
        .select('id')
        .single();
      if (kidErr || !newKid) return NextResponse.json({ error: `Could not create athlete: ${kidErr?.message ?? 'unknown'}` }, { status: 500 });
      kidId = newKid.id;
    }

    // Create the OTC membership (pack)
    const expiresAt = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    const planName = `${sessions}-Pack: ${sessionType.name}`;

    const { data: membership, error: memErr } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('memberships')
      .insert({
        tenant_id: tenantId,
        family_id: familyId,
        kid_id: kidId,
        plan_name: planName,
        plan_type: 'otc',
        status: 'active',
        amount_cents: body.priceCents,
        sessions_total: sessions,
        sessions_remaining: sessions,
        expires_at: expiresAt,
        started_at: new Date().toISOString().slice(0, 10),
      })
      .select('id')
      .single();

    if (memErr || !membership) {
      if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
      return NextResponse.json({ error: `Could not create pack: ${memErr?.message ?? 'unknown'}` }, { status: 500 });
    }

    const payload = { ok: true, membershipId: membership.id };
    if (scopedIdemKey) completeIdempotencyKey(scopedIdemKey, 200, payload, TEN_MINUTES_MS);
    return NextResponse.json(payload);
  } catch (err) {
    if (scopedIdemKey) releaseIdempotencyKey(scopedIdemKey);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}
