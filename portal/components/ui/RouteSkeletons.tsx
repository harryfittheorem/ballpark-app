import type { ReactNode } from 'react';
import { BallLoader, Skeleton } from './Loader';

/**
 * Page-shaped route loading screens. Each one mirrors the layout of the page
 * that is coming (stat tiles, tables, profile, calendar, inbox, form) and
 * carries the shared baseball loader, so a click shows the next page's shape
 * immediately instead of a blank screen. Server-safe: no hooks.
 */

function Header({ label, actions = 1 }: { label: string; actions?: number }) {
  return <div className="ui-rs-head">
    <div className="ui-rs-title"><Skeleton w={120} h={10} /><Skeleton w={260} h={26} /></div>
    <div className="ui-rs-actions">
      <BallLoader size="inline" label={label} />
      {Array.from({ length: actions }, (_, i) => <Skeleton key={i} w={112} h={36} />)}
    </div>
  </div>;
}

function Rows({ count = 6, columns = 5 }: { count?: number; columns?: number }) {
  return <div className="ui-rs-table" aria-hidden="true">
    <div className="ui-rs-tr ui-rs-th">{Array.from({ length: columns }, (_, i) => <Skeleton key={i} w={i === 0 ? '60%' : '45%'} h={9} />)}</div>
    {Array.from({ length: count }, (_, r) => <div key={r} className="ui-rs-tr">
      {Array.from({ length: columns }, (_, i) => i === 0
        ? <span key={i} className="ui-rs-person"><Skeleton w={30} h={30} circle /><Skeleton w="70%" h={12} /></span>
        : <Skeleton key={i} w={`${50 + ((r + i) % 3) * 15}%`} h={12} />)}
    </div>)}
  </div>;
}

function Tiles({ count = 4 }: { count?: number }) {
  return <div className="ui-rs-tiles" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <div key={i} className="ui-rs-card"><Skeleton w={90} h={9} /><Skeleton w="55%" h={28} /><Skeleton w="40%" h={9} /></div>)}
  </div>;
}

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return <div className="ui-rs" role="status" aria-busy="true" aria-label={label}>{children}</div>;
}

/** Dashboards: KPI tiles, a chart panel and a short table. */
export function DashboardSkeleton({ label = 'Loading dashboard' }: { label?: string }) {
  return <Frame label={label}>
    <Header label={label} actions={2} />
    <Tiles count={4} />
    <div className="ui-rs-split">
      <div className="ui-rs-card ui-rs-chart"><Skeleton w={140} h={12} /><div className="ui-rs-bars">{[45, 62, 38, 70, 55, 82, 64, 90].map((h, i) => <Skeleton key={i} w="100%" h={`${h}%`} />)}</div></div>
      <div className="ui-rs-card"><Skeleton w={120} h={12} />{[0, 1, 2, 3].map(i => <div key={i} className="ui-rs-line"><Skeleton w={28} h={28} circle /><Skeleton w="65%" h={11} /></div>)}</div>
    </div>
    <Rows count={4} />
  </Frame>;
}

/** Lists and reports: toolbar with filters, then a table. */
export function TableSkeleton({ label = 'Loading', tiles = 0, columns = 5, rows = 8 }: { label?: string; tiles?: number; columns?: number; rows?: number }) {
  return <Frame label={label}>
    <Header label={label} />
    {tiles > 0 && <Tiles count={tiles} />}
    <div className="ui-rs-toolbar" aria-hidden="true"><Skeleton w={260} h={36} /><Skeleton w={120} h={36} /><Skeleton w={120} h={36} /></div>
    <Rows count={rows} columns={columns} />
  </Frame>;
}

/** Person or record detail: profile header, tabs and two columns of cards. */
export function DetailSkeleton({ label = 'Loading profile' }: { label?: string }) {
  return <Frame label={label}>
    <div className="ui-rs-card ui-rs-profile" aria-hidden="true">
      <Skeleton w={64} h={64} circle />
      <div className="ui-rs-title"><Skeleton w={220} h={24} /><Skeleton w={300} h={11} /></div>
      <BallLoader size="inline" label={label} />
    </div>
    <div className="ui-rs-tabs" aria-hidden="true">{[90, 110, 80, 120].map(w => <Skeleton key={w} w={w} h={13} />)}</div>
    <div className="ui-rs-split">
      <div className="ui-rs-card">{[0, 1, 2, 3, 4].map(i => <div key={i} className="ui-rs-kv"><Skeleton w={100} h={10} /><Skeleton w="45%" h={12} /></div>)}</div>
      <div className="ui-rs-card">{[0, 1, 2].map(i => <div key={i} className="ui-rs-line"><Skeleton w={36} h={36} /><Skeleton w="70%" h={11} /></div>)}</div>
    </div>
  </Frame>;
}

/** Calendars: date controls and a week grid. */
export function ScheduleSkeleton({ label = 'Loading schedule' }: { label?: string }) {
  return <Frame label={label}>
    <Header label={label} actions={2} />
    <div className="ui-rs-toolbar" aria-hidden="true"><Skeleton w={36} h={36} /><Skeleton w={180} h={36} /><Skeleton w={36} h={36} /><Skeleton w={220} h={36} /></div>
    <div className="ui-rs-card ui-rs-week" aria-hidden="true">
      {Array.from({ length: 7 }, (_, d) => <div key={d} className="ui-rs-day">
        <Skeleton w="60%" h={10} />
        {Array.from({ length: 2 + (d % 3) }, (_, i) => <Skeleton key={i} w="100%" h={36 + ((d + i) % 2) * 20} />)}
      </div>)}
    </div>
  </Frame>;
}

/** Inboxes and CRM: conversation list beside a thread. */
export function InboxSkeleton({ label = 'Loading conversations' }: { label?: string }) {
  return <Frame label={label}>
    <Header label={label} />
    <div className="ui-rs-inbox" aria-hidden="true">
      <div className="ui-rs-card">{Array.from({ length: 7 }, (_, i) => <div key={i} className="ui-rs-line"><Skeleton w={34} h={34} circle /><div className="ui-rs-title"><Skeleton w="55%" h={11} /><Skeleton w="85%" h={9} /></div></div>)}</div>
      <div className="ui-rs-card ui-rs-thread">
        {[62, 48, 70, 40].map((w, i) => <Skeleton key={i} w={`${w}%`} h={44} className={i % 2 ? 'ui-rs-mine' : ''} />)}
        <Skeleton w="100%" h={80} />
      </div>
    </div>
  </Frame>;
}

/** Forms and settings: stacked labelled fields. */
export function FormSkeleton({ label = 'Loading', fields = 6 }: { label?: string; fields?: number }) {
  return <Frame label={label}>
    <Header label={label} actions={0} />
    <div className="ui-rs-card ui-rs-form" aria-hidden="true">
      {Array.from({ length: fields }, (_, i) => <div key={i} className="ui-rs-kv"><Skeleton w={120} h={10} /><Skeleton w="100%" h={40} /></div>)}
      <Skeleton w={160} h={40} />
    </div>
  </Frame>;
}
