import { NextResponse } from 'next/server';
import { ChecklistAuthError } from './access';
import { ChecklistDataError } from './db';

export function checklistError(error: unknown) {
  if (error instanceof ChecklistAuthError) return NextResponse.json({ error: error.message }, { status: error.status });
  const message = error instanceof Error ? error.message : 'Checklist could not be loaded.';
  if (error instanceof ChecklistDataError && /gm_checklist|confirmed_with_family|schema cache|does not exist/i.test(message)) {
    return NextResponse.json({ error: 'Checklist storage is not ready yet. Apply the checklist migration, then try again.' }, { status: 503 });
  }
  console.error('[checklist]', message);
  return NextResponse.json({ error: 'Checklist could not be loaded. Please retry.' }, { status: 500 });
}
