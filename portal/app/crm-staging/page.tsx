import { cookies } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import { stagingContext, stagingCookie } from '@/lib/crm/staging';
import { previewReady, localSQL } from '@/lib/crm/local';
import CRMWorkspace from '@/components/crm/CRMWorkspace';
import CorporateWorkspace from '@/components/crm/CorporateWorkspace';
export const dynamic='force-dynamic';
export default async function StagingPage({ searchParams }: { searchParams: Promise<{view?: string}> }) {
  if(!previewReady())notFound();
  const jar=await cookies();
  const ctx=await stagingContext(new Request('http://staging.invalid',{headers:{cookie:`${stagingCookie}=${jar.get(stagingCookie)?.value||''}`}}));
  if(!ctx){
    const requested = (await searchParams).view;
    const view = ['overview','inbox','contacts','pipeline','calendars','workflows','journeys','audiences','reports','recovery','rollout','settings'].includes(requested ?? '') ? requested : undefined;
    redirect(`/crm-staging/login${view ? `?view=${encodeURIComponent(view)}` : ''}`);
  }
  const location=ctx.locations[0];
  if(!location)return <main>No approved staging location. An existing staff capability and explicit location grant are required.</main>;
  const corporate=await localSQL(`SELECT crm_suite_corporate('${location.id}');`,ctx);
  return <><div style={{background:'#1C1B1A',color:'#FAF6E8',padding:'10px 24px',display:'flex',justifyContent:'space-between',gap:12}}>
    <span>Synthetic staging records · {corporate?'Corporate templates':ctx.role==='coach'?'Location staff':'Location manager'} · Real transport only after explicit staff-only connection approval</span>
    <form action="/crm-staging/signout" method="post"><button style={{minHeight:44,padding:'0 14px',border:'1px solid #F1E5AD',color:'#F1E5AD',background:'transparent'}}>Sign out</button></form>
  </div>{corporate?<CorporateWorkspace actorId={ctx.userId} locations={ctx.locations}/>:<CRMWorkspace preview initialLocation={location.id} initialActor={ctx.userId}/>}</>;
}
