"use client";
import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import CRMCustomMerge from "./CRMCustomMerge";
import type {MessagingState} from "@/lib/crm/messaging";
import {mergeConversationHistory,type ConversationMessage} from "./conversation-history";
type State=MessagingState & {
  conversation?:{id:string;revision:number;email?:string;email_consent:boolean;timezone?:string;contact_kind?:string;identity_reviewed:boolean};
  messages:ConversationMessage[];
};
export default function CRMNormalConversation({locationId,threadId,channel,onChanged,onSettings,hold,history=[],actorId="",active:isVisible=true,smsConsent,contactReviewed,recipientTimezone,contactName,defaultTimezone="America/Chicago",onConfirmContact,onRecordSmsConsent,onOpenContactPanel,composerTabs}:{
  locationId:string;threadId:string;channel:"sms"|"email";onChanged:()=>void;onSettings:()=>void;hold?:string|null;history?:ConversationMessage[];
  actorId?:string;active?:boolean;smsConsent?:boolean;contactReviewed?:boolean;recipientTimezone?:string|null;contactName?:string;defaultTimezone?:string;
  onConfirmContact?:(note:string,timezone:string)=>Promise<boolean>;onRecordSmsConsent?:(source:string)=>Promise<boolean>;onOpenContactPanel?:()=>void;
  composerTabs?:ReactNode;
}) {
  const [data,setData]=useState<State|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [text,setText]=useState(""),[subject,setSubject]=useState("Clubhouse conversation");
  const [email,setEmail]=useState(""),[reason,setReason]=useState(""),[consent,setConsent]=useState(false);
  const [smsPermissionOpen,setSmsPermissionOpen]=useState(false);
  const [smsPermissionSource,setSmsPermissionSource]=useState("");
  const [reviewOpen,setReviewOpen]=useState(false);
  const [reviewNote,setReviewNote]=useState("Confirmed contact details");
  const [reviewTz,setReviewTz]=useState(recipientTimezone || defaultTimezone);
  const [notice,setNotice]=useState("");
  const [customPreview,setCustomPreview]=useState(false);
  const [hydratedDraft,setHydratedDraft]=useState("");
  const draftKey=actorId?`crm-normal-draft:${actorId}:${locationId}:${threadId}:${channel}`:"";
   const generation=useRef(0),readSequence=useRef(0),pending=useRef(new Map<string,string>());
  const endpoint=`/api/crm/messaging?location_id=${encodeURIComponent(locationId)}&channel=${channel}&conversation_id=${encodeURIComponent(threadId)}`;
  const load=useCallback(async()=>{
    const identity=generation.current,sequence=++readSequence.current;
    try{
      const response=await fetch(endpoint,{credentials:"include",cache:"no-store"});
      const result=await response.json();
      if(identity!==generation.current || sequence!==readSequence.current)return;
      if(!response.ok)throw new Error(result.error || "Messaging status is unavailable");
      setData(result);setEmail(current=>current || result.conversation?.email || "");setError("");
    }catch(e){if(identity===generation.current && sequence===readSequence.current)setError(e instanceof Error?e.message:"Messaging unavailable");}
  },[endpoint]);
  useEffect(()=>{
    generation.current++;setData(null);setError("");setEmail("");setReason("");setConsent(false);setNotice("");setBusy(false);
    let restored:{text?:string;subject?:string}|null=null;
    try {const raw=draftKey?sessionStorage.getItem(draftKey):null;if(raw)restored=JSON.parse(raw);}
    catch {setError("Browser draft storage is unavailable. Keep this conversation open until your draft is saved.");}
    setText(typeof restored?.text==="string"?restored.text:"");
    setSubject(typeof restored?.subject==="string"?restored.subject:"Clubhouse conversation");
    setHydratedDraft(draftKey);pending.current.clear();
    return()=>{generation.current++;};
  },[load,draftKey]);
  useEffect(()=>{
    if(!draftKey || hydratedDraft!==draftKey)return;
    try {if(text)sessionStorage.setItem(draftKey,JSON.stringify({text,subject}));else sessionStorage.removeItem(draftKey);}
    catch {setError("Draft kept in this page only. Browser draft storage is unavailable.");}
  },[draftKey,hydratedDraft,text,subject]);
  useEffect(()=>{
    if(!isVisible)return;
    void load();
    // Metadata only: never triggers Gmail provider polling or grant refresh.
    const timer=setInterval(()=>void load(),10_000);
    return()=>{clearInterval(timer);};
  },[load,isVisible]);
  async function act(action:string,extra:Record<string,unknown>={}) {
    if(busy)return;
    const identity=generation.current,fingerprint=JSON.stringify([endpoint,action,extra]);
    const key=action==="reconcile"?String(extra.key):pending.current.get(fingerprint)||crypto.randomUUID();
    pending.current.set(fingerprint,key);
    setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch(endpoint,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,key,...extra})});
      const result=await response.json();
      if(identity!==generation.current)return;
      if(!response.ok)throw new Error(result.error || "Action was not confirmed");
      if(action==="send"){
        setNotice(result.status==="accepted"?(channel==="email"?"Google accepted the email. Inbox delivery is not confirmed.":"Twilio accepted the text. Delivery is not yet confirmed."):
          result.status==="unknown"||result.status==="attempting"?"The send outcome is uncertain. Recheck status; do not send it again.":`Message status: ${result.status}`);
        if(!["queued"].includes(result.status))setText("");
      }
      if(action==="email_consent"){setReason("");setConsent(false);}
      await load();onChanged();
    }catch(e){if(identity===generation.current)setError(e instanceof Error?e.message:"Action was not confirmed");}
    finally{if(identity===generation.current)setBusy(false);}
  }
  const active=!!data && ["test","live"].includes(data.mode) && data.connection_current &&
    (!data.expires_at || Date.parse(data.expires_at)>Date.now());
  const messages=mergeConversationHistory(history,data?.messages || []).filter(m=>!/^(Message status|Provider status)$/i.test((m.body||"").trim()));
  const fmtTime=(v:string)=>{const d=new Date(v);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(d);};
  const fmtStatus=(m:ConversationMessage)=>m.status==="delivered"?"Delivered":m.status==="accepted"?"Sent · awaiting delivery":m.status==="queued"&&m.historical?"Queued previously":m.status==="unconfirmed"?"Status unavailable":m.status;
  return <div className="cx-email-thread">
    <div className="cx-timeline" aria-label={`${channel==="email"?"Email":"Text"} messages`}>
      {messages.map(m=><article key={m.id} className={`cx-msg-row ${m.direction==="outbound"?"out":"in"}`}>
        <div className="cx-msg-bubble">
          {channel==="email"&&m.subject&&<strong className="cx-msg-subject">{m.subject}</strong>}
          <p>{m.body}</p>
        </div>
        <small className="cx-msg-meta">{m.direction==="outbound"?"You":"Contact"} · {fmtStatus(m)} · {fmtTime(m.created_at)}</small>
        {!m.historical&&["unknown","attempting"].includes(m.status)&&<button type="button" className="cx-btn" disabled={busy} onClick={()=>void act("reconcile",{key:m.id})}>Recheck status</button>}
      </article>)}
      {!messages.length&&<div className="cx-empty-chat"><p>No {channel==="email"?"emails":"texts"} yet. Write your first message below.</p></div>}
    </div>
    {hold==="STOP"&&<p className="cx-alert" role="status">This person opted out of SMS. Messaging remains suppressed.</p>}
    {channel==="sms"&&hold&&hold!=="STOP"&&<div className="cx-inline-alert" role="status">
      <strong>Sending paused: {hold}</strong>
      <div className="cx-inline-actions">
        {onConfirmContact&&<button type="button" onClick={()=>{setReviewTz(recipientTimezone||defaultTimezone);setReviewOpen(v=>!v);}}>{reviewOpen?"Hide contact confirmation":"Confirm contact & timezone"}</button>}
        {onOpenContactPanel&&<button type="button" onClick={onOpenContactPanel}>Edit contact details</button>}
      </div>
    </div>}
    {channel==="sms"&&hold!=="STOP"&&(!contactReviewed||!recipientTimezone)&&!hold&&<div className="cx-inline-alert" role="status">
      <strong>Contact name and timezone need confirmation before sending SMS.</strong>
      <div className="cx-inline-actions">
        {onConfirmContact&&<button type="button" onClick={()=>{setReviewTz(recipientTimezone||defaultTimezone);setReviewOpen(v=>!v);}}>{reviewOpen?"Hide confirmation":"Confirm contact & timezone"}</button>}
        {onOpenContactPanel&&<button type="button" onClick={onOpenContactPanel}>Edit contact details</button>}
      </div>
    </div>}
    {channel==="sms"&&hold!=="STOP"&&reviewOpen&&onConfirmContact&&<div className="cx-inline-permission">
      <p>Confirm <strong>{contactName||"this contact"}</strong> and their timezone for SMS replies.</p>
      <input aria-label="Recipient timezone" value={reviewTz} onChange={e=>setReviewTz(e.target.value)} placeholder={defaultTimezone} disabled={busy}/>
      <input aria-label="Review note" value={reviewNote} onChange={e=>setReviewNote(e.target.value)} placeholder="How was this contact verified?" disabled={busy}/>
      <button type="button" className="cx-btn" disabled={busy||!reviewTz.trim()||!reviewNote.trim()} onClick={async()=>{
        setBusy(true);
        try{if(await onConfirmContact(reviewNote.trim(),reviewTz.trim())){setReviewOpen(false);setNotice("Contact confirmed.");await load();onChanged();}}
        finally{setBusy(false);}
      }}>Confirm contact</button>
    </div>}
    {channel==="sms"&&hold!=="STOP"&&smsConsent===false&&<div className="cx-inline-alert" role="status">
      <strong>SMS permission not recorded yet.</strong>
      <div className="cx-inline-actions">
        {onRecordSmsConsent&&<button type="button" onClick={()=>setSmsPermissionOpen(v=>!v)}>{smsPermissionOpen?"Hide SMS permission":"Record SMS permission"}</button>}
      </div>
      {smsPermissionOpen&&onRecordSmsConsent&&<div className="cx-inline-permission">
        <p>Record only permission you have confirmed for inquiry SMS. This does not authorize marketing.</p>
        <input aria-label="SMS permission source" placeholder="How did this contact approve SMS replies?" value={smsPermissionSource} onChange={e=>setSmsPermissionSource(e.target.value)} disabled={busy}/>
        <button type="button" className="cx-btn" disabled={busy||!smsPermissionSource.trim()} onClick={async()=>{
          setBusy(true);
          try{if(await onRecordSmsConsent(smsPermissionSource.trim())){setSmsPermissionOpen(false);setSmsPermissionSource("");setNotice("SMS permission recorded.");await load();onChanged();}}
          finally{setBusy(false);}
        }}>Save SMS permission</button>
      </div>}
    </div>}
    {channel==="sms"&&!active&&<p className="cx-inline-alert">SMS sending unavailable until channel readiness is confirmed. <button type="button" onClick={onSettings}>Communication Channels</button></p>}
    {error&&<p className="cx-alert" role="alert">{error}</p>}
    {notice&&<div className="cx-status-pill" role="status">{notice}</div>}
    {channel==="email"&&data?.conversation?.contact_kind!=="staff_test"&&!data?.conversation?.email_consent&&
      <div className="cx-composer"><p>Record this contact’s email permission before sending. Review identity and timezone in Contact details first.</p>
        <label>Recipient email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></label>
        <label>Permission source<input value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} disabled={busy}/></label>
        <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy}/>This person explicitly approved email contact at this address.</label>
        <button className="cx-btn" disabled={busy||!consent||!email||!reason.trim()||!data?.conversation?.identity_reviewed}
          onClick={()=>void act("email_consent",{thread_id:threadId,email:email.trim().toLowerCase(),reason,confirm_consent:true})}>Record email permission</button>
      </div>}
    <div className="cx-composer">
      <div className="cx-composer-bar">
        {composerTabs}
        <span className="cx-sender-pill">{channel==="email"?"Email":"SMS"}{data?.mode?` · ${data.mode}`:""}{data?.sender?` · ${data.sender}`:""}</span>
      </div>
      {channel==="email"&&<label className="cx-subject-field">Subject<input value={subject} maxLength={200} disabled={busy} onChange={e=>setSubject(e.target.value)}/></label>}
      {customPreview?<CRMCustomMerge key={`${locationId}:${threadId}:${channel}`} locationId={locationId} preview={false} threadId={threadId} text={text} onChange={setText}/>:
        <textarea aria-label={channel==="email"?"Email message":"Text message"} disabled={busy} value={text} maxLength={channel==="sms"?1600:4000}
          onChange={e=>setText(e.target.value)} placeholder={channel==="email"?"Write an email…":"Write a text message…"}/>}
      {/\{\{|\}\}/.test(text+subject)&&<p role="alert">Merge references are preview-only. Unresolved wording cannot be sent.</p>}
      <div className="cx-compose-footer">
        <button type="button" className="cx-link" disabled={busy} onClick={()=>setCustomPreview(v=>!v)}>{customPreview?"Hide custom data":"Insert custom data"}</button>
        <div>
          {channel==="email"&&<button className="cx-btn" disabled={busy||!active} onClick={()=>void act("poll")}>Check for replies</button>}
          <button className="cx-primary" disabled={busy||!!hold||!active||!text.trim()||!data?.conversation || /\{\{|\}\}/.test(text+subject) ||
            channel==="email"&&(!subject.trim()||data.conversation.contact_kind!=="staff_test"&&!data.conversation.email_consent)}
            onClick={()=>void act("send",{thread_id:threadId,thread_revision:data?.conversation?.revision,text,subject,confirm_send:true})}>
            {busy?"Sending…":channel==="email"?"Send email":"Send SMS"}</button>
        </div>
      </div>
    </div>
  </div>;
}
