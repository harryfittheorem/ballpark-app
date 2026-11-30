'use client';

import { useMemo, useState } from 'react';
import {
  ArrowLeft, BarChart3, ChevronDown, ClipboardCheck, ClipboardList,
  Home as HomeIcon, Megaphone, Search, Settings, Tags, UserRound, Users,
  Workflow, X, GitBranch, Layers3,
} from 'lucide-react';
import { MembersContent } from './_shared/ExtractedMembersContent';
import { MarketingContent } from './_shared/marketing/MarketingContent';
import { PreviewRouter, usePathname, useRouter } from './_shared/PreviewRouter';
import './Proposed.css';
import './_group.css';

type SectionName = 'Home' | 'Leads' | 'Members' | 'Marketing' | 'Reports' | 'Operations' | 'Settings';
type Page = {
  label: string;
  href: string;
  section: SectionName;
  detail: string;
  staging?: boolean;
  icon?: typeof HomeIcon;
};

const sections: { name: SectionName; icon: typeof HomeIcon; pages: Page[] }[] = [
  { name: 'Home', icon: HomeIcon, pages: [
    { label: 'Home', href: '/owner', section: 'Home', detail: 'One home page for the owner workspace. This replaces the separate Dashboard and Today destinations.' },
  ] },
  { name: 'Leads', icon: UserRound, pages: [
    { label: 'Overview', href: '/crm-staging?view=overview', section: 'Leads', detail: 'A single starting point for lead activity and follow-up.', staging: true },
    { label: 'Conversations', href: '/crm-staging?view=inbox', section: 'Leads', detail: 'Shared conversations with inbound and outbound messages.', staging: true },
    { label: 'Contacts', href: '/crm-staging?view=contacts', section: 'Leads', detail: 'Lead records, searchable lists, tags and saved audiences.', staging: true },
    { label: 'Pipeline', href: '/crm-staging?view=pipeline', section: 'Leads', detail: 'Track each lead as they move through your sales stages.', staging: true },
    { label: 'Appointment Calendars', href: '/crm-staging?view=calendars', section: 'Leads', detail: 'Calendars for lead assessments and reassessments. Separate from member Session Schedule.', staging: true },
  ] },
  { name: 'Members', icon: Users, pages: [
    { label: 'Member Directory', href: '/owner/members', section: 'Members', detail: 'The existing member directory, filters, table and actions are shown unchanged.' },
    { label: 'Memberships & Billing', href: '/owner/billing', section: 'Members', detail: 'Existing membership and billing destination.' },
    { label: 'Payment Follow-up', href: '/owner/failed-payments', section: 'Members', detail: 'One place for failed payments, expiring packs and low-balance packs.' },
    { label: 'Retention Follow-up', href: '/owner/at-risk', section: 'Members', detail: 'One place for at-risk, missing-in-action and cancellation follow-up.' },
  ] },
  { name: 'Marketing', icon: Megaphone, pages: [
    { label: 'Overview', href: '/owner/marketing?tab=ads', section: 'Marketing', detail: 'The existing Meta ads Performance Hub.' },
    { label: 'Ads Manager', href: '/owner/marketing?tab=ads', section: 'Marketing', detail: 'Existing Ads Manager tab.' },
    { label: 'Campaign Calendar', href: '/owner/marketing?tab=calendar', section: 'Marketing', detail: 'Marketing campaign calendar. Separate from member sessions and lead appointments.' },
    { label: 'Resources', href: '/owner/marketing?tab=resources', section: 'Marketing', detail: 'Existing marketing resources tab.' },
  ] },
  { name: 'Reports', icon: BarChart3, pages: [
    { label: 'Revenue Reports', href: '/owner/revenue-reports', section: 'Reports', detail: 'Existing revenue reporting destination.' },
    { label: 'Coach Hours', href: '/owner/coach-hours', section: 'Reports', detail: 'Existing coach-hours report.' },
    { label: 'Retention', href: '/owner/retention', section: 'Reports', detail: 'Existing retention report.' },
    { label: 'Churn Analysis', href: '/owner/churn-analysis', section: 'Reports', detail: 'Existing churn analysis.' },
    { label: 'Engagement', href: '/owner/engagement', section: 'Reports', detail: 'Existing engagement report.' },
    { label: 'Lead Conversion', href: '/crm-staging?view=reports', section: 'Reports', detail: 'Lead conversion reporting is a staging-only CRM view.', staging: true },
    { label: 'Marketing Performance', href: '/owner/marketing?tab=ads', section: 'Reports', detail: 'Existing Ads Manager tab; this shortcut does not add new metrics.' },
  ] },
  { name: 'Operations', icon: ClipboardList, pages: [
    { label: 'Session Schedule', href: '/owner/schedule', section: 'Operations', detail: 'Existing schedule for member sessions.' },
    { label: 'Check-In', href: '/admin/check-in', section: 'Operations', detail: 'Existing check-in destination.' },
    { label: 'Coaches', href: '/owner/coaches', section: 'Operations', detail: 'Existing coaches destination.' },
    { label: 'Training Playbook', href: '/training', section: 'Operations', detail: 'Existing training playbook.' },
    { label: 'Rewards & Redemptions', href: '/admin/redemptions', section: 'Operations', detail: 'Existing rewards redemption destination.' },
  ] },
  { name: 'Settings', icon: Settings, pages: [
    { label: 'Payments & Payouts', href: '/owner/payments', section: 'Settings', detail: 'Existing payments settings destination.' },
    { label: 'Points & Rewards setup', href: '/owner/points-rewards', section: 'Settings', detail: 'Existing points and rewards configuration.' },
    { label: 'Automations', href: '/crm-staging?view=workflows', section: 'Settings', detail: 'Automation tools are staging-only CRM views.', staging: true, icon: Workflow },
    { label: 'Recovery', href: '/crm-staging?view=recovery', section: 'Settings', detail: 'Staging-only recovery tools.', staging: true },
    { label: 'Rollout', href: '/crm-staging?view=rollout', section: 'Settings', detail: 'Staging-only rollout controls.', staging: true },
    { label: 'General', href: '/owner/settings', section: 'Settings', detail: 'Existing general settings destination.' },
  ] },
];

