"use client";
import { visiblePoll } from '@/lib/visiblePoll';
import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import CRMCustomMerge from "./CRMCustomMerge";
import type {MessagingState} from "@/lib/crm/messaging";
import {readJsonResponse} from "@/lib/crm/safe-json";
import {mergeConversationHistory,type ConversationMessage} from "./conversation-history";
import {mergeMessagesAndMilestones,type ConversationMilestone} from "./conversation-milestones";
import ConversationMilestonePill from "./ConversationMilestonePill";
type State=MessagingState & {
  conversation?:{id:string;revision:number;email?:string;email_consent:boolean;timezone?:string;contact_kind?:string;identity_reviewed:boolean};
  messages:ConversationMessage[];
};
export default function CRMNormalConversation({locationId,threadId,channel,onChanged,onSettings,hold,history=[],milestones=[],showActivity=true,actorId="",active:isVisible=true,smsConsent,contactReviewed,recipientTimezone,contactName,defaultTimezone="America/Chicago",onConfirmContact,onRecordSmsConsent,onOpenContactPanel,composerTabs}:{
  locationId:string;threadId:string;channel:"sms"|"email";onChanged:()=>void;onSettings:()=>void;hold?:string|null;history?:ConversationMessage[];
  milestones?:ConversationMilestone[];showActivity?:boolean;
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
      const parsed=await readJsonResponse<State & {error?:string}>(response,"Messaging status is unavailable");
      if(identity!==generation.current || sequence!==readSequence.current)return;
      if(!parsed.ok)throw new Error(parsed.error || "Messaging status is unavailable");
      const result=parsed.data;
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
    const timer=visiblePoll(()=>void load(),10_000);
    return()=>{timer();};
  },[load,isVisible]);
  async function act(action:string,extra:Record<string,unknown>={}) {
    if(busy)return;
    const identity=generation.current;
    setBusy(true);setError("");setNotice("");
    try{
      let payloadExtra=extra;
      if(action==="send"){
        const freshRes=await fetch(endpoint,{credentials:"include",cache:"no-store"});
        const freshData=await freshRes.json().catch(()=>null);
        if(identity!==generation.current)return;
        if(freshRes.ok && freshData?.conversation?.revision!==undefined){
          setData(freshData);
          payloadExtra={...extra,thread_revision:freshData.conversation.revision};
        }
      }
      const fingerprint=JSON.stringify([endpoint,action,payloadExtra]);
      const key=action==="reconcile"?String(payloadExtra.key):pending.current.get(fingerprint)||crypto.randomUUID();
      pending.current.set(fingerprint,key);
      const response=await fetch(endpoint,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,key,...payloadExtra})});
      const parsed=await readJsonResponse<{status?:string;error?:string}>(response,"Action was not confirmed");
      if(identity!==generation.current)return;
      if(!parsed.ok)throw new Error(parsed.error || "Action was not confirmed");
      const result=parsed.data;
      if(action==="send"){
        const sendStatus=result.status||"";
        setNotice(sendStatus==="accepted"?(channel==="email"?"Google accepted the email. Inbox delivery is not confirmed.":"Twilio accepted the text. Delivery is not yet confirmed."):
          sendStatus==="unknown"||sendStatus==="attempting"?"The send outcome is uncertain. Recheck status; do not send it again.":`Message status: ${sendStatus}`);
        if(!["queued"].includes(sendStatus))setText("");
      }
      if(action==="email_consent"){setReason("");setConsent(false);}
      await load();onChanged();
    }catch(e){if(identity===generation.current)setError(e instanceof Error?e.message:"Action was not confirmed");}
    finally{if(identity===generation.current)setBusy(false);}
  }
  const active=!!data && ["test","live"].includes(data.mode) && data.connection_current &&
    (!data.expires_at || Date.parse(data.expires_at)>Date.now());
  const messages=mergeConversationHistory(history,data?.messages || []).filter(m=>!/^(Message status|Provider status)$/i.test((m.body||"").trim()));
  const timelineEntries=mergeMessagesAndMilestones(messages,milestones,showActivity);
  const fmtTime=(v:string)=>{const d=new Date(v);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(d);};
  const fmtStatus=(m:ConversationMessage)=>m.status==="delivered"?"Delivered":m.status==="accepted"?"Sent · awaiting delivery":m.status==="queued"&&m.historical?"Queued previously":m.status==="unconfirmed"?"Status unavailable":m.status;
  const fmtAttribution=(m:ConversationMessage)=>{
    if(m.direction!=="outbound")return "";
    if(m.workflow_id)return ` · Workflow: ${m.workflow_name||m.workflow_id.slice(0,8)}`;
    if(m.bulk_batch_id)return ` · Bulk: ${m.bulk_batch_name||m.bulk_batch_id.slice(0,8)}`;
    return "";
  };
  return <div className="cx-email-thread">
    <div className="cx-timeline" aria-label={`${channel==="email"?"Email":"Text"} messages`}>
      {timelineEntries.map(entry=>entry.kind==="milestone"
        ?<ConversationMilestonePill key={`ms:${entry.item.id}`} milestone={entry.item} timezone={defaultTimezone}/>
        :<article key={entry.item.id} className={`cx-msg-row ${entry.item.direction==="outbound"?"out":"in"}`}>
        <div className="cx-msg-bubble">
          {channel==="email"&&entry.item.subject&&<strong className="cx-msg-subject">{entry.item.subject}</strong>}
          <p>{entry.item.body}</p>
        </div>
        <small className="cx-msg-meta">{entry.item.direction==="outbound"?"You":"Contact"} · {fmtStatus(entry.item)} · {fmtTime(entry.item.created_at)}{fmtAttribution(entry.item)}</small>
        {!entry.item.historical&&["unknown","attempting"].includes(entry.item.status)&&<button type="button" className="cx-btn" disabled={busy} onClick={()=>void act("reconcile",{key:entry.item.id})}>Recheck status</button>}
      </article>)}
      {!timelineEntries.length&&<div className="cx-empty-chat"><p>No {channel==="email"?"emails":"texts"} yet. Write your first message below.</p></div>}
    </div>
    {hold==="STOP"&&<p className="cx-alert" role="status">This contact replied STOP (DND) and cannot be messaged.</p>}
    {channel==="sms"&&data!==null&&!active&&<div className="cx-channel-warning" role="alert"><strong>SMS not configured</strong><p>This location&apos;s SMS channel is not connected. A manager needs to set up Communication Channels before messages can be sent.</p><button type="button" onClick={onSettings}>Open Communication Channels</button></div>}
    {channel==="sms"&&data===null&&!error&&!active&&<p className="cx-inline-alert">Checking channel status…</p>}
    {error&&<p className="cx-alert" role="alert">{error}</p>}
    {notice&&<div className="cx-status-pill" role="status">{notice}</div>}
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
          <button className="cx-primary" disabled={busy||hold==="STOP"||!active||!text.trim()||data===null|| /\{\{|\}\}/.test(text+subject) ||
            (channel==="email"&&!subject.trim())}
            onClick={()=>void act("send",{thread_id:threadId,thread_revision:data?.conversation?.revision,text,subject,confirm_send:true})}>
            {busy?"Sending…":channel==="email"?"Send email":"Send SMS"}</button>
        </div>
      </div>
    </div>
  </div>;
}
