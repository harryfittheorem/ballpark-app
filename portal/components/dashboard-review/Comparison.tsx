'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCheck,
  Columns2,
  CreditCard,
  Download,
  Home,
  Inbox,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import s from './review.module.css';

type ThemeId = 'cobalt' | 'obsidian-dark' | 'carbon' | 'midnight' | 'emerald' | 'chalk' | 'enterprise' | 'warm' | 'slate';
type ScreenId = 'dashboard' | 'members' | 'schedule' | 'components';
type GroupId = 'new' | 'baseline';

interface ThemeMeta {
  id: ThemeId;
  group: GroupId;
  name: string;
  tagline: string;
  badge?: string;
}

const THEMES: ThemeMeta[] = [
  { id: 'cobalt', group: 'new', name: 'Obsidian & Gold (Light)', tagline: 'Customer Pick · Dark Left Panel', badge: 'Light' },
  { id: 'obsidian-dark', group: 'new', name: 'Obsidian & Gold (Dark)', tagline: 'Matching Dark Mode · Clubhouse Gold', badge: 'Dark' },
  { id: 'carbon', group: 'new', name: 'Carbon & Turf', tagline: 'Dark Performance Lab · Clubhouse Gold' },
  { id: 'midnight', group: 'new', name: 'Obsidian & Volt', tagline: 'Modern Sports-Tech · Zero Blue' },
  { id: 'emerald', group: 'new', name: 'Deep Emerald + Warm Ivory', tagline: 'Heritage Club Emerald & Gold' },
  { id: 'chalk', group: 'new', name: 'Chalk & Dugout', tagline: 'Editorial Athletic Operations' },
  { id: 'enterprise', group: 'baseline', name: 'Modern Enterprise Light', tagline: 'Previous Baseline' },
  { id: 'warm', group: 'baseline', name: 'Warm Professional', tagline: 'Previous Baseline' },
  { id: 'slate', group: 'baseline', name: 'Slate & Teal Professional', tagline: 'Previous Baseline' },
];

const SCREENS: Array<{ id: ScreenId; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'members', label: 'Member Directory' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'components', label: 'Forms & States' },
];

const AT_RISK = [
  { initials: 'JE', name: 'Jordan Ellis', plan: 'Elite Annual', last: '24 days ago', severity: 'high' as const },
  { initials: 'RC', name: 'Riley Chen', plan: 'Monthly 8-pack', last: '19 days ago', severity: 'high' as const },
  { initials: 'SO', name: 'Sam Ortiz', plan: 'Hitting Lab', last: '16 days ago', severity: 'med' as const },
];

const REVENUE_BARS = [
  { m: 'Jan', eft: 58, otc: 22 },
  { m: 'Feb', eft: 64, otc: 18 },
  { m: 'Mar', eft: 71, otc: 28 },
  { m: 'Apr', eft: 76, otc: 24 },
  { m: 'May', eft: 82, otc: 31 },
  { m: 'Jun', eft: 92, otc: 36 },
];

const MEMBERS = [
  { initials: 'JE', name: 'Jordan Ellis', parent: 'Dana Ellis', plan: 'Elite Annual', status: 'At Risk', tone: 'warn', last: '24 days ago', mrr: '$189', next: 'Jul 1' },
  { initials: 'MK', name: 'Maya Kowalski', parent: 'Tom Kowalski', plan: 'Varsity HitTrax', status: 'Active', tone: 'ok', last: 'Yesterday', mrr: '$245', next: 'Jul 3' },
  { initials: 'RC', name: 'Riley Chen', parent: 'Mei Chen', plan: 'Monthly 8-pack', status: 'Past Due', tone: 'bad', last: '19 days ago', mrr: '$149', next: 'Retry Jun 20' },
  { initials: 'DT', name: 'Devon Torres', parent: 'Carlos Torres', plan: 'Youth Academy', status: 'Active', tone: 'ok', last: '2 days ago', mrr: '$165', next: 'Jul 5' },
  { initials: 'AL', name: 'Avery Brooks', parent: 'Hannah Brooks', plan: 'Summer 12-Pack', status: 'Paused', tone: 'muted', last: '11 days ago', mrr: '$0', next: 'Resumes Jul 12' },
];