const automationPages: Page[] = [
  { label: 'Workflows', href: '/crm-staging?view=workflows', section: 'Settings', detail: 'Build and manage automated lead workflows.', staging: true, icon: Workflow },
  { label: 'Journey builder', href: '/crm-staging?view=journeys', section: 'Settings', detail: 'Design lead journeys and follow-up paths.', staging: true, icon: GitBranch },
  { label: 'Tags & audiences', href: '/crm-staging?view=audiences', section: 'Settings', detail: 'Manage lead tags and audience groups.', staging: true, icon: Tags },
];

const memberFilters: Page[] = [
  { label: 'Failed payments', href: '/owner/failed-payments?filter=failed', section: 'Members', detail: 'Review failed payment follow-up.' },
  { label: 'Expiring packs', href: '/owner/expiring-packs?filter=expiring', section: 'Members', detail: 'Review packs approaching expiration.' },
  { label: 'Low-balance packs', href: '/owner/low-balance-packs?filter=low-balance', section: 'Members', detail: 'Review packs with a low remaining balance.' },
  { label: 'At-risk members', href: '/owner/at-risk?filter=at-risk', section: 'Members', detail: 'Review members who need retention follow-up.' },
  { label: 'Missing in action', href: '/owner/missing-in-action?filter=missing', section: 'Members', detail: 'Review members who have not attended recently.' },
  { label: 'Cancellations', href: '/owner/cancellations?filter=cancellations', section: 'Members', detail: 'Review membership cancellations.' },
];

const allPages = [...sections.flatMap((section) => section.pages), ...automationPages, ...memberFilters];

function pageFor(path: string): Page | undefined {
  return automationPages.find((page) => page.href === path)
    ?? allPages.find((page) => page.href === path)
    ?? allPages.find((page) => page.href.split('?')[0] === path.split('?')[0]);
}

function firstPage(section: SectionName) {
  return sections.find((item) => item.name === section)?.pages[0];
}

