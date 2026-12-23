'use client';

import { useState } from 'react';
import Link from '@/components/navigation/IntentLink';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowRight, ArrowUpRight, ChevronRight, CreditCard, ScanLine } from 'lucide-react';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { CountUp } from '@/components/owner/ui';
import type { OwnerKPIs, OwnerMember, RevenueMonth, MembershipPackage } from '@/lib/supabase/ownerQueries';

const money = (value: number) => `$${Math.round(value).toLocaleString()}`;
const compact = (value: number) => (value >= 1000 ? `$${Math.round(value / 1000)}k` : `$${Math.round(value)}`);

/** Gold Glass revenue history: recurring and one-time bars per month from recorded paid payments. */
export function RevenueHistory({ revenueMonthly, totalMrr }: { revenueMonthly: RevenueMonth[]; totalMrr: number }) {
  const max = Math.max(...revenueMonthly.map(m => Math.max(m.eft, m.otc)), 1);
  const ticks = [1, 0.75, 0.5, 0.25, 0].map(f => compact(max * f));
  const latest = revenueMonthly[revenueMonthly.length - 1];
  const previous = revenueMonthly[revenueMonthly.length - 2];
  const change = latest && previous && previous.total > 0 ? ((latest.total - previous.total) / previous.total) * 100 : null;
  const now = new Date();
  const monthName = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(now);

  return (
    <section className="gx-card gx-panel" aria-labelledby="gx-revenue-heading">
      <div className="gx-panelhead">
        <div>
          <p className="gx-eyebrow">Revenue — History</p>
          <h2 id="gx-revenue-heading">Revenue, in perspective.</h2>
          <p className="gx-meta">Paid payments recorded over the last 12 months</p>
        </div>
        <Link href="/owner/revenue-reports" className="gx-btn gx-btn--secondary gx-btn--sm">Revenue reports<ArrowUpRight size={12} /></Link>
      </div>
      <div className="gx-revenue-summary">
        <div>
          <span className="gx-number gx-number--lg"><CountUp value={money(totalMrr)} /></span>
          <p className="gx-meta">Active monthly recurring revenue · {monthName}</p>
        </div>
        <div className="gx-legend"><span><i className="gx-dot" />Recurring (EFT)</span><span><i className="gx-dot is-pale" />One-time</span></div>
      </div>
      {revenueMonthly.length === 0 ? (
        <div className="gx-empty-state">No paid payments recorded in the last 12 months.</div>
      ) : (
        <div className="gx-chart" role="img" aria-label={`Monthly revenue for ${revenueMonthly.length} months. ${revenueMonthly.map(m => `${m.month}: recurring ${money(m.eft)}, one-time ${money(m.otc)}`).join('; ')}.`}>
          <div className="gx-chart-axis" aria-hidden="true">{ticks.map((t, i) => <span key={i}>{t}</span>)}</div>
          {revenueMonthly.map((m, i) => (
            <div key={`${m.month}-${i}`} className={`gx-bargroup ${i === revenueMonthly.length - 1 ? 'is-latest' : ''}`} title={`${m.month}: Recurring ${money(m.eft)} · One-time ${money(m.otc)}`}>
              <div className="gx-gbar" style={{ height: `${(m.eft / max) * 100}%`, animationDelay: `${i * 40}ms` }} />
              <div className="gx-gbar is-otc" style={{ height: `${(m.otc / max) * 100}%`, animationDelay: `${i * 40 + 20}ms` }} />
              <small>{m.month}</small>
            </div>
          ))}
        </div>
      )}
      {latest && (
        <div className="gx-chartfooter">
          <span>Recurring <strong>{money(latest.eft)}</strong></span>
          <span>One-time <strong>{money(latest.otc)}</strong></span>
          {change !== null && <span className={change >= 0 ? 'gx-positive' : 'gx-negative'}>{change >= 0 ? '+' : ''}{change.toFixed(1)}% vs. {previous.month}</span>}
        </div>
      )}
    </section>
  );
}

