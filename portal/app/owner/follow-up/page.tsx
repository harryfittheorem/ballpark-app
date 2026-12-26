import { ownerPage } from '@/lib/owner/scope';
import Link from 'next/link';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { PageHeader } from '@/components/owner/ui';
import { followupPages } from '@/components/navigation/portalNavigation';

async function FollowupPage() {
  await requireOwnerContext();
  return <div>
    <PageHeader title="Follow-up" subtitle="Payment issues, retention and attendance, and session-pack renewals in one place." />
    <div className="grid gap-6 p-6">
      {['Payments', 'Retention & attendance', 'Session packs'].map(category => <section key={category} aria-label={category} className="gx-card p-5">
        <h2 className="mb-4 text-lg font-bold">{category}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {followupPages.filter(item => item.category === category).map(item => <Link key={item.path} href={`/owner${item.path}`} className="rounded-lg border border-border-gold p-4 hover:bg-gold/10 focus-visible:outline-gold">
            <strong className="text-gold">{item.label} →</strong>
            <p className="mt-1 text-sm text-text-light">{item.detail}</p>
          </Link>)}
        </div>
      </section>)}
    </div>
  </div>;
}

export default ownerPage(FollowupPage);
