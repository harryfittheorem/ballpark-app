'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CornerDownLeft, History, LayoutDashboard, LayoutGrid, MessageCircleQuestion, Search, Sparkles, X, Zap } from 'lucide-react';
import { fuzzyScore, rankByQuery } from './commandSearch';
import {readRecentPages,recordRecentPage} from './commandSearch';
import dynamic from 'next/dynamic';
const AssistantThread = dynamic(()=>import('./AssistantThread').then(m=>m.AssistantThread), {ssr:false,loading:()=> <p role="status">Loading…</p>});

import { useAssistantTasks, type PaletteMode } from './useAssistantTasks';

export interface JumpDestination { label: string; href: string; section: string }
export interface FeatureDestination extends JumpDestination { group?: string; staging?: boolean }
type MemberHit = { label: string; href: string; section: string; detail: string; member: true };
type PageHit = JumpDestination & { detail: string; member?: false; kind?: 'recent' | 'action' | 'page' | 'ask' | 'task' };
type Hit = MemberHit | PageHit;
type FamilyRecipient = { familyId: string; parentName: string; kids: { kidId: string; kidName: string }[] };

interface Guide { prompt: string; title: string; text: string; links: { label: string; note?: string }[] }

const ASK_HREF = '#ask';
/** Unsent text survives a trip to the sign-in page, for the same person in the same tab only. */
const DRAFT = 'ask-draft';
function saveDraft(key: string, text: string) {
  try { if (text) window.sessionStorage.setItem(DRAFT, JSON.stringify({ key, text })); else window.sessionStorage.removeItem(DRAFT); } catch { /* storage unavailable */ }
}
function takeDraft(key: string): string {
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(DRAFT) ?? 'null') as { key?: string; text?: string } | null;
    window.sessionStorage.removeItem(DRAFT);
    return draft?.key === key && typeof draft.text === 'string' ? draft.text : '';
  } catch { return ''; }
}
/** Questions and requests go to the assistant first; short terms stay page/member search first. */
const QUESTION_LIKE = /\?\s*$|^(who|what|whats|what's|how|when|where|why|which|show|list|tell|give|can|could|should|do|does|did|is|are|was|were|any|cancel|email|send|pause|message|summari[sz]e|compare|explain|help)\b/i;

/** Guided questions point to existing pages. They never invent figures or take actions. */
function guidesFor(role: 'owner' | 'admin' | 'coach' | 'hq', paymentPausedCount: number): Guide[] {
  if (role === 'hq') return [];
  if (role === 'coach') return [
    { prompt: 'Where do I start today?', title: 'Start with your sessions and messages.', text: 'Your sessions and inbox show what needs a reply or check-in first.', links: [{ label: 'My Sessions' }, { label: 'Inbox' }] },
  ];
  const owner = role === 'owner';
  return [
    {
      prompt: 'What needs my attention?',
      title: 'Start with money, then people.',
      text: paymentPausedCount > 0
        ? `${paymentPausedCount} ${paymentPausedCount === 1 ? 'membership is' : 'memberships are'} paused for payment. Clear those first, then check members who have stopped training.`
        : 'No memberships are paused for payment right now. Check members who have stopped training, then today’s schedule.',
      links: owner
        ? [{ label: 'Payment Follow-up', note: paymentPausedCount > 0 ? `${paymentPausedCount} paused` : undefined }, { label: 'Retention Follow-up' }, { label: 'Today' }]
        : [{ label: 'Session Schedule' }, { label: 'Check-In' }],
    },
    {
      prompt: 'How is revenue doing?',
      title: 'Your revenue, in one place.',
      text: 'Revenue reports break down collected payments and trends. Memberships & Billing shows every active plan.',
      links: owner ? [{ label: 'Revenue Reports' }, { label: 'Memberships & Billing' }, { label: 'Dashboard' }] : [{ label: 'Membership Plans' }],
    },
    {
      prompt: 'Find a member',
      title: 'Type a player or parent name.',
      text: owner ? 'Results open the player’s profile directly.' : 'Open the member area to search players and families.',
      links: owner ? [{ label: 'Member Directory' }] : [{ label: 'Membership Plans' }],
    },
  ];
}

/** Starter questions for the assistant, until the team approves its own. */
function starterQuestions(role: 'owner' | 'admin' | 'coach' | 'hq'): string[] {
  if (role === 'hq') return ['Which locations have the highest MRR?', 'Which locations are not connected to Stripe?'];
  if (role === 'coach') return ['Who am I coaching today?'];
  if (role === 'admin') return ['What’s on the schedule today?'];
  return ['Who missed sessions recently?', 'Which payments have failed recently?'];
}

interface PaletteProps {
  open: boolean;
  onClose: () => void;
  role: 'owner' | 'admin' | 'coach' | 'hq';
  destinations: JumpDestination[];
  /** Shortcuts that open existing pages (e.g. "Open schedule"). */
  quickActions?: JumpDestination[];
  /** Recently opened pages, newest first; only those in `destinations` are shown. */
  recentHrefs?: string[];
  /** Full feature catalogue (the former "All features" list). */
  features: FeatureDestination[];
  paymentPausedCount: number;
  onNavigate: (href: string) => void;
}

export function AskOrJump(props: PaletteProps) {
  // Never reuse another session's previously rendered history or member results.
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key.includes('auth-token')) setEpoch(n => n + 1);
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  return props.open ? <Palette key={`${props.role}:${epoch}`} {...props} /> : null;
}

