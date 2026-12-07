"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useCustomCatalog, type CustomDataProps, type CustomDefinition, type CustomFolder, type CustomOption, type CustomType, type CustomScope, type CustomData, type CustomValue, typeLabel } from "./CRMCustomDataShared";
import { CUSTOM_TYPES } from "@/lib/crm/custom-data";

type DefinitionDraft = { id?: string; version?: number; key: string; label: string; scope: CustomScope | "location"; type: CustomType; folder_id: string | null; order: number; options: CustomOption[]; archived: boolean };
type FolderDraft = { id?: string; version?: number; label: string; order: number };
const blankDefinition = (): DefinitionDraft => ({ key: "", label: "", scope: "contact", type: "short_text", folder_id: null, order: 0, options: [], archived: false });

export default function CRMCustomDataSettings(props: CustomDataProps) {
  const { catalog, loading, error, reload, post } = useCustomCatalog(props);
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [definition, setDefinition] = useState<DefinitionDraft | null>(null);
  const [folder, setFolder] = useState<FolderDraft | null>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [locationDraft, setLocationDraft] = useState<Record<string, { set: boolean; value: unknown }>>({});
  const [definitionConflict, setDefinitionConflict] = useState(false);
  const data = catalog as CustomData | null;
  const definitions = useMemo(() => (data?.definitions ?? []).filter(item => (includeArchived || !item.archived) && `${item.label} ${item.key} ${item.scope} ${item.type}`.toLowerCase().includes(search.toLowerCase())).sort((a,b) => a.order - b.order || a.label.localeCompare(b.label)), [data, includeArchived, search]);
  const folders = useMemo(() => (data?.folders ?? []).filter(item => (includeArchived || !item.archived) && item.label.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label)), [data, includeArchived, search]);
  const locationFields = (data?.definitions ?? []).filter(item=>item.scope==="location"&&!item.archived).sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label));
  const locationValues = new Map((data?.values ?? []).map((value: CustomValue)=>[value.definition_id,value] as const));
  async function saveDefinition() {
    if (!definition || !definition.label.trim() || !definition.key.trim() || (definition.type.includes("select") && definition.options.filter(option => !option.archived).length === 0)) return;
    setBusy(true); setActionError(""); setNotice("");
    try {
      await post({ kind: "definition_save", id: definition.id ?? crypto.randomUUID(), version: definition.version ?? 0, data: { key: definition.key.trim(), label: definition.label.trim(), scope: definition.scope, type: definition.type, folder_id: definition.folder_id, order: definition.order, options: definition.options, archived: definition.archived } });
      setDefinition(null); setNotice("Field definition saved."); await reload();
    } catch (e) { setDefinitionConflict(!!(e&&typeof e==="object"&&"conflict" in e)); setActionError(e instanceof Error ? e.message : "Definition was not saved."); } finally { setBusy(false); }
  }
  async function saveFolder() {
    if (!folder?.label.trim()) return;
    setBusy(true); setActionError(""); setNotice("");
    try {
      await post({ kind: "folder_save", id: folder.id ?? crypto.randomUUID(), version: folder.version ?? 0, data: { label: folder.label.trim(), order: folder.order, archived: false } });
      setFolder(null); setNotice("Folder saved."); await reload();
    } catch (e) { setDefinitionConflict(!!(e&&typeof e==="object"&&"conflict" in e)); setActionError(e instanceof Error ? e.message : "Folder was not saved."); } finally { setBusy(false); }
  }
  async function archiveFolder(item: CustomFolder) {
    const activeChildren = (data?.definitions ?? []).filter(def => def.folder_id === item.id && !def.archived);
    if (activeChildren.length) { setActionError("Move or archive the active fields in this folder before archiving it."); return; }
    if (!window.confirm(`Archive “${item.label}”? It will remain in history.`)) return;
    setBusy(true);
    try { await post({ kind: "folder_save", id: item.id, version: item.version, data: { label: item.label, order: item.order, archived: true } }); await reload(); }
    catch (e) { setDefinitionConflict(!!(e&&typeof e==="object"&&"conflict" in e)); setActionError(e instanceof Error ? e.message : "Folder was not archived."); }
    finally { setBusy(false); }
  }
  async function archiveDefinition(item: CustomDefinition) {
    if (!window.confirm(`Archive “${item.label}”? Existing values and references are retained.`)) return;
    setBusy(true); setActionError("");
    try { await post({ kind: "definition_save", id: item.id, version: item.version, data: { key: item.key, label: item.label, scope: item.scope, type: item.type, folder_id: item.folder_id, order: item.order, options: item.options, archived: true } }); await reload(); }
    catch (e) { setActionError(e instanceof Error ? e.message : "Field was not archived."); } finally { setBusy(false); }
  }
  async function moveDefinition(item: CustomDefinition, step: -1 | 1) {
    const index = definitions.findIndex(row => row.id === item.id);
    const neighbor = definitions[index + step];
    if (!neighbor) return;
    const updates = [item, neighbor].map((row, i) => post({ kind: "definition_save", id: row.id, version: row.version, data: { key: row.key, label: row.label, scope: row.scope, type: row.type, folder_id: row.folder_id, order: item.order === neighbor.order ? row.order + (i === 0 ? step : -step) : i === 0 ? neighbor.order : item.order, options: row.options, archived: row.archived } }));
    setBusy(true);
    try { await Promise.all(updates); await reload(); } catch (e) { setActionError(e instanceof Error ? e.message : "Ordering was not saved."); } finally { setBusy(false); }
  }
  function editDefinition(item: CustomDefinition) {
    setDefinition({ id:item.id, version:item.version, key:item.key, label:item.label, scope:item.scope, type:item.type, folder_id:item.folder_id, order:item.order, options:item.options.map(option=>({...option})), archived:item.archived });
  }
  const addOption = () => setDefinition(current => current ? { ...current, options: [...current.options, { id: crypto.randomUUID(), label: "", archived: false }] } : current);
  const changeOption = (id: string, patch: Partial<CustomOption>) => setDefinition(current => current ? { ...current, options: current.options.map(option => option.id === id ? { ...option, ...patch } : option) } : current);
  async function refreshKeepDefinitionDraft() {
    const fresh=await reload();
    if(!fresh)return;
    if(definition?.id) {
      const latest=fresh.definitions.find(item=>item.id===definition.id);
      if(latest)setDefinition(current=>current?{...current,version:latest.version}:current);
    }
    if(folder?.id) {
      const latest=fresh.folders.find(item=>item.id===folder.id);
      if(latest)setFolder(current=>current?{...current,version:latest.version}:current);
    }
    setDefinitionConflict(false);
    setActionError("Latest version loaded. Your draft is retained; compare changes before saving again.");
  }
  const locationInitial = (type: string): unknown => type==="boolean" ? false : type==="number" ? 0 : type==="multi_select" ? [] : "";
  async function saveLocationValue(definition: CustomDefinition) {
    const saved=locationValues.get(definition.id);
    const current=locationDraft[definition.id]??{set:!!saved,value:saved?.value};
    setBusy(true);setActionError("");setNotice("");
    try {
      await post({kind:"value_save",definition_id:definition.id,subject_id:props.locationId,version:saved?.version??0,...(current.set?{value:current.value}:{unset:true})});
      setNotice(`${definition.label} reusable value saved.`);await reload();
    } catch(e){setActionError(e instanceof Error?e.message:"Reusable value was not saved.");}finally{setBusy(false);}
  }
  const renderLocationValue = (definition: CustomDefinition) => {
    const saved=locationValues.get(definition.id);
    const current=locationDraft[definition.id]??{set:!!saved,value:saved?.value};
    const update=(value:unknown)=>setLocationDraft(state=>({...state,[definition.id]:{set:true,value}}));
    const options=definition.options.filter(option=>!option.archived);
    let input: ReactNode;
    if(!current.set) input=<span className="cd-muted">Unset · no reusable value stored</span>;
    else if(definition.type==="boolean") input=<select className="cd-select" disabled={!data?.manage||busy} value={current.value===true?"true":"false"} onChange={e=>update(e.target.value==="true")}><option value="true">True</option><option value="false">False</option></select>;
    else if(definition.type==="single_select") input=<select className="cd-select" disabled={!data?.manage||busy} value={typeof current.value==="string"?current.value:""} onChange={e=>update(e.target.value)}><option value="">Choose value</option>{options.map(option=><option key={option.id} value={option.id} disabled={option.archived&&current.value!==option.id}>{option.label}{option.archived?" · archived":""}</option>)}</select>;
    else if(definition.type==="multi_select") input=<div className="cd-option-checks">{options.map(option=><label key={option.id}><input type="checkbox" disabled={!data?.manage||busy||option.archived&&!(Array.isArray(current.value)&&(current.value as string[]).includes(option.id))} checked={Array.isArray(current.value)&&(current.value as string[]).includes(option.id)} onChange={e=>{const selected=Array.isArray(current.value)?current.value as string[]:[];update(e.target.checked?[...selected,option.id]:selected.filter(id=>id!==option.id));}}/>{option.label}{option.archived?" · archived":""}</label>)}</div>;
    else if(definition.type==="long_text") input=<textarea className="cd-textarea" disabled={!data?.manage||busy} value={typeof current.value==="string"?current.value:""} onChange={e=>update(e.target.value)}/>;
    else input=<input className="cd-input" disabled={!data?.manage||busy} type={definition.type==="number"?"number":definition.type==="date"?"date":definition.type==="email"?"email":definition.type==="phone"?"tel":definition.type==="url"?"url":"text"} step={definition.type==="number"?"any":undefined} value={typeof current.value==="number"||typeof current.value==="string"?current.value:""} onChange={e=>update(definition.type==="number"&&e.target.value!==""?Number(e.target.value):e.target.value)}/>;
    const changed=current.set!==!!saved||(current.set&&JSON.stringify(current.value)!==JSON.stringify(saved?.value));
    return <article className="cd-item" key={definition.id}><div><div className="cd-value-meta"><strong>{definition.label}</strong><span className="cd-badge">{definition.type.replaceAll("_"," ")}</span></div>{input}{saved&&<small>Saved value · version {saved.version}</small>}</div><div className="cd-row-actions">{!current.set?<button className="cd-button" type="button" disabled={!data?.manage||busy} onClick={()=>setLocationDraft(state=>({...state,[definition.id]:{set:true,value:locationInitial(definition.type)}}))}>Set value</button>:<button className="cd-button" type="button" disabled={!data?.manage||busy} onClick={()=>setLocationDraft(state=>({...state,[definition.id]:{set:false,value:undefined}}))}>Unset</button>}<button className="cd-button primary" type="button" disabled={!data?.manage||!changed||busy} onClick={()=>void saveLocationValue(definition)}>Save</button></div></article>;
  };
  return <section className="cd-shell cd-panel" aria-label="Custom data settings">
    <header className="cd-head"><div><span className="cd-kicker">CRM DATA MODEL</span><h2>Custom fields</h2><p>Organize location-scoped details without changing membership, payment, consent or recipient records.</p></div>
      <button className="cd-button primary" type="button" disabled={!data?.manage||busy} onClick={() => { setDefinition(blankDefinition()); setActionError(""); }}>New field</button></header>
    <div className="cd-warning"><strong>No secrets.</strong> Do not store passwords, payment details, identity credentials, consent evidence, guardian verification or channel authorization here. Custom data is CRM metadata only.</div>
    <p className="cd-help">File uploads, signatures, custom objects, rich objects and scripts are not supported. Reusable values cannot change an authenticated sender.</p>
    {error && <div className="cd-alert" role="alert">{error} <button type="button" className="cd-button" onClick={() => void reload()}>Retry</button></div>}
    {actionError && <div className="cd-alert" role="alert">{actionError}{definitionConflict&&<button type="button" className="cd-button" style={{marginLeft:8}} onClick={()=>void refreshKeepDefinitionDraft()}>Refresh and keep draft</button>}<button type="button" className="cd-button" style={{marginLeft:8}} onClick={()=>void reload()}>Refresh catalog</button></div>}{notice && <p className="cd-success" role="status">{notice}</p>}
    {!loading && !data?.manage && <p className="cd-muted">A location manager can create and organize definitions.</p>}
    {loading && !data ? <><div className="cd-loading"/><div className="cd-loading"/></> : <>
      <div className="cd-toolbar"><input className="cd-input" type="search" placeholder="Search fields and keys" aria-label="Search custom fields" value={search} onChange={e=>setSearch(e.target.value)}/><label className="cd-muted"><input type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/> Include archived</label>
        <button type="button" className="cd-button" disabled={!data?.manage||busy} onClick={()=>setFolder({ label:"", order:(data?.folders.length ?? 0)*10 })}>New folder</button></div>
      {folder && <div className="cd-editor"><div className="cd-grid"><label className="cd-field">Folder name<input className="cd-input" disabled={busy} value={folder.label} onChange={e=>setFolder({...folder,label:e.target.value})} maxLength={80}/></label><label className="cd-field">Order<input className="cd-input" disabled={busy} type="number" step="1" value={folder.order} onChange={e=>setFolder({...folder,order:Number(e.target.value)})}/></label></div><div className="cd-row-actions" style={{marginTop:12}}><button className="cd-button primary" disabled={busy||!folder.label.trim()} onClick={()=>void saveFolder()}>Save folder</button><button className="cd-button" disabled={busy} onClick={()=>setFolder(null)}>Cancel</button></div></div>}
      {folders.length>0 && <div className="cd-list" style={{marginBottom:16}}>{folders.map(item=><div className="cd-item" key={item.id}><div><strong>{item.label}</strong> <span className={`cd-badge ${item.archived?"archived":""}`}>{item.archived?"Archived":"Folder"}</span><small>Order {item.order}</small></div><div className="cd-row-actions"><button className="cd-button" disabled={!data?.manage||busy} onClick={()=>setFolder({id:item.id,version:item.version,label:item.label,order:item.order})}>Edit</button>{!item.archived&&<button className="cd-button danger" disabled={!data?.manage||busy} onClick={()=>void archiveFolder(item)}>Archive</button>}</div></div>)}</div>}
      {definition && <div className="cd-editor" aria-label="Field definition editor"><div className="cd-head"><div><span className="cd-kicker">{definition.id?"EDIT DEFINITION":"NEW DEFINITION"}</span><h3>{definition.id?"Edit field":"Create field"}</h3></div></div>
        <div className="cd-grid">
          <label className="cd-field">Label<input className="cd-input" disabled={busy} value={definition.label} maxLength={100} onChange={e=>setDefinition({...definition,label:e.target.value})}/></label>
          <label className="cd-field">Immutable key<input className="cd-input" value={definition.key} disabled={!!definition.id||busy} maxLength={64} pattern="[a-z][a-z0-9_]{0,63}" placeholder="e.g. preferred_session" onChange={e=>setDefinition({...definition,key:e.target.value})}/></label>
          <label className="cd-field">Subject scope<select className="cd-select" value={definition.scope} disabled={!!definition.id||busy} onChange={e=>setDefinition({...definition,scope:e.target.value as DefinitionDraft["scope"]})}><option value="contact">Contact</option><option value="opportunity">Opportunity</option><option value="location">Location reusable value</option></select></label>
          <label className="cd-field">Type<select className="cd-select" value={definition.type} disabled={!!definition.id||busy} onChange={e=>setDefinition({...definition,type:e.target.value as CustomType,options:[]})}>{CUSTOM_TYPES.map(type=><option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>
          <label className="cd-field">Folder<select className="cd-select" disabled={busy} value={definition.folder_id ?? ""} onChange={e=>setDefinition({...definition,folder_id:e.target.value||null})}><option value="">No folder</option>{(data?.folders??[]).filter(f=>!f.archived).map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
          <label className="cd-field">Order<input className="cd-input" disabled={busy} type="number" step="1" value={definition.order} onChange={e=>setDefinition({...definition,order:Number(e.target.value)})}/></label>
        </div>
        {definition.type.includes("select") && <div style={{marginTop:16}}><div className="cd-row-actions"><strong>Options</strong><button className="cd-button" type="button" disabled={busy} onClick={addOption}>Add option</button></div>
          {definition.options.map(option=><div className="cd-inline-option" key={option.id}><input className="cd-input" aria-label="Option label" value={option.label} disabled={option.archived||busy} onChange={e=>changeOption(option.id,{label:e.target.value})}/><small>{option.archived?"Archived · ID retained":`ID ${option.id.slice(0,8)}`}</small>{!option.archived&&<button className="cd-button danger" type="button" disabled={busy} onClick={()=>changeOption(option.id,{archived:true})}>Archive</button>}</div>)}
          <p className="cd-help">Option IDs remain stable; archiving an option never erases saved values.</p></div>}
        <div className="cd-row-actions" style={{marginTop:16}}><button className="cd-button primary" disabled={busy||!definition.label.trim()||!definition.key.trim()||(definition.type.includes("select")&&(!definition.options.some(o=>!o.archived)||definition.options.some(o=>!o.archived&&!o.label.trim())))} onClick={()=>void saveDefinition()}>Save definition</button><button className="cd-button" disabled={busy} onClick={()=>setDefinition(null)}>Cancel</button></div>
        {definition.id && <><p className="cd-help" style={{marginTop:10}}>Key, scope and type are locked after creation. Change the label, folder, order, options or archive state.</p><label className="cd-muted" style={{display:"flex",gap:7,alignItems:"center",marginTop:9}}><input type="checkbox" disabled={busy} checked={definition.archived} onChange={e=>setDefinition({...definition,archived:e.target.checked})}/> Archived</label></>}
      </div>}
      <div className="cd-list">{definitions.map((item,index)=><article className="cd-item" key={item.id}><div><strong>{item.label}</strong> <span className={`cd-badge ${item.archived?"archived":""}`}>{item.archived?"Archived":typeLabel(item.type)}</span><small><code>{item.key}</code> · {item.scope} · {data?.folders.find(f=>f.id===item.folder_id)?.label||"No folder"} · order {item.order}</small>{item.options.length>0&&<small>{item.options.map(option=>`${option.label}${option.archived?" (archived)":""}`).join(" · ")}</small>}</div>
          <div className="cd-row-actions"><button className="cd-button" disabled={!data?.manage} onClick={()=>editDefinition(item)}>Edit</button><button className="cd-button" disabled={busy||!data?.manage||index===0} aria-label="Move field up" onClick={()=>void moveDefinition(item,-1)}>↑</button><button className="cd-button" disabled={busy||!data?.manage||index===definitions.length-1} aria-label="Move field down" onClick={()=>void moveDefinition(item,1)}>↓</button>{!item.archived&&<button className="cd-button danger" disabled={busy||!data?.manage} onClick={()=>void archiveDefinition(item)}>Archive</button>}</div></article>)}</div>
      {!definitions.length&&<div className="cd-empty">No fields match this view. Create a definition or adjust the search.</div>}
      {locationFields.length>0&&<section style={{marginTop:26}}><div className="cd-head"><div><span className="cd-kicker">REUSABLE VALUES</span><h3>Location fields</h3><p>One editable value scoped to this facility. These values do not substitute for subject data.</p></div></div><div className="cd-list">{locationFields.map(renderLocationValue)}</div></section>}
    </>}
  </section>;
}
