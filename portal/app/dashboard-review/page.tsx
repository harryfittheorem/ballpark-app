import '@/app/glass-dashboard.css';
import '@/app/glass-owner.css';
import { reviewExpiry } from '@/lib/dashboardReview';
import { Comparison } from '@/components/dashboard-review/Comparison';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Dashboard theme review',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};

export default async function Review({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const expiry = reviewExpiry((await searchParams).token);
  return <main style={{ background: '#eef1f5', color: '#172b36', minHeight: '100vh', padding: 'clamp(10px, 2vw, 32px)' }}>
    {expiry ? <Comparison expiry={expiry} /> : <section style={{ margin: '14vh auto', maxWidth: 440 }}>
      <h1 style={{ fontSize: 26, fontWeight: 700 }}>Review unavailable</h1>
      <p>This link is missing, invalid or expired. Ask the owner for a new review link.</p>
    </section>}
  </main>;
}
