import { z } from 'zod';

/**
 * Call outcomes ("dispositions"): what staff mark on a call once it ends.
 * Pure helpers only (no server imports) so the route, the screens and the
 * tests share one list. The database repeats this list in a CHECK constraint.
 */
export const CALL_OUTCOMES = ['no_answer', 'answered', 'voicemail', 'follow_up', 'not_interested', 'incorrect_number'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  no_answer: 'No answer',
  answered: 'Answered',
  voicemail: 'Voicemail',
  follow_up: 'Follow up',
  not_interested: 'Not interested',
  incorrect_number: 'Incorrect number',
};

export function callOutcomeLabel(outcome: string | null | undefined): string {
  return outcome && outcome in CALL_OUTCOME_LABELS ? CALL_OUTCOME_LABELS[outcome as CallOutcome] : 'No outcome yet';
}

export const NOTE_MAX = 500;

const uuid = z.string().uuid();

export const saveOutcomeSchema = z.object({
  location_id: uuid,
  thread_id: uuid,
  call_id: uuid,
  outcome: z.enum(CALL_OUTCOMES, { message: 'Choose a call outcome' }),
  note: z.string().trim().max(NOTE_MAX, `Keep the note under ${NOTE_MAX} characters`).optional(),
}).strict();

export const historyQuerySchema = z.object({
  location_id: uuid,
  thread_id: uuid,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface CallHistoryItem {
  call_id: string;
  thread_id: string;
  status: string;
  created_at: string;
  attempted_at: string | null;
  outcome: CallOutcome | null;
  note: string | null;
  set_by: string | null;
  outcome_at: string | null;
}

/** Postgres codes the database functions raise on purpose, with what staff should read. */
export const DISPOSITION_ERRORS: Record<string, { status: number; message: string }> = {
  CD001: { status: 404, message: 'That contact is not at this location.' },
  CD002: { status: 404, message: 'That call does not belong to this contact.' },
  CD003: { status: 400, message: 'Choose a call outcome.' },
  CD004: { status: 400, message: `Keep the note under ${NOTE_MAX} characters.` },
  CD005: { status: 404, message: 'Call not found.' },
  CD006: { status: 409, message: 'This call was never dialed, so it has no outcome to record.' },
};

/** The function or table is not there: the pending migration has not been applied. */
export function isMissingSchema(code: string | null): boolean {
  return code === 'PGRST202' || code === '42883' || code === '42P01' || code === 'PGRST205';
}