function Palette({ open, onClose, role, quickActions: shortcuts = [], paymentPausedCount, onNavigate }: PaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [guide, setGuide] = useState<number | null>(null);
  const [mode, setMode] = useState<PaletteMode>('jump');
  const [assistant, setAssistant] = useState<{ enabled:boolean;suggestions:string[];pages:FeatureDestination[];recentKey:string;effectiveRole:string;tenantWide:boolean;locations:{id:string;name:string}[];members:MemberHit[];role:string;network:boolean } | null>(null);
  const tasks = useAssistantTasks(mode);
  const { turns, notice, locked } = tasks.chat;
  const [fromHistory, setFromHistory] = useState(false);
  const [site,setSite]=useState('');
  const destinations=assistant?.pages??[];
  const features=destinations;
  const quickActions=shortcuts.filter(a=>destinations.some(p=>p.href===a.href));
  const recentHrefs=assistant?readRecentPages(assistant.recentKey):[];
  const [memberState, setMemberState] = useState<'idle' | 'loading' | 'error'>('idle');
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const drafted = useRef(false);
  const guides = useMemo(() => assistant?guidesFor(role,paymentPausedCount).filter(g=>assistant.tenantWide||g.prompt==='Find a member'||role==='coach'):[], [assistant,role,paymentPausedCount]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    const controller=new AbortController();
    const term=mode==='jump'?query.trim():'';
    setMemberState('loading');
    setAssistant(prev=>prev?{...prev,members:[]}:null);
    const load=()=>fetch(`/api/assistant?q=${encodeURIComponent(term)}`,{cache:'no-store',signal:controller.signal})
      .then(async r=>{if(!r.ok)throw Error();return r.json()})
      .then(data=>{if(controller.signal.aborted)return;
        if(data.role!==role){onClose();return}
        const path=window.location.pathname;
        if(!term&&data.pages.some((p:FeatureDestination)=>p.href===path))recordRecentPage(data.recentKey,path);
        if(!drafted.current){drafted.current=true;const draft=takeDraft(data.recentKey);if(draft)setQuery(current=>current||draft)}
        setAssistant(prev=>{if(prev&&prev.recentKey!==data.recentKey){queueMicrotask(onClose);return null}return data});setMemberState('idle')})
      .catch(()=>{if(!controller.signal.aborted){if(mode!=='ask')setAssistant(null);setMemberState('error')}});
    const timer=term?setTimeout(load,220):undefined; if(!term)void load();
    return ()=>{clearTimeout(timer);controller.abort()};
  },[mode==='jump'?query:'',role,mode]);

  const byLabel = (label: string) => destinations.find(item => item.label === label);
  const term = query.trim().toLowerCase();
  const direct = (text: string) => {
    const target = /^(?:open|go to|show me)\s+(.+?)\.?$/i.exec(text.trim())?.[1].toLowerCase();
    if (!target) return;
    const matches = destinations.filter(item => item.label.toLowerCase() === target ||
      item.href.split('?')[0].split('/').at(-1) === target);
    if (new Set(matches.map(item => item.href)).size === 1) return matches[0];
  };
  const results: Hit[] = useMemo(() => {
    const pages: PageHit[] = destinations.map(item => ({ ...item, detail: item.section }));
    const actions: PageHit[] = quickActions.map(item => ({ ...item, detail: `Quick action · ${item.section}`, kind: 'action' }));
    const conversations: PageHit[] = tasks.list.tasks.map(task => ({
      label: task.title, section: 'Tasks', kind: 'task', href: `#task:${task.id}`,
      detail: new Date(task.activity).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
    }));
    if (mode === 'history') return conversations;
    if (!term) {
      const recent: PageHit[] = recentHrefs
        .map(href => pages.find(page => page.href === href))
        .filter((page): page is PageHit => !!page)
        .slice(0, 4)
        .map(page => ({ ...page, detail: `Recent · ${page.section}`, kind: 'recent' }));
      if (recent.length || actions.length) return [...conversations, ...recent, ...actions.slice(0, 6)];
      const starters = ['Dashboard', 'Today', 'Member Directory', 'Session Schedule', 'Inbox', 'My Sessions'];
      const picks = starters.map(label => pages.find(page => page.label === label)).filter((page): page is PageHit => !!page);
      return [...conversations, ...(picks.length ? picks : pages).slice(0, 5)];
    }
    const destination = direct(term);
    if (destination) return [{...destination, detail:destination.section}];
    const memberHits=assistant?.members??[];
    const pageHits = rankByQuery([...pages, ...actions], term, page => ({ label: page.label, extra: `${page.section} ${page.href.replaceAll('-', ' ').replaceAll('/', ' ')}` }));
    const found = [...memberHits.slice(0, 6), ...pageHits.slice(0, 10)];
    if (!assistant?.enabled || !tasks.list.scope) return found;
    const ask: PageHit = { label: `Ask: “${query.trim()}”`, href: ASK_HREF, section: 'Assistant', detail: 'Answers from your live data · payments, refunds and cancellations ask first', kind: 'ask' };
    return QUESTION_LIKE.test(term) || !found.length ? [ask, ...found] : [...found, ask];
  }, [destinations, quickActions, recentHrefs, term, query, assistant, tasks.list, mode]);

  const featureHits = useMemo(() => features.filter(item =>
    fuzzyScore(term, `${item.label} ${item.section} ${item.group ?? ''} ${item.href.replaceAll('-', ' ')}`) > 0), [features, term]);
  const featureSections = useMemo(() => {
    const map = new Map<string, FeatureDestination[]>();
    for (const item of featureHits) map.set(item.section, [...(map.get(item.section) ?? []), item]);
    return Array.from(map.entries());
  }, [featureHits]);
  const list: { href: string }[] = mode === 'features' ? featureHits : mode === 'ask' ? [] : results;

  useEffect(() => { setActive(0); }, [term, mode, tasks.list]);
  useEffect(() => { if (open) document.getElementById(`gx-jump-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open]);

  if (!open) return null;
  // The tapped button goes away once the card is settled; keep keyboard focus inside the dialog.
  const decide = (id: string, decision: 'confirm' | 'decline') => void tasks.decide(id, decision).then(() =>
    requestAnimationFrame(() => { if (document.activeElement === document.body) input.current?.focus(); }));
  const go = (href: string) => { if(!assistant)return; if(destinations.some(p=>p.href===href))recordRecentPage(assistant.recentKey,href);onClose(); onNavigate(href); };
  const switchMode = (next: PaletteMode) => {
    if (next !== 'ask') tasks.clear();
    setMode(next); setQuery(''); setGuide(null); input.current?.focus();
  };
  const ask = (raw: string) => {
    const question = raw.trim();
    if (!question || !assistant?.enabled || !tasks.list.scope || locked) return;
    const destination = direct(question);
    if (destination) return go(destination.href);
    if (mode !== 'ask') { setFromHistory(false); setMode('ask'); setGuide(null); }
    input.current?.focus();
    saveDraft(assistant.recentKey, question);
    // The text leaves the box only once the server has it, and only if it was not edited meanwhile.
    void tasks.send(question, () => { saveDraft(assistant.recentKey, ''); setQuery(current => current.trim() === question ? '' : current); })
      .then(sent => { if (!sent) setQuery(current => current.trim() ? current : question.replace(/\n/g, '; ')); });
  };
  const choose = (href: string) => {
    if (href === ASK_HREF) ask(query);
    else if (href.startsWith('#task:')) {
      setFromHistory(mode === 'history');
      switchMode('ask'); void tasks.load(href.slice(6));
    } else go(href);
  };
  const noticeAction = notice?.code === 'task_unavailable' ? { label: 'See recent conversations', run: () => switchMode('history') }
    : notice?.code === 'access_changed' ? { label: 'Start a new conversation', run: () => { const text = query; switchMode('jump'); setQuery(text); } }
    : !locked && query.trim() && (notice?.code === 'chat_moved_on' || notice?.code === 'network_lost') ? { label: notice.code === 'chat_moved_on' ? 'Send' : 'Try again', run: () => ask(query) } : undefined;
  const current = guide === null ? null : guides[guide];

  return (
    <div className="gx-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={dialog}
        className="gx-command"
        role="dialog"
        aria-modal="true"
        aria-label="Ask or jump"
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
          if (event.key === 'Tab') {
            const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>('a[href], input:not(:disabled), select:not(:disabled), button:not(:disabled)') ?? []);
            const first = items[0], last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}
      >
        <div className="gx-command-signal"><i aria-hidden="true" /><span>Ask or jump · {assistant?.effectiveRole.replace('_',' ')} · {assistant?.network?'All Locations':assistant?.locations.map(l=>l.name).join(', ')}</span><span>Pages{assistant&&assistant.effectiveRole!=='instructor' ? ' · members' : ''} · {assistant?.enabled ? 'assistant' : 'guided questions'}</span></div>
        <div className="gx-command-input">
          <Sparkles size={20} strokeWidth={1.4} aria-hidden="true" />
          <input
            ref={input}
            value={query}
            maxLength={1000}
            readOnly={mode === 'history' || (mode === 'ask' && !assistant?.enabled)}
            role="combobox"
            aria-expanded="true"
            aria-controls="gx-jump-results"
            aria-activedescendant={list.length ? `gx-jump-${active}` : undefined}
            aria-label={mode === 'history' ? 'Recent conversations' : mode === 'features' ? 'Search features' : mode === 'ask' ? 'Ask a follow-up question' : role === 'owner' ? 'Search pages and members' : 'Search pages'}
            placeholder={mode === 'history' ? 'Recent conversations' : mode === 'ask' && !assistant?.enabled ? 'Conversation · read only' : mode === 'features' ? 'Search features or sections' : mode === 'ask' ? 'Ask a follow-up…' : role === 'owner' ? 'Ask a question, find a member, jump to a page' : 'Ask a question or jump to a page'}
            onChange={event => { setQuery(event.target.value); setGuide(null); }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const size = Math.max(1, list.length);
                setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + size) % size);
              }
              // Held keys and text-composition Enters would submit the same question twice.
              if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing)) { event.preventDefault(); return; }
              if (event.key === 'Enter' && mode === 'ask') { event.preventDefault(); ask(query); return; }
              if (event.key === 'Enter' && list[active]) { event.preventDefault(); choose(list[active].href); }
            }}
          />
          <button type="button" className="gx-iconbutton" aria-label="Close ask or jump" onClick={onClose}><X size={16} /></button>
        </div>

        {assistant?.network&&<select className="ui-input" aria-label="Open a location" value={site} onChange={e=>{setSite(e.target.value);if(e.target.value)go(`/hq/agents/location?location_id=${e.target.value}`)}}><option value="">Open location overview and schedule…</option>{assistant.locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select>}
        <div className="gx-command-modes" role="group" aria-label="Ask or jump mode">
          {mode !== 'jump'
            ? <button type="button" onClick={() => switchMode(mode === 'ask' && fromHistory ? 'history' : 'jump')}><ArrowLeft size={12} />{mode === 'ask' && fromHistory ? 'Back to conversations' : 'Back to search'}</button>
            : <button type="button" onClick={() => switchMode('features')}><LayoutGrid size={12} />All features<small>{features.length}</small></button>}
          {mode === 'history' && <>
            <button type="button" disabled={!tasks.page} onClick={() => tasks.setPage(tasks.page - 1)}>Previous</button>
            <button type="button" disabled={!tasks.list.more} onClick={() => tasks.setPage(tasks.page + 1)}>Next</button>
          </>}
          {(mode === 'ask' || mode === 'history') && <button type="button" onClick={() => switchMode('jump')}><X size={12} />New conversation</button>}
        </div>

        {mode === 'ask' ? (
          <>
            {tasks.chat.loading && <p className="gx-command-note" role="status">Loading conversation…</p>}
            <AssistantThread turns={turns} onNavigate={go} onReply={ask} onDecide={decide} deciding={tasks.deciding} notice={notice} noticeAction={noticeAction} readOnly={!assistant?.enabled || locked} />
          </>
        ) : mode === 'features' ? (
          <>
            <div className="gx-command-label">All features{term ? ` · ${featureHits.length} matching` : ` · ${features.length}`}</div>
            <div role="listbox" id="gx-jump-results" aria-label="All features" className="gx-command-results gx-feature-results">
              {(() => {
                let index = -1;
                return featureSections.map(([section, items]) => (
                  <div key={section} role="group" aria-label={section} className="gx-feature-section">
                    <p className="gx-feature-heading">{section}</p>
                    {items.map(item => {
                      index += 1;
                      const position = index;
                      return (
                        <button
                          key={`${item.section}:${item.label}:${item.href}`}
                          id={`gx-jump-${position}`}
                          type="button"
                          role="option"
                          aria-selected={position === active}
                          className={`gx-result ${position === active ? 'is-active' : ''}`}
                          onMouseEnter={() => setActive(position)}
                          onClick={() => go(item.href)}
                        >
                          <LayoutDashboard size={16} aria-hidden="true" />
                          <span><strong>{item.label}</strong><small>{item.section}{item.group ? ` · ${item.group}` : ''}</small></span>
                          <ArrowUpRight size={13} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                ));
              })()}
            </div>
            {!featureHits.length && <div className="gx-empty"><Search size={20} aria-hidden="true" /><p>No matching features.</p></div>}
          </>
        ) : (
          <>
          {!term && mode === 'jump' && (
            <div className="gx-command-chips" role="group" aria-label="Guided questions">
              {guides.map((item, index) => (
                <button key={item.prompt} type="button" aria-pressed={guide === index} onClick={() => { setGuide(index); if (item.prompt === 'Find a member' && role === 'owner') input.current?.focus(); }}>{item.prompt}</button>
              ))}
              {assistant?.enabled && tasks.list.scope && (assistant.suggestions.length ? assistant.suggestions : starterQuestions(role)).map(question => (
                <button key={`ask:${question}`} type="button" className="gx-ask-chip" onClick={() => ask(question)}><Sparkles size={10} aria-hidden="true" />{question}</button>
              ))}
            </div>
          )}

          {current && !term && (
            <article className="gx-answer" aria-live="polite">
              <p className="gx-eyebrow"><Sparkles size={10} aria-hidden="true" /> Guided answer</p>
              <h2>{current.title}</h2>
              <p>{current.text}</p>
              <div className="gx-answer-links">
                {current.links.map(link => {
                  const target = byLabel(link.label);
                  if (!target) return null;
                  return <button key={link.label} type="button" className="gx-answer-link" onClick={() => go(target.href)}>{link.label}{link.note && <small>{link.note}</small>}<ArrowUpRight size={12} aria-hidden="true" /></button>;
                })}
              </div>
            </article>
          )}

          <div className="gx-command-label">{mode === 'history' ? `All conversations · Page ${tasks.page + 1}` : term ? 'Matching results' : 'Jump to'}{role === 'owner' && term && memberState === 'loading' ? ' · loading members…' : ''}</div>
          <div role="listbox" id="gx-jump-results" aria-label="Results" className="gx-command-results">
            {!term && <>
              {mode === 'jump' && <div className="gx-task-heading"><p className="gx-feature-heading">Recent conversations</p>
                {!!tasks.list.tasks.length && <button type="button" onClick={() => { tasks.setPage(0); switchMode('history'); }}>See all</button>}
              </div>}
              {!tasks.list.tasks.length && <p className="gx-command-note" role="status">{tasks.list.notice ?? (tasks.list.scope ? 'No conversations yet. Ask a question to start.' : 'Loading conversations…')}
                {tasks.list.notice && !tasks.list.scope && <button type="button" onClick={tasks.reload}> Try again</button>}
              </p>}
            </>}
            {results.map((result, index) => {
              const kind = result.member ? 'member' : result.kind ?? 'page';
              const previous = index > 0 ? (results[index - 1].member ? 'member' : (results[index - 1] as PageHit).kind ?? 'page') : null;
              const heading = !term && kind !== previous && (kind === 'recent' || kind === 'action') ? (kind === 'recent' ? 'Recent pages' : 'Quick actions') : null;
              return (
              <div key={`${kind}:${result.section}:${result.label}:${result.href}`} role="presentation">
              {heading && <p className="gx-feature-heading" role="presentation">{heading}</p>}
              <button
                id={`gx-jump-${index}`}
                type="button"
                role="option"
                aria-selected={index === active}
                className={`gx-result ${kind === 'task' ? 'gx-task-row' : ''} ${index === active ? 'is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(result.href)}
              >
                {result.member
                  ? <span className="gx-avatar" aria-hidden="true">{result.label.split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase()}</span>
                  : kind === 'task' ? <MessageCircleQuestion size={16} aria-hidden="true" />
                  : kind === 'recent' ? <History size={16} aria-hidden="true" />
                  : kind === 'action' ? <Zap size={16} aria-hidden="true" />
                  : kind === 'ask' ? <Sparkles size={16} aria-hidden="true" />
                  : <LayoutDashboard size={16} aria-hidden="true" />}
                <span><strong>{result.label}</strong><small>{result.detail}</small></span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
              </div>
              );
            })}
          </div>
          {term && !results.length && (
            <div className="gx-empty"><Search size={20} aria-hidden="true" /><p>No pages{role === 'owner' ? ' or members' : ''} match “{query}”.</p></div>
          )}
          </>
        )}
        {role === 'owner' && memberState === 'error' && <p className="gx-command-note" role="status">Member search is unavailable right now. Reopen Ask or jump.</p>}
        <div className="gx-command-footer"><span><kbd>↑ ↓</kbd> move</span><span><CornerDownLeft size={10} aria-hidden="true" /> open</span><span><kbd>Esc</kbd> close</span><span className="gx-footer-note">Most changes run immediately. Payments, refunds and cancellations ask you first.</span></div>
      </div>
    </div>
  );
}
