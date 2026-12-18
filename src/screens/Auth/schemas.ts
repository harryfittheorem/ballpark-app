/**
 * Zod schemas for the auth screens.
 *
 * Schemas own validation only — server errors (duplicate email, bad
 * credentials, etc.) still surface via `errorMessage(err)` + Alert.alert
 * in each screen's submit handler. RHF wires these through `zodResolver`.
 *
 * Field naming: form fields stay camelCase for ergonomic Controller usage.
 * Mapping to snake_case API payloads happens in the submit handler so the
 * boundary is explicit and reviewable.
 */
import { z } from 'zod';

import { AGE_GROUPS } from '@/constants/kid';

const trimmed = z.string().transform((v) => v.trim());

export const signUpSchema = z.object({
  firstName: trimmed.pipe(z.string().min(1, 'First name is required')),
  lastName: trimmed.pipe(z.string().min(1, 'Last name is required')),
  email: trimmed.pipe(
    z.string().min(1, 'Email is required').email('Enter a valid email'),
  ),
  phone: z
    .string()
    .transform((v) => v.trim())
    .optional()
    .transform((v) => (v ? v : undefined)),
  password: z
    .string()
    .min(1, 'Password is required')
    .min(8, 'Must be at least 8 characters'),
});

export type SignUpFormValues = z.input<typeof signUpSchema>;
export type SignUpFormOutput = z.output<typeof signUpSchema>;

export const signInSchema = z.object({
  email: trimmed.pipe(
    z.string().min(1, 'Email is required').email('Enter a valid email'),
  ),
  password: z.string().min(1, 'Password is required'),
});

export type SignInFormValues = z.input<typeof signInSchema>;
export type SignInFormOutput = z.output<typeof signInSchema>;

export const SPORT_TYPES = ['baseball', 'softball', 'both'] as const;
export type SportType = (typeof SPORT_TYPES)[number];

export const SPORT_TYPE_LABELS: Record<SportType, string> = {
  baseball: 'Baseball',
  softball: 'Softball',
  both: 'Both (Baseball & Softball)',
};

export function normalizeSportType(raw: string | null | undefined): SportType | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'baseball') return 'baseball';
  if (lower === 'softball' || lower.includes('softball')) return 'softball';
  if (lower === 'both') return 'both';
  return null;
}

export const addKidSchema = z.object({
  firstName: trimmed.pipe(z.string().min(1, 'First name is required')),
  lastName: trimmed.pipe(z.string().min(1, 'Last name is required')),
  ageGroup: z.enum(AGE_GROUPS).nullable(),
  position: z
    .string()
    .transform((v) => v.trim())
    .transform((v) => (v.length ? v : null))
    .nullable(),
  // Nullable rather than required: when the tenant has zero locations the
  // picker is hidden and this field stays null. When the picker IS shown,
  // the AddKid screen enforces a non-null value via an imperative submit
  // guard (we don't know `hasLocations` at schema-construction time, so
  // expressing it via `refine` here would require threading runtime state
  // into the schema — the screen-level guard keeps that simple).
  locationId: z.string().uuid('Pick a home location').nullable(),
  birthday: z
    .string()
    .transform((v) => v.trim())
    .refine(
      (v) => {
        if (!v) return true;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
        const d = new Date(`${v}T12:00:00`);
        return !Number.isNaN(d.getTime());
      },
      { message: 'Enter date as YYYY-MM-DD (e.g. 2015-04-22)' },
    )
    .transform((v) => (v.length ? v : null))
    .nullable(),
  sportType: z.enum(SPORT_TYPES).nullable(),
});

export type AddKidFormValues = z.input<typeof addKidSchema>;
export type AddKidFormOutput = z.output<typeof addKidSchema>;
