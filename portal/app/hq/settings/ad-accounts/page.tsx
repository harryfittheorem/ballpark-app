import { HqAdAccountPanel } from '@/components/marketing/AdAccountSettings';
import { brand, fonts } from '@/lib/ownerBrandTokens';

export const metadata = { title: 'Ad accounts — HQ' };

/** Super admins. The HQ layout already refuses every other role. */
export default function HQAdAccountsPage() {
  return (
    <div style={{ padding: 28, maxWidth: 780 }}>
      <h1 style={{ fontFamily: fonts.display, fontSize: 26, fontWeight: 800, color: brand.text, margin: '0 0 8px', letterSpacing: 0.5 }}>
        Ad accounts
      </h1>
      <p style={{ color: brand.textMuted, fontSize: 14, marginTop: 0, marginBottom: 24 }}>
        Every Clubhouse location and the Meta ad account linked to it.
      </p>
      <HqAdAccountPanel />
    </div>
  );
}
