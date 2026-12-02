import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, CornerDownLeft, LayoutDashboard, Search, ShieldCheck, Sparkles, X } from 'lucide-react';
import { destinations, initials, type Member } from './data';

type Props = { members: Member[]; onClose: () => void; onJump: (label: string, section: string, member?: Member) => void };
const prompts = ['What needs my attention?', 'Explain my revenue', 'Tell me about Tyler'];
const answers = [
  { title: 'Three priorities. One clear next step.', text: <><strong>3 failed payments</strong> total <strong>$1,240 past due</strong>. Start with payment follow-up. Then reconnect with Tyler Johnson, who has not trained in 23 days. The four highlighted members represent <strong>$1,130</strong> in monthly revenue exposure.</>, link: 'Payment Follow-up', section: 'Members', source: 'Dashboard payment health · Four highlighted member records' },
  { title: 'Collected is not the same as recurring.', text: <>You have collected <strong>$75,800</strong> this month. Package MRR is <strong>$70,560</strong>, while the headline revenue KPI is <strong>$80,400</strong>. A +2% baseline forecasts <strong>$71,971</strong>. Excluding <strong>$1,130</strong> at risk gives a separate conservative net of <strong>$69,430</strong>.</>, link: 'Revenue Reports', section: 'Reports', source: 'Financial Overview · Package snapshot · Independent demo scenarios' },
  { title: 'A familiar name. A timely conversation.', text: <><strong>Tyler Johnson · 14U</strong> is on Team Training at <strong>$450/month</strong>. His last session was <strong>23 days ago</strong>; engagement is 60/100. Brad Johnson is his parent contact. The supplied coaching note recommends a call within 48 hours.</>, link: 'Tyler Johnson', section: 'Members', source: 'Tyler Johnson · Supplied membership and coaching note' },
];

export function AskJump({ members, onClose, onJump }: Props) {
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<number | null>(0);
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const pages = Object.entries(destinations).flatMap(([section, labels]) => labels.map(label => ({ label, section, member: undefined as Member | undefined })));
  const athletes = members.map(member => ({ label: member.name, section: 'Members', member }));
  const results = query ? [...athletes, ...pages].filter(item => `${item.label} ${item.section} ${item.member?.parent ?? ''}`.toLowerCase().includes(query.toLowerCase())).slice(0, 7) : [pages[0], pages.find(item => item.label === 'Member Directory')!, { label: 'Tyler Johnson', section: 'Members', member: members[1] }];
  const response = answer === null ? null : answers[answer];
  const ask = (index: number) => { setAnswer(index); setQuery(''); setActive(0); input.current?.focus(); };
  return <div className="gg-overlay gg-command-overlay" onClick={onClose}><div className="gg-palette gg-command" ref={dialog} role="dialog" aria-modal="true" aria-label="Ask or jump in your clubhouse" onClick={event => event.stopPropagation()} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    if (event.key === 'Tab') {
      const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input') ?? []);
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}>
    <div className="gg-command-signal"><i /><span>Clubhouse intelligence</span><span>Canned answers / Local demo</span></div>
    <div className="gg-palette-input"><Sparkles size={21} strokeWidth={1.4} /><input ref={input} value={query} aria-label="Ask a question or find a destination" placeholder="Ask a question. Find your next move." aria-controls="gg-jump-results" aria-activedescendant={results.length ? `gg-jump-${active}` : undefined} onChange={event => { setQuery(event.target.value); setAnswer(null); setActive(0); }} onKeyDown={event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + Math.max(1, results.length)) % Math.max(1, results.length)); }
      if (event.key === 'Enter') { event.preventDefault(); if (results[active]) { const result = results[active]; onJump(result.label, result.section, result.member); } else { const text = query.toLowerCase(); ask(text.includes('tyler') ? 2 : /revenue|money|forecast|collect/.test(text) ? 1 : 0); } }
    }} /><button className="gg-iconbutton" aria-label="Close ask or jump" onClick={onClose}><X size={17} /></button><kbd>ESC</kbd></div>
    <div className="gg-command-chips">{prompts.map((prompt, index) => <button key={prompt} aria-pressed={answer === index} onClick={() => ask(index)}>{prompt}</button>)}</div>
    {response && <article className="gg-answer" aria-live="polite"><p className="gg-eyebrow"><Sparkles size={10} style={{ display: 'inline', marginRight: 6 }} />A brief for the owner</p><h2>{response.title}</h2><p>{response.text}</p><button className="gg-link" onClick={() => onJump(response.link, response.section, answer === 2 ? members.find(member => member.name === 'Tyler Johnson') : undefined)}>Review {answer === 2 ? 'Tyler’s profile' : response.link.toLowerCase()}<ArrowRight size={12} /></button><div className="gg-answer-source"><ShieldCheck size={12} /><span>Source: {response.source}. Not a live AI response.</span></div></article>}
    <div className="gg-palette-label">{query ? 'Matching members & destinations' : 'Quick destinations'}</div>
    <div role="listbox" id="gg-jump-results" aria-label="Jump results">{results.map((result, index) => <button key={`${result.section}-${result.label}`} className={`gg-result ${index === active ? 'is-active' : ''}`} id={`gg-jump-${index}`} role="option" aria-selected={index === active} onMouseEnter={() => setActive(index)} onClick={() => onJump(result.label, result.section, result.member)}>{result.member ? <span className="gg-avatar">{initials(result.label)}</span> : <LayoutDashboard size={17} />}<span><strong>{result.label}</strong><small>{result.member ? `${result.member.age} · ${result.member.program}` : result.section}</small></span><ArrowUpRight size={13} /></button>)}</div>
    {!results.length && <div className="gg-empty"><Search size={22} /><h2>Not a destination? Ask instead.</h2><p>Press Enter for a local demo brief, or try a member name.</p><button className="gg-link" onClick={() => ask(/revenue|forecast|collect|money/i.test(query) ? 1 : /tyler/i.test(query) ? 2 : 0)}>Show demo answer<ArrowRight size={12} /></button></div>}
    <div className="gg-palette-footer"><span><kbd>↑ ↓</kbd> to explore</span><span><CornerDownLeft size={10} style={{ display: 'inline' }} /> to jump</span><span>No live AI. No actions taken.</span></div>
  </div></div>;
}