function NavPreview() {
  const pathname = usePathname();
  const router = useRouter();
  const [activeSection, setActiveSection] = useState<SectionName>(() => pageFor(pathname)?.section ?? 'Members');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<'owner' | 'manager'>('owner');
  const [automationExpanded, setAutomationExpanded] = useState(true);
  const current = pageFor(pathname) ?? (pathname.startsWith('/owner/players/') ? sections[2].pages[0] : undefined);
  const currentSection = current?.section ?? activeSection;
  const normalizedPath = pathname.split('?')[0];
  const isMemberDirectory = normalizedPath === '/owner/members' || pathname.startsWith('/owner/players/');
  const activeNavLabel = memberFilters.some((item) => item.href === pathname)
    ? (pathname.includes('at-risk') || pathname.includes('missing') || pathname.includes('cancellations') ? 'Retention Follow-up' : 'Payment Follow-up')
    : current?.label;
  const visibleSearchPages = useMemo(() => {
    const text = query.trim().toLowerCase();
    const items = [...sections.flatMap((item) => item.pages), ...automationPages, ...memberFilters];
    return items.filter((item, index) => items.findIndex((candidate) => candidate.href === item.href && candidate.label === item.label) === index)
      .filter((item) => !text || `${item.label} ${item.section} ${item.detail} ${item.href}`.toLowerCase().includes(text));
  }, [query]);

  const go = (page: Page) => {
    setActiveSection(page.section);
    router.push(page.href);
    setCatalogOpen(false);
  };

  const selectSection = (section: SectionName) => {
    setActiveSection(section);
    const first = firstPage(section);
    if (first) router.push(first.href);
  };

  const backToSection = () => {
    const first = firstPage(currentSection);
    if (first) go(first);
  };

  const relatedFilters = current?.label === 'Payment Follow-up'
    ? memberFilters.slice(0, 3)
    : current?.label === 'Retention Follow-up'
      ? memberFilters.slice(3)
      : [];

  return (
    <div className="clubhouse-preview nav-v2-shell" onClickCapture={(event) => {
      const anchor = (event.target as HTMLElement).closest('a[href]');
      if (anchor?.getAttribute('href')?.match(/^(tel:|mailto:)/)) event.preventDefault();
    }}>
      <aside className="nav-v2-sidebar">
        <div className="nav-v2-brand">
          <span className="nav-v2-mark" />
          <div><strong>CLUBHOUSE</strong><small>BY INFINITE HITTING</small></div>
        </div>
        <div className="nav-v2-location">INFINITE HITTING · FRISCO</div>
        <nav aria-label="Primary navigation" className="nav-v2-sections">
          {sections.map(({ name, icon: Icon, pages }) => {
            const selected = currentSection === name;
            const expanded = activeSection === name || selected;
            return (
              <section className={`nav-v2-section ${selected ? 'is-current' : ''}`} key={name}>
                <button type="button" aria-expanded={expanded} aria-current={selected ? 'page' : undefined}
                  className={`nav-v2-section-button ${selected ? 'is-current' : ''}`}
                  onClick={() => selectSection(name)}>
                  <Icon size={17} strokeWidth={2.1} />
                  <span>{name}</span>
                  <ChevronDown size={14} className={expanded ? '' : 'is-collapsed'} />
                </button>
                {expanded && <div className="nav-v2-submenu">
                  {pages.map((page) => {
                    const active = page.label !== 'Automations' && activeNavLabel === page.label && currentSection === name;
                    return <div className="nav-v2-menu-group" key={`${page.label}:${page.href}`}>
                      <button type="button" onClick={() => {
                        if (page.label === 'Automations') setAutomationExpanded((value) => !value);
                        go(page);
                      }} className={`nav-v2-subitem ${active ? 'is-active' : ''}`} aria-current={active ? 'page' : undefined}>
                        <span>{page.label}</span>
                        {page.staging && <span className="nav-v2-mini-stage">STG</span>}
                      </button>
                      {name === 'Settings' && page.label === 'Automations' && automationExpanded && <div className="nav-v2-automation-tree">
                        {automationPages.map((automation) => {
                          const nestedActive = pathname === automation.href;
                          return <button type="button" className={`nav-v2-subitem nav-v2-nested ${nestedActive ? 'is-active' : ''}`} key={automation.label}
                            onClick={() => go(automation)} aria-current={nestedActive ? 'page' : undefined}>
                            <span>{automation.label}</span><span className="nav-v2-mini-stage">STG</span>
                          </button>;
                        })}
                      </div>}
                    </div>;
                  })}
                </div>}
              </section>
            );
          })}
        </nav>
        <div className="nav-v2-side-footer">Navigation preview · existing screens kept</div>
      </aside>

      <div className="nav-v2-main">
        <header className="nav-v2-topbar">
          <div className="nav-v2-breadcrumb">{currentSection}<span>/</span>{activeNavLabel ?? 'Workspace'}</div>
          <div className="nav-v2-top-actions">
            <button type="button" className="nav-v2-all-features" onClick={() => { setCatalogOpen(true); setQuery(''); }}>
              <Search size={15} /> All features
            </button>
            <div className="nav-v2-role-switch" aria-label="Preview role">
              <button type="button" aria-pressed={role === 'owner'} onClick={() => setRole('owner')}>Owner</button>
              <button type="button" aria-pressed={role === 'manager'} onClick={() => setRole('manager')}>Manager</button>
            </div>
            <div className="nav-v2-user"><span>{role === 'owner' ? 'O' : 'M'}</span><div>{role === 'owner' ? 'Clubhouse Owner' : 'Facility Manager'}<small>Frisco location</small></div></div>
          </div>
        </header>

        <main className="nav-v2-content">
          {isMemberDirectory ? <MembersContent /> : /^\/(?:owner|admin)\/marketing$/.test(normalizedPath) ? <MarketingContent preview /> : (
            <div className="nav-v2-page-wrap">
              {current?.href === '/crm-staging?view=overview' && <div className="nav-v2-staging-note"><span>STAGING ONLY</span><p>Lead tools and CRM automations shown here are staging previews, not production access.</p></div>}
              <button type="button" className="nav-v2-back" onClick={backToSection}><ArrowLeft size={15} /> Back to {firstPage(currentSection)?.label ?? currentSection}</button>
              <div className="nav-v2-eyebrow">{currentSection} workspace</div>
              <h1>{current?.label ?? (normalizedPath === '/owner' ? 'Home' : 'Existing destination')}</h1>
              <p className="nav-v2-description">{current?.detail ?? 'This navigation preview keeps the existing application destination intact.'}</p>
              {relatedFilters.length > 0 && <section className="nav-v2-filter-card">
                <h2>{current?.label === 'Payment Follow-up' ? 'Choose a payment follow-up filter' : 'Choose a retention follow-up filter'}</h2>
                <p>These open the existing filtered destinations; they do not create new member records or change the underlying screens.</p>
                <div className="nav-v2-filter-list">{relatedFilters.map((item) => <button type="button" key={item.label} onClick={() => go(item)}>
                  <span>{item.label}</span><ArrowLeft className="nav-v2-filter-arrow" size={14} />
                </button>)}</div>
              </section>}
              <section className="nav-v2-destination">
                <div className="nav-v2-destination-icon">{current?.section === 'Reports' ? <BarChart3 size={21} /> : current?.section === 'Operations' ? <ClipboardCheck size={21} /> : current?.section === 'Marketing' ? <Megaphone size={21} /> : current?.section === 'Settings' ? <Settings size={21} /> : <Layers3 size={21} />}</div>
                <div><span>DESTINATION</span><p>{pathname.split('?')[0]}</p></div>
                <span className="nav-v2-kept">Existing screen retained</span>
              </section>
              {current?.section === 'Operations' && current.label === 'Rewards & Redemptions' && <p className="nav-v2-related">Points &amp; Rewards setup lives in Settings.</p>}
            </div>
          )}
        </main>
      </div>

      {catalogOpen && <div className="nav-v2-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setCatalogOpen(false); }}>
        <section className="nav-v2-catalog" role="dialog" aria-modal="true" aria-label="All features">
          <header><div><span>CLUBHOUSE NAVIGATION PREVIEW</span><h2>All features</h2><p>Search every retained destination and staging CRM tool.</p></div>
            <button type="button" aria-label="Close all features" onClick={() => setCatalogOpen(false)}><X size={19} /></button></header>
          <label className="nav-v2-search"><Search size={17} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search features, filters or sections" /></label>
          <div className="nav-v2-result-count">{visibleSearchPages.length} destinations · visual preview only</div>
          <div className="nav-v2-results">
            {visibleSearchPages.map((page) => <button type="button" key={`${page.label}:${page.href}`} onClick={() => go(page)}>
              <div><strong>{page.label}</strong><span>{page.section}{page.staging ? ' · STAGING' : ''}</span><p>{page.detail}</p></div><ArrowLeft size={14} />
            </button>)}
            {!visibleSearchPages.length && <p className="nav-v2-no-results">No matching features. Try another search.</p>}
          </div>
          <footer>Role switching is a visual preview; it does not grant or change access.</footer>
        </section>
      </div>}
    </div>
  );
}

export function Proposed() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  const initialPath = params.get('screen') === 'marketing'
    ? `/owner/marketing?tab=${tab === 'calendar' || tab === 'resources' ? tab : 'ads'}`
    : '/owner/members';
  return <PreviewRouter initialPath={initialPath}><NavPreview /></PreviewRouter>;
}
