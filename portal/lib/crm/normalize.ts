import type { CRMEvent, CRMState, CRMThread } from './types';

type PartialThread = Partial<CRMThread> & { adult?: unknown };

function normalizeEvent(raw: unknown): CRMEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const base: CRMEvent = {
    id: typeof e.id === 'string' ? e.id : String(e.id ?? ''),
    kind: typeof e.kind === 'string' ? e.kind : '',
    author: typeof e.author === 'string' ? e.author : '',
    body: typeof e.body === 'string' ? e.body : '',
    status: typeof e.status === 'string' ? e.status : '',
    at: typeof e.at === 'string' ? e.at : '',
    simulated: Boolean(e.simulated),
  };
  if (typeof e.attempt_id === 'string') {
    return { ...base, attempt_id: e.attempt_id } as CRMEvent;
  }
  return base;
}

export function normalizeCRMThread(raw: PartialThread): CRMThread {
  const parentFromParent = typeof raw.parent === 'string' ? raw.parent.trim() : '';
  const parentFromAdult = typeof raw.adult === 'string' ? raw.adult.trim() : '';
  const phone = typeof raw.phone === 'string' ? raw.phone : '';
  const parent = parentFromParent || parentFromAdult || phone || 'Unknown contact';

  const rawNurture = raw.nurture && typeof raw.nurture === 'object' ? raw.nurture : null;
  const nurture = {
    status: typeof rawNurture?.status === 'string' && rawNurture.status.trim() ? rawNurture.status : 'paused',
    reason: typeof rawNurture?.reason === 'string' ? rawNurture.reason : '',
    due: typeof rawNurture?.due === 'string' ? rawNurture.due : '',
    version: typeof rawNurture?.version === 'number' && Number.isFinite(rawNurture.version) ? rawNurture.version : 1,
  };

  const events = Array.isArray(raw.events)
    ? raw.events.map(normalizeEvent).filter((e): e is CRMEvent => e !== null)
    : [];

  const offered = Array.isArray(raw.offered)
    ? raw.offered.filter((item): item is string => typeof item === 'string')
    : [];

  return {
    ...raw,
    id: typeof raw.id === 'string' ? raw.id : String(raw.id ?? ''),
    parent,
    athlete: typeof raw.athlete === 'string' ? raw.athlete : '',
    age: typeof raw.age === 'number' && Number.isFinite(raw.age) ? raw.age : 0,
    phone,
    stage: typeof raw.stage === 'string' && raw.stage.trim() ? raw.stage : 'New inquiry',
    revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : 0,
    hold: typeof raw.hold === 'string' ? raw.hold : null,
    consent: Boolean(raw.consent),
    verified: Boolean(raw.verified),
    owner: typeof raw.owner === 'string' ? raw.owner : null,
    sms_draft: typeof raw.sms_draft === 'string' ? raw.sms_draft : '',
    note_draft: typeof raw.note_draft === 'string' ? raw.note_draft : '',
    selection: typeof raw.selection === 'string' ? raw.selection : null,
    booking: raw.booking && typeof raw.booking === 'object' ? raw.booking : null,
    callback: raw.callback && typeof raw.callback === 'object' ? raw.callback : null,
    events,
    offered,
    nurture,
  };
}

export function normalizeCRMState(raw: CRMState): CRMState {
  const loc = raw?.location && typeof raw.location === 'object' ? raw.location : null;
  const wf = raw?.workflow && typeof raw.workflow === 'object' ? raw.workflow : null;
  const threads = Array.isArray(raw?.threads)
    ? (raw.threads as unknown[]).filter((t): t is PartialThread => !!t && typeof t === 'object').map(normalizeCRMThread)
    : [];

  return {
    ...raw,
    location: {
      id: typeof loc?.id === 'string' ? loc.id : '',
      name: typeof loc?.name === 'string' ? loc.name : '',
      timezone: typeof loc?.timezone === 'string' && loc.timezone.trim() ? loc.timezone : 'UTC',
      sender: typeof loc?.sender === 'string' ? loc.sender : '',
      connection: typeof loc?.connection === 'string' ? loc.connection : 'missing',
      simulated: Boolean(loc?.simulated),
    },
    threads,
    slots: Array.isArray(raw?.slots) ? raw.slots : [],
    workflow: {
      version: typeof wf?.version === 'number' && Number.isFinite(wf.version) ? wf.version : 1,
      enabled: Boolean(wf?.enabled),
      delay_minutes: typeof wf?.delay_minutes === 'number' && Number.isFinite(wf.delay_minutes) ? wf.delay_minutes : 1440,
      wording: typeof wf?.wording === 'string' ? wf.wording : '',
      authority: wf?.authority === 'delegated' ? 'delegated' : 'draft',
      knowledge: typeof wf?.knowledge === 'string' ? wf.knowledge : '',
      history: Array.isArray(wf?.history) ? wf.history : [],
    },
    internal_tasks: Array.isArray(raw?.internal_tasks) ? raw.internal_tasks : [],
    reminders: Array.isArray(raw?.reminders) ? raw.reminders : [],
  };
}
