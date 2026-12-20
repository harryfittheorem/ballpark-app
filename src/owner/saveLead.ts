export interface LeadDraft {
  name: string;
  phone: string;
  email: string;
}

export function validateLeadDraft(draft: LeadDraft): { ok: true; name: string; phone: string; email: string } | { ok: false; error: string } {
  const name = draft.name.trim();
  const phone = draft.phone.trim();
  const email = draft.email.trim();
  if (!name) return { ok: false, error: 'Enter the lead’s name.' };
  if (!phone) return { ok: false, error: 'Enter a phone number so the lead can be saved in the CRM.' };
  if (email && !email.includes('@')) return { ok: false, error: 'Enter a valid email, or leave email blank.' };
  return { ok: true, name, phone, email };
}

export function leadCreateBody(locationId: string, draft: { name: string; phone: string; email: string }) {
  return {
    location_id: locationId,
    name: draft.name,
    phone: draft.phone,
    email: draft.email,
    source: 'GM phone',
  };
}
