import {useState} from 'react';
import type {SuiteOpportunity} from './_contacts-types';
import './_contacts-current.css';
const dateLabel = (value?: string | null, zone?: string) => {
  if (!value) return "Not set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", ...(zone ? { timeZone: zone } : {}) }).format(date); }
  catch { return date.toLocaleString(); }
};
const facilityDateInput = (value?: string | null, zone?: string) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
  } catch { return date.toISOString().slice(0, 16); }
};
const facilityDateISO = (value: string, zone?: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return "";
  const [, year, month, day, hour, minute] = match;
  const desired = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  let guess = desired;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
      const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
      const wallAsUTC = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
      guess += desired - wallAsUTC;
    }
    return new Date(guess).toISOString();
  } catch { return ""; }
};

const stages=['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'];
const opportunities=[{id:'one',thread_id:'one',adult:'Avery Morgan',athlete:'Eli Morgan',phone:'+15005550101',program:'Hitting evaluation',source:'native form',stage:'New inquiry',owner:null,next_action:'Review inquiry',due_at:null,reconciliation:''},{id:'two',thread_id:'two',adult:'Jordan Diaz',athlete:'Sam Diaz',phone:'+15005550102',program:'Private lessons',source:'referral',stage:'In follow-up',owner:null,next_action:'Arrange evaluation',due_at:null,reconciliation:''}] as SuiteOpportunity[];
export function ContactsSource(){
const [drafts,setDrafts]=useState<Record<string,string>>({});const [notice,setNotice]=useState('');const [selectedOpportunityId,setSelectedOpportunityId]=useState('');const [listMode,setListMode]=useState<'board'|'list'>('board');
const val=(k:string,f='')=>drafts[k]??f;const setVal=(k:string,v:string)=>setDrafts(d=>({...d,[k]:v}));const persistVal=setVal;const snapshot={timezone:'America/Chicago',capabilities:{manage:false}};const state={location:{timezone:'America/Chicago'}};const corporatePrivate=false;const busy=false;const currentOpportunity=opportunities.find(o=>o.id===selectedOpportunityId);const filteredOpportunities=opportunities.filter(o=>JSON.stringify(o).toLowerCase().includes(val('contact_search').toLowerCase()));
const onOpenThread=(_id:string)=>setNotice('Conversation navigation unavailable in this extracted preview.');const openOpp=(o:SuiteOpportunity)=>onOpenThread(o.thread_id);const send=async(_kind:string,_data?:unknown)=>{setNotice('Preview only. No data saved.');return false;};const status=(s:string)=><span className='suite-status'>{s}</span>;const empty=(a:string,b:string)=><div><h3>{a}</h3><p>{b}</p></div>;
const control=(label:string,key:string,options?:string[],type='text',placeholder='',required=false)=><label className='suite-field'><span>{label}</span>{options?<select value={val(key,options[0])} onChange={e=>setVal(key,e.target.value)}>{options.map(o=><option key={o}>{o}</option>)}</select>:<input type={type} required={required} placeholder={placeholder} value={val(key)} onChange={e=>setVal(key,e.target.value)}/>}</label>;
const DEFAULT_STAGES=stages;const canonicalStageLabels=false;const stageConfigLabels=stages;const stagePreviewMatches=false;const stagePreview:any=null;const affectedCountRows:string[][]=[];const records:any[]=[];const isKind=(..._args:any[])=>false;const dataString=(..._args:any[])=>'';const safeJson=JSON.stringify;
  const contactRow = (item: SuiteOpportunity) => <tr key={item.id}>
    <td><button className="suite-btn quiet" onClick={() => openOpp(item)}><strong>{item.athlete}</strong><span>{item.program || "Program not set"}</span></button></td>
    <td>{item.adult}<span className="suite-small" style={{ display: "block" }}>{item.phone}</span></td>
    <td>{status(item.stage)}<span className="suite-small" style={{ display: "block" }}>{item.reconciliation || "Reconciled"}</span></td>
    <td>{item.source || "Unknown"}<span className="suite-small" style={{ display: "block" }}>{item.owner || "Unassigned"}</span></td>
    <td>{item.next_action || "No next action"}<span className="suite-small" style={{ display: "block" }}>{dateLabel(item.due_at, snapshot?.timezone)}</span></td>
    <td><button className="suite-btn" onClick={() => { setSelectedOpportunityId(item.id); setVal("move_stage", item.stage); setVal("move_reason", ""); setVal("move_next", item.next_action); setVal("move_due", facilityDateInput(item.due_at, snapshot?.timezone ?? state.location.timezone)); }}>Move stage</button></td>
  </tr>;
  const stageForm = currentOpportunity ? <form className="suite-panel" onSubmit={(event) => {
    event.preventDefault();
    const due = facilityDateISO(val("move_due"), snapshot?.timezone ?? state.location.timezone);
    void send("move_stage", { thread_id: currentOpportunity.thread_id, stage: val("move_stage", currentOpportunity.stage), reason: val("move_reason"), next_action: val("move_next"), due_at: due, ...(val("move_owner") ? { owner: val("move_owner") } : {}) });
  }}>
    <div className="suite-record-head"><div><span className="suite-kicker">Move opportunity</span><h3>{currentOpportunity.athlete} · {currentOpportunity.adult}</h3></div><button className="suite-btn quiet" type="button" onClick={() => onOpenThread(currentOpportunity.thread_id)}>Open thread</button></div>
    <p className="suite-small">Evidence remains authoritative. Enrolled and Evaluated transitions may be rejected until canonical evidence is present.</p>
    <div className="suite-grid-2">
      {control("Stage", "move_stage", stages)}
      {control("Owner (optional)", "move_owner", undefined, "text", "Staff owner")}
      {control("Next action", "move_next", undefined, "text", "Call guardian about evaluation", true)}
      {control(`Due at (${snapshot?.timezone ?? state.location.timezone})`, "move_due", undefined, "datetime-local", "", true)}
      <label className="suite-field" style={{ gridColumn: "1 / -1" }}><span>Reason for stage change</span><textarea aria-label="Reason for stage change" value={val("move_reason")} onChange={(event) => setVal("move_reason", event.target.value)} required /></label>
    </div>
    <div className="suite-actions" style={{ marginTop: 10 }}><button className="suite-btn primary" disabled={busy || !val("move_next").trim() || !val("move_due") || !val("move_reason").trim()}>Save stage & next action</button></div>
  </form> : null;

  const intakeForm = <section className="suite-panel">
      <div className="suite-record-head"><div><span className="suite-kicker">New opportunity</span><h3>Walk-in or native inquiry</h3></div><span className="suite-status muted">One athlete · staff entered</span></div>
      <p className="suite-small">A saved intake creates the guardian, athlete opportunity, source and follow-up in one server-validated operation. Similar phone matches remain a staff review.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        const sourceId = val("intake_source_id").trim() || crypto.randomUUID();
        if (!val("intake_source_id").trim()) persistVal("intake_source_id", sourceId);
        void send("intake", { adult_name: val("intake_adult").trim(), athlete_name: val("intake_athlete").trim(), age: Number(val("intake_age")), phone: val("intake_phone").trim(), program: val("intake_program").trim(), source: val("intake_source", "walk-in"), source_id: sourceId, recipient_timezone: val("intake_timezone", state.location.timezone) }).then((saved) => { if (saved) persistVal("intake_source_id", ""); });
      }}>
        <div className="suite-grid-2">
          {control("Guardian name", "intake_adult", undefined, "text", "Adult / guardian")}
          {control("Athlete name", "intake_athlete", undefined, "text", "One athlete")}
          {control("Athlete age", "intake_age", undefined, "number", "Age")}
          {control("Guardian phone", "intake_phone", undefined, "tel", "+1")}
          {control("Program", "intake_program", undefined, "text", "Hitting evaluation")}
          {control("Source", "intake_source", ["walk-in", "phone", "native form", "referral", "other"])}
          {control("Source ID · required, generated once on submit", "intake_source_id", undefined, "text", "Generated and retained for retry if blank")}
          {control("Recipient timezone", "intake_timezone", undefined, "text", state.location.timezone)}
        </div>
        <div className="suite-actions" style={{ marginTop: 10 }}><button className="suite-btn primary" disabled={busy || corporatePrivate || !val("intake_adult").trim() || !val("intake_athlete").trim() || !val("intake_phone").trim() || !Number(val("intake_age"))}>Save inquiry</button>{corporatePrivate && <span className="suite-note">Corporate access does not expose private family intake.</span>}</div>
      </form>
    </section>;
  const renderContacts = () => <div className="suite-wrap">
    {intakeForm}
    <section className="suite-panel">
      <div className="suite-record-head"><div><span className="suite-kicker">Opportunity queue</span><h3>{filteredOpportunities.length} records · {listMode === "board" ? "Board" : "List"}</h3></div><div className="suite-actions"><button className={`suite-btn ${listMode === "board" ? "primary" : ""}`} onClick={() => setListMode("board")} aria-pressed={listMode === "board"}>Board</button><button className={`suite-btn ${listMode === "list" ? "primary" : ""}`} onClick={() => setListMode("list")} aria-pressed={listMode === "list"}>List</button></div></div>
      <div className="suite-toolbar" style={{ margin: "12px 0" }}><input className="suite-search" aria-label="Search opportunities" placeholder="Search guardian, athlete, phone, source…" value={val("contact_search")} onChange={(event) => setVal("contact_search", event.target.value)} /></div>
      {listMode === "board" ? <div className="suite-board">{stages.map((stage) => {
        const rows = filteredOpportunities.filter((item) => item.stage === stage);
        return <section key={stage} className="suite-column"><div className="suite-column-head"><strong>{stage}</strong><span className="suite-status muted">{rows.length}</span></div>{rows.length ? rows.map((item) => <article className="suite-opportunity" key={item.id}><button className="suite-btn quiet" onClick={() => openOpp(item)}><strong>{item.athlete}</strong><span> · {item.program || "Program not set"}</span></button><p>{item.adult} · {item.phone}</p><p>{item.source || "Source unknown"} · {item.owner || "Unassigned"}</p><p><b>Next:</b> {item.next_action || "Not set"} · {dateLabel(item.due_at, snapshot?.timezone)}</p><div className="suite-actions"><button className="suite-btn" onClick={() => { setSelectedOpportunityId(item.id); setVal("move_stage", item.stage); setVal("move_reason", ""); setVal("move_next", item.next_action); setVal("move_due", facilityDateInput(item.due_at, snapshot?.timezone ?? state.location.timezone)); }}>Move stage</button><button className="suite-btn quiet" onClick={() => onOpenThread(item.thread_id)}>Thread</button></div></article>) : <p className="suite-note">No opportunities in this stage.</p>}</section>;
      })}</div> : <div className="suite-table-wrap"><table className="suite-table"><thead><tr><th>Athlete / program</th><th>Guardian</th><th>Stage</th><th>Source / owner</th><th>Next action / due</th><th>Keyboard action</th></tr></thead><tbody>{filteredOpportunities.map(contactRow)}</tbody></table></div>}
      {!filteredOpportunities.length && empty("No matching opportunities", opportunities.length ? "Change the search to see other contacts." : "Saved inquiries and native opportunities will appear here.")}
    </section>
    {corporatePrivate && <div className="suite-banner">Private opportunities are not available in corporate context. Open a specifically authorized location workspace to work with family records.</div>}
    {stageForm}
    {snapshot?.capabilities.manage && <section className="suite-panel"><details><summary className="suite-selectable" style={{ cursor: "pointer", minHeight: 44, paddingTop: 10 }}>Configure canonical stages · preview before applying</summary><p className="suite-small">Exactly seven distinct labels, in canonical order, preserve stage meaning and history. Evaluation and enrollment evidence remain authoritative.</p><label className="suite-field"><span>Canonical display labels · one per line</span><textarea value={val("stages_text", DEFAULT_STAGES.join("\n"))} onChange={(event) => setVal("stages_text", event.target.value)} /></label>{!canonicalStageLabels && <div className="suite-banner error" role="alert">Use all seven canonical labels in their required order: {DEFAULT_STAGES.join(" → ")}.</div>}<label className="suite-field" style={{ marginTop: 9 }}><span>Reason</span><input value={val("stage_reason")} onChange={(event) => setVal("stage_reason", event.target.value)} /></label><div className="suite-actions" style={{ marginTop: 9 }}><button className="suite-btn" disabled={busy || !canonicalStageLabels || !val("stage_reason").trim()} onClick={() => void send("stage_config", { stages: stageConfigLabels, reason: val("stage_reason"), preview: true })}>Preview affected records</button><button className="suite-btn primary" disabled={busy || !stagePreviewMatches} onClick={() => void send("stage_config", { stages: stageConfigLabels, reason: val("stage_reason"), preview: false })}>Apply reviewed configuration</button></div>{stagePreview && <div className={`suite-banner ${stagePreviewMatches ? "" : "error"}`} role="status" style={{ marginTop: 10 }}><strong>{stagePreviewMatches ? "Server preview ready" : "Preview no longer matches or has expired"}</strong><p>{stagePreview.previewReason || "The server returned no preview explanation."}</p><div className="suite-grid-2">{affectedCountRows.map(([label, count]) => <div className="suite-record" key={label}><strong>{label}</strong><p>{count}</p></div>)}</div><strong style={{ display: "block", marginTop: 10 }}>Stage mapping</strong><pre className="suite-inline-code">{safeJson(stagePreview.mapping)}</pre><p>Applying the reviewed mapping preserves existing stage history. A stage label cannot create attendance or enrollment evidence.</p></div>}{records.filter((record) => isKind(record, "audit") && /stage_config/i.test(`${dataString(record, "kind")} ${dataString(record, "action")} ${dataString(record, "command")} ${dataString(record, "event")}`)).slice(0, 1).map((record) => <div className="suite-banner" key={record.id} style={{ marginTop: 10 }}><strong>Latest stage configuration evidence</strong><pre className="suite-inline-code">{safeJson(record.data)}</pre></div>)}</details></section>}
  </div>;


return <main className='contacts-current'><section className='clubhouse-suite'><header className='suite-head'><div><span className='suite-kicker'>Infinite Hitting · Frisco Academy</span><h2>Contacts & opportunities</h2><p>Capture a walk-in, then keep the guardian, athlete and next action together from first contact to evaluation.</p></div></header><div className='suite-banner'>Extracted current design · sample data · no live actions</div>{notice&&<p role='status'>{notice}</p>}{renderContacts()}</section></main>;
}