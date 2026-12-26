import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AssistantContext } from './context';
import { allowedRole } from '@/lib/agent/policy';
import { featuresFor } from './catalogue';

export async function jump(ctx: AssistantContext, query: string) {
  const q = query.trim().slice(0, 80).toLowerCase();
  const recentKey = [ctx.userId, ctx.effectiveRole, ...ctx.effectiveLocationIds].join(':');
  const result = {
    recentKey,
    pages: featuresFor(ctx),
    role: ctx.role,
    effectiveRole: ctx.effectiveRole,
    locations: ctx.allowedLocations,
    network: ctx.network,
    tenantWide: ctx.tenantWide,
  };
  if (!q || !allowedRole(ctx, 'find_members')) return { ...result, members: [] };
  const members = [];
  for (const site of ctx.allowedLocations) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await createServiceClient()
        .from('families')
        .select('id,parent_first_name,parent_last_name,kids(id,first_name,last_name)')
        .eq('tenant_id', site.tenantId)
        .eq('primary_location_id', site.id)
        .order('id')
        .range(offset, offset + 499);
      if (error) throw new Error('Member search unavailable.');
      for (const f of data)
        for (const k of f.kids) {
          const label = [k.first_name, k.last_name].filter(Boolean).join(' ');
          const parent = [f.parent_first_name, f.parent_last_name].filter(Boolean).join(' ');
          if (!`${label} ${parent}`.toLowerCase().includes(q)) continue;
          const href =
            ctx.role === 'owner' ? `/owner/players/${k.id}` : `/${ctx.role}/agents/member?kid=${k.id}`;
          members.push({ label, detail: `${parent} · ${site.name}`, href, member: true, section: 'Members' });
          if (members.length === 8) return { ...result, members };
        }
      if (data.length < 500) break;
    }
  }
  return { ...result, members };
}