const SCHEDULE_SLOTS = [
  { time: '3:30 PM', bay: 'HitTrax Bay A', title: 'Exit-Velo Evaluation', athlete: 'Maya Kowalski', coach: 'Coach Rivera', isEval: true, status: 'Checked in', tone: 'ok' },
  { time: '4:00 PM', bay: 'Cage 2', title: '1-on-1 Swing Mechanics', athlete: 'Devon Torres', coach: 'Coach Brooks', isEval: false, status: 'In progress', tone: 'ok' },
  { time: '4:30 PM', bay: 'Cage 1 & 3', title: '14U Select Hitting Group', athlete: '6 athletes booked', coach: 'Coach Patel', isEval: false, status: 'Upcoming', tone: 'muted' },
  { time: '5:15 PM', bay: 'HitTrax Bay B', title: 'Pro-Model Baseline Eval', athlete: 'Lucas Bennett', coach: 'Coach Rivera', isEval: true, status: 'Eval due', tone: 'warn' },
  { time: '6:00 PM', bay: 'Cage 4', title: 'Member Cage Rental', athlete: 'Sam Ortiz', coach: 'Self-service', isEval: false, status: 'Upcoming', tone: 'muted' },
];

type SectorId = 'home' | 'members' | 'frontdesk' | 'reports' | 'operations' | 'training' | 'settings';

interface NavDestination {
  label: string;
  screen?: ScreenId;
}

interface NavSector {
  id: SectorId;
  shortLabel: string;
  title: string;
  index: string;
  icon: typeof Home;
  destinations: NavDestination[];
}

const SECTORS: NavSector[] = [
  {
    id: 'home',
    shortLabel: 'Home',
    title: 'Home',
    index: '01',
    icon: Home,
    destinations: [
      { label: 'Dashboard', screen: 'dashboard' },
      { label: 'Today' },
    ],
  },
  {
    id: 'members',
    shortLabel: 'Members',
    title: 'Members',
    index: '02',
    icon: Users,
    destinations: [
      { label: 'Member Directory', screen: 'members' },
      { label: 'Memberships & Billing' },
      { label: 'Follow-up' },
      { label: 'Session Packs' },
    ],
  },
  {
    id: 'frontdesk',
    shortLabel: 'Front Desk',
    title: 'Front Desk',
    index: '03',
    icon: UserRound,
    destinations: [
      { label: 'Calendar', screen: 'schedule' },
      { label: 'Conversations' },
      { label: 'Quick Sale (POS)' },
      { label: 'Contacts' },
    ],
  },
  {
    id: 'reports',
    shortLabel: 'Reports',
    title: 'Reports',
    index: '04',
    icon: BarChart3,
    destinations: [
      { label: 'Revenue Reports' },
      { label: 'Retention' },
      { label: 'Coach Hours' },
      { label: 'Engagement' },
    ],
  },
  {
    id: 'operations',
    shortLabel: 'Operations',
    title: 'Operations',
    index: '05',
    icon: ClipboardCheck,
    destinations: [
      { label: 'Forms & States', screen: 'components' },
      { label: 'Daily Checklist' },
    ],
  },
  {
    id: 'training',
    shortLabel: 'Training',
    title: 'Training',
    index: '06',
    icon: BookOpen,
    destinations: [
      { label: 'Training Playbook' },
    ],
  },
  {
    id: 'settings',
    shortLabel: 'Settings',
    title: 'Settings',
    index: '07',
    icon: Settings,
    destinations: [
      { label: 'Membership Plans' },
      { label: 'Facility Settings' },
    ],
  },
];

function sectorForScreen(screen: ScreenId): SectorId {
  if (screen === 'members') return 'members';
  if (screen === 'schedule') return 'frontdesk';
  if (screen === 'components') return 'operations';
  return 'home';
}

