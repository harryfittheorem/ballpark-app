import { brand } from '@/lib/ownerBrandTokens';
import type { RiskDetails } from '@/lib/owner/riskDetails';

export function RiskSummary({ risk }: { risk: RiskDetails }) {
  return (
    <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.65, overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
      <div>
        Risk reason:{' '}
        <strong style={{ color: brand.text }}>{risk.reasons[0]}</strong>
      </div>
      {risk.reasons.slice(1).map((reason) => (
        <div key={reason}>· {reason}</div>
      ))}
      {risk.recommendation && (
        <div style={{ marginTop: 2 }}>{risk.recommendation}</div>
      )}
    </div>
  );
}
