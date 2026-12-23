import {createServiceClient} from '@/lib/supabase/serviceClient';
import {getOwnerMembers} from '@/lib/supabase/ownerQueries';
import {directoryPauses} from './directoryPauses';
import {computeMemberDirectoryCounts, filterMemberGroups, findPossibleDuplicateMembers, groupMembersByAthlete, sortMemberGroups, type MemberStatusFilter, type MemberSortKey, type MemberSortDir} from '@/lib/memberDirectoryUtils';

export type Options = {
  page?: number; pageSize?: number; searchQuery?: string; programFilter?: string;
  statusFilter?: MemberStatusFilter; sortKey?: MemberSortKey; sortDir?: MemberSortDir;
  candidate?: {kidName:string;parentEmail:string;parentPhone:string}; exportAll?: boolean;
};
export async function memberPage(tenantId:string, options:Options) {
  const db = createServiceClient();
  // Risk, card expiry and engagement affect both global counts and ordering.
  const index = await getOwnerMembers(db,tenantId,true,true);
  const {searchQuery='',programFilter='all',statusFilter='all',sortKey='name',sortDir='asc'} = options;
  const groups = groupMembersByAthlete(index).sort((a,b)=>a.kidId.localeCompare(b.kidId));
  const sorted = sortMemberGroups(filterMemberGroups(groups,{searchQuery,programFilter,statusFilter}),sortKey,sortDir);
  const size = options.pageSize === 50 || options.pageSize === 20 ? options.pageSize : 10;
  const page = Math.max(1,Math.min(Math.ceil(sorted.length/size),Math.floor(Number(options.page))||1));
  const members = (options.exportAll === true ? sorted : sorted.slice((page-1)*size,page*size)).flatMap(g=>g.plans);
  const [pauses] = await Promise.all([
    options.exportAll ? null : directoryPauses(db,tenantId,members).catch(()=>null),
    (async () => {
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
  return {members, pauses, total:sorted.length, counts:computeMemberDirectoryCounts(index),
    programs:[...new Set(index.map(m=>m.program).filter(Boolean))].sort(),
    duplicates:options.candidate ? findPossibleDuplicateMembers(index,options.candidate).slice(0,3) : []};
}
