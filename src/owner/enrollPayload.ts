/** Smallest valid PNG. The enrollment route requires a PNG data URL. */
const SIGNED_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

export function signedWaiverPng(): string {
  return SIGNED_PNG;
}

export function buildEnrollBody(input: {
  name: string;
  firstName?: string;
  lastName?: string;
  phone: string;
  email: string;
  athlete: string;
  planId: string;
  waiverId: string;
  locationId: string;
}): { ok: true; body: Record<string, string> } | { ok: false; error: string } {
  const parts = input.name.trim().split(/\s+/).filter(Boolean);
  const parentFirst = (input.firstName ?? '').trim() || parts[0] || '';
  const parentLast = (input.lastName ?? '').trim() || parts.slice(1).join(' ') || parentFirst;
  const athleteParts = input.athlete.split('·')[0]?.trim().split(/\s+/).filter(Boolean) ?? [];
  const kidFirst = athleteParts[0] || parentFirst;
  const kidLast = athleteParts.slice(1).join(' ');
  if (!parentFirst || !input.email.trim() || !input.planId || !input.waiverId) {
    return { ok: false, error: 'Name, email, plan, and a waiver on file are required before the membership can be created.' };
  }
  const signature = signedWaiverPng();
  if (!signature.startsWith('data:image/png;base64,')) {
    return { ok: false, error: 'The signature image is not a PNG.' };
  }
  return {
    ok: true,
    body: {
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
    },
  };
}
