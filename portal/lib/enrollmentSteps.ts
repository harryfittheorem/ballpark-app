/** Shared membership onboarding rules used by the web kiosk. The phone signup follows the same checks. */

export const ENROLLMENT_STEPS = ['Family & Athlete', 'Plan', 'Agreement', 'Payment'] as const;

export interface FamilyStepInput {
  parentFirstName: string;
  parentLastName: string;
  parentEmail: string;
  kidFirstName: string;
  locationId?: string;
  requireLocation?: boolean;
}

export function validateFamilyStep(input: FamilyStepInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.parentFirstName.trim()) errors.parentFirstName = 'Required';
  if (!input.parentLastName.trim()) errors.parentLastName = 'Required';
  if (!input.parentEmail.trim()) errors.parentEmail = 'Required';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.parentEmail.trim())) errors.parentEmail = 'Invalid email';
  if (!input.kidFirstName.trim()) errors.kidFirstName = 'Required';
  if (input.requireLocation && !input.locationId) errors.locationId = 'Required';
  return errors;
}

export function familyStepReady(input: FamilyStepInput): boolean {
  return Object.keys(validateFamilyStep(input)).length === 0;
}
