"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { type CustomDataProps, type CustomScope, type CustomValue, useCustomCatalog, valueLabel } from "./CRMCustomDataShared";

type DraftValue = { set: boolean; value: unknown };
type Props = CustomDataProps & { scope: CustomScope; subjectId: string; title?: string };
const isValid = (type: string, value: unknown) => {
  if (value === "" || (Array.isArray(value) && !value.length)) return true;
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "multi_select") return Array.isArray(value);
  return typeof value === "string" && value.trim().length > 0;
};
const initialValue = (type: string): unknown => type === "boolean" ? false : type === "number" ? 0 : type === "multi_select" ? [] : "";

export default function CRMCustomFields({ locationId, preview, scope, subjectId, title = "Custom fields" }: Props) {
  const { catalog, loading, error, reload, post } = useCustomCatalog({ locationId, preview }, scope, subjectId);
  const [draft, setDraft] = useState<Record<string, DraftValue>>({});
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [saving, setSaving] = useState("");
  const [conflict, setConflict] = useState(false);
  const [reapply, setReapply] = useState<Record<string, DraftValue> | null>(null);
  const hydratedFor = useRef("");
  const key = `${locationId}:${preview}:${scope}:${subjectId}`;
  const activeDefinitions = useMemo(() => (catalog?.definitions ?? []).filter(item => item.scope === scope && !item.archived).sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label)), [catalog, scope]);
  const valuesById = useMemo(() => new Map((catalog?.values ?? []).map((item: CustomValue) => [item.definition_id, item] as const)), [catalog]);
  useEffect(() => {
    hydratedFor.current = "";
    setDraft({}); setActionError(""); setNotice(""); setConflict(false); setReapply(null);
  }, [key]);
  useEffect(() => {
    if (!catalog || hydratedFor.current === key) return;
    hydratedFor.current = key;
    const next: Record<string, DraftValue> = {};
    activeDefinitions.forEach(definition => {
      const value = valuesById.get(definition.id);
      if (value) next[definition.id] = { set: true, value: value.value };
    });
    setDraft(next);
  }, [catalog, key, activeDefinitions, valuesById]);
  const setField = (id: string, next: DraftValue) => setDraft(current => ({ ...current, [id]: next }));
  const changed = (id: string) => {
    const current = draft[id] ?? { set: false, value: undefined };
    const saved = valuesById.get(id);
    return current.set !== !!saved || (current.set && JSON.stringify(current.value) !== JSON.stringify(saved?.value));
  };
  async function saveValue(definitionId: string) {
    const definition = activeDefinitions.find(item => item.id === definitionId);
    if (!definition || !changed(definitionId)) return;
    const current = draft[definitionId] ?? { set: false, value: undefined };
    if (current.set && !isValid(definition.type, current.value)) {
      setActionError(`${definition.label} needs a valid ${definition.type.replaceAll("_", " ")} value, or choose Unset.`); return;
    }
    if (current.set && definition.type === "single_select" && typeof current.value === "string" && definition.options.some(option=>option.id===current.value&&option.archived)) {
      setActionError(`${definition.label} uses an archived option. Choose an active option, clear the value, or unset it before saving.`); return;
    }
    if (current.set && definition.type === "multi_select" && Array.isArray(current.value) && current.value.some(id=>definition.options.some(option=>option.id===id&&option.archived))) {
      setActionError(`${definition.label} includes archived options. Remove or replace them before saving.`); return;
    }
    setSaving(definitionId); setActionError(""); setNotice("");
    try {
      const saved = valuesById.get(definitionId);
      await post({ kind: "value_save", definition_id: definitionId, subject_id: subjectId, version: saved?.version ?? 0, ...(current.set ? { value: current.value } : { unset: true }) });
      window.dispatchEvent(new CustomEvent("crm-custom-value-saved", { detail: { locationId } }));
      setNotice(`${definition.label} saved.`); setConflict(false); setReapply(null); await reload();
    } catch (e) {
      const isConflict = !!(e && typeof e === "object" && "conflict" in e);
      setConflict(isConflict); setActionError(e instanceof Error ? e.message : "Custom value was not saved.");
    } finally { setSaving(""); }
  }
  async function refreshKeepingDraft() {
    const preserved = { ...draft };
    const fresh = await reload();
    if (!fresh) return;
    setReapply(preserved);
    setConflict(true);
    setActionError("Latest values loaded. Your draft is retained; explicitly reapply it after comparing.");
  }
  function loadLatest() {
    if (!catalog) return;
    const latest: Record<string, DraftValue> = {};
    activeDefinitions.forEach(definition => {
      const value = valuesById.get(definition.id);
      if (value) latest[definition.id] = { set: true, value: value.value };
    });
    setDraft(latest); setReapply(null); setConflict(false); setActionError("");
  }
  function reapplyDraft() {
    if (!reapply) return;
    setDraft(reapply); setReapply(null); setConflict(false); setActionError("Draft reapplied against the latest observed versions. Save each changed field to continue.");
  }
  const renderInput = (definition: NonNullable<typeof catalog>["definitions"][number]) => {
    const current = draft[definition.id] ?? { set: false, value: undefined };
    if (!current.set) return <p className="cd-muted">Unset · no value is stored.</p>;
    const update = (value: unknown) => setField(definition.id, { set: true, value });
    if (definition.type === "boolean") return <select className="cd-select" disabled={!!saving} aria-label={definition.label} value={current.value === true ? "true" : current.value === false ? "false" : ""} onChange={e=>update(e.target.value === "true")}><option value="">Choose true or false</option><option value="true">True</option><option value="false">False</option></select>;
    if (definition.type === "single_select") return <select className="cd-select" disabled={!!saving} aria-label={definition.label} value={typeof current.value === "string" ? current.value : ""} onChange={e=>update(e.target.value)}><option value="">Choose a value</option>{definition.options.map(option=><option key={option.id} value={option.id} disabled={option.archived&&current.value!==option.id}>{option.label}{option.archived?" · archived":""}</option>)}</select>;
    if (definition.type === "multi_select") {
      const selected = Array.isArray(current.value) ? current.value as string[] : [];
      return <div className="cd-option-checks">{definition.options.map(option=><label key={option.id}><input type="checkbox" disabled={!!saving||option.archived&&!selected.includes(option.id)} checked={selected.includes(option.id)} onChange={e=>update(e.target.checked ? [...selected,option.id] : selected.filter(id=>id!==option.id))}/>{option.label}{option.archived?" · archived":""}</label>)}</div>;
    }
    if (definition.type === "long_text") return <textarea className="cd-textarea" disabled={!!saving} aria-label={definition.label} value={typeof current.value === "string" ? current.value : ""} onChange={e=>update(e.target.value)} />;
    const inputType = definition.type === "number" ? "number" : definition.type === "date" ? "date" : definition.type === "email" ? "email" : definition.type === "phone" ? "tel" : definition.type === "url" ? "url" : "text";
    return <input className="cd-input" disabled={!!saving} aria-label={definition.label} type={inputType} step={inputType === "number" ? "any" : undefined} value={typeof current.value === "string" || typeof current.value === "number" ? current.value : ""} onChange={e=>update(inputType === "number" && e.target.value !== "" ? Number(e.target.value) : e.target.value)} />;
  };
  return <section className="cd-shell cd-panel" aria-label={`${scope} custom fields`}>
    <header className="cd-head"><div><span className="cd-kicker">{scope.toUpperCase()} DATA</span><h3>{title}</h3><p>These values are CRM-only and do not change authoritative membership or recipient evidence.</p></div></header>
    {error && <div className="cd-alert" role="alert">{error} <button type="button" className="cd-button" onClick={()=>void reload()}>Retry</button></div>}
    {actionError && <div className="cd-alert" role="alert">{actionError}</div>}{notice&&<p className="cd-success" role="status">{notice}</p>}
    {conflict&&<div className="cd-editor"><strong>Concurrent edit detected</strong><p className="cd-muted">Your values remain in the editor. Refresh and compare, then load the latest values or reapply your draft explicitly.</p><div className="cd-row-actions"><button type="button" className="cd-button" onClick={()=>void refreshKeepingDraft()}>Refresh and keep draft</button><button type="button" className="cd-button" onClick={loadLatest}>Load latest values</button>{reapply&&<button type="button" className="cd-button primary" onClick={reapplyDraft}>Reapply my draft</button>}</div></div>}
    {loading&&!catalog?<><div className="cd-loading"/><div className="cd-loading"/></>:!activeDefinitions.length?<div className="cd-empty">No active {scope} fields are configured for this location.</div>:activeDefinitions.map(definition=>{
      const current = draft[definition.id] ?? { set:false, value:undefined };
      const saved = valuesById.get(definition.id);
      return <div className="cd-field-row" key={definition.id}>
        <div className="cd-value-editor"><div className="cd-value-meta"><strong>{definition.label}</strong><code>{definition.key}</code><span className="cd-badge">{definition.type.replaceAll("_"," ")}</span></div>
          {renderInput(definition)}
          <div className="cd-radio-row"><span>{current.set?`Stored: ${valueLabel(current.value)}`:"No row · unset"}</span>{saved&&<span>Version {saved.version}</span>}</div>
        </div>
        <div className="cd-row-actions">{current.set?<button type="button" className="cd-button" disabled={!!saving} onClick={()=>setField(definition.id,{set:false,value:undefined})}>Unset</button>:<button type="button" className="cd-button" disabled={!!saving} onClick={()=>setField(definition.id,{set:true,value:initialValue(definition.type)})}>Set value</button>}<button type="button" className="cd-button primary" disabled={!!saving||!changed(definition.id)||conflict} onClick={()=>void saveValue(definition.id)}>{saving===definition.id?"Saving…":"Save"}</button></div>
      </div>;
    })}
    {catalog&&!catalog.manage&&<p className="cd-help" style={{marginTop:12}}>Authorized staff may edit this subject’s values. Only managers can edit definitions and reusable location values.</p>}
  </section>;
}
