import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CornerDownLeft, LayoutDashboard, Search, Sparkles, X } from 'lucide-react';
import { initials, navigation, type Member } from './data';

type Props = { members: Member[]; close: () => void; jump: (label: string, section?: string) => void; openMember: (member: Member) => void };
export function CommandSurface({ members, close, jump, openMember }: Props) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { const previous = document.activeElement; input.current?.focus(); return () => { if (previous instanceof HTMLElement) previous.focus(); }; }, []);
  useEffect(() => { panel.current?.querySelector(`#au-result-${index}`)?.scrollIntoView({ block: 'nearest' }); }, [index]);
  const memberResults = query ? members.filter(m => `${m.name} ${m.parent}`.toLowerCase().includes(query.toLowerCase())).slice(0, 4) : [members[1], members[2]];
  const pageResults = query ? navigation.flatMap(g => g.pages.map(label => ({ label, section: g.section }))).filter(p => `${p.section} ${p.label}`.toLowerCase().includes(query.toLowerCase())).slice(0, 7) : [{ label: 'Dashboard', section: 'Home' }, { label: 'Member Directory', section: 'Members' }, { label: 'Session Schedule', section: 'Operations' }];
  const results = [...memberResults.map(member => ({ kind: 'member' as const, label: member.name, sub: `${member.age} · ${member.program} · ${member.parent}`, member })), ...pageResults.map(p => ({ kind: 'page' as const, label: p.label, sub: `${p.section} / ${p.label}`, section: p.section }))];
  const ask = (question: string) => {
    setQuery(question);
    setAnswer(/forecast|revenue|month|cash/i.test(question) ? 'Package MRR is $70,560. A 2% baseline gives a $71,971 next-month forecast. Four active at-risk members represent $1,130 in exposure; the conservative net is $69,430. These are separate scenarios—not promised revenue.' : /risk|attention|priorit|today/i.test(question) ? 'Start with Marcus Williams: 28 days without a session and an overdue charge. Then call Tyler Johnson, who has not trained in 23 days. Together they represent $730 in monthly revenue. Review Ethan Brooks and Noah Patel next.' : 'I can help you review retention priorities, explain the revenue forecast, or jump to any workspace. In this demo, answers use a fixed snapshot. Try “Who needs attention?” or search a member or parent by name.');
  };
  const choose = (i: number) => { const result = results[i]; if (!result) return; if (result.kind === 'member') openMember(result.member); else jump(result.label, result.section); };
  return <div className="au-overlay" onClick={close}><div ref={panel} className="au-palette" role="dialog" aria-modal="true" aria-label="Aurora ask or jump command surface" onClick={e => e.stopPropagation()} onKeyDown={e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.target === input.current && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setIndex(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(results.length, 1)); }
    if (e.target === input.current && e.key === 'Enter') { e.preventDefault(); if (!results.length || /^(who|why|how|what|summarize|explain)\b/i.test(query)) ask(query); else choose(index); }
    if (e.key === 'Tab') { const elements = panel.current?.querySelectorAll<HTMLElement>('input,button'); if (!elements?.length) return; const first = elements[0], last = elements[elements.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
  }}>
    <div className="au-command-mast"><span className="au-intelligence-mark"><Sparkles size={20} /></span><div><strong>Your clubhouse, connected.</strong><small>Ask a question. Find a person. Go anywhere.</small></div><span className="au-kbd">AURORA / DEMO</span></div>
    <div className="au-command-input"><Search size={18} /><input ref={input} aria-label="Ask a question or search pages and members" placeholder="Ask or jump to anything…" value={query} onChange={e => { setQuery(e.target.value); setIndex(0); setAnswer(''); }} role="combobox" aria-expanded="true" aria-controls="aurora-command-results" aria-activedescendant={results[index] ? `au-result-${index}` : undefined} /><button className="au-kbd" onClick={close} aria-label="Close command surface"><X size={12} /></button></div>
    <div className="au-command-chips"><button onClick={() => ask('Who needs attention today?')}>Who needs attention?</button><button onClick={() => ask('Explain next month’s forecast')}>Explain the forecast</button><button onClick={() => { setQuery(''); setAnswer(''); setIndex(0); input.current?.focus(); }}>Recent destinations</button></div>
    {answer && <div className="au-assistant-answer" role="status"><strong className="gold"><Sparkles size={12} style={{ display: 'inline', marginRight: 7 }} />A useful starting point.</strong><p>{answer}</p><button className="au-btn" onClick={() => jump(/forecast|month/i.test(query) ? 'Dashboard' : 'Retention Follow-up', /forecast|month/i.test(query) ? 'Home' : 'Members')}>Review the source<ArrowRight size={12} /></button><small>Canned response · Demo snapshot · No AI service or automatic actions</small></div>}
    <div className="au-command-results" id="aurora-command-results" role="listbox" aria-label="Search results">
      {!results.length && !answer ? <div className="au-empty"><Sparkles size={24} /><h3>Ask Aurora about your clubhouse.</h3><p>No matching people or pages. Press Enter for a demo answer.</p><button className="au-btn" onClick={() => ask(query)}>Ask this question<CornerDownLeft size={12} /></button></div> : results.map((result, i) => <div key={`${result.kind}-${result.sub}`}>
        {(i === 0 || results[i - 1].kind !== result.kind) && <div className="au-command-label">{result.kind === 'member' ? query ? 'Members & families' : 'Recently viewed · demo history' : query ? 'Workspace destinations' : 'Quick jumps'}</div>}
        <button id={`au-result-${i}`} role="option" aria-selected={index === i} className={`au-command-item ${index === i ? 'active' : ''}`} onMouseEnter={() => setIndex(i)} onClick={() => choose(i)}>{result.kind === 'member' ? <span className="au-avatar">{initials(result.label)}</span> : <LayoutDashboard size={20} className="gold" />}<div><strong>{result.label}</strong><small>{result.sub}</small></div><ArrowRight size={14} /></button>
      </div>)}
    </div>
    <div className="au-command-footer"><span><kbd className="au-kbd">↑ ↓</kbd> Navigate</span><span><kbd className="au-kbd">↵</kbd> Open / ask</span><span><kbd className="au-kbd">ESC</kbd> Back to your workspace</span></div>
  </div></div>;
}
