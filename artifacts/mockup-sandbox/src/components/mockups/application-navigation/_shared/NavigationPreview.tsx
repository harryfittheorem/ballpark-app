'use client';
import { useMemo, useState } from 'react';
import { ArrowLeft, Search, X } from 'lucide-react';
import { PortalShell } from './ExtractedPortalShell';
import { MarketingContent } from './marketing/MarketingContent';
import { MembersContent } from './ExtractedMembersContent';
import { PreviewRouter, usePathname, useRouter } from './PreviewRouter';
import { FEATURES, OWNER_HREFS } from './featureCatalog';
import type { Feature } from './featureCatalog';
import '../_group.css';

type Variant = 'current' | 'proposed';

function normalizeHref(pathname: string) { return pathname.split('?')[0].replace(/\/$/, '') || '/'; }
function labelFor(pathname: string) {
  const route = normalizeHref(pathname);
  return FEATURES.find((feature) => normalizeHref(feature.href) === route && feature.href === pathname)?.label
    ?? FEATURES.find((feature) => normalizeHref(feature.href) === route)?.label
    ?? (pathname.startsWith('/owner/players/') ? 'Member profile' : 'Existing destination');
}

function Catalog({ onClose, role, onNavigate }: { onClose: () => void; role: 'owner' | 'manager'; onNavigate: (feature: Feature) => void }) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => FEATURES.filter((feature) => {
    const text = `${feature.label} ${feature.href} ${feature.group} ${feature.detail}`.toLowerCase();
    return text.includes(query.trim().toLowerCase());
  }), [query]);
  const grouped = useMemo(() => {
    const map = new Map<string, Feature[]>();
    filtered.forEach((item) => map.set(item.group, [...(map.get(item.group) ?? []), item]));
    return [...map.entries()];
  }, [filtered]);
  return <div className="nav-catalog-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="nav-catalog-panel" role="dialog" aria-modal="true" aria-label="All features">
      <header className="flex items-start justify-between gap-4 border-b border-[#3a3836] px-5 py-4">
        <div><div className="text-[10px] font-bold uppercase tracking-[.18em] text-[#b8a268]">Clubhouse navigation preview</div><h2 className="mt-1 text-xl font-semibold text-[#faf6e8]">All features</h2><p className="mt-1 text-xs text-[#a8a3a0]">Every retained destination, plus clearly marked CRM staging tools.</p></div>
        <button type="button" aria-label="Close all features" className="nav-preview-control rounded-md p-2" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="sticky top-0 border-b border-[#3a3836] bg-[#1c1b1a] p-4">
        <label className="flex items-center gap-3 rounded-lg border border-[#4a4846] bg-[#0f0e0e] px-3">
          <Search size={16} className="text-[#a8a3a0]" />
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tools or routes" aria-label="Search all features" className="h-11 w-full bg-transparent text-sm text-[#faf6e8] outline-none placeholder:text-[#827c78]" />
          <kbd className="hidden rounded border border-[#4a4846] px-1.5 py-0.5 text-[10px] text-[#a8a3a0] sm:inline">SEARCH</kbd>
        </label>
        <div className="mt-2 text-[11px] text-[#a8a3a0]">{filtered.length} destinations · {role === 'manager' ? 'Manager menu remains limited to admin destinations' : 'Owner catalog includes owner-only destinations'}</div>
      </div>
      <div className="p-3">
        {!grouped.length && <div className="p-8 text-center text-sm text-[#a8a3a0]">No matching tools. Try a different search.</div>}
        {grouped.map(([group, features]) => <section key={group} className="mb-3">
          <h3 className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-[.16em] text-[#b8a268]">{group}</h3>
          {features.map((feature) => {
            const ownerOnly = role === 'manager' && (OWNER_HREFS.has(feature.href) || feature.href.startsWith('/owner/'));
            return <button key={`${feature.label}:${feature.href}`} type="button" onClick={() => onNavigate(feature)} className="nav-feature-row flex w-full items-start justify-between gap-3 rounded-md px-3 py-3 text-left">
              <span className="min-w-0"><span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#faf6e8]">{feature.label}
                {feature.staging && <span className="rounded border border-[#b8a268]/45 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#f1e5ad]">Staging only</span>}
                {ownerOnly && <span className="rounded border border-[#a8a3a0]/35 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#a8a3a0]">Owner only</span>}
              </span><span className="mt-1 block text-xs leading-relaxed text-[#a8a3a0]">{feature.detail}</span><code className="mt-1 block break-all text-[10px] text-[#827c78]">{feature.href.split('?')[0]}</code></span>
              <ArrowLeft size={14} className="mt-1 shrink-0 rotate-180 text-[#b8a268]" />
            </button>;
          })}
        </section>)}
      </div>
      <footer className="border-t border-[#3a3836] px-5 py-3 text-[11px] text-[#a8a3a0]">Previewing another role is a visual navigation demo only. It does not grant or change access.</footer>
    </section>
  </div>;
}

function Destination({ pathname, onBack }: { pathname: string; onBack: () => void }) {
  const lookupPath = pathname.replace('/admin/marketing?', '/owner/marketing?');
  const feature = FEATURES.find((item) => item.href === lookupPath)
    ?? FEATURES.find((item) => normalizeHref(item.href) === normalizeHref(pathname));
  const title = feature?.label ?? labelFor(pathname);
  const route = pathname || '/owner/members';
  const crmView = pathname.startsWith('/crm-staging');
  return <div className="nav-destination">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="text-[10px] font-bold uppercase tracking-[.17em] text-[#b8a268]">{crmView ? 'Staging destination' : 'Existing screen retained'}</div>
      <button type="button" onClick={onBack} className="nav-preview-control inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold"><ArrowLeft size={14} /> Back to Members</button>
    </div>
    <section className="nav-destination-card">
      <h1 className="m-0 text-2xl font-semibold text-[#faf6e8]" style={{ fontFamily: "'Oswald', sans-serif" }}>{title}</h1>
      <p className="mt-3 text-sm leading-relaxed text-[#b0aba8]">
        {crmView
          ? 'CRM redesign and lead-calendar tools are staging-only in this navigation preview. This is not integrated or published production access.'
          : 'The existing screen and its layout are retained. This destination-only panel is a navigation placeholder—not a recreation of the existing page.'}
      </p>
      {feature?.detail && <p className="mt-2 text-sm text-[#faf6e8]">{feature.detail}</p>}
      {(pathname.includes('schedule') || title.toLowerCase().includes('calendar')) && <p className="mt-3 rounded-md border border-[#4a4846] bg-[#1c1b1a] px-3 py-2 text-xs text-[#f1e5ad]">Calendar distinction: lead appointment calendars, marketing campaign calendar, and member Session Schedule are separate tools.</p>}
      <div className="mt-5 border-t border-[#3a3836] pt-4"><div className="text-[10px] font-bold uppercase tracking-[.14em] text-[#a8a3a0]">Existing entry route</div><code className="mt-1 block break-all text-xs text-[#f1e5ad]">{route.split('?')[0]}</code>
        {route.includes('?') && <p className="mt-2 text-xs text-[#b0aba8]">Then choose {title} within that workspace. This preview demonstrates a direct navigation shortcut; that shortcut is not implemented in the working application.</p>}
      </div>
      <div className="mt-4 text-[11px] text-[#a8a3a0]">No API requests, database operations, or data changes are performed in this preview.</div>
    </section>
  </div>;
}

function Screen({ variant }: { variant: Variant }) {
  const pathname = usePathname();
  const router = useRouter();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [role, setRole] = useState<'owner' | 'manager'>('owner');
  const isMembers = normalizeHref(pathname) === '/owner/members';
  return <div className="clubhouse-preview" onClickCapture={(event) => {
    const anchor = (event.target as HTMLElement).closest('a[href]');
    if (anchor?.getAttribute('href')?.match(/^(tel:|mailto:)/)) event.preventDefault();
  }}>
    <PortalShell role={variant === 'proposed' && role === 'manager' ? 'admin' : 'owner'} email="owner@infinitehitting.example" userName={role === 'manager' ? 'Facility Manager' : 'Clubhouse Owner'} locationName="Infinite Hitting · Frisco"
      groupedNavigation={variant === 'proposed'} previewLabel={variant === 'current'} previewRole={role}
      onRoleChange={(nextRole) => { setRole(nextRole); router.push(nextRole === 'manager' ? '/admin/crm' : '/owner/members'); }} onOpenCatalog={() => setCatalogOpen(true)}>
      {isMembers ? <MembersContent /> : /^\/(?:owner|admin)\/marketing$/.test(normalizeHref(pathname)) ? <MarketingContent preview /> : <Destination pathname={pathname} onBack={() => router.back()} />}
    </PortalShell>
    {variant === 'proposed' && catalogOpen && <Catalog role={role} onClose={() => setCatalogOpen(false)} onNavigate={(feature) => { setCatalogOpen(false); router.push(feature.href); }} />}
  </div>;
}

const DEMO_MEMBERS = [
  { id: 'd01', kidId: 'k01', name: 'Jake Martinez', age: '12U', parent: 'Carlos Martinez', parentEmail: 'carlos@example.com', parentPhone: '(312) 555-0101', program: 'Unlimited Monthly', planType: 'eft' as const, status: 'active', engagementScore: 92, churnRisk: 'low' as const, lastSession: '2d ago', nextCharge: 'Jun 1', mrr: 280, lifetime: 3920, joinedDate: 'Jan 2025', cardLast4: '4242', cardBrand: 'Visa', cardExpMonth: 12, cardExpYear: 2029 },
  { id: 'd02', kidId: 'k02', name: 'Tyler Johnson', age: '14U', parent: 'Brad Johnson', parentEmail: 'brad@example.com', parentPhone: '(312) 555-0102', program: 'Team Training', planType: 'eft' as const, status: 'active', engagementScore: 60, churnRisk: 'high' as const, lastSession: '23d ago', nextCharge: 'Jun 5', mrr: 450, lifetime: 5480, joinedDate: 'Mar 2024', cardLast4: '5555', cardBrand: 'Mastercard', cardExpMonth: 6, cardExpYear: 2028, riskReason: '23 days since last session.' },
  { id: 'd03', kidId: 'k03', name: 'Marcus Williams', age: '10U', parent: 'Darius Williams', parentEmail: 'darius@example.com', parentPhone: '(312) 555-0103', program: 'Unlimited Monthly', planType: 'eft' as const, status: 'active', engagementScore: 41, churnRisk: 'high' as const, lastSession: '28d ago', nextCharge: 'Overdue', mrr: 280, lifetime: 1680, joinedDate: 'Sep 2024', cardLast4: null, cardBrand: null, cardExpMonth: null, cardExpYear: null, riskReason: '28 days without a session plus a failed payment.' },
  { id: 'd04', kidId: 'k04', name: 'Ryan Chen', age: '11U', parent: 'David Chen', parentEmail: 'david@example.com', parentPhone: '(312) 555-0104', program: '8-Pack Lessons', planType: 'otc' as const, status: 'active', engagementScore: 85, churnRisk: 'low' as const, lastSession: '5d ago', nextCharge: '—', mrr: 0, lifetime: 1280, joinedDate: 'Feb 2025', cardLast4: null, cardBrand: null, cardExpMonth: null, cardExpYear: null },
  { id: 'd05', kidId: 'k05', name: 'Ethan Brooks', age: '13U', parent: 'Kevin Brooks', parentEmail: 'kevin@example.com', parentPhone: '(312) 555-0105', program: 'Cage Rental Monthly', planType: 'eft' as const, status: 'active', engagementScore: 63, churnRisk: 'medium' as const, lastSession: '16d ago', nextCharge: 'Jun 3', mrr: 120, lifetime: 960, joinedDate: 'Jul 2024', cardLast4: '4444', cardBrand: 'Mastercard', cardExpMonth: 8, cardExpYear: 2026, riskReason: 'Attendance dropped significantly vs prior months.' },
  { id: 'd06', kidId: 'k06', name: 'Noah Patel', age: '11U', parent: 'Raj Patel', parentEmail: 'raj@example.com', parentPhone: '(312) 555-0106', program: 'Unlimited Monthly', planType: 'eft' as const, status: 'active', engagementScore: 55, churnRisk: 'medium' as const, lastSession: '15d ago', nextCharge: 'Jun 8', mrr: 280, lifetime: 2240, joinedDate: 'Jun 2024', cardLast4: '1234', cardBrand: 'Visa', cardExpMonth: 8, cardExpYear: 2027 },
  { id: 'd07', kidId: 'k07', name: 'Logan Scott', age: '9U', parent: 'James Scott', parentEmail: 'james@example.com', parentPhone: null, program: '4-Pack Lessons', planType: 'otc' as const, status: 'active', engagementScore: 78, churnRisk: 'low' as const, lastSession: '4d ago', nextCharge: '—', mrr: 0, lifetime: 720, joinedDate: 'Mar 2025', cardLast4: null, cardBrand: null, cardExpMonth: null, cardExpYear: null },
  { id: 'd08', kidId: 'k08', name: 'Aiden Torres', age: '12U', parent: 'Maria Torres', parentEmail: 'maria@example.com', parentPhone: '(312) 555-0108', program: 'Team Training', planType: 'eft' as const, status: 'active', engagementScore: 88, churnRisk: 'low' as const, lastSession: '1d ago', nextCharge: 'Jun 2', mrr: 450, lifetime: 4050, joinedDate: 'Apr 2024', cardLast4: '9876', cardBrand: 'Amex', cardExpMonth: 3, cardExpYear: 2030 },
];

export function NavigationPreview({ variant }: { variant: Variant }) {
  return <PreviewRouter><Screen variant={variant} /></PreviewRouter>;
}
