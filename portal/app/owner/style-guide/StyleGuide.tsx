'use client';

import { ShareReview } from './ShareReview';
import { Comparison } from '@/components/dashboard-review/Comparison';
import { Bell, Inbox, Plus, Search, Settings, Trash2, TrendingUp, Users } from 'lucide-react';
import { useState } from 'react';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import {
  Badge, BallLoader, Button, Card, CardHeader, CardSectionLabel, Drawer, EmptyState, IconButton, Input, LinkButton,
  Loader, LoaderPill, Modal, PasswordInput, Pill, ProgressBar, Select, Skeleton, SkeletonText, Spinner, StatTile, Switch,
  Table, Tabs, Td, TextArea, Th, Toast, ToastProvider, Tooltip, Tr, useToast, type TabItem,
} from '@/components/ui';

const SWATCHES: Array<[string, string]> = [
  ['Canvas', '--ui-canvas'], ['Surface 1', '--ui-surface-1'], ['Surface 2', '--ui-surface-2'], ['Surface 3', '--ui-surface-3'],
  ['Table head', '--ui-table-head-bg'], ['Raised', '--ui-raised-strong'],
  ['Rail', '--ui-rail'], ['Rail active', '--ui-rail-active-bg'], ['Rail gold', '--ui-rail-gold'], ['Brand mark', '--ui-brand-bg'],
  ['Topbar', '--ui-topbar'], ['Topbar border', '--ui-topbar-border'],
  ['Primary CTA', '--ui-cta-from'], ['CTA text', '--ui-cta-text'],
  ['Featured card', '--ui-featured-bg'], ['Featured text', '--ui-featured-text'], ['Perf badge', '--ui-perf-bg'],
  ['Border', '--ui-border'], ['Border strong', '--ui-border-strong'],
  ['Text', '--ui-text'], ['Text 2', '--ui-text-2'], ['Text 3', '--ui-text-3'],
  ['Accent', '--ui-accent'], ['Accent deep', '--ui-accent-deep'], ['Focus', '--ui-focus'],
  ['Success', '--ui-success'], ['Warning', '--ui-warning'], ['Danger', '--ui-danger'], ['Info', '--ui-info'],
];

type TabKey = 'overview' | 'members' | 'billing' | 'archived';
const TABS: TabItem<TabKey>[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'members', label: 'Members', count: 128 },
  { value: 'billing', label: 'Billing' },
  { value: 'archived', label: 'Archived', disabled: true },
];

const ROWS = [
  { name: 'Jordan Ellis', plan: 'Elite Annual', status: 'Active', tone: 'success' as const, amount: '$189.00' },
  { name: 'Riley Chen', plan: 'Monthly 8-pack', status: 'Past due', tone: 'danger' as const, amount: '$96.00' },
  { name: 'Sam Ortiz', plan: 'Summer camp', status: 'Paused', tone: 'warning' as const, amount: '$0.00' },
];

