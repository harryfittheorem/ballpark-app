import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * Owner portal — list families + kids in this tenant for the coach message
 * recipient picker. Uses the owner's session client so RLS (families_owner_select,
 * kids_owner_select) filters results to the owner's tenant automatically.
 */
import { NextResponse } from "next/server";
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { readAppRole, readTenantId } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type FamilyRecipient = {
  familyId: string;
  parentName: string;
  kids: { kidId: string; kidName: string }[];
};

async function onGET(request: Request) {
  const {client: supabase, user, session, unavailable} = await getRequestAuth();
  if (unavailable) return NextResponse.json({error:'Sign-in unavailable. Nothing loaded. Retry.'},{status:503});
  if (!user || user.id !== session?.user.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const role = readAppRole(session);
  if (role !== "owner" && role !== "super_admin" && !agentTarget(session?.user?.id)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) {
    return NextResponse.json({ error: "no_tenant" }, { status: 403 });
  }

  const params = new URL(request.url).searchParams;
  const limit = Math.min(50, Math.max(1, Math.trunc(Number(params.get('limit'))) || 25));
  const offset = Math.max(0, Math.trunc(Number(params.get('offset'))) || 0);
  const terms = (params.get('search') ?? '').trim().slice(0,80).split(/\s+/).filter(Boolean);
  if (!Number.isSafeInteger(offset + limit) || terms.some(t => !/^[\p{L}\p{M}\p{N}'’-]+$/u.test(t)))
    return NextResponse.json({error:'Invalid page or name. Nothing loaded. Try a name without punctuation.'},{status:400});
  // Empty embeds for matching children keep all siblings in the returned picker row.
  const embeds = terms.map((_,i) => `match${i}:kids()`);
  let query = supabase.from('families')
    .select(['id,parent_first_name,parent_last_name,kids!inner(id,first_name,last_name)',...embeds].join(','))
    .eq('tenant_id',tenantId);
  const ids = agentTarget(user.id)?.effectiveLocationIds ?? activeOwnerScope()?.ids;
  if (ids) query = query.in('primary_location_id',ids);
  terms.forEach((term,i) => {
    query = query.or(`first_name.ilike.*${term}*,last_name.ilike.*${term}*`,{referencedTable:`match${i}`})
      .or(`parent_first_name.ilike.*${term}*,parent_last_name.ilike.*${term}*,match${i}.not.is.null`);
  });
  const {data,error} = await query.order('parent_last_name').order('id')
    .order('first_name',{referencedTable:'kids'}).order('id',{referencedTable:'kids'})
    .range(offset,offset+limit-1);
  if (error) return NextResponse.json({error:'Families unavailable. Nothing loaded. Please retry.'},{status:503});
  type Family = {id:string;parent_first_name:string;parent_last_name:string;kids:{id:string;first_name:string;last_name:string}[]};
  const result: FamilyRecipient[] = ((data ?? []) as unknown as Family[]).map(f => ({
    familyId:f.id, parentName:[f.parent_first_name,f.parent_last_name].filter(Boolean).join(' '),
    kids:f.kids.map(k => ({kidId:k.id,kidName:[k.first_name,k.last_name].filter(Boolean).join(' ')})),
  }));
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

export const GET = ownerRoute(onGET);
