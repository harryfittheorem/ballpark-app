export function buildInitialLeadThreadData(input: {
  name: string;
  email: string;
  source?: string | null;
}) {
  return {
    parent: input.name,
    athlete: '',
    age: null,
    email: input.email,
    source: input.source?.trim() || 'GM phone',
    stage: 'New Lead',
    revision: 0,
    hold: null,
    consent: false,
    voice_consent: false,
    verified: false,
    contact_reviewed: false,
    contact_kind: 'lead',
    owner: null,
    sms_draft: '',
    note_draft: '',
    offered: [],
    events: [],
  };
}
