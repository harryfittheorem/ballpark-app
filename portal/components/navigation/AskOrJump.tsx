'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CornerDownLeft, History, LayoutDashboard, LayoutGrid, Search, Sparkles, X, Zap } from 'lucide-react';
import { fuzzyScore, rankByQuery } from './commandSearch';
import { playerHref } from '@/lib/playerLinks';

export interface JumpDestination { label: string; href: string; section: string }
export interface FeatureDestination extends JumpDestination { group?: string; staging?: boolean }
type MemberHit = { label: string; href: string; section: string; detail: string; member: true };
type PageHit = JumpDestination & { detail: string; member?: false; kind?: 'recent' | 'action' | 'page' };
type Hit = MemberHit | PageHit;
type FamilyRecipient = { familyId: string; parentName: string; kids: { kidId: string; kidName: string }[] };

interface Guide { prompt: string; title: string; text: string; links: { label: string; note?: string }[] }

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

export function AskOrJump({ open, onClose, role, destinations, quickActions = [], recentHrefs = [], features, paymentPausedCount, onNavigate }: {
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
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [guide, setGuide] = useState<number | null>(null);
  const [mode, setMode] = useState<'jump' | 'features'>('jump');
  const [families, setFamilies] = useState<FamilyRecipient[] | null>(null);
  const [memberState, setMemberState] = useState<'idle' | 'loading' | 'error'>('idle');
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const guides = useMemo(() => guidesFor(role, paymentPausedCount), [role, paymentPausedCount]);

  useEffect(() => {
    if (!open) return;
    setQuery(''); setActive(0); setGuide(null); setMode('jump');
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Member search uses the existing owner family directory (tenant-scoped by the server).
  useEffect(() => {
    if (!open || role !== 'owner' || families || memberState !== 'idle') return;
    setMemberState('loading');
    fetch('/api/owner/families', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .then((data: FamilyRecipient[]) => { setFamilies(Array.isArray(data) ? data : []); setMemberState('idle'); })
      .catch(() => setMemberState('error'));
  }, [open, role, families, memberState]);

  const byLabel = (label: string) => destinations.find(item => item.label === label);
  const term = query.trim().toLowerCase();
  const results: Hit[] = useMemo(() => {
    const pages: PageHit[] = destinations.map(item => ({ ...item, detail: item.section }));
    const actions: PageHit[] = quickActions.map(item => ({ ...item, detail: `Quick action · ${item.section}`, kind: 'action' }));
    if (!term) {
      const recent: PageHit[] = recentHrefs
        .map(href => pages.find(page => page.href === href))
        .filter((page): page is PageHit => !!page)
        .slice(0, 4)
        .map(page => ({ ...page, detail: `Recent · ${page.section}`, kind: 'recent' }));
      if (recent.length || actions.length) return [...recent, ...actions.slice(0, 6)];
      const starters = ['Dashboard', 'Today', 'Member Directory', 'Session Schedule', 'Inbox', 'My Sessions'];
      const picks = starters.map(label => pages.find(page => page.label === label)).filter((page): page is PageHit => !!page);
      return (picks.length ? picks : pages).slice(0, 5);
    }
    const memberHits: MemberHit[] = [];
    for (const family of families ?? []) {
      for (const kid of family.kids) {
        if (!`${kid.kidName} ${family.parentName}`.toLowerCase().includes(term)) continue;
        const href = playerHref({ kidId: kid.kidId });
        if (href) memberHits.push({ label: kid.kidName, href, section: 'Members', detail: family.parentName ? `Parent · ${family.parentName}` : 'Player profile', member: true });
      }
    }
    const pageHits = rankByQuery([...pages, ...actions], term, page => ({ label: page.label, extra: `${page.section} ${page.href.replaceAll('-', ' ').replaceAll('/', ' ')}` }));
    return [...memberHits.slice(0, 6), ...pageHits.slice(0, 10)];
  }, [destinations, quickActions, recentHrefs, families, term]);

  const featureHits = useMemo(() => features.filter(item =>
    fuzzyScore(term, `${item.label} ${item.section} ${item.group ?? ''} ${item.href.replaceAll('-', ' ')}`) > 0), [features, term]);
  const featureSections = useMemo(() => {
    const map = new Map<string, FeatureDestination[]>();
    for (const item of featureHits) map.set(item.section, [...(map.get(item.section) ?? []), item]);
    return Array.from(map.entries());
  }, [featureHits]);
  const list: { href: string }[] = mode === 'features' ? featureHits : results;

  useEffect(() => { setActive(0); }, [term, mode]);
  useEffect(() => { if (open) document.getElementById(`gx-jump-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open]);

  if (!open) return null;
  const go = (href: string) => { onClose(); onNavigate(href); };
  const switchMode = (next: 'jump' | 'features') => { setMode(next); setGuide(null); input.current?.focus(); };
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
            const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>('input, button:not(:disabled)') ?? []);
            const first = items[0], last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}
      >
        <div className="gx-command-signal"><i aria-hidden="true" /><span>Clubhouse · Ask or jump</span><span>Pages{role === 'owner' ? ' · members' : ''} · guided questions</span></div>
        <div className="gx-command-input">
          <Sparkles size={20} strokeWidth={1.4} aria-hidden="true" />
          <input
            ref={input}
            value={query}
            role="combobox"
            aria-expanded="true"
            aria-controls="gx-jump-results"
            aria-activedescendant={list.length ? `gx-jump-${active}` : undefined}
            aria-label={mode === 'features' ? 'Search features' : role === 'owner' ? 'Search pages and members' : 'Search pages'}
            placeholder={mode === 'features' ? 'Search features or sections' : role === 'owner' ? 'Ask a question, find a member, jump to a page' : 'Ask a question or jump to a page'}
            onChange={event => { setQuery(event.target.value); setGuide(null); }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const size = Math.max(1, list.length);
                setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + size) % size);
              }
              if (event.key === 'Enter' && list[active]) { event.preventDefault(); go(list[active].href); }
            }}
          />
          <button type="button" className="gx-iconbutton" aria-label="Close ask or jump" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="gx-command-modes" role="group" aria-label="Ask or jump mode">
          {mode === 'features'
            ? <button type="button" onClick={() => switchMode('jump')}><ArrowLeft size={12} aria-hidden="true" />Back to Ask or jump</button>
            : <button type="button" onClick={() => switchMode('features')}><LayoutGrid size={12} aria-hidden="true" />All features<small>{features.length}</small></button>}
        </div>

        {mode === 'features' ? (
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
                          {item.staging ? <span className="gx-feature-staging">Staging · separate login</span> : <ArrowUpRight size={13} aria-hidden="true" />}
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
          {!term && (
            <div className="gx-command-chips" role="group" aria-label="Guided questions">
              {guides.map((item, index) => (
                <button key={item.prompt} type="button" aria-pressed={guide === index} onClick={() => { setGuide(index); if (item.prompt === 'Find a member' && role === 'owner') input.current?.focus(); }}>{item.prompt}</button>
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

          <div className="gx-command-label">{term ? 'Matching results' : 'Jump to'}{role === 'owner' && term && memberState === 'loading' ? ' · loading members…' : ''}</div>
          <div role="listbox" id="gx-jump-results" aria-label="Results" className="gx-command-results">
            {results.map((result, index) => {
              const kind = result.member ? 'member' : result.kind ?? 'page';
              const previous = index > 0 ? (results[index - 1].member ? 'member' : (results[index - 1] as PageHit).kind ?? 'page') : null;
              const heading = !term && kind !== previous && (kind === 'recent' || kind === 'action') ? (kind === 'recent' ? 'Recent pages' : 'Quick actions') : null;
              return (
              <div key={`${result.section}:${result.label}:${result.href}`} role="presentation">
              {heading && <p className="gx-feature-heading" role="presentation">{heading}</p>}
              <button
                id={`gx-jump-${index}`}
                type="button"
                role="option"
                aria-selected={index === active}
                className={`gx-result ${index === active ? 'is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(result.href)}
              >
                {result.member
                  ? <span className="gx-avatar" aria-hidden="true">{result.label.split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase()}</span>
                  : kind === 'recent' ? <History size={16} aria-hidden="true" />
                  : kind === 'action' ? <Zap size={16} aria-hidden="true" />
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
        {role === 'owner' && memberState === 'error' && <p className="gx-command-note" role="status">Member search is unavailable right now. Page search still works.</p>}
        <div className="gx-command-footer"><span><kbd>↑ ↓</kbd> move</span><span><CornerDownLeft size={10} aria-hidden="true" /> open</span><span><kbd>Esc</kbd> close</span><span className="gx-footer-note">Opens pages only. Nothing is changed or sent.</span></div>
      </div>
    </div>
  );
}