/** Gold Glass attention panel: the same at-risk members and link as before. */
export function AttentionPanel({ atRisk, atRiskMrr }: { atRisk: OwnerMember[]; atRiskMrr: number }) {
  const rank = (m: OwnerMember) => (m.churnRisk === 'high' ? 0 : m.churnRisk === 'medium' ? 1 : 2);
  const shown = [...atRisk].sort((a, b) => rank(a) - rank(b)).slice(0, 3);
  return (
    <section className="gx-card gx-panel" aria-labelledby="gx-attention-heading">
      <div className="gx-panelhead">
        <div>
          <p className="gx-eyebrow">At-Risk Members</p>
          <h2 id="gx-attention-heading">A little attention goes a long way.</h2>
        </div>
        <span className="gx-pill is-high">{atRisk.length} at risk</span>
      </div>
      <div className="gx-attention-summary">
        <AlertTriangle size={19} className="gx-warning" aria-hidden="true" />
        <div><strong>{money(atRiskMrr)} in monthly revenue</strong><p>{atRisk.length} member{atRisk.length !== 1 ? 's' : ''} flagged by attendance and account health</p></div>
      </div>
      {shown.map(m => (
        <div className="gx-attention-row" key={m.id}>
          <span className="gx-avatar" aria-hidden="true">{m.name.split(' ').map(part => part[0]).join('').slice(0, 2)}</span>
          <span className="gx-attention-name"><strong><PlayerLink name={m.name} reference={{ kidId: m.kidId, membershipId: m.id }} /></strong><small>{m.program}</small></span>
          <span className="gx-attention-last"><strong className={m.churnRisk === 'high' ? 'gx-negative' : 'gx-warning'}>{m.lastSession}</strong><small>last session</small></span>
        </div>
      ))}
      {shown.length === 0 && <p className="gx-meta" style={{ padding: '12px 0' }}>No high-risk members right now.</p>}
      <Link href="/owner/at-risk" className="gx-link">View all at-risk members<ArrowRight size={12} /></Link>
    </section>
  );
}

/** Gold Glass payment overview: recorded collections and payment events only. */
export function FinancialOverview({ kpis }: { kpis: OwnerKPIs }) {
  const router = useRouter();
  const month = new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date()).toUpperCase();
  const hasPaymentActivity = kpis.collectedMtd > 0 || kpis.pastDue > 0;

  return (
    <section className="gx-fin-section" aria-labelledby="gx-fin-heading">
      <div className="gx-section-heading">
        <div>
          <p className="gx-eyebrow">Payment Alerts</p>
          <h2 id="gx-fin-heading">Collections &amp; payment health.</h2>
          <p className="gx-meta">Recorded payment activity · {month}</p>
        </div>
        <Link href="/owner/billing" className="gx-btn gx-btn--secondary gx-btn--sm">Full breakdown<ArrowUpRight size={12} /></Link>
      </div>
      <div className="gx-fin-grid">
        <article
          className="gx-card gx-fin-card gx-fin-card--interactive"
          role="link"
          tabIndex={0}
          onClick={() => router.push('/owner/billing?range=mtd#transaction-history')}
          onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); router.push('/owner/billing?range=mtd#transaction-history'); } }}
        >
          <div className="gx-fin-label"><CreditCard size={15} aria-hidden="true" />THIS MONTH / COLLECTED · {month}</div>
          <div className="gx-fin-value"><CountUp value={money(kpis.collectedMtd)} /></div>
          <p className="gx-meta">Paid payment events recorded month to date.</p>
          <div className="gx-fin-ledger">
            <div><span>Failed payment value · MTD</span>{kpis.pastDue > 0
              ? <Link href="/owner/failed-payments" className="gx-negative" onClick={(e) => e.stopPropagation()}>{money(kpis.pastDue)} <ArrowUpRight size={10} style={{ display: 'inline' }} /></Link>
              : <strong>{money(kpis.pastDue)}</strong>}</div>
            <div className="is-total"><span>Payment activity</span><strong>{hasPaymentActivity ? 'Recorded' : 'None recorded'}</strong></div>
          </div>
        </article>
        <article
          className="gx-card gx-fin-card gx-fin-card--interactive"
          role="link"
          tabIndex={0}
          onClick={() => router.push('/owner/failed-payments')}
          onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); router.push('/owner/failed-payments'); } }}
        >
          <div className="gx-fin-label"><AlertTriangle size={15} aria-hidden="true" />PAYMENT FOLLOW-UP</div>
          <div className="gx-fin-value">{kpis.failedPaymentsCount.toLocaleString()}</div>
          <p className="gx-meta">Failed payment events recorded in the last 30 days.</p>
          <div className="gx-fin-ledger">
            <div><span>Failed events · 30d</span><strong className={kpis.failedPaymentsCount > 0 ? 'gx-negative' : 'gx-positive'}>{kpis.failedPaymentsCount}</strong></div>
            <div><span>Failed payment value · MTD</span><strong className={kpis.pastDue > 0 ? 'gx-negative' : ''}>{money(kpis.pastDue)}</strong></div>
            <div className="is-total"><span>Next step</span>{kpis.failedPaymentsCount > 0
              ? <Link href="/owner/failed-payments" className="gx-negative" onClick={(e) => e.stopPropagation()}>Review failed payments <ArrowUpRight size={10} style={{ display: 'inline' }} /></Link>
              : <strong>No recent failures recorded</strong>}</div>
          </div>
        </article>
      </div>
    </section>
  );
}

