import { athleteAgeYears } from './athleteProfile';
import type { SignupForm } from './types';

export const SIGN_ON_PHONE_INCOMPLETE =
  'Have them sign on this phone, or text the waiver link.';

export const ATHLETE_BIRTHDAY_REQUIRED =
  'Add the athlete’s birthday before texting the checkout link. Nothing was texted and the waiver was not signed.';

export const ATHLETE_FIRST_REQUIRED =
  'Add the athlete’s first name.';

export function signupEnrollPath(form: SignupForm): { path: 'phone' } | { path: 'text' } | { path: 'blocked'; error: string } {
  if (form.waiver === 'phone') {
    if (!form.signed) return { path: 'blocked', error: SIGN_ON_PHONE_INCOMPLETE };
    return { path: 'phone' };
  }
  if (form.waiver === 'text') return { path: 'text' };
  return { path: 'blocked', error: 'Choose how the waiver gets signed.' };
}

export function textCheckoutAthlete(form: SignupForm): { name: string; age: number | null } {
  const name = form.athleteFirstName.trim() || form.athlete.split('·')[0]?.trim() || '';
  const age = athleteAgeYears(form.birthday);
  return { name, age };
}

export function textCheckoutReady(form: SignupForm): { ok: true; name: string; age: number } | { ok: false; error: string } {
  const athlete = textCheckoutAthlete(form);
  if (!form.firstName.trim()) return { ok: false, error: 'Add a first name and a last name.' };
  if (!athlete.name) return { ok: false, error: ATHLETE_FIRST_REQUIRED };
  if (athlete.age == null || athlete.age < 1) return { ok: false, error: ATHLETE_BIRTHDAY_REQUIRED };
  return { ok: true, name: athlete.name, age: athlete.age };
}
