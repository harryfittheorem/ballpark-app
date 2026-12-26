/**
 * Assign a session pack (OTC membership) to an athlete, finding or creating
 * the family by parent email. Shared by POST /api/owner/packs/assign, which
 * is also the handler behind the `pack_assign` agent tool.
 *
 * public.kids has no tenant_id column: tenant scoping goes through
 * kids.family_id -> families.tenant_id, so every family lookup filters on
 * the owner's tenant and kids are only read through a tenant-scoped family.
 *
 * Writes are made with compensation: if a later step fails, the athlete and
 * family this request created are removed again (only when they hold no
 * other athletes or memberships), so a failure leaves nothing behind.
 */
import { emailUsedOutsideOwnerScope } from '@/lib/memberEmailValidation';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  withIdempotencyHold,
} from '@/lib/actionGuard';

export const PACK_ASSIGN_IDEMPOTENCY_TTL_MS = 10 * 60_000;

export interface AssignPackInput {
  kidId?: string;
  familyId?: string;
  athleteName?: string;
  email?: string;
  phone?: string | null;
  sessionTypeId?: string;
  sessions?: number;
  priceCents?: number;
  notes?: string | null;
}

export interface AssignPackResult {
  status: number;
  body: Record<string, unknown>;
}

type KidRow = { id: string; first_name: string | null; last_name: string | null };
type FamilyRow = { id: string; created_at?: string | null; kids: KidRow[] | null };

const norm = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Escape LIKE wildcards so an email such as first_last@x.com matches literally. */
const likeLiteral = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export function splitAthleteName(name: string): { first: string; last: string | null } {
  const parts = name.trim().split(/\s+/);
  return { first: parts[0] ?? name.trim(), last: parts.slice(1).join(' ') || null };
}

/**
 * Pick the existing athlete the pack belongs to. A full-name match wins; with
 * only a first name typed, a single athlete with that first name matches.
 * Otherwise there is no match and the caller creates the named athlete.
 */
export function matchAthlete(kids: KidRow[], first: string, last: string | null): KidRow | null {
  const f = norm(first);
  const l = norm(last);
  const exact = kids.find((k) => norm(k.first_name) === f && norm(k.last_name) === l);
  if (exact) return exact;
  if (!l) {
    const byFirst = kids.filter((k) => norm(k.first_name) === f);
    if (byFirst.length === 1) return byFirst[0]!;
  }
  return null;
}

function fail(status: number, error: string): AssignPackResult {
  return { status, body: { ok: false, error } };
}

