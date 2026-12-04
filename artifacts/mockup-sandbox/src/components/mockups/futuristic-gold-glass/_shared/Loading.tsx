import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, RotateCcw } from 'lucide-react';

export function Bone({ width = '100%', height = 12 }: { width?: string; height?: number }) {
  return <div className="gg-bone" style={{ width, height }} />;
}
export function Loader() {
  return <div className="gg-loader" role="status" aria-label="Loading clubhouse, synchronizing your workspace"><span className="gg-orbit" aria-hidden="true" /><svg viewBox="0 0 48 48" className="gg-ball" aria-hidden="true"><circle cx="24" cy="24" r="20" /><path d="M13 8.5c5 4.5 7.5 9.6 7.5 15.5S18 35 13 39.5M35 8.5c-5 4.5-7.5 9.6-7.5 15.5S30 35 35 39.5" /></svg><span className="gg-loader-coordinate" aria-hidden="true">IH / 01<br />IN SYNC</span><small>Finding your rhythm</small></div>;
}
export function Skeleton() {
  return <div aria-busy="true" aria-label="Loading destination"><div className="gg-loading-head"><span>PREPARING YOUR WORKSPACE</span><small>Context preserved / Local demo</small></div><Bone width="46%" height={36} /><Bone width="63%" /><div className="gg-skeleton-grid">{[0, 1, 2, 3, 4, 5, 6, 7].map(number => <div className="gg-glass" key={number}><Bone width="65%" /><Bone width="45%" height={32} /><Bone width="80%" /></div>)}</div><div className="gg-glass gg-panel"><Loader /><div className="gg-loading-stages"><b>01 / Context</b><span>02 / Prepare</span><span>03 / Ready</span></div>{[0, 1, 2].map(number => <Bone key={number} height={28} />)}</div></div>;
}
export function LoadingJourney() {
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const play = () => { setState('loading'); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setState('ready'), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 100 : 1600); };
  return <section className="gg-glass gg-panel" style={{ marginBottom: 18 }}>
    <div className="gg-panelhead"><div><p className="gg-eyebrow">THE CONTINUITY PROTOCOL</p><h2>Fast feels better when you stay oriented.</h2></div><button className="gg-btn" onClick={play}><RotateCcw size={12} />Replay loading</button></div>
    <div className="gg-state-sequence"><b>01 / Locate</b><ArrowRight size={11} /><span>02 / Resolve</span><ArrowRight size={11} /><span>03 / Arrive</span><small style={{ marginLeft: 'auto' }}>Stable navigation. Progressive content.</small></div>
    {state === 'loading' ? <div style={{ position: 'relative' }}><div className="gg-progress" style={{ position: 'absolute' }}><span /></div><Skeleton /></div> : state === 'error' ? <div className="gg-empty" role="alert"><AlertTriangle size={25} /><h2>Your place is safe.</h2><p>Simulated connection interruption. No changes were lost.</p><button className="gg-btn" style={{ marginTop: 15 }} onClick={play}><RotateCcw size={12} />Retry demo</button></div> : <div className="gg-replay gg-transition" role="status"><CheckCircle2 size={22} className="gg-positive" /><div><b>Workspace ready.</b><p className="gg-meta">Page entry, skeleton scan and baseball orbit share one rhythm.</p></div><button className="gg-link" style={{ marginLeft: 'auto', paddingTop: 0 }} onClick={() => setState('error')}>Simulate interruption</button></div>}
  </section>;
}
