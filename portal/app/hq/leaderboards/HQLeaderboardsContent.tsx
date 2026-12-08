'use client';

import { HQPageHeader } from '@/components/hq/HQPageHeader';
import { useState, type ElementType } from 'react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { TrendingUp, Users, DollarSign, Star, CheckSquare, MessageSquare, Award } from 'lucide-react';

type Metric = 'mrr' | 'members' | 'newMembers' | 'closingRate' | 'retention' | 'checklist' | 'reviews';
type SportFilter = 'all' | 'baseball' | 'softball';
type AgeFilter = 'all' | '8U' | '10U' | '12U' | '14U' | 'HS' | 'College';
type TabView = 'locations' | 'coaches';

interface Location {
  name: string;
  region: string;
  sport: SportFilter;
  ageGroups: AgeFilter[];
  mrr: number;
  members: number;
  newMembers: number;
  closingRate: number;
  retention: number;
  checklist: number;
  reviews: number;
}

interface CoachRow {
  name: string;
  location: string;
  avgRating: number;
  sessionsMtd: number;
  hireDate: string;
}

const LOCATIONS: Location[] = [
  { name: 'Chicago — Lincoln Park',  region: 'Midwest',   sport: 'baseball', ageGroups: ['8U','10U','12U','14U','HS'],    mrr: 97400,  members: 162, newMembers: 14, closingRate: 74, retention: 94, checklist: 98, reviews: 4.9 },
  { name: 'Dallas — Frisco',          region: 'South',     sport: 'baseball', ageGroups: ['10U','12U','14U','HS','College'], mrr: 88200,  members: 148, newMembers: 11, closingRate: 68, retention: 91, checklist: 95, reviews: 4.8 },
  { name: 'Atlanta — Alpharetta',     region: 'Southeast', sport: 'softball', ageGroups: ['8U','10U','12U','14U'],          mrr: 76500,  members: 134, newMembers: 9,  closingRate: 65, retention: 90, checklist: 92, reviews: 4.7 },
  { name: 'Houston — Sugar Land',     region: 'South',     sport: 'baseball', ageGroups: ['12U','14U','HS','College'],      mrr: 71200,  members: 126, newMembers: 8,  closingRate: 62, retention: 88, checklist: 89, reviews: 4.6 },
  { name: 'Phoenix — Scottsdale',     region: 'West',      sport: 'softball', ageGroups: ['8U','10U','12U','14U','HS'],     mrr: 65800,  members: 118, newMembers: 7,  closingRate: 59, retention: 87, checklist: 91, reviews: 4.8 },
  { name: 'Nashville — Brentwood',    region: 'South',     sport: 'baseball', ageGroups: ['8U','10U','12U'],                mrr: 61400,  members: 109, newMembers: 6,  closingRate: 57, retention: 85, checklist: 86, reviews: 4.5 },
  { name: 'Denver — Highlands Ranch', region: 'West',      sport: 'baseball', ageGroups: ['10U','12U','14U','HS'],          mrr: 58900,  members: 103, newMembers: 6,  closingRate: 55, retention: 84, checklist: 88, reviews: 4.6 },
  { name: 'Tampa — Westchase',        region: 'Southeast', sport: 'softball', ageGroups: ['8U','10U','12U','14U','HS'],     mrr: 54300,  members: 97,  newMembers: 5,  closingRate: 52, retention: 82, checklist: 83, reviews: 4.4 },
  { name: 'Charlotte — Ballantyne',   region: 'Southeast', sport: 'baseball', ageGroups: ['12U','14U','HS','College'],      mrr: 49800,  members: 89,  newMembers: 4,  closingRate: 50, retention: 81, checklist: 79, reviews: 4.3 },
  { name: 'Columbus — Dublin',        region: 'Midwest',   sport: 'baseball', ageGroups: ['8U','10U','12U'],                mrr: 44200,  members: 82,  newMembers: 3,  closingRate: 48, retention: 79, checklist: 76, reviews: 4.2 },
  { name: 'Raleigh — Cary',           region: 'Southeast', sport: 'softball', ageGroups: ['10U','12U','14U'],               mrr: 39600,  members: 74,  newMembers: 3,  closingRate: 44, retention: 77, checklist: 74, reviews: 4.1 },
  { name: 'Indianapolis — Carmel',    region: 'Midwest',   sport: 'baseball', ageGroups: ['8U','10U','12U','14U'],          mrr: 35100,  members: 66,  newMembers: 2,  closingRate: 41, retention: 74, checklist: 70, reviews: 4.0 },
];

