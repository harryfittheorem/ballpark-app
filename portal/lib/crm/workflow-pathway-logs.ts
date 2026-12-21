import type { SuiteOpportunity, SuiteRecord, SuiteWorkflow, WorkflowStep } from "./suite-types";
import type { CRMState } from "./types";

type ThreadLike = Partial<CRMState["threads"][number]> & { email?: string | null };

export type EnrollmentHistoryStatus =
  | "Waiting For Time"
  | "Active"
  | "Finished"
  | "Failed"
  | "Held"
  | "Removed";

export type ExecutionLogStatus =
  | "Added To Workflow"
  | "Waiting"
  | "Wait Finished"
  | "Executed"
  | "Finished"
  | "Skipped"
  | "Failed"
  | "Held"
  | "Removed";

export const ENROLLMENT_HISTORY_STATUSES: EnrollmentHistoryStatus[] = [
  "Waiting For Time",
  "Active",
  "Finished",
  "Failed",
  "Held",
  "Removed",
];

export const EXECUTION_LOG_STATUSES: ExecutionLogStatus[] = [
  "Added To Workflow",
  "Waiting",
  "Wait Finished",
  "Executed",
  "Finished",
  "Skipped",
  "Failed",
  "Held",
  "Removed",
];

export type ContactDirectoryEntry = {
  threadId: string;
  name: string;
  athlete: string;
  phone: string;
  email: string;
  subtext: string;
};

export type EnrollmentHistoryRow = {
  runId: string;
  workflowId: string;
  threadId: string;
  contactName: string;
  contactSubtext: string;
  enrollmentReason: string;
  enrollmentSource: string;
  triggerLabel: string;
  dateEnrolled: string;
  currentStepId: string | null;
  currentActionLabel: string;
  currentActionType: string;
  currentStatus: EnrollmentHistoryStatus;
  nextExecutionOn: string | null;
  isActive: boolean;
  canJumpToStep: boolean;
  rawStatus: string;
  rawReason: string;
  version: number | null;
};

export type ExecutionLogRow = {
  id: string;
  runId: string;
  workflowId: string;
  threadId: string;
  contactName: string;
  contactSubtext: string;
  stepId: string | null;
  actionLabel: string;
  actionType: string;
  branchName: string | null;
  status: ExecutionLogStatus;
  executedOn: string;
  result: string;
  enrollmentReason: string;
  triggerLabel: string;
  details: Record<string, unknown>;
  canJumpToStep: boolean;
  isLegacyFallback: boolean;
  orderIndex: number;
};

export type EnrollmentHistoryFilter = {
  dateFrom?: string;
  dateTo?: string;
  status?: string;
  search?: string;
};

export type ExecutionLogFilter = {
  dateFrom?: string;
  dateTo?: string;
  action?: string;
  status?: string;
  search?: string;
  threadId?: string;
};

export type PaginatedResult<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
};

const TRIGGER_LABELS: Record<string, string> = {
  lead_created: "Contact Created",
  stage_changed: "Pipeline Stage Changed",
  tag_changed: "Contact Tag",
  booking: "Booking Updated",
  appointment_status: "Appointment Status",
  facebook_lead_form_submitted: "Facebook Lead Form Submitted",
  form_submitted: "Form Submitted",
  customer_replied: "Customer Replied",
  attendance: "Attendance Updated",
  enrollment: "Enrollment Updated",
};

