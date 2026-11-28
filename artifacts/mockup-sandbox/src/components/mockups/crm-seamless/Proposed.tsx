import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, CalendarDays, Check, CheckCheck, ChevronDown,
  CircleHelp, Clock3, Mail, MessageCircle, MoreHorizontal, Plus,
  Search, Send, Settings2, ShieldCheck, Tag, UserRound, X,
} from "lucide-react";
import "./_group.css";
import "./_proposed.css";

type Mode = "sms" | "email" | "note";
type Message = { id: number; text: string; mode: Mode; direction: "in" | "out" | "note"; time: string; state?: string };
type Person = { id: string; name: string; initials: string; preview: string; time: string; unread?: boolean; channel: Mode; status?: string; phone: string; email: string; tags: string[]; assigned: string; optOut?: boolean; messages: Message[]; scheduled?: { text: string; time: string; mode: "sms"|"email" } };
const seed: Person[] = [
  { id:"sam",name:"Sam Rivera",initials:"SR",preview:"Thanks — Tuesday after 5 works.",time:"2:42 PM",unread:true,channel:"sms",phone:"(555) 010-0142",email:"sam.rivera@example.test",tags:["New lead","Catching up"],assigned:"Maya Chen",messages:[
    {id:1,text:"Hi there — I’m looking for a few extra hitting sessions for my 12U player. Do you have anything after school?",mode:"sms",direction:"in",time:"2:18 PM"},
    {id:2,text:"Hi Sam, happy to help. We have a few after-school options at Frisco. What days usually work best for your family?",mode:"sms",direction:"out",time:"2:25 PM",state:"Delivered · demo"},
    {id:3,text:"Thanks — Tuesday after 5 works.",mode:"sms",direction:"in",time:"2:42 PM"},
  ]},
  { id:"jules",name:"Jules Park",initials:"JP",preview:"Could you send over the camp dates?",time:"1:56 PM",channel:"email",status:"New inquiry",phone:"(555) 010-0178",email:"jules.park@example.test",tags:["Camp interest"],assigned:"Maya Chen",messages:[{id:1,text:"Could you send over the camp dates for June? We’re planning our summer now.",mode:"email",direction:"in",time:"1:56 PM"}]},
  { id:"taylor",name:"Taylor Brooks",initials:"TB",preview:"Please stop messaging this number.",time:"Yesterday",channel:"sms",status:"Opted out",phone:"(555) 010-0193",email:"taylor.brooks@example.test",tags:["Opted out"],assigned:"Unassigned",optOut:true,messages:[{id:1,text:"Please stop messaging this number.",mode:"sms",direction:"in",time:"Yesterday"}]},
  { id:"alex",name:"Alex Morgan · staff test",initials:"AM",preview:"Approved staff test contact · no family data",time:"Mon",channel:"sms",status:"Staff test",phone:"(555) 010-0108",email:"alex.morgan@example.test",tags:["Approved test"],assigned:"Maya Chen",messages:[{id:1,text:"Staff test contact is ready for a safe delivery rehearsal.",mode:"sms",direction:"in",time:"Monday"}]},
  { id:"casey",name:"Casey Lane",initials:"CL",preview:"I didn’t see the earlier message come through.",time:"Mon",channel:"email",status:"Delivery unknown",phone:"(555) 010-0136",email:"casey.lane@example.test",tags:["Needs follow-up"],assigned:"Maya Chen",messages:[{id:1,text:"Just checking in about your inquiry. Happy to answer any questions.",mode:"email",direction:"out",time:"Monday",state:"Delivery unknown · demo"}]},
  { id:"riley",name:"Riley Chen",initials:"RC",preview:"Message could not be delivered.",time:"Sun",channel:"sms",status:"Delivery failed",phone:"(555) 010-0182",email:"riley.chen@example.test",tags:["Needs follow-up"],assigned:"Jordan Lee",messages:[{id:1,text:"Would you like to hear about our upcoming training options?",mode:"sms",direction:"out",time:"Sunday",state:"Failed · demo"}]},
];
const templates = ["Thanks for reaching out! I’d be glad to help you find the right training option.","We have a few openings this week. What days work best for you?","Happy to help — would you like me to share our upcoming camp dates?"];

