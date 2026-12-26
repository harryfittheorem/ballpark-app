import type { SignupForm } from './types';

export function signupInProgress(form: SignupForm): boolean {
  if (form.status === 'created') return false;
  return Boolean(
    form.firstName.trim()
    || form.lastName.trim()
    || form.phone.trim()
    || form.email.trim()
    || form.athleteFirstName.trim()
    || form.athleteLastName.trim()
    || form.athlete.trim()
    || form.birthday.trim()
    || form.ageGroup.trim()
    || form.sportType.trim()
    || form.crmContactId
    || form.waiver
    || form.signed
    || form.signaturePaths.length
    || form.customerMode === 'existing',
  );
}

/** Keep typed signup fields when live owner data is replaced. */
export function preserveSignupOnReplace(current: SignupForm, loaded: SignupForm): SignupForm {
  if (current.status === 'created' && (current.bookOpen || current.confirmation) && current.memberId) {
    return {
      ...loaded,
      status: 'created',
      memberId: current.memberId,
      bookOpen: current.bookOpen,
      confirmation: current.confirmation,
      error: null,
    };
  }
  if (!signupInProgress(current)) return loaded;
  return {
    ...loaded,
    ...current,
    planId: current.planId || loaded.planId,
    status: current.status === 'created' ? loaded.status : current.status,
  };
}