const STEP_TYPE_LABELS: Record<string, string> = {
  add_to_workflow_entry: "Add to workflow",
  wait: "Wait",
  branch: "If / Else",
  reply_or_timeout: "Wait for Reply",
  sms: "Send SMS",
  test_sms: "Send Test SMS",
  customer_replied_skipped: "Inbound Reply (Not Matched)",
  email: "Send Email",
  internal_notification: "Send Internal Notification",
  tag: "Add Contact Tag",
  remove_tag: "Remove Contact Tag",
  find_opportunity: "Find Opportunity",
  upsert_opportunity: "Create / Update Opportunity",
  add_to_workflow: "Add to Workflow",
  remove_from_workflow: "Remove from Workflow",
  task: "Create Task",
  draft: "Save Draft Message",
  exit: "End Workflow",
  hold: "Contact Hold",
  resume: "Resumed Workflow",
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function numOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function friendlyTriggerLabel(triggerType: string | null | undefined): string {
  const key = str(triggerType).toLowerCase();
  if (!key) return "Workflow Trigger";
  if (TRIGGER_LABELS[key]) return TRIGGER_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function friendlyStepTypeLabel(stepType: string | null | undefined): string {
  const key = str(stepType).toLowerCase();
  if (!key) return "Workflow Step";
  if (STEP_TYPE_LABELS[key]) return STEP_TYPE_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function formatPathwayDateTime(iso: string | null | undefined, timezone?: string | null): string {
  const raw = str(iso);
  if (!raw) return "Not available";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "Not available";
  const tz = str(timezone) || "America/Chicago";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
  }
}

function buildSubtext(athlete: string, phone: string, email: string): string {
  const parts = [athlete, phone || email].filter(Boolean);
  return parts.join(" · ");
}

/**
 * Build a reliable thread_id -> ContactDirectoryEntry lookup from:
 * 1. Inbox threads (state.threads)
 * 2. Location opportunities (snapshot.opportunities — covers ALL crm_threads in the location)
 * 3. Run-level contact snapshots (run.data.contact_name / contact_athlete / contact_phone / contact_email)
 */
export function buildContactDirectory(args: {
  threads?: readonly ThreadLike[];
  opportunities?: readonly Partial<SuiteOpportunity>[];
  runs?: readonly SuiteRecord[];
}): Map<string, ContactDirectoryEntry> {
  const map = new Map<string, ContactDirectoryEntry>();

  const upsert = (
    threadId: string,
    candidate: { name?: string; athlete?: string; phone?: string; email?: string },
  ) => {
    const id = str(threadId);
    if (!id) return;
    const prev = map.get(id);
    const name = prev?.name || str(candidate.name);
    const athlete = prev?.athlete || str(candidate.athlete);
    const phone = prev?.phone || str(candidate.phone);
    const email = prev?.email || str(candidate.email);
    map.set(id, {
      threadId: id,
      name: name || athlete || phone || email || "",
      athlete,
      phone,
      email,
      subtext: buildSubtext(athlete && athlete !== name ? athlete : "", phone, email),
    });
  };

  for (const t of args.threads || []) {
    if (!t?.id) continue;
    upsert(t.id, {
      name: str(t.parent),
      athlete: str(t.athlete),
      phone: str(t.phone),
      email: str(t.email),
    });
  }

  for (const o of args.opportunities || []) {
    const tid = str(o?.thread_id || o?.id);
    if (!tid) continue;
    upsert(tid, {
      name: str(o?.adult),
      athlete: str(o?.athlete),
      phone: str(o?.phone),
    });
  }

  for (const r of args.runs || []) {
    const data = asObj(r?.data);
    const tid = str(data.thread_id);
    if (!tid) continue;
    upsert(tid, {
      name: str(data.contact_name),
      athlete: str(data.contact_athlete),
      phone: str(data.contact_phone),
      email: str(data.contact_email),
    });
  }

  return map;
}

export function resolveContactForThread(
  directory: Map<string, ContactDirectoryEntry>,
  threadId: string,
  runData?: Record<string, unknown>,
): { name: string; subtext: string } {
  const id = str(threadId);
  const found = id ? directory.get(id) : undefined;
  if (found && found.name) {
    return { name: found.name, subtext: found.subtext };
  }
  const fallbackName =
    str(runData?.contact_name) ||
    str(runData?.contact_athlete) ||
    str(runData?.contact_phone) ||
    str(runData?.contact_email) ||
    (id ? `Contact ${id.slice(-8)}` : "Unknown contact");
  const fallbackSubtext = buildSubtext(
    str(runData?.contact_athlete) !== fallbackName ? str(runData?.contact_athlete) : "",
    str(runData?.contact_phone),
    str(runData?.contact_email),
  );
  return { name: fallbackName, subtext: fallbackSubtext };
}

function getRunSnapshotSteps(runData: Record<string, unknown>, workflow?: SuiteWorkflow | null): WorkflowStep[] {
  const snap = asObj(runData.snapshot);
  if (Array.isArray(snap.published_steps) && snap.published_steps.length > 0) {
    return snap.published_steps as WorkflowStep[];
  }
  if (Array.isArray(snap.steps) && snap.steps.length > 0) {
    return snap.steps as WorkflowStep[];
  }
  if (workflow?.published_steps?.length) return workflow.published_steps;
  if (workflow?.steps?.length) return workflow.steps;
  return [];
}

function stepLabelFromStep(step: WorkflowStep | null | undefined, fallbackType?: string): string {
  if (step) {
    const explicit = str(step.label);
    if (explicit) return explicit;
    return friendlyStepTypeLabel(step.type);
  }
  return friendlyStepTypeLabel(fallbackType);
}

function resolveEnrollmentOrigin(
  runData: Record<string, unknown>,
  workflow?: SuiteWorkflow | null,
): { reason: string; source: string; triggerLabel: string } {
  const explicitReason = str(runData.enrollment_reason);
  const explicitSource = str(runData.enrollment_source);
  const explicitTriggerLabel = str(runData.trigger_label);
  const triggerType = str(runData.trigger_type);
  const sourceWfName = str(runData.source_workflow_name);
  const eventKey = str(runData.event);
  const snap = asObj(runData.snapshot);
  const wfTrigger = triggerType || str(snap.trigger) || str(workflow?.trigger);

  const triggerLabel =
    explicitTriggerLabel ||
    (wfTrigger ? friendlyTriggerLabel(wfTrigger) : "");

  if (explicitReason) {
    return {
      reason: explicitReason,
      source: explicitSource || "trigger",
      triggerLabel: triggerLabel || explicitReason,
    };
  }

  if (eventKey.startsWith("test:") || runData.is_test_run === true) {
    return { reason: "Test workflow run", source: "test", triggerLabel: "Test workflow run" };
  }
  if (eventKey.startsWith("manual:")) {
    return { reason: "Manual enrollment", source: "manual", triggerLabel: "Manual enrollment" };
  }
  if (eventKey.startsWith("bulk:")) {
    return { reason: "Bulk enrollment", source: "bulk", triggerLabel: "Bulk enrollment" };
  }
  if (eventKey.startsWith("workflow-action:")) {
    const label = sourceWfName ? `Added by workflow: ${sourceWfName}` : "Added by another workflow";
    return { reason: label, source: "workflow_action", triggerLabel: label };
  }
  if (eventKey.startsWith("facebook_lead_form:")) {
    return {
      reason: "Facebook Lead Form Submitted",
      source: "trigger",
      triggerLabel: "Facebook Lead Form Submitted",
    };
  }
  if (eventKey.startsWith("form:") || eventKey.startsWith("lead_form:")) {
    return { reason: "Form submitted", source: "form", triggerLabel: "Form submitted" };
  }

  const fallbackLabel = triggerLabel || "Workflow Trigger";
  return {
    reason: fallbackLabel,
    source: explicitSource || "trigger",
    triggerLabel: fallbackLabel,
  };
}

function normalizeEnrollmentStatus(rawStatus: string, rawReason: string): EnrollmentHistoryStatus {
  const s = str(rawStatus).toLowerCase();
  const r = str(rawReason).toLowerCase();
  if (s === "waiting") return "Waiting For Time";
  if (s === "active" || s === "pending_sms" || s === "pending_email") return "Active";
  if (s === "completed" || s === "finished") return "Finished";
  if (s === "failed" || s === "error") return "Failed";
  if (s === "held") return "Held";
  if (s === "removed" || s === "cancelled" || s === "stopped") return "Removed";
  if (s === "exited") {
    if (
      r.includes("removed") ||
      r.includes("cancel") ||
      r.includes("stop") ||
      r.includes("missing")
    ) {
      return "Removed";
    }
    return "Finished";
  }
  return "Active";
}

function extractBranchName(entry: Record<string, unknown>, stepType: string, result: string): string | null {
  const direct = str(entry.branch_name);
  if (direct) return direct;
  const details = asObj(entry.details);
  const fromDetails = str(details.branch_name);
  if (fromDetails) return fromDetails;

  if (stepType === "reply_or_timeout") {
    const outcome = str(details.outcome).toLowerCase();
    if (outcome === "replied" || /\breplied\b/i.test(result)) return "Replied";
    if (outcome === "timeout" || /\btimed\s*out\b|\btimeout\b|\bwait expired\b/i.test(result)) {
      return "Timed out";
    }
  }

  if (stepType === "branch") {
    const routedMatch = result.match(/Condition routed to\s+(.+?)(?:\s*\((?:End|END)\))?$/i);
    if (routedMatch?.[1]) return routedMatch[1].trim();
    const arrowMatch = result.match(/->\s*(yes|no|unknown)\b/i);
    if (arrowMatch?.[1]) {
      const token = arrowMatch[1].toLowerCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    }
    const legacyBranch = result.match(/^Branch\s+(yes|no|unknown)$/i);
    if (legacyBranch?.[1]) {
      const token = legacyBranch[1].toLowerCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    }
  }
  return null;
}

function normalizeExecutionLogStatus(
  rawStatus: string,
  stepType: string,
  result: string,
): ExecutionLogStatus {
  const s = str(rawStatus).toLowerCase();
  const r = str(result).toLowerCase();

  if (s === "added_to_workflow") return "Added To Workflow";
  if (s === "waiting") return "Waiting";
  if (s === "wait_finished") return "Wait Finished";
  if (s === "executed" || s === "sent" || s === "delivered" || s === "ok") return "Executed";
  if (s === "finished" || s === "completed") return "Finished";
  if (s === "skipped") return "Skipped";
  if (s === "failed" || s === "error") return "Failed";
  if (s === "held") return "Held";
  if (s === "removed" || s === "cancelled" || s === "stopped") return "Removed";

  // Legacy inference when history entry had no explicit status
  if (stepType === "add_to_workflow_entry") return "Added To Workflow";
  if (stepType === "exit" || r.includes("exited workflow") || r.includes("completed all workflow steps")) {
    return "Finished";
  }
  if (r.includes("wait elapsed") || r.includes("wait finished") || r.includes("wait expired")) {
    return "Wait Finished";
  }
  if (r.startsWith("waiting") || r.includes("deferred outside workflow time window")) {
    return "Waiting";
  }
  if (r.includes("skipped")) return "Skipped";
  if (r.includes("failed") || r.includes("error")) return "Failed";
  if (r.includes("hold") || r.includes("bounded loop")) return "Held";
  if (r.includes("removed")) return "Removed";
  return "Executed";
}

export function buildEnrollmentHistoryRows(args: {
  runs: readonly SuiteRecord[];
  workflow: SuiteWorkflow | null;
  liveSteps?: readonly WorkflowStep[];
  contactDirectory: Map<string, ContactDirectoryEntry>;
}): EnrollmentHistoryRow[] {
  const liveStepIds = new Set((args.liveSteps || args.workflow?.steps || []).map(s => s.id));
  const rows: EnrollmentHistoryRow[] = [];

  for (const run of args.runs) {
    const data = asObj(run.data);
    if (
      data.is_test_sms === true ||
      str(data.enrollment_source) === "test_sms" ||
      data.is_reply_log === true ||
      str(data.enrollment_source) === "customer_replied_skipped"
    ) {
      continue;
    }
    const threadId = str(data.thread_id);
    const workflowId = str(data.workflow_id) || args.workflow?.id || "";
    const contact = resolveContactForThread(args.contactDirectory, threadId, data);
    const origin = resolveEnrollmentOrigin(data, args.workflow);
    const snapSteps = getRunSnapshotSteps(data, args.workflow);
    const stepById = new Map(snapSteps.map(s => [s.id, s]));

    const rawStatus = str(data.status) || "active";
    const rawReason = str(data.reason) || str(data.exit_reason) || "";
    const currentStatus = normalizeEnrollmentStatus(rawStatus, rawReason);

    const pendingSms = asObj(data.pending_sms);
    const pendingEmail = asObj(data.pending_email);
    const history = Array.isArray(data.history) ? (data.history as Record<string, unknown>[]) : [];
    const lastHistory = history.length > 0 ? asObj(history[history.length - 1]) : null;
    const cursorIdx = numOrNull(data.cursor);
    const cursorStep = cursorIdx !== null && cursorIdx >= 0 && cursorIdx < snapSteps.length
      ? snapSteps[cursorIdx]
      : null;

    const currentStepId =
      str(data.current_step_id) ||
      str(data.waiting_step) ||
      str(pendingSms.step_id) ||
      str(pendingEmail.step_id) ||
      str(cursorStep?.id) ||
      str(lastHistory?.step || lastHistory?.id) ||
      null;

    const matchedStep = currentStepId ? stepById.get(currentStepId) : cursorStep;
    const currentActionType =
      str(data.current_step_type) ||
      str(matchedStep?.type) ||
      str(lastHistory?.type) ||
      (currentStatus === "Finished" ? "exit" : "step");
    const currentActionLabel =
      str(data.current_step_label) ||
      (matchedStep ? stepLabelFromStep(matchedStep) : "") ||
      str(lastHistory?.label) ||
      (currentStatus === "Finished" ? "End Workflow" : friendlyStepTypeLabel(currentActionType));

    const dateEnrolled = str(data.entered_at) || str(run.created_at) || str(run.updated_at);
    const isActive =
      currentStatus === "Active" || currentStatus === "Waiting For Time" || currentStatus === "Held";
    const rawNextAt = str(data.next_at);
    const nextExecutionOn =
      (currentStatus === "Waiting For Time" || currentStatus === "Active") && rawNextAt
        ? rawNextAt
        : null;

    const snap = asObj(data.snapshot);
    const version = numOrNull(data.version) ?? numOrNull(snap.version);

    rows.push({
      runId: run.id,
      workflowId,
      threadId,
      contactName: contact.name,
      contactSubtext: contact.subtext,
      enrollmentReason: origin.reason,
      enrollmentSource: origin.source,
      triggerLabel: origin.triggerLabel,
      dateEnrolled,
      currentStepId,
      currentActionLabel,
      currentActionType,
      currentStatus,
      nextExecutionOn,
      isActive,
      canJumpToStep: Boolean(currentStepId && liveStepIds.has(currentStepId)),
      rawStatus,
      rawReason,
      version,
    });
  }

  rows.sort((a, b) => {
    const msA = Date.parse(a.dateEnrolled) || 0;
    const msB = Date.parse(b.dateEnrolled) || 0;
    return msB - msA;
  });

  return rows;
}

export function buildExecutionLogRows(args: {
  runs: readonly SuiteRecord[];
  workflow: SuiteWorkflow | null;
  liveSteps?: readonly WorkflowStep[];
  contactDirectory: Map<string, ContactDirectoryEntry>;
}): ExecutionLogRow[] {
  const liveStepIds = new Set((args.liveSteps || args.workflow?.steps || []).map(s => s.id));
  const rows: ExecutionLogRow[] = [];

  for (const run of args.runs) {
    const data = asObj(run.data);
    const threadId = str(data.thread_id);
    const workflowId = str(data.workflow_id) || args.workflow?.id || "";
    const contact = resolveContactForThread(args.contactDirectory, threadId, data);
    const origin = resolveEnrollmentOrigin(data, args.workflow);
    const snapSteps = getRunSnapshotSteps(data, args.workflow);
    const stepById = new Map(snapSteps.map(s => [s.id, s]));
    const dateEnrolled = str(data.entered_at) || str(run.created_at) || str(run.updated_at);

    const history = Array.isArray(data.history)
      ? (data.history as Record<string, unknown>[])
      : [];

    const isSyntheticLogOnly =
      data.is_test_sms === true ||
      str(data.enrollment_source) === "test_sms" ||
      data.is_reply_log === true ||
      str(data.enrollment_source) === "customer_replied_skipped";
    const hasAddEntry = history.some(
      h =>
        str(h?.status).toLowerCase() === "added_to_workflow" ||
        str(h?.type).toLowerCase() === "add_to_workflow_entry" ||
        str(h?.id) === "add_to_workflow",
    );

    if (!hasAddEntry && !isSyntheticLogOnly && dateEnrolled) {
      rows.push({
        id: `${run.id}:legacy-add`,
        runId: run.id,
        workflowId,
        threadId,
        contactName: contact.name,
        contactSubtext: contact.subtext,
        stepId: null,
        actionLabel: "Add to workflow",
        actionType: "add_to_workflow_entry",
        branchName: null,
        status: "Added To Workflow",
        executedOn: dateEnrolled,
        result: origin.reason,
        enrollmentReason: origin.reason,
        triggerLabel: origin.triggerLabel,
        details: {
          source: origin.source,
          trigger_label: origin.triggerLabel,
          event_key: str(data.event) || undefined,
          legacy_synthesized: true,
        },
        canJumpToStep: false,
        isLegacyFallback: true,
        orderIndex: -1,
      });
    }

    history.forEach((rawEntry, idx) => {
      const entry = asObj(rawEntry);
      const stepId = str(entry.step || entry.id) || null;
      const matchedStep = stepId ? stepById.get(stepId) : undefined;
      const actionType =
        str(entry.type) ||
        str(matchedStep?.type) ||
        "step";
      const result = str(entry.result) || str(entry.reason) || "";
      const explicitLabel = str(entry.label);
      const actionLabel =
        explicitLabel ||
        (matchedStep ? stepLabelFromStep(matchedStep) : friendlyStepTypeLabel(actionType));
      const branchName = extractBranchName(entry, actionType, result);
      const status = normalizeExecutionLogStatus(str(entry.status), actionType, result);
      const executedOn = str(entry.at) || str(run.updated_at) || dateEnrolled;

      const details: Record<string, unknown> = {
        ...asObj(entry.details),
      };
      if (branchName && !details.branch_name) details.branch_name = branchName;
      if (entry.rendered_subject && !details.rendered_subject) details.rendered_subject = entry.rendered_subject;
      if (entry.rendered_body && !details.rendered_body) details.rendered_body = entry.rendered_body;
      if (entry.attempt_id && !details.attempt_id) details.attempt_id = entry.attempt_id;

      const isLegacyFallback = !explicitLabel && !str(entry.status);

      rows.push({
        id: `${run.id}:h:${idx}`,
        runId: run.id,
        workflowId,
        threadId,
        contactName: contact.name,
        contactSubtext: contact.subtext,
        stepId,
        actionLabel,
        actionType,
        branchName,
        status,
        executedOn,
        result: result || status,
        enrollmentReason: origin.reason,
        triggerLabel: origin.triggerLabel,
        details,
        canJumpToStep: Boolean(stepId && liveStepIds.has(stepId)),
        isLegacyFallback,
        orderIndex: idx,
      });
    });

    // Legacy fallback: if a pre-existing run is currently waiting and has no waiting history row for its waiting_step
    const rawStatus = str(data.status).toLowerCase();
    const waitingStepId = str(data.waiting_step);
    if (rawStatus === "waiting" && waitingStepId) {
      const hasWaitRow = history.some(
        h => str(h?.step || h?.id) === waitingStepId && str(h?.status).toLowerCase() === "waiting",
      );
      if (!hasWaitRow) {
        const matchedStep = stepById.get(waitingStepId);
        rows.push({
          id: `${run.id}:legacy-wait:${waitingStepId}`,
          runId: run.id,
          workflowId,
          threadId,
          contactName: contact.name,
          contactSubtext: contact.subtext,
          stepId: waitingStepId,
          actionLabel: stepLabelFromStep(matchedStep, "wait"),
          actionType: str(matchedStep?.type) || "wait",
          branchName: null,
          status: "Waiting",
          executedOn: str(run.updated_at) || dateEnrolled,
          result: str(data.reason) || "Waiting",
          enrollmentReason: origin.reason,
          triggerLabel: origin.triggerLabel,
          details: {
            minutes: matchedStep?.minutes ?? null,
            resume_at: str(data.next_at) || null,
            legacy_synthesized: true,
          },
          canJumpToStep: Boolean(liveStepIds.has(waitingStepId)),
          isLegacyFallback: true,
          orderIndex: history.length,
        });
      }
    }
  }

  rows.sort((a, b) => {
    const msA = Date.parse(a.executedOn) || 0;
    const msB = Date.parse(b.executedOn) || 0;
    if (msB !== msA) return msB - msA;
    if (a.runId === b.runId) return b.orderIndex - a.orderIndex;
    return b.id.localeCompare(a.id);
  });

  return rows;
}

function matchesDateRange(iso: string, dateFrom?: string, dateTo?: string): boolean {
  const from = str(dateFrom);
  const to = str(dateTo);
  if (!from && !to) return true;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return false;
  if (from) {
    const startMs = Date.parse(`${from}T00:00:00.000Z`);
    if (Number.isFinite(startMs) && ms < startMs) return false;
  }
  if (to) {
    const endMs = Date.parse(`${to}T23:59:59.999Z`);
    if (Number.isFinite(endMs) && ms > endMs) return false;
  }
  return true;
}

export function filterEnrollmentHistoryRows(
  rows: readonly EnrollmentHistoryRow[],
  filter: EnrollmentHistoryFilter,
): EnrollmentHistoryRow[] {
  const statusFilter = str(filter.status);
  const q = str(filter.search).toLowerCase();

  return rows.filter(row => {
    if (!matchesDateRange(row.dateEnrolled, filter.dateFrom, filter.dateTo)) return false;
    if (statusFilter && statusFilter !== "all" && row.currentStatus !== statusFilter) return false;
    if (q) {
      const hay = `${row.contactName} ${row.contactSubtext} ${row.enrollmentReason} ${row.currentActionLabel} ${row.currentStatus}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function filterExecutionLogRows(
  rows: readonly ExecutionLogRow[],
  filter: ExecutionLogFilter,
): ExecutionLogRow[] {
  const threadId = str(filter.threadId);
  const actionFilter = str(filter.action);
  const statusFilter = str(filter.status);
  const q = str(filter.search).toLowerCase();

  return rows.filter(row => {
    if (threadId && row.threadId !== threadId) return false;
    if (!matchesDateRange(row.executedOn, filter.dateFrom, filter.dateTo)) return false;
    if (actionFilter && actionFilter !== "all") {
      if (row.actionLabel !== actionFilter && row.actionType !== actionFilter) return false;
    }
    if (statusFilter && statusFilter !== "all" && row.status !== statusFilter) return false;
    if (q) {
      const hay = `${row.contactName} ${row.contactSubtext} ${row.actionLabel} ${row.branchName || ""} ${row.status} ${row.result} ${row.enrollmentReason}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getExecutionLogActionOptions(rows: readonly ExecutionLogRow[]): string[] {
  const set = new Set<string>();
  for (const row of rows) {
    if (row.actionLabel) set.add(row.actionLabel);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function paginateRows<T>(
  rows: readonly T[],
  requestedPage: number,
  pageSize = 20,
): PaginatedResult<T> {
  const safeSize = Math.max(1, Math.min(200, Math.floor(pageSize || 20)));
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const page = Math.max(1, Math.min(totalPages, Math.floor(requestedPage || 1)));
  const startIndex = (page - 1) * safeSize;
  const items = rows.slice(startIndex, startIndex + safeSize);
  const endIndex = startIndex + items.length;
  return {
    items,
    total,
    page,
    pageSize: safeSize,
    totalPages,
    startIndex,
    endIndex,
  };
}

function escapeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildExecutionLogsCsv(
  rows: readonly ExecutionLogRow[],
  timezone?: string | null,
): string {
  const header = [
    "Record",
    "Contact Details",
    "Action",
    "Branch",
    "Status",
    "Executed On",
    "Enrollment Reason",
    "Outcome",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.contactName,
        row.contactSubtext,
        row.actionLabel,
        row.branchName || "",
        row.status,
        formatPathwayDateTime(row.executedOn, timezone),
        row.enrollmentReason,
        row.result,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}
