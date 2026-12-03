"use client";
import { useState } from 'react';
import '@/components/crm/crm.css';
export default function StagingLogin() {
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  return <main className="clubhouse-crm" style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:24}}>
    <section className="crm-section" style={{width:'100%',maxWidth:440}}>
      <span className="crm-eyebrow">Infinite Hitting · Clubhouse</span><h1>Staff staging sign-in</h1>
      <p>Isolated synthetic records only. These accounts do not grant access to customer data or live messaging.</p>
      <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{
        const r=await fetch('/api/crm/staging-auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
        const b=await r.json();if(!r.ok)throw new Error(b.error||'Sign-in failed');
        const requested=new URLSearchParams(window.location.search).get('view');
        const view=['overview','inbox','contacts','pipeline','calendars','workflows','journeys','audiences','reports','recovery','rollout','settings'].includes(requested||'')?requested:null;
        window.location.assign(`/crm-staging${view?`?view=${encodeURIComponent(view)}`:''}`);
      }catch(f){setError(f instanceof Error?f.message:'Sign-in failed');}finally{setBusy(false);}}}>
        <label style={{display:'block',marginTop:16}}>Staff email<input style={{display:'block',width:'100%',minHeight:44,color:'#FAF6E8',background:'#0F0E0E',border:'1px solid #666',padding:10}} type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <label style={{display:'block',marginTop:16}}>Password<input style={{display:'block',width:'100%',minHeight:44,color:'#FAF6E8',background:'#0F0E0E',border:'1px solid #666',padding:10}} type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
        {error&&<p role="alert" className="crm-error">{error}</p>}
        <button style={{marginTop:20,width:'100%'}} className="crm-btn gold" disabled={busy}>{busy?'Signing in…':'Sign in'}</button>
      </form>
      <p className="crm-label" style={{marginTop:20}}>Use the private staging access record in the workspace. Never use a real customer password here.</p>
    </section>
  </main>;
}
