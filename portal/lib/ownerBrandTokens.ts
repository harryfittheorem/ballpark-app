/**
 * Legacy JS brand tokens used in inline styles. Every value points at a theme
 * variable from app/theme.css, so inline-styled pages follow the active theme
 * (dark or light) without per-page changes.
 *
 * Because values are CSS `var(...)` references, never append hex alpha to them
 * (`${brand.gold}22` is invalid CSS). Use `withAlpha(brand.gold, '22')`. Where a
 * real colour string is required (e.g. canvas drawing), use `resolveColor`.
 */
export const brand = {
  dark: 'var(--ui-surface-2)',
  darker: 'var(--ui-surface-1)',
  darkest: 'var(--ui-canvas)',
  gold: 'var(--ui-accent)',
  goldBright: 'var(--ui-accent-bright)',
  goldDeep: 'var(--ui-accent-deep)',
  goldHover: 'var(--ui-accent-hover)',
  cream: 'var(--ui-text)',
  creamLight: 'var(--ui-text-bright)',
  white: '#FFFFFF',
  text: 'var(--ui-text)',
  textMuted: 'var(--ui-text-2)',
  textLight: 'var(--ui-text-2)',
  border: 'var(--ui-border)',
  borderStrong: 'var(--ui-border-strong)',
  borderDark: 'var(--ui-border)',
  surface: 'var(--ui-surface-2)',
  surfaceAlt: 'var(--ui-surface-1)',
  success: 'var(--ui-success)',
  successBg: 'var(--ui-success-bg)',
  warning: 'var(--ui-warning)',
  warningBg: 'var(--ui-warning-bg)',
  warningChipText: 'var(--ui-warning-chip-text)',
  warningChipBg: 'var(--ui-warning-chip-bg)',
  warningChipBorder: 'var(--ui-warning-chip-border)',
  danger: 'var(--ui-danger)',
  dangerBg: 'var(--ui-danger-bg)',
  dangerText: 'var(--ui-danger-text)',
  info: 'var(--ui-info)',
  infoBg: 'var(--ui-info-bg)',
} as const;

export const fonts = {
  display: "'Oswald', 'Bebas Neue', Impact, sans-serif",
  body: "'Inter', -apple-system, sans-serif",
  mono: "'JetBrains Mono', Menlo, monospace",
} as const;

export const typography = {
  h1: 'var(--ui-text-h1)',
  h2: 'var(--ui-text-h2)',
  h3: 'var(--ui-text-h3)',
  body: 'var(--ui-text-body)',
  cardTitle: 'var(--ui-text-card-title)',
  bodySm: 'var(--ui-text-body-sm)',
  label: 'var(--ui-text-label)',
  button: 'var(--ui-text-btn)',
  buttonSm: 'var(--ui-text-btn-sm)',
  buttonLg: 'var(--ui-text-btn-lg)',
  table: 'var(--ui-text-table)',
  tableHead: 'var(--ui-text-table-head)',
  nav: 'var(--ui-text-nav)',
  helper: 'var(--ui-text-helper)',
  caption: 'var(--ui-text-caption)',
  leadingTight: 'var(--ui-leading-tight)',
  leadingSnug: 'var(--ui-leading-snug)',
  leadingNormal: 'var(--ui-leading-normal)',
} as const;

export type BrandColor = keyof typeof brand;

/**
 * Apply a two-digit hex alpha (the old `${colour}22` pattern) to any colour,
 * including theme variables. Plain hex colours keep their exact old output.
 */
export function withAlpha(color: string, alphaHex: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alphaHex}`;
  const percent = Math.round((parseInt(alphaHex, 16) / 255) * 1000) / 10;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/**
 * Resolve a `var(--token)` colour to its current computed value, for APIs that
 * cannot read CSS variables (canvas, third-party widgets). Returns the input
 * unchanged on the server or when it is already a plain colour.
 */
export function resolveColor(color: string, element?: Element | null): string {
  const match = /^var\((--[\w-]+)\)$/.exec(color);
  if (!match || typeof window === 'undefined') return color;
  const value = getComputedStyle(element ?? document.documentElement).getPropertyValue(match[1]).trim();
  return value || color;
}
