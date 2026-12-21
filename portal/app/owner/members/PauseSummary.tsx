import { brand } from '@/lib/ownerBrandTokens';
import type { PauseDetails } from '@/lib/owner/pauseDetails';

export function PauseSummary({ pause }: { pause: PauseDetails }) {
  return (
    <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.65, overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
      <div>Pause reason: <strong style={{ color: brand.text }}>{pause.reason}</strong></div>
      <div>{pause.scheduled ? 'Starts on' : 'Paused on'}: {pause.start}</div>
      <div>Resumes on: {pause.end}</div>
      <div>{pause.scheduled ? 'Scheduled by' : 'Paused by'}: {pause.by || 'Not recorded'}</div>
    </div>
  );
}
