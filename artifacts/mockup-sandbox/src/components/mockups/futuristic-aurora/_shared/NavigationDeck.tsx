import { Activity, CalendarDays, ChevronRight, ChevronsDownUp, ChevronsUpDown, LayoutDashboard, Megaphone, Settings, Target, TrendingUp, Users } from 'lucide-react';
import { navigation } from './data';

const icons = { Home: LayoutDashboard, Members: Users, Leads: Target, Marketing: Megaphone, Reports: TrendingUp, Operations: CalendarDays, Settings };
type Props = { section: string; destination: string; compact: boolean; onSection: (section: string) => void; onJump: (label: string, section: string) => void; onCompact: () => void };

/** Stable sectors + contextual shelf. No automatic reordering of daily tools. */
export function NavigationDeck({ section, destination, compact, onSection, onJump, onCompact }: Props) {
  const group = navigation.find(item => item.section === section) ?? navigation[0];
  return <div className={`au-deck ${compact ? 'compact' : ''}`}>
    <div className="au-deck-core">
      <div className="au-deck-origin"><span className="au-signal" aria-hidden="true"><i /></span><div><strong>Infinite Hitting</strong><small>Owner / command deck</small></div></div>
      <nav className="au-sectors" aria-label="Workspace sections">{navigation.map((item, index) => {
        const Icon = icons[item.section as keyof typeof icons];
        return <button key={item.section} className={`au-sector ${section === item.section ? 'active' : ''}`} aria-label={item.section} aria-pressed={section === item.section} aria-controls="au-context-destinations" onClick={() => onSection(item.section)} title={`${item.section} · ${item.pages.length} destinations`}><span className="au-sector-index" aria-hidden="true">0{index + 1}</span><Icon size={19} /><span>{item.section}</span></button>;
      })}</nav>
      <button className="au-deck-toggle" aria-label={compact ? 'Expand navigation deck' : 'Compact navigation deck'} aria-expanded={!compact} onClick={onCompact}>{compact ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}</button>
    </div>
    {!compact && <nav className="au-destination-shelf" id="au-context-destinations" aria-label={`${section} destinations`}><span className="au-shelf-caption">{section} <ChevronRight size={9} style={{ display: 'inline' }} /></span>{group.pages.map(label => <button key={label} aria-current={destination === label ? 'page' : undefined} className={destination === label ? 'active' : ''} onClick={() => onJump(label, section)}>{destination === label && <span className="au-dot" style={{ width: 4, height: 4, marginRight: 0 }} />}{label}</button>)}</nav>}
    {compact && <nav className="au-destination-shelf" id="au-context-destinations" aria-label={`${section} compact destinations`}><span className="au-shelf-caption">Quick jump</span>{group.pages.map(label => <button key={label} className={destination === label ? 'active' : ''} aria-current={destination === label ? 'page' : undefined} onClick={() => onJump(label, section)}>{label}</button>)}</nav>}
    <div className="au-ambient-line"><span className="au-live-dot" /><span>WORKSPACE READY</span><span style={{ opacity: .5 }}>/</span><span>{section} sector · {group.pages.length} destinations</span><span><Activity size={10} style={{ display: 'inline', marginRight: 6 }} />Demo signal · Local data · No live connection</span></div>
  </div>;
}