export function Proposed() {
  const [people, setPeople] = useState(seed);
  const [active, setActive] = useState("sam");
  const [mode, setMode] = useState<Mode>("sms");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [panel, setPanel] = useState<"inbox"|"settings"|"test">("inbox");
  const [settingsTab, setSettingsTab] = useState<"channels"|"test">("channels");
  const [mobileView, setMobileView] = useState<"list"|"thread"|"contact">("list");
  const [notice, setNotice] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [deliveryDetails, setDeliveryDetails] = useState(false);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingSlot, setBookingSlot] = useState("");
  const [bookingConfirmed, setBookingConfirmed] = useState(false);
  const [connected, setConnected] = useState(false);
  const [emailConnected, setEmailConnected] = useState(false);
  const [emailConnectStep, setEmailConnectStep] = useState(0);
  const [setupStep, setSetupStep] = useState(0);
  const [testStarted, setTestStarted] = useState(false);
  const [assignedOpen, setAssignedOpen] = useState(false);
  const current = people.find(p=>p.id===active)!;
  const visible = useMemo(()=>people.filter(p => (filter==="All" || (filter==="Unread" ? p.unread : filter==="SMS" ? p.channel==="sms" : filter==="Email" ? p.channel==="email" : filter==="Needs attention" ? p.optOut || p.status==="Delivery unknown" || p.status==="Delivery failed" : true)) && `${p.name} ${p.preview} ${p.tags.join(" ")}`.toLowerCase().includes(query.toLowerCase())),[people,filter,query]);
  useEffect(()=>{ if(notice){ const t=window.setTimeout(()=>setNotice(""),2800); return ()=>window.clearTimeout(t); } },[notice]);
  const update = (fn:(p:Person)=>Person) => setPeople(prev=>prev.map(p=>p.id===active?fn(p):p));
  const choose = (id:string) => { const person=people.find(p=>p.id===id); setActive(id); setDraft(""); setMode(person?.channel==="email"?"email":"sms"); setMobileView("thread"); setPeople(prev=>prev.map(p=>p.id===id?{...p,unread:false}:p)); };
  const send = () => {
    if (!draft.trim()) { setNotice("Write a reply before sending."); return; }
    if (mode!=="note" && current.optOut) { setNotice("Sending is blocked: this contact opted out."); return; }
    const text=draft.trim();
    const msg:Message={id:Date.now(),text,mode,direction:mode==="note"?"note":"out",time:"Just now",state:mode==="note"?undefined:"Sending · demo"};
    update(p=>({...p,preview:text,time:"Just now",messages:[...p.messages,msg]})); setDraft(""); setTemplateOpen(false); setNotice(mode==="note"?"Private note saved.":"Sending demonstration…");
    if(mode!=="note") window.setTimeout(()=>setPeople(prev=>prev.map(p=>p.id===active?{...p,messages:p.messages.map(m=>m.id===msg.id?{...m,state:"Delivered · demo"}:m)}:p)),1150);
  };
  const schedule = () => {
    if(!draft.trim()) {setNotice("Write a message to schedule.");return;}
    if(mode==="note"||current.optOut) {setNotice("Choose an allowed message channel before scheduling.");return;}
    const text=draft.trim(), channel=mode as "sms"|"email";
    update(p=>({...p,scheduled:{text,time:"Tomorrow · 9:00 AM",mode:channel}}));
    setDraft("");setNotice("Demo message scheduled for tomorrow at 9:00 AM.");
  };
  const cancelSchedule = () => {update(p=>({...p,scheduled:undefined}));setNotice("Scheduled demo cancelled.");};
  const newConversation = () => {
    const person:Person={id:`lead-${Date.now()}`,name:"New lead",initials:"NL",preview:"Conversation started · ready for your reply",time:"Just now",channel:"sms",phone:"(555) 010-0124",email:"new.lead@example.test",tags:["New lead"],assigned:"Maya Chen",messages:[]};
    setPeople(prev=>[person,...prev]);setActive(person.id);setDraft("");setMode("sms");setPanel("inbox");setMobileView("thread");setNotice("New lead conversation ready. No athlete or family details needed.");
  };
  const title = panel==="inbox" ? "Conversations" : panel==="settings" ? "Settings" : "Test connection";

  return <main className="clubhouse-crm crm-proposed">
    <div className="cp-app">
      <header className="cp-topbar">
        <div className="cp-brand"><div className="cp-mark">C<span>.</span></div><div><strong>Clubhouse</strong><small>INFINITE HITTING</small></div></div>
        <div className="cp-location"><span className="cp-live-dot"/> Frisco Academy <ChevronDown size={14}/></div>
        <div className="cp-top-right"><span className="cp-prototype"><i/> Design prototype <b>·</b> No real messages are sent</span><button className="cp-iconbtn" aria-label="Help" onClick={()=>setNotice("This preview uses local sample conversations only.")}><CircleHelp size={17}/></button><div className="cp-user">MC</div></div>
      </header>
      <div className="cp-layout">
        <nav className="cp-rail" aria-label="Main navigation">
          <button className={panel==="inbox"?"active":""} onClick={()=>{setPanel("inbox");setMobileView("list")}} aria-label="Conversations"><MessageCircle/><span>Inbox</span><i>4</i></button>
          <button onClick={()=>setNotice("Bookings are outside this focused prototype.")} aria-label="Bookings"><CalendarDays/><span>Bookings</span></button>
          <div className="cp-rail-spacer"/>
          <button className={panel!=="inbox"?"active":""} onClick={()=>{setPanel("settings");setSettingsTab("channels")}} aria-label="Settings"><Settings2/><span>Settings</span></button>
        </nav>
        <section className="cp-main">
          <div className="cp-pagehead"><div><div className="cp-eyebrow">{panel==="inbox"?"FRISCO ACADEMY · SHARED INBOX":"WORKSPACE"}</div><h1>{title}</h1><p>{panel==="inbox"?"A good conversation starts with a thoughtful reply.":"Simple setup, owned by your location."}</p></div>
            {panel==="inbox" && <button className="cp-primary cp-new" onClick={newConversation}><Plus size={16}/> New conversation</button>}
          </div>
          {panel==="inbox" ? <div className={`cp-inbox ${mobileView==="thread"?"show-thread":""} ${mobileView==="contact"?"show-contact":""}`}>
            <aside className="cp-list">
              <div className="cp-list-head"><div className="cp-list-title">Inbox <span>{people.filter(p=>p.unread).length}</span></div><button className="cp-iconbtn" aria-label="Inbox options" onClick={()=>setNotice("Inbox is shared with your Frisco Academy team.")}><MoreHorizontal size={18}/></button></div>
              <label className="cp-search"><Search size={15}/><input aria-label="Search conversations" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search people or messages"/><kbd>⌘ K</kbd></label>
              <div className="cp-filters" role="group" aria-label="Filter conversations">{["All","Unread","SMS","Email","Needs attention"].map(f=><button key={f} className={filter===f?"selected":""} onClick={()=>setFilter(f)}>{f}</button>)}</div>
              <div className="cp-threads" aria-label="Conversation list">{visible.map(p=><button key={p.id} className={`cp-thread ${p.id===active?"selected":""}`} onClick={()=>choose(p.id)}>
                <div className={`cp-avatar ${p.id==="alex"?"staff":""}`}>{p.initials}</div><div className="cp-thread-copy"><div className="cp-thread-name">{p.name}{p.unread&&<i/>}</div><div className="cp-thread-preview">{p.preview}</div><div className="cp-thread-foot"><span>{p.channel==="sms"?"SMS":"Email"}{p.status&&p.status!=="New inquiry"?` · ${p.status}`:""}</span><time>{p.time}</time></div></div>
              </button>)}
              {!visible.length&&<div className="cp-empty"><Search size={20}/><strong>No conversations found</strong><span>Try another name or filter.</span><button onClick={()=>{setQuery("");setFilter("All")}}>Clear search</button></div>}</div>
              <div className="cp-list-footer"><span className="cp-live-dot"/> Shared inbox <span>·</span> Frisco team</div>
            </aside>
            <section className="cp-threadpane" aria-label="Conversation">
              <div className="cp-thread-header"><button className="cp-back" onClick={()=>setMobileView("list")} aria-label="Back to conversations"><ArrowLeft size={18}/></button><div className="cp-avatar">{current.initials}</div><div className="cp-head-person"><strong>{current.name}</strong><span>{current.channel==="sms"?"Text message":"Email"} <b>·</b> {current.assigned==="Unassigned"?"Unassigned":`Assigned to ${current.assigned}`}</span></div><button className="cp-head-chip" onClick={()=>setMobileView("contact")}><UserRound size={15}/> Contact</button><button className="cp-iconbtn cp-more" aria-label="More conversation options" onClick={()=>setNotice("Conversation actions are available from Contact details.")}><MoreHorizontal size={19}/></button></div>
              <div className="cp-context-strip"><ShieldCheck size={15}/><span>{current.id==="sam"?"New lead · No athlete or family details needed to reply":current.id==="alex"?"Approved staff-test contact · no guardian forms":current.optOut?"Opted out · replies are blocked":current.status==="Delivery unknown"?"Last delivery is unknown · check before taking action":"Conversation with a prospective family"}</span><button onClick={()=>setMobileView("contact")}>Details <ArrowUpRight size={13}/></button></div>
              <div className="cp-messages" aria-live="polite">
                {current.messages.map(m=><article key={m.id} className={`cp-message ${m.direction}`}>
                  {m.direction==="note"&&<div className="cp-note-label">PRIVATE STAFF NOTE</div>}
                  <div className="cp-bubble">{m.text}</div><div className="cp-message-meta">{m.direction==="in"?"From contact":m.direction==="note"?"Maya Chen · only your team":"Maya Chen · "+(m.mode==="sms"?"SMS":"Email")}<span>·</span>{m.time}{m.state&&<><span>·</span><span className={m.state.includes("unknown")?"cp-unknown":""}>{m.state}</span></>}{m.mode==="sms"&&m.direction==="out"&&m.state?.startsWith("Delivered")&&<CheckCheck size={13}/>}</div>
                </article>)}
                {current.optOut&&<div className="cp-alert"><ShieldCheck size={16}/><span><strong>SMS is blocked.</strong> This contact opted out. You can still add a private staff note.</span></div>}
                {current.status==="Delivery unknown"&&<div className="cp-alert warning"><CircleHelp size={16}/><span><strong>Delivery status unknown.</strong> Don’t resend automatically. Check with the contact first.</span><button onClick={()=>setDeliveryDetails(true)}>Inspect demo status</button></div>}
              {current.status==="Delivery failed"&&<div className="cp-alert warning"><CircleHelp size={16}/><span><strong>Message failed to deliver.</strong> Nothing was resent. You can switch to email after checking with the contact.</span><button onClick={()=>{setMode("email");setNotice("Email selected. Review your reply before sending.")}}>Switch to email</button></div>}
                {current.scheduled&&<div className="cp-scheduled"><Clock3 size={15}/><div><b>Scheduled demonstration · {current.scheduled.mode.toUpperCase()}</b><span>{current.scheduled.time} · “{current.scheduled.text}”</span></div><button onClick={cancelSchedule}>Cancel</button></div>}
              </div>
              <div className="cp-composer">
                <div className="cp-compose-top"><div className="cp-modes" role="tablist" aria-label="Message type">{(["sms","email","note"] as Mode[]).map(m=><button key={m} role="tab" aria-selected={mode===m} className={mode===m?"active":""} onClick={()=>setMode(m)}><span>{m==="sms"?<MessageCircle size={14}/>:m==="email"?<Mail size={14}/>:<Tag size={14}/>}</span>{m==="sms"?"SMS":m==="email"?"Email":"Internal note"}</button>)}</div><button className="cp-template" onClick={()=>setTemplateOpen(!templateOpen)}>Templates <ChevronDown size={13}/></button></div>
                {templateOpen&&<div className="cp-template-menu" role="menu">{templates.map(t=><button key={t} role="menuitem" onClick={()=>{setDraft(t);setTemplateOpen(false)}}>{t}</button>)}</div>}
                {mode!=="note"&&<div className="cp-sender"><span className="cp-sender-dot"/>{mode==="sms"?"Frisco Academy · SMS":"Frisco Academy · Email"} <span className="cp-sender-to">to {current.name}</span><button onClick={()=>{setPanel("settings");setSettingsTab("channels")}}>Change</button></div>}
                <textarea aria-label={mode==="note"?"Write a private staff note":`Write ${mode==="sms"?"an SMS":"an email"} reply`} placeholder={mode==="note"?"Add a note for your team…":"Write a helpful reply…"} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==="Enter")send()}} rows={3}/>
                <div className="cp-compose-foot"><span>{mode==="note"?"Only your team can see this":mode==="sms"?"SMS · No read receipts":"Email · Reply from Frisco Academy"}</span><div className="cp-compose-actions">{mode!=="note"&&!current.optOut&&<button className="cp-schedule-btn" onClick={schedule} title="Schedule a demonstration"><Clock3 size={15}/></button>}<button className="cp-send" onClick={send} disabled={!draft.trim()||current.optOut&&mode!=="note"}><Send size={14}/>{mode==="note"?"Save note":"Send"}<kbd>⌘ ↵</kbd></button></div></div>
                {current.optOut&&mode!=="note"&&<div className="cp-blocked">Sending is unavailable because this contact opted out.</div>}
              </div>
            </section>
            <aside className="cp-contact" aria-label="Contact details">
              <div className="cp-contact-head"><span>CONTACT DETAILS</span><button className="cp-iconbtn" onClick={()=>setMobileView("thread")} aria-label="Close contact details"><X size={16}/></button></div>
              <div className="cp-profile"><div className="cp-avatar large">{current.initials}</div><strong>{current.name}</strong><span>{current.status||"New lead"}</span></div>
              <div className="cp-detail-group"><label>CONTACT</label><div className="cp-contact-line"><MessageCircle size={14}/><span>{current.phone}</span></div><div className="cp-contact-line"><Mail size={14}/><span>{current.email}</span></div><small>Synthetic demo details</small></div>
              <div className="cp-detail-group"><label>ASSIGNED TO</label><div className="cp-select-wrap"><button className="cp-assignee" onClick={()=>setAssignedOpen(!assignedOpen)}><div className="cp-small-avatar">MC</div>{current.assigned}<ChevronDown size={14}/></button>{assignedOpen&&<div className="cp-assignee-menu">{["Maya Chen","Jordan Lee","Unassigned"].map(n=><button key={n} onClick={()=>{update(p=>({...p,assigned:n}));setAssignedOpen(false);setNotice(`Assigned to ${n}.`)}}>{n}{current.assigned===n&&<Check size={14}/>}</button>)}</div>}</div></div>
              <div className="cp-detail-group"><label>TAGS</label><div className="cp-tags">{current.tags.map(tag=><span key={tag}>{tag}<button aria-label={`Remove ${tag} tag`} onClick={()=>update(p=>({...p,tags:p.tags.filter(t=>t!==tag)}))}>×</button></span>)}{!current.tags.includes("Follow up")&&<button className="cp-addtag" onClick={()=>update(p=>({...p,tags:p.tags.includes("Follow up")?p.tags:[...p.tags,"Follow up"]}))}><Plus size={12}/> Add</button>}</div></div>
              <div className="cp-detail-group"><label>BOOKING</label><p className="cp-booking-copy">{bookingConfirmed?`Demo option selected · ${bookingSlot}`:"Help them find a time that works."}</p><button className="cp-booking" onClick={()=>{setBookingSlot("");setBookingOpen(true)}}><CalendarDays size={14}/> {bookingConfirmed?"Choose another time":"Choose booking option"} <ArrowUpRight size={13}/></button></div>
              <div className="cp-privacy"><ShieldCheck size={15}/><span>Athlete details stay protected until guardian identity is verified.</span></div>
              <button className="cp-contact-back" onClick={()=>setMobileView("thread")}><ArrowLeft size={15}/> Back to conversation</button>
            </aside>
          </div> : <SettingsView panel={panel} tab={settingsTab} setTab={setSettingsTab} connected={connected} setConnected={setConnected} setupStep={setupStep} setSetupStep={setSetupStep} testStarted={testStarted} setTestStarted={setTestStarted} setPanel={setPanel} setNotice={setNotice} emailConnected={emailConnected} setEmailConnected={setEmailConnected} emailConnectStep={emailConnectStep} setEmailConnectStep={setEmailConnectStep}/>}
        </section>
      </div>
      {bookingOpen&&<div className="cp-modal-shade" onMouseDown={e=>{if(e.target===e.currentTarget)setBookingOpen(false)}}><section className="cp-modal" role="dialog" aria-modal="true" aria-labelledby="cp-booking-title"><div className="cp-modal-head"><div><div className="cp-eyebrow">FRISCO ACADEMY · DEMO</div><h2 id="cp-booking-title">Choose a booking option</h2></div><button className="cp-iconbtn" onClick={()=>setBookingOpen(false)} aria-label="Close booking options"><X size={17}/></button></div><p>Preview local availability to share with {current.name}. No booking is created or sent.</p><div className="cp-slot-list">{["Tuesday · 5:30 PM","Wednesday · 4:45 PM","Saturday · 10:00 AM"].map(slot=><button key={slot} className={bookingSlot===slot?"selected":""} onClick={()=>setBookingSlot(slot)}><CalendarDays size={15}/>{slot}{bookingSlot===slot&&<Check size={15}/>}</button>)}</div><div className="cp-modal-actions"><button className="cp-text-btn" onClick={()=>setBookingOpen(false)}>Cancel</button><button className="cp-primary" disabled={!bookingSlot} onClick={()=>{setBookingConfirmed(true);setBookingOpen(false);setNotice(`Demo booking option selected: ${bookingSlot}. Nothing was sent.`)}}>Confirm option</button></div></section></div>}
      {deliveryDetails&&<div className="cp-modal-shade" onMouseDown={e=>{if(e.target===e.currentTarget)setDeliveryDetails(false)}}><section className="cp-modal" role="dialog" aria-modal="true" aria-labelledby="cp-status-title"><div className="cp-modal-head"><div><div className="cp-eyebrow">LOCAL FIXTURE · NOT PROVIDER EVIDENCE</div><h2 id="cp-status-title">Delivery status: unknown</h2></div><button className="cp-iconbtn" onClick={()=>setDeliveryDetails(false)} aria-label="Close delivery status"><X size={17}/></button></div><p>This sample has no delivery receipt to inspect. It does not indicate a real message was sent or received.</p><div className="cp-evidence"><div><span>Demo send request</span><b>Recorded in this local preview</b></div><div><span>Delivery receipt</span><b>Not available in this example</b></div><div><span>Safe next step</span><b>Check with the contact before any retry</b></div></div><div className="cp-modal-actions"><button className="cp-primary" onClick={()=>setDeliveryDetails(false)}>Done</button></div></section></div>}
      {notice&&<div className="cp-toast" role="status"><Check size={15}/>{notice}<button onClick={()=>setNotice("")} aria-label="Dismiss"><X size={14}/></button></div>}
    </div>
  </main>;
}

