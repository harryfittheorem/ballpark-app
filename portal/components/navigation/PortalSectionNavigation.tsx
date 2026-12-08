'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Home, Users, UserRound, BookOpen, BarChart3, ClipboardList, Settings, ChevronDown, Search, X } from 'lucide-react';
import { activeDestination, portalDestinations, portalSectionList, type PortalSection } from './portalNavigation';
import { useNavigationSearch, usePortalNavigate } from './useNavigationSearch';
import { startRouteProgress } from '../glass/RouteProgress';

const icons = { Home, Leads: UserRound, 'Front Desk': UserRound, Members: Users, 'Training Playbook': BookOpen, Reports: BarChart3, Operations: ClipboardList, Settings };

export function PortalSectionNavigation({ role, collapsed, onExpand, paymentPausedCount = 0 }: {
  role: 'owner' | 'admin'; collapsed: boolean; onExpand: () => void; paymentPausedCount?: number;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const search = useNavigationSearch();
  const navigate = usePortalNavigate();
  const items = portalDestinations(role);
  const sections = portalSectionList(true);
  const current = activeDestination(items, pathname, search);
  const [expanded, setExpanded] = useState<PortalSection>(current?.section ?? 'Home');
  const prefetched = useRef(new Set<string>());
  const prefetchRoute = (href: string) => {
    const targetPath = href.split('?')[0];
    if (targetPath === pathname || prefetched.current.has(targetPath)) return;
    prefetched.current.add(targetPath);
    try { router.prefetch?.(targetPath); } catch { /* ignore in non-router test harnesses */ }
  };
  useEffect(() => { if (current) setExpanded(current.section); }, [current?.section, current?.href]);
  useEffect(() => {
    if (collapsed) return;
    for (const item of items) {
      if (item.section === expanded && !item.secondary) prefetchRoute(item.href);
    }
  }, [expanded, collapsed, pathname]);
  return <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 py-3 px-2">
    {sections.map(section => {
      const pages = items.filter(item => item.section === section && !item.secondary);
      if (!pages.length) return null;
      const Icon = icons[section];
      const selected = current?.section === section;
      const open = expanded === section && !collapsed;
      const hasSubmenu = pages.length > 1;
      const shown = role === 'owner' ? pages : pages.filter(item => !item.group || item.group === item.label || item.group === 'Automations');
      return <section key={section} className="mb-2">
        <button type="button" aria-expanded={hasSubmenu ? open : undefined} aria-current={selected ? (hasSubmenu ? 'location' : 'page') : undefined} title={collapsed ? section : undefined} aria-label={section}
          onClick={() => { onExpand(); setExpanded(section); if (!hasSubmenu) navigate(pages[0].href); }}
          className={`flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-[13px] transition-colors ${selected ? 'border-border-gold-strong bg-gold/10 text-gold font-bold' : 'border-transparent text-text-light hover:bg-darkest hover:text-cream-light'}`}>
          <Icon size={17} className="shrink-0" />
          {!collapsed && <><span className="flex-1 text-left">{section}</span>{hasSubmenu && <ChevronDown size={14} className={open ? '' : '-rotate-90'} />}</>}
        </button>
        {open && hasSubmenu && <div className="ml-5 mt-1 border-l border-border-gold pl-3">
          {shown.map((item, index) => {
            const active = current === item || (!!item.group && item.group === current?.group && item.group !== 'Automations');
            const sameRoute = item.href.split('?')[0] === pathname;
            return <div key={`${item.label}:${item.href}`}>
              {item.group === 'Automations' && shown[index - 1]?.group !== 'Automations' && <div className="px-2 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-text-light">Automations</div>}
              <button type="button"
                onMouseEnter={() => prefetchRoute(item.href)}
                onFocus={() => prefetchRoute(item.href)}
                onClick={() => { if (!sameRoute) startRouteProgress(); navigate(item.href); }}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs ${item.group === 'Automations' ? 'pl-4' : ''} ${active ? 'bg-gold/10 text-gold font-bold' : 'text-text-light hover:bg-darkest hover:text-cream-light'}`}>
                <span className="flex-1">{item.label}</span>
                {item.label === 'Follow-up' && paymentPausedCount > 0 && <span className="rounded-full bg-red-700 px-1.5 text-[10px] text-white">{paymentPausedCount}</span>}
              </button>
            </div>;
          })}
        </div>}
      </section>;
    })}
  </nav>;
}

export function PortalFeatureSearch({ role }: { role: 'owner' | 'admin' }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const navigate = usePortalNavigate();
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    dialog.current?.querySelector('input')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key === 'Tab') {
        const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>('input, button, a[href]') ?? []);
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [open]);
  const destinations = portalDestinations(role);
  const results = destinations.filter(item => `${item.label} ${item.section} ${item.group ?? ''} ${item.href.replaceAll('-', ' ')}`.toLowerCase().includes(query.toLowerCase()));
  return <>
    <button ref={trigger} type="button" onClick={() => { setQuery(''); setOpen(true); }} aria-haspopup="dialog" className="flex items-center gap-2 rounded-lg border border-border-gold bg-darkest px-3 py-2 text-xs text-cream-light hover:text-gold"><Search size={15} /><span>All features</span></button>
    {open && <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/70 p-4 pt-[8vh]" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label="All features" className="flex max-h-[82dvh] w-full max-w-xl flex-col rounded-xl border border-border-gold-strong bg-darker text-cream-light shadow-xl">
        <div className="flex items-center justify-between p-4"><h2 className="font-display text-xl">All features</h2><button type="button" aria-label="Close feature search" onClick={close} className="p-2"><X size={19} /></button></div>
        <input aria-label="Search features" placeholder="Search features or sections" value={query} onChange={event => setQuery(event.target.value)} className="mx-4 mb-3 rounded-lg border border-border-gold bg-darkest p-3 text-sm text-cream-light" />
        <div className="overflow-y-auto px-3 pb-3">
          {results.map(item => <button type="button" key={`${item.section}:${item.label}`} onClick={() => { close(); navigate(item.href); }} className="flex w-full items-center justify-between gap-3 rounded-lg p-3 text-left hover:bg-gold/10">
            <span className="text-sm">{item.label}<small className="block text-xs text-text-light">{item.section}{item.group ? ` · ${item.group}` : ''}</small></span>
          </button>)}
          {!results.length && <p className="p-4 text-sm text-text-light">No matching features.</p>}
        </div>
      </div>
    </div>}
  </>;
}

/** Navigation between original follow-up screens; does not replace their filters or content. */
export function PortalFollowupNavigation({ role }: { role: 'owner' | 'admin' }) {
  const pathname = usePathname();
  const items = portalDestinations(role);
  const current = activeDestination(items, pathname, '');
  const navigate = usePortalNavigate();
  if (!current?.group || current.section !== 'Members') return null;
  return <nav aria-label={current.group} className="flex flex-wrap items-center gap-2 border-b border-border-gold bg-darker px-5 py-3">
    <span className="mr-2 text-xs font-bold text-gold">{current.group}</span>
    {items.filter(item => item.group === current.group).map(item => <button type="button" key={item.href} onClick={() => navigate(item.href)} aria-current={item.href === current.href ? 'location' : undefined}
      className={`rounded-full border px-3 py-1.5 text-xs ${item.href === current.href ? 'border-gold bg-gold/10 text-gold' : 'border-border-gold text-text-light hover:text-cream-light'}`}>{item.label === 'Payment Follow-up' ? 'Failed payments' : item.label === 'Retention Follow-up' ? 'At-risk members' : item.label}</button>)}
  </nav>;
}
