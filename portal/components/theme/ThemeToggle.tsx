'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import type { ElementType } from 'react';
import type { ThemePreference } from '@/lib/theme';
import { useTheme } from './ThemeProvider';

const OPTIONS: Array<{ value: ThemePreference; label: string; icon: ElementType }> = [
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'System', icon: Monitor },
];

/**
 * Dark / Light / System switch for the user menu. `compact` hides the text
 * labels (icons keep their accessible names).
 */
export function ThemeToggle({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const { preference, setPreference } = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className={`ui-segmented ${compact ? 'is-compact' : ''} ${className}`.trim()}>
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const selected = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={compact ? `${label} theme` : undefined}
            title={compact ? `${label} theme` : undefined}
            className="ui-segmented-option"
            onClick={() => setPreference(value)}
          >
            <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
            {!compact && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
