import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ChevronDown, ContactRound, Info, List, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import "./_contacts.css";

type Opportunity = { id:string; athlete:string; program:string; stage:string; nextAction:string; customer:CustomerStatus };
type CustomerStatus = { kind:"lead"|"autopay"|"package"|"former"; plan:string|null; billing:"recurring"|"prepaid"|"none"; remainingSessions:number|null; validThrough:string|null };
type Contact = { id:string; name:string; phone:string; email:string; source:string; owner:string; updated:string; opportunities:Opportunity[]; note:string };
type SavedList = { id:string; name:string; segment:string; owner:string; source:string; stage:string; plan:string; query:string };

const initialContacts:Contact[]=[
  {id:"c1",name:"Avery Morgan",phone:"(214) 555-0148",email:"avery.morgan@example.test",source:"Website inquiry",owner:"Maya Chen",updated:"Today, 9:42 AM",note:"Prefers weekday afternoons.",opportunities:[{id:"o1",athlete:"Eli Morgan · 10U",program:"Hitting evaluation",stage:"New inquiry",nextAction:"Review inquiry",customer:{kind:"lead",plan:null,billing:"none",remainingSessions:null,validThrough:null}}]},
  {id:"c2",name:"Jordan Diaz",phone:"(469) 555-0182",email:"jordan.diaz@example.test",source:"Front desk",owner:"Jordan Lee",updated:"Today, 8:16 AM",note:"Asked about lesson availability.",opportunities:[{id:"o2",athlete:"Sam Diaz · 10U",program:"Private lessons",stage:"In follow-up",nextAction:"Arrange evaluation",customer:{kind:"lead",plan:null,billing:"none",remainingSessions:null,validThrough:null}}]},
  {id:"c3",name:"Morgan Parker",phone:"(972) 555-0116",email:"m.parker@example.test",source:"Referral",owner:"Maya Chen",updated:"Yesterday",note:"Referred by a current academy family.",opportunities:[{id:"o3",athlete:"Noah Parker · 12U",program:"Performance membership",stage:"Enrolled",nextAction:"Member · active",customer:{kind:"autopay",plan:"Performance membership",billing:"recurring",remainingSessions:null,validThrough:null}}]},
  {id:"c4",name:"Taylor Bennett",phone:"(214) 555-0169",email:"taylor.bennett@example.test",source:"Phone",owner:"Jordan Lee",updated:"Yesterday",note:"Two players in the family.",opportunities:[{id:"o4",athlete:"Avery Bennett · 11U",program:"10-session hitting package",stage:"Enrolled",nextAction:"6 sessions remaining",customer:{kind:"package",plan:"10-session hitting package",billing:"prepaid",remainingSessions:6,validThrough:"Dec 30, 2026"}},{id:"o5",athlete:"Miles Bennett · 8U",program:"Youth fundamentals",stage:"New inquiry",nextAction:"Confirm preferred days",customer:{kind:"lead",plan:null,billing:"none",remainingSessions:null,validThrough:null}}]},
  {id:"c5",name:"Casey Reed",phone:"(469) 555-0133",email:"casey.reed@example.test",source:"Website inquiry",owner:"Maya Chen",updated:"Mon",note:"Looking for a consistent weekly schedule.",opportunities:[{id:"o6",athlete:"Quinn Reed · 13U",program:"Unlimited training",stage:"Enrolled",nextAction:"Member · active",customer:{kind:"autopay",plan:"Unlimited training",billing:"recurring",remainingSessions:null,validThrough:null}}]},
  {id:"c6",name:"Riley Harper",phone:"(972) 555-0194",email:"r.harper@example.test",source:"Web form",owner:"Maya Chen",updated:"Today, 10:18 AM",note:"New inquiry from the facility website.",opportunities:[{id:"o7",athlete:"Leo Harper · 11U",program:"Private lessons",stage:"New inquiry",nextAction:"Review inquiry",customer:{kind:"lead",plan:null,billing:"none",remainingSessions:null,validThrough:null}}]},
  {id:"c7",name:"Jamie Ellis",phone:"(214) 555-0171",email:"jamie.ellis@example.test",source:"Front desk",owner:"Jordan Lee",updated:"Today, 9:12 AM",note:"Available for a call after school pickup.",opportunities:[{id:"o8",athlete:"Cam Ellis · 12U",program:"5-session pitching package",stage:"Enrolled",nextAction:"2 sessions remaining",customer:{kind:"package",plan:"5-session pitching package",billing:"prepaid",remainingSessions:2,validThrough:"Jan 18, 2027"}}]},
  {id:"c8",name:"Drew Sullivan",phone:"(469) 555-0125",email:"d.sullivan@example.test",source:"Referral",owner:"Maya Chen",updated:"Yesterday",note:"Referral from a local coach.",opportunities:[{id:"o9",athlete:"Max Sullivan · 10U",program:"Private lessons",stage:"Evaluated",nextAction:"Package ended",customer:{kind:"former",plan:"Private lesson package",billing:"prepaid",remainingSessions:0,validThrough:"Nov 2, 2026"}}]},
  {id:"c9",name:"Alex Kim",phone:"(972) 555-0158",email:"alex.kim@example.test",source:"Phone",owner:"Unassigned",updated:"Fri",note:"Asked about the next training step.",opportunities:[{id:"o10",athlete:"Rory Kim · 12U",program:"Hitting evaluation",stage:"Evaluated",nextAction:"Membership ended",customer:{kind:"former",plan:"Performance membership",billing:"recurring",remainingSessions:null,validThrough:"Nov 1, 2026"}}]},
  {id:"c10",name:"Robin Dawson",phone:"(214) 555-0107",email:"robin.dawson@example.test",source:"Web form",owner:"Jordan Lee",updated:"Mon",note:"Staff follow-up review needed.",opportunities:[{id:"o11",athlete:"Emery Dawson · 13U",program:"Performance membership",stage:"Enrolled",nextAction:"Member · active",customer:{kind:"autopay",plan:"Performance membership",billing:"recurring",remainingSessions:null,validThrough:null}}]},
];
const initials=(name:string)=>name.split(/\s+/).map(part=>part[0]).join("").slice(0,2).toUpperCase();
const stages=["New inquiry","In follow-up","Evaluation booked","Evaluated","Decision pending","Enrolled","Lost"];
const owners=["Maya Chen","Jordan Lee","Unassigned"];
const sources=["Website inquiry","Front desk","Referral","Phone","Web form","Walk-in","Other"];
const updatedRank=(value:string)=>value==="Just now"?Infinity:value.startsWith("Today")?1000+(value.includes("PM")?720:0)+Number(value.match(/(\d+):/)?.[1]??0)*60+Number(value.match(/:(\d+)/)?.[1]??0):value==="Yesterday"?900:value==="Fri"?800:700;
const kindsFor=(contact:Contact)=>Array.from(new Set(contact.opportunities.map(opp=>opp.customer.kind)));
const isPaying=(contact:Contact)=>contact.opportunities.some(opp=>opp.customer.kind==="autopay"||opp.customer.kind==="package");

