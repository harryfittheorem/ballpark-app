"use client";
import { useRef,useState } from 'react';
import type { SuiteRecord } from '@/lib/crm/suite-types';
import type { CRMThread } from '@/lib/crm/types';
export default function CRMBulkTags({tags,threads,endpoint,onSaved}:{tags:SuiteRecord[];threads:CRMThread[];endpoint:string;onSaved:()=>void}) {
 const [tag,setTag]=useState(''),[selected,setSelected]=useState<string[]>([]),[reason,setReason]=useState(''),[preview,setPreview]=useState<{key:string;body:string;count:number}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef<{body:string;key:string}|null>(null);
 const definition=tags.find(t=>t.id===tag),type=String(definition?.data.entity||'opportunity');
 const choices=[...new Map(threads.map(t=>[type==='family'?t.family_id||'':t.id,`${t.parent} · ${t.athlete}`])).entries()].filter(([id])=>id);
 const fields={tag_id:tag,entity_type:type,entity_ids:selected,reason};
 const body=JSON.stringify(fields);
 async function run(apply:boolean) {
  setBusy(true);setError('');
  try {
   const base={kind:apply?'tag_bulk_apply':'tag_bulk_preview',...fields,...(apply?{preview_key:preview?.key}:{})};
   const fingerprint=JSON.stringify(base);
   if(pending.current?.body!==fingerprint)pending.current={body:fingerprint,key:crypto.randomUUID()};
   const key=pending.current.key;
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:{...base,key}})});
   const payload=await response.json();if(!response.ok)throw new Error(payload.error||'Bulk action not confirmed');
   if(apply){setPreview(null);setSelected([]);onSaved();}
   else setPreview({key,body,count:payload.suite.bulk_preview.rows.length});
   pending.current=null;
  }catch(e){setError(e instanceof Error?e.message:'Bulk action failed');}finally{setBusy(false);}
 }
 return <section className="suite-panel"><h3>Preview a bulk tag edit</h3><p>Manager-only. Explicit records, one entity scope and an audit reason. Preview never changes tags.</p>
  <label className="suite-field">Tag<select value={tag} onChange={e=>{setTag(e.target.value);setSelected([]);setPreview(null);}}><option value="">Choose active tag</option>{tags.filter(t=>!t.data.archived).map(t=><option key={t.id} value={t.id}>{String(t.data.name)} · {String(t.data.entity)}</option>)}</select></label>
  {choices.map(([id,label])=><label key={id} style={{display:'flex',alignItems:'center',gap:10,minHeight:44}}><input type="checkbox" checked={selected.includes(id)} onChange={e=>setSelected(v=>e.target.checked?[...v,id]:v.filter(x=>x!==id))}/>{label}</label>)}
  <label className="suite-field">Reason<input value={reason} onChange={e=>setReason(e.target.value)} maxLength={1000}/></label>
  <div className="suite-actions"><button className="suite-btn" disabled={busy||!tag||!selected.length||!reason.trim()} onClick={()=>void run(false)}>Preview bulk changes</button>
   <button className="suite-btn primary" disabled={busy||!preview||preview.body!==body} onClick={()=>void run(true)}>Apply reviewed changes</button></div>
  {preview&&<p role="status">{preview.count} distinct entities qualify. Changed selection or reason requires a fresh preview.</p>}
  {error&&<p className="suite-banner error" role="alert">{error}</p>}
 </section>;
}