const COACHES: CoachRow[] = [
  { name: 'Marcus Webb',     location: 'Chicago — Lincoln Park',  avgRating: 4.9, sessionsMtd: 48, hireDate: 'Mar 2022' },
  { name: 'Jordan Reyes',    location: 'Dallas — Frisco',          avgRating: 4.8, sessionsMtd: 44, hireDate: 'Jun 2021' },
  { name: 'Kayla Torres',    location: 'Atlanta — Alpharetta',     avgRating: 4.8, sessionsMtd: 41, hireDate: 'Jan 2023' },
  { name: 'Devon Clark',     location: 'Houston — Sugar Land',     avgRating: 4.7, sessionsMtd: 39, hireDate: 'Sep 2022' },
  { name: 'Ashley Nguyen',   location: 'Phoenix — Scottsdale',     avgRating: 4.7, sessionsMtd: 37, hireDate: 'Apr 2021' },
  { name: 'Tyler Brooks',    location: 'Nashville — Brentwood',    avgRating: 4.6, sessionsMtd: 35, hireDate: 'Jul 2023' },
  { name: 'Samantha Pierce', location: 'Denver — Highlands Ranch', avgRating: 4.6, sessionsMtd: 33, hireDate: 'Feb 2022' },
  { name: 'Chris Okafor',    location: 'Tampa — Westchase',        avgRating: 4.5, sessionsMtd: 31, hireDate: 'Nov 2023' },
  { name: 'Rachel Kim',      location: 'Charlotte — Ballantyne',   avgRating: 4.4, sessionsMtd: 28, hireDate: 'Aug 2022' },
  { name: 'James Sullivan',  location: 'Columbus — Dublin',        avgRating: 4.3, sessionsMtd: 25, hireDate: 'May 2021' },
];

const METRICS: { key: Metric; label: string; icon: ElementType; fmt: (v: number) => string }[] = [
  { key: 'mrr',         label: 'Monthly Revenue (MRR)',          icon: DollarSign,   fmt: v => `$${v.toLocaleString()}` },
  { key: 'members',     label: 'Active Members',                 icon: Users,        fmt: v => String(v) },
  { key: 'newMembers',  label: 'New Members MTD',                icon: TrendingUp,   fmt: v => String(v) },
  { key: 'closingRate', label: 'Eval Closing Rate (%)',           icon: TrendingUp,   fmt: v => `${v}%` },
  { key: 'retention',   label: 'Retention Rate (%)',             icon: Star,         fmt: v => `${v}%` },
  { key: 'checklist',   label: 'Daily Checklist Completion (%)', icon: CheckSquare,  fmt: v => `${v}%` },
  { key: 'reviews',     label: 'Avg Google Rating',              icon: MessageSquare,fmt: v => v.toFixed(1) },
];

const SPORTS: { key: SportFilter; label: string }[] = [
  { key: 'all', label: 'All Sports' },
  { key: 'baseball', label: 'Baseball' },
  { key: 'softball', label: 'Softball' },
];

const AGE_GROUPS: { key: AgeFilter; label: string }[] = [
  { key: 'all', label: 'All Ages' },
  { key: '8U', label: '8U' },
  { key: '10U', label: '10U' },
  { key: '12U', label: '12U' },
  { key: '14U', label: '14U' },
  { key: 'HS', label: 'HS' },
  { key: 'College', label: 'College' },
];

function medal(rank: number) {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return String(rank);
}

function StarRating({ rating }: { rating: number }) {
  const full = Math.floor(rating);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <span style={{ fontFamily: fonts.mono, fontWeight: 700, color: brand.gold }}>{rating.toFixed(1)}</span>
      <div style={{ display: 'flex', gap: 2 }}>
        {[1,2,3,4,5].map(i => (
          <Star key={i} size={10} color={i <= full ? brand.goldDeep : brand.border} fill={i <= full ? brand.goldDeep : 'none'} />
        ))}
      </div>
    </div>
  );
}