export function Contacts(){
  const [contacts,setContacts]=useState(initialContacts);
  const [query,setQuery]=useState("");
  const [ownerFilter,setOwnerFilter]=useState("All owners");
  const [sourceFilter,setSourceFilter]=useState("All sources");
  const [stageFilter,setStageFilter]=useState("All stages");
  const [planFilter,setPlanFilter]=useState("All plans");
  const [segment,setSegment]=useState("all");
  const [savedLists,setSavedLists]=useState<SavedList[]>([{id:"saved-evaluation",name:"Evaluations to follow up",segment:"all",owner:"All owners",source:"All sources",stage:"Evaluation booked",plan:"All plans",query:""}]);
  const [activeSavedList,setActiveSavedList]=useState("");
  const [saveListOpen,setSaveListOpen]=useState(false);
  const [savedListName,setSavedListName]=useState("");
  const [sort,setSort]=useState("recent");
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [draft,setDraft]=useState<Contact|null>(null);
  const [addOpen,setAddOpen]=useState(false);
  const [notice,setNotice]=useState("");
  const [newContact,setNewContact]=useState({name:"",phone:"",email:"",athlete:"",program:"Hitting evaluation",source:"Walk-in",stage:"New inquiry",owner:"Unassigned",nextAction:"Review inquiry"});
  const closeRef=useRef<HTMLButtonElement>(null);
  const addRef=useRef<HTMLButtonElement>(null);
  const dialogRef=useRef<HTMLDivElement>(null);
  const activeContact=useMemo(()=>contacts.find(contact=>contact.id===selectedId)??null,[contacts,selectedId]);
  const visible=useMemo(()=>contacts.filter(contact=>
    (segment==="all"||(segment==="lead"&&!isPaying(contact)&&contact.opportunities.some(opp=>opp.customer.kind==="lead"))||(segment==="paying"&&isPaying(contact))||(segment==="autopay"&&contact.opportunities.some(opp=>opp.customer.kind==="autopay"))||(segment==="package"&&contact.opportunities.some(opp=>opp.customer.kind==="package"))||(segment==="former"&&!isPaying(contact)&&contact.opportunities.some(opp=>opp.customer.kind==="former")))&&
    (ownerFilter==="All owners"||contact.owner===ownerFilter)&&
    (sourceFilter==="All sources"||contact.source===sourceFilter)&&
    (stageFilter==="All stages"||contact.opportunities.some(opp=>opp.stage===stageFilter))&&
    (planFilter==="All plans"||contact.opportunities.some(opp=>opp.customer.plan===planFilter))&&
    `${contact.name} ${contact.phone} ${contact.email} ${contact.source} ${contact.owner} ${contact.opportunities.map(opp=>`${opp.athlete} ${opp.program} ${opp.stage} ${opp.nextAction}`).join(" ")}`.toLowerCase().includes(query.toLowerCase())
   ).sort((a,b)=>sort==="name"?a.name.localeCompare(b.name):sort==="owner"?a.owner.localeCompare(b.owner)||a.name.localeCompare(b.name):a.updated===b.updated?0:updatedRank(b.updated)-updatedRank(a.updated)),[contacts,ownerFilter,sourceFilter,stageFilter,planFilter,segment,query,sort]);

  useEffect(()=>{
    if(!selectedId&&!addOpen)return;
    const previous=document.activeElement as HTMLElement|null;
    const target=addOpen?dialogRef.current?.querySelector<HTMLElement>("input,select,button"):closeRef.current;
    target?.focus();
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){setSelectedId(null);setDraft(null);setAddOpen(false)}
      if(event.key==="Tab"){
        const dialog=addOpen?dialogRef.current:closeRef.current?.closest('[role="dialog"]');
        const controls=Array.from(dialog?.querySelectorAll<HTMLElement>('button:not([disabled]),input,select,textarea,[tabindex="0"]')??[]);
        const first=controls[0],last=controls[controls.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
      }
    };
    document.addEventListener("keydown",onKey);
    return()=>{document.removeEventListener("keydown",onKey);previous?.focus?.()};
  },[selectedId,addOpen]);

  const openContact=(contact:Contact)=>{setSelectedId(contact.id);setDraft({...contact,opportunities:contact.opportunities.map(opp=>({...opp}))})};
  const saveContact=()=>{if(!draft)return;setContacts(items=>items.map(contact=>contact.id===draft.id?{...draft,updated:"Just now"}:contact));setSelectedId(draft.id);setNotice("Contact details updated in this local preview.");};
  const addContact=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const id=`local-${Date.now()}`;const created:Contact={id,name:newContact.name.trim(),phone:newContact.phone.trim(),email:newContact.email.trim(),source:newContact.source,owner:newContact.owner,updated:"Just now",note:"Added in local preview.",opportunities:newContact.athlete.trim()?[{id:`${id}-opp`,athlete:newContact.athlete.trim(),program:newContact.program,stage:newContact.stage,nextAction:newContact.nextAction.trim()||"Review inquiry",customer:{kind:"lead",plan:null,billing:"none",remainingSessions:null,validThrough:null}}]:[]};setContacts(items=>[created,...items]);setAddOpen(false);setNewContact({name:"",phone:"",email:"",athlete:"",program:"Hitting evaluation",source:"Walk-in",stage:"New inquiry",owner:"Unassigned",nextAction:"Review inquiry"});setNotice("Sample contact added locally.");openContact(created);};
  const changeOpportunity=(id:string,key:keyof Opportunity,value:string)=>{setDraft(current=>current?{...current,opportunities:current.opportunities.map(opp=>opp.id===id?{...opp,[key]:value}:opp)}:current)};
  const setFilter=(key:"owner"|"source"|"stage",value:string)=>{if(key==="owner")setOwnerFilter(value);if(key==="source")setSourceFilter(value);if(key==="stage")setStageFilter(value)};
  const applySegment=(value:string)=>{setSegment(value);setOwnerFilter("All owners");setSourceFilter("All sources");setStageFilter("All stages");setPlanFilter("All plans");setQuery("");setActiveSavedList("");};
  const applySavedList=(list:SavedList)=>{setSegment(list.segment);setOwnerFilter(list.owner);setSourceFilter(list.source);setStageFilter(list.stage);setPlanFilter(list.plan);setQuery(list.query);setActiveSavedList(list.id);setNotice(`Showing “${list.name}”.`);};
  const saveCurrentList=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const name=savedListName.trim();if(!name)return;const list={id:`saved-${Date.now()}`,name,segment,owner:ownerFilter,source:sourceFilter,stage:stageFilter,plan:planFilter,query};setSavedLists(items=>[...items,list]);setActiveSavedList(list.id);setSaveListOpen(false);setSavedListName("");setNotice(`“${name}” saved in this preview.`);};
  const segmentCounts={all:contacts.length,lead:contacts.filter(c=>!isPaying(c)&&c.opportunities.some(o=>o.customer.kind==="lead")).length,paying:contacts.filter(isPaying).length,autopay:contacts.filter(c=>c.opportunities.some(o=>o.customer.kind==="autopay")).length,package:contacts.filter(c=>c.opportunities.some(o=>o.customer.kind==="package")).length,former:contacts.filter(c=>!isPaying(c)&&c.opportunities.some(o=>o.customer.kind==="former")).length};
  const segmentItems=[["all","All contacts"],["lead","Leads only"],["paying","Paying customers"],["autopay","Autopay members"],["package","Active packages"],["former","Former / expired"]] as const;
  const segmentLabel=(kind:CustomerStatus["kind"])=>({lead:"Lead",autopay:"Autopay member",package:"Package customer",former:"Former / expired"}[kind]);
  const planNames=Array.from(new Set(contacts.flatMap(contact=>contact.opportunities.map(opp=>opp.customer.plan).filter((plan):plan is string=>!!plan)))).sort();

  return <main className="crm-ghl-contacts"><div className="ghc-app">
    <header className="ghc-topbar"><div className="ghc-brand"><div className="ghc-mark">C<span>.</span></div><div><strong>Clubhouse</strong><small>INFINITE HITTING</small></div></div><button className="ghc-loc" onClick={()=>setNotice("Frisco Academy · sample location")}><i className="ghc-dot"/> Frisco Academy <ChevronDown size={13}/></button><div className="ghc-topmeta"><span className="ghc-preview"><i/>Preview only · sample contacts</span><div className="ghc-user" aria-label="Maya Chen">MC</div></div></header>
    <nav className="ghc-nav" aria-label="CRM navigation"><button disabled title="Navigation outside this design review">Dashboard</button><button className="active" aria-current="page">Contacts</button><button disabled title="Navigation outside this design review">Conversations</button><button disabled title="Navigation outside this design review">Calendars</button><button disabled title="Navigation outside this design review">Automation</button><button disabled title="Navigation outside this design review">Sites</button></nav>
    <section className="ghc-main">
      <div className="ghc-heading"><div><div className="ghc-eyebrow">CONTACTS · FRISCO ACADEMY</div><h1>Contacts</h1><p>One family contact can be linked to multiple athletes and their separate opportunities.</p></div><button ref={addRef} className="ghc-btn primary" onClick={()=>setAddOpen(true)}><Plus size={15}/> Add contact</button></div>
      <div className="ghc-segmentbar" role="tablist" aria-label="Contact smart lists">
        {segmentItems.map(([key,label])=><button key={key} role="tab" aria-selected={segment===key&&!activeSavedList} className={segment===key&&!activeSavedList?"active":""} onClick={()=>applySegment(key)}>{label}<span>{segmentCounts[key]}</span></button>)}
        {savedLists.map(list=><button key={list.id} role="tab" aria-selected={activeSavedList===list.id} className={`saved-list-tab ${activeSavedList===list.id?"active":""}`} onClick={()=>applySavedList(list)}>{list.name}<span>Saved list</span></button>)}
        <button className="ghc-save-list" onClick={()=>setSaveListOpen(open=>!open)}><Plus size={13}/> Save current filters</button>
      </div>
      {saveListOpen&&<form className="ghc-save-list-form" onSubmit={saveCurrentList}><label>Save this view as<input autoFocus value={savedListName} onChange={event=>setSavedListName(event.target.value)} placeholder="e.g. New leads · website"/></label><button type="submit" className="ghc-btn primary" disabled={!savedListName.trim()}>Save list</button><button type="button" className="ghc-btn" onClick={()=>setSaveListOpen(false)}>Cancel</button></form>}
      <div className="ghc-toolbar">
        <span className="ghc-count">{visible.length} {visible.length===1?"contact":"contacts"}</span>
        <label className="ghc-search"><Search size={15}/><input aria-label="Search contacts" placeholder="Search name, phone, athlete…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="Filter contacts by owner" value={ownerFilter} onChange={e=>setFilter("owner",e.target.value)}><option>All owners</option>{owners.map(owner=><option key={owner}>{owner}</option>)}</select>
        <select aria-label="Filter contacts by source" value={sourceFilter} onChange={e=>setFilter("source",e.target.value)}><option>All sources</option>{sources.map(source=><option key={source}>{source}</option>)}</select>
        <select aria-label="Filter contacts by opportunity stage" value={stageFilter} onChange={e=>setFilter("stage",e.target.value)}><option>All stages</option>{stages.map(stage=><option key={stage}>{stage}</option>)}</select>
        <select aria-label="Filter contacts by plan or package" value={planFilter} onChange={e=>{setPlanFilter(e.target.value);setActiveSavedList("");}}><option>All plans / packages</option>{planNames.map(plan=><option key={plan}>{plan}</option>)}</select>
        <span className="ghc-spacer"/>
        <select aria-label="Sort contacts" value={sort} onChange={e=>setSort(e.target.value)}><option value="recent">Recently updated</option><option value="name">Name A–Z</option><option value="owner">Owner</option></select>
        <div className="ghc-view" role="group" aria-label="List display"><button className="active" aria-label="List view" aria-pressed="true"><List size={15}/></button><button aria-label="Filter options" onClick={()=>setNotice("Use the owner, source and stage filters above.")}><SlidersHorizontal size={14}/></button></div>
      </div>
      <div className="ghc-list"><table className="ghc-table"><thead><tr><th>Contact name</th><th>Phone</th><th>Linked athletes · opportunities</th><th>Source</th><th>Opportunity stage</th><th>Customer level · package</th><th>Owner</th><th>Updated</th><th><span className="ghc-sr-only">Open contact</span></th></tr></thead><tbody>
        {visible.map(contact=><tr key={contact.id} className={selectedId===contact.id?"is-selected":""} onDoubleClick={()=>openContact(contact)}>
          <td><div className="ghc-contact-cell"><div className="ghc-contact-avatar">{initials(contact.name)}</div><button className="ghc-name-button" onClick={()=>openContact(contact)}><span className="ghc-person-name">{contact.name}</span><span className="ghc-subline">{contact.email}</span></button></div></td>
          <td className="ghc-phone">{contact.phone}</td>
          <td>{contact.opportunities.length?<div className="ghc-opp-stack">{contact.opportunities.map(opp=><div key={opp.id} className="ghc-opp-line"><strong>{opp.athlete}</strong> <em>· {opp.program}</em></div>)}</div>:<span className="ghc-subline">No linked opportunity</span>}</td>
          <td className="ghc-source">{contact.source}</td>
          <td>{contact.opportunities.length?<span className={`ghc-stage ${contact.opportunities.some(opp=>opp.stage==="Decision pending")?"pending":""}`}>{contact.opportunities.length>1?`${contact.opportunities.length} opportunities`:contact.opportunities[0].stage}</span>:<span className="ghc-subline">—</span>}</td>
        <td><div className="ghc-level-stack">{contact.opportunities.map(opp=><div key={opp.id}><span className={`ghc-customer-tag ${opp.customer.kind}`}>{segmentLabel(opp.customer.kind)}</span><span className="ghc-subline">{opp.athlete.split(" · ")[0]} · {opp.customer.plan||"No paid plan"}</span>{opp.customer.kind==="package"&&<span className="ghc-subline">{opp.customer.remainingSessions} sessions left · through {opp.customer.validThrough}</span>}</div>)}</div></td>
          <td>{contact.owner}</td><td>{contact.updated}</td><td><button className="ghc-row-action" aria-label={`Open ${contact.name}`} onClick={()=>openContact(contact)}><ChevronDown size={15}/></button></td>
        </tr>)}
      </tbody></table>{!visible.length&&<div className="ghc-empty"><strong>No matching contacts</strong><p>Try another name or adjust the filters.</p><button className="ghc-btn" onClick={()=>{setQuery("");setOwnerFilter("All owners");setSourceFilter("All sources");setStageFilter("All stages");setPlanFilter("All plans");setSegment("all");setActiveSavedList("");}}>Clear filters</button></div>}</div>
      <div className="ghc-banner"><Info size={15}/><span>Suggested levels: lead-only household · active autopay member · active prepaid package · former/expired. A package is active only while sessions remain AND any expiry date has not passed; without an expiry, it stays active while sessions remain. A future expiry never restores an exhausted package. Mixed households keep per-athlete labels and appear in a paid list if any athlete has an active paid plan; Leads only excludes those households, so category counts can overlap. Saved lists here are preview-only.</span></div>
    </section>
    {activeContact&&draft&&<div className="ghc-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget){setSelectedId(null);setDraft(null)}}}><aside className="ghc-drawer" role="dialog" aria-modal="true" aria-label={`Contact details for ${draft.name}`}>
      <div className="ghc-drawer-head"><div><div className="ghc-eyebrow">CONTACT · SAMPLE RECORD</div><h2>{draft.name}</h2><p>Last updated {activeContact.updated} · Local preview</p></div><button ref={closeRef} className="ghc-iconbtn" aria-label="Close contact details" onClick={()=>{setSelectedId(null);setDraft(null)}}><X size={16}/></button></div>
      <div className="ghc-detail-grid">
        <label className="ghc-field">Contact name<input value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
        <label className="ghc-field">Phone<input value={draft.phone} onChange={e=>setDraft({...draft,phone:e.target.value})}/></label>
        <label className="ghc-field">Email<input type="email" value={draft.email} onChange={e=>setDraft({...draft,email:e.target.value})}/></label>
        <label className="ghc-field">Lead source<select value={draft.source} onChange={e=>setDraft({...draft,source:e.target.value})}>{sources.map(source=><option key={source}>{source}</option>)}</select></label>
        <label className="ghc-field">Contact owner<select value={draft.owner} onChange={e=>setDraft({...draft,owner:e.target.value})}>{owners.map(owner=><option key={owner}>{owner}</option>)}</select></label>
      </div>
      <section className="ghc-section"><div className="ghc-section-head"><h3>Linked athlete opportunities ({draft.opportunities.length})</h3><span className="ghc-subline">Separate from contact record</span></div>
        {draft.opportunities.length?<div className="ghc-linked-list">{draft.opportunities.map(opp=><div className="ghc-linked-card" key={opp.id}>
          <strong>{opp.athlete}</strong><p>{opp.program}</p><span className={`ghc-customer-tag ${opp.customer.kind}`}>{segmentLabel(opp.customer.kind)}</span><p>{opp.customer.plan||"No paid plan"}{opp.customer.kind==="package"?` · ${opp.customer.remainingSessions} sessions · valid through ${opp.customer.validThrough}`:opp.customer.kind==="autopay"?" · recurring billing":""}</p>
          <div className="ghc-detail-grid"><label className="ghc-field">Stage<select value={opp.stage} onChange={e=>changeOpportunity(opp.id,"stage",e.target.value)}>{stages.map(stage=><option key={stage}>{stage}</option>)}</select></label><label className="ghc-field">Next action<input value={opp.nextAction} onChange={e=>changeOpportunity(opp.id,"nextAction",e.target.value)}/></label></div>
        </div>)}</div>:<div className="ghc-empty"><strong>No athlete opportunity linked</strong><p>Contact and opportunity creation are shown separately in this preview.</p></div>}
      </section>
      <section className="ghc-section"><h3>Customer level · per athlete</h3><div className="ghc-customer-summary"><p>One family can have both active customers and new leads. Each package or membership belongs to its linked athlete; the family appears in paid-customer lists when at least one active paid plan exists.</p>{draft.opportunities.map(opp=><div className="ghc-level-detail" key={opp.id}><strong>{opp.athlete}</strong><span className={`ghc-customer-tag ${opp.customer.kind}`}>{segmentLabel(opp.customer.kind)}</span><small>{opp.customer.plan||"No paid plan"}{opp.customer.kind==="package"?` · ${opp.customer.remainingSessions} sessions left · valid through ${opp.customer.validThrough}`:opp.customer.kind==="autopay"?" · recurring billing":""}</small></div>)}</div></section>
      <section className="ghc-section"><h3>Contact notes</h3><label className="ghc-field"><span className="ghc-sr-only">Notes</span><textarea value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})} placeholder="Add a staff note"/></label></section>
      <div className="ghc-drawer-actions"><span className="ghc-note">Preview only · nothing is saved to a CRM</span><button className="ghc-btn" onClick={()=>{setSelectedId(null);setDraft(null)}}>Close</button><button className="ghc-btn primary" onClick={saveContact}>Save in preview</button></div>
    </aside></div>}
    {addOpen&&<div className="ghc-modal-wrap" onMouseDown={event=>{if(event.target===event.currentTarget)setAddOpen(false)}}><section className="ghc-modal" role="dialog" aria-modal="true" aria-labelledby="ghc-add-title" ref={dialogRef}>
      <div className="ghc-drawer-head"><div><div className="ghc-eyebrow">LOCAL SAMPLE</div><h2 className="ghc-dialog-title" id="ghc-add-title">Add contact</h2></div><button className="ghc-iconbtn" aria-label="Close add contact form" onClick={()=>setAddOpen(false)}><X size={16}/></button></div>
      <p className="ghc-form-intro">Create one family contact and optionally link an athlete opportunity. This form only changes the local preview.</p>
      <form onSubmit={addContact}><div className="ghc-form-grid">
        <label className="ghc-field">Contact name *<input autoFocus required value={newContact.name} onChange={e=>setNewContact({...newContact,name:e.target.value})} placeholder="Guardian or adult name"/></label>
        <label className="ghc-field">Phone *<input required type="tel" value={newContact.phone} onChange={e=>setNewContact({...newContact,phone:e.target.value})} placeholder="(214) 555-0100"/></label>
        <label className="ghc-field">Email<input type="email" value={newContact.email} onChange={e=>setNewContact({...newContact,email:e.target.value})} placeholder="name@example.test"/></label>
        <label className="ghc-field">Source<select value={newContact.source} onChange={e=>setNewContact({...newContact,source:e.target.value})}>{sources.map(source=><option key={source}>{source}</option>)}</select></label>
        <label className="ghc-field">Contact owner<select value={newContact.owner} onChange={e=>setNewContact({...newContact,owner:e.target.value})}>{owners.map(owner=><option key={owner}>{owner}</option>)}</select></label>
        <label className="ghc-field">Athlete name<input value={newContact.athlete} onChange={e=>setNewContact({...newContact,athlete:e.target.value})} placeholder="Optional · link an opportunity"/></label>
        <label className="ghc-field">Program<input value={newContact.program} onChange={e=>setNewContact({...newContact,program:e.target.value})}/></label>
        <label className="ghc-field">Opportunity stage<select value={newContact.stage} onChange={e=>setNewContact({...newContact,stage:e.target.value})}>{stages.map(stage=><option key={stage}>{stage}</option>)}</select></label>
        <label className="ghc-field wide">Next action<input value={newContact.nextAction} onChange={e=>setNewContact({...newContact,nextAction:e.target.value})}/></label>
      </div><div className="ghc-drawer-actions"><span className="ghc-note">No call or message will be made.</span><button type="button" className="ghc-btn" onClick={()=>setAddOpen(false)}>Cancel</button><button type="submit" className="ghc-btn primary"><Plus size={14}/> Create sample contact</button></div></form>
    </section></div>}
    {notice&&<div className="ghc-toast" role="status"><ContactRound size={14}/>{notice}<button aria-label="Dismiss notification" onClick={()=>setNotice("")}><X size={13}/></button></div>}
  </div></main>;
}

export default Contacts;
