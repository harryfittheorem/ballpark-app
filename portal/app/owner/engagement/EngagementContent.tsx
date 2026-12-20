'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { PageHeader, KPICard, Chip, OTable } from '@/components/owner/ui';
import type { TableColumn } from '@/components/owner/ui';
import { Activity, AlertTriangle, Users } from 'lucide-react';
import type { OwnerMember } from '@/lib/supabase/ownerQueries';
import { playerHref } from '@/lib/playerLinks';

type InactivityBucket = 'active' | 'warn7' | 'warn14' | 'warn30' | 'inactive';

function getBucket(days: number | null): InactivityBucket {
  if (days === null) return 'inactive';
  if (days <= 7) return 'active';
  if (days <= 14) return 'warn7';
  if (days <= 21) return 'warn14';
  if (days <= 25) return 'warn30';
  return 'inactive';
}

const BUCKET_LABEL: Record<InactivityBucket, string> = {
  active: 'Active (≤7d)',
  warn7:  'Warning (7–14d)',
  warn14: 'Alert (14–21d)',
  warn30: 'At Risk (21–25d)',
  inactive: 'Inactive (25d+ or none)',
};

const BUCKET_COLOR: Record<InactivityBucket, 'success' | 'warning' | 'danger' | 'default'> = {
  active: 'success',
  warn7: 'default',
  warn14: 'warning',
  warn30: 'danger',
  inactive: 'danger',
};

type Filter = 'all' | 'outreach' | InactivityBucket;

const OUTREACH: InactivityBucket[] = ['warn14', 'warn30', 'inactive'];

type Row = {
  id: string;
  name: string;
  age: string;
  engagement: number;
  lastSession: string;
  lastActive: string;
  status: string;
  bucket: InactivityBucket;
  href: string | null;
};