export function HQLeaderboardsContent() {
  const [tab, setTab] = useState<TabView>('locations');
  const [metric, setMetric] = useState<Metric>('mrr');
  const [sportFilter, setSportFilter] = useState<SportFilter>('all');
  const [ageFilter, setAgeFilter] = useState<AgeFilter>('all');

  const filteredLocations = LOCATIONS.filter(l => {
    if (sportFilter !== 'all' && l.sport !== sportFilter) return false;
    if (ageFilter !== 'all' && !l.ageGroups.includes(ageFilter)) return false;
    return true;
  });

  const metaObj = METRICS.find(m => m.key === metric)!;

  const sorted = [...filteredLocations]
    .sort((a, b) => b[metric] - a[metric])
    .map((l, i) => ({ ...l, rank: i + 1 }));

  const networkAvg = filteredLocations.length > 0 ? {
    mrr:         Math.round(filteredLocations.reduce((s, l) => s + l.mrr, 0) / filteredLocations.length),
    members:     Math.round(filteredLocations.reduce((s, l) => s + l.members, 0) / filteredLocations.length),
    newMembers:  Math.round(filteredLocations.reduce((s, l) => s + l.newMembers, 0) / filteredLocations.length),
    closingRate: Math.round(filteredLocations.reduce((s, l) => s + l.closingRate, 0) / filteredLocations.length),
    retention:   Math.round(filteredLocations.reduce((s, l) => s + l.retention, 0) / filteredLocations.length),
    checklist:   Math.round(filteredLocations.reduce((s, l) => s + l.checklist, 0) / filteredLocations.length),
    reviews:     parseFloat((filteredLocations.reduce((s, l) => s + l.reviews, 0) / filteredLocations.length).toFixed(1)),
  } : { mrr: 0, members: 0, newMembers: 0, closingRate: 0, retention: 0, checklist: 0, reviews: 0 };

  const filterChip = (active: boolean, onClick: () => void, label: string) => (
    <button
      key={label}
      onClick={onClick}
      style={{
        padding: '5px 12px', borderRadius: 16, fontSize: 11, fontWeight: 700,
        fontFamily: fonts.display, letterSpacing: 0.4, cursor: 'pointer',
        background: active ? brand.goldDeep : brand.surface,
        color: active ? brand.darker : brand.textMuted,
        border: `1px solid ${active ? brand.goldDeep : brand.border}`,
      }}
    >
      {label}
    </button>
  );

  return (
    <div style={{ padding: 28, maxWidth: 1200 }}>
      <HQPageHeader title="Network Leaderboards" subtitle={`${LOCATIONS.length} locations ranked by performance metric`} />

      {/* Tab switcher */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 24, background: brand.surfaceAlt, padding: 4, borderRadius: 10, width: 'fit-content', border: `1px solid ${brand.border}` }}>
        {([{ key: 'locations', label: 'Location Rankings', icon: TrendingUp }, { key: 'coaches', label: 'Coach Rankings', icon: Award }] as { key: TabView; label: string; icon: ElementType }[]).map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 16px', borderRadius: 7, fontSize: 12, fontWeight: 700,
              fontFamily: fonts.display, letterSpacing: 0.4, cursor: 'pointer', border: 'none',
              background: tab === t.key ? brand.goldDeep : 'transparent',
              color: tab === t.key ? brand.darker : brand.textMuted,
            }}
          >
            <t.icon size={13} />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'locations' && (
        <>
          {/* KPI summary row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14, marginBottom: 24 }}>
            {([
              { label: 'Network MRR', value: `$${filteredLocations.reduce((s, l) => s + l.mrr, 0).toLocaleString()}`, icon: DollarSign as ElementType },
              { label: 'Total Members', value: String(filteredLocations.reduce((s, l) => s + l.members, 0)), icon: Users as ElementType },
              { label: 'Avg Retention', value: `${networkAvg.retention}%`, icon: Star as ElementType },
              { label: 'Avg Closing Rate', value: `${networkAvg.closingRate}%`, icon: TrendingUp as ElementType },
            ] as { label: string; value: string; icon: ElementType }[]).map(k => (
              <div key={k.label} style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 10, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ width: 36, height: 36, borderRadius: 8, background: `${withAlpha(brand.gold, '18')}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <k.icon size={16} color={brand.goldDeep} />
                </div>
                <div>
                  <div style={{ fontSize: 20, fontWeight: 700, fontFamily: fonts.display, color: brand.text }}>{k.value}</div>
                  <div style={{ fontSize: 11, color: brand.textMuted }}>{k.label}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Metric selector */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {METRICS.map(m => (
              <button
                key={m.key}
                onClick={() => setMetric(m.key)}
                style={{
                  padding: '7px 14px', borderRadius: 20, fontSize: 12, fontWeight: 700,
                  fontFamily: fonts.display, letterSpacing: 0.4, cursor: 'pointer',
                  background: metric === m.key ? brand.goldDeep : brand.surface,
                  color: metric === m.key ? brand.darker : brand.textMuted,
                  border: `1px solid ${metric === m.key ? brand.goldDeep : brand.border}`,
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Sport filters */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 11, color: brand.textMuted, fontFamily: fonts.display, fontWeight: 700, letterSpacing: 0.6, textTransform: 'uppercase', minWidth: 40 }}>Sport</span>
            {SPORTS.map(s => filterChip(sportFilter === s.key, () => setSportFilter(s.key), s.label))}
          </div>

          {/* Age group filters */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: brand.textMuted, fontFamily: fonts.display, fontWeight: 700, letterSpacing: 0.6, textTransform: 'uppercase', minWidth: 40 }}>Age</span>
            {AGE_GROUPS.map(a => filterChip(ageFilter === a.key, () => setAgeFilter(a.key), a.label))}
          </div>

          {/* Leaderboard table */}
          <div style={{ background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, overflow: 'hidden' }}>
            <div style={{ padding: '10px 20px', background: `${withAlpha(brand.gold, '10')}`, borderBottom: `1px solid ${brand.border}`, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: brand.textMuted }}>
              <Star size={13} color={brand.goldDeep} />
              <span>Network average ({filteredLocations.length} locations) — <strong style={{ color: brand.gold }}>{metaObj.fmt(networkAvg[metric])}</strong></span>
            </div>
            {sorted.length === 0 ? (
              <div style={{ padding: 32, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>No locations match the selected filters.</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: brand.surfaceAlt, borderBottom: `1px solid ${brand.border}` }}>
                    {['Rank', 'Location', 'Region', metaObj.label, 'vs Avg'].map(h => (
                      <th key={h} style={{ padding: '11px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: fonts.display }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((loc, i) => {
                    const val = loc[metric];
                    const avg = networkAvg[metric];
                    const diff = val - avg;
                    const pct = avg > 0 ? Math.round((diff / avg) * 100) : 0;
                    const isAbove = diff >= 0;
                    return (
                      <tr key={loc.name} style={{ borderBottom: i < sorted.length - 1 ? `1px solid ${brand.border}` : 'none', background: loc.rank <= 3 ? `${withAlpha(brand.gold, '06')}` : 'transparent' }}>
                        <td style={{ padding: '12px 16px', fontWeight: 700, fontSize: 15, width: 60, textAlign: 'center' }}>{medal(loc.rank)}</td>
                        <td style={{ padding: '12px 16px', fontWeight: 600, color: brand.text }}>{loc.name}</td>
                        <td style={{ padding: '12px 16px', color: brand.textMuted, fontSize: 12 }}>{loc.region}</td>
                        <td style={{ padding: '12px 16px', fontFamily: fonts.mono, fontWeight: 700, color: brand.gold }}>{metaObj.fmt(val)}</td>
                        <td style={{ padding: '12px 16px' }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: isAbove ? brand.success : brand.danger }}>
                            {isAbove ? '+' : ''}{pct}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'coaches' && (
        <div style={{ background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, overflow: 'hidden' }}>
          <div style={{ padding: '12px 20px', background: `${withAlpha(brand.gold, '10')}`, borderBottom: `1px solid ${brand.border}`, fontSize: 12, color: brand.textMuted }}>
            <Award size={13} color={brand.goldDeep} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            Top coaches ranked by average session rating
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: brand.surfaceAlt, borderBottom: `1px solid ${brand.border}` }}>
                {['Rank', 'Coach', 'Location', 'Avg Rating', 'Sessions MTD', 'Hire Date'].map(h => (
                  <th key={h} style={{ padding: '11px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: fonts.display }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COACHES.map((coach, i) => (
                <tr key={coach.name} style={{ borderBottom: i < COACHES.length - 1 ? `1px solid ${brand.border}` : 'none', background: i < 3 ? `${withAlpha(brand.gold, '06')}` : 'transparent' }}>
                  <td style={{ padding: '12px 16px', fontWeight: 700, fontSize: 15, width: 60, textAlign: 'center' }}>{medal(i + 1)}</td>
                  <td style={{ padding: '12px 16px', fontWeight: 600, color: brand.text }}>{coach.name}</td>
                  <td style={{ padding: '12px 16px', color: brand.textMuted, fontSize: 12 }}>{coach.location}</td>
                  <td style={{ padding: '12px 16px' }}><StarRating rating={coach.avgRating} /></td>
                  <td style={{ padding: '12px 16px', fontFamily: fonts.mono, color: brand.text }}>{coach.sessionsMtd}</td>
                  <td style={{ padding: '12px 16px', color: brand.textMuted, fontSize: 12 }}>{coach.hireDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