function ThemePane({ theme }: { theme: 'dark' | 'light' }) {
  const [tab, setTab] = useState<TabKey>('overview');
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [selected, setSelected] = useState(ROWS[0].name);
  const [sort, setSort] = useState<'ascending' | 'descending'>('ascending');
  const toast = useToast();
  const rows = [...ROWS].sort((a, b) => (sort === 'ascending' ? 1 : -1) * a.name.localeCompare(b.name));

  return (
    <div data-theme={theme} className="ui-guide-theme">
      <section className="ui-guide-section">
        <h3>{theme === 'dark' ? 'Obsidian & Gold — Dark (default)' : 'Obsidian & Gold — Light'} · colour tokens</h3>
        <div className="ui-guide-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
          {SWATCHES.map(([label, token]) => (
            <div key={token} className="ui-guide-swatch"><i style={{ background: `var(${token})` }} /><b>{label}</b><code>{token}</code></div>
          ))}
        </div>
      </section>

      <section className="ui-guide-section">
        <h3>Buttons</h3>
        <div className="ui-guide-row">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" icon={<Trash2 size={14} />}>Delete</Button>
          <Button disabled>Disabled</Button>
          <Button loading={busy} loadingLabel="Saving…" onClick={() => { setBusy(true); window.setTimeout(() => setBusy(false), 1600); }}>Save changes</Button>
          <LinkButton href="#kit" variant="secondary" size="sm">Link button</LinkButton>
        </div>
        <div className="ui-guide-row">
          <Button size="sm" variant="secondary">Small</Button>
          <Button size="md" variant="secondary">Medium</Button>
          <Button size="lg" variant="secondary">Large</Button>
          <IconButton label="Search" icon={<Search size={16} />} />
          <IconButton label="Settings" variant="secondary" icon={<Settings size={16} />} />
          <IconButton label="Add" variant="primary" icon={<Plus size={16} />} />
          <IconButton label="Notifications" icon={<Bell size={16} />} disabled />
          <IconButton label="Working" icon={<Bell size={16} />} loading />
        </div>
      </section>

      <section className="ui-guide-section">
        <h3>Cards, panels &amp; stat tiles</h3>
        <div className="ui-guide-grid">
          <StatTile label="Active members" value="412" icon={<Users size={15} />} trend={{ direction: 'up', text: '+12' }} footnote="vs last month" />
          <StatTile label="Monthly revenue" value="$48.2k" accent trend={{ direction: 'up', text: '4.1%' }} />
          <StatTile label="Past due" value="7" unit="accounts" icon={<TrendingUp size={15} />} trend={{ direction: 'down', text: '-2' }} />
        </div>
        <div className="ui-guide-grid">
          <Card accent>
            <CardHeader title="Card with accent" subtitle="Frosted glass surface" action={<Badge tone="accent">New</Badge>} />
            <p style={{ marginTop: 12, fontSize: 13, color: 'var(--ui-text-2)' }}>Body copy sits on the secondary text tone.</p>
          </Card>
          <Card solid padding="sm" interactive tabIndex={0} data-clickable>
            <CardSectionLabel>Interactive card</CardSectionLabel>
            <p style={{ marginTop: 8, fontSize: 13 }}>Hover lifts the card; keyboard focus shows the ring.</p>
          </Card>
        </div>
      </section>

      <section className="ui-guide-section">
        <h3>Form fields</h3>
        <div className="ui-guide-grid">
          <Input id={`${theme}-name`} label="Full name" placeholder="Jordan Ellis" helper="As it appears on the account." />
          <Input id={`${theme}-email`} label="Email" defaultValue="not-an-email" error="Enter a valid email address." />
          <PasswordInput id={`${theme}-pw`} label="Password" defaultValue="secret-value" />
          <Select id={`${theme}-plan`} label="Plan" defaultValue="annual"><option value="monthly">Monthly</option><option value="annual">Annual</option></Select>
          <TextArea id={`${theme}-notes`} label="Notes" optional placeholder="Anything the coach should know" />
          <Input id={`${theme}-disabled`} label="Disabled" disabled defaultValue="Read only" />
        </div>
        <div className="ui-guide-row">
          <label className="ui-guide-row" style={{ gap: 10, fontSize: 13 }}>
            <Switch checked={on} onCheckedChange={setOn} aria-label="Email reminders" /> Email reminders
          </label>
          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}><input type="checkbox" defaultChecked /> Checkbox</label>
          <ThemeToggle />
          <ThemeToggle compact />
        </div>
      </section>

      <section className="ui-guide-section">
        <h3>Badges &amp; pills</h3>
        <div className="ui-guide-row">
          <Badge>Neutral</Badge><Badge tone="accent">Accent</Badge><Badge tone="success">Success</Badge>
          <Badge tone="warning">Warning</Badge><Badge tone="danger">Danger</Badge><Badge tone="info">Info</Badge>
          <Pill tone="success" dot>Active</Pill><Pill tone="danger" dot>Past due</Pill><Pill tone="accent">Elite</Pill>
        </div>
      </section>

      <section className="ui-guide-section">
        <h3>Tabs &amp; table</h3>
        <Tabs label={`Example tabs (${theme})`} items={TABS} value={tab} onChange={setTab} idBase={`${theme}-tabs`} />
        <Table caption={`Example members (${theme})`}>
          <thead><tr><Th sort={sort} onSort={() => setSort(sort === 'ascending' ? 'descending' : 'ascending')}>Member</Th><Th>Plan</Th><Th>Status</Th><Th align="right">Amount</Th></tr></thead>
          <tbody>
            {rows.map(row => (
              <Tr key={row.name} onClick={() => setSelected(row.name)} selected={selected === row.name}>
                <Td style={{ fontWeight: 600 }}>{row.name}</Td><Td>{row.plan}</Td><Td><Pill tone={row.tone} dot>{row.status}</Pill></Td><Td align="right">{row.amount}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </section>

      <section className="ui-guide-section">
        <h3>Overlays, tooltip &amp; toast</h3>
        <div className="ui-guide-row">
          <Button variant="secondary" onClick={() => setModal(true)}>Open modal</Button>
          <Button variant="secondary" onClick={() => setDrawer(true)}>Open drawer</Button>
          <Button variant="secondary" onClick={() => toast({ title: 'Changes saved', description: 'The plan was updated.', tone: 'success' })}>Show toast</Button>
          <Tooltip content="Tooltips appear on hover and keyboard focus."><Button variant="ghost">Hover for tooltip</Button></Tooltip>
        </div>
        <div className="ui-guide-grid">
          <Toast title="Card declined" description="Ask the parent to update their card." tone="danger" />
          <Toast title="Heads up" description="Two sessions overlap on Friday." tone="warning" />
        </div>
        <Modal theme={theme} open={modal} onClose={() => setModal(false)} title="Pause membership" description="Billing stops until the membership is resumed." footer={<><Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button><Button onClick={() => setModal(false)}>Pause</Button></>}>
          <Input id={`${theme}-reason`} label="Reason" placeholder="Injury, travel…" />
        </Modal>
        <Drawer theme={theme} open={drawer} onClose={() => setDrawer(false)} title="Member details" description="Side sheet for quick edits.">
          <SkeletonText lines={4} />
        </Drawer>
      </section>

      <section className="ui-guide-section">
        <h3>Empty state</h3>
        <EmptyState icon={<Inbox size={20} />} title="No messages yet" action={<Button size="sm" variant="secondary">Compose</Button>}>
          When parents reply, their messages show up here.
        </EmptyState>
      </section>

      <section className="ui-guide-section">
        <h3>Loader &amp; skeletons</h3>
        <div className="ui-guide-row" style={{ gap: 20 }}>
          <Spinner /> <Spinner size={20} /> <BallLoader size="inline" label="Loading" /> <LoaderPill>Saving changes…</LoaderPill>
        </div>
        <Loader size="panel" label="Loading members" />
        <div className="ui-guide-row" style={{ alignItems: 'flex-start' }}>
          <Skeleton circle w={40} h={40} />
          <div style={{ flex: 1 }}><SkeletonText lines={3} /></div>
        </div>
        <ProgressBar active inline />
      </section>
    </div>
  );
}

export function StyleGuide() {
  return (
    <ToastProvider>
      <div id="kit" style={{ padding: 24, display: 'grid', gap: 20 }}>
        <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <p className="ui-section-label">Internal · staff only</p>
            <h1 className="font-display" style={{ margin: '6px 0 0', fontSize: 30, color: 'var(--ui-text-bright)' }}>Portal design system</h1>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--ui-text-2)' }}>Every shared component in both themes. Your own theme preference:</p>
          </div>
          <ThemeToggle />
        </header>
        <ShareReview />
        <Comparison />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(560px, 100%), 1fr))', gap: 20 }}>
          <ThemePane theme="dark" />
          <ThemePane theme="light" />
        </div>
      </div>
    </ToastProvider>
  );
}