function PortalPreview({
  theme,
  screen,
  onSelectScreen,
}: {
  theme: ThemeMeta;
  screen: ScreenId;
  onSelectScreen: (next: ScreenId) => void;
}) {
  const [selectedSector, setSelectedSector] = useState<SectorId | null>(null);
  const [compactNav, setCompactNav] = useState(false);

  const activeSectorId = selectedSector ?? sectorForScreen(screen);
  const activeSector = SECTORS.find(sec => sec.id === activeSectorId) ?? SECTORS[0];

  function handleSectorClick(sec: NavSector) {
    setSelectedSector(sec.id);
    const firstScreen = sec.destinations.find(d => d.screen)?.screen;
    if (firstScreen) onSelectScreen(firstScreen);
  }

  function handleDestinationClick(dest: NavDestination) {
    if (dest.screen) {
      setSelectedSector(null);
      onSelectScreen(dest.screen);
    }
  }

  return (
    <article className={s.frame} data-theme-id={theme.id} aria-label={`${theme.name} — ${screen}`}>
      <div className={s.shell}>
        <aside className={`${s.rail} ${compactNav ? s.railCompact : ''}`} aria-label="Portal navigation preview">
          <div className={s.railTop}>
            <div className={s.brand}>
              <span className={s.brandMark} aria-hidden="true">C</span>
              {!compactNav && (
                <div>
                  <strong>CLUBHOUSE</strong>
                  <small>BY INFINITE HITTING</small>
                </div>
              )}
            </div>

            {!compactNav && (
              <>
                <div className={s.railSearch}>
                  <Search size={13} aria-hidden="true" />
                  <span>Ask or jump</span>
                  <kbd>⌘K</kbd>
                </div>

                <div className={s.railLocation}>
                  <span className={s.railLocLabel}><MapPin size={11} aria-hidden="true" /> LOCATION</span>
                  <div className={s.railLocSelect}>
                    <span>Northstar Academy</span>
                    <ChevronsUpDown size={12} aria-hidden="true" />
                  </div>
                </div>

                <div className={s.railRoleSwitch} role="group" aria-label="Portal role preview">
                  <span className={s.railRoleActive}>OWNER</span>
                  <span>FRANCHISOR</span>
                </div>
              </>
            )}
          </div>

          <div className={s.railBody}>
            <div className={s.sectorCol} role="tablist" aria-label="Navigation sections">
              {SECTORS.map(sec => {
                const Icon = sec.icon;
                const isActive = sec.id === activeSector.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`${s.sectorBtn} ${isActive ? s.sectorActive : ''}`}
                    onClick={() => handleSectorClick(sec)}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span>{sec.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {!compactNav && (
              <div className={s.destCol}>
                <div className={s.destHead}>
                  <strong>{activeSector.title}</strong>
                  <span>{activeSector.index} / 07</span>
                </div>
                <div className={s.destCount}>
                  {String(activeSector.destinations.length).padStart(2, '0')} DESTINATIONS
                </div>
                <div className={s.destList}>
                  {activeSector.destinations.map(dest => {
                    const isCurrent = dest.screen === screen;
                    return (
                      <button
                        key={dest.label}
                        type="button"
                        className={`${s.destItem} ${isCurrent ? s.destActive : ''}`}
                        onClick={() => handleDestinationClick(dest)}
                      >
                        <i className={isCurrent ? s.destDotActive : s.destDot} aria-hidden="true" />
                        <span>{dest.label}</span>
                        {isCurrent && <ChevronRight size={13} className={s.destChevron} aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className={s.railFoot}>
            {!compactNav && (
              <div className={s.railFootLoc}>
                <i aria-hidden="true" />
                <span>NORTHSTAR ACADEMY</span>
              </div>
            )}
            <button
              type="button"
              className={s.railCompactBtn}
              onClick={() => setCompactNav(v => !v)}
              aria-label={compactNav ? 'Expand navigation' : 'Compact navigation'}
            >
              {compactNav ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
              {!compactNav && <span>Compact navigation</span>}
            </button>
          </div>
        </aside>

        <div className={s.main}>
          <div className={s.topbar}>
            <span className={s.crumb}>Owner &rsaquo; {activeSector.title} &rsaquo; <b>{SCREENS.find(sc => sc.id === screen)?.label}</b></span>
            <span className={s.locPill}><i aria-hidden="true" /> Northstar · Frisco</span>
            <span className={s.cmdPill}><Search size={13} /> Ask or jump <kbd>⌘K</kbd></span>
            <span className={s.userPill}>
              <span className={s.userAvatar} aria-hidden="true">A</span>
              <span><b>Alex Morgan</b><small>OWNER</small></span>
            </span>
          </div>

          <div className={s.workspace}>
            {screen === 'dashboard' && <DashboardScreen />}
            {screen === 'members' && <MembersScreen />}
            {screen === 'schedule' && <ScheduleScreen />}
            {screen === 'components' && <ComponentsScreen />}
          </div>
        </div>
      </div>
    </article>
  );
}

function DashboardScreen() {
  return (
    <>
      <header className={s.pageHead}>
        <div>
          <span className={s.eyebrow}>Facility overview / June</span>
          <h2 className={s.pageTitle}>Dashboard</h2>
          <p className={s.pageSub}>Northstar Athletics · 412 active members</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btnSecondary}><Download size={14} /> Export</button>
          <button type="button" className={s.btnPrimary}><Plus size={15} /> New Member</button>
        </div>
      </header>

      <div className={s.kpiStrip}>
        <div className={`${s.kpiMini} ${s.kpiFeatured}`}>
          <span>MRR</span>
          <strong>$52,400</strong>
          <em className={s.perfBadge}>+4.8% MoM</em>
        </div>
        <div className={s.kpiMini}><span>Active Members</span><strong>412</strong><em className={s.ok}>+14 MTD</em></div>
        <div className={s.kpiMini}><span>Retention · May</span><strong>94%</strong><em className={s.ok}>Target 90%</em></div>
        <div className={s.kpiMini}><span>Failed · 30d</span><strong>4</strong><em className={s.bad}>$540 due</em></div>
      </div>

      <div className={s.gridTwo}>
        <section className={s.card}>
          <div className={s.cardHead}>
            <span className={s.eyebrow}><CreditCard size={13} /> This month / Collected</span>
            <span className={`${s.pill} ${s.pillOk}`}>Recorded</span>
          </div>
          <div className={s.bigMetric}>$48,260</div>
          <p className={s.muted}>Paid payment events recorded month to date.</p>
          <div className={s.ledgerRow}><span>Failed payment value · MTD</span><strong className={s.bad}>$540</strong></div>
          <div className={s.ledgerRow}><span>Collected today</span><strong className={s.ok}>$2,840 · 11 txns</strong></div>
        </section>

        <section className={s.card}>
          <div className={s.cardHead}>
            <span className={s.eyebrowAlert}><AlertTriangle size={13} /> At-risk members</span>
            <span className={`${s.pill} ${s.pillWarn}`}>3 at risk</span>
          </div>
          <div className={s.signalBanner}>$435 in monthly revenue flagged by attendance &amp; billing</div>
          {AT_RISK.map(m => (
            <div className={s.personRow} key={m.name}>
              <span className={s.avatar}>{m.initials}</span>
              <span className={s.personMeta}><strong>{m.name}</strong><small>{m.plan}</small></span>
              <span className={m.severity === 'high' ? s.bad : s.warn}>{m.last}</span>
            </div>
          ))}
        </section>
      </div>

      <div className={s.gridTwo}>
        <section className={s.card}>
          <div className={s.cardHead}>
            <div>
              <span className={s.eyebrow}>Revenue — 6-month trend</span>
              <h3 className={s.cardTitle}>Recurring vs. one-time</h3>
            </div>
            <div className={s.legend}>
              <span><i className={s.dotPrimary} /> EFT</span>
              <span><i className={s.dotAccent} /> Packs</span>
            </div>
          </div>
          <div className={s.chart}>
            {REVENUE_BARS.map(b => (
              <div className={s.barCol} key={b.m}>
                <div className={s.barPair}>
                  <i className={s.barPrimary} style={{ height: `${b.eft}%` }} />
                  <i className={s.barAccent} style={{ height: `${b.otc}%` }} />
                </div>
                <small>{b.m}</small>
              </div>
            ))}
          </div>
        </section>

        <section className={s.card}>
          <span className={s.eyebrow}>Retention &amp; pack alerts</span>
          <h3 className={s.cardTitle}>Follow the next signal.</h3>
          <div className={s.ledgerRow}><span>Retention · May</span><strong className={s.ok}>94%</strong></div>
          <div className={s.ledgerRow}><span>Cancellations · MTD</span><strong>6</strong></div>
          <div className={s.ledgerRow}><span>Expiring packs (60d)</span><strong className={s.warn}>12</strong></div>
          <div className={s.ledgerRow}><span>Low balance packs</span><strong>8</strong></div>
          <div className={s.ledgerRow}><span>Sessions booked today</span><strong className={s.ok}>28 booked</strong></div>
        </section>
      </div>
    </>
  );
}

function MembersScreen() {
  const [filter, setFilter] = useState<'all' | 'active' | 'warn' | 'bad' | 'muted'>('all');
  const rows = filter === 'all' ? MEMBERS : MEMBERS.filter(m => (filter === 'active' ? m.tone === 'ok' : m.tone === filter));

  return (
    <>
      <header className={s.pageHead}>
        <div>
          <span className={s.eyebrow}>Members / Directory</span>
          <h2 className={s.pageTitle}>Member Directory</h2>
          <p className={s.pageSub}>412 total · 389 active · 9 at risk · 6 cards expiring</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btnSecondary}><Download size={14} /> Export CSV</button>
          <button type="button" className={s.btnPrimary}><Plus size={15} /> Enroll Member</button>
        </div>
      </header>

      <div className={s.filterBar}>
        <label className={s.searchInputWrap}>
          <Search size={14} aria-hidden="true" />
          <input type="text" readOnly value="" placeholder="Search athlete, parent or plan…" aria-label="Search preview" />
        </label>
        <div className={s.chipRow} role="group" aria-label="Filter members">
          <button type="button" className={`${s.chip} ${filter === 'all' ? s.chipActive : ''}`} onClick={() => setFilter('all')}>All 412</button>
          <button type="button" className={`${s.chip} ${filter === 'active' ? s.chipActive : ''}`} onClick={() => setFilter('active')}>Active 389</button>
          <button type="button" className={`${s.chip} ${filter === 'warn' ? s.chipActive : ''}`} onClick={() => setFilter('warn')}>At Risk 9</button>
          <button type="button" className={`${s.chip} ${filter === 'bad' ? s.chipActive : ''}`} onClick={() => setFilter('bad')}>Past Due 4</button>
          <button type="button" className={`${s.chip} ${filter === 'muted' ? s.chipActive : ''}`} onClick={() => setFilter('muted')}>Paused 8</button>
        </div>
      </div>

      <section className={`${s.card} ${s.tableCard}`}>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Athlete &amp; Parent</th>
                <th>Program</th>
                <th>Status</th>
                <th>Last Session</th>
                <th className={s.num}>MRR</th>
                <th>Next Charge</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(m => (
                <tr key={m.name}>
                  <td>
                    <div className={s.tablePerson}>
                      <span className={s.avatar}>{m.initials}</span>
                      <span><strong>{m.name}</strong><small>{m.parent}</small></span>
                    </div>
                  </td>
                  <td>{m.plan}</td>
                  <td>
                    <span className={`${s.pill} ${m.tone === 'ok' ? s.pillOk : m.tone === 'bad' ? s.pillBad : m.tone === 'warn' ? s.pillWarn : s.pillMuted}`}>
                      {m.status}
                    </span>
                  </td>
                  <td className={m.tone === 'bad' ? s.bad : m.tone === 'warn' ? s.warn : undefined}>{m.last}</td>
                  <td className={s.num}><strong>{m.mrr}</strong></td>
                  <td>{m.next}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function ScheduleScreen() {
  return (
    <>
      <header className={s.pageHead}>
        <div>
          <span className={s.eyebrow}>Front desk / Schedule</span>
          <h2 className={s.pageTitle}>Today&apos;s Schedule</h2>
          <p className={s.pageSub}>Friday, June 18 · 28 sessions booked across 6 cages</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btnSecondary}><CheckCircle2 size={14} /> Check-In List</button>
          <button type="button" className={s.btnPrimary}><Plus size={15} /> New Booking</button>
        </div>
      </header>

      <div className={s.kpiStrip}>
        <div className={s.kpiMini}><span>Sessions Today</span><strong>28</strong><em className={s.ok}>Full slate</em></div>
        <div className={s.kpiMini}><span>Checked In</span><strong>21</strong><em className={s.ok}>75%</em></div>
        <div className={s.kpiMini}><span>Evaluations Due</span><strong>4</strong><em className={s.warn}>2 HitTrax</em></div>
        <div className={`${s.kpiMini} ${s.kpiFeatured}`}>
          <span>Cage Utilization</span>
          <strong>86%</strong>
          <em className={s.perfBadge}>Peak 4–7 PM</em>
        </div>
      </div>

      <section className={s.card}>
        <div className={s.cardHead}>
          <div>
            <span className={s.eyebrow}>Live floor timeline</span>
            <h3 className={s.cardTitle}>Afternoon cage &amp; coach blocks</h3>
          </div>
          <span className={`${s.pill} ${s.pillOk}`}><Sparkles size={11} /> 6 bays active</span>
        </div>

        <div className={s.scheduleList}>
          {SCHEDULE_SLOTS.map(slot => (
            <div className={`${s.slotRow} ${slot.isEval ? s.slotEval : ''}`} key={`${slot.time}-${slot.bay}`}>
              <div className={s.slotTime}>
                <strong>{slot.time}</strong>
                <small>{slot.bay}</small>
              </div>
              <div className={s.slotBody}>
                <strong>{slot.title}</strong>
                <small><UserRound size={12} /> {slot.athlete} · {slot.coach}</small>
              </div>
              <span className={`${s.pill} ${slot.tone === 'ok' ? s.pillOk : slot.tone === 'warn' ? s.pillWarn : s.pillMuted}`}>
                {slot.status}
              </span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function ComponentsScreen() {
  return (
    <>
      <header className={s.pageHead}>
        <div>
          <span className={s.eyebrow}>Design system / Interactive audit</span>
          <h2 className={s.pageTitle}>Forms, Overlays &amp; States</h2>
          <p className={s.pageSub}>Centralized token verification for inputs, buttons, modals, alerts, empty &amp; loading states</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btnGhost}>Ghost Action</button>
          <button type="button" className={s.btnSecondary} disabled>Disabled</button>
          <button type="button" className={s.btnPrimary}><Plus size={15} /> Primary CTA</button>
        </div>
      </header>

      <div className={s.gridTwo}>
        <section className={s.card}>
          <span className={s.eyebrow}>Form controls</span>
          <h3 className={s.cardTitle}>Inputs, dropdowns &amp; validation</h3>
          <div className={s.formGrid}>
            <label className={s.field}>
              <span>Athlete name</span>
              <input type="text" defaultValue="Maya Kowalski" />
            </label>
            <label className={s.field}>
              <span>Membership plan</span>
              <select defaultValue="varsity">
                <option value="varsity">Varsity HitTrax ($245/mo)</option>
                <option value="elite">Elite Annual ($189/mo)</option>
                <option value="pack">Monthly 8-Pack ($149/mo)</option>
              </select>
            </label>
            <label className={`${s.field} ${s.fieldError}`}>
              <span>Billing email</span>
              <input type="text" defaultValue="tom.kowalski@" />
              <small>Enter a valid billing email address.</small>
            </label>
            <label className={s.field}>
              <span>Assigned facility (read-only)</span>
              <input type="text" disabled defaultValue="Northstar · Frisco" />
            </label>
          </div>
        </section>

        <section className={s.card}>
          <span className={s.eyebrow}>Modal &amp; notification preview</span>
          <h3 className={s.cardTitle}>Overlays &amp; status banners</h3>
          <div className={s.modalPreview}>
            <div className={s.modalHead}>
              <strong>Schedule HitTrax Evaluation</strong>
              <span className={s.iconClose} aria-hidden="true"><X size={13} /></span>
            </div>
            <p className={s.muted}>Assign a cage and coach for Lucas Bennett&apos;s baseline evaluation.</p>
            <div className={s.modalFoot}>
              <button type="button" className={s.btnSecondary}>Cancel</button>
              <button type="button" className={s.btnPrimary}>Confirm Eval</button>
            </div>
          </div>
          <div className={s.toastStack}>
            <div className={`${s.toast} ${s.toastWarn}`}><AlertTriangle size={14} /> <span>2 HitTrax evaluations due before 6:00 PM.</span></div>
            <div className={`${s.toast} ${s.toastOk}`}><CheckCircle2 size={14} /> <span>Payment method updated for Dana Ellis.</span></div>
          </div>
        </section>
      </div>

      <div className={s.gridTwo}>
        <section className={`${s.card} ${s.emptyBox}`}>
          <span className={s.emptyIcon}><Inbox size={18} /></span>
          <strong>No pending messages</strong>
          <p className={s.muted}>Parent replies and SMS threads will appear here as they arrive.</p>
          <button type="button" className={s.btnSecondary}>Compose message</button>
        </section>

        <section className={s.card}>
          <span className={s.eyebrow}>Loading &amp; badges</span>
          <h3 className={s.cardTitle}>Skeletons &amp; semantic tags</h3>
          <div className={s.badgeShowcase}>
            <span className={s.perfBadge}>+14% Exit Velo</span>
            <span className={`${s.pill} ${s.pillOk}`}>Active</span>
            <span className={`${s.pill} ${s.pillWarn}`}>Eval Due</span>
            <span className={`${s.pill} ${s.pillBad}`}>Past Due</span>
            <span className={`${s.pill} ${s.pillMuted}`}>Paused</span>
          </div>
          <div className={s.skelGroup} aria-hidden="true">
            <div className={s.skelLine} style={{ width: '78%' }} />
            <div className={s.skelLine} style={{ width: '56%' }} />
            <div className={s.skelBar}><i /></div>
          </div>
        </section>
      </div>
    </>
  );
}

export function Comparison({ expiry }: { expiry?: number }) {
  const [group, setGroup] = useState<GroupId>('new');
  const [screen, setScreen] = useState<ScreenId>('dashboard');
  const [firstId, setFirstId] = useState<ThemeId>('cobalt');
  const [secondId, setSecondId] = useState<ThemeId>('obsidian-dark');
  const [split, setSplit] = useState(false);

  const visibleThemes = THEMES.filter(t => t.group === group);
  const firstTheme = THEMES.find(t => t.id === firstId) ?? THEMES[0];
  const secondTheme = THEMES.find(t => t.id === secondId) ?? THEMES[1];

  function switchGroup(nextGroup: GroupId) {
    setGroup(nextGroup);
    const list = THEMES.filter(t => t.group === nextGroup);
    setFirstId(list[0].id);
    setSecondId(list[1].id);
  }

  function pickFirst(id: ThemeId) {
    if (id === secondId) setSecondId(firstId);
    setFirstId(id);
  }

  return (
    <div className={s.review}>
      <div className={s.tools}>
        <div>
          <h1>Clubhouse theme studio</h1>
          <p className={s.metaLine}>
            Read-only · Fictional Northstar data{expiry ? ` · Expires ${new Date(expiry).toUTCString()}` : ''}
          </p>
        </div>

        <div className={s.toolGroup}>
          <div className={s.segmented} role="group" aria-label="Theme collection">
            <button type="button" aria-pressed={group === 'new'} onClick={() => switchGroup('new')}>
              New directions (6)
            </button>
            <button type="button" aria-pressed={group === 'baseline'} onClick={() => switchGroup('baseline')}>
              Previous baseline (3)
            </button>
          </div>

          <button type="button" className={s.compare} aria-pressed={split} onClick={() => setSplit(!split)}>
            <Columns2 size={16} />
            {split ? 'Full width' : 'Side by side'}
          </button>
        </div>
      </div>

      <div className={s.controlsBar}>
        <div className={s.options} role="group" aria-label="Select theme">
          {visibleThemes.map(t => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === firstId}
              onClick={() => pickFirst(t.id)}
            >
              <i data-swatch={t.id} aria-hidden="true" />
              <span>
                <strong>{t.name}</strong>
                {t.badge && <em>{t.badge}</em>}
              </span>
            </button>
          ))}
        </div>

        <div className={s.screenTabs} role="group" aria-label="Representative screen">
          {SCREENS.map(sc => (
            <button
              key={sc.id}
              type="button"
              aria-pressed={sc.id === screen}
              onClick={() => setScreen(sc.id)}
            >
              {sc.label}
            </button>
          ))}
        </div>
      </div>

      <div className={split ? s.split : undefined}>
        <div className={s.pane}>
          <div className={s.caption}>
            <strong>{firstTheme.name}</strong>
            <span>{firstTheme.tagline}</span>
          </div>
          <PortalPreview theme={firstTheme} screen={screen} onSelectScreen={setScreen} />
        </div>

        {split && (
          <div className={`${s.pane} ${s.other}`}>
            <div className={s.caption}>
              <select
                aria-label="Right theme"
                value={secondId}
                onChange={e => setSecondId(e.target.value as ThemeId)}
              >
                {THEMES.map(t => (
                  <option key={t.id} disabled={t.id === firstId} value={t.id}>
                    {t.name} ({t.group === 'new' ? 'New' : 'Baseline'})
                  </option>
                ))}
              </select>
              <span>{secondTheme.tagline}</span>
            </div>
            <PortalPreview theme={secondTheme} screen={screen} onSelectScreen={setScreen} />
          </div>
        )}
      </div>
    </div>
  );
}
