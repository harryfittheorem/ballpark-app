"use client";
import {useRef,useState} from 'react';
import type {SuiteRecord} from '@/lib/crm/suite-types';
import type {CRMThread} from '@/lib/crm/types';
export default function CRMTestMailbox({records,threads,endpoint,onSaved}:{records:SuiteRecord[];threads:CRMThread[];endpoint:string;onSaved:()=>void}){
 const [thread,setThread]=useState(''),[reference,setReference]=useState(''),[text,setText]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const pending=useRef<{body:string;key:string}|null>(null);
 const enabled=records.some(r=>r.kind==='mailbox'&&r.data.enabled===true&&r.data.status==='test-adapter');
 const mail=records.filter(r=>r.kind==='email'&&r.data.thread_id===thread);
 async function reply(){
  setBusy(true);setMessage('');
  try{
   const fields={kind:'mail_reply',thread_id:thread,reply_to:reference,text,subject:'Synthetic staff reply'};
   const body=JSON.stringify(fields);if(pending.current?.body!==body)pending.current={body,key:crypto.randomUUID()};
   const result=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:{...fields,key:pending.current.key}})});
   const payload=await result.json();if(!result.ok)throw new Error(payload.error||'Reply not confirmed');
   pending.current=null;setText('');setMessage('Test reply persisted. No email provider or delivery was used.');onSaved();
  }catch(e){setMessage(e instanceof Error?e.message:'Reply failed');}finally{setBusy(false);}
 }
 return <section className="suite-panel"><h3>Location test mailbox</h3><p>Interface rehearsal only. Gmail/OAuth and real sending are not connected. Revoking the mailbox blocks replies.</p>
  <label className="suite-field">Private thread<select value={thread} onChange={e=>{setThread(e.target.value);setReference('');}}><option value="">Choose thread</option>{threads.map(t=><option key={t.id} value={t.id}>{t.parent} · {t.athlete}</option>)}</select></label>
  {mail.map(r=><article className="suite-record" key={r.id}><strong>{String(r.data.direction||'inbound')} · {String(r.data.subject||'No subject')}</strong><p>{String(r.data.text)}</p><p className="suite-note">{String(r.data.status)} · ID {String(r.data.provider_message_id)}</p></article>)}
  <label className="suite-field">Reply to provider message<select value={reference} onChange={e=>setReference(e.target.value)}><option value="">Choose exact reference</option>{mail.map(r=><option key={r.id} value={String(r.data.provider_message_id)}>{String(r.data.subject||r.data.provider_message_id)}</option>)}</select></label>
  <label className="suite-field">Staff reply<textarea value={text} maxLength={4000} onChange={e=>setText(e.target.value)}/></label>
  <button className="suite-btn" disabled={busy||!enabled||!reference||!text.trim()} onClick={()=>void reply()}>Persist test reply</button>
  {!enabled&&<p className="suite-banner">A manager must enable the isolated test adapter first. No live mailbox is available.</p>}
  {message&&<p role="status">{message}</p>}
 </section>;
}
