"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { type CustomDataProps, useCustomCatalog } from "./CRMCustomDataShared";

type ExactOption = { id: string; label: string };
type Props = CustomDataProps & {
  text: string;
  onChange: (text: string) => void;
  contactOptions?: ExactOption[];
  opportunityOptions?: ExactOption[];
  threadId?: string;
  /** When set, Insert writes into the caller's editor instead of this preview box. */
  onInsertToken?: (token: string) => void;
};
export default function CRMCustomMerge({ locationId, preview, text, onChange, contactOptions = [], opportunityOptions = [], threadId, onInsertToken }: Props) {
  const { catalog, loading, error, reload, post } = useCustomCatalog({ locationId, preview });
  const [contactId, setContactId] = useState("");
  const [opportunityId, setOpportunityId] = useState("");
  const [selected, setSelected] = useState("");
  const [fallback, setFallback] = useState("");
  const [result, setResult] = useState<{text:string;errors:string[];revision:number}|null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<{message:string;revision:number}|null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const requestSequence = useRef(0);
  const definitions = useMemo(() => (catalog?.definitions ?? []).filter(item=>!item.archived).sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label)), [catalog]);
  const contextKey = JSON.stringify([locationId, preview, text, contactId, opportunityId, threadId]);
  const contextVersion = useRef({key:contextKey,revision:0});
  if(contextVersion.current.key!==contextKey) contextVersion.current={key:contextKey,revision:contextVersion.current.revision+1};
  const contextRevision=contextVersion.current.revision;
  const visibleResult=result?.revision===contextRevision?result:null;
  const visibleError=previewError?.revision===contextRevision?previewError.message:"";
  useEffect(() => {
    setResult(null);
    setPreviewError(null);
    setPreviewBusy(false);
  }, [contextKey]);
  useEffect(() => {
    setContactId("");
    setOpportunityId("");
    setSelected("");
  }, [locationId]);
  useEffect(() => {
    if (contactId && !contactOptions.some(option=>option.id===contactId)) setContactId("");
    if (opportunityId && !opportunityOptions.some(option=>option.id===opportunityId)) setOpportunityId("");
  }, [contactOptions, opportunityOptions, contactId, opportunityId]);
  function insertToken() {
    const definition=definitions.find(item=>item.id===selected);
    if(!definition)return;
    const fallbackText=fallback.trim().replace(/[{}]/g, "");
    const token=fallbackText ? `{{custom.${definition.id}|${fallbackText}}}` : `{{custom.${definition.id}}}`;
    if(onInsertToken){
      onInsertToken(token);
      return;
    }
    if(!input.current)return;
    const start=input.current.selectionStart ?? text.length,end=input.current.selectionEnd ?? text.length;
    const next=`${text.slice(0,start)}${token}${text.slice(end)}`;
    onChange(next);
    requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(start+token.length,start+token.length);});
  }
  async function runPreview() {
    const requestId=++requestSequence.current;
    const targetRevision=contextVersion.current.revision;
    setPreviewBusy(true);setPreviewError(null);setResult(null);
    try {
      const payload=await post({kind:"preview",text,...(threadId?{thread_id:threadId}:{}),...(contactId?{contact_id:contactId}:{}),...(opportunityId?{opportunity_id:opportunityId}:{})});
      if(requestId!==requestSequence.current||contextVersion.current.revision!==targetRevision)return;
      const previewResult=payload.preview;
      if(!previewResult)throw new Error("The server did not return a merge preview.");
      setResult({...previewResult,revision:targetRevision});
    } catch(e){if(requestId===requestSequence.current&&contextVersion.current.revision===targetRevision)setPreviewError({message:e instanceof Error?e.message:"Preview unavailable.",revision:targetRevision});}
    finally{if(requestId===requestSequence.current&&contextVersion.current.revision===targetRevision)setPreviewBusy(false);}
  }
  return <div className="cd-shell cd-merge">
    <div className="cd-head"><div><span className="cd-kicker">SAFE MERGE TOKENS</span><h3>Insert custom field</h3><p>Stable UUID references survive field label and key changes. Preview is plain text only.</p></div></div>
    {error&&<div className="cd-alert" role="alert">{error}<button type="button" className="cd-button" onClick={()=>void reload()}>Retry</button></div>}
    <div className="cd-grid" style={{marginBottom:12}}>
      <label className="cd-field">Exact contact context<select className="cd-select" value={contactId} onChange={e=>setContactId(e.target.value)}><option value="">No contact selected</option>{contactOptions.map(option=><option key={option.id} value={option.id}>{option.label} · {option.id}</option>)}</select></label>
      <label className="cd-field">Exact opportunity context<select className="cd-select" value={opportunityId} onChange={e=>setOpportunityId(e.target.value)}><option value="">No opportunity selected</option>{opportunityOptions.map(option=><option key={option.id} value={option.id}>{option.label} · {option.id}</option>)}</select></label>
    </div>
    <div className="cd-merge-tools"><select className="cd-select" aria-label="Select custom field" value={selected} onChange={e=>setSelected(e.target.value)} disabled={loading||!definitions.length}><option value="">{loading?"Loading fields…":"Choose field to insert"}</option>{definitions.map(def=><option key={def.id} value={def.id}>{def.label} · {def.scope}</option>)}</select><button type="button" className="cd-button" disabled={!selected} onClick={insertToken}>Insert at cursor</button><button type="button" className="cd-button" disabled={loading} onClick={()=>void reload()} title="Reload custom fields">{loading?"…":"Refresh"}</button></div>
    <label className="cd-field" style={{marginTop:8}}>Fallback when this contact has no value<input className="cd-input" aria-label="Custom field fallback" value={fallback} maxLength={120} placeholder="Leave blank to omit the value" onChange={e=>setFallback(e.target.value)}/></label>
    <p className="cd-help">Reference format: {"{{custom.UUID}}"} or {"{{custom.UUID|fallback}}"}. An empty contact value uses the fallback, or nothing if you leave it blank. Location fields can preview without a contact or opportunity selection.</p>
    <textarea ref={input} className="cd-textarea" aria-label="Template wording with custom data" value={text} onChange={e=>{onChange(e.target.value);setResult(null);}} rows={5} style={{marginTop:10}}/>
    <div className="cd-row-actions" style={{marginTop:9}}><button type="button" className="cd-button primary" disabled={previewBusy||!text.trim()} onClick={()=>void runPreview()}>{previewBusy?"Resolving…":"Preview wording"}</button><span className="cd-help">{contactId||opportunityId?"Uses only the exact selected records.":"Location tokens can resolve now; contact or opportunity tokens require explicit context."}</span></div>
    {visibleError&&<div className="cd-alert" role="alert">{visibleError}</div>}
    {visibleResult&&<div style={{marginTop:12}}><strong>Resolved preview</strong>{visibleResult.errors.length>0?<><ul className="cd-error-list">{visibleResult.errors.map((item,index)=><li key={`${index}:${item}`}>{item}</li>)}</ul><p className="cd-help">Required values are unresolved. This preview cannot be applied.</p></>:<p className="cd-success">All references resolved. This is a preview only; saving wording never sends or publishes.</p>}<div className="cd-preview" aria-live="polite">{visibleResult.text}</div></div>}
  </div>;
}
