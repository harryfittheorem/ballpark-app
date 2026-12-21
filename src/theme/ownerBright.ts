/**
 * 2027 Bright Action-First tokens for the Owner / Manager mobile shell.
 * Athlete-app tokens in `tokens.ts` stay unchanged.
 *
 * `ownerBright` stays the light palette so existing imports keep working.
 * Screens that follow the Light/Dark toggle should read `useOwnerPalette()`.
 */
export const ownerLight = {
  canvas: '#FAF9F6',
  card: '#FFFFFF',
  hairline: '#EAE6DF',
  ink: '#141312',
  onInk: '#FFFFFF',
  secondary: '#5C5852',
  muted: '#8A847C',
  gold: '#B8860B',
  champagne: '#FBF5E2',
  success: '#16794B',
  successBg: '#EAF7F0',
  warning: '#B45309',
  warningBg: '#FEF3C7',
  danger: '#C81E1E',
  dangerBg: '#FEE2E2',
  quiet: '#F3F0EA',
  search: '#F4F1EB',
  live: '#E7F6EE',
  shadow: 'rgba(20, 19, 18, 0.08)',
} as const;

export const ownerDark = {
  canvas: '#0B0B0C',
  card: '#161618',
  hairline: '#2C2C30',
  ink: '#F4F1EA',
  onInk: '#111110',
  secondary: '#C4BEB4',
  muted: '#9A948C',
  gold: '#E0C36A',
  champagne: '#2A2416',
  success: '#3DDC97',
  successBg: '#143326',
  warning: '#E0B15A',
  warningBg: '#3A2A12',
  danger: '#F07167',
  dangerBg: '#3A1716',
  quiet: '#222226',
  search: '#1C1C1F',
  live: '#143326',
  shadow: 'rgba(0, 0, 0, 0.45)',
} as const;

export type OwnerPalette = { [K in keyof typeof ownerLight]: string };
export type OwnerThemeName = 'light' | 'dark';

export const ownerBright: OwnerPalette = ownerLight;

export function paletteFor(theme: OwnerThemeName): OwnerPalette {
  return theme === 'dark' ? ownerDark : ownerLight;
}

export const ownerHit = {
  min: 44,
  row: 52,
  primary: 52,
} as const;
