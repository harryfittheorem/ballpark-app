import type { SuiteSnapshot, SuiteWorkflow } from './suite-types';

export type ContactWorkflowRun = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  thread_id: string;
  status: string;
  category: 'active' | 'past';
  trigger: string | null;
  reason: string | null;
  version: number | null;
  entered_at: string | null;
  updated_at: string | null;
  next_at: string | null;
};

export type ContactWorkflowGroups = {
  active: ContactWorkflowRun[];
  past: ContactWorkflowRun[];
};

const ACTIVE_STATUSES = new Set(['active', 'waiting', 'held']);

const TRIGGER_LABELS: Record<string, string> = {
  lead_created: 'Contact created',
  stage_changed: 'Stage changed',
  tag_changed: 'Tag changed',
  booking: 'Booking updated',
  appointment_status: 'Appointment status',
  facebook_lead_form_submitted: 'Facebook lead form submitted',
  form_submitted: 'Form submitted',
  attendance: 'Attendance updated',
  enrollment: 'Enrollment updated',
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  waiting: 'Waiting',
  held: 'Held',
  exited: 'Exited',
  completed: 'Completed',
  stopped: 'Stopped',
  cancelled: 'Cancelled',
};

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function timestampMs(value: string | null): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

export function workflowRunStatusLabel(status: string): string {
  const key = (status || '').trim().toLowerCase();
  if (!key) return 'Unknown';
  if (STATUS_LABELS[key]) return STATUS_LABELS[key];
  return key.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
}

export function workflowTriggerLabel(trigger: string | null): string {
  if (!trigger) return '';
  const key = trigger.trim().toLowerCase();
  if (TRIGGER_LABELS[key]) return TRIGGER_LABELS[key];
  return trigger.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
}

export function groupContactWorkflowRuns(
  snapshot: Pick<SuiteSnapshot, 'workflows' | 'records'> | null | undefined,
  threadIds: readonly string[],
): ContactWorkflowGroups {
  const allowedThreads = new Set(threadIds.map(id => id.trim()).filter(Boolean));
  if (!snapshot || !allowedThreads.size) return { active: [], past: [] };

  const workflowsById = new Map<string, SuiteWorkflow>();
  for (const wf of snapshot.workflows ?? []) {
    if (wf?.id) workflowsById.set(wf.id, wf);
  }

  const workflowRecordsById = new Map<string, { name: string | null; trigger: string | null }>();
  for (const rec of snapshot.records ?? []) {
    if (rec?.kind === 'workflow' && rec.id) {
      workflowRecordsById.set(rec.id, {
        name: nonEmptyString(rec.data?.name),
        trigger: nonEmptyString(rec.data?.trigger),
      });
    }
  }

  const active: ContactWorkflowRun[] = [];
  const past: ContactWorkflowRun[] = [];

  for (const rec of snapshot.records ?? []) {
    if (rec?.kind !== 'run') continue;
    const data = rec.data && typeof rec.data === 'object' ? rec.data : {};
    const threadId = nonEmptyString(data.thread_id);
    if (!threadId || !allowedThreads.has(threadId)) continue;

    const workflowId = nonEmptyString(data.workflow_id) ?? '';
    const liveWorkflow = workflowId ? workflowsById.get(workflowId) : undefined;
    const recordWorkflow = workflowId ? workflowRecordsById.get(workflowId) : undefined;
    const pinnedSnapshot = data.snapshot && typeof data.snapshot === 'object'
      ? data.snapshot as Record<string, unknown>
      : null;

    const workflowName =
      nonEmptyString(liveWorkflow?.name) ??
      recordWorkflow?.name ??
      nonEmptyString(pinnedSnapshot?.name) ??
      'Untitled workflow';

    const rawStatus = nonEmptyString(data.status)?.toLowerCase() ?? 'exited';
    const category: 'active' | 'past' = ACTIVE_STATUSES.has(rawStatus) ? 'active' : 'past';
    const trigger =
      nonEmptyString(liveWorkflow?.trigger) ??
      recordWorkflow?.trigger ??
      nonEmptyString(pinnedSnapshot?.trigger) ??
      null;
    const reason =
      nonEmptyString(data.reason) ??
      nonEmptyString(data.exit_reason) ??
      null;
    const version = numberOrNull(data.version) ?? numberOrNull(pinnedSnapshot?.version);
    const enteredAt = nonEmptyString(data.entered_at) ?? nonEmptyString(rec.created_at);
    const updatedAt = nonEmptyString(rec.updated_at) ?? nonEmptyString(rec.created_at) ?? enteredAt;
    const nextAt = nonEmptyString(data.next_at);

    const item: ContactWorkflowRun = {
      id: rec.id,
      workflow_id: workflowId,
      workflow_name: workflowName,
      thread_id: threadId,
      status: rawStatus,
      category,
      trigger,
      reason,
      version,
      entered_at: enteredAt,
      updated_at: updatedAt,
      next_at: nextAt,
    };

    if (category === 'active') active.push(item);
    else past.push(item);
  }

  const byNewest = (a: ContactWorkflowRun, b: ContactWorkflowRun) =>
    (timestampMs(b.updated_at) || timestampMs(b.entered_at)) -
    (timestampMs(a.updated_at) || timestampMs(a.entered_at));

  active.sort(byNewest);
  past.sort(byNewest);
  return { active, past };
}