function SettingsView({panel,tab,setTab,connected,setConnected,setupStep,setSetupStep,testStarted,setTestStarted,setPanel,setNotice,emailConnected,setEmailConnected,emailConnectStep,setEmailConnectStep}:{panel:"settings"|"test";tab:"channels"|"test";setTab:(v:"channels"|"test")=>void;connected:boolean;setConnected:(v:boolean)=>void;setupStep:number;setSetupStep:(n:number)=>void;testStarted:boolean;setTestStarted:(v:boolean)=>void;setPanel:(v:"inbox"|"settings"|"test")=>void;setNotice:(s:string)=>void;emailConnected:boolean;setEmailConnected:(v:boolean)=>void;emailConnectStep:number;setEmailConnectStep:(n:number)=>void}) {
  return <div className="cp-settings">
    <aside className="cp-settings-nav"><div className="cp-settings-nav-title">LOCATION SETTINGS</div><button className={tab==="channels"?"active":""} onClick={()=>{setTab("channels");setPanel("settings")}}><MessageCircle size={16}/> Channels</button><button className={tab==="test"?"active":""} onClick={()=>{setTab("test");setPanel("test")}}><ShieldCheck size={16}/> Test connection</button><div className="cp-settings-note">Settings apply to<br/><b>Frisco Academy</b></div></aside>
    <section className="cp-settings-content">
      {tab==="channels"?<><div className="cp-eyebrow">CHANNELS · FRISCO ACADEMY</div><h2>Connect the channels you use</h2><p className="cp-settings-intro">Your team can reply from one shared inbox. Setup stays here — conversations stay simple.</p>
        <div className="cp-channel-card"><div className="cp-channel-icon sms"><MessageCircle size={19}/></div><div className="cp-channel-copy"><h3>Text messaging <span className={connected?"cp-status connected":"cp-status"}>{connected?"Demo connected":"Not connected"}</span></h3><p>Connect a location-owned number for team conversations.</p>{connected&&<div className="cp-connected-line"><Check size={14}/> Demo number · (555) 010-0106 <span>Saved in this preview</span></div>}</div><button className="cp-outline" onClick={()=>connected?setNotice("Demo connection saved for this preview only."):setSetupStep(setupStep===0?1:setupStep===1?2:setupStep===2?3:1)}> {connected?"Review connection":setupStep?"Continue setup":"Set up SMS"} <ArrowUpRight size={14}/></button></div>
        {setupStep>0&&!connected&&<div className="cp-setup-flow"><div className="cp-steps"><span className="done">1 <b>Choose account</b></span><i/><span className={setupStep>=2?"done":"current"}>2 <b>Choose number</b></span><i/><span className={setupStep>=3?"current":""}>3 <b>Review routing</b></span></div>
          {setupStep===1&&<><h3>Choose a messaging account</h3><p>Select the location-owned account for this demo walkthrough.</p><button className="cp-choice selected" onClick={()=>setSetupStep(2)}><span className="cp-choice-check"><Check size={13}/></span><span><b>Frisco Academy · Demo account</b><small>Sample account · no provider connection</small></span><ArrowUpRight size={14}/></button></>}
          {setupStep===2&&<><h3>Choose a number</h3><p>Choose the sample number to review. No real number is connected.</p><button className="cp-choice selected" onClick={()=>setSetupStep(3)}><span className="cp-choice-check"><Check size={13}/></span><span><b>(555) 010-0106 · Demo number</b><small>Frisco Academy · sample SMS channel</small></span><ArrowUpRight size={14}/></button></>}
          {setupStep===3&&<><h3>Review number routing</h3><p>Sample routing only. Review this number’s current and proposed destination before confirming.</p><div className="cp-route-review"><span>Sample current destination · selected number</span><b>Frisco Academy · existing messaging workflow</b><span>Proposed destination</span><b>Frisco Academy · Clubhouse shared inbox</b><small>In the eventual app, confirmation changes only this selected number. This prototype makes no real routing or provider changes.</small></div><div className="cp-setup-buttons"><button className="cp-text-btn" onClick={()=>setSetupStep(2)}>Back</button><button className="cp-primary" onClick={()=>{setConnected(true);setSetupStep(0);setNotice("Demo connection shown. No real routing changes were made.")}}>Confirm demo setup</button></div></>}
        </div>}
        <div className="cp-channel-card email-card"><div className="cp-channel-icon email"><Mail size={19}/></div><div className="cp-channel-copy"><h3>Email <span className={emailConnected?"cp-status connected":"cp-status"}>{emailConnected?"Demo connected":"Not connected"}</span></h3><p>Review a Gmail-style demo connection. No Google sign-in, OAuth, or credentials.</p>{emailConnected&&<div className="cp-connected-line"><Check size={14}/> Frisco Academy demo sender <span>Saved in this preview</span></div>}</div><button className="cp-outline" onClick={()=>setEmailConnectStep(emailConnectStep?0:1)}>{emailConnectStep?"Close":emailConnected?"Review":"Connect Gmail demo"} <ArrowUpRight size={14}/></button></div>
        {emailConnectStep>0&&<div className="cp-setup-flow"><h3>{emailConnected?"Review demo email connection":"Connect demo email"}</h3><p>This preview uses a sample sender only. It will not open Google or connect an account.</p><div className="cp-choice selected"><span className="cp-choice-check"><Check size={13}/></span><span><b>Frisco Academy · Demo sender</b><small>replies@frisco.example.test · synthetic address</small></span></div><div className="cp-setup-buttons"><button className="cp-text-btn" onClick={()=>setEmailConnectStep(0)}>Cancel</button><button className="cp-primary" onClick={()=>{setEmailConnected(true);setEmailConnectStep(0);setNotice("Demo email sender connected in this preview only.")}}>{emailConnected?"Done":"Connect demo sender"}</button></div></div>}
        <div className="cp-advanced"><details><summary>Advanced diagnostics <ChevronDown size={15}/></summary><div><b>Routing review</b><span>This prototype makes no provider or routing changes.</span><b>Connection mode</b><span>Local UI demonstration · no provider calls are made.</span></div></details></div>
      </>:<><div className="cp-eyebrow">SAFE REHEARSAL · LOCAL DEMO</div><h2>Test your connection</h2><p className="cp-settings-intro">Run a staff-only rehearsal with approved synthetic contacts. No family or athlete data is used.</p>
        <div className="cp-test-banner"><ShieldCheck size={19}/><div><strong>Approved staff-test contacts</strong><span>Alex Morgan · (555) 010-0108 <b>·</b> Synthetic, no guardian forms</span></div><span className="cp-approved">APPROVED</span></div>
        <button className="cp-primary cp-start-test" onClick={()=>setTestStarted(true)}>{testStarted?<><Check size={15}/> Rehearsal complete</>:<><Send size={15}/> Start rehearsal</>}</button>
        {testStarted&&<div className="cp-checks"><h3>Rehearsal results <span>SIMULATED</span></h3>{["Location channel selected","Approved staff contact selected","Message delivery simulated","Existing routing unchanged"].map((x,i)=><div key={x}><Check size={15}/><span>{x}</span><b>{i===2?"Demo only":"Passed"}</b></div>)}</div>}
        <div className="cp-test-actions"><button className="cp-outline" onClick={()=>setNotice("Test details are local sample results only.")}>Inspect check results <ArrowUpRight size={14}/></button><button className="cp-text-btn" onClick={()=>{setPanel("inbox");setTab("channels")}}>Return to inbox</button></div>
        <div className="cp-advanced"><details><summary>Advanced diagnostics <ChevronDown size={15}/></summary><div><b>Provider handshake</b><span>Not run. This prototype never contacts a provider.</span><b>Webhook delivery</b><span>Not tested · no real SMS, email, or call is sent.</span></div></details></div>
      </>}
    </section>
  </div>;
}