export function EngagementContent({ members }: { members: OwnerMember[] }) {
  const [filter, setFilter] = useState<Filter>('all');

  const rows: Row[] = useMemo(() =>
    members
      .filter(m => m.status !== 'cancelled')
      .map(m => ({
        id: m.id,
        name: m.name,
        age: m.age,
        engagement: m.engagementScore,
        lastSession: m.lastSession,
        lastActive: m.lastActive,
        status: m.status,
        bucket: getBucket(m.daysSinceLastSession ?? null),
        href: playerHref({ kidId: m.kidId }),
      })),
    [members],
  );

  const counts = useMemo(() => {
    const c: Record<InactivityBucket, number> = { active: 0, warn7: 0, warn14: 0, warn30: 0, inactive: 0 };
    rows.forEach(r => { c[r.bucket]++; });
    return c;
  }, [rows]);

  const filtered = filter === 'all' ? rows
    : rows.filter(r => filter === 'outreach' ? OUTREACH.includes(r.bucket) : r.bucket === filter);
  const avgEngagement = rows.length > 0
    ? Math.round(rows.reduce((s, r) => s + r.engagement, 0) / rows.length)
    : 0;
  const inactiveCount = counts.warn14 + counts.warn30 + counts.inactive;
  // const alertCount = counts.warn30 + counts.inactive; // used by the hidden alert

  const columns: TableColumn<Row>[] = [
    {
      key: 'name',
      label: 'Member',
      render: (row) => row.href
        ? <Link href={row.href} style={{ color: brand.gold, textDecoration: 'underline', textUnderlineOffset: 3 }}>{row.name}</Link>
        : <span>{row.name}</span>,
    },
    { key: 'age', label: 'Division' },
    {
      key: 'engagement',
      label: 'Engagement',
      render: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ width: 60, height: 6, background: brand.border, borderRadius: 3, overflow: 'hidden' }}>
            <div className="gx-grow-x" style={{ width: `${row.engagement}%`, height: '100%', borderRadius: 3, background: row.engagement >= 70 ? brand.success : row.engagement >= 50 ? brand.warning : brand.danger }} />
          </div>
          <span style={{ fontFamily: fonts.mono, fontSize: 12 }}>{row.engagement}</span>
        </div>
      ),
    },
    { key: 'lastSession', label: 'Last Session' },
    { key: 'lastActive', label: 'Last App Open' },
    {
      key: 'bucket',
      label: 'Status',
      render: (row) => <Chip color={BUCKET_COLOR[row.bucket]} size="sm">{BUCKET_LABEL[row.bucket]}</Chip>,
    },
  ];

  const filterBtns: Array<{ key: Filter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: rows.length },
    { key: 'active', label: 'Active', count: counts.active },
    { key: 'warn7', label: '7–14d', count: counts.warn7 },
    { key: 'warn14', label: '14–21d', count: counts.warn14 },
    { key: 'warn30', label: '21–25d', count: counts.warn30 },
    { key: 'inactive', label: '25d+', count: counts.inactive },
  ];

  return (
    <div>
      <PageHeader title="App Activity & Engagement" subtitle="Members grouped by days since their last completed session" />

      <div style={{ padding: '0 24px 24px' }}>
        {/* Hidden for now: engagement definition box (the page subtitle covers it).
        <OCard style={{ marginBottom: 20, padding: '12px 16px', background: 'rgba(180,148,42,0.07)', borderLeft: `4px solid ${brand.gold}` }}>
          <details style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.6 }}>
            <summary style={{ color: brand.gold, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>How engagement is measured</summary>
            Status is based on days since the last completed session:&nbsp;
            <strong style={{ color: brand.success }}>Active</strong> (≤7 days) ·&nbsp;
            <strong style={{ color: brand.textMuted }}>Warning</strong> (8–14) ·&nbsp;
            <strong style={{ color: brand.warning }}>Alert</strong> (15–21) ·&nbsp;
            <strong style={{ color: brand.danger }}>At Risk</strong> (22–25) ·&nbsp;
            <strong style={{ color: brand.danger }}>Inactive</strong> (over 25, or no session yet).
            Alert, At Risk and Inactive members are flagged for outreach. The 0–100 score also weighs app opens and re-evaluations.
          </details>
        </OCard>
        */}

        {/* KPI row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16, marginBottom: 24 }}>
          <KPICard label="Avg Engagement" value={`${avgEngagement}/100`} icon={Activity} color={avgEngagement >= 70 ? 'success' : avgEngagement >= 50 ? 'warning' : 'danger'} />
          <KPICard label="Active (≤7d)" value={String(counts.active)} icon={Users} color="success" active={filter === 'active'} onClick={() => setFilter(filter === 'active' ? 'all' : 'active')} />
          <KPICard label="Needs Outreach" value={String(inactiveCount)} icon={AlertTriangle} color={inactiveCount > 0 ? 'warning' : 'default'} active={filter === 'outreach'} onClick={() => setFilter(filter === 'outreach' ? 'all' : 'outreach')} />
          {/* Hidden for now (repeats the alert below; restore TrendingUp import too): <KPICard label="Urgent Alerts" value={String(alertCount)} icon={TrendingUp} color={alertCount > 0 ? 'danger' : 'default'} href="/owner/at-risk" /> */}
        </div>

        {/* Hidden for now: inactivity alert (repeats the Needs Outreach card).
        {alertCount > 0 && (
          <OCard style={{ marginBottom: 20, borderLeft: `4px solid ${brand.danger}`, padding: '12px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <AlertTriangle size={16} color={brand.danger} />
              <div style={{ flex: 1, fontSize: 13, color: brand.text }}>
                <strong style={{ color: brand.danger }}>{alertCount} member{alertCount !== 1 ? 's' : ''}</strong> {alertCount === 1 ? 'has' : 'have'} no session in more than 21 days, or none recorded. Consider a personal call or re-engagement message.
              </div>
              <a href="/owner/at-risk" style={{ color: brand.goldDeep, fontSize: 12, fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 3 }}>View At-Risk →</a>
            </div>
          </OCard>
        )}
        */}

        {/* Filter tabs */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          {filterBtns.map(b => (
            <button
              key={b.key}
              onClick={() => setFilter(b.key)}
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                padding: '6px 14px', borderRadius: 20,
                border: `1px solid ${filter === b.key ? brand.goldDeep : brand.border}`,
                background: filter === b.key ? brand.goldDeep : brand.surface,
                color: filter === b.key ? brand.dark : brand.textMuted,
                fontFamily: fonts.display, fontWeight: 700, fontSize: 12,
                letterSpacing: 0.5, textTransform: 'uppercase', cursor: 'pointer',
              }}
            >
              {b.label}
              <span style={{ background: filter === b.key ? `${withAlpha(brand.dark, '33')}` : brand.surfaceAlt, borderRadius: 10, padding: '1px 6px', fontSize: 12 }}>
                {b.count}
              </span>
            </button>
          ))}
        </div>

        <OTable
          columns={columns}
          rows={filtered}
          onRowClick={row => row.href && (window.location.href = row.href)}
        />
      </div>
    </div>
  );
}