export async function assignPack(
  supabase: SupabaseClient,
  tenantId: string,
  input: AssignPackInput,
): Promise<AssignPackResult> {
  const directKidId = input.kidId?.trim() ?? '';
  const athleteName = input.athleteName?.trim() ?? '';
  const email = input.email?.trim().toLowerCase() ?? '';
  if (!directKidId) {
    if (!athleteName) return fail(400, 'Athlete name required');
    if (!email) return fail(400, 'Email required');
  }
  if (!input.sessionTypeId) return fail(400, 'Session type required');
  const sessions = Math.max(1, Math.min(52, Math.floor(Number(input.sessions) || 0)));
  const priceCents = Math.round(Number(input.priceCents));
  if (!Number.isFinite(priceCents) || priceCents < 0) return fail(400, 'Price must be zero or more');

  const { data: sessionType, error: typeErr } = await supabase
    .from('session_types')
    .select('name')
    .eq('id', input.sessionTypeId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (typeErr) return fail(500, `Could not load session type: ${typeErr.message}`);
  if (!sessionType) return fail(400, 'Session type not found');

  let familyId: string | null = null;
  let kidId: string | null = null;
  let kidFirst = '';
  let kidLast: string | null = null;

  if (directKidId) {
    const { data: kidRow, error: kidLookupErr } = await supabase
      .from('kids')
      .select('id, family_id, families!inner(id, tenant_id)')
      .eq('id', directKidId)
      .eq('families.tenant_id', tenantId)
      .maybeSingle();
    if (kidLookupErr) return fail(500, `Could not verify athlete: ${kidLookupErr.message}`);
    if (!kidRow) return fail(404, 'Selected athlete was not found for this facility.');
    kidId = (kidRow as { id: string }).id;
    familyId = (kidRow as { family_id: string }).family_id;
  } else {
    const split = splitAthleteName(athleteName);
    kidFirst = split.first;
    kidLast = split.last;

    // Tenant-scoped family lookup. Several rows can share an email (for example
    // an orphan left by an earlier failure), so prefer one that has athletes.
    const { data: families, error: famLookupErr } = await supabase
      .from('families')
      .select('id, created_at, kids(id, first_name, last_name)')
      .eq('tenant_id', tenantId)
      .ilike('parent_email', likeLiteral(email))
      .order('created_at', { ascending: true })
      .limit(10);
    if (famLookupErr) return fail(500, `Could not look up family: ${famLookupErr.message}`);

    const candidates = (families ?? []) as FamilyRow[];
    const existingFamily = candidates.find((f) => (f.kids ?? []).length > 0) ?? candidates[0] ?? null;

    familyId = existingFamily?.id ?? null;
    kidId = existingFamily ? matchAthlete(existingFamily.kids ?? [], kidFirst, kidLast)?.id ?? null : null;
  }
  let createdFamilyId: string | null = null;
  let createdKidId: string | null = null;

  const rollback = async () => {
    if (createdKidId) {
      const { count } = await supabase
        .from('memberships')
        .select('id', { count: 'exact', head: true })
        .eq('kid_id', createdKidId);
      if (!count) await supabase.from('kids').delete().eq('id', createdKidId).eq('family_id', familyId!);
    }
    if (createdFamilyId) {
      const [{ count: kidCount }, { count: memCount }] = await Promise.all([
        supabase.from('kids').select('id', { count: 'exact', head: true }).eq('family_id', createdFamilyId),
        supabase.from('memberships').select('id', { count: 'exact', head: true }).eq('family_id', createdFamilyId),
      ]);
      if (!kidCount && !memCount) {
        await supabase.from('families').delete().eq('id', createdFamilyId).eq('tenant_id', tenantId);
      }
    }
  };

  try {
    if (!familyId) {
      if (await emailUsedOutsideOwnerScope(tenantId, email)) return fail(409, `A family with email ${email} already exists.`);
      // Same default as account signup (handle_new_user): the tenant's first
      // location by name. Without a home location the athlete cannot be booked.
      const { data: home } = await supabase
        .from('locations')
        .select('id')
        .eq('tenant_id', tenantId)
        .order('name', { ascending: true })
        .limit(1)
        .maybeSingle();
      const { data: newFamily, error: familyErr } = await supabase
        .from('families')
        .insert({
          tenant_id: tenantId,
          parent_first_name: email.split('@')[0] || 'Parent',
          parent_last_name: '',
          parent_email: email,
          parent_phone: input.phone?.trim() || null,
          primary_location_id: (home as { id: string } | null)?.id ?? null,
        })
        .select('id')
        .single();
      if (familyErr || !newFamily) return fail(500, `Could not create family: ${familyErr?.message ?? 'unknown'}`);
      familyId = (newFamily as { id: string }).id;
      createdFamilyId = familyId;
    }

    if (!kidId) {
      // No tenant_id here: kids inherit the tenant from their family.
      const { data: newKid, error: kidErr } = await supabase
        .from('kids')
        .insert({ family_id: familyId, first_name: kidFirst, last_name: kidLast })
        .select('id')
        .single();
      if (kidErr || !newKid) {
        await rollback();
        return fail(500, `Could not create athlete: ${kidErr?.message ?? 'unknown'}`);
      }
      kidId = (newKid as { id: string }).id;
      createdKidId = kidId;
    }

    const { data: membership, error: memErr } = await supabase
      .from('memberships')
      .insert({
        tenant_id: tenantId,
        family_id: familyId,
        kid_id: kidId,
        plan_name: `${sessions}-Pack: ${(sessionType as { name: string }).name}`,
        plan_type: 'otc',
        status: 'active',
        amount_cents: priceCents,
        sessions_total: sessions,
        sessions_remaining: sessions,
        expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
        // Full timestamp: a date alone means midnight and sorts behind plans
        // added earlier the same day, both on profiles and when booking.
        started_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (memErr || !membership) {
      await rollback();
      return fail(500, `Could not create pack: ${memErr?.message ?? 'unknown'}`);
    }

    return {
      status: 200,
      body: {
        ok: true,
        membershipId: (membership as { id: string }).id,
        familyId,
        kidId,
        createdFamily: Boolean(createdFamilyId),
        createdAthlete: Boolean(createdKidId),
      },
    };
  } catch (err) {
    await rollback().catch(() => { /* surface the original error */ });
    throw err;
  }
}

/**
 * Idempotent wrapper: a duplicate of a successful request replays the first
 * response, a concurrent duplicate gets 409, and any failure releases the key
 * so the owner can retry the same form straight away.
 */
export async function assignPackIdempotent(
  supabase: SupabaseClient,
  tenantId: string,
  input: AssignPackInput,
  rawIdemKey: string | null,
): Promise<AssignPackResult> {
  return withIdempotencyHold(async (hold) => {
    const scopedKey = rawIdemKey ? `packs-assign:${tenantId}:${rawIdemKey}` : null;
    if (scopedKey) {
      const claim = claimIdempotencyKey(scopedKey, PACK_ASSIGN_IDEMPOTENCY_TTL_MS);
      if (claim.state === 'in_flight') return fail(409, 'This session pack is already being assigned.');
      if (claim.state === 'replay') {
        return { status: claim.responseStatus, body: claim.responseBody as Record<string, unknown> };
      }
      hold.key = scopedKey;
    }
    const result = await assignPack(supabase, tenantId, input);
    if (scopedKey && result.status === 200) {
      completeIdempotencyKey(scopedKey, 200, result.body, PACK_ASSIGN_IDEMPOTENCY_TTL_MS);
    }
    return result;
  });
}