/** Gold Glass revenue by program: height encodes each package's MRR; select one to inspect it. */
export function RevenueByProgram({ packages, totalMrr }: { packages: MembershipPackage[]; totalMrr: number }) {
  const [selected, setSelected] = useState(0);
  // One-time plans have no MRR; they are shown by collected revenue instead.
  const programValue = (p: MembershipPackage) => (p.planType === 'otc' ? p.collected : p.mrr);
  const max = Math.max(...packages.map(programValue), 1);
  const program = packages[Math.min(selected, packages.length - 1)];

  return (
    <section className="gx-fin-section" aria-labelledby="gx-program-heading">
      <div className="gx-section-heading">
        <div>
          <p className="gx-eyebrow">Revenue by Program</p>
          <h2 id="gx-program-heading">Every program, every dollar.</h2>
          <p className="gx-meta">{packages.length} active program{packages.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="gx-program-total"><span>TOTAL MRR</span><strong>{money(totalMrr)}</strong></div>
      </div>
      {packages.length === 0 || !program ? (
        <div className="gx-card gx-empty-state">No active membership packages yet.</div>
      ) : (
        <div className="gx-card gx-program-surface">
          <div>
            <div className="gx-program-landscape" role="group" aria-label="Select a program to inspect its economics">
              {packages.map((item, index) => (
                <button
                  key={`${item.name}-${index}`}
                  type="button"
                  className="gx-program-beam"
                  aria-pressed={selected === index}
                  aria-label={`${item.name}: ${item.planType === 'otc' ? `${money(item.collected)} collected (one-time)` : `${money(item.mrr)} MRR`}, ${item.pctRevenue}% revenue share. Inspect program.`}
                  onMouseEnter={() => setSelected(index)}
                  onFocus={() => setSelected(index)}
                  onClick={() => setSelected(index)}
                >
                  <strong>{item.planType === 'otc' ? money(item.collected) : money(item.mrr)}</strong>
                  <i aria-hidden="true" style={{ height: 24 + (programValue(item) / max) * 130 }} />
                  <small>{item.name}<br />{item.pctRevenue}%</small>
                </button>
              ))}
            </div>
            <p className="gx-fin-footnote gx-program-hint"><ScanLine size={11} aria-hidden="true" />Hover, focus or tap to inspect. Height shows MRR.</p>
          </div>
          <div className="gx-program-detail" aria-live="polite" aria-atomic="true">
            <p className="gx-eyebrow">{String(selected + 1).padStart(2, '0')} / Program · {program.planType.toUpperCase()}</p>
            <h3>{program.name}</h3>
            <div className="gx-number">{money(programValue(program))}<span className="gx-meta">{program.planType === 'otc' ? ' collected (one-time)' : ' / MRR'}</span></div>
            <div className="gx-fin-ledger">
              <div><span>Price / {program.planType === 'eft' ? 'month' : 'pack'}</span><strong>{money(program.price)}</strong></div>
              <div><span>Active packages</span><strong>{program.activeCount}</strong></div>
              <div><span>Revenue share</span><strong>{program.pctRevenue}%</strong></div>
              <div><span>Lifetime value</span><strong>{money(program.ltv)}</strong></div>
            </div>
          </div>
        </div>
      )}
      <Link href="/owner/revenue-reports" className="gx-link">Explore the full revenue report<ArrowRight size={12} /></Link>
    </section>
  );
}

export function GlanceRow({ icon: Icon, label, value, badge, ok, href }: { icon: React.ElementType; label: string; value: string; badge: string; ok: boolean; href?: string }) {
  const inner = (
    <>
      <span className="gx-glance-icon"><Icon size={16} aria-hidden="true" /></span>
      <div><small>{label}</small><strong><CountUp value={value} /></strong></div>
      <span className={`gx-pill ${ok ? 'is-ok' : 'is-high'}`}>{badge}</span>
      {href && <ChevronRight size={14} className="gx-muted" aria-hidden="true" />}
    </>
  );
  if (href) {
    return <Link href={href} className="gx-glance-row gx-glance-row--interactive">{inner}</Link>;
  }
  return <div className="gx-glance-row">{inner}</div>;
}

export function LifecycleLink({ icon: Icon, label, sub, href, tone }: { icon: React.ElementType; label: string; sub: string; href: string; tone: 'danger' | 'warning' | 'gold' }) {
  return (
    <Link href={href} className={`gx-card gx-lifecycle is-${tone}`}>
      <span className="gx-glance-icon"><Icon size={16} aria-hidden="true" /></span>
      <span><strong>{label}</strong><small>{sub}</small></span>
      <ChevronRight size={14} aria-hidden="true" />
    </Link>
  );
}
