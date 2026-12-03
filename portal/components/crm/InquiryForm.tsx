"use client";
import { useRef,useState } from 'react';
import './crm.css';
export default function InquiryForm({sourceId,preview}:{sourceId:string;preview:boolean}) {
 const event=useRef(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 return <main className="clubhouse-crm" style={{minHeight:'100vh',padding:24}}><section className="crm-section" style={{maxWidth:540,margin:'24px auto'}}>
  <span className="crm-eyebrow">Clubhouse · Infinite Hitting</span><h1>Ask about an evaluation</h1>
  {preview&&<p className="crm-preview">Synthetic staging form · no family will be contacted</p>}
  <p>This records your inquiry for staff review. It does not reserve an opening or enroll you in marketing.</p>
  <form onSubmit={async e=>{e.preventDefault();setBusy(true);setMessage('');if(!event.current)event.current=crypto.randomUUID();const data=Object.fromEntries(new FormData(e.currentTarget));
   try{const r=await fetch(`/api/crm/ingress/native${preview?'?preview=1':''}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,age:Number(data.age),source_id:sourceId,event_id:event.current})});
   const b=await r.json();if(!r.ok)throw new Error(b.error);setMessage(b.received?'Inquiry received for staff review.':'Inquiry retained for identity review. No booking or outreach was started.');}
   catch(f){setMessage(f instanceof Error?f.message:'Unable to confirm inquiry');}finally{setBusy(false);}}}>
   {[['adult_name','Guardian name','text'],['athlete_name','Athlete name','text'],['age','Athlete age','number'],['phone','Phone with country code','tel'],['program','Program interest','text']].map(([name,label,type])=><label key={name} style={{display:'block',marginTop:14}}>{label}<input name={name} type={type} required maxLength={120} min={type==='number'?1:undefined} max={type==='number'?120:undefined} style={{display:'block',minHeight:44,width:'100%',background:'#0F0E0E',color:'#FAF6E8',padding:10,border:'1px solid #666'}}/></label>)}
   <button className="crm-btn gold" style={{marginTop:18}} disabled={busy}>{busy?'Submitting…':'Send inquiry'}</button>
  </form>{message&&<p role="status">{message}</p>}
 </section></main>;
}
