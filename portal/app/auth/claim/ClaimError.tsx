import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { GlassPublicFrame } from '@/components/glass/GlassPublicFrame';

interface Props {
  message: string;
  loginLink?: boolean;
}

export function ClaimError({ message, loginLink = false }: Props) {
  return (
    <GlassPublicFrame>
      <div className="gx-panel" style={{ maxWidth: 420, padding: '40px 36px', textAlign: 'center' }}>
        <div style={{
          width: 52, height: 52, borderRadius: 12,
          background: brand.dangerBg,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          margin: '0 auto 20px',
        }}>
          <AlertTriangle size={24} color={brand.danger} />
        </div>
        <h2 style={{
          fontFamily: fonts.display, fontSize: 20, fontWeight: 800,
          color: brand.gold, margin: '0 0 10px',
        }}>
          Invitation Invalid
        </h2>
        <p style={{ color: brand.textMuted, fontSize: 14, lineHeight: 1.6, margin: '0 0 28px' }}>
          {message}
        </p>
        {loginLink && (
          <Link href="/login" className="gx-panel-cta">
            Go to Login
          </Link>
        )}
      </div>
    </GlassPublicFrame>
  );
}
