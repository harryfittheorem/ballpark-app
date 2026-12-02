import { useState, type CSSProperties } from 'react';
import { ArrowRight, ArrowUpRight, CreditCard, ScanLine } from 'lucide-react';
import { money } from './data';

export const packageSnapshot = [
  { name: 'Unlimited Monthly', short: 'Unlimited', type: 'EFT', price: 280, active: 147, mrr: 41160, share: 51, ltv: 3368, color: 'var(--gold)' },
  { name: 'Team Training', short: 'Team', type: 'EFT', price: 450, active: 12, mrr: 5400, share: 7, ltv: 5480, color: 'var(--deep)' },
  { name: 'Cage Rental Monthly', short: 'Cage rental', type: 'EFT', price: 120, active: 31, mrr: 3720, share: 5, ltv: 1440, color: 'var(--warning)' },
  { name: '8-Pack Lessons', short: '8-Pack', type: 'OTC', price: 320, active: 42, mrr: 13440, share: 17, ltv: 968, color: 'var(--success)' },
  { name: '4-Pack Lessons', short: '4-Pack', type: 'OTC', price: 180, active: 38, mrr: 6840, share: 9, ltv: 548, color: 'var(--muted)' },
];
const totalMrr = packageSnapshot.reduce((sum, item) => sum + item.mrr, 0);
type Props = { atRiskExposure: number; jump: (label: string, section?: string) => void };

export function FinancialOverview({ atRiskExposure, jump }: Props) {
  return <section className="au-financial" aria-labelledby="au-financial-title">
    <div className="au-section-heading"><div><div className="au-eyebrow">02 / Cashflow intelligence</div><h2 id="au-financial-title">Financial Overview</h2><p>A clear line between money collected and money expected.</p></div><button className="au-btn" onClick={() => jump('Memberships & Billing', 'Members')}>Full breakdown<ArrowRight size={12} /></button></div>
    <div className="au-financial-grid">
      <article className="au-panel au-finance-card"><div className="au-finance-title"><span>This month · collected</span><CreditCard size={18} /></div><div className="au-finance-value">$75,800</div><p className="au-finance-note">Net collected MTD · Actual payments, not a projection</p><div className="au-finance-ledger"><div><span>Auto-pay rate</span><strong><span className="success">94.7%</span></strong></div><div><span>Past due</span><strong><span className="danger">$1,240</span></strong></div><div><span>Failed payments</span><strong><span className="danger">3</span></strong></div><div><span>Package MRR</span><strong>{money(totalMrr)}</strong></div></div></article>
      <article className="au-panel au-finance-card"><div className="au-finance-title"><span>Next month · forecast</span><ArrowUpRight size={19} /></div><div className="au-finance-value">{money(Math.round(totalMrr * 1.02))}</div><p className="au-finance-note">Baseline scenario · Opening package MRR × 1.02</p><div className="au-finance-ledger"><div><span>Opening MRR</span><strong>{money(totalMrr)}</strong></div><div><span>Expected new signups · 7 × $280</span><strong><span className="success">+{money(1960)}</span></strong></div><div><span>At-risk churn exposure</span><strong><span className="danger">−{money(atRiskExposure)}</span></strong></div><div><span>Net projected · opening less exposure</span><strong>{money(totalMrr - atRiskExposure)}</strong></div></div></article>
    </div><p className="au-program-footnote">Demo scenarios, not additive: baseline uses +2%; net projected excludes at-risk MRR. Package MRR ($70,560) is distinct from the headline revenue KPI ($80,400).</p>
  </section>;
}

export function ProgramLandscape({ jump }: Pick<Props, 'jump'>) {
  const [selected, setSelected] = useState(0);
  const program = packageSnapshot[selected];
  return <section className="au-programs" aria-labelledby="au-programs-title"><div className="au-section-heading"><div><div className="au-eyebrow">03 / Your revenue architecture</div><h2 id="au-programs-title">Revenue by Program</h2><p>Five programs. One connected picture. Hover, focus or tap to inspect.</p></div><div className="au-program-total"><span>PACKAGE MRR</span><strong>{money(totalMrr)}</strong></div></div>
    <div className="au-panel au-program-surface"><div><div className="au-program-landscape" role="group" aria-label="Program revenue landscape">{packageSnapshot.map((item, i) => <button key={item.name} aria-pressed={selected === i} aria-label={`${item.name} ${item.type}: ${money(item.mrr)} MRR, ${item.share}% revenue. Show details.`} className={`au-program-tower ${selected === i ? 'active' : ''}`} style={{ '--program-color': item.color } as CSSProperties} onMouseEnter={() => setSelected(i)} onFocus={() => setSelected(i)} onClick={() => setSelected(i)}><strong>{money(item.mrr)}</strong><span className="au-program-beam" style={{ height: `${38 + item.mrr / 41160 * 108}px` }} /><small>{item.short} / {item.share}%</small></button>)}</div><p className="au-program-footnote"><ScanLine size={11} style={{ display: 'inline', marginRight: 5 }} />Height encodes MRR; percentages preserve the source demo revenue mix (89% total).</p></div>
    <div className="au-program-detail" aria-live="polite" aria-atomic="true"><div className="au-eyebrow">0{selected + 1} / Program signal <span className="au-kbd" style={{ marginLeft: 7 }}>{program.type}</span></div><h3>{program.name}</h3><div className="au-program-revenue">{money(program.mrr)}<span style={{ font: '10px Inter', color: 'var(--muted)', marginLeft: 8 }}>MRR</span></div><dl><div><dt>Price / {program.type === 'EFT' ? 'month' : 'pack'}</dt><dd>{money(program.price)}</dd></div><div><dt>Active</dt><dd>{program.active}</dd></div><div><dt>Revenue share</dt><dd>{program.share}%</dd></div><div><dt>Lifetime value</dt><dd>{money(program.ltv)}</dd></div></dl></div></div><button className="au-panel-link" onClick={() => jump('Revenue Reports', 'Reports')}>Explore the full revenue report<ArrowRight size={12} /></button>
  </section>;
}
