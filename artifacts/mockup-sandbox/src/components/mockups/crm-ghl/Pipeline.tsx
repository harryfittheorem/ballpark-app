import { useMemo, useState } from "react";
import { CalendarDays, ChevronDown, CircleDollarSign, Clock3, LayoutGrid, List, Plus, Search, ShieldCheck, UserRound, X } from "lucide-react";
import "./_ghl.css";

type Deal = { id:number; name:string; athlete:string; age:string; stage:string; value:number; source:string; owner:string; updated:string; tags:string[]; nextStep:string };
const nativeStages=["New inquiry","In follow-up","Evaluation booked"];
const ghlStages=["Message","Replied","Booked","No Show","Show"];
const initialDeals:Deal[]=[
  {id:1,name:"Morgan family",athlete:"Eli · 10U",age:"10",stage:"New inquiry",value:145,source:"Website inquiry",owner:"Maya Chen",updated:"Today, 9:42 AM",tags:["New lead"],nextStep:"Confirm preferred evaluation days"},
  {id:2,name:"Diaz family",athlete:"Sam · 10U",age:"10",stage:"New inquiry",value:145,source:"Front desk",owner:"Jordan Lee",updated:"Today, 8:16 AM",tags:["Call back"],nextStep:"Return call after 4:00 PM"},
  {id:3,name:"Parker family",athlete:"Noah · 12U",age:"12",stage:"In follow-up",value:220,source:"Referral",owner:"Maya Chen",updated:"Yesterday",tags:["Interested"],nextStep:"Share evaluation options"},
  {id:4,name:"Bennett family",athlete:"Avery · 11U",age:"11",stage:"Evaluation booked",value:145,source:"Phone",owner:"Jordan Lee",updated:"Yesterday",tags:["Evaluation"],nextStep:"Evaluation · Thu, 5:30 PM"},
  {id:5,name:"Reed family",athlete:"Quinn · 13U",age:"13",stage:"Evaluation booked",value:220,source:"Website inquiry",owner:"Maya Chen",updated:"Mon",tags:["Evaluation"],nextStep:"Evaluation · Sat, 10:00 AM"},
  {id:6,name:"Harper family",athlete:"Leo · 11U",age:"11",stage:"Message",value:145,source:"Web form",owner:"Maya Chen",updated:"Today, 10:18 AM",tags:["Proposed sample"],nextStep:"Review inquiry"},
  {id:7,name:"Ellis family",athlete:"Cam · 12U",age:"12",stage:"Replied",value:220,source:"Front desk",owner:"Jordan Lee",updated:"Today, 9:12 AM",tags:["Proposed sample"],nextStep:"Offer evaluation times"},
  {id:8,name:"Sullivan family",athlete:"Max · 10U",age:"10",stage:"Booked",value:145,source:"Referral",owner:"Maya Chen",updated:"Yesterday",tags:["Proposed sample"],nextStep:"Evaluation · Fri, 4:45 PM"},
  {id:9,name:"Dawson family",athlete:"Emery · 13U",age:"13",stage:"No Show",value:220,source:"Web form",owner:"Jordan Lee",updated:"Mon",tags:["Proposed sample"],nextStep:"Staff follow-up review"},
  {id:10,name:"Kim family",athlete:"Rory · 12U",age:"12",stage:"Show",value:220,source:"Phone",owner:"Maya Chen",updated:"Fri",tags:["Proposed sample"],nextStep:"Discuss next training step"},
];
const money=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(n);
export function Pipeline(){
  const [deals,setDeals]=useState(initialDeals); const [pipeline,setPipeline]=useState("native"); const [view,setView]=useState<"board"|"list">("board");
  const [query,setQuery]=useState(""); const [ownerFilter,setOwnerFilter]=useState("All owners"); const [sourceFilter,setSourceFilter]=useState("All sources"); const [sortBy,setSortBy]=useState("recent");
  const [draggingId,setDraggingId]=useState<number|null>(null); const [active,setActive]=useState<Deal|null>(null); const [draft,setDraft]=useState<Deal|null>(null); const [addOpen,setAddOpen]=useState(false); const [notice,setNotice]=useState("");
  const [newName,setNewName]=useState("New family"); const [newStage,setNewStage]=useState(nativeStages[0]);
  const stages=pipeline==="native"?nativeStages:ghlStages;
  const owners=useMemo(()=>Array.from(new Set(deals.filter(d=>stages.includes(d.stage)).map(d=>d.owner))).sort(),[deals,stages]);
  const sources=useMemo(()=>Array.from(new Set(deals.filter(d=>stages.includes(d.stage)).map(d=>d.source))).sort(),[deals,stages]);
  const visible=useMemo(()=>deals.filter(d=>stages.includes(d.stage)&&(ownerFilter==="All owners"||d.owner===ownerFilter)&&(sourceFilter==="All sources"||d.source===sourceFilter)&&`${d.name} ${d.athlete} ${d.source} ${d.owner} ${d.tags.join(" ")}`.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>sortBy==="value-high"?b.value-a.value:sortBy==="value-low"?a.value-b.value:sortBy==="name"?a.name.localeCompare(b.name):b.id-a.id),[deals,stages,query,ownerFilter,sourceFilter,sortBy]);
  const setStage=(id:number,stage:string)=>{setDeals(ds=>ds.map(d=>d.id===id?{...d,stage,updated:"Just now"}:d));if(active?.id===id){setActive({...active,stage});setDraft({...active,stage})}setNotice(`Opportunity moved to ${stage}. Preview only.`)};
  const closeDrawer=()=>{setActive(null);setDraft(null)};
  const saveEdit=()=>{if(draft){setDeals(ds=>ds.map(d=>d.id===draft.id?draft:d));setActive(draft);setNotice("Opportunity updated in this local preview.");}};
  const create=()=>{const d:Deal={id:Date.now(),name:newName.trim()||"New family",athlete:"Athlete details to confirm",age:"—",stage:stages.includes(newStage)?newStage:stages[0],value:145,source:"Front desk",owner:"Unassigned",updated:"Just now",tags:["New lead"],nextStep:"Add a next step"};setDeals(ds=>[d,...ds]);setAddOpen(false);setActive(d);setDraft(d);setNotice("Sample opportunity added locally.")};
  return <main className="crm-ghl-pipeline">
    <div className="ghl-app">
      <header className="ghl-topbar"><div className="ghl-brand"><div className="ghl-mark">C<span>.</span></div><div><strong>Clubhouse</strong><small>INFINITE HITTING</small></div></div><button className="ghl-loc" onClick={()=>setNotice("Frisco Academy · sample location")}><i className="ghl-dot"/> Frisco Academy <ChevronDown size={13}/></button><div className="ghl-topmeta"><span className="ghl-preview-label"><i/>Preview only · sample opportunities</span><div className="ghl-user">MC</div></div></header>
      <nav className="ghl-nav" aria-label="CRM navigation"><button className="active" aria-current="page">Opportunities</button><button disabled title="Outside this design review">Forecast</button><button disabled title="Choose a sample pipeline from the selector below">Pipelines</button><button disabled title="Outside this design review">Bulk Actions</button></nav>
      <section className="ghl-main">
        <div className="ghl-heading"><div><div className="ghl-eyebrow">OPPORTUNITIES · FRISCO ACADEMY</div><h1>Pipeline</h1><p>Keep each family moving from first inquiry to their first evaluation.</p></div><button className="ghl-btn primary" onClick={()=>setAddOpen(true)}><Plus size={14}/> Add opportunity</button></div>
        <div className="ghl-toolbar">
          <select aria-label="Choose pipeline" value={pipeline} onChange={e=>{setPipeline(e.target.value);setNewStage(e.target.value==="native"?nativeStages[0]:ghlStages[0]);setQuery("");setOwnerFilter("All owners");setSourceFilter("All sources")}}><option value="native">Evaluation pipeline · native sample</option><option value="ghl">Inquiry to visit · proposed sample (not migration)</option></select>
          <span className="ghl-count">{visible.length} opportunities</span><span className="ghl-toolbar-spacer"/>
          <label className="ghl-search"><Search size={14}/><input aria-label="Search opportunities" placeholder="Search opportunities" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <select aria-label="Filter by owner" value={ownerFilter} onChange={e=>setOwnerFilter(e.target.value)}><option>All owners</option>{owners.map(o=><option key={o}>{o}</option>)}</select>
          <select aria-label="Filter by source" value={sourceFilter} onChange={e=>setSourceFilter(e.target.value)}><option>All sources</option>{sources.map(s=><option key={s}>{s}</option>)}</select>
          <select aria-label="Sort opportunities" value={sortBy} onChange={e=>setSortBy(e.target.value)}><option value="recent">Sort: recently updated</option><option value="name">Sort: opportunity name</option><option value="value-high">Sort: value high to low</option><option value="value-low">Sort: value low to high</option></select>
          <div className="ghl-toggle" role="group" aria-label="Display style"><button aria-label="Board view" className={view==="board"?"active":""} onClick={()=>setView("board")}><LayoutGrid size={15}/></button><button aria-label="List view" className={view==="list"?"active":""} onClick={()=>setView("list")}><List size={15}/></button></div>
        </div>
        {view==="board"?<div className="ghl-board">{stages.map(stage=>{const items=visible.filter(d=>d.stage===stage);const total=items.reduce((n,d)=>n+d.value,0);return <section className={`ghl-stage ${draggingId!==null?"ghl-stage-drop-active":""}`} key={stage} aria-label={`${stage} opportunities`} onDragOver={e=>{if(draggingId!==null)e.preventDefault()}} onDrop={e=>{e.preventDefault();const id=Number(e.dataTransfer.getData("text/opportunity")||draggingId);if(id)setStage(id,stage);setDraggingId(null)}}>
          <div className="ghl-stagehead"><div><h2>{stage}</h2><span className="ghl-stage-meta">{items.length} {items.length===1?"opportunity":"opportunities"}</span></div><span className="ghl-stage-total">{money(total)}</span></div>
          {items.map(d=><article className="ghl-opcard" key={d.id} aria-label={`Opportunity ${d.name}`} draggable onDragStart={e=>{setDraggingId(d.id);e.dataTransfer.setData("text/opportunity",String(d.id));e.dataTransfer.effectAllowed="move"}} onDragEnd={()=>setDraggingId(null)}>
            <div className="ghl-ophead"><button className="ghl-open-op" aria-label={`Open opportunity details for ${d.name}`} onClick={()=>{setActive(d);setDraft({...d})}}><strong>{d.name}</strong></button><span className="ghl-avatar" aria-label={`Assigned to ${d.owner}`}>{d.owner.split(" ").map(s=>s[0]).join("")}</span></div>
            <div className="ghl-op-athlete">{d.athlete} · Age {d.age}</div>
            <div className="ghl-op-value"><span>Value</span><b>{money(d.value)}</b></div>
            <div className="ghl-tags">{d.tags.map(t=><span className="ghl-tag" key={t}>{t}</span>)}</div>
            <div className="ghl-move-row"><UserRound size={14}/><span className="ghl-card-owner">{d.owner}</span><label className="ghl-sr-only" htmlFor={`move-${d.id}`}>Move {d.name} to stage</label><select id={`move-${d.id}`} value={d.stage} onChange={e=>setStage(d.id,e.target.value)}>{stages.map(s=><option key={s}>{s}</option>)}</select></div>
          </article>)}
          {!items.length&&<div className="ghl-empty-stage">{query?"No matching opportunities":"No opportunities in this stage."}</div>}
        </section>})}</div>:<div className="ghl-list"><table className="ghl-table"><thead><tr><th>Opportunity</th><th>Stage</th><th>Owner</th><th>Source</th><th>Next step</th><th>Value</th></tr></thead><tbody>{visible.map(d=><tr key={d.id}><td><button className="ghl-btn subtle" onClick={()=>{setActive(d);setDraft({...d})}}><span className="ghl-ophead"><strong className="person">{d.name}</strong></span> · {d.athlete}</button></td><td><select className="ghl-select-stage" aria-label={`Move ${d.name} to stage`} value={d.stage} onChange={e=>setStage(d.id,e.target.value)}>{stages.map(s=><option key={s}>{s}</option>)}</select></td><td>{d.owner}</td><td>{d.source}</td><td>{d.nextStep}</td><td>{money(d.value)}</td></tr>)}</tbody></table>{!visible.length&&<div className="ghl-empty">No matching opportunities. Try a different search.</div>}</div>}
        <div className="ghl-banner" style={{marginTop:14}}><ShieldCheck size={15}/>{view==="board"?"Move cards by drag and drop or use the stage menu. ":""}{pipeline==="native"?"Native evaluation example · extracted stage semantics preserved.":"Separate GHL-style sample pipeline · not a migration of existing opportunities."} Stage changes and edits stay in this page and are not saved to a CRM.</div>
      </section>
      {active&&draft&&<div className="ghl-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)closeDrawer()}}><aside className="ghl-drawer" role="dialog" aria-modal="true" aria-label="Opportunity details">
        <div className="ghl-drawer-head"><div><div className="ghl-eyebrow">OPPORTUNITY · SAMPLE RECORD</div><h2>{draft.name}</h2><p>Updated {draft.updated} · Local preview</p></div><button className="ghl-iconbtn" aria-label="Close opportunity details" onClick={closeDrawer}><X size={16}/></button></div>
        <div className="ghl-detail-grid">
          <label className="ghl-field">Opportunity name<input value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
          <label className="ghl-field">Stage<select value={draft.stage} onChange={e=>setDraft({...draft,stage:e.target.value})}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
          <label className="ghl-field">Athlete / program<input value={draft.athlete} onChange={e=>setDraft({...draft,athlete:e.target.value})}/></label>
          <label className="ghl-field">Opportunity value<input type="number" min="0" value={draft.value} onChange={e=>setDraft({...draft,value:Number(e.target.value)})}/></label>
          <label className="ghl-field">Assigned to<select value={draft.owner} onChange={e=>setDraft({...draft,owner:e.target.value})}>{["Maya Chen","Jordan Lee","Unassigned"].map(x=><option key={x}>{x}</option>)}</select></label>
          <label className="ghl-field">Lead source<input value={draft.source} onChange={e=>setDraft({...draft,source:e.target.value})}/></label>
        </div>
        <div className="ghl-drawer-section"><h3>Next step</h3><label className="ghl-field"><textarea value={draft.nextStep} onChange={e=>setDraft({...draft,nextStep:e.target.value})}/></label></div>
        <div className="ghl-drawer-section"><h3>Opportunity activity</h3><p><Clock3 size={12}/> {draft.updated} · Sample record activity</p><p style={{marginTop:8}}><CalendarDays size={12}/> {draft.stage==="Evaluation booked"?"Evaluation on the calendar":"No booking recorded in this sample"}</p></div>
        <div className="ghl-drawer-actions"><button className="ghl-btn" onClick={closeDrawer}>Close</button><button className="ghl-btn primary" onClick={saveEdit}>Save in preview</button></div>
      </aside></div>}
      {addOpen&&<div className="ghl-modal-wrap" onMouseDown={e=>{if(e.target===e.currentTarget)setAddOpen(false)}}><section className="ghl-modal" role="dialog" aria-modal="true" aria-labelledby="add-op-title"><div className="ghl-drawer-head"><div><div className="ghl-eyebrow">LOCAL SAMPLE</div><h2 id="add-op-title">Add opportunity</h2></div><button className="ghl-iconbtn" aria-label="Close" onClick={()=>setAddOpen(false)}><X size={16}/></button></div><p>Create a fictional opportunity to explore the board. Nothing is sent or persisted.</p><label className="ghl-field">Family / opportunity name<input value={newName} onChange={e=>setNewName(e.target.value)}/></label><label className="ghl-field">Starting stage<select value={newStage} onChange={e=>setNewStage(e.target.value)}>{stages.map(s=><option key={s}>{s}</option>)}</select></label><div className="ghl-drawer-actions"><button className="ghl-btn" onClick={()=>setAddOpen(false)}>Cancel</button><button className="ghl-btn primary" onClick={create}><Plus size={13}/> Create sample</button></div></section></div>}
      {notice&&<button className="ghl-toast" role="status" onClick={()=>setNotice("")}><CircleDollarSign size={14}/>{notice}<X size={13}/></button>}
    </div>
  </main>;
}
