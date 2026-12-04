import { Activity, ArrowUpRight, CalendarDays, ChartNoAxesCombined, ChevronRight, Home, Megaphone, PanelLeftClose, PanelLeftOpen, Search, Settings, Target, Users } from 'lucide-react';
import { destinations } from './data';

const icons = { Home, Members: Users, Leads: Target, Marketing: Megaphone, Reports: ChartNoAxesCombined, Operations: CalendarDays, Settings };
type Props = { section: string; destination: string; collapsed: boolean; onSection: (section: string) => void; onJump: (label: string, section: string) => void; onCollapse: () => void; onAsk: () => void };

export function NavigationInstrument({ section, destination, collapsed, onSection, onJump, onCollapse, onAsk }: Props) {
  const pages = destinations[section] ?? destinations.Home;
  return <aside className={`gg-rail ${collapsed ? 'is-collapsed' : ''}`} aria-label="Owner navigation instrument">
    <div className="gg-brand"><div className="gg-brandmark">C</div>{!collapsed && <div><strong>CLUBHOUSE</strong><small>BY INFINITE HITTING</small></div>}</div>
    <button className="gg-nav-command" onClick={onAsk} aria-label="Ask or jump, Control or Command K"><Search size={16} />{!collapsed && <><span>Ask or jump</span><kbd>⌘ K</kbd></>}</button>
    <div className="gg-nav-body">
      <nav className="gg-sectors" aria-label="Workspace sections">{Object.keys(destinations).map(name => {
        const Icon = icons[name as keyof typeof icons];
        return <button key={name} className={`gg-sector ${name === section ? 'active' : ''}`} title={`${name} · ${destinations[name].length} destinations`} aria-label={`${name} section`} aria-pressed={name === section} aria-expanded={!collapsed && name === section} aria-controls={!collapsed ? 'gg-context-pages' : undefined} onClick={() => onSection(name)}><Icon size={18} strokeWidth={1.5} /><span>{name}</span></button>;
      })}</nav>
      {!collapsed && <div className="gg-context" id="gg-context-pages">
        <div className="gg-context-heading"><b>{section}</b><small>0{Object.keys(destinations).indexOf(section) + 1} / 07</small></div>
        <p className="gg-context-caption">{pages.length.toString().padStart(2, '0')} connected destinations</p>
        <nav aria-label={`${section} destinations`}>{pages.map(label => <button key={label} className={`gg-destination ${destination === label ? 'active' : ''}`} aria-current={destination === label ? 'page' : undefined} onClick={() => onJump(label, section)}><i aria-hidden="true" /><span>{label}</span>{destination === label && <ChevronRight size={10} />}</button>)}</nav>
        <div className="gg-context-foot">{section === 'Home' && <><div className="gg-facility-orbit" aria-hidden="true"><span>IH</span></div><strong>Infinite Hitting</strong><p>Your facility. In focus.</p><button className="gg-link" onClick={() => onJump('Today', 'Home')}>Open today<ArrowUpRight size={11} /></button></>}
          {section !== 'Home' && <><Activity size={16} style={{ color: 'var(--gold)', marginBottom: 9 }} /><strong>One connected workspace.</strong><p>Switch sections without losing your place.</p></>}</div>
      </div>}
    </div>
    <div className="gg-rail-bottom">{!collapsed && <div className="gg-rail-status"><i /> LOCAL DEMO <span style={{ marginLeft: 'auto' }}>OWNER / 2030</span></div>}<button className="gg-collapser" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} aria-expanded={!collapsed} onClick={onCollapse}>{collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={15} />}{!collapsed && <span>Compact instrument</span>}</button></div>
  </aside>;
}
