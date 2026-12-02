import { mappingFor } from '@/lib/crm/ingress';
import { notFound } from 'next/navigation';
import InquiryForm from '@/components/crm/InquiryForm';
import { PublicThemeScope } from '@/components/glass/PublicThemeScope';
export const dynamic='force-dynamic';
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{preview?:string}>}) {
  const {id}=await params,{preview}=await searchParams;
  let source;try{source=await mappingFor(id,preview==='1');}catch{notFound();}
  if(!source||source.data.kind!=='native')notFound();
  return <PublicThemeScope><InquiryForm sourceId={id} preview={preview==='1'}/></PublicThemeScope>;
}
