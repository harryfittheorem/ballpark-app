import Link from 'next/link';
import { GlassPanel, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';

export default function NotFound() {
  return (
    <GlassPublicFrame>
      <GlassPanel>
        <p className="gx-panel-eyebrow">Error 404</p>
        <h1 className="gx-panel-title">Page not found</h1>
        <p className="gx-panel-lede">This link may be out of date, or the page has moved.</p>
        <Link href="/" className="gx-panel-cta">Go to home</Link>
      </GlassPanel>
    </GlassPublicFrame>
  );
}
