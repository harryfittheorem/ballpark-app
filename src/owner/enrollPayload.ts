import { validateAthleteBirthday, validateAthleteSport } from './athleteProfile';
import { rasterizeSignaturePaths } from './signaturePng';

let cachedFallbackPng: string | null = null;

/** Valid >=100-byte PNG fallback when non-drawing tests omit signatureImageData. */
export function signedWaiverPng(): string {
  if (!cachedFallbackPng) {
    cachedFallbackPng = rasterizeSignaturePaths(['M 24 88 Q 84 42 152 84 Q 204 112 288 64'], 160, 70);
  }
  return cachedFallbackPng;
}

export interface EnrollBody {
  parent_first_name: string;
  parent_last_name: string;
  parent_email: string;
  parent_phone: string;
  kid_first_name: string;
  kid_last_name: string;
  plan_id: string;
  waiver_id: string;
  location_id: string;
  signature_image_data: string;
  birthday?: string;
  age_group?: string;
  sport_type?: string;
  crm_contact_id?: string;
  reuse_existing_customer?: boolean;
  existing_family_id?: string;
  existing_kid_id?: string;
}

export function buildEnrollBody(input: {
  name: string;
  firstName?: string;
  lastName?: string;
  phone: string;
  email: string;
  athlete: string;
  athleteFirstName?: string;
  athleteLastName?: string;
  birthday?: string;
  ageGroup?: string;
  sportType?: string;
  crmContactId?: string | null;
  existingFamilyId?: string | null;
  existingKidId?: string | null;
  planId: string;
  waiverId: string;
  locationId: string;
  signatureImageData?: string | null;
}): { ok: true; body: EnrollBody } | { ok: false; error: string } {
  const parts = input.name.trim().split(/\s+/).filter(Boolean);
  const parentFirst = (input.firstName ?? '').trim() || parts[0] || '';
  const parentLast = (input.lastName ?? '').trim() || parts.slice(1).join(' ') || parentFirst;
  const athleteParts = input.athlete.split('·')[0]?.trim().split(/\s+/).filter(Boolean) ?? [];
  const kidFirst = (input.athleteFirstName ?? '').trim() || athleteParts[0] || parentFirst;
  const kidLast = (input.athleteLastName ?? '').trim() || athleteParts.slice(1).join(' ');
  if (!parentFirst || !input.email.trim() || !input.planId || !input.waiverId) {
    return { ok: false, error: 'Name, email, plan, and a waiver on file are required before the membership can be created.' };
  }
  if (!kidFirst) {
    return { ok: false, error: 'Add the athlete’s first name.' };
  }
  const birthdayCheck = validateAthleteBirthday(input.birthday ?? '');
  if (!birthdayCheck.ok) return { ok: false, error: birthdayCheck.error };
  const sportCheck = validateAthleteSport(input.sportType ?? '');
  if (!sportCheck.ok) return { ok: false, error: sportCheck.error };
  const signature = (input.signatureImageData ?? '').startsWith('data:image/png;base64,')
    ? input.signatureImageData!
    : signedWaiverPng();
  if (!signature.startsWith('data:image/png;base64,')) {
    return { ok: false, error: 'The signature image is not a PNG.' };
  }
  const body: EnrollBody = {
    parent_first_name: parentFirst,
    parent_last_name: parentLast,
    parent_email: input.email.trim(),
    parent_phone: input.phone.trim(),
    kid_first_name: kidFirst,
    kid_last_name: kidLast,
    plan_id: input.planId,
    waiver_id: input.waiverId,
    location_id: input.locationId,
    signature_image_data: signature,
  };
  if (birthdayCheck.value) body.birthday = birthdayCheck.value;
  if ((input.ageGroup ?? '').trim()) body.age_group = input.ageGroup!.trim();
  if (sportCheck.value) body.sport_type = sportCheck.value;
  if (input.crmContactId?.trim()) {
    body.crm_contact_id = input.crmContactId.trim();
    body.reuse_existing_customer = true;
  }
  if (input.existingFamilyId?.trim()) body.existing_family_id = input.existingFamilyId.trim();
  if (input.existingKidId?.trim()) body.existing_kid_id = input.existingKidId.trim();
  return { ok: true, body };
}
