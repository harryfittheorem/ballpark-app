"use client";
import { useState } from 'react';
import CRMSuitePanel from './CRMSuitePanel';
import type { CRMState } from '@/lib/crm/types';
export default function CorporateWorkspace({actorId,locations,preview=true,portal=false}:{actorId:string;locations:{id:string;name:string}[];preview?:boolean;portal?:boolean}) {
  const [location,setLocation]=useState(locations[0].id);
  const state:CRMState={location:{id:location,name:locations.find(l=>l.id===location)?.name||'Staging',timezone:'America/Chicago',sender:'Not connected',connection:'simulated',simulated:true},threads:[],slots:[],workflow:{version:1,enabled:false,delay_minutes:30,wording:'',authority:'draft',knowledge:'',history:[]}};
  return <main className={`clubhouse-crm${portal ? " crm-integrated crm-portal" : ""}`}><div className="crm-shell"><h1>Corporate template library</h1>
    <p>Explicit distribution grants only. Private conversations, reports and exports are not included.</p>
    <label>Granted location <select style={{minHeight:44}} value={location} onChange={e=>setLocation(e.target.value)}>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
    <CRMSuitePanel key={location} view="journeys" locationId={location} preview={preview} state={state} actorId={actorId} grantedLocations={locations} onOpenThread={()=>{}} onRefresh={()=>{}}/>
  </div></main>;
}
