import {createServiceClient} from '@/lib/supabase/serviceClient';
import {getOwnerMembers} from '@/lib/supabase/ownerQueries';
import {directoryPauses} from './directoryPauses';
import {activeOwnerScope} from './scopeStore';
import {execution} from '@/lib/agent/requestScope';
import {type MemberDirectoryCounts, type MemberStatusFilter, type MemberSortKey, type MemberSortDir} from '@/lib/memberDirectoryUtils';

export type Options = {
  page?: number; pageSize?: number; searchQuery?: string; programFilter?: string;
  statusFilter?: MemberStatusFilter; sortKey?: MemberSortKey; sortDir?: MemberSortDir;
  candidate?: {kidName:string;parentEmail:string;parentPhone:string}; exportAll?: boolean;
};
export async function memberPage(tenantId:string, options:Options) {
  const db = createServiceClient();
  // RPC POSTs bypass PostgREST URL scoping. Never read authority from options.
  const owner = activeOwnerScope();
  const delegated = execution.getStore()?.ctx;
  if ((owner && owner.tenantId !== tenantId) || (delegated && delegated.tenantId !== tenantId)) throw Error('Invalid directory scope');
  const locations = delegated ? delegated.effectiveLocationIds.filter(id => !owner || owner.ids.includes(id)) : owner?.ids ?? null;
  const {searchQuery, programFilter, statusFilter, sortKey, sortDir, candidate} = options;
  const {data,error} = await db.rpc('owner_member_window', {
    p_tenant:tenantId, p_locations:locations, p_now:new Date().toISOString(),
    p_options:{searchQuery,programFilter,statusFilter,sortKey,sortDir,candidate,
      page:Math.min(2147483647,Math.max(1,Math.floor(Number(options.page))||1)),
      pageSize:[20,50].includes(Number(options.pageSize)) ? Number(options.pageSize) : 10,
      exportAll:options.exportAll === true},
  });
  if(error || !data) throw Error('Member page unavailable');
  const window = data as {ids:string[][];duplicates:string[];total:number;counts:MemberDirectoryCounts;programs:string[]};
  const ids = window.ids.flat();
  const selected = [...new Set([...ids,...window.duplicates])];
  const index = new Map<string,Awaited<ReturnType<typeof getOwnerMembers>>[number]>();
  for(let i=0;i<selected.length;i+=60){
    const plans = await getOwnerMembers(db,tenantId,true,true,selected.slice(i,i+60));
    for(const plan of plans) index.set(plan.id,plan);
  }
  if(selected.some(id=>!index.has(id))) throw Error('Member page changed. Please retry.');
  const members=ids.map(id=>index.get(id)!);
  // CSV has no lifetime column. Avoid paging through paid events for every plan.
  const exporting = options.exportAll === true;
  const [pauses] = await Promise.all([
    exporting ? null : directoryPauses(db,tenantId,members).catch(()=>null),
    (async () => {
      if (exporting) return;
      for(let i=0;i<members.length;i+=60){
        const batch = new Map(members.slice(i,i+60).map(m=>[m.id,m]));
        for(let start=0;;start+=500){
          const {data,error} = await db.from('payment_events').select('membership_id,amount_cents')
            .eq('tenant_id',tenantId).eq('status','paid').in('membership_id',[...batch.keys()])
            .order('id').range(start,start+499);
          if(error || !data) throw Error('Payment totals unavailable');
          for(const row of data) { const member=batch.get(row.membership_id); if(member) member.lifetime+=row.amount_cents; }
          if(data.length<500) break;
        }
        for(const member of batch.values()) member.lifetime/=100;
      }
    })(),
  ]);
  return {members, pauses, total:window.total, counts:window.counts, programs:window.programs,
    duplicates:window.duplicates.map(id=>index.get(id)!)};
}
