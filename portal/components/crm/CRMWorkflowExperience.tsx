"use client";

import { visiblePoll } from '@/lib/visiblePoll';
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bell, Briefcase, Check, CheckSquare, ChevronDown, ChevronRight, ChevronUp, Clock, FileText, Film, GitBranch, LogOut, Mail, MessageSquare, Paperclip, Plus, PlusCircle, Search, Tag, Trash2, Upload, User, Workflow, X, XCircle } from "lucide-react";
import CRMWorkflowListView from "./CRMWorkflowListView";
import type { CRMState } from "@/lib/crm/types";
import type { CalendarAppointment, CalendarSnapshot, LeadCalendar } from "@/lib/crm/calendar-types";
import type { PipelineSnapshot, SalesOpportunity, SalesPipeline, SalesStage } from "@/lib/crm/pipeline-types";
import type { AppointmentEnrollTarget, AppointmentStatusFilterRow, AppointmentStatusValue, ConditionBranch, ConditionRule, ConditionRuleOperator, ConditionSegment, ContactCreatedFilterRow, FacebookLeadFormFilterRow, FormSubmittedFilterRow, InternalNotificationChannel, InternalNotificationRedirect, InternalNotificationUserType, RemoveWorkflowScope, StageChangedFilterRow, SuiteSnapshot, SuiteWorkflow, WorkflowSmsAttachment, WorkflowStep, WorkflowTimeWindow, WorkflowTrigger } from "@/lib/crm/suite-types";
import {
  formatWorkflowEnrollmentSummary,
  REMOVE_WORKFLOW_SCOPES,
  validateWorkflowEnrollmentStep,
} from "@/lib/crm/workflow-enrollment-actions";
import {
  formatInternalNotificationSummary,
  getDefaultUserTypeForChannel,
  getUserTypeOptionsForChannel,
  INTERNAL_NOTIFICATION_CHANNELS,
  INTERNAL_NOTIFICATION_REDIRECTS,
  normalizeCustomPhone,
  validateInternalNotificationStep,
} from "@/lib/crm/workflow-internal-notification";
import {
  collectBranchChain,
  CONDITION_OPERATOR_META,
  applyConditionRecipe,
  createDefaultConditionBranch,
  createDefaultConditionRule,
  createDefaultConditionSegment,
  createMorningAfternoonEveningRecipe,
  createOutsideBusinessHoursRecipe,
  CURRENT_HOUR_OPTIONS,
  formatConditionBranchSummary,
  formatConditionStepSummary,
  formatHourEnd12h,
  formatTime12h,
  getBranchOwnedStepIds,
  getConditionBranches,
  isBranchForkStep,
  isReplyOrTimeoutStep,
  isStructuredConditionStep,
  normalizeToWholeHour,
  removeStepFromBranchGraph,
  TIME_OF_DAY_OPTIONS,
  validateConditionStep,
  validateReplyOrTimeoutStep,
  wireStepIntoBranch,
  type BranchInsertContext,
} from "@/lib/crm/workflow-condition";
import type { MetaLeadAdsSnapshot } from "@/lib/crm/meta-lead-ads-types";
import {
  createEmptyFacebookFilter,
  FACEBOOK_FILTER_LABELS,
  formatFacebookTriggerSummary,
  getFacebookTriggerFilterRows,
  getFormsForFacebookPage,
  getSelectedFacebookPageId,
  pruneFormsForFacebookPage,
  type FacebookFilterKind,
  type FacebookFormOption,
  type FacebookPageOption,
} from "@/lib/crm/workflow-facebook-trigger";
import {
  createEmptyFormFilter,
  FORM_FILTER_LABELS,
  formatFormTriggerSummary,
  getFormTriggerFilterRows,
  type FormFilterKind,
  type LeadCaptureFormOption,
} from "@/lib/crm/workflow-form-trigger";
import {
  APPOINTMENT_ENROLL_TARGETS,
  primaryAppointmentStatus,
  APPOINTMENT_EVENT_TYPES,
  APPOINTMENT_FILTER_LABELS,
  APPOINTMENT_STATUS_OPTIONS,
  createEmptyAppointmentFilter,
  evaluateAppointmentTriggerMatch,
  formatAppointmentStatusLabel,
  formatAppointmentTriggerSummary,
  getAppointmentTriggerFilterRows,
  validateAppointmentTriggerFilters,
  type AppointmentFilterKind,
  type AppointmentStatusOperator,
} from "@/lib/crm/workflow-appointment-trigger";
import {
  formatOpportunityStepSummary,
  getActivePipelines,
  getStagesForPipeline,
  normalizeOpportunityValue,
  OPPORTUNITY_STATUSES,
  validateFindOpportunityStep,
  validateUpsertOpportunityStep,
} from "@/lib/crm/workflow-opportunity";
import {
  createEmptyStageFilter,
  evaluateStageTriggerMatch,
  formatStageTriggerSummary,
  getSelectedPipelineIdFromRows,
  getStageTriggerFilterRows,
  pruneStagesForPipeline,
  STAGE_FILTER_LABELS,
  STATUS_OPERATOR_LABELS,
  TAG_OPERATOR_LABELS,
  validateStageTriggerFilters,
  type StageFilterKind,
  type StageStatusOperator,
  type StageTagOperator,
} from "@/lib/crm/workflow-stage-trigger";
import {
  formatAdvanceWindowSummary,
  normalizeAdvanceWindow,
  validateWaitStep,
} from "@/lib/crm/wait-window";
import { APPOINTMENT_WAIT_PRESETS, formatAppointmentWaitSummary } from "@/lib/crm/appointment-wait";
import { splitReplyKeywords } from "@/lib/crm/reply-match";
import { withCanvasPoint } from "@/lib/crm/workflow-layout";
import {
  attachmentDisplayName,
  formatAttachmentSize,
  isImageAttachment,
  isVideoAttachment,
  MAX_SMS_ATTACHMENTS,
  MAX_SMS_ATTACHMENT_BYTES,
  normalizePhoneWithCountryCode,
  SMS_ATTACHMENT_ACCEPT,
  TEST_SMS_COUNTRY_CODES,
  validateAttachmentUrl,
  validateSmsAttachments,
} from "@/lib/crm/sms-attachments";
import {
  canonicalizeStepTags,
  canonicalizeTriggerTags,
  dedupeTagNames,
  findMissingTagNames,
  findMissingTriggerTags,
  normalizeTagName,
  resolveStepTagNames,
  tagKey,
  validateRequiredTags,
  validateTagTrigger,
} from "@/lib/crm/workflow-tags";
import CRMExperienceDialog from "./CRMExperienceDialog";
import CRMCustomMerge from "./CRMCustomMerge";
import WorkflowEmailEditor from "./WorkflowEmailEditor";
import WorkflowEnrollmentHistoryTab from "./WorkflowEnrollmentHistoryTab";
import WorkflowExecutionLogsTab from "./WorkflowExecutionLogsTab";
import WorkflowSmsLivePreview from "./WorkflowSmsLivePreview";
import {
  buildContactDirectory,
  buildEnrollmentHistoryRows,
  buildExecutionLogRows,
  resolveContactForThread,
} from "@/lib/crm/workflow-pathway-logs";
import {
  firstEmailStepError,
  htmlToPlainText,
  parseEmailList,
  plainTextToHtml,
  validateEmailStepFields,
  type EmailStepFieldErrors,
} from "@/lib/crm/workflow-email";
import type { ReactNode } from "react";
import "./ghl-experience.css";

type Props = {
  snapshot: SuiteSnapshot; state: CRMState; workflow: SuiteWorkflow | null; steps: WorkflowStep[];
  selectedId: string; busy: boolean; readOnly: boolean;
  locationId?: string; preview?: boolean;
  value: (key: string, fallback?: string) => string; setValue: (key: string, value: string) => void;
  onSelect: (id: string) => void; onSteps: (steps: WorkflowStep[]) => void;
  onSave: (stepsOverride?: WorkflowStep[], triggersOverride?: WorkflowTrigger[]) => Promise<boolean>; onPublish?: () => Promise<boolean>;
  onTogglePause?: (pauseNew: boolean, pauseOutbound: boolean) => Promise<boolean>;
  onTest: (threadId: string) => Promise<boolean>;
  onTestEnroll?: (threadId: string) => Promise<boolean>;
  onEnroll?: (threadId: string) => Promise<boolean>;
  onRefresh?: () => Promise<void> | void;
  onCancelRun?: (runId: string, contactName: string) => Promise<boolean>;
  onOpenLocationWorkflow: () => void;
  onCreateTag?: (name: string) => Promise<{ id: string; name: string } | null>;
  feedback?: ReactNode;
};

const WEEKDAY_LABELS: Array<{ day: number; short: string; label: string }> = [
  { day: 0, short: "Sun", label: "Sunday" },
  { day: 1, short: "Mon", label: "Monday" },
  { day: 2, short: "Tue", label: "Tuesday" },
  { day: 3, short: "Wed", label: "Wednesday" },
  { day: 4, short: "Thu", label: "Thursday" },
  { day: 5, short: "Fri", label: "Friday" },
  { day: 6, short: "Sat", label: "Saturday" },
];

function parseTimeWindow(raw: string, fallback?: WorkflowTimeWindow | null): WorkflowTimeWindow {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<WorkflowTimeWindow>;
      if (parsed && typeof parsed === "object") {
        return {
          enabled: Boolean(parsed.enabled),
          start_time: typeof parsed.start_time === "string" ? parsed.start_time : "09:00",
          end_time: typeof parsed.end_time === "string" ? parsed.end_time : "17:00",
          days: Array.isArray(parsed.days) ? parsed.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6) : [1, 2, 3, 4, 5],
        };
      }
    } catch { /* fall through */ }
  }
  if (fallback && typeof fallback === "object") {
    return {
      enabled: Boolean(fallback.enabled),
      start_time: fallback.start_time || "09:00",
      end_time: fallback.end_time || "17:00",
      days: Array.isArray(fallback.days) && fallback.days.length ? fallback.days : [1, 2, 3, 4, 5],
    };
  }
  return { enabled: false, start_time: "09:00", end_time: "17:00", days: [1, 2, 3, 4, 5] };
}

type TagOption = { id: string; name: string };

/**
 * Shared location tag picker used across all workflow tag fields:
 * - Trigger "Contact has tags" & tag filter
 * - Add tag action
 * - Remove tag action
 * - Tag-based conditions
 */
function WorkflowTagPicker({
  label,
  values,
  tags,
  disabled,
  placeholder,
  maxTags,
  onChange,
  onCreateTag,
  onError,
  error,
  searchValue,
  onSearchChange,
}: {
  label: string;
  values: string[];
  tags: TagOption[];
  disabled: boolean;
  placeholder: string;
  maxTags?: number;
  onChange: (nextValues: string[]) => void;
  onCreateTag?: (name: string) => Promise<{ id: string; name: string } | null>;
  onError?: (message: string) => void;
  error?: string;
  searchValue?: string;
  onSearchChange?: (next: string) => void;
}) {
  const [internalSearch, setInternalSearch] = useState("");
  const search = searchValue !== undefined ? searchValue : internalSearch;
  const setSearch = (next: string) => {
    if (onSearchChange) onSearchChange(next);
    else setInternalSearch(next);
  };
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const trimmed = normalizeTagName(search);
  const trimmedKey = tagKey(trimmed);
  const selectedKeys = new Set(values.map(tagKey));
  const matches = tags.filter(
    t => !trimmedKey || tagKey(t.name).includes(trimmedKey),
  );
  const exactExisting = trimmedKey
    ? tags.find(t => tagKey(t.name) === trimmedKey)
    : undefined;
  const canCreate = Boolean(onCreateTag && trimmed && !exactExisting && !disabled);

  const addTagName = (name: string) => {
    const next = maxTags === 1
      ? dedupeTagNames([name], tags)
      : dedupeTagNames([...values, name], tags);
    onChange(next);
    setSearch("");
    setOpen(false);
    onError?.("");
  };

  const removeTagName = (name: string) => {
    const targetKey = tagKey(name);
    onChange(values.filter(v => tagKey(v) !== targetKey));
    onError?.("");
  };

  const handleCreate = async () => {
    if (!canCreate || !onCreateTag || creating) return;
    setCreating(true);
    onError?.("");
    try {
      const created = await onCreateTag(trimmed);
      if (created) {
        addTagName(created.name);
      } else {
        onError?.(`Could not create tag "${trimmed}" in this location.`);
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="cg-tag-combobox">
      <span className="cg-tag-combobox-label">{label}</span>
      {values.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
          {values.map(tagName => (
            <span
              key={tagKey(tagName)}
              className="cg-tag-pill"
              style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
            >
              <span>{tagName}</span>
              {!disabled && (
                <button
                  type="button"
                  className="cg-tag-clear"
                  aria-label={`Remove tag ${tagName}`}
                  onClick={() => removeTagName(tagName)}
                  style={{ padding: 0, display: "inline-flex", alignItems: "center" }}
                >
                  <X size={11} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div className="cg-tag-search-wrap">
        <Search size={13} />
        <input
          type="text"
          aria-label={label}
          placeholder={placeholder}
          maxLength={80}
          disabled={disabled || creating}
          value={search}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 160)}
          onChange={e => {
            setSearch(e.target.value);
            setOpen(true);
            onError?.("");
          }}
          onKeyDown={e => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (exactExisting) {
                addTagName(exactExisting.name);
              } else if (canCreate) {
                void handleCreate();
              } else if (matches.length === 1) {
                addTagName(matches[0].name);
              }
            }
          }}
        />
      </div>
      {(open || Boolean(trimmed)) && !disabled && (
        <div className="cg-tag-dropdown" role="listbox" aria-label={`${label} options`}>
          {matches.map(tag => {
            const isSelected = selectedKeys.has(tagKey(tag.name));
            return (
              <button
                type="button"
                key={tag.id}
                className={isSelected ? "selected" : ""}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  if (isSelected) removeTagName(tag.name);
                  else addTagName(tag.name);
                }}
              >
                <span>{tag.name}</span>
                {isSelected && <Check size={12} />}
              </button>
            );
          })}
          {canCreate && (
            <button
              type="button"
              className="cg-tag-create-btn"
              disabled={creating}
              onMouseDown={e => e.preventDefault()}
              onClick={() => void handleCreate()}
            >
              <span className="cg-tag-create-plus"><Plus size={12} /></span>
              <span>{creating ? "Creating…" : <>Create tag <strong>&lsquo;{trimmed}&rsquo;</strong></>}</span>
            </button>
          )}
          {!matches.length && !canCreate && <p className="cg-tag-empty">No matching tags.</p>}
        </div>
      )}
      {error && (
        <p role="alert" style={{ margin: "6px 0 0", color: "var(--ui-danger-text, #f87171)", fontSize: 12, fontWeight: 600 }}>
          {error}
        </p>
      )}
    </div>
  );
}

type ActionCategory = "Communication" | "Contact" | "Opportunities" | "Workflow & Flow";

const ACTION_CATEGORIES: ActionCategory[] = [
  "Communication",
  "Contact",
  "Opportunities",
  "Workflow & Flow",
];

const kinds: { type: WorkflowStep["type"]; label: string; subtitle: string; category: ActionCategory }[] = [
  { type: "wait", label: "Wait", subtitle: "Pause for a set duration, or wait until before the appointment.", category: "Workflow & Flow" },
  { type: "branch", label: "Condition", subtitle: "Route contacts down yes, no, or unknown paths.", category: "Workflow & Flow" },
  { type: "reply_or_timeout", label: "Reply or timeout", subtitle: "Wait for a reply or branch when time expires.", category: "Workflow & Flow" },
  { type: "task", label: "Staff task", subtitle: "Create an internal follow-up task for staff.", category: "Contact" },
  { type: "tag", label: "Apply tag", subtitle: "Add a specified tag to the contact.", category: "Contact" },
  { type: "remove_tag", label: "Remove tag", subtitle: "Remove one or more tags from the contact.", category: "Contact" },
  { type: "find_opportunity", label: "Find opportunity", subtitle: "Check if the contact has a matching opportunity (e.g. Won).", category: "Opportunities" },
  { type: "upsert_opportunity", label: "Create / Update Opportunity", subtitle: "Create or update an opportunity in a selected pipeline and stage.", category: "Opportunities" },
  { type: "sms", label: "SMS action", subtitle: "Send an automated SMS message to the contact.", category: "Communication" },
  { type: "email", label: "Send email", subtitle: "Send an automated email via the location's Gmail OAuth.", category: "Communication" },
  { type: "internal_notification", label: "Internal Notification", subtitle: "Send a notification to someone other than the contact.", category: "Communication" },
  { type: "add_to_workflow", label: "Add to Workflow", subtitle: "Adds the Contact to another workflow.", category: "Workflow & Flow" },
  { type: "remove_from_workflow", label: "Remove from Workflow", subtitle: "Removes the Contact from a specific workflow.", category: "Workflow & Flow" },
  { type: "exit", label: "Exit", subtitle: "End this workflow run for the contact.", category: "Workflow & Flow" },
];

function renderActionIcon(type: WorkflowStep["type"]) {
  switch (type) {
    case "sms": return <MessageSquare size={15} />;
    case "email": return <Mail size={15} />;
    case "draft": return <FileText size={15} />;
    case "internal_notification": return <Bell size={15} />;
    case "tag": return <Tag size={15} />;
    case "remove_tag": return <Tag size={15} />;
    case "task": return <CheckSquare size={15} />;
    case "find_opportunity": return <Search size={15} />;
    case "upsert_opportunity": return <Briefcase size={15} />;
    case "branch": return <GitBranch size={15} />;
    case "wait": return <Clock size={15} />;
    case "reply_or_timeout": return <Clock size={15} />;
    case "add_to_workflow": return <PlusCircle size={15} />;
    case "remove_from_workflow": return <XCircle size={15} />;
    case "exit": return <LogOut size={15} />;
    default: return <Workflow size={15} />;
  }
}

type ActionPickerTarget =
  | { kind: "main"; afterIndex: number; label: string }
  | { kind: "branch"; pickerKey: string; ctx: BranchInsertContext; label: string };

const RECENT_ACTIONS_STORAGE_KEY = "cg_wf_recent_action_types_v1";

const triggers: Array<[WorkflowTrigger["type"], string]> = [
  ["lead_created", "Contact created"],
  ["stage_changed", "Pipeline stage changed"],
  ["tag_changed", "Contact tag"],
  ["appointment_status", "Appointment status"],
  ["form_submitted", "Form submitted"],
  ["facebook_lead_form_submitted", "Facebook lead form submitted"],
  ["booking", "Booking updated"],
  ["attendance", "Attendance updated"],
  ["enrollment", "Enrollment updated"],
  ["customer_replied", "Customer Replied"],
];

const LEGACY_HIDDEN_TRIGGERS = new Set<WorkflowTrigger["type"]>([
  "booking",
  "attendance",
  "enrollment",
]);

function getContactTriggerFilterRows(t?: WorkflowTrigger): ContactCreatedFilterRow[] {
  if (!t || t.type !== "lead_created") return [];
  if (Array.isArray(t.filters?.contact_filters) && t.filters.contact_filters.length > 0) {
    return t.filters.contact_filters.map(r => ({
      id: r.id || crypto.randomUUID(),
      kind: "tag" as const,
      operator: r.operator === "not_equals" || r.operator === "contains_any" ? r.operator : "equals",
      tags: Array.isArray(r.tags) ? r.tags : [],
    }));
  }
  if (t.filters?.tag && t.filters.tag.trim()) {
    return [{ id: "legacy-tag-filter", kind: "tag", operator: "equals", tags: [t.filters.tag.trim()] }];
  }
  return [];
}

function formatContactTriggerSummary(t: WorkflowTrigger): string {
  const rows = getContactTriggerFilterRows(t).filter(r => r.tags.length > 0);
  const parts: string[] = [];
  for (const r of rows) {
    const opLabel = r.operator === "not_equals" ? "not equal to" : r.operator === "contains_any" ? "includes any of" : "equals to";
    parts.push(`Tag ${opLabel} ${r.tags.join(", ")}`);
  }
  if (t.filters?.source) parts.push(`Source: ${t.filters.source}`);
  if (t.filters?.program) parts.push(`Program: ${t.filters.program}`);
  if (t.filters?.stage) parts.push(`Stage: ${t.filters.stage}`);
  return parts.length > 0 ? parts.join(" · ") : "Any new contact in this location";
}

function parseWorkflowTriggers(
  raw: string,
  fallbackTriggers?: WorkflowTrigger[],
  legacyTrigger = "lead_created",
  legacyFilters?: { source?: string; program?: string; stage?: string; tag?: string },
): WorkflowTrigger[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as WorkflowTrigger[];
    } catch { /* fall through */ }
  }
  if (Array.isArray(fallbackTriggers) && fallbackTriggers.length > 0) {
    return fallbackTriggers;
  }
  return [
    {
      id: "primary-trigger",
      type: (legacyTrigger || "lead_created") as WorkflowTrigger["type"],
      filters: legacyFilters ? { ...legacyFilters } : {},
    },
  ];
}

function formatWaitSummary(
  minutes: number | undefined,
  advanceWindow?: WorkflowTimeWindow | null,
  step?: WorkflowStep,
): string {
  if (step?.wait_mode === "appointment") {
    const summary = formatAppointmentWaitSummary(step);
    const windowSummary = formatAdvanceWindowSummary(advanceWindow);
    return windowSummary ? `${summary} · Resume ${windowSummary}` : summary;
  }
  const m = minutes ?? 30;
  let base: string;
  if (m >= 1440 && m % 1440 === 0) {
    const d = m / 1440;
    base = `Wait ${d} ${d === 1 ? "day" : "days"}`;
  } else if (m >= 60 && m % 60 === 0) {
    const h = m / 60;
    base = `Wait ${h} ${h === 1 ? "hour" : "hours"}`;
  } else {
    base = `Wait ${m} ${m === 1 ? "minute" : "minutes"}`;
  }
  const windowSummary = formatAdvanceWindowSummary(advanceWindow);
  return windowSummary ? `${base} · Resume ${windowSummary}` : base;
}

export default function CRMWorkflowExperience(p: Props) {
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState("Builder");
  const [query, setQuery] = useState("");
  const [insert, setInsert] = useState<number | null>(null);
  const [branchPickerKey, setBranchPickerKey] = useState<string | null>(null);
  const [branchInsert, setBranchInsert] = useState<BranchInsertContext | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [testMode, setTestMode] = useState<"lead" | "simulate">("lead");
  const [testLeadSearch, setTestLeadSearch] = useState("");
  const [testThread, setTestThread] = useState("");
  const [testCompleted, setTestCompleted] = useState(false);
  const [testRunDone, setTestRunDone] = useState(false);
  const [testRunThreadId, setTestRunThreadId] = useState("");
  const [testLeadCreateOpen, setTestLeadCreateOpen] = useState(false);
  const [testLeadCreating, setTestLeadCreating] = useState(false);
  const [testLeadError, setTestLeadError] = useState("");
  const [newTestLead, setNewTestLead] = useState({ name: "", phone: "", email: "" });
  const [testEnrollOpen, setTestEnrollOpen] = useState(false);
  const [testEnrollSearch, setTestEnrollSearch] = useState("");
  const [testEnrollThread, setTestEnrollThread] = useState("");
  const [testEnrollDone, setTestEnrollDone] = useState(false);
  const [waitUnits, setWaitUnits] = useState<Record<string, "minutes" | "hours" | "days">>({});
  const [logThreadFilter, setLogThreadFilter] = useState("");
  const [mergePickerOpen, setMergePickerOpen] = useState(false);

  // Right-hand inspector drawer state (step-level save like GoHighLevel)
  const [drawerMode, setDrawerMode] = useState<"none" | "trigger" | "step" | "actions">("none");
  const [actionPickerTarget, setActionPickerTarget] = useState<ActionPickerTarget | null>(null);
  const [actionSearch, setActionSearch] = useState("");
  const [recentActionTypes, setRecentActionTypes] = useState<WorkflowStep["type"][]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(RECENT_ACTIONS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((t): t is WorkflowStep["type"] => typeof t === "string").slice(0, 5) : [];
    } catch {
      return [];
    }
  });
  const [draftStep, setDraftStep] = useState<WorkflowStep | null>(null);
  const [draftStepIsNew, setDraftStepIsNew] = useState(false);
  const [draftInsertAfter, setDraftInsertAfter] = useState<number>(-1);
  const [drawerError, setDrawerError] = useState("");
  const [smsAttachmentUrlInput, setSmsAttachmentUrlInput] = useState("");
  const [smsAttachmentError, setSmsAttachmentError] = useState("");
  const [smsUploading, setSmsUploading] = useState(false);
  const [testSmsCountryCode, setTestSmsCountryCode] = useState("+1");
  const [testSmsPhone, setTestSmsPhone] = useState("");
  const [testSmsSending, setTestSmsSending] = useState(false);
  const [testSmsResult, setTestSmsResult] = useState<{ ok: boolean; message: string } | null>(null);
  const smsFileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const clampZoom = (value: number) => Math.min(1.5, Math.max(0.4, Math.round(value * 100) / 100));
  const zoomIn = () => setCanvasZoom(z => clampZoom(z + 0.1));
  const zoomOut = () => setCanvasZoom(z => clampZoom(z - 0.1));
  const resetZoom = () => setCanvasZoom(1);
  const fitCanvasToWidth = () => {
    const container = canvasRef.current;
    const stage = canvasStageRef.current;
    if (!container || !stage) return;
    const naturalWidth = stage.scrollWidth;
    const availableWidth = Math.max(320, container.clientWidth - 40);
    if (!naturalWidth) return;
    const ratio = availableWidth / naturalWidth;
    setCanvasZoom(ratio >= 1 ? 1 : clampZoom(Math.floor(ratio * 20) / 20));
    container.scrollTo({ left: 0, behavior: "smooth" });
  };
  useEffect(() => {
    const container = canvasRef.current;
    if (!container || tab !== "Builder") return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        setCanvasZoom(z => clampZoom(z + (event.deltaY < 0 ? 0.1 : -0.1)));
      } else if (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        container.scrollLeft += event.deltaY;
      }
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [tab]);
  const smsWordingRef = useRef<HTMLTextAreaElement | null>(null);
  const editorSectionRef = useRef<HTMLElement | null>(null);
  const [editorViewportHeight, setEditorViewportHeight] = useState<number | null>(null);
  const [pendingScrollNodeId, setPendingScrollNodeId] = useState<string | null>(null);
  const scrollNodeIntoCanvas = (nodeId: string) => {
    setPendingScrollNodeId(nodeId);
  };

  useEffect(() => {
    if (!pendingScrollNodeId) return;
    const container = canvasRef.current;
    if (!container) return;
    const frame = window.requestAnimationFrame(() => {
      const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(pendingScrollNodeId)
        : pendingScrollNodeId.replace(/"/g, '\\"');
      const target = container.querySelector<HTMLElement>(`[data-wf-node="${escaped}"]`);
      if (target) {
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const targetTopInScroll = targetRect.top - containerRect.top + container.scrollTop;
        const targetLeftInScroll = targetRect.left - containerRect.left + container.scrollLeft;
        const desiredTop = Math.max(
          0,
          targetTopInScroll - Math.max(36, (container.clientHeight - targetRect.height) / 2),
        );
        const desiredLeft = Math.max(
          0,
          targetLeftInScroll - Math.max(36, (container.clientWidth - targetRect.width) / 2),
        );
        container.scrollTo({ top: desiredTop, left: desiredLeft, behavior: "smooth" });
      }
      setPendingScrollNodeId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingScrollNodeId, p.steps.length, drawerMode, draftStep?.id, insert]);

  useEffect(() => {
    if (drawerMode !== "actions") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerMode("none");
        setActionPickerTarget(null);
        setActionSearch("");
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerMode]);

  // Send email drawer UI state
  const [emailFieldErrors, setEmailFieldErrors] = useState<EmailStepFieldErrors>({});
  const [emailShowCc, setEmailShowCc] = useState(false);
  const [emailShowBcc, setEmailShowBcc] = useState(false);
  const [emailAdditionalOpen, setEmailAdditionalOpen] = useState(false);
  const [emailTokenField, setEmailTokenField] = useState<"from_name" | "from_email" | "subject" | "preheader" | null>(null);
  const [emailOpenPendingTag, setEmailOpenPendingTag] = useState("");
  const [emailClickPendingTag, setEmailClickPendingTag] = useState("");
  const [testEmailsInput, setTestEmailsInput] = useState("");
  const [testEmailSending, setTestEmailSending] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [triggerDraft, setTriggerDraft] = useState<{
    id: string;
    name: string;
    isNew: boolean;
    type: WorkflowTrigger["type"];
    source: string;
    program: string;
    stage: string;
    tag: string;
    tag_action: "" | "added" | "removed";
    stage_filters: StageChangedFilterRow[];
    contact_filters: ContactCreatedFilterRow[];
    who_to_enroll: AppointmentEnrollTarget;
    appointment_filters: AppointmentStatusFilterRow[];
    facebook_filters: FacebookLeadFormFilterRow[];
    form_filters: FormSubmittedFilterRow[];
    replied_to_workflow_id: string;
    contains_phrases: string[];
    positive_keywords: string;
    negative_keywords: string;
    reply_intent: "any" | "positive" | "negative";
    contact_has_tags: string[];
  } | null>(null);
  const stepsAtDrawerOpen = useRef<WorkflowStep[] | null>(null);
  const conditionBaseline = useRef<WorkflowStep | null>(null);
  const [stageFilterFieldErrors, setStageFilterFieldErrors] = useState<Record<string, string>>({});
  const [apptFilterFieldErrors, setApptFilterFieldErrors] = useState<Record<string, string>>({});
  const [triggerPendingPhrase, setTriggerPendingPhrase] = useState("");
  const [triggerPendingTag, setTriggerPendingTag] = useState("");
  const [stepPendingTag, setStepPendingTag] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [pipelines, setPipelines] = useState<SalesPipeline[]>([]);
  const [pipelineStages, setPipelineStages] = useState<SalesStage[]>([]);
  const [pipelineOpportunities, setPipelineOpportunities] = useState<SalesOpportunity[]>([]);
  const [pipelinesLoading, setPipelinesLoading] = useState(false);
  const [locationCalendars, setLocationCalendars] = useState<LeadCalendar[]>([]);
  const [locationAppointments, setLocationAppointments] = useState<CalendarAppointment[]>([]);
  const [calendarsLoading, setCalendarsLoading] = useState(false);
  const [testAppointmentId, setTestAppointmentId] = useState("");
  const [facebookPages, setFacebookPages] = useState<FacebookPageOption[]>([]);
  const [facebookForms, setFacebookForms] = useState<FacebookFormOption[]>([]);
  const [facebookLoading, setFacebookLoading] = useState(false);
  const [leadCaptureForms, setLeadCaptureForms] = useState<LeadCaptureFormOption[]>([]);
  const [leadCaptureFormsLoading, setLeadCaptureFormsLoading] = useState(false);

  const effectiveLocationIdForPipelines = p.locationId || p.state.location.id;
  useEffect(() => {
    if (!effectiveLocationIdForPipelines) return;
    let active = true;
    setPipelinesLoading(true);
    const url = `/api/crm/pipelines?location_id=${encodeURIComponent(effectiveLocationIdForPipelines)}${p.preview ? "&preview=1" : ""}`;
    fetch(url, { cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then((payload: { data?: PipelineSnapshot } | null) => {
        if (!active || !payload?.data) return;
        setPipelines(payload.data.pipelines || []);
        setPipelineStages(payload.data.stages || []);
        setPipelineOpportunities(payload.data.opportunities || []);
      })
      .catch(() => {
        /* non-fatal; dropdowns show empty state */
      })
      .finally(() => {
        if (active) setPipelinesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveLocationIdForPipelines, p.preview]);

  useEffect(() => {
    if (!effectiveLocationIdForPipelines) return;
    let active = true;
    setCalendarsLoading(true);
    const url = `/api/crm/calendars?location_id=${encodeURIComponent(effectiveLocationIdForPipelines)}${p.preview ? "&preview=1" : ""}`;
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then((payload: { snapshot?: CalendarSnapshot; data?: CalendarSnapshot } | null) => {
        const snap = payload?.snapshot || payload?.data;
        if (!active || !snap) return;
        setLocationCalendars(snap.calendars || []);
        setLocationAppointments(snap.appointments || []);
      })
      .catch(() => {
        /* non-fatal */
      })
      .finally(() => {
        if (active) setCalendarsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveLocationIdForPipelines, p.preview]);

  useEffect(() => {
    if (!effectiveLocationIdForPipelines) return;
    let active = true;
    setFacebookLoading(true);
    const url = `/api/crm/meta-lead-ads?location_id=${encodeURIComponent(effectiveLocationIdForPipelines)}${p.preview ? "&preview=1" : ""}`;
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then((payload: { data?: MetaLeadAdsSnapshot } | null) => {
        if (!active || !payload?.data) return;
        const conn = payload.data.connection;
        const forms = payload.data.forms || [];
        const pageMap = new Map<string, FacebookPageOption>();
        if (conn?.page_id) {
          pageMap.set(conn.page_id, { id: conn.page_id, name: conn.page_name || conn.page_id });
        }
        for (const pg of conn?.available_pages || []) {
          if (pg?.id && !pageMap.has(pg.id)) {
            pageMap.set(pg.id, { id: pg.id, name: pg.name || pg.id });
          }
        }
        for (const f of forms) {
          if (f.page_id && !pageMap.has(f.page_id)) {
            pageMap.set(f.page_id, { id: f.page_id, name: f.page_id });
          }
        }
        setFacebookPages(Array.from(pageMap.values()));
        setFacebookForms(
          forms.map(f => ({
            id: f.id,
            meta_form_id: f.meta_form_id,
            page_id: f.page_id,
            name: f.name,
            active: f.active,
          })),
        );
      })
      .catch(() => {
        /* non-fatal; dropdowns still allow Any */
      })
      .finally(() => {
        if (active) setFacebookLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveLocationIdForPipelines, p.preview]);

  useEffect(() => {
    if (!effectiveLocationIdForPipelines) return;
    let active = true;
    setLeadCaptureFormsLoading(true);
    const url = `/api/crm/forms?location_id=${encodeURIComponent(effectiveLocationIdForPipelines)}${p.preview ? "&preview=1" : ""}`;
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(res => (res.ok ? res.json() : null))
      .then((payload: { data?: { forms?: Array<{ id: string; name: string; slug: string; status?: string }> } } | null) => {
        if (!active || !payload?.data?.forms) return;
        setLeadCaptureForms(
          payload.data.forms.map(f => ({
            id: String(f.id),
            name: String(f.name || f.slug || f.id),
            slug: String(f.slug || ""),
            status: f.status,
          })),
        );
      })
      .catch(() => {
        /* non-fatal; dropdowns still allow Any */
      })
      .finally(() => {
        if (active) setLeadCaptureFormsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveLocationIdForPipelines, p.preview]);

  const activePipelines = getActivePipelines(pipelines);

  const deepLinkApplied = useRef(false);
  const onSelectRef = useRef(p.onSelect);
  onSelectRef.current = p.onSelect;

  useEffect(() => {
    if (deepLinkApplied.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const wfId = params.get("workflow_id")?.trim() || "";
    const reqTab = params.get("tab")?.trim().toLowerCase() || "";
    const threadId = params.get("thread_id")?.trim() || "";
    if (!wfId) return;
    const found = p.snapshot.workflows.find(w => w.id === wfId);
    if (!found) return;
    deepLinkApplied.current = true;
    onSelectRef.current(found.id);
    setEditing(true);
    if (reqTab === "logs" || reqTab === "execution_logs") setTab("Execution logs");
    else if (reqTab === "history") setTab("Enrollment history");
    else if (reqTab === "settings") setTab("Settings");
    if (threadId) setLogThreadFilter(threadId);
  }, [p.snapshot.workflows]);

  const workflow = p.workflow;
  const name = p.value("name", workflow?.name ?? "");
  const trigger = p.value("trigger", workflow?.trigger ?? "lead_created");
  const reentry = p.value("reentry", workflow?.reentry ?? "never");
  const tags = p.snapshot.records.filter(r => r.kind === "tag" && r.data.archived !== true);
  const tagOptions: TagOption[] = tags.map(tag => ({ id: tag.id, name: String(tag.data.name || tag.id).trim() }));
  const connectedMailboxEmails = Array.from(
    new Set(
      p.snapshot.records
        .filter(r => r.kind === "mailbox")
        .map(r => String(r.data.mailbox || r.data.email || "").trim())
        .filter(Boolean),
    ),
  );
  const emailTemplates = p.snapshot.records
    .filter(r => r.kind === "template")
    .map(r => ({
      id: r.id,
      name: String(r.data.name || "Untitled template"),
      subject: String(r.data.subject || r.data.name || ""),
      wording: String(r.data.wording || ""),
    }));
  const runs = useMemo(
    () => p.snapshot.records.filter(r => r.kind === "run" && r.data.workflow_id === workflow?.id),
    [p.snapshot.records, workflow?.id],
  );
  const record = p.snapshot.records.find(r => r.id === workflow?.id);
  const contactDirectory = useMemo(
    () =>
      buildContactDirectory({
        threads: p.state.threads,
        opportunities: p.snapshot.opportunities,
        runs,
      }),
    [p.state.threads, p.snapshot.opportunities, runs],
  );
  const enrollmentHistoryRows = useMemo(
    () =>
      buildEnrollmentHistoryRows({
        runs,
        workflow,
        liveSteps: p.steps,
        contactDirectory,
      }),
    [runs, workflow, p.steps, contactDirectory],
  );
  const executionLogRows = useMemo(
    () =>
      buildExecutionLogRows({
        runs,
        workflow,
        liveSteps: p.steps,
        contactDirectory,
      }),
    [runs, workflow, p.steps, contactDirectory],
  );
  const logThreadFilterLabel = useMemo(() => {
    if (!logThreadFilter) return "";
    const resolved = resolveContactForThread(contactDirectory, logThreadFilter);
    return resolved.subtext ? `${resolved.name} · ${resolved.subtext}` : resolved.name;
  }, [contactDirectory, logThreadFilter]);
  const hasActiveWorkflowRuns = useMemo(
    () => enrollmentHistoryRows.some(r => r.isActive),
    [enrollmentHistoryRows],
  );
  const onRefreshRef = useRef(p.onRefresh);
  onRefreshRef.current = p.onRefresh;
  useEffect(() => {
    if (tab !== "Enrollment history" && tab !== "Execution logs") return;
    if (!p.busy) {
      void onRefreshRef.current?.();
    }
    const timer = visiblePoll(() => {
      if (document.visibilityState !== "visible") return;
      if (p.busy) return;
      void onRefreshRef.current?.();
    }, 10000);
    return () => timer();
  }, [tab, p.busy]);
  const savedTimeWindow = (workflow?.time_window ?? (record?.data.time_window as WorkflowTimeWindow | null | undefined)) ?? null;
  const timeWindow = parseTimeWindow(p.value("time_window", ""), savedTimeWindow);
  const savedStopOnResponse = Boolean(workflow?.stop_on_response ?? record?.data.stop_on_response ?? false);
  const rawStop = p.value("stop_on_response", "");
  const stopOnResponse = rawStop ? rawStop === "true" : savedStopOnResponse;
  const savedTriggers = workflow?.triggers ?? (Array.isArray(record?.data.triggers) ? (record?.data.triggers as WorkflowTrigger[]) : undefined);
  const workflowTriggers = parseWorkflowTriggers(
    p.value("triggers", ""),
    savedTriggers,
    trigger,
    workflow?.filters,
  );
  const setTimeWindow = (patch: Partial<WorkflowTimeWindow>) => {
    const next = { ...timeWindow, ...patch };
    p.setValue("time_window", JSON.stringify(next));
  };

  const effectiveLocationId = p.locationId || p.state.location.id;
  const mergeContactOptions = p.state.threads.map(t => ({ id: t.family_id ? `family:${t.family_id}` : `thread:${t.id}`, label: t.parent || t.phone || t.id.slice(0, 8) }));
  const mergeOpportunityOptions = p.state.threads.map(t => ({ id: t.id, label: `${t.parent || "Contact"}${t.athlete ? ` · ${t.athlete}` : ""}` }));

  const dirty = !workflow || name !== workflow.name || trigger !== workflow.trigger ||
    reentry !== workflow.reentry || JSON.stringify(p.steps) !== JSON.stringify(workflow.steps) ||
    stopOnResponse !== savedStopOnResponse ||
    JSON.stringify(timeWindow) !== JSON.stringify(parseTimeWindow("", savedTimeWindow)) ||
    JSON.stringify(workflowTriggers) !== JSON.stringify(parseWorkflowTriggers("", savedTriggers, workflow.trigger, workflow.filters)) ||
    (["source", "program", "stage", "tag"] as const).some(key => p.value(`filter_${key}`, workflow.filters?.[key] ?? "") !== (workflow.filters?.[key] ?? ""));

  const validTargets = (step: WorkflowStep, list: WorkflowStep[] = p.steps) => {
    if (isStructuredConditionStep(step) || isReplyOrTimeoutStep(step)) return true;
    return step.type !== "branch" ||
      Boolean(step.yes && step.no && list.some(s => s.id === step.yes) && list.some(s => s.id === step.no) &&
        (!step.unknown || list.some(s => s.id === step.unknown)));
  };

  const validateSingleStep = (step: WorkflowStep, list: WorkflowStep[]): string => {
    if (["task", "draft", "sms"].includes(step.type) && !String(step.text || "").trim()) {
      return step.type === "task" ? "Enter task instructions before saving this action." : "Enter message wording before saving this action.";
    }
    if (step.type === "sms") {
      const attErr = validateSmsAttachments(step.attachments);
      if (attErr) return attErr;
    }
    if (step.type === "email") {
      const emailErr = firstEmailStepError(step);
      if (emailErr) return emailErr;
    }
    if (["wait", "reply_or_timeout"].includes(step.type)) {
      const waitErr = validateWaitStep(step);
      if (waitErr) return waitErr;
    }
    if (isReplyOrTimeoutStep(step)) {
      const rotErr = validateReplyOrTimeoutStep(step, list);
      if (rotErr) return rotErr;
    }
    if (step.type === "tag" || step.type === "remove_tag") {
      const tagErr = validateRequiredTags(resolveStepTagNames(step, tagOptions));
      if (tagErr) return tagErr;
    }
    if (isStructuredConditionStep(step)) {
      const condErr = validateConditionStep(step, list);
      if (condErr) return condErr;
    } else if (step.type === "branch" && step.field === "contact_tag") {
      const tagErr = validateRequiredTags(step.tags || []);
      if (tagErr) return tagErr;
    }
    if (step.type === "upsert_opportunity") {
      const opErr = validateUpsertOpportunityStep(step, pipelineStages);
      if (opErr) return opErr;
    }
    if (step.type === "find_opportunity") {
      const opErr = validateFindOpportunityStep(step, pipelineStages);
      if (opErr) return opErr;
    }
    if (step.type === "internal_notification") {
      const notifErr = validateInternalNotificationStep(step);
      if (notifErr) return notifErr;
    }
    if (step.type === "add_to_workflow" || step.type === "remove_from_workflow") {
      const enrollErr = validateWorkflowEnrollmentStep(step, p.snapshot.workflows, workflow?.id);
      if (enrollErr) return enrollErr;
    }
    if (!validTargets(step, list)) {
      return "Choose valid branch targets before saving this action.";
    }
    return "";
  };

  const firstStepIssue = p.steps
    .map((step, index) => {
      const err = validateSingleStep(step, p.steps);
      if (!err) return "";
      const label = step.label || kinds.find(k => k.type === step.type)?.label || step.type;
      return `Step ${index + 1} (${label}): ${err}`;
    })
    .find(Boolean) || "";
  const valid = Boolean(name.trim() && p.steps.length && !firstStepIssue);
  const saveBlocker = !name.trim()
    ? "Workflow name: Enter a workflow name above to save."
    : !p.steps.length
      ? "Steps: Add at least one action step and click Save action."
      : firstStepIssue;

  const isPublishedActive = Boolean(
    workflow && workflow.status === "published" && !workflow.pause_new,
  );

  function getWaitUnit(stepId: string, minutes: number | undefined): "minutes" | "hours" | "days" {
    if (waitUnits[stepId]) return waitUnits[stepId];
    const m = minutes ?? 30;
    if (m >= 1440 && m % 1440 === 0) return "days";
    if (m >= 60 && m % 60 === 0) return "hours";
    return "minutes";
  }

  function getWaitDisplay(stepId: string, minutes: number | undefined): number {
    const m = minutes ?? 30;
    const unit = getWaitUnit(stepId, minutes);
    if (unit === "days") return m / 1440;
    if (unit === "hours") return m / 60;
    return m;
  }

  function insertSmsToken(token: string) {
    setDraftStep(prev => {
      if (!prev) return prev;
      const current = prev.text || "";
      const el = smsWordingRef.current;
      const start = el ? el.selectionStart : current.length;
      const end = el ? el.selectionEnd : current.length;
      const next = `${current.slice(0, start)}${token}${current.slice(end)}`;
      requestAnimationFrame(() => {
        const node = smsWordingRef.current;
        if (!node) return;
        const caret = start + token.length;
        node.focus();
        node.setSelectionRange(caret, caret);
      });
      return { ...prev, text: next };
    });
  }

  function setDraftWaitValue(step: WorkflowStep, displayVal: number, unit: "minutes" | "hours" | "days") {
    const mult = unit === "days" ? 1440 : unit === "hours" ? 60 : 1;
    const minMinutes = step.type === "wait" && step.advance_window?.enabled ? 0 : 1;
    const safeVal = Number.isFinite(displayVal) ? displayVal : minMinutes;
    setDraftStep({ ...step, minutes: Math.max(minMinutes, Math.round(safeVal * mult)) });
  }

  function updateDraftAdvanceWindow(step: WorkflowStep, patch: Partial<WorkflowTimeWindow>) {
    const current = normalizeAdvanceWindow(step.advance_window);
    const next: WorkflowTimeWindow = { ...current, ...patch };
    setDraftStep({ ...step, advance_window: next });
    setDrawerError("");
  }

  const resetSmsDrawerExtras = () => {
    setSmsAttachmentUrlInput("");
    setSmsAttachmentError("");
    setSmsUploading(false);
    setTestSmsSending(false);
    setTestSmsResult(null);
    setEmailFieldErrors({});
    setEmailShowCc(false);
    setEmailShowBcc(false);
    setEmailAdditionalOpen(false);
    setEmailTokenField(null);
    setEmailOpenPendingTag("");
    setEmailClickPendingTag("");
    setTestEmailSending(false);
    setTestEmailResult(null);
  };

  const openActionPicker = (target: ActionPickerTarget) => {
    const isSame =
      drawerMode === "actions" &&
      actionPickerTarget &&
      ((target.kind === "main" && actionPickerTarget.kind === "main" && target.afterIndex === actionPickerTarget.afterIndex) ||
        (target.kind === "branch" && actionPickerTarget.kind === "branch" && target.pickerKey === actionPickerTarget.pickerKey));
    if (isSame) {
      closeDrawer();
      return;
    }
    setInsert(null);
    setBranchPickerKey(null);
    setDraftStep(null);
    setDraftStepIsNew(false);
    setTriggerDraft(null);
    setDrawerError("");
    setActionPickerTarget(target);
    setActionSearch("");
    setDrawerMode("actions");
  };

  const cancelStepDrawer = () => {
    if (stepsAtDrawerOpen.current) p.onSteps(stepsAtDrawerOpen.current);
    stepsAtDrawerOpen.current = null;
    conditionBaseline.current = null;
    closeDrawer();
  };

  const closeDrawer = () => {
    setDrawerMode("none");
    setActionPickerTarget(null);
    setActionSearch("");
    setDraftStep(null);
    setDraftStepIsNew(false);
    setDrawerError("");
    setMergePickerOpen(false);
    setTriggerDraft(null);
    setTriggerPendingTag("");
    setStepPendingTag("");
    resetSmsDrawerExtras();
  };

  const handleSmsAttachmentUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !draftStep) return;
    const current = draftStep.attachments || [];
    const remaining = MAX_SMS_ATTACHMENTS - current.length;
    if (remaining <= 0) {
      setSmsAttachmentError(`You can attach at most ${MAX_SMS_ATTACHMENTS} files.`);
      return;
    }
    const toUpload = Array.from(files).slice(0, remaining);
    setSmsUploading(true);
    setSmsAttachmentError("");
    const added: WorkflowSmsAttachment[] = [];
    try {
      for (const file of toUpload) {
        if (file.size > MAX_SMS_ATTACHMENT_BYTES) {
          setSmsAttachmentError(`${file.name} exceeds the 5 MB MMS limit.`);
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        const query = new URLSearchParams({ location_id: effectiveLocationId });
        if (p.preview) query.set("preview", "1");
        const res = await fetch(`/api/crm/workflows/attachments?${query.toString()}`, {
          method: "POST",
          body: formData,
        });
        const data = (await res.json().catch(() => ({}))) as Partial<WorkflowSmsAttachment> & { error?: string };
        if (!res.ok || !data.url) {
          setSmsAttachmentError(data.error || `Could not upload ${file.name}.`);
          continue;
        }
        added.push({
          url: data.url,
          name: data.name || file.name,
          content_type: data.content_type || file.type,
          size: data.size ?? file.size,
        });
      }
      if (added.length > 0) {
        setDraftStep(prev =>
          prev
            ? { ...prev, attachments: [...(prev.attachments || []), ...added].slice(0, MAX_SMS_ATTACHMENTS) }
            : prev,
        );
        setDrawerError("");
      }
    } catch {
      setSmsAttachmentError("Attachment upload failed. Check your connection and try again.");
    } finally {
      setSmsUploading(false);
      if (smsFileInputRef.current) smsFileInputRef.current.value = "";
    }
  };

  const handleAddSmsAttachmentUrl = () => {
    if (!draftStep) return;
    const current = draftStep.attachments || [];
    if (current.length >= MAX_SMS_ATTACHMENTS) {
      setSmsAttachmentError(`You can attach at most ${MAX_SMS_ATTACHMENTS} files.`);
      return;
    }
    const checked = validateAttachmentUrl(smsAttachmentUrlInput);
    if (!checked.ok) {
      setSmsAttachmentError(checked.error);
      return;
    }
    if (current.some(item => item.url === checked.url)) {
      setSmsAttachmentError("That attachment URL is already added.");
      return;
    }
    const nextItem: WorkflowSmsAttachment = { url: checked.url };
    setDraftStep({ ...draftStep, attachments: [...current, nextItem] });
    setSmsAttachmentUrlInput("");
    setSmsAttachmentError("");
    setDrawerError("");
  };

  const handleRemoveSmsAttachment = (urlToRemove: string) => {
    if (!draftStep) return;
    const next = (draftStep.attachments || []).filter(item => item.url !== urlToRemove);
    setDraftStep({ ...draftStep, attachments: next.length > 0 ? next : undefined });
    setSmsAttachmentError("");
  };

  const handleSendTestSms = async () => {
    if (!draftStep || testSmsSending) return;
    const phoneCheck = normalizePhoneWithCountryCode(testSmsCountryCode, testSmsPhone);
    if (!phoneCheck.ok) {
      setTestSmsResult({ ok: false, message: phoneCheck.error });
      return;
    }
    const messageText = String(draftStep.text || "").trim();
    if (!messageText) {
      setTestSmsResult({ ok: false, message: "Enter message wording before sending a test SMS." });
      return;
    }
    setTestSmsSending(true);
    setTestSmsResult(null);
    try {
      const query = new URLSearchParams({ location_id: effectiveLocationId });
      if (p.preview) query.set("preview", "1");
      const res = await fetch(`/api/crm/workflows/test-sms?${query.toString()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country_code: testSmsCountryCode,
          phone: testSmsPhone,
          text: messageText,
          attachments: draftStep.attachments || [],
          ...(workflow?.id ? { workflow_id: workflow.id } : {}),
          step_id: draftStep.id,
          step_label: draftStep.label || "Send SMS",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        matched_contact?: string | null;
      };
      if (!res.ok || !data.ok) {
        setTestSmsResult({ ok: false, message: data.error || "Test SMS failed to send." });
      } else {
        setTestSmsResult({ ok: true, message: data.message || `Test SMS sent to ${phoneCheck.e164}.` });
      }
      if (workflow?.id) {
        void p.onRefresh?.();
      }
    } catch {
      setTestSmsResult({ ok: false, message: "Could not reach the server to send test SMS." });
    } finally {
      setTestSmsSending(false);
    }
  };

  const choose = (id: string) => {
    p.onSelect(id);
    setEditing(true);
    setTab("Builder");
    setInsert(null);
    setTestOpen(false);
    setTestCompleted(false);
    setSaveNotice("");
    closeDrawer();
  };

  const openTriggerDrawer = (existing?: WorkflowTrigger, isNew = false) => {
    const t = existing || {
      id: crypto.randomUUID(),
      type: "customer_replied" as WorkflowTrigger["type"],
      filters: {},
    };
    setTriggerDraft({
      id: t.id,
      name: t.name || "",
      isNew,
      type: t.type,
      source: t.filters?.source || "",
      program: t.filters?.program || "",
      stage: t.filters?.stage || "",
      tag: t.filters?.tag || "",
      tag_action: t.filters?.tag_action === "added" || t.filters?.tag_action === "removed" ? t.filters.tag_action : "",
      stage_filters: getStageTriggerFilterRows(t),
      contact_filters: getContactTriggerFilterRows(t),
      who_to_enroll: "contact_only",
      appointment_filters: getAppointmentTriggerFilterRows(t),
      facebook_filters: getFacebookTriggerFilterRows(t, true),
      form_filters: getFormTriggerFilterRows(t, true),
      replied_to_workflow_id: t.filters?.replied_to_workflow_id || "",
      contains_phrases: Array.isArray(t.filters?.contains_phrases)
        ? t.filters.contains_phrases.map(s => String(s).trim()).filter(Boolean)
        : [],
      positive_keywords: (t.filters?.positive_keywords || []).join(", "),
      negative_keywords: (t.filters?.negative_keywords || []).join(", "),
      reply_intent: t.filters?.reply_intent === "positive" || t.filters?.reply_intent === "negative" ? t.filters.reply_intent : "any",
      contact_has_tags: dedupeTagNames(t.filters?.contact_has_tags || [], tagOptions),
    });
    setStageFilterFieldErrors({});
    setApptFilterFieldErrors({});
    setDraftStep(null);
    setDraftStepIsNew(false);
    setDrawerError("");
    setTriggerPendingPhrase("");
    setTriggerPendingTag("");
    setMergePickerOpen(false);
    setDrawerMode("trigger");
  };

  const ensureTagNamesExist = async (
    candidateNames: string[],
  ): Promise<{ ok: true; knownTags: TagOption[] } | { ok: false; error: string }> => {
    const missing = findMissingTagNames(candidateNames, tagOptions);
    const knownTags: TagOption[] = [...tagOptions];
    if (missing.length > 0) {
      if (!p.onCreateTag) {
        return {
          ok: false,
          error: `Tag${missing.length === 1 ? "" : "s"} not found in this location: ${missing.map(t => `"${t}"`).join(", ")}. Create ${missing.length === 1 ? "it" : "them"} in Tags & audiences first.`,
        };
      }
      for (const tagName of missing) {
        const created = await p.onCreateTag(tagName);
        if (!created) {
          return {
            ok: false,
            error: `Could not create tag "${tagName}" in this location. Create it in Tags & audiences and try again.`,
          };
        }
        knownTags.push(created);
      }
    }
    return { ok: true, knownTags };
  };

  const ensureTriggerTagsExist = async (
    candidateTriggers: WorkflowTrigger[],
  ): Promise<{ ok: true; triggers: WorkflowTrigger[] } | { ok: false; error: string }> => {
    const missing = findMissingTriggerTags(candidateTriggers, tagOptions);
    const checked = await ensureTagNamesExist(missing);
    if (!checked.ok) return checked;
    return {
      ok: true,
      triggers: canonicalizeTriggerTags(candidateTriggers, checked.knownTags),
    };
  };

  const saveTriggerDrawer = async (): Promise<WorkflowTrigger[] | null> => {
    if (!triggerDraft) return workflowTriggers;
    const rawPendingPhrases = triggerPendingPhrase
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    const seenPhraseLower = new Set<string>();
    const phrases: string[] = [];
    for (const item of [...triggerDraft.contains_phrases, ...rawPendingPhrases]) {
      const cleaned = item.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seenPhraseLower.has(key)) continue;
      seenPhraseLower.add(key);
      phrases.push(cleaned);
    }
    const positiveKeywords = splitReplyKeywords(triggerDraft.positive_keywords);
    const negativeKeywords = splitReplyKeywords(triggerDraft.negative_keywords);
    const pendingTags = triggerPendingTag
      .split(",")
      .map(s => normalizeTagName(s))
      .filter(Boolean);
    const hasTags = dedupeTagNames([...triggerDraft.contact_has_tags, ...pendingTags], tagOptions);
    const cleanTag = normalizeTagName(triggerDraft.tag || triggerPendingTag);
    let cleanedStageFilters: StageChangedFilterRow[] | undefined;
    if (triggerDraft.type === "stage_changed") {
      const normalizedRows = triggerDraft.stage_filters.map(row =>
        row.kind === "tag" ? { ...row, tags: dedupeTagNames(row.tags || [], tagOptions) } : row,
      );
      const { fieldErrors } = validateStageTriggerFilters(normalizedRows, pipelines, pipelineStages, tagOptions, {
        loaded: !pipelinesLoading,
      });
      setStageFilterFieldErrors(fieldErrors);
      const firstErr = Object.values(fieldErrors)[0];
      if (firstErr) {
        setDrawerError(firstErr);
        return null;
      }
      cleanedStageFilters = normalizedRows;
    }

    let cleanedApptFilters: AppointmentStatusFilterRow[] | undefined;
    if (triggerDraft.type === "appointment_status") {
      const { fieldErrors } = validateAppointmentTriggerFilters(triggerDraft.appointment_filters, locationCalendars, {
        loaded: !calendarsLoading,
      });
      setApptFilterFieldErrors(fieldErrors);
      const firstErr = Object.values(fieldErrors)[0];
      if (firstErr) {
        setDrawerError(firstErr);
        return null;
      }
      cleanedApptFilters = triggerDraft.appointment_filters;
    }

    let cleanedContactFilters: ContactCreatedFilterRow[] | undefined;
    if (triggerDraft.type === "lead_created") {
      cleanedContactFilters = triggerDraft.contact_filters
        .map(row => ({
          ...row,
          tags: dedupeTagNames(row.tags || [], tagOptions),
        }))
        .filter(row => row.tags.length > 0);
    }

    const built: WorkflowTrigger = {
      id: triggerDraft.id,
      ...(triggerDraft.name.trim() ? { name: triggerDraft.name.trim() } : {}),
      type: triggerDraft.type,
      filters: {
        ...(triggerDraft.type !== "tag_changed" && triggerDraft.type !== "stage_changed" && triggerDraft.type !== "appointment_status" && triggerDraft.type !== "facebook_lead_form_submitted" && triggerDraft.type !== "form_submitted" && triggerDraft.source.trim()
          ? { source: triggerDraft.source.trim() }
          : {}),
        ...(triggerDraft.type !== "tag_changed" && triggerDraft.type !== "stage_changed" && triggerDraft.type !== "appointment_status" && triggerDraft.type !== "facebook_lead_form_submitted" && triggerDraft.type !== "form_submitted" && triggerDraft.program.trim()
          ? { program: triggerDraft.program.trim() }
          : {}),
        ...(triggerDraft.type !== "tag_changed" && triggerDraft.type !== "stage_changed" && triggerDraft.type !== "appointment_status" && triggerDraft.type !== "facebook_lead_form_submitted" && triggerDraft.type !== "form_submitted" && triggerDraft.stage.trim()
          ? { stage: triggerDraft.stage.trim() }
          : {}),
        ...(triggerDraft.type !== "stage_changed" && triggerDraft.type !== "appointment_status" && triggerDraft.type !== "lead_created" && triggerDraft.type !== "facebook_lead_form_submitted" && triggerDraft.type !== "form_submitted" && cleanTag ? { tag: cleanTag } : {}),
        ...(triggerDraft.type === "facebook_lead_form_submitted" && triggerDraft.facebook_filters.length > 0
          ? { facebook_filters: triggerDraft.facebook_filters }
          : {}),
        ...(triggerDraft.type === "form_submitted" && triggerDraft.form_filters.length > 0
          ? { form_filters: triggerDraft.form_filters }
          : {}),
        ...(triggerDraft.type === "lead_created" && cleanedContactFilters && cleanedContactFilters.length > 0
          ? { contact_filters: cleanedContactFilters }
          : {}),
        ...(triggerDraft.type === "tag_changed" && (triggerDraft.tag_action === "added" || triggerDraft.tag_action === "removed")
          ? { tag_action: triggerDraft.tag_action }
          : {}),
        ...(triggerDraft.type === "stage_changed" && cleanedStageFilters && cleanedStageFilters.length > 0
          ? { stage_filters: cleanedStageFilters }
          : {}),
        ...(triggerDraft.type === "appointment_status"
          ? {
              who_to_enroll: triggerDraft.who_to_enroll,
              ...(cleanedApptFilters && cleanedApptFilters.length > 0 ? { appointment_filters: cleanedApptFilters } : {}),
            }
          : {}),
        ...(triggerDraft.type === "customer_replied" && triggerDraft.replied_to_workflow_id
          ? { replied_to_workflow_id: triggerDraft.replied_to_workflow_id }
          : {}),
        ...(triggerDraft.type === "customer_replied" && phrases.length > 0
          ? { contains_phrases: phrases }
          : {}),
        ...(triggerDraft.type === "customer_replied" && positiveKeywords.length > 0
          ? { positive_keywords: positiveKeywords }
          : {}),
        ...(triggerDraft.type === "customer_replied" && negativeKeywords.length > 0
          ? { negative_keywords: negativeKeywords }
          : {}),
        ...(triggerDraft.type === "customer_replied" && triggerDraft.reply_intent !== "any"
          ? { reply_intent: triggerDraft.reply_intent }
          : {}),
        ...(triggerDraft.type === "customer_replied" && hasTags.length > 0
          ? { contact_has_tags: hasTags }
          : {}),
      },
    };
    const tagTrigErr = validateTagTrigger(built);
    if (tagTrigErr) {
      setDrawerError(tagTrigErr);
      return null;
    }
    const nextTriggers = triggerDraft.isNew
      ? [...workflowTriggers, built]
      : workflowTriggers.map(item => (item.id === built.id ? built : item));
    const checked = await ensureTriggerTagsExist(nextTriggers);
    if (!checked.ok) {
      setDrawerError(checked.error);
      return null;
    }
    const finalTriggers = checked.triggers;
    p.setValue("triggers", JSON.stringify(finalTriggers));
    if (finalTriggers[0]) {
      p.setValue("trigger", finalTriggers[0].type);
      p.setValue("filter_source", finalTriggers[0].filters?.source || "");
      p.setValue("filter_program", finalTriggers[0].filters?.program || "");
      p.setValue("filter_stage", finalTriggers[0].filters?.stage || "");
      p.setValue("filter_tag", finalTriggers[0].filters?.tag || "");
    }
    setTestCompleted(false);
    setSaveNotice("Trigger saved — click Save in the top right to save the workflow.");
    closeDrawer();
    return finalTriggers;
  };

  const deleteTriggerDraft = () => {
    if (!triggerDraft || workflowTriggers.length <= 1) return;
    const nextTriggers = workflowTriggers.filter(t => t.id !== triggerDraft.id);
    p.setValue("triggers", JSON.stringify(nextTriggers));
    if (nextTriggers[0]) {
      p.setValue("trigger", nextTriggers[0].type);
    }
    setSaveNotice("Trigger removed — click Save in the top right to save the workflow.");
    closeDrawer();
  };

  const openStepDrawer = (step: WorkflowStep, isNew = false, insertAfter = -1) => {
    let normalizedStep = canonicalizeStepTags({ ...step }, tagOptions);
    if (normalizedStep.type === "email") {
      normalizedStep = {
        ...normalizedStep,
        email_mode: normalizedStep.email_mode || "quick_compose",
        body_html: normalizedStep.body_html ?? plainTextToHtml(normalizedStep.text || ""),
        track_clicks: normalizedStep.track_clicks ?? true,
        utm_tracking: normalizedStep.utm_tracking ?? false,
        interaction_tags: normalizedStep.interaction_tags || { enabled: false, on_open: [], on_click: [] },
      };
    }
    stepsAtDrawerOpen.current = p.steps.map(item => ({ ...item }));
    conditionBaseline.current = normalizedStep.type === "branch" ? { ...normalizedStep, branches: normalizedStep.branches?.map(branch => ({ ...branch })) } : null;
    setDraftStep(normalizedStep);
    setDraftStepIsNew(isNew);
    setDraftInsertAfter(insertAfter);
    setDrawerError("");
    setStepPendingTag("");
    setMergePickerOpen(false);
    setTriggerDraft(null);
    resetSmsDrawerExtras();
    if (normalizedStep.type === "email") {
      setEmailShowCc(Boolean(normalizedStep.cc?.trim()));
      setEmailShowBcc(Boolean(normalizedStep.bcc?.trim()));
      setEmailAdditionalOpen(
        Boolean(normalizedStep.utm_tracking || normalizedStep.interaction_tags?.enabled),
      );
    }
    setDrawerMode("step");
  };

  const startAddStep = (type: WorkflowStep["type"], after: number, branchCtx?: BranchInsertContext | null) => {
    const kindMeta = kinds.find(k => k.type === type);
    const step: WorkflowStep = {
      id: crypto.randomUUID(),
      type,
      label: kindMeta?.label || type,
      ...(["wait", "reply_or_timeout"].includes(type) ? { minutes: 30 } : {}),
      ...(type === "reply_or_timeout" ? { yes: "", no: "" } : {}),
      ...(type === "branch"
        ? {
            branches: [createDefaultConditionBranch("Branch")],
            none_label: "None",
            none_target: "",
          }
        : {}),
      ...(type === "tag" || type === "remove_tag" ? { tags: [] } : {}),
      ...(type === "find_opportunity" ? { status: "Won" } : {}),
      ...(type === "upsert_opportunity"
        ? (() => {
            const defaultPipeline = activePipelines.find(pl => pl.is_default) || activePipelines[0];
            const firstStage = defaultPipeline ? getStagesForPipeline(pipelineStages, defaultPipeline.id)[0] : undefined;
            return {
              pipeline_id: defaultPipeline?.id || "",
              stage_id: firstStage?.id || "",
              status: "Open",
              opportunity_name: "",
              opportunity_source: "",
              opportunity_value: null,
              allow_move_previous_stage: true,
              allow_duplicate_opportunities: false,
            };
          })()
        : {}),
      ...(type === "email"
        ? {
            subject: "",
            text: "",
            body_html: "",
            email_mode: "quick_compose",
            track_clicks: true,
            utm_tracking: false,
            interaction_tags: { enabled: false, on_open: [], on_click: [] },
          }
        : {}),
      ...(type === "internal_notification"
        ? {
            notification_channel: "sms" as InternalNotificationChannel,
            notify_user_type: "custom_number" as InternalNotificationUserType,
            notify_custom_number: "",
            notify_custom_email: "",
            notify_user_id: "",
            notify_contact_followers: false,
            notify_opportunity_followers: false,
            notification_title: "",
            notification_redirect: "contact" as InternalNotificationRedirect,
            from_name: "",
            from_email: "",
            cc: "",
            bcc: "",
            subject: "",
            text: "",
            attachments: [],
          }
        : {}),
      ...(type === "add_to_workflow"
        ? {
            target_workflow_id: p.snapshot.workflows.find(w => w.id !== workflow?.id)?.id || "",
            pass_trigger_params: false,
          }
        : {}),
      ...(type === "remove_from_workflow"
        ? {
            remove_workflow_scope: "current" as RemoveWorkflowScope,
            target_workflow_id: "",
          }
        : {}),
      ...(["draft", "sms", "task"].includes(type) ? { text: "" } : {}),
    };
    setInsert(null);
    setBranchPickerKey(null);
    setActionPickerTarget(null);
    setActionSearch("");
    setRecentActionTypes(prev => {
      const next = [type, ...prev.filter(t => t !== type)].slice(0, 5);
      if (typeof window !== "undefined") {
        try { window.localStorage.setItem(RECENT_ACTIONS_STORAGE_KEY, JSON.stringify(next)); } catch {}
      }
      return next;
    });
    setBranchInsert(branchCtx ?? null);
    openStepDrawer(step, true, after);
    scrollNodeIntoCanvas(step.id);
  };

  const handleSendTestEmail = async () => {
    if (!draftStep || (draftStep.type !== "email" && !(draftStep.type === "internal_notification" && draftStep.notification_channel === "email")) || testEmailSending) return;
    const parsedTo = parseEmailList(testEmailsInput);
    if (parsedTo.invalid.length > 0) {
      setTestEmailResult({ ok: false, message: `Invalid test email address: ${parsedTo.invalid.join(", ")}` });
      return;
    }
    if (parsedTo.valid.length === 0) {
      setTestEmailResult({ ok: false, message: "Enter at least one valid test email address." });
      return;
    }
    const fieldErrs = validateEmailStepFields(draftStep);
    if (fieldErrs.subject || fieldErrs.body) {
      setEmailFieldErrors(fieldErrs);
      setTestEmailResult({ ok: false, message: fieldErrs.subject || fieldErrs.body || "Complete Subject and Body first." });
      return;
    }
    setTestEmailSending(true);
    setTestEmailResult(null);
    try {
      const query = new URLSearchParams({ location_id: effectiveLocationId });
      if (p.preview) query.set("preview", "1");
      const sampleThread = p.state.threads[0];
      const res = await fetch(`/api/crm/workflows/test-email?${query.toString()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          test_emails: testEmailsInput,
          from_name: draftStep.from_name || "",
          from_email: draftStep.from_email || "",
          cc: draftStep.cc || "",
          bcc: draftStep.bcc || "",
          subject: draftStep.subject || "",
          preheader: draftStep.preheader || "",
          body_html: draftStep.body_html || "",
          text: htmlToPlainText(draftStep.body_html || draftStep.text || ""),
          utm_tracking: Boolean(draftStep.utm_tracking),
          location_name: p.state.location.name,
          sample_contact: sampleThread
            ? { name: sampleThread.parent || "Alex Rivera", phone: sampleThread.phone || "" }
            : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !data.ok) {
        setTestEmailResult({ ok: false, message: data.error || "Test email failed to send." });
      } else {
        setTestEmailResult({ ok: true, message: data.message || `Test email sent to ${parsedTo.valid.join(", ")}.` });
      }
    } catch {
      setTestEmailResult({ ok: false, message: "Could not reach the server to send test email." });
    } finally {
      setTestEmailSending(false);
    }
  };

  const commitDraftStep = async (): Promise<WorkflowStep[] | null> => {
    if (!draftStep) return p.steps;
    let nextDraft = draftStep;
    const isTagStep =
      nextDraft.type === "tag" ||
      nextDraft.type === "remove_tag" ||
      (nextDraft.type === "branch" && nextDraft.field === "contact_tag");

    if (nextDraft.type === "upsert_opportunity" || nextDraft.type === "find_opportunity") {
      const valCheck = normalizeOpportunityValue(nextDraft.opportunity_value);
      if (!valCheck.ok) {
        setDrawerError(valCheck.error);
        return null;
      }
      nextDraft = {
        ...nextDraft,
        opportunity_name: nextDraft.opportunity_name?.trim() || undefined,
        opportunity_source: nextDraft.opportunity_source?.trim() || undefined,
        opportunity_value: valCheck.value,
      };
    }

    if (nextDraft.type === "email") {
      const openPending = emailOpenPendingTag.split(",").map(s => normalizeTagName(s)).filter(Boolean);
      const clickPending = emailClickPendingTag.split(",").map(s => normalizeTagName(s)).filter(Boolean);
      const rawOpen = dedupeTagNames([...(nextDraft.interaction_tags?.on_open || []), ...openPending], tagOptions);
      const rawClick = dedupeTagNames([...(nextDraft.interaction_tags?.on_click || []), ...clickPending], tagOptions);
      const htmlContent = String(nextDraft.body_html || "").trim();
      const plainFallback = htmlToPlainText(htmlContent || nextDraft.text || "");
      nextDraft = {
        ...nextDraft,
        text: plainFallback,
        body_html: htmlContent || plainTextToHtml(plainFallback),
        track_clicks: nextDraft.track_clicks ?? true,
        utm_tracking: Boolean(nextDraft.utm_tracking),
        interaction_tags: nextDraft.interaction_tags?.enabled
          ? { enabled: true, on_open: rawOpen, on_click: rawClick }
          : { enabled: false, on_open: [], on_click: [] },
      };
      const fieldErrs = validateEmailStepFields(nextDraft);
      if (Object.keys(fieldErrs).length > 0) {
        setEmailFieldErrors(fieldErrs);
        setDrawerError(firstEmailStepError(nextDraft));
        return null;
      }
      if (nextDraft.interaction_tags?.enabled) {
        const checked = await ensureTagNamesExist([...rawOpen, ...rawClick]);
        if (!checked.ok) {
          setEmailFieldErrors({ interaction_tags: checked.error });
          setDrawerError(checked.error);
          return null;
        }
        nextDraft = {
          ...nextDraft,
          interaction_tags: {
            enabled: true,
            on_open: dedupeTagNames(rawOpen, checked.knownTags),
            on_click: dedupeTagNames(rawClick, checked.knownTags),
          },
        };
      }
      setEmailFieldErrors({});
      setEmailOpenPendingTag("");
      setEmailClickPendingTag("");
      setDraftStep(nextDraft);
    } else if (nextDraft.type === "internal_notification") {
      if (nextDraft.notification_channel === "sms" && nextDraft.notify_user_type === "custom_number") {
        const normalized = normalizeCustomPhone(String(nextDraft.notify_custom_number || ""));
        if (normalized) {
          nextDraft = { ...nextDraft, notify_custom_number: normalized };
          setDraftStep(nextDraft);
        }
      }
    } else if (isTagStep) {
      const pendingTags = stepPendingTag
        .split(",")
        .map(s => normalizeTagName(s))
        .filter(Boolean);
      const mergedTags = dedupeTagNames(
        [...resolveStepTagNames(nextDraft, tagOptions), ...pendingTags],
        tagOptions,
      );
      const tagErr = validateRequiredTags(mergedTags);
      if (tagErr) {
        setDrawerError(tagErr);
        return null;
      }
      const checked = await ensureTagNamesExist(mergedTags);
      if (!checked.ok) {
        setDrawerError(checked.error);
        return null;
      }
      nextDraft = canonicalizeStepTags({ ...nextDraft, tags: mergedTags }, checked.knownTags);
      setDraftStep(nextDraft);
      setStepPendingTag("");
    }

    const candidateSteps = draftStepIsNew
      ? branchInsert
        ? wireStepIntoBranch(p.steps, branchInsert, nextDraft)
        : (() => {
            const next = [...p.steps];
            next.splice(draftInsertAfter + 1, 0, nextDraft);
            return next;
          })()
      : p.steps.map(s => (s.id === nextDraft.id ? nextDraft : s));
    const err = validateSingleStep(nextDraft, candidateSteps);
    if (err) {
      setDrawerError(err);
      return null;
    }
    p.onSteps(candidateSteps);
    setBranchInsert(null);
    setTestCompleted(false);
    setSaveNotice("Action saved — click Save in the top right to save the workflow.");
    const savedId = nextDraft.id;
    closeDrawer();
    scrollNodeIntoCanvas(savedId);
    return candidateSteps;
  };

  const deleteDraftStep = () => {
    if (!draftStep) return;
    if (!draftStepIsNew) {
      p.onSteps(removeStepFromBranchGraph(p.steps, draftStep.id));
      setTestCompleted(false);
      setSaveNotice("Action removed — click Save in the top right to save the workflow.");
    }
    setBranchInsert(null);
    closeDrawer();
  };

  const handleWorkflowSave = async (): Promise<boolean> => {
    let stepsOverride: WorkflowStep[] | undefined;
    let triggersOverride: WorkflowTrigger[] | undefined;
    // If an action or trigger drawer is open, commit it first so the user's edits are never lost
    if (drawerMode === "step" && draftStep) {
      const committed = await commitDraftStep();
      if (!committed) return false;
      stepsOverride = committed;
    } else if (drawerMode === "trigger" && triggerDraft) {
      const committedTriggers = await saveTriggerDrawer();
      if (!committedTriggers) return false;
      triggersOverride = committedTriggers;
    }
    const effectiveSteps = stepsOverride ?? p.steps;
    const stepTagNames = effectiveSteps.flatMap(step =>
      step.type === "tag" || step.type === "remove_tag" || (step.type === "branch" && step.field === "contact_tag")
        ? resolveStepTagNames(step, tagOptions)
        : [],
    );
    const checkedStepTags = await ensureTagNamesExist(stepTagNames);
    if (!checkedStepTags.ok) {
      setSaveNotice(checkedStepTags.error);
      return false;
    }
    const normalizedSteps = effectiveSteps.map(step => canonicalizeStepTags(step, checkedStepTags.knownTags));
    stepsOverride = normalizedSteps;
    p.onSteps(normalizedSteps);
    const effectiveTriggersForSave = triggersOverride ?? workflowTriggers;
    const triggerProblem = effectiveTriggersForSave
      .map((trig, idx) => {
        const err = validateTagTrigger(trig);
        return err ? `Trigger ${idx + 1}: ${err}` : "";
      })
      .find(Boolean);
    if (triggerProblem) {
      setSaveNotice(triggerProblem);
      return false;
    }
    const checkedTriggers = await ensureTriggerTagsExist(effectiveTriggersForSave);
    if (!checkedTriggers.ok) {
      setSaveNotice(checkedTriggers.error);
      return false;
    }
    triggersOverride = checkedTriggers.triggers;
    p.setValue("triggers", JSON.stringify(triggersOverride));
    const ok = await p.onSave(stepsOverride, triggersOverride);
    if (ok) {
      setSaveNotice("Workflow saved.");
    } else {
      setSaveNotice("Could not save workflow — see the error above.");
    }
    return ok;
  };

  const handlePublishToggle = async () => {
    if (p.busy || p.readOnly || !p.onPublish) return;
    if (isPublishedActive) {
      if (!p.onTogglePause) return;
      const ok = await p.onTogglePause(true, Boolean(workflow?.pause_outbound));
      if (ok) setSaveNotice("Workflow set to Draft (paused).");
      return;
    }
    let stepsOverride: WorkflowStep[] | undefined;
    let triggersOverride: WorkflowTrigger[] | undefined;
    // Switching ON -> Publish (save unsaved changes first if needed)
    if (drawerMode === "step" && draftStep) {
      const committed = await commitDraftStep();
      if (!committed) return;
      stepsOverride = committed;
    } else if (drawerMode === "trigger" && triggerDraft) {
      const committedTriggers = await saveTriggerDrawer();
      if (!committedTriggers) return;
      triggersOverride = committedTriggers;
    }
    const effectiveSteps = stepsOverride ?? p.steps;
    if (!name.trim()) {
      setSaveNotice("Workflow name: Enter a workflow name above before publishing.");
      return;
    }
    if (!effectiveSteps.length) {
      setSaveNotice("Steps: Add at least one action step before publishing.");
      return;
    }
    const stepProblem = effectiveSteps
      .map((step, index) => {
        const err = validateSingleStep(step, effectiveSteps);
        if (!err) return "";
        const label = step.label || kinds.find(k => k.type === step.type)?.label || step.type;
        return `Step ${index + 1} (${label}): ${err}`;
      })
      .find(Boolean);
    if (stepProblem) {
      setSaveNotice(`Cannot publish — ${stepProblem}`);
      return;
    }
    const stepTagNames = effectiveSteps.flatMap(step =>
      step.type === "tag" || step.type === "remove_tag" || (step.type === "branch" && step.field === "contact_tag")
        ? resolveStepTagNames(step, tagOptions)
        : [],
    );
    const checkedStepTags = await ensureTagNamesExist(stepTagNames);
    if (!checkedStepTags.ok) {
      setSaveNotice(`Cannot publish — ${checkedStepTags.error}`);
      return;
    }
    stepsOverride = effectiveSteps.map(step => canonicalizeStepTags(step, checkedStepTags.knownTags));
    p.onSteps(stepsOverride);
    const effectiveTriggersForPublish = triggersOverride ?? workflowTriggers;
    const publishTriggerProblem = effectiveTriggersForPublish
      .map((trig, idx) => {
        const err = validateTagTrigger(trig);
        return err ? `Trigger ${idx + 1}: ${err}` : "";
      })
      .find(Boolean);
    if (publishTriggerProblem) {
      setSaveNotice(`Cannot publish — ${publishTriggerProblem}`);
      return;
    }
    const checkedTriggers = await ensureTriggerTagsExist(effectiveTriggersForPublish);
    if (!checkedTriggers.ok) {
      setSaveNotice(`Cannot publish — ${checkedTriggers.error}`);
      return;
    }
    triggersOverride = checkedTriggers.triggers;
    p.setValue("triggers", JSON.stringify(triggersOverride));
    if (!workflow || dirty || stepsOverride || triggersOverride) {
      const saved = await p.onSave(stepsOverride, triggersOverride);
      if (!saved) {
        setSaveNotice("Could not save workflow before publishing — see the error above.");
        return;
      }
    }
    const published = await p.onPublish();
    if (published) {
      setSaveNotice("Workflow published.");
    } else {
      setSaveNotice("Publish failed — see the error above.");
    }
  };

  const handleBackToList = () => {
    if (dirty && typeof window !== "undefined") {
      const leave = window.confirm("You have unsaved workflow changes. Leave without saving?");
      if (!leave) return;
    }
    closeDrawer();
    setEditing(false);
    setTestOpen(false);
    setSaveNotice("");
  };

  const stepSummary = (step: WorkflowStep): string => {
    if (step.type === "wait") return formatWaitSummary(step.minutes, step.advance_window, step);
    if (step.type === "tag") {
      const all = resolveStepTagNames(step, tagOptions);
      return all.length ? `Add tag: ${all.join(", ")}` : "No tag selected yet";
    }
    if (step.type === "remove_tag") {
      const all = resolveStepTagNames(step, tagOptions);
      return all.length ? `Remove: ${all.join(", ")}` : "No tags selected to remove";
    }
    if (step.type === "find_opportunity" || step.type === "upsert_opportunity") {
      return formatOpportunityStepSummary(step, activePipelines, pipelineStages);
    }
    if (step.type === "email") {
      return step.subject?.trim() ? `Subject: ${step.subject.trim()}` : "Click to set subject & body…";
    }
    if (step.type === "sms" || step.type === "draft" || step.type === "task") {
      const wording = step.text?.trim() ? step.text.trim() : "Click to add wording…";
      if (step.type === "sms" && Array.isArray(step.attachments) && step.attachments.length > 0) {
        const count = step.attachments.length;
        return `${wording} · ${count} ${count === 1 ? "attachment" : "attachments"}`;
      }
      return wording;
    }
    if (step.type === "branch") {
      if (isStructuredConditionStep(step)) {
        return formatConditionStepSummary(step);
      }
      if (step.field === "contact_tag") {
        const op = step.operator === "excludes_all" ? "excludes all" : "includes any";
        return `Contact tags ${op}: ${(step.tags || []).join(", ") || "…"}`;
      }
      if (step.field === "opportunity_found") {
        return `Opportunity found = ${step.equals || "true"}`;
      }
      if (step.field === "opportunity_status") {
        return `Opportunity status = ${step.equals || "Won"}`;
      }
      return `If ${step.field || "stage"} equals "${step.equals || "…"}"`;
    }
    if (step.type === "reply_or_timeout") {
      return `${formatWaitSummary(step.minutes)} for reply`;
    }
    if (step.type === "internal_notification") {
      return formatInternalNotificationSummary(step);
    }
    if (step.type === "add_to_workflow" || step.type === "remove_from_workflow") {
      return formatWorkflowEnrollmentSummary(step, p.snapshot.workflows);
    }
    if (step.type === "exit") return "End this workflow run";
    return "";
  };

  const insertControl = (index: number) => {
    const isActive =
      drawerMode === "actions" &&
      actionPickerTarget?.kind === "main" &&
      actionPickerTarget.afterIndex === index;
    const slotLabel = index < 0 ? "Insert as first action" : `Insert after Step ${index + 1}`;
    return (
      <div className="cg-node-wrap" data-wf-node={`insert-${index}`}>
        <div className="cg-line" />
        <div className="cg-plus-anchor">
          <button
            type="button"
            className={`cg-plus${isActive ? " active" : ""}`}
            aria-label={index < 0 ? "Add first action" : `Add action after step ${index + 1}`}
            aria-expanded={isActive}
            disabled={p.readOnly || p.busy}
            onClick={() => openActionPicker({ kind: "main", afterIndex: index, label: slotLabel })}
          >
            +
          </button>
        </div>
        <div className="cg-line" />
      </div>
    );
  };

  const currentStepIndex = draftStep && !draftStepIsNew ? p.steps.findIndex(s => s.id === draftStep.id) : -1;
  const drawerStepList = draftStep && draftStepIsNew ? [...p.steps, draftStep] : p.steps;

  const drawerTargetSelect = (step: WorkflowStep, key: "yes" | "no" | "unknown", label: string) => (
    <label>
      {label}
      <select
        value={step[key] || ""}
        onChange={e => setDraftStep({ ...step, [key]: e.target.value })}
        disabled={p.readOnly || p.busy}
      >
        <option value="">{key === "unknown" ? "Stop for human review" : "Choose action"}</option>
        {drawerStepList
          .filter(s => s.id !== step.id)
          .map((s, i) => (
            <option key={s.id} value={s.id}>
              {i + 1}. {s.label || kinds.find(k => k.type === s.type)?.label || s.type}
            </option>
          ))}
      </select>
    </label>
  );

  const activeTriggerFiltersCount = (["source", "program", "stage", "tag"] as const)
    .filter(k => Boolean(p.value(`filter_${k}`, workflow?.filters?.[k] || "").trim())).length;

  useEffect(() => {
    if (!editing || tab !== "Builder" || typeof document === "undefined") {
      setEditorViewportHeight(null);
      return;
    }
    const portalMain = document.getElementById("portal-main");
    if (portalMain) portalMain.scrollTop = 0;
    window.scrollTo({ top: 0 });

    const measure = () => {
      if (window.innerWidth <= 960) {
        setEditorViewportHeight(null);
        return;
      }
      const el = editorSectionRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const available = Math.floor(window.innerHeight - top - 12);
      setEditorViewportHeight(Math.max(300, available));
    };

    const raf = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro && portalMain) ro.observe(portalMain);
    if (ro && document.body) ro.observe(document.body);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [editing, tab, workflow?.id, p.feedback, saveNotice, saveBlocker]);

  return (
    <section
      ref={editorSectionRef}
      className={`crm-ghl-live${editing && tab === "Builder" ? " cg-wf-editor-locked" : ""}`}
      style={editing && tab === "Builder" && editorViewportHeight ? { height: `${editorViewportHeight}px` } : undefined}
      aria-label="Workflow workspace"
    >
      {!editing ? (
        <CRMWorkflowListView
          state={p.state}
          snapshot={p.snapshot}
          busy={p.busy}
          readOnly={p.readOnly}
          triggerLabels={triggers}
          onSelectWorkflow={choose}
          onOpenLocationWorkflow={p.onOpenLocationWorkflow}
        />
      ) : (
        <>
          {/* Sticky Workflow-Level Header & Tabs (floats over all scroll depth across Builder, Settings, History, Logs) */}
          <div className="cg-wf-sticky-chrome">
            <div className="cg-wf-header">
              <div className="cg-wf-header-left">
                <button type="button" className="cg-button" onClick={handleBackToList}>
                  <ArrowLeft size={15} /> Workflows list
                </button>
              </div>
              <div className="cg-wf-name-wrap">
                <input
                  className="cg-wf-name-input"
                  aria-label="Workflow name"
                  value={name}
                  placeholder="Enter workflow name…"
                  disabled={p.readOnly || p.busy}
                  onChange={e => p.setValue("name", e.target.value)}
                />
              </div>
              <div className="cg-wf-header-right">
                <button
                  type="button"
                  className="cg-button"
                  disabled={p.busy || !workflow}
                  title={dirty ? "Save changes and test this workflow" : "Send a test lead through this workflow or run a dry-run simulation"}
                  onClick={async () => {
                    if (dirty && !p.readOnly) {
                      if (!valid) {
                        setSaveNotice(saveBlocker || "Fix highlighted workflow settings before testing.");
                        return;
                      }
                      await handleWorkflowSave();
                    }
                    setTestOpen(true);
                    setTestMode(p.onTestEnroll && !p.readOnly ? "lead" : "simulate");
                    setTestCompleted(false);
                    setTestRunDone(false);
                    setTestRunThreadId("");
                    setTestLeadSearch("");
                    setTestLeadCreateOpen(false);
                    setTestLeadError("");
                  }}
                >
                  Test workflow
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPublishedActive}
                  aria-label={isPublishedActive ? "Workflow is published; click to switch to draft" : "Workflow is draft; click to publish"}
                  className={`cg-wf-publish-toggle${p.busy || p.readOnly || !p.onPublish || (!isPublishedActive && !valid && drawerMode !== "trigger" && drawerMode !== "step") ? " disabled" : ""}`}
                  disabled={p.busy || p.readOnly || !p.onPublish}
                  title={isPublishedActive ? "Switch to Draft (pauses workflow)" : saveBlocker || "Publish workflow"}
                  onClick={() => void handlePublishToggle()}
                >
                  <span className={!isPublishedActive ? "active-label" : ""}>Draft</span>
                  <span className={`cg-switch${isPublishedActive ? " on" : ""}`} />
                  <span className={isPublishedActive ? "active-label" : ""}>Publish</span>
                </button>
                <button
                  type="button"
                  className="cg-button primary cg-wf-save-btn"
                  disabled={p.busy || p.readOnly || (!dirty && drawerMode !== "trigger" && drawerMode !== "step") || (!valid && drawerMode !== "trigger" && drawerMode !== "step")}
                  title={saveBlocker || (dirty ? "Save all workflow changes" : "All changes saved")}
                  onClick={() => void handleWorkflowSave()}
                >
                  {p.busy ? "Saving…" : "Save"}
                  {(dirty || drawerMode === "trigger" || drawerMode === "step") && <span className="cg-unsaved-dot" aria-label="Unsaved changes" />}
                </button>
              </div>
            </div>

            {p.feedback && <div style={{ marginBottom: 8 }}>{p.feedback}</div>}

            {(saveBlocker || saveNotice) && (
              <div className="cg-notice" role="status" style={{ marginBottom: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span>{saveBlocker || saveNotice}</span>
                {saveNotice && !saveBlocker && (
                  <button type="button" className="cg-button" style={{ minHeight: 24, padding: "2px 8px", fontSize: 12 }} onClick={() => setSaveNotice("")}>
                    Dismiss
                  </button>
                )}
              </div>
            )}

            <div className="cg-tabs" role="tablist" style={{ marginBottom: 0 }}>
              {["Builder", "Settings", "Enrollment history", "Execution logs"].map(label => (
                <button
                  type="button"
                  key={label}
                  role="tab"
                  aria-selected={tab === label}
                  className={tab === label ? "active" : ""}
                  onClick={() => setTab(label)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {tab === "Builder" ? (
            <div className={`cg-wf-workspace${drawerMode !== "none" ? " has-drawer" : ""}`}>
              <div className="cg-canvas-shell">
              <div className="cg-canvas" ref={canvasRef}>
                <div className="cg-canvas-stage" ref={canvasStageRef} style={{ zoom: canvasZoom }}>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", width: "100%", maxWidth: 780 }}>
                  {workflowTriggers.map((trig, idx) => {
                    const trigLabel = triggers.find(t => t[0] === trig.type)?.[1] || trig.type;
                    const repliedWf = trig.filters?.replied_to_workflow_id
                      ? p.snapshot.workflows.find(w => w.id === trig.filters?.replied_to_workflow_id)?.name
                      : "";
                    const summaryParts: string[] = [];
                    let stageWarnings: string[] = [];
                    if (trig.type === "stage_changed") {
                      summaryParts.push(formatStageTriggerSummary(trig, activePipelines, pipelineStages));
                      if (!pipelinesLoading) {
                        stageWarnings = validateStageTriggerFilters(
                          getStageTriggerFilterRows(trig),
                          pipelines,
                          pipelineStages,
                          tagOptions,
                          { loaded: true },
                        ).warnings;
                      }
                    } else if (trig.type === "appointment_status") {
                      summaryParts.push(formatAppointmentTriggerSummary(trig, locationCalendars));
                      if (!calendarsLoading) {
                        stageWarnings = validateAppointmentTriggerFilters(
                          getAppointmentTriggerFilterRows(trig),
                          locationCalendars,
                          { loaded: true },
                        ).warnings;
                      }
                    } else if (trig.type === "lead_created") {
                      summaryParts.push(formatContactTriggerSummary(trig));
                    } else if (trig.type === "facebook_lead_form_submitted") {
                      summaryParts.push(formatFacebookTriggerSummary(trig, facebookPages, facebookForms));
                    } else if (trig.type === "form_submitted") {
                      summaryParts.push(formatFormTriggerSummary(trig, leadCaptureForms));
                    } else {
                      if (repliedWf) summaryParts.push(`Workflow: ${repliedWf}`);
                      if (trig.filters?.contains_phrases?.length) summaryParts.push(`Phrases: ${trig.filters.contains_phrases.join(", ")}`);
                      if (trig.filters?.contact_has_tags?.length) summaryParts.push(`Tags: ${trig.filters.contact_has_tags.join(", ")}`);
                      if (trig.filters?.stage) summaryParts.push(`Stage: ${trig.filters.stage}`);
                      if (trig.type === "tag_changed") {
                        if (trig.filters?.tag_action === "added") {
                          summaryParts.push(`Tag added${trig.filters.tag ? `: ${trig.filters.tag}` : ""}`);
                        } else if (trig.filters?.tag_action === "removed") {
                          summaryParts.push(`Tag removed${trig.filters.tag ? `: ${trig.filters.tag}` : ""}`);
                        }
                      } else if (trig.filters?.tag) {
                        summaryParts.push(`Tag: ${trig.filters.tag}`);
                      }
                    }
                    const trigErr = validateTagTrigger(trig);
                    const isSelected = drawerMode === "trigger" && triggerDraft?.id === trig.id;
                    return (
                      <div key={trig.id} style={{ flex: "1 1 240px", maxWidth: 340 }}>
                        <button
                          type="button"
                          className={`cg-node-card${isSelected ? " selected" : ""}${trigErr || stageWarnings.length ? " invalid" : ""}`}
                          onClick={() => openTriggerDrawer(trig, false)}
                        >
                          <div className="cg-node-card-head">
                            <span className="cg-node-card-title">
                              <span>{trig.name || `Trigger ${workflowTriggers.length > 1 ? idx + 1 : ""}`}</span>
                              <span className="cg-node-badge">{trigLabel}</span>
                            </span>
                            <span className="cg-count" style={{ fontSize: 12 }}>Edit</span>
                          </div>
                          <p className="cg-node-preview">
                            {trigErr || (stageWarnings.length ? `⚠ ${stageWarnings[0]}` : summaryParts.length ? summaryParts.join(" · ") : `Starts when: ${trigLabel}`)}
                          </p>
                        </button>
                      </div>
                    );
                  })}
                  {!p.readOnly && (
                    <button
                      type="button"
                      className="cg-button"
                      style={{ alignSelf: "center", borderStyle: "dashed", minHeight: 54, padding: "0 14px" }}
                      disabled={p.busy}
                      onClick={() => openTriggerDrawer(undefined, true)}
                    >
                      <Plus size={14} /> Add new trigger
                    </button>
                  )}
                </div>

                {insertControl(-1)}

                {(() => {
                  const hasNewDraft = drawerMode === "step" && Boolean(draftStep) && draftStepIsNew;
                  const renderNewDraftPreview = () => {
                    if (!hasNewDraft || !draftStep) return null;
                    const kindMeta = kinds.find(k => k.type === draftStep.type);
                    const previewNum = draftInsertAfter + 2;
                    return (
                      <div key={`draft-${draftStep.id}`} className="cg-node-wrap" data-wf-node={draftStep.id}>
                        <div className="cg-node-card selected" style={{ borderStyle: "dashed" }}>
                          <div className="cg-node-card-head">
                            <span className="cg-node-card-title">
                              <span>{draftStep.label || kindMeta?.label || draftStep.type}</span>
                              <span className="cg-node-badge">Step {previewNum} · New</span>
                            </span>
                            <span className="cg-count" style={{ fontSize: 12 }}>{kindMeta?.label || draftStep.type}</span>
                          </div>
                          <p className="cg-node-preview">{stepSummary(draftStep) || "Configure on the right and click Save action…"}</p>
                        </div>
                        <div className="cg-line" />
                      </div>
                    );
                  };

                  const stepById = new Map(p.steps.map(s => [s.id, s]));
                  const branchOwnedIds = getBranchOwnedStepIds(p.steps);

                  const renderBranchInsertControl = (
                    pickerKey: string,
                    ctx: BranchInsertContext,
                    ariaLabel: string,
                  ) => {
                    const isActive =
                      drawerMode === "actions" &&
                      actionPickerTarget?.kind === "branch" &&
                      actionPickerTarget.pickerKey === pickerKey;
                    return (
                      <div className="cg-node-wrap" style={{ width: "100%" }} data-wf-node={`branch-insert-${pickerKey}`}>
                        <div className="cg-line" style={{ height: 14 }} />
                        <div className="cg-plus-anchor">
                          <button
                            type="button"
                            className={`cg-plus${isActive ? " active" : ""}`}
                            aria-label={ariaLabel}
                            aria-expanded={isActive}
                            disabled={p.readOnly || p.busy}
                            onClick={() => openActionPicker({ kind: "branch", pickerKey, ctx, label: ariaLabel })}
                          >
                            +
                          </button>
                        </div>
                        <div className="cg-line" style={{ height: 14 }} />
                      </div>
                    );
                  };

                  const renderBranchChain = (
                    condStepId: string,
                    branchKey: BranchInsertContext["branchKey"],
                    startStepId: string | undefined,
                    branchLabel: string,
                  ): React.ReactNode => {
                    const chain = collectBranchChain(startStepId, stepById);
                    const keyPrefix =
                      branchKey.kind === "none"
                        ? `${condStepId}:none`
                        : branchKey.kind === "reply"
                          ? `${condStepId}:reply`
                          : branchKey.kind === "timeout"
                            ? `${condStepId}:timeout`
                            : `${condStepId}:${branchKey.branchId}`;
                    const headInsertMatchesDraft =
                      hasNewDraft &&
                      branchInsert?.condStepId === condStepId &&
                      branchInsert.afterStepId === null &&
                      ((branchKey.kind === "none" && branchInsert.branchKey.kind === "none") ||
                        (branchKey.kind === "reply" && branchInsert.branchKey.kind === "reply") ||
                        (branchKey.kind === "timeout" && branchInsert.branchKey.kind === "timeout") ||
                        (branchKey.kind === "branch" &&
                          branchInsert.branchKey.kind === "branch" &&
                          branchInsert.branchKey.branchId === branchKey.branchId));

                    return (
                      <>
                        {renderBranchInsertControl(
                          `${keyPrefix}:head`,
                          { condStepId, branchKey, afterStepId: null },
                          `Add action to ${branchLabel}`,
                        )}
                        {headInsertMatchesDraft && renderNewDraftPreview()}
                        {chain.map((bStep) => {
                          const bIdx = p.steps.findIndex(s => s.id === bStep.id);
                          const bSelected = drawerMode === "step" && !draftStepIsNew && draftStep?.id === bStep.id;
                          const bDisplay = bSelected && draftStep ? draftStep : bStep;
                          const bKindMeta = kinds.find(k => k.type === bDisplay.type);
                          const bErr = validateSingleStep(bDisplay, p.steps);
                          const bIsFork = isBranchForkStep(bDisplay);
                          const afterMatchesDraft =
                            hasNewDraft &&
                            branchInsert?.condStepId === condStepId &&
                            branchInsert.afterStepId === bStep.id;

                          return (
                            <div
                              key={bStep.id}
                              className={`cg-node-wrap${bIsFork ? " is-fork" : ""}`}
                              style={bIsFork ? undefined : { width: "100%" }}
                              data-wf-node={bStep.id}
                            >
                              <button
                                type="button"
                                className={`cg-node-card${bSelected ? " selected" : ""}${bErr ? " invalid" : ""}`}
                                onClick={() => openStepDrawer(bStep, false)}
                              >
                                <div className="cg-node-card-head">
                                  <span className="cg-node-card-title">
                                    <span>{bDisplay.label || bKindMeta?.label || bDisplay.type}</span>
                                    <span className="cg-node-badge">Step {bIdx + 1}</span>
                                  </span>
                                  <span className="cg-count" style={{ fontSize: 12 }}>{bKindMeta?.label || bDisplay.type}</span>
                                </div>
                                <p className="cg-node-preview">{bErr || stepSummary(bDisplay)}</p>
                              </button>
                              {bIsFork ? (
                                renderFork(bDisplay)
                              ) : (
                                <>
                                  {renderBranchInsertControl(
                                    `${keyPrefix}:after:${bStep.id}`,
                                    { condStepId, branchKey, afterStepId: bStep.id },
                                    `Add action after ${bDisplay.label || bDisplay.type} in ${branchLabel}`,
                                  )}
                                  {afterMatchesDraft && renderNewDraftPreview()}
                                </>
                              )}
                            </div>
                          );
                        })}
                        {!(chain.length > 0 && isBranchForkStep(chain[chain.length - 1])) && (
                          <span className="cg-cond-end-pill">END</span>
                        )}
                      </>
                    );
                  };

                  const renderReplyOrTimeoutFork = (rotStep: WorkflowStep): React.ReactNode => {
                    const waitDesc = formatWaitSummary(rotStep.minutes);
                    return (
                      <div className="cg-cond-fork" data-wf-fork="reply_or_timeout">
                        <div className="cg-line" style={{ height: 18 }} />
                        <div className="cg-cond-fork-row">
                          <div className="cg-cond-branch-col" data-wf-branch="replied">
                            <button
                              type="button"
                              onClick={() => openStepDrawer(rotStep, false)}
                              style={{
                                width: 300,
                                textAlign: "center",
                                padding: "10px 12px",
                                borderRadius: 10,
                                border: "1px solid rgba(16, 185, 129, 0.45)",
                                borderBottom: "3px solid rgba(16, 185, 129, 0.85)",
                                background: "var(--cg-surface, rgba(255,255,255,0.04))",
                                color: "inherit",
                                cursor: "pointer",
                              }}
                            >
                              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
                                <GitBranch size={13} style={{ color: "#10b981" }} />
                                <span>Replied</span>
                              </div>
                              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--cg-muted)", lineHeight: 1.35 }}>
                                Contact replied within {waitDesc}
                              </p>
                            </button>
                            {renderBranchChain(
                              rotStep.id,
                              { kind: "reply" },
                              rotStep.yes,
                              "Replied",
                            )}
                          </div>
                          <div className="cg-cond-branch-col" data-wf-branch="timed_out">
                            <button
                              type="button"
                              onClick={() => openStepDrawer(rotStep, false)}
                              style={{
                                width: 300,
                                textAlign: "center",
                                padding: "10px 12px",
                                borderRadius: 10,
                                border: "1px solid rgba(245, 158, 11, 0.45)",
                                borderBottom: "3px solid rgba(245, 158, 11, 0.85)",
                                background: "var(--cg-surface, rgba(255,255,255,0.04))",
                                color: "inherit",
                                cursor: "pointer",
                              }}
                            >
                              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
                                <Clock size={13} style={{ color: "#f59e0b" }} />
                                <span>Timed out</span>
                              </div>
                              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--cg-muted)", lineHeight: 1.35 }}>
                                No reply after {waitDesc}
                              </p>
                            </button>
                            {renderBranchChain(
                              rotStep.id,
                              { kind: "timeout" },
                              rotStep.no,
                              "Timed out",
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  };

                  const renderFork = (forkStep: WorkflowStep): React.ReactNode =>
                    isReplyOrTimeoutStep(forkStep)
                      ? renderReplyOrTimeoutFork(forkStep)
                      : renderConditionFork(forkStep);

                  const renderConditionFork = (condStep: WorkflowStep): React.ReactNode => {
                    const condBranches = getConditionBranches(condStep);
                    const noneLabel = condStep.none_label?.trim() || "None";
                    return (
                      <div className="cg-cond-fork">
                        <div className="cg-line" style={{ height: 18 }} />
                        <div className="cg-cond-scroll">
                        <div className="cg-cond-fork-row">
                          {condBranches.map((br) => (
                            <div key={br.id} className="cg-cond-branch-col">
                              <button
                                type="button"
                                onClick={() => openStepDrawer(condStep, false)}
                                style={{
                                  width: 300,
                                  textAlign: "center",
                                  padding: "10px 12px",
                                  borderRadius: 10,
                                  border: "1px solid rgba(139, 92, 246, 0.45)",
                                  borderBottom: "3px solid rgba(139, 92, 246, 0.85)",
                                  background: "var(--cg-surface, rgba(255,255,255,0.04))",
                                  color: "inherit",
                                  cursor: "pointer",
                                }}
                              >
                                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
                                  <GitBranch size={13} style={{ color: "#8b5cf6" }} />
                                  <span>{br.name || "Branch"}</span>
                                </div>
                                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--cg-muted)", lineHeight: 1.35 }}>
                                  {formatConditionBranchSummary(br)}
                                </p>
                              </button>
                              {renderBranchChain(
                                condStep.id,
                                { kind: "branch", branchId: br.id },
                                br.target,
                                br.name || "Branch",
                              )}
                            </div>
                          ))}
                          <div className="cg-cond-branch-col">
                            <button
                              type="button"
                              onClick={() => openStepDrawer(condStep, false)}
                              style={{
                                width: 300,
                                textAlign: "center",
                                padding: "10px 12px",
                                borderRadius: 10,
                                border: "1px solid rgba(139, 92, 246, 0.35)",
                                borderBottom: "3px solid rgba(139, 92, 246, 0.65)",
                                background: "var(--cg-surface, rgba(255,255,255,0.03))",
                                color: "inherit",
                                cursor: "pointer",
                              }}
                            >
                              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
                                <GitBranch size={13} style={{ color: "#8b5cf6" }} />
                                <span>{noneLabel}</span>
                              </div>
                              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--cg-muted)", lineHeight: 1.35 }}>
                                When none of the conditions are met
                              </p>
                            </button>
                            {renderBranchChain(
                              condStep.id,
                              { kind: "none" },
                              condStep.none_target,
                              noneLabel,
                            )}
                          </div>
                        </div>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <>
                      {draftInsertAfter === -1 && !branchInsert && renderNewDraftPreview()}
                      {p.steps.map((step, index) => {
                        if (branchOwnedIds.has(step.id)) return null;
                        const isSelected = drawerMode === "step" && !draftStepIsNew && draftStep?.id === step.id;
                        const displayStep = isSelected && draftStep ? draftStep : step;
                        const kindMeta = kinds.find(k => k.type === displayStep.type);
                        const stepErr = validateSingleStep(displayStep, p.steps);
                        const displayNum = hasNewDraft && !branchInsert && index > draftInsertAfter ? index + 2 : index + 1;
                        const isFork = isBranchForkStep(displayStep);
                        return (
                          <div
                            key={step.id}
                            className={`cg-node-wrap${isFork ? " is-fork" : ""}`}
                            data-wf-node={step.id}
                          >
                            <button
                              type="button"
                              className={`cg-node-card${isSelected ? " selected" : ""}${stepErr ? " invalid" : ""}`}
                              onClick={() => openStepDrawer(step, false)}
                            >
                              <div className="cg-node-card-head">
                                <span className="cg-node-card-title">
                                  <span>{displayStep.label || kindMeta?.label || displayStep.type}</span>
                                  <span className="cg-node-badge">Step {displayNum}</span>
                                </span>
                                <span className="cg-count" style={{ fontSize: 12 }}>{kindMeta?.label || displayStep.type}</span>
                              </div>
                              <p className="cg-node-preview">{stepErr || stepSummary(displayStep)}</p>
                            </button>
                            {isFork ? (
                              renderFork(displayStep)
                            ) : (
                              <>
                                {insertControl(index)}
                                {draftInsertAfter === index && !branchInsert && renderNewDraftPreview()}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </>
                  );
                })()}

                {!p.steps.length && !(drawerMode === "step" && draftStepIsNew) && (
                  <p className="cg-empty">Click + above to add your first action, then click Save action.</p>
                )}
                </div>
              </div>
              <div className="cg-canvas-zoom" role="toolbar" aria-label="Canvas zoom controls">
                <button
                  type="button"
                  onClick={zoomOut}
                  disabled={canvasZoom <= 0.4}
                  aria-label="Zoom out"
                  title="Zoom out (Ctrl + scroll)"
                >
                  −
                </button>
                <button
                  type="button"
                  className="cg-canvas-zoom-pct"
                  onClick={resetZoom}
                  aria-label="Reset zoom to 100%"
                  title="Click to reset zoom to 100%"
                >
                  {Math.round(canvasZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={zoomIn}
                  disabled={canvasZoom >= 1.5}
                  aria-label="Zoom in"
                  title="Zoom in (Ctrl + scroll)"
                >
                  +
                </button>
                <button
                  type="button"
                  className="cg-canvas-zoom-fit"
                  onClick={fitCanvasToWidth}
                  aria-label="Fit workflow to canvas width"
                  title="Fit workflow width"
                >
                  Fit
                </button>
              </div>
              </div>

              {/* Right-Hand Action Picker Drawer (GoHighLevel-style searchable & categorized catalog) */}
              {drawerMode === "actions" && actionPickerTarget && (() => {
                const q = actionSearch.trim().toLowerCase();
                const matchesQuery = (k: (typeof kinds)[number]) =>
                  !q ||
                  k.label.toLowerCase().includes(q) ||
                  k.subtitle.toLowerCase().includes(q) ||
                  k.category.toLowerCase().includes(q);
                const pickAction = (type: WorkflowStep["type"]) => {
                  if (actionPickerTarget.kind === "main") {
                    startAddStep(type, actionPickerTarget.afterIndex);
                  } else {
                    startAddStep(type, p.steps.length - 1, actionPickerTarget.ctx);
                  }
                };
                const recentItems = !q
                  ? recentActionTypes
                      .map(t => kinds.find(k => k.type === t))
                      .filter((k): k is (typeof kinds)[number] => Boolean(k))
                  : [];
                const filteredGroups = ACTION_CATEGORIES
                  .map(category => ({
                    category,
                    items: kinds.filter(k => k.category === category && matchesQuery(k)),
                  }))
                  .filter(g => g.items.length > 0);
                return (
                  <aside className="cg-wf-drawer cg-wf-actions-drawer" aria-label="Choose workflow action">
                    <div className="cg-wf-drawer-head">
                      <div>
                        <h3>Actions</h3>
                        <p>{actionPickerTarget.label}</p>
                      </div>
                      <button type="button" className="cg-button" aria-label="Close actions panel" onClick={closeDrawer}>
                        <X size={15} />
                      </button>
                    </div>
                    <div className="cg-action-search-wrap">
                      <label className="cg-action-search">
                        <Search size={14} aria-hidden="true" />
                        <input
                          type="search"
                          value={actionSearch}
                          onChange={e => setActionSearch(e.target.value)}
                          placeholder="Search actions…"
                          aria-label="Search workflow actions"
                          autoFocus
                        />
                        {actionSearch && (
                          <button
                            type="button"
                            className="cg-action-search-clear"
                            aria-label="Clear search"
                            onClick={() => setActionSearch("")}
                          >
                            <X size={13} />
                          </button>
                        )}
                      </label>
                    </div>
                    <div className="cg-wf-drawer-body cg-action-catalog-body">
                      {recentItems.length > 0 && (
                        <div className="cg-action-group">
                          <div className="cg-action-group-title">Recent actions</div>
                          <div className="cg-action-list">
                            {recentItems.map(kind => (
                              <button
                                type="button"
                                key={`recent-${kind.type}`}
                                className="cg-action-row"
                                onClick={() => pickAction(kind.type)}
                              >
                                <span className="cg-action-row-icon">{renderActionIcon(kind.type)}</span>
                                <span className="cg-action-row-text">
                                  <span className="cg-action-row-label">{kind.label}</span>
                                  <span className="cg-action-row-sub">{kind.subtitle}</span>
                                </span>
                                <ChevronRight size={14} className="cg-action-row-chev" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {filteredGroups.map(group => (
                        <div key={group.category} className="cg-action-group">
                          <div className="cg-action-group-title">{group.category}</div>
                          <div className="cg-action-list">
                            {group.items.map(kind => (
                              <button
                                type="button"
                                key={kind.type}
                                className="cg-action-row"
                                onClick={() => pickAction(kind.type)}
                              >
                                <span className="cg-action-row-icon">{renderActionIcon(kind.type)}</span>
                                <span className="cg-action-row-text">
                                  <span className="cg-action-row-label">{kind.label}</span>
                                  <span className="cg-action-row-sub">{kind.subtitle}</span>
                                </span>
                                <ChevronRight size={14} className="cg-action-row-chev" />
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      {filteredGroups.length === 0 && (
                        <p className="cg-empty" style={{ margin: "12px 0" }}>
                          No actions match &ldquo;{actionSearch}&rdquo;.
                        </p>
                      )}
                    </div>
                  </aside>
                );
              })()}

              {/* Right-Hand Step / Trigger Inspector Drawer (GoHighLevel-style Save action) */}
              {drawerMode === "trigger" && triggerDraft && (
                <aside className="cg-wf-drawer" aria-label="Trigger configuration">
                  <div className="cg-wf-drawer-head">
                    <div>
                      <h3>Workflow Trigger</h3>
                      <p>Choose what starts this workflow and optional entry filters.</p>
                    </div>
                    <button type="button" className="cg-button" aria-label="Close trigger editor" onClick={closeDrawer}>
                      <X size={15} />
                    </button>
                  </div>
                  <div className="cg-wf-drawer-body">
                    <label>
                      Starts when
                      <select
                        aria-label="Workflow trigger"
                        disabled={p.readOnly || p.busy}
                        value={triggerDraft.type}
                        onChange={e => setTriggerDraft({ ...triggerDraft, type: e.target.value as WorkflowTrigger["type"] })}
                      >
                        {triggers
                          .filter(([val]) => !LEGACY_HIDDEN_TRIGGERS.has(val) || triggerDraft.type === val)
                          .map(([val, label]) => (
                            <option key={val} value={val}>
                              {LEGACY_HIDDEN_TRIGGERS.has(val) ? `${label} (legacy)` : label}
                            </option>
                          ))}
                      </select>
                    </label>
                    {triggerDraft.type === "lead_created" ? (() => {
                      const rows = triggerDraft.contact_filters;
                      const updateRow = (rowId: string, nextRow: ContactCreatedFilterRow) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          contact_filters: rows.map(r => (r.id === rowId ? nextRow : r)),
                        });
                        setDrawerError("");
                      };
                      const removeRow = (rowId: string) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          contact_filters: rows.filter(r => r.id !== rowId),
                        });
                        setDrawerError("");
                      };
                      return (
                        <>
                          <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                            Activates the moment a new contact record is added in this location.
                          </p>
                          <label>
                            WORKFLOW TRIGGER NAME
                            <input
                              aria-label="Workflow trigger name"
                              placeholder="Contact Created"
                              disabled={p.readOnly || p.busy}
                              value={triggerDraft.name}
                              onChange={e => setTriggerDraft({ ...triggerDraft, name: e.target.value })}
                            />
                          </label>

                          <div style={{ display: "grid", gap: 10 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                              FILTERS (OPTIONAL)
                            </span>

                            {rows.length === 0 && (
                              <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                                No filters: fires whenever any new contact is created in this location.
                              </p>
                            )}

                            {rows.map(row => (
                              <div
                                key={row.id}
                                style={{
                                  border: "1px solid var(--cg-line)",
                                  borderRadius: 8,
                                  padding: 10,
                                  background: "var(--ui-surface-2)",
                                  display: "grid",
                                  gap: 8,
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <select
                                    aria-label="Contact created filter field"
                                    disabled={p.readOnly || p.busy}
                                    value={row.kind}
                                    style={{ flex: 1 }}
                                    onChange={() => {}}
                                  >
                                    <option value="tag">Tag</option>
                                  </select>
                                  {!p.readOnly && (
                                    <button
                                      type="button"
                                      className="cg-button"
                                      aria-label="Remove Tag filter"
                                      disabled={p.busy}
                                      style={{ padding: "6px 8px", minHeight: 32 }}
                                      onClick={() => removeRow(row.id)}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                                <select
                                  aria-label="Tag operator"
                                  disabled={p.readOnly || p.busy}
                                  value={row.operator}
                                  onChange={e =>
                                    updateRow(row.id, {
                                      ...row,
                                      operator: e.target.value as ContactCreatedFilterRow["operator"],
                                    })
                                  }
                                >
                                  <option value="equals">Equals to</option>
                                  <option value="not_equals">Not equal to</option>
                                  <option value="contains_any">Includes any of</option>
                                </select>
                                <WorkflowTagPicker
                                  label=""
                                  values={row.tags}
                                  tags={tagOptions}
                                  disabled={p.readOnly || p.busy}
                                  placeholder="Search or create a tag…"
                                  onChange={nextTags => updateRow(row.id, { ...row, tags: nextTags })}
                                  onCreateTag={p.onCreateTag}
                                  onError={setDrawerError}
                                />
                              </div>
                            ))}

                            {!p.readOnly && (
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.busy}
                                style={{ justifySelf: "start" }}
                                onClick={() =>
                                  setTriggerDraft({
                                    ...triggerDraft,
                                    contact_filters: [
                                      ...rows,
                                      {
                                        id: crypto.randomUUID(),
                                        kind: "tag",
                                        operator: "equals",
                                        tags: [],
                                      },
                                    ],
                                  })
                                }
                              >
                                <Plus size={14} /> Add filters
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })() : triggerDraft.type === "facebook_lead_form_submitted" ? (() => {
                      const rows = triggerDraft.facebook_filters;
                      const selectedPageId = getSelectedFacebookPageId(rows);
                      const availableForms = getFormsForFacebookPage(facebookForms, selectedPageId);
                      const usedKinds = new Set(rows.map(r => r.kind));
                      const nextAvailableKind: FacebookFilterKind | null =
                        (["page", "form"] as FacebookFilterKind[]).find(k => !usedKinds.has(k)) || null;

                      const updateRow = (rowId: string, nextRow: FacebookLeadFormFilterRow) => {
                        let nextRows = rows.map(r => (r.id === rowId ? nextRow : r));
                        if (nextRow.kind === "page") {
                          nextRows = pruneFormsForFacebookPage(nextRows, nextRow.page_id, facebookForms);
                        }
                        setTriggerDraft({ ...triggerDraft, facebook_filters: nextRows });
                        setDrawerError("");
                      };

                      const removeRow = (rowId: string) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          facebook_filters: rows.filter(r => r.id !== rowId),
                        });
                        setDrawerError("");
                      };

                      return (
                        <>
                          <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                            Fires each time your FB lead ad form is submitted.
                          </p>
                          <label>
                            WORKFLOW TRIGGER NAME
                            <input
                              aria-label="Workflow trigger name"
                              placeholder="Facebook Lead Form Submitted"
                              disabled={p.readOnly || p.busy}
                              value={triggerDraft.name}
                              onChange={e => setTriggerDraft({ ...triggerDraft, name: e.target.value })}
                            />
                          </label>

                          <div style={{ display: "grid", gap: 10 }}>
                            <div style={{ display: "grid", gap: 3 }}>
                              <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                                FILTERS
                              </span>
                              <small style={{ color: "var(--cg-muted)", fontSize: 12 }}>
                                Please ensure your Facebook form fields are mapped in Lead Capture → Facebook Lead Ads.
                              </small>
                            </div>

                            {rows.length === 0 && (
                              <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                                No filters: fires for any Facebook page and any lead form in this location.
                              </p>
                            )}

                            {rows.map(row => (
                              <div
                                key={row.id}
                                style={{
                                  border: "1px solid var(--cg-line)",
                                  borderRadius: 8,
                                  padding: 10,
                                  background: "var(--ui-surface-2)",
                                  display: "grid",
                                  gap: 8,
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <select
                                    aria-label="Facebook trigger filter field"
                                    disabled={p.readOnly || p.busy}
                                    value={row.kind}
                                    style={{ flex: 1 }}
                                    onChange={e => {
                                      const nextKind = e.target.value as FacebookFilterKind;
                                      const replacement = { ...createEmptyFacebookFilter(nextKind), id: row.id };
                                      updateRow(row.id, replacement);
                                    }}
                                  >
                                    {(["page", "form"] as FacebookFilterKind[]).map(k => (
                                      <option key={k} value={k}>
                                        {FACEBOOK_FILTER_LABELS[k]}
                                      </option>
                                    ))}
                                  </select>
                                  {!p.readOnly && (
                                    <button
                                      type="button"
                                      className="cg-button"
                                      aria-label={`Remove ${FACEBOOK_FILTER_LABELS[row.kind]} filter`}
                                      disabled={p.busy}
                                      style={{ padding: "6px 8px", minHeight: 32 }}
                                      onClick={() => removeRow(row.id)}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>

                                {row.kind === "page" && (
                                  <select
                                    aria-label="Facebook page"
                                    disabled={p.readOnly || p.busy}
                                    value={row.page_id}
                                    onChange={e => updateRow(row.id, { ...row, page_id: e.target.value })}
                                  >
                                    <option value="">Any</option>
                                    {facebookPages.map(pg => (
                                      <option key={pg.id} value={pg.id}>
                                        {pg.name}
                                      </option>
                                    ))}
                                    {row.page_id && !facebookPages.some(pg => pg.id === row.page_id) && (
                                      <option value={row.page_id}>{row.page_id} (saved)</option>
                                    )}
                                  </select>
                                )}

                                {row.kind === "form" && (
                                  <div style={{ display: "grid", gap: 6 }}>
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                      {row.form_ids.length === 0 ? (
                                        <span
                                          style={{
                                            display: "inline-flex",
                                            alignItems: "center",
                                            gap: 6,
                                            padding: "3px 9px",
                                            borderRadius: 999,
                                            background: "rgba(37, 99, 235, 0.14)",
                                            border: "1px solid rgba(37, 99, 235, 0.35)",
                                            fontSize: 12,
                                            fontWeight: 600,
                                          }}
                                        >
                                          Any
                                        </span>
                                      ) : (
                                        row.form_ids.map(fid => {
                                          const found = facebookForms.find(f => f.meta_form_id === fid || f.id === fid);
                                          return (
                                            <span
                                              key={fid}
                                              style={{
                                                display: "inline-flex",
                                                alignItems: "center",
                                                gap: 6,
                                                padding: "3px 9px",
                                                borderRadius: 999,
                                                background: "rgba(37, 99, 235, 0.14)",
                                                border: "1px solid rgba(37, 99, 235, 0.35)",
                                                fontSize: 12,
                                                fontWeight: 600,
                                              }}
                                            >
                                              {found?.name || fid}
                                              {!p.readOnly && (
                                                <button
                                                  type="button"
                                                  aria-label={`Remove form ${found?.name || fid}`}
                                                  disabled={p.busy}
                                                  style={{
                                                    border: "none",
                                                    background: "transparent",
                                                    color: "inherit",
                                                    cursor: "pointer",
                                                    padding: 0,
                                                    lineHeight: 1,
                                                    fontWeight: 700,
                                                  }}
                                                  onClick={() =>
                                                    updateRow(row.id, {
                                                      ...row,
                                                      form_ids: row.form_ids.filter(id => id !== fid),
                                                    })
                                                  }
                                                >
                                                  ×
                                                </button>
                                              )}
                                            </span>
                                          );
                                        })
                                      )}
                                    </div>
                                    <select
                                      aria-label="Add Facebook form"
                                      disabled={p.readOnly || p.busy}
                                      value=""
                                      onChange={e => {
                                        const val = e.target.value;
                                        if (!val) return;
                                        if (val === "__ANY__") {
                                          updateRow(row.id, { ...row, form_ids: [] });
                                          return;
                                        }
                                        if (!row.form_ids.includes(val)) {
                                          updateRow(row.id, { ...row, form_ids: [...row.form_ids, val] });
                                        }
                                      }}
                                    >
                                      <option value="">
                                        {facebookLoading
                                          ? "Loading Facebook forms…"
                                          : availableForms.length === 0
                                            ? "Any (no synced Facebook forms yet)"
                                            : row.form_ids.length === 0
                                              ? "Any — select specific form(s)…"
                                              : "Add another form or reset to Any…"}
                                      </option>
                                      {row.form_ids.length > 0 && <option value="__ANY__">Any (match all forms)</option>}
                                      {availableForms
                                        .filter(f => !row.form_ids.includes(f.meta_form_id || f.id))
                                        .map(f => {
                                          const formKey = f.meta_form_id || f.id;
                                          return (
                                            <option key={formKey} value={formKey}>
                                              {f.name}
                                            </option>
                                          );
                                        })}
                                    </select>
                                  </div>
                                )}
                              </div>
                            ))}

                            {!p.readOnly && nextAvailableKind && (
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.busy}
                                style={{ justifySelf: "start" }}
                                onClick={() =>
                                  setTriggerDraft({
                                    ...triggerDraft,
                                    facebook_filters: [...rows, createEmptyFacebookFilter(nextAvailableKind)],
                                  })
                                }
                              >
                                <Plus size={14} /> Add filters
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })() : triggerDraft.type === "form_submitted" ? (() => {
                      const rows = triggerDraft.form_filters;
                      const usedKinds = new Set(rows.map(r => r.kind));
                      const nextAvailableKind: FormFilterKind | null =
                        (["form", "tag", "source"] as FormFilterKind[]).find(k => !usedKinds.has(k)) || "tag";

                      const updateRow = (rowId: string, nextRow: FormSubmittedFilterRow) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          form_filters: rows.map(r => (r.id === rowId ? nextRow : r)),
                        });
                        setDrawerError("");
                      };

                      const removeRow = (rowId: string) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          form_filters: rows.filter(r => r.id !== rowId),
                        });
                        setDrawerError("");
                      };

                      return (
                        <>
                          <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                            Activates upon submission of the chosen Lead Capture form and filters.
                          </p>
                          <label>
                            WORKFLOW TRIGGER NAME
                            <input
                              aria-label="Workflow trigger name"
                              placeholder="Form Submitted"
                              disabled={p.readOnly || p.busy}
                              value={triggerDraft.name}
                              onChange={e => setTriggerDraft({ ...triggerDraft, name: e.target.value })}
                            />
                          </label>

                          <div style={{ display: "grid", gap: 10 }}>
                            <div style={{ display: "grid", gap: 3 }}>
                              <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                                FILTERS
                              </span>
                              <small style={{ color: "var(--cg-muted)", fontSize: 12 }}>
                                Select one or more forms from Front Desk → Lead Capture, plus optional tag or source filters.
                              </small>
                            </div>

                            {rows.length === 0 && (
                              <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                                No filters: fires when any Lead Capture form in this location is submitted.
                              </p>
                            )}

                            {rows.map(row => (
                              <div
                                key={row.id}
                                style={{
                                  border: "1px solid var(--cg-line)",
                                  borderRadius: 8,
                                  padding: 10,
                                  background: "var(--ui-surface-2)",
                                  display: "grid",
                                  gap: 8,
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <select
                                    aria-label="Form trigger filter field"
                                    disabled={p.readOnly || p.busy}
                                    value={row.kind}
                                    style={{ flex: 1 }}
                                    onChange={e => {
                                      const nextKind = e.target.value as FormFilterKind;
                                      const replacement = { ...createEmptyFormFilter(nextKind), id: row.id };
                                      updateRow(row.id, replacement);
                                    }}
                                  >
                                    {(["form", "tag", "source"] as FormFilterKind[]).map(k => (
                                      <option key={k} value={k}>
                                        {FORM_FILTER_LABELS[k]}
                                      </option>
                                    ))}
                                  </select>
                                  {!p.readOnly && (
                                    <button
                                      type="button"
                                      className="cg-button"
                                      aria-label={`Remove ${FORM_FILTER_LABELS[row.kind]} filter`}
                                      disabled={p.busy}
                                      style={{ padding: "6px 8px", minHeight: 32 }}
                                      onClick={() => removeRow(row.id)}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>

                                {row.kind === "form" && (
                                  <div style={{ display: "grid", gap: 6 }}>
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                      {row.form_ids.length === 0 ? (
                                        <span
                                          style={{
                                            fontSize: 12,
                                            padding: "3px 8px",
                                            borderRadius: 999,
                                            background: "var(--ui-surface-3, rgba(148,163,184,0.16))",
                                            color: "var(--cg-muted)",
                                          }}
                                        >
                                          Any form
                                        </span>
                                      ) : (
                                        row.form_ids.map(fid => {
                                          const match = leadCaptureForms.find(f => f.id === fid || f.slug === fid);
                                          return (
                                            <span
                                              key={fid}
                                              style={{
                                                display: "inline-flex",
                                                alignItems: "center",
                                                gap: 6,
                                                fontSize: 12,
                                                padding: "3px 8px",
                                                borderRadius: 999,
                                                background: "rgba(37, 99, 235, 0.12)",
                                                color: "var(--cg-ink)",
                                                fontWeight: 500,
                                              }}
                                            >
                                              {match?.name || fid}
                                              {!p.readOnly && (
                                                <button
                                                  type="button"
                                                  aria-label={`Remove ${match?.name || fid}`}
                                                  style={{
                                                    border: "none",
                                                    background: "transparent",
                                                    color: "inherit",
                                                    cursor: "pointer",
                                                    padding: 0,
                                                    lineHeight: 1,
                                                    fontWeight: 700,
                                                  }}
                                                  onClick={() =>
                                                    updateRow(row.id, {
                                                      ...row,
                                                      form_ids: row.form_ids.filter(id => id !== fid),
                                                    })
                                                  }
                                                >
                                                  ×
                                                </button>
                                              )}
                                            </span>
                                          );
                                        })
                                      )}
                                    </div>
                                    <select
                                      aria-label="Select Lead Capture form"
                                      disabled={p.readOnly || p.busy}
                                      value=""
                                      onChange={e => {
                                        const val = e.target.value;
                                        if (!val) return;
                                        if (val === "__ANY__") {
                                          updateRow(row.id, { ...row, form_ids: [] });
                                          return;
                                        }
                                        if (!row.form_ids.includes(val)) {
                                          updateRow(row.id, { ...row, form_ids: [...row.form_ids, val] });
                                        }
                                      }}
                                    >
                                      <option value="">
                                        {leadCaptureFormsLoading
                                          ? "Loading Lead Capture forms…"
                                          : leadCaptureForms.length === 0
                                            ? "Any (no Lead Capture forms created yet)"
                                            : row.form_ids.length === 0
                                              ? "Select a form…"
                                              : "Add another form or reset to Any…"}
                                      </option>
                                      {row.form_ids.length > 0 && <option value="__ANY__">Any (match all forms)</option>}
                                      {leadCaptureForms
                                        .filter(f => !row.form_ids.includes(f.id))
                                        .map(f => (
                                          <option key={f.id} value={f.id}>
                                            {f.name}{f.status && f.status !== "published" ? ` (${f.status})` : ""}
                                          </option>
                                        ))}
                                    </select>
                                  </div>
                                )}

                                {row.kind === "tag" && (
                                  <div style={{ display: "grid", gap: 6 }}>
                                    <select
                                      aria-label="Tag filter operator"
                                      disabled={p.readOnly || p.busy}
                                      value={row.operator}
                                      onChange={e =>
                                        updateRow(row.id, {
                                          ...row,
                                          operator: e.target.value as "equals" | "not_equals" | "contains_any",
                                        })
                                      }
                                    >
                                      <option value="contains_any">Includes any</option>
                                      <option value="equals">Includes all</option>
                                      <option value="not_equals">Does not include</option>
                                    </select>
                                    <WorkflowTagPicker
                                      label="Tags"
                                      values={row.tags}
                                      tags={tagOptions}
                                      disabled={p.readOnly || p.busy}
                                      placeholder="Select or type tags…"
                                      onChange={nextTags => updateRow(row.id, { ...row, tags: nextTags })}
                                      onCreateTag={p.onCreateTag}
                                    />
                                  </div>
                                )}

                                {row.kind === "source" && (
                                  <input
                                    aria-label="Form source value"
                                    placeholder="e.g. web-lead or web-eval"
                                    disabled={p.readOnly || p.busy}
                                    value={row.value}
                                    onChange={e => updateRow(row.id, { ...row, value: e.target.value })}
                                  />
                                )}
                              </div>
                            ))}

                            {!p.readOnly && nextAvailableKind && (
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.busy}
                                style={{ justifySelf: "start" }}
                                onClick={() =>
                                  setTriggerDraft({
                                    ...triggerDraft,
                                    form_filters: [...rows, createEmptyFormFilter(nextAvailableKind)],
                                  })
                                }
                              >
                                <Plus size={14} /> Add filters
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })() : triggerDraft.type === "appointment_status" ? (() => {
                      const rows = triggerDraft.appointment_filters;
                      const { warnings: liveWarnings } = validateAppointmentTriggerFilters(rows, locationCalendars, {
                        loaded: !calendarsLoading,
                      });
                      const usedKinds = new Set(rows.map(r => r.kind));
                      const nextAvailableKind: AppointmentFilterKind =
                        (["event_type", "status", "calendar"] as AppointmentFilterKind[]).find(k => !usedKinds.has(k)) || "status";

                      const updateRow = (rowId: string, nextRow: AppointmentStatusFilterRow) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          appointment_filters: rows.map(r => (r.id === rowId ? nextRow : r)),
                        });
                        setApptFilterFieldErrors(prev => {
                          const copy = { ...prev };
                          delete copy[rowId];
                          return copy;
                        });
                        setDrawerError("");
                      };

                      const removeRow = (rowId: string) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          appointment_filters: rows.filter(r => r.id !== rowId),
                        });
                        setApptFilterFieldErrors(prev => {
                          const copy = { ...prev };
                          delete copy[rowId];
                          return copy;
                        });
                        setDrawerError("");
                      };

                      return (
                        <>
                          <label>
                            WORKFLOW TRIGGER NAME
                            <input
                              aria-label="Workflow trigger name"
                              placeholder="Appointment Status"
                              disabled={p.readOnly || p.busy}
                              value={triggerDraft.name}
                              onChange={e => setTriggerDraft({ ...triggerDraft, name: e.target.value })}
                            />
                          </label>

                          <div style={{ display: "grid", gap: 6 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                              WHO SHOULD BE ENROLLED INTO THE WORKFLOW?
                            </span>
                            <div
                              role="radiogroup"
                              aria-label="Who should be enrolled into the workflow"
                              style={{ display: "grid", gridTemplateColumns: "minmax(0, 220px)", gap: 8 }}
                            >
                              {APPOINTMENT_ENROLL_TARGETS.map(opt => {
                                const selected = triggerDraft.who_to_enroll === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    disabled={p.readOnly || p.busy}
                                    onClick={() => setTriggerDraft({ ...triggerDraft, who_to_enroll: opt.value })}
                                    style={{
                                      display: "grid",
                                      justifyItems: "center",
                                      gap: 6,
                                      padding: "10px 6px",
                                      borderRadius: 8,
                                      border: `1.5px solid ${selected ? "var(--ui-accent, #2563eb)" : "var(--cg-line)"}`,
                                      background: selected ? "color-mix(in srgb, var(--ui-accent, #2563eb) 10%, var(--ui-surface-2))" : "var(--ui-surface-2)",
                                      color: selected ? "var(--ui-accent, #2563eb)" : "var(--cg-text)",
                                      fontSize: 12,
                                      fontWeight: selected ? 700 : 500,
                                      cursor: p.readOnly || p.busy ? "not-allowed" : "pointer",
                                      textAlign: "center",
                                    }}
                                  >
                                    <User size={16} />
                                    <span>{opt.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div style={{ display: "grid", gap: 10 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                              FILTERS (ALL MUST MATCH)
                            </span>

                            {liveWarnings.length > 0 && (
                              <div
                                role="alert"
                                style={{
                                  padding: "8px 10px",
                                  borderRadius: 8,
                                  border: "1px solid var(--ui-warning, #eab308)",
                                  background: "rgba(234, 179, 8, 0.1)",
                                  color: "var(--ui-warning, #facc15)",
                                  fontSize: 12,
                                }}
                              >
                                {liveWarnings.map((w, i) => (
                                  <div key={i}>⚠ {w}</div>
                                ))}
                              </div>
                            )}

                            {rows.length === 0 && (
                              <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                                No filters: fires on any appointment status change across all calendars
                              </p>
                            )}

                            {rows.map(row => {
                              const rowErr = apptFilterFieldErrors[row.id];
                              return (
                                <div
                                  key={row.id}
                                  style={{
                                    border: `1px solid ${rowErr ? "var(--ui-danger, #ef4444)" : "var(--cg-line)"}`,
                                    borderRadius: 8,
                                    padding: 10,
                                    background: "var(--ui-surface-2)",
                                    display: "grid",
                                    gap: 8,
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <select
                                      aria-label="Appointment filter type"
                                      disabled={p.readOnly || p.busy}
                                      value={row.kind}
                                      style={{ flex: 1 }}
                                      onChange={e => {
                                        const nextKind = e.target.value as AppointmentFilterKind;
                                        const replacement = createEmptyAppointmentFilter(nextKind);
                                        updateRow(row.id, { ...replacement, id: row.id });
                                      }}
                                    >
                                      {(["event_type", "status", "calendar"] as AppointmentFilterKind[]).map(k => (
                                        <option key={k} value={k}>
                                          {APPOINTMENT_FILTER_LABELS[k]}
                                        </option>
                                      ))}
                                    </select>
                                    {!p.readOnly && (
                                      <button
                                        type="button"
                                        className="cg-button"
                                        aria-label="Remove filter"
                                        title="Remove filter"
                                        disabled={p.busy}
                                        style={{ padding: "6px 8px" }}
                                        onClick={() => removeRow(row.id)}
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    )}
                                  </div>

                                  {row.kind === "event_type" && (
                                    <select
                                      aria-label="Event type"
                                      disabled={p.readOnly || p.busy}
                                      value={row.event_type}
                                      onChange={e => updateRow(row.id, { ...row, event_type: e.target.value })}
                                    >
                                      {APPOINTMENT_EVENT_TYPES.map(opt => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  )}

                                  {row.kind === "status" && (
                                    <div style={{ display: "grid", gap: 8 }}>
                                      <select
                                        aria-label="Appointment status operator"
                                        disabled={p.readOnly || p.busy}
                                        value={row.operator}
                                        onChange={e =>
                                          updateRow(row.id, { ...row, operator: e.target.value as AppointmentStatusOperator })
                                        }
                                      >
                                        <option value="is">Is</option>
                                        <option value="is_not">Is not</option>
                                      </select>
                                      <select
                                        aria-label="Appointment status"
                                        disabled={p.readOnly || p.busy}
                                        value={primaryAppointmentStatus(row.statuses)}
                                        onChange={e => {
                                          const next = e.target.value as AppointmentStatusValue;
                                          if (!next) return;
                                          updateRow(row.id, { ...row, statuses: [next] });
                                        }}
                                      >
                                        {row.statuses.length > 1 && (
                                          <option value="">
                                            {`Saved: ${row.statuses.map(status => formatAppointmentStatusLabel(status)).join(", ")} — choose one`}
                                          </option>
                                        )}
                                        {APPOINTMENT_STATUS_OPTIONS.map(opt => (
                                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                      </select>
                                      {row.statuses.length > 1 && (
                                        <small style={{ color: "var(--cg-muted)" }}>
                                          This saved trigger still matches every listed status. Choose one status to replace that list.
                                        </small>
                                      )}
                                    </div>
                                  )}

                                  {row.kind === "calendar" && (
                                    <div style={{ display: "grid", gap: 8 }}>
                                      <select
                                        aria-label="Select calendar"
                                        disabled={p.readOnly || p.busy}
                                        value=""
                                        onChange={e => {
                                          const calId = e.target.value;
                                          if (!calId || row.calendar_ids.includes(calId)) return;
                                          updateRow(row.id, { ...row, calendar_ids: [...row.calendar_ids, calId] });
                                        }}
                                      >
                                        <option value="">
                                          {calendarsLoading ? "Loading calendars…" : "Choose a calendar to add…"}
                                        </option>
                                        {locationCalendars
                                          .filter(c => !row.calendar_ids.includes(c.id))
                                          .map(cal => (
                                            <option key={cal.id} value={cal.id}>
                                              {cal.name}
                                            </option>
                                          ))}
                                      </select>
                                      {row.calendar_ids.length > 0 ? (
                                        <div className="cg-choice-list" aria-label="Selected calendars">
                                          {row.calendar_ids.map(calId => {
                                            const found = locationCalendars.find(c => c.id === calId);
                                            const missing = !calendarsLoading && locationCalendars.length > 0 && !found;
                                            return (
                                              <span
                                                key={calId}
                                                className="cg-tag-pill"
                                                style={{
                                                  display: "inline-flex",
                                                  alignItems: "center",
                                                  gap: 5,
                                                  ...(missing
                                                    ? {
                                                        borderColor: "var(--ui-warning, #eab308)",
                                                        color: "var(--ui-warning, #facc15)",
                                                      }
                                                    : {}),
                                                }}
                                              >
                                                <span>{found ? found.name : "⚠ Deleted calendar"}</span>
                                                {!p.readOnly && (
                                                  <button
                                                    type="button"
                                                    className="cg-tag-clear"
                                                    aria-label={`Remove calendar ${found?.name || calId}`}
                                                    onClick={() =>
                                                      updateRow(row.id, {
                                                        ...row,
                                                        calendar_ids: row.calendar_ids.filter(id => id !== calId),
                                                      })
                                                    }
                                                    style={{ padding: 0, display: "inline-flex", alignItems: "center" }}
                                                  >
                                                    <X size={11} />
                                                  </button>
                                                )}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                                          No calendar selected — applies to all calendars in this location.
                                        </p>
                                      )}
                                    </div>
                                  )}

                                  {rowErr && (
                                    <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--ui-danger-text, #f87171)", fontWeight: 600 }}>
                                      {rowErr}
                                    </p>
                                  )}
                                </div>
                              );
                            })}

                            {!p.readOnly && (
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.busy}
                                style={{ justifySelf: "start" }}
                                onClick={() =>
                                  setTriggerDraft({
                                    ...triggerDraft,
                                    appointment_filters: [...rows, createEmptyAppointmentFilter(nextAvailableKind)],
                                  })
                                }
                              >
                                <Plus size={14} /> Add filters
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })() : triggerDraft.type === "stage_changed" ? (() => {
                      const rows = triggerDraft.stage_filters;
                      const selectedPipelineId = getSelectedPipelineIdFromRows(rows);
                      const { warnings: liveWarnings } = validateStageTriggerFilters(rows, pipelines, pipelineStages, tagOptions, {
                        loaded: !pipelinesLoading,
                      });
                      const usedKinds = new Set(rows.map(r => r.kind));
                      const nextAvailableKind: StageFilterKind =
                        (["pipeline", "stage", "status", "tag"] as StageFilterKind[]).find(k => !usedKinds.has(k)) || "stage";

                      const updateRow = (rowId: string, nextRow: StageChangedFilterRow) => {
                        let nextRows = rows.map(r => (r.id === rowId ? nextRow : r));
                        if (nextRow.kind === "pipeline") {
                          nextRows = pruneStagesForPipeline(nextRows, nextRow.pipeline_id, pipelineStages);
                        }
                        setTriggerDraft({ ...triggerDraft, stage_filters: nextRows });
                        setStageFilterFieldErrors(prev => {
                          const copy = { ...prev };
                          delete copy[rowId];
                          return copy;
                        });
                        setDrawerError("");
                      };

                      const removeRow = (rowId: string) => {
                        setTriggerDraft({
                          ...triggerDraft,
                          stage_filters: rows.filter(r => r.id !== rowId),
                        });
                        setStageFilterFieldErrors(prev => {
                          const copy = { ...prev };
                          delete copy[rowId];
                          return copy;
                        });
                        setDrawerError("");
                      };

                      return (
                        <>
                          <label>
                            WORKFLOW TRIGGER NAME
                            <input
                              aria-label="Workflow trigger name"
                              placeholder="Pipeline Stage Changed"
                              disabled={p.readOnly || p.busy}
                              value={triggerDraft.name}
                              onChange={e => setTriggerDraft({ ...triggerDraft, name: e.target.value })}
                            />
                          </label>

                          <div style={{ display: "grid", gap: 10 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                              FILTERS (ALL MUST MATCH)
                            </span>

                            {liveWarnings.length > 0 && (
                              <div
                                role="alert"
                                style={{
                                  padding: "8px 10px",
                                  borderRadius: 8,
                                  border: "1px solid var(--ui-warning, #eab308)",
                                  background: "rgba(234, 179, 8, 0.1)",
                                  color: "var(--ui-warning, #facc15)",
                                  fontSize: 12,
                                }}
                              >
                                {liveWarnings.map((w, i) => (
                                  <div key={i}>⚠ {w}</div>
                                ))}
                              </div>
                            )}

                            {rows.length === 0 && (
                              <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                                No filters: fires on any pipeline stage change
                              </p>
                            )}

                            {rows.map(row => {
                              const rowErr = stageFilterFieldErrors[row.id];
                              const stagesForPipe = selectedPipelineId
                                ? getStagesForPipeline(pipelineStages, selectedPipelineId)
                                : [];

                              return (
                                <div
                                  key={row.id}
                                  style={{
                                    border: `1px solid ${rowErr ? "var(--ui-danger, #ef4444)" : "var(--cg-line)"}`,
                                    borderRadius: 8,
                                    padding: 10,
                                    background: "var(--ui-surface-2)",
                                    display: "grid",
                                    gap: 8,
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <select
                                      aria-label="Filter field"
                                      disabled={p.readOnly || p.busy}
                                      value={row.kind}
                                      style={{ flex: 1 }}
                                      onChange={e => {
                                        const nextKind = e.target.value as StageFilterKind;
                                        const replacement = { ...createEmptyStageFilter(nextKind), id: row.id };
                                        updateRow(row.id, replacement);
                                      }}
                                    >
                                      {(["pipeline", "stage", "status", "tag"] as StageFilterKind[]).map(k => (
                                        <option key={k} value={k}>
                                          {STAGE_FILTER_LABELS[k]}
                                        </option>
                                      ))}
                                    </select>
                                    {!p.readOnly && (
                                      <button
                                        type="button"
                                        className="cg-button"
                                        aria-label={`Remove ${STAGE_FILTER_LABELS[row.kind]} filter`}
                                        disabled={p.busy}
                                        style={{ padding: "6px 8px", minHeight: 32 }}
                                        onClick={() => removeRow(row.id)}
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    )}
                                  </div>

                                  {row.kind === "pipeline" && (
                                    <select
                                      aria-label="In pipeline"
                                      disabled={p.readOnly || p.busy || pipelinesLoading}
                                      value={row.pipeline_id}
                                      onChange={e => updateRow(row.id, { ...row, pipeline_id: e.target.value })}
                                    >
                                      <option value="">{pipelinesLoading ? "Loading pipelines…" : "Select a pipeline"}</option>
                                      {activePipelines.map(pl => (
                                        <option key={pl.id} value={pl.id}>
                                          {pl.name}
                                        </option>
                                      ))}
                                    </select>
                                  )}

                                  {row.kind === "stage" && (
                                    <div style={{ display: "grid", gap: 6 }}>
                                      <div className="cg-choice-list" aria-label="Selected stages" style={{ display: row.stage_ids.length > 0 ? "flex" : "none" }}>
                                        {row.stage_ids.map(stId => {
                                          const st = pipelineStages.find(s => s.id === stId);
                                          const pl = st ? pipelines.find(plItem => plItem.id === st.pipeline_id) : undefined;
                                          return (
                                            <span key={stId} className="cg-tag-pill" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                                              <span>{st ? (selectedPipelineId ? st.name : `${pl?.name || "Pipeline"}: ${st.name}`) : "Deleted stage"}</span>
                                              {!p.readOnly && (
                                                <button
                                                  type="button"
                                                  aria-label={`Remove stage ${st?.name || stId}`}
                                                  style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", padding: 0, display: "inline-flex" }}
                                                  onClick={() =>
                                                    updateRow(row.id, {
                                                      ...row,
                                                      stage_ids: row.stage_ids.filter(id => id !== stId),
                                                    })
                                                  }
                                                >
                                                  <X size={12} />
                                                </button>
                                              )}
                                            </span>
                                          );
                                        })}
                                      </div>
                                      <select
                                        aria-label="Add pipeline stage"
                                        disabled={p.readOnly || p.busy || pipelinesLoading}
                                        value=""
                                        onChange={e => {
                                          const picked = e.target.value;
                                          if (!picked || row.stage_ids.includes(picked)) return;
                                          updateRow(row.id, { ...row, stage_ids: [...row.stage_ids, picked] });
                                        }}
                                      >
                                        <option value="">
                                          {row.stage_ids.length ? "+ Add another stage…" : "Select a pipeline stage"}
                                        </option>
                                        {selectedPipelineId
                                          ? stagesForPipe.map(st => {
                                              const chosen = row.stage_ids.includes(st.id);
                                              return (
                                                <option key={st.id} value={st.id} disabled={chosen}>
                                                  {chosen ? `✓ ${st.name}` : st.name}
                                                </option>
                                              );
                                            })
                                          : activePipelines.map(pl => {
                                              const plStages = getStagesForPipeline(pipelineStages, pl.id);
                                              if (!plStages.length) return null;
                                              return (
                                                <optgroup key={pl.id} label={pl.name}>
                                                  {plStages.map(st => {
                                                    const chosen = row.stage_ids.includes(st.id);
                                                    return (
                                                      <option key={st.id} value={st.id} disabled={chosen}>
                                                        {chosen ? `✓ ${st.name}` : st.name}
                                                      </option>
                                                    );
                                                  })}
                                                </optgroup>
                                              );
                                            })}
                                      </select>
                                    </div>
                                  )}

                                  {row.kind === "status" && (
                                    <div style={{ display: "grid", gap: 6 }}>
                                      <select
                                        aria-label="Status operator"
                                        disabled={p.readOnly || p.busy}
                                        value={row.operator}
                                        onChange={e =>
                                          updateRow(row.id, { ...row, operator: e.target.value as StageStatusOperator })
                                        }
                                      >
                                        {(["is", "is_not"] as StageStatusOperator[]).map(op => (
                                          <option key={op} value={op}>
                                            {STATUS_OPERATOR_LABELS[op]}
                                          </option>
                                        ))}
                                      </select>
                                      <select
                                        aria-label="Status value"
                                        disabled={p.readOnly || p.busy}
                                        value={row.value}
                                        onChange={e =>
                                          updateRow(row.id, {
                                            ...row,
                                            value: e.target.value as (typeof OPPORTUNITY_STATUSES)[number],
                                          })
                                        }
                                      >
                                        {OPPORTUNITY_STATUSES.map(st => (
                                          <option key={st} value={st}>
                                            {st}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}

                                  {row.kind === "tag" && (
                                    <div style={{ display: "grid", gap: 6 }}>
                                      <select
                                        aria-label="Tag operator"
                                        disabled={p.readOnly || p.busy}
                                        value={row.operator}
                                        onChange={e =>
                                          updateRow(row.id, { ...row, operator: e.target.value as StageTagOperator })
                                        }
                                      >
                                        {(["equals", "not_equals", "contains_any", "contains_all"] as StageTagOperator[]).map(op => (
                                          <option key={op} value={op}>
                                            {TAG_OPERATOR_LABELS[op]}
                                          </option>
                                        ))}
                                      </select>
                                      <WorkflowTagPicker
                                        label=""
                                        values={row.tags}
                                        tags={tagOptions}
                                        disabled={p.readOnly || p.busy}
                                        placeholder="Search or create a tag…"
                                        onChange={nextTags => updateRow(row.id, { ...row, tags: nextTags })}
                                        onCreateTag={p.onCreateTag}
                                        onError={setDrawerError}
                                      />
                                    </div>
                                  )}

                                  {rowErr && (
                                    <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--ui-danger-text, #f87171)", fontWeight: 600 }}>
                                      {rowErr}
                                    </p>
                                  )}
                                </div>
                              );
                            })}

                            {!p.readOnly && (
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.busy}
                                style={{ justifySelf: "start" }}
                                onClick={() =>
                                  setTriggerDraft({
                                    ...triggerDraft,
                                    stage_filters: [...rows, createEmptyStageFilter(nextAvailableKind)],
                                  })
                                }
                              >
                                <Plus size={14} /> Add filters
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })() : triggerDraft.type === "tag_changed" ? (
                      <>
                        <label>
                          FILTER (REQUIRED)
                          <select
                            aria-label="Tag trigger filter"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.tag_action}
                            onChange={e => {
                              setTriggerDraft({
                                ...triggerDraft,
                                tag_action: e.target.value as "" | "added" | "removed",
                              });
                              setDrawerError("");
                            }}
                          >
                            <option value="">Select Tag added or Tag removed</option>
                            <option value="added">Tag added</option>
                            <option value="removed">Tag removed</option>
                          </select>
                        </label>
                        <WorkflowTagPicker
                          label="TAG (REQUIRED)"
                          values={triggerDraft.tag ? [triggerDraft.tag] : []}
                          maxTags={1}
                          tags={tagOptions}
                          disabled={p.readOnly || p.busy}
                          placeholder="Search or type a new tag…"
                          onChange={nextTags => {
                            setTriggerDraft({ ...triggerDraft, tag: nextTags[0] || "" });
                            setDrawerError("");
                          }}
                          onCreateTag={p.onCreateTag}
                          onError={setDrawerError}
                          error={drawerError}
                          searchValue={triggerPendingTag}
                          onSearchChange={setTriggerPendingTag}
                        />
                        <small style={{ color: "var(--cg-muted)" }}>
                          You must select either Tag added or Tag removed and choose a tag. Fires when the tag changes manually or via another workflow.
                        </small>
                      </>
                    ) : triggerDraft.type === "customer_replied" ? (
                      <>
                        <label>
                          Reply to a specific workflow (optional)
                          <select
                            aria-label="Reply to a specific workflow"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.replied_to_workflow_id}
                            onChange={e => setTriggerDraft({ ...triggerDraft, replied_to_workflow_id: e.target.value })}
                          >
                            <option value="">Any workflow (no filter)</option>
                            {p.snapshot.workflows.map(w => (
                              <option key={w.id} value={w.id}>
                                {w.name} ({w.status})
                              </option>
                            ))}
                          </select>
                          <small style={{ color: "var(--cg-muted)" }}>Only fires if the contact is currently enrolled in or replied to this workflow.</small>
                          {(() => {
                            const selectedReplyWf = p.snapshot.workflows.find(
                              w => w.id === triggerDraft.replied_to_workflow_id,
                            );
                            if (selectedReplyWf && selectedReplyWf.status !== "published") {
                              return (
                                <small
                                  role="status"
                                  style={{
                                    display: "block",
                                    marginTop: 4,
                                    color: "#92400e",
                                    background: "rgba(217, 119, 6, 0.1)",
                                    padding: "5px 8px",
                                    borderRadius: 6,
                                  }}
                                >
                                  Note: &ldquo;{selectedReplyWf.name}&rdquo; is currently a draft. Select the published workflow if contacts are replying to live messages from it.
                                </small>
                              );
                            }
                            return null;
                          })()}
                        </label>
                        <label>
                          Reply intent
                          <select
                            aria-label="Reply intent"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.reply_intent}
                            onChange={e => setTriggerDraft({
                              ...triggerDraft,
                              reply_intent: e.target.value === "positive" || e.target.value === "negative" ? e.target.value : "any",
                            })}
                          >
                            <option value="any">Any reply</option>
                            <option value="positive">Positive intent</option>
                            <option value="negative">Negative intent</option>
                          </select>
                          <small style={{ color: "var(--cg-muted)" }}>Positive and negative keywords can also branch later with a Reply intent condition.</small>
                        </label>
                        <div style={{ display: "grid", gap: 6 }}>
                          <span style={{ fontSize: 12, fontWeight: 600 }}>
                            Contains keywords (case-insensitive, matches any)
                          </span>
                          {triggerDraft.contains_phrases.length > 0 && (
                            <div
                              data-testid="customer-replied-keyword-chips"
                              style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
                            >
                              {triggerDraft.contains_phrases.map(phrase => (
                                <span
                                  key={phrase.toLowerCase()}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 5,
                                    padding: "3px 8px",
                                    borderRadius: 999,
                                    fontSize: 12,
                                    fontWeight: 500,
                                    background: "var(--cg-surface-subtle, rgba(0,0,0,0.06))",
                                    border: "1px solid var(--cg-border)",
                                  }}
                                >
                                  <span>{phrase}</span>
                                  {!p.readOnly && (
                                    <button
                                      type="button"
                                      aria-label={`Remove keyword ${phrase}`}
                                      disabled={p.busy}
                                      onClick={() =>
                                        setTriggerDraft(prev =>
                                          prev
                                            ? {
                                                ...prev,
                                                contains_phrases: prev.contains_phrases.filter(
                                                  k => k.toLowerCase() !== phrase.toLowerCase(),
                                                ),
                                              }
                                            : prev,
                                        )
                                      }
                                      style={{
                                        border: "none",
                                        background: "transparent",
                                        padding: 0,
                                        cursor: "pointer",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        color: "var(--cg-muted)",
                                      }}
                                    >
                                      <X size={12} />
                                    </button>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                          <div style={{ display: "flex", gap: 6 }}>
                            <input
                              aria-label="Add keyword"
                              placeholder="Type a keyword (e.g. yes) and press Enter"
                              disabled={p.readOnly || p.busy}
                              value={triggerPendingPhrase}
                              style={{ flex: 1 }}
                              onChange={e => setTriggerPendingPhrase(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === "Enter" || e.key === ",") {
                                  e.preventDefault();
                                  const parts = triggerPendingPhrase
                                    .split(",")
                                    .map(s => s.trim())
                                    .filter(Boolean);
                                  if (parts.length > 0) {
                                    setTriggerDraft(prev => {
                                      if (!prev) return prev;
                                      const existing = new Set(
                                        prev.contains_phrases.map(k => k.toLowerCase()),
                                      );
                                      const added = parts.filter(k => {
                                        const lower = k.toLowerCase();
                                        if (existing.has(lower)) return false;
                                        existing.add(lower);
                                        return true;
                                      });
                                      return {
                                        ...prev,
                                        contains_phrases: [...prev.contains_phrases, ...added],
                                      };
                                    });
                                    setTriggerPendingPhrase("");
                                  }
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="cg-button"
                              disabled={p.readOnly || p.busy || !triggerPendingPhrase.trim()}
                              onClick={() => {
                                const parts = triggerPendingPhrase
                                  .split(",")
                                  .map(s => s.trim())
                                  .filter(Boolean);
                                if (parts.length > 0) {
                                  setTriggerDraft(prev => {
                                    if (!prev) return prev;
                                    const existing = new Set(
                                      prev.contains_phrases.map(k => k.toLowerCase()),
                                    );
                                    const added = parts.filter(k => {
                                      const lower = k.toLowerCase();
                                      if (existing.has(lower)) return false;
                                      existing.add(lower);
                                      return true;
                                    });
                                    return {
                                      ...prev,
                                      contains_phrases: [...prev.contains_phrases, ...added],
                                    };
                                  });
                                  setTriggerPendingPhrase("");
                                }
                              }}
                            >
                              + Add
                            </button>
                          </div>
                          <small style={{ color: "var(--cg-muted)" }}>
                            Fires if the inbound SMS matches any listed keyword regardless of capitalization. Leave empty to match any reply.
                          </small>
                        </div>
                        <label>
                          Positive keywords
                          <input
                            aria-label="Positive keywords"
                            placeholder="yes, book me, I'm in"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.positive_keywords}
                            onChange={e => setTriggerDraft({ ...triggerDraft, positive_keywords: e.target.value })}
                          />
                        </label>
                        <label>
                          Negative keywords
                          <input
                            aria-label="Negative keywords"
                            placeholder="no, not interested, stop"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.negative_keywords}
                            onChange={e => setTriggerDraft({ ...triggerDraft, negative_keywords: e.target.value })}
                          />
                        </label>
                        <WorkflowTagPicker
                          label="Contact has tags (all required)"
                          values={triggerDraft.contact_has_tags}
                          tags={tagOptions}
                          disabled={p.readOnly || p.busy}
                          placeholder="Search or type a new tag…"
                          onChange={nextTags => setTriggerDraft({ ...triggerDraft, contact_has_tags: nextTags })}
                          onCreateTag={p.onCreateTag}
                          onError={setDrawerError}
                          error={drawerError}
                          searchValue={triggerPendingTag}
                          onSearchChange={setTriggerPendingTag}
                        />
                        <small style={{ color: "var(--cg-muted)" }}>
                          Select existing tags for this location or type a new tag name to create it. Matching is case-insensitive.
                        </small>
                      </>
                    ) : (
                      <>
                        <label>
                          Filter by source
                          <input
                            value={triggerDraft.source}
                            disabled={p.readOnly || p.busy}
                            placeholder="All source values"
                            onChange={e => setTriggerDraft({ ...triggerDraft, source: e.target.value })}
                          />
                        </label>
                        <label>
                          Filter by program
                          <input
                            value={triggerDraft.program}
                            disabled={p.readOnly || p.busy}
                            placeholder="All program values"
                            onChange={e => setTriggerDraft({ ...triggerDraft, program: e.target.value })}
                          />
                        </label>
                        <label>
                          Filter by stage
                          <input
                            value={triggerDraft.stage}
                            disabled={p.readOnly || p.busy}
                            placeholder="All stage values"
                            onChange={e => setTriggerDraft({ ...triggerDraft, stage: e.target.value })}
                          />
                        </label>
                        <WorkflowTagPicker
                          label="Filter by tag"
                          values={triggerDraft.tag ? [triggerDraft.tag] : []}
                          maxTags={1}
                          tags={tagOptions}
                          disabled={p.readOnly || p.busy}
                          placeholder="Search or type a new tag…"
                          onChange={nextTags => setTriggerDraft({ ...triggerDraft, tag: nextTags[0] || "" })}
                          onCreateTag={p.onCreateTag}
                          onError={setDrawerError}
                          error={drawerError}
                        />
                        <small style={{ color: "var(--cg-muted)" }}>Leave blank to match any value. Filters apply before enrollment.</small>
                      </>
                    )}
                    {drawerError && (
                      <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--cg-danger, #f87171)" }}>
                        {drawerError}
                      </p>
                    )}
                  </div>
                  <div className="cg-wf-drawer-foot">
                    {!triggerDraft.isNew && workflowTriggers.length > 1 ? (
                      <button
                        type="button"
                        className="cg-button"
                        style={{ color: "var(--ui-danger-text, #f87171)" }}
                        disabled={p.busy || p.readOnly}
                        onClick={deleteTriggerDraft}
                      >
                        <Trash2 size={14} /> Delete
                      </button>
                    ) : <span />}
                    <div className="cg-actions">
                      <button type="button" className="cg-button" onClick={closeDrawer}>Cancel</button>
                      <button type="button" className="cg-button primary" disabled={p.readOnly || p.busy} onClick={() => void saveTriggerDrawer()}>
                        Save trigger
                      </button>
                    </div>
                  </div>
                </aside>
              )}

              {drawerMode === "step" && draftStep && (
                <aside className="cg-wf-drawer" aria-label="Action configuration">
                  <div className="cg-wf-drawer-head">
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                        {!draftStepIsNew && p.steps.length > 1 && (
                          <>
                            <button
                              type="button"
                              className="cg-button"
                              style={{ minHeight: 24, padding: "2px 6px" }}
                              disabled={currentStepIndex <= 0}
                              aria-label="Previous step"
                              onClick={() => currentStepIndex > 0 && openStepDrawer(p.steps[currentStepIndex - 1], false)}
                            >
                              <ChevronUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="cg-button"
                              style={{ minHeight: 24, padding: "2px 6px" }}
                              disabled={currentStepIndex < 0 || currentStepIndex >= p.steps.length - 1}
                              aria-label="Next step"
                              onClick={() => currentStepIndex >= 0 && currentStepIndex < p.steps.length - 1 && openStepDrawer(p.steps[currentStepIndex + 1], false)}
                            >
                              <ChevronDown size={13} />
                            </button>
                          </>
                        )}
                        <h3>{kinds.find(k => k.type === draftStep.type)?.label || draftStep.type}</h3>
                      </div>
                      <p>{kinds.find(k => k.type === draftStep.type)?.subtitle}</p>
                    </div>
                    <button type="button" className="cg-button" aria-label="Close action editor" onClick={cancelStepDrawer}>
                      <X size={15} />
                    </button>
                  </div>

                  <div className="cg-wf-drawer-body">
                    <label>
                      {draftStep.type === "email" ? "ACTION NAME *" : "ACTION NAME"}
                      <input
                        aria-label="Action name"
                        value={draftStep.label ?? ""}
                        placeholder={kinds.find(k => k.type === draftStep.type)?.label || draftStep.type}
                        disabled={p.readOnly || p.busy}
                        onChange={e => {
                          setDraftStep({ ...draftStep, label: e.target.value });
                          setDrawerError("");
                          if (emailFieldErrors.label) setEmailFieldErrors(prev => ({ ...prev, label: undefined }));
                        }}
                      />
                      {draftStep.type === "email" && emailFieldErrors.label && (
                        <p role="alert" style={{ margin: "4px 0 0", color: "var(--ui-danger-text, #f87171)", fontSize: 12 }}>
                          {emailFieldErrors.label}
                        </p>
                      )}
                    </label>

                    {draftStep.type === "wait" && (
                      <label>
                        Wait until
                        <select
                          aria-label="Wait mode"
                          value={draftStep.wait_mode === "appointment" ? "appointment" : "duration"}
                          disabled={p.readOnly || p.busy}
                          onChange={e => {
                            const appointment = e.target.value === "appointment";
                            setDraftStep({
                              ...draftStep,
                              wait_mode: appointment ? "appointment" : "duration",
                              appointment_offset: draftStep.appointment_offset ?? 1,
                              appointment_offset_unit: draftStep.appointment_offset_unit || "days",
                              appointment_offset_when: "before",
                              appointment_if_passed: draftStep.appointment_if_passed || "proceed",
                              minutes: draftStep.minutes && draftStep.minutes > 0 ? draftStep.minutes : 60,
                              label: appointment
                                ? (draftStep.label && draftStep.label !== "Wait" ? draftStep.label : "Wait until before appointment")
                                : (draftStep.label === "Wait until before appointment" ? "Wait" : draftStep.label),
                            });
                            setDrawerError("");
                          }}
                        >
                          <option value="duration">A fixed delay</option>
                          <option value="appointment">Wait until before appointment</option>
                        </select>
                      </label>
                    )}

                    {draftStep.type === "wait" && draftStep.wait_mode === "appointment" && (
                      <div style={{ display: "grid", gap: 10 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {APPOINTMENT_WAIT_PRESETS.map(preset => {
                            const selected =
                              (draftStep.appointment_offset ?? 1) === preset.offset &&
                              (draftStep.appointment_offset_unit || "days") === preset.unit &&
                              (draftStep.appointment_offset_when || "before") === "before";
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className={selected ? "cg-button primary" : "cg-button"}
                                aria-pressed={selected}
                                disabled={p.readOnly || p.busy}
                                onClick={() => {
                                  setDraftStep({
                                    ...draftStep,
                                    wait_mode: "appointment",
                                    appointment_offset: preset.offset,
                                    appointment_offset_unit: preset.unit,
                                    appointment_offset_when: "before",
                                    appointment_if_passed: draftStep.appointment_if_passed || "proceed",
                                  });
                                  setDrawerError("");
                                }}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                        <p style={{ margin: 0, fontSize: 12, color: "var(--cg-muted)" }}>
                          Wait until this offset before the appointment start, using the appointment calendar time zone
                          {p.state.location.timezone ? ` (${p.state.location.timezone})` : ""}.
                          If that time has already passed, the next action runs immediately.
                        </p>
                        <div className="cg-wait-row">
                          <label style={{ flex: 1 }}>
                            Offset
                            <input
                              aria-label="Appointment offset"
                              type="number"
                              min={0}
                              value={draftStep.appointment_offset ?? 1}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                const amount = Math.max(0, Math.round(Number(e.target.value)));
                                setDraftStep({ ...draftStep, appointment_offset: Number.isFinite(amount) ? amount : 0 });
                                setDrawerError("");
                              }}
                            />
                          </label>
                          <select
                            aria-label="Appointment offset unit"
                            value={draftStep.appointment_offset_unit || "days"}
                            disabled={p.readOnly || p.busy}
                            onChange={e => setDraftStep({
                              ...draftStep,
                              appointment_offset_unit: e.target.value === "minutes" || e.target.value === "days" ? e.target.value : "hours",
                            })}
                          >
                            <option value="minutes">Minutes</option>
                            <option value="hours">Hours</option>
                            <option value="days">Days</option>
                          </select>
                          <select
                            aria-label="Before or after the appointment"
                            value={draftStep.appointment_offset_when || "before"}
                            disabled={p.readOnly || p.busy}
                            onChange={e => setDraftStep({
                              ...draftStep,
                              appointment_offset_when: e.target.value === "after" ? "after" : "before",
                            })}
                          >
                            <option value="before">Before appointment</option>
                            <option value="after">After appointment</option>
                          </select>
                        </div>
                        <label className="cg-wf-toggle-row" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            aria-label="Continue when the appointment time has passed"
                            checked={(draftStep.appointment_if_passed || "proceed") === "proceed"}
                            disabled={p.readOnly || p.busy}
                            style={{ width: "auto", marginTop: 3 }}
                            onChange={e => setDraftStep({
                              ...draftStep,
                              appointment_if_passed: e.target.checked ? "proceed" : "skip",
                            })}
                          />
                          <div>
                            <strong>If that time has already passed</strong>
                            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                              {(draftStep.appointment_if_passed || "proceed") === "skip"
                                ? "Skip the rest of this path when the appointment time is already in the past."
                                : "Continue immediately when the appointment time is already in the past."}
                            </p>
                          </div>
                        </label>
                      </div>
                    )}

                    {["wait", "reply_or_timeout"].includes(draftStep.type) && draftStep.wait_mode !== "appointment" && (
                      <div className="cg-wait-row">
                        <label style={{ flex: 1 }}>
                          Wait duration
                          <input
                            aria-label="Wait amount"
                            type="number"
                            min={draftStep.type === "wait" && draftStep.advance_window?.enabled ? 0 : 1}
                            value={getWaitDisplay(draftStep.id, draftStep.minutes)}
                            disabled={p.readOnly || p.busy}
                            onChange={e => {
                              const unit = getWaitUnit(draftStep.id, draftStep.minutes);
                              setDraftWaitValue(draftStep, Number(e.target.value), unit);
                              setDrawerError("");
                            }}
                          />
                        </label>
                        <select
                          aria-label="Wait unit"
                          value={getWaitUnit(draftStep.id, draftStep.minutes)}
                          disabled={p.readOnly || p.busy}
                          onChange={e => {
                            const unit = e.target.value as "minutes" | "hours" | "days";
                            setWaitUnits(u => ({ ...u, [draftStep.id]: unit }));
                            setDraftWaitValue(draftStep, getWaitDisplay(draftStep.id, draftStep.minutes), unit);
                          }}
                        >
                          <option value="minutes">Minutes</option>
                          <option value="hours">Hours</option>
                          <option value="days">Days</option>
                        </select>
                      </div>
                    )}

                    {draftStep.type === "wait" && (() => {
                      const adv = normalizeAdvanceWindow(draftStep.advance_window);
                      return (
                        <div style={{ display: "grid", gap: 10, padding: "10px 12px", borderRadius: 8, border: "1px solid var(--cg-border)", background: "var(--cg-surface-subtle, rgba(0,0,0,0.02))" }}>
                          <label className="cg-wf-toggle-row" style={{ margin: 0 }}>
                            <input
                              type="checkbox"
                              aria-label="Enable Advance window"
                              checked={adv.enabled}
                              disabled={p.readOnly || p.busy}
                              style={{ width: "auto", marginTop: 3 }}
                              onChange={e => updateDraftAdvanceWindow(draftStep, { enabled: e.target.checked })}
                            />
                            <div>
                              <strong>Advance window</strong>
                              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                                Only resume this wait during selected days and hours ({p.state.location.timezone}).
                              </p>
                            </div>
                          </label>

                          {adv.enabled && (
                            <div style={{ display: "grid", gap: 10, paddingLeft: 24 }}>
                              <div>
                                <span style={{ display: "block", fontSize: 12, marginBottom: 6, color: "var(--cg-muted)" }}>
                                  Resume days
                                </span>
                                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                                  {WEEKDAY_LABELS.map(({ day, short, label }) => {
                                    const activeDay = adv.days.includes(day);
                                    return (
                                      <label
                                        key={day}
                                        style={{ display: "flex", alignItems: "center", gap: 5, cursor: p.readOnly || p.busy ? "default" : "pointer", fontSize: 13 }}
                                      >
                                        <input
                                          type="checkbox"
                                          aria-label={`Advance window ${label}`}
                                          checked={activeDay}
                                          disabled={p.readOnly || p.busy}
                                          style={{ width: "auto" }}
                                          onChange={() => {
                                            const nextDays = activeDay
                                              ? adv.days.filter(d => d !== day)
                                              : [...adv.days, day].sort((a, b) => a - b);
                                            updateDraftAdvanceWindow(draftStep, { days: nextDays });
                                          }}
                                        />
                                        <span>{short}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>

                              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                                <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--cg-muted)", flex: 1, minWidth: 120 }}>
                                  Start time
                                  <input
                                    type="time"
                                    aria-label="Advance window start time"
                                    value={adv.start_time}
                                    disabled={p.readOnly || p.busy}
                                    onChange={e => updateDraftAdvanceWindow(draftStep, { start_time: e.target.value })}
                                  />
                                </label>
                                <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--cg-muted)", flex: 1, minWidth: 120 }}>
                                  End time
                                  <input
                                    type="time"
                                    aria-label="Advance window end time"
                                    value={adv.end_time}
                                    disabled={p.readOnly || p.busy}
                                    onChange={e => updateDraftAdvanceWindow(draftStep, { end_time: e.target.value })}
                                  />
                                </label>
                              </div>

                              <small style={{ fontSize: 12, color: "var(--cg-muted)" }}>
                                Location timezone: {p.state.location.timezone}.
                                {draftStep.minutes === 0 ? " A 0-minute wait resumes immediately at the next eligible window." : ""}
                              </small>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {draftStep.type === "email" && (() => {
                      const quickFieldTokens = [
                        { label: "Contact First Name", token: "{{contact.first_name}}" },
                        { label: "Contact Full Name", token: "{{contact.name}}" },
                        { label: "Contact Email", token: "{{contact.email}}" },
                        { label: "Location Name", token: "{{location.name}}" },
                      ];
                      const appendFieldToken = (
                        field: "from_name" | "from_email" | "subject" | "preheader",
                        token: string,
                      ) => {
                        setDraftStep({ ...draftStep, [field]: `${draftStep[field] || ""}${token}` });
                        setEmailTokenField(null);
                        setDrawerError("");
                      };
                      const renderTokenBtn = (field: "from_name" | "from_email" | "subject" | "preheader") => (
                        <div style={{ position: "relative" }}>
                          <button
                            type="button"
                            className="cg-button"
                            aria-label={`Insert merge token into ${field.replace("_", " ")}`}
                            title="Insert merge token"
                            disabled={p.readOnly || p.busy}
                            style={{ minHeight: 34, padding: "4px 8px" }}
                            onClick={() => setEmailTokenField(prev => (prev === field ? null : field))}
                          >
                            <Tag size={13} />
                          </button>
                          {emailTokenField === field && (
                            <div
                              style={{
                                position: "absolute",
                                right: 0,
                                top: "100%",
                                marginTop: 4,
                                zIndex: 30,
                                minWidth: 195,
                                padding: 6,
                                borderRadius: 8,
                                border: "1px solid var(--cg-border)",
                                background: "var(--cg-bg, #141414)",
                                boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
                                display: "grid",
                                gap: 4,
                              }}
                            >
                              {quickFieldTokens.map(item => (
                                <button
                                  key={item.token}
                                  type="button"
                                  className="cg-button"
                                  style={{ justifyContent: "flex-start", fontSize: 12, padding: "4px 8px" }}
                                  onClick={() => appendFieldToken(field, item.token)}
                                >
                                  {item.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );

                      return (
                        <div style={{ display: "grid", gap: 12 }}>
                          {/* 1. Sender fields */}
                          <label>
                            FROM NAME
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <input
                                aria-label="From Name"
                                placeholder="From name"
                                value={draftStep.from_name ?? ""}
                                disabled={p.readOnly || p.busy}
                                style={{ flex: 1 }}
                                onChange={e => setDraftStep({ ...draftStep, from_name: e.target.value })}
                              />
                              {renderTokenBtn("from_name")}
                            </div>
                          </label>

                          <label>
                            FROM EMAIL
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <input
                                aria-label="From Email"
                                list="cg-connected-mailboxes"
                                placeholder="From email"
                                value={draftStep.from_email ?? ""}
                                disabled={p.readOnly || p.busy}
                                style={{ flex: 1 }}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, from_email: e.target.value });
                                  if (emailFieldErrors.from_email) setEmailFieldErrors(prev => ({ ...prev, from_email: undefined }));
                                }}
                              />
                              {renderTokenBtn("from_email")}
                            </div>
                            <datalist id="cg-connected-mailboxes">
                              {connectedMailboxEmails.map(addr => (
                                <option key={addr} value={addr} />
                              ))}
                            </datalist>
                            {emailFieldErrors.from_email && (
                              <p role="alert" style={{ margin: "4px 0 0", color: "var(--ui-danger-text, #f87171)", fontSize: 12 }}>
                                {emailFieldErrors.from_email}
                              </p>
                            )}
                            <small style={{ color: "var(--cg-muted)" }}>
                              If &lsquo;From Name&rsquo; and &lsquo;From Email&rsquo; fields are empty then Email will be sent using Default Values.
                            </small>
                          </label>

                          <div style={{ display: "flex", gap: 8 }}>
                            <button
                              type="button"
                              className={`cg-button${emailShowCc ? " primary" : ""}`}
                              disabled={p.readOnly || p.busy}
                              style={{ minHeight: 28, padding: "2px 10px", fontSize: 12 }}
                              onClick={() => setEmailShowCc(v => !v)}
                            >
                              Cc
                            </button>
                            <button
                              type="button"
                              className={`cg-button${emailShowBcc ? " primary" : ""}`}
                              disabled={p.readOnly || p.busy}
                              style={{ minHeight: 28, padding: "2px 10px", fontSize: 12 }}
                              onClick={() => setEmailShowBcc(v => !v)}
                            >
                              Bcc
                            </button>
                          </div>

                          {emailShowCc && (
                            <label>
                              CC
                              <input
                                aria-label="Cc"
                                placeholder="cc1@example.com, cc2@example.com"
                                value={draftStep.cc ?? ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, cc: e.target.value });
                                  if (emailFieldErrors.cc) setEmailFieldErrors(prev => ({ ...prev, cc: undefined }));
                                }}
                              />
                              {emailFieldErrors.cc && (
                                <p role="alert" style={{ margin: "4px 0 0", color: "var(--ui-danger-text, #f87171)", fontSize: 12 }}>
                                  {emailFieldErrors.cc}
                                </p>
                              )}
                            </label>
                          )}

                          {emailShowBcc && (
                            <label>
                              BCC
                              <input
                                aria-label="Bcc"
                                placeholder="bcc@example.com"
                                value={draftStep.bcc ?? ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, bcc: e.target.value });
                                  if (emailFieldErrors.bcc) setEmailFieldErrors(prev => ({ ...prev, bcc: undefined }));
                                }}
                              />
                              {emailFieldErrors.bcc && (
                                <p role="alert" style={{ margin: "4px 0 0", color: "var(--ui-danger-text, #f87171)", fontSize: 12 }}>
                                  {emailFieldErrors.bcc}
                                </p>
                              )}
                            </label>
                          )}

                          {/* 2. Content fields */}
                          <label>
                            SUBJECT *
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <input
                                aria-label="Email subject"
                                placeholder="Quick update from {{location.name}}"
                                value={draftStep.subject ?? ""}
                                disabled={p.readOnly || p.busy}
                                style={{ flex: 1 }}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, subject: e.target.value });
                                  setDrawerError("");
                                  if (emailFieldErrors.subject) setEmailFieldErrors(prev => ({ ...prev, subject: undefined }));
                                }}
                              />
                              {renderTokenBtn("subject")}
                            </div>
                            {emailFieldErrors.subject && (
                              <p role="alert" style={{ margin: "4px 0 0", color: "var(--ui-danger-text, #f87171)", fontSize: 12 }}>
                                {emailFieldErrors.subject}
                              </p>
                            )}
                          </label>

                          <label>
                            PRE-HEADER (PREVIEW TEXT)
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <input
                                aria-label="Pre-header preview text"
                                placeholder="(Optional)"
                                value={draftStep.preheader ?? ""}
                                disabled={p.readOnly || p.busy}
                                style={{ flex: 1 }}
                                onChange={e => setDraftStep({ ...draftStep, preheader: e.target.value })}
                              />
                              {renderTokenBtn("preheader")}
                            </div>
                            <small style={{ color: "var(--cg-muted)" }}>
                              This will be used as the preview text that displays in some email clients.
                            </small>
                          </label>

                          {/* Create email choice: Quick compose vs Saved template */}
                          <div style={{ display: "grid", gap: 6 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", color: "var(--cg-muted)" }}>
                              CREATE EMAIL
                            </span>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                              <button
                                type="button"
                                className={`cg-button${(draftStep.email_mode || "quick_compose") === "quick_compose" ? " primary" : ""}`}
                                disabled={p.readOnly || p.busy}
                                onClick={() => setDraftStep({ ...draftStep, email_mode: "quick_compose" })}
                              >
                                Quick compose
                              </button>
                              <button
                                type="button"
                                className={`cg-button${draftStep.email_mode === "template" ? " primary" : ""}`}
                                disabled={p.readOnly || p.busy}
                                onClick={() => setDraftStep({ ...draftStep, email_mode: "template" })}
                              >
                                From template
                              </button>
                            </div>
                            {draftStep.email_mode === "template" && (
                              <label>
                                SAVED TEMPLATE
                                <select
                                  aria-label="Email template"
                                  value={draftStep.template_id || ""}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => {
                                    const chosenId = e.target.value;
                                    const tpl = emailTemplates.find(t => t.id === chosenId);
                                    if (tpl) {
                                      const nextHtml = plainTextToHtml(tpl.wording);
                                      setDraftStep({
                                        ...draftStep,
                                        template_id: tpl.id,
                                        subject: draftStep.subject?.trim() ? draftStep.subject : tpl.subject,
                                        body_html: nextHtml,
                                        text: htmlToPlainText(nextHtml),
                                      });
                                      setEmailFieldErrors(prev => ({ ...prev, body: undefined, subject: undefined }));
                                    } else {
                                      setDraftStep({ ...draftStep, template_id: undefined });
                                    }
                                  }}
                                >
                                  <option value="">
                                    {emailTemplates.length ? "Select a saved template…" : "No saved templates in this location yet"}
                                  </option>
                                  {emailTemplates.map(tpl => (
                                    <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
                                  ))}
                                </select>
                              </label>
                            )}
                          </div>

                          {/* 3. Rich-text editor */}
                          <div style={{ display: "grid", gap: 6 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", color: "var(--cg-muted)" }}>
                              EMAIL BODY *
                            </span>
                            <WorkflowEmailEditor
                              html={draftStep.body_html ?? plainTextToHtml(draftStep.text || "")}
                              disabled={p.readOnly || p.busy}
                              locationId={effectiveLocationId}
                              locationName={p.state.location.name}
                              preview={Boolean(p.preview)}
                              currentSubject={draftStep.subject}
                              error={emailFieldErrors.body}
                              onOpenCustomMerge={() => setMergePickerOpen(prev => !prev)}
                              onChange={nextHtml => {
                                setDraftStep(prev =>
                                  prev ? { ...prev, body_html: nextHtml, text: htmlToPlainText(nextHtml) } : prev,
                                );
                                setDrawerError("");
                                if (emailFieldErrors.body) setEmailFieldErrors(prev => ({ ...prev, body: undefined }));
                              }}
                              onAiDraft={draft => {
                                setDraftStep(prev =>
                                  prev
                                    ? {
                                        ...prev,
                                        ...(draft.subject ? { subject: draft.subject } : {}),
                                        ...(draft.preheader ? { preheader: draft.preheader } : {}),
                                        body_html: draft.body_html,
                                        text: htmlToPlainText(draft.body_html),
                                      }
                                    : prev,
                                );
                                setEmailFieldErrors({});
                              }}
                            />
                          </div>

                          {/* 4. Additional settings (collapsible) */}
                          <div style={{ border: "1px solid var(--cg-border)", borderRadius: 8, overflow: "hidden" }}>
                            <button
                              type="button"
                              aria-expanded={emailAdditionalOpen}
                              onClick={() => setEmailAdditionalOpen(v => !v)}
                              style={{
                                width: "100%",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "10px 12px",
                                background: "transparent",
                                border: "none",
                                color: "inherit",
                                cursor: "pointer",
                                fontWeight: 600,
                                fontSize: 13,
                              }}
                            >
                              <span>Additional settings</span>
                              <ChevronDown
                                size={15}
                                style={{ transform: emailAdditionalOpen ? "rotate(180deg)" : "none", transition: "transform 150ms" }}
                              />
                            </button>
                            {emailAdditionalOpen && (
                              <div style={{ padding: "0 12px 12px", display: "grid", gap: 12, borderTop: "1px solid var(--cg-border)" }}>
                                <label className="cg-wf-toggle-row" style={{ margin: "10px 0 0" }}>
                                  <input
                                    type="checkbox"
                                    aria-label="Track clicks"
                                    checked={draftStep.track_clicks ?? true}
                                    disabled={p.readOnly || p.busy}
                                    style={{ width: "auto", marginTop: 3 }}
                                    onChange={e => setDraftStep({ ...draftStep, track_clicks: e.target.checked })}
                                  />
                                  <div>
                                    <strong>Track clicks</strong>
                                    <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                                      Discover which links were clicked, how many times each link was clicked, and who clicked.
                                    </p>
                                  </div>
                                </label>

                                <label className="cg-wf-toggle-row" style={{ margin: 0 }}>
                                  <input
                                    type="checkbox"
                                    aria-label="UTM tracking"
                                    checked={Boolean(draftStep.utm_tracking)}
                                    disabled={p.readOnly || p.busy}
                                    style={{ width: "auto", marginTop: 3 }}
                                    onChange={e => setDraftStep({ ...draftStep, utm_tracking: e.target.checked })}
                                  />
                                  <div>
                                    <strong>UTM tracking</strong>
                                    <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                                      Automatically append default UTM parameters to every link in this email.
                                    </p>
                                  </div>
                                </label>

                                <label className="cg-wf-toggle-row" style={{ margin: 0 }}>
                                  <input
                                    type="checkbox"
                                    aria-label="Add tags on email interaction"
                                    checked={Boolean(draftStep.interaction_tags?.enabled)}
                                    disabled={p.readOnly || p.busy}
                                    style={{ width: "auto", marginTop: 3 }}
                                    onChange={e => {
                                      const enabled = e.target.checked;
                                      setDraftStep({
                                        ...draftStep,
                                        interaction_tags: {
                                          enabled,
                                          on_open: draftStep.interaction_tags?.on_open || [],
                                          on_click: draftStep.interaction_tags?.on_click || [],
                                        },
                                      });
                                      if (!enabled) setEmailFieldErrors(prev => ({ ...prev, interaction_tags: undefined }));
                                    }}
                                  />
                                  <div>
                                    <strong>Add tags</strong>
                                    <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                                      Automatically add tags to contacts when they open this email or click a link.
                                    </p>
                                  </div>
                                </label>

                                {draftStep.interaction_tags?.enabled && (
                                  <div style={{ display: "grid", gap: 10, paddingLeft: 24 }}>
                                    <WorkflowTagPicker
                                      label="ADD TAGS ON OPEN"
                                      values={draftStep.interaction_tags.on_open || []}
                                      tags={tagOptions}
                                      disabled={p.readOnly || p.busy}
                                      placeholder="Search or create a tag…"
                                      onChange={nextTags => {
                                        setDraftStep({
                                          ...draftStep,
                                          interaction_tags: {
                                            enabled: true,
                                            on_open: nextTags,
                                            on_click: draftStep.interaction_tags?.on_click || [],
                                          },
                                        });
                                        setEmailFieldErrors(prev => ({ ...prev, interaction_tags: undefined }));
                                      }}
                                      onCreateTag={p.onCreateTag}
                                      onError={msg => setEmailFieldErrors(prev => ({ ...prev, interaction_tags: msg || undefined }))}
                                      searchValue={emailOpenPendingTag}
                                      onSearchChange={setEmailOpenPendingTag}
                                    />
                                    <WorkflowTagPicker
                                      label="ADD TAGS ON CLICK"
                                      values={draftStep.interaction_tags.on_click || []}
                                      tags={tagOptions}
                                      disabled={p.readOnly || p.busy}
                                      placeholder="Search or create a tag…"
                                      onChange={nextTags => {
                                        setDraftStep({
                                          ...draftStep,
                                          interaction_tags: {
                                            enabled: true,
                                            on_open: draftStep.interaction_tags?.on_open || [],
                                            on_click: nextTags,
                                          },
                                        });
                                        setEmailFieldErrors(prev => ({ ...prev, interaction_tags: undefined }));
                                      }}
                                      onCreateTag={p.onCreateTag}
                                      onError={msg => setEmailFieldErrors(prev => ({ ...prev, interaction_tags: msg || undefined }))}
                                      error={emailFieldErrors.interaction_tags}
                                      searchValue={emailClickPendingTag}
                                      onSearchChange={setEmailClickPendingTag}
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* 5. Test email */}
                          <div style={{ display: "grid", gap: 6, paddingTop: 4, borderTop: "1px solid var(--cg-border)" }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", color: "var(--cg-muted)" }}>
                              TEST EMAILS *
                            </span>
                            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                              <input
                                type="text"
                                aria-label="Test Emails"
                                placeholder="name@example.com, second@example.com"
                                value={testEmailsInput}
                                disabled={p.busy || testEmailSending}
                                style={{ flex: 1 }}
                                onChange={e => {
                                  setTestEmailsInput(e.target.value);
                                  setTestEmailResult(null);
                                }}
                              />
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.busy || testEmailSending || !testEmailsInput.trim()}
                                onClick={() => void handleSendTestEmail()}
                              >
                                {testEmailSending ? "Sending…" : "Send test mail"}
                              </button>
                            </div>
                            {testEmailResult && (
                              <p
                                role="status"
                                style={{
                                  margin: 0,
                                  padding: "6px 10px",
                                  borderRadius: 6,
                                  fontSize: 12,
                                  background: testEmailResult.ok ? "rgba(22, 163, 74, 0.1)" : "rgba(185, 28, 28, 0.1)",
                                  color: testEmailResult.ok ? "var(--cg-success, #15803d)" : "var(--ui-danger-text, #f87171)",
                                }}
                              >
                                {testEmailResult.message}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {["task", "draft", "sms"].includes(draftStep.type) && (
                      <label>
                        {draftStep.type === "task" ? "TASK INSTRUCTIONS" : "MESSAGE WORDING"}
                        <textarea
                          ref={draftStep.type === "sms" ? smsWordingRef : undefined}
                          aria-label="Step wording"
                          placeholder={draftStep.type === "task" ? "Describe the task for staff…" : "Type the message to send…"}
                          value={draftStep.text ?? ""}
                          disabled={p.readOnly || p.busy}
                          onChange={e => { setDraftStep({ ...draftStep, text: e.target.value }); setDrawerError(""); }}
                        />
                      </label>
                    )}

                    {(draftStep.type === "sms" || draftStep.type === "email") && !p.readOnly && (
                      <div>
                        <button
                          type="button"
                          className="cg-button"
                          disabled={p.busy}
                          onClick={() => setMergePickerOpen(prev => !prev)}
                        >
                          {mergePickerOpen ? "Hide merge tokens" : "Insert custom value / merge token"}
                        </button>
                        {mergePickerOpen && (
                          <div style={{ marginTop: 8 }}>
                            <CRMCustomMerge
                              locationId={effectiveLocationId}
                              preview={Boolean(p.preview)}
                              text={draftStep.type === "email" ? (draftStep.body_html ?? draftStep.text ?? "") : (draftStep.text ?? "")}
                              onInsertToken={draftStep.type === "sms" ? insertSmsToken : undefined}
                              onChange={nextText => {
                                if (draftStep.type === "email") {
                                  setDraftStep({ ...draftStep, body_html: nextText, text: htmlToPlainText(nextText) });
                                  setEmailFieldErrors(prev => ({ ...prev, body: undefined }));
                                } else {
                                  setDraftStep({ ...draftStep, text: nextText });
                                }
                                setDrawerError("");
                              }}
                              contactOptions={mergeContactOptions}
                              opportunityOptions={mergeOpportunityOptions}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {draftStep.type === "sms" && (
                      <div style={{ display: "grid", gap: 12, paddingTop: 4 }}>
                        <WorkflowSmsLivePreview
                          locationId={effectiveLocationId}
                          locationName={p.state.location?.name || "Location"}
                          preview={Boolean(p.preview)}
                          text={draftStep.text ?? ""}
                        />
                        <div style={{ display: "grid", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <input
                              ref={smsFileInputRef}
                              type="file"
                              aria-label="Upload SMS attachment"
                              accept={SMS_ATTACHMENT_ACCEPT}
                              multiple
                              hidden
                              disabled={p.readOnly || p.busy || smsUploading}
                              onChange={e => void handleSmsAttachmentUpload(e.target.files)}
                            />
                            <button
                              type="button"
                              className="cg-button primary"
                              disabled={
                                p.readOnly ||
                                p.busy ||
                                smsUploading ||
                                (draftStep.attachments?.length ?? 0) >= MAX_SMS_ATTACHMENTS
                              }
                              onClick={() => smsFileInputRef.current?.click()}
                              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                            >
                              <Upload size={14} />
                              <span>{smsUploading ? "Uploading…" : "Add attachments"}</span>
                            </button>
                            <small style={{ fontSize: 12, color: "var(--cg-muted)" }}>
                              JPG, PNG, GIF, or short video (max 5 MB)
                            </small>
                          </div>

                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <input
                              type="url"
                              aria-label="Add files through URL"
                              placeholder="Add files through URL"
                              value={smsAttachmentUrlInput}
                              disabled={
                                p.readOnly ||
                                p.busy ||
                                (draftStep.attachments?.length ?? 0) >= MAX_SMS_ATTACHMENTS
                              }
                              style={{ flex: 1 }}
                              onChange={e => {
                                setSmsAttachmentUrlInput(e.target.value);
                                setSmsAttachmentError("");
                              }}
                              onKeyDown={e => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleAddSmsAttachmentUrl();
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="cg-button"
                              disabled={
                                p.readOnly ||
                                p.busy ||
                                !smsAttachmentUrlInput.trim() ||
                                (draftStep.attachments?.length ?? 0) >= MAX_SMS_ATTACHMENTS
                              }
                              onClick={handleAddSmsAttachmentUrl}
                            >
                              + Add
                            </button>
                          </div>

                          {smsAttachmentError && (
                            <p style={{ margin: 0, fontSize: 12, color: "var(--cg-danger, #b91c1c)" }}>
                              {smsAttachmentError}
                            </p>
                          )}

                          {Array.isArray(draftStep.attachments) && draftStep.attachments.length > 0 && (
                            <div style={{ display: "grid", gap: 6 }}>
                              {draftStep.attachments.map(att => {
                                const displayName = attachmentDisplayName(att);
                                const sizeLabel = formatAttachmentSize(att.size);
                                const isImg = isImageAttachment(att);
                                const isVid = isVideoAttachment(att);
                                return (
                                  <div
                                    key={att.url}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 8,
                                      padding: "6px 8px",
                                      borderRadius: 6,
                                      border: "1px solid var(--cg-border)",
                                      background: "var(--cg-surface-subtle, rgba(0,0,0,0.02))",
                                    }}
                                  >
                                    {isImg ? (
                                      <img
                                        src={att.url}
                                        alt={displayName}
                                        style={{
                                          width: 32,
                                          height: 32,
                                          objectFit: "cover",
                                          borderRadius: 4,
                                          flexShrink: 0,
                                        }}
                                      />
                                    ) : (
                                      <span
                                        style={{
                                          width: 32,
                                          height: 32,
                                          borderRadius: 4,
                                          display: "inline-flex",
                                          alignItems: "center",
                                          justifyContent: "center",
                                          background: "rgba(0,0,0,0.06)",
                                          flexShrink: 0,
                                        }}
                                      >
                                        {isVid ? <Film size={15} /> : <Paperclip size={15} />}
                                      </span>
                                    )}
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                      <a
                                        href={att.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{
                                          display: "block",
                                          fontSize: 12,
                                          fontWeight: 600,
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          whiteSpace: "nowrap",
                                          color: "inherit",
                                          textDecoration: "none",
                                        }}
                                        title={att.url}
                                      >
                                        {displayName}
                                      </a>
                                      <span style={{ fontSize: 12, color: "var(--cg-muted)" }}>
                                        {isVid ? "Video" : isImg ? "Image" : "Attachment"}
                                        {sizeLabel ? ` · ${sizeLabel}` : ""}
                                      </span>
                                    </div>
                                    {!p.readOnly && (
                                      <button
                                        type="button"
                                        className="cg-button"
                                        aria-label={`Remove ${displayName}`}
                                        disabled={p.busy}
                                        onClick={() => handleRemoveSmsAttachment(att.url)}
                                        style={{ padding: "4px 6px", flexShrink: 0 }}
                                      >
                                        <X size={13} />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gap: 8,
                            paddingTop: 10,
                            borderTop: "1px solid var(--cg-border)",
                          }}
                        >
                          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                            TEST PHONE NUMBER
                          </span>
                          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                            <select
                              aria-label="Test phone country code"
                              value={testSmsCountryCode}
                              disabled={p.busy || testSmsSending}
                              onChange={e => {
                                setTestSmsCountryCode(e.target.value);
                                setTestSmsResult(null);
                              }}
                              style={{ width: "auto", minWidth: 108 }}
                            >
                              {TEST_SMS_COUNTRY_CODES.map(opt => (
                                <option key={opt.code} value={opt.code}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="tel"
                              aria-label="Test phone number"
                              placeholder="(201) 555-0123"
                              value={testSmsPhone}
                              disabled={p.busy || testSmsSending}
                              style={{ flex: 1, minWidth: 130 }}
                              onChange={e => {
                                setTestSmsPhone(e.target.value);
                                setTestSmsResult(null);
                              }}
                            />
                            <button
                              type="button"
                              className="cg-button"
                              disabled={p.busy || testSmsSending || !String(draftStep.text || "").trim()}
                              onClick={() => void handleSendTestSms()}
                            >
                              {testSmsSending ? "Sending…" : "Send test SMS"}
                            </button>
                          </div>
                          {testSmsResult && (
                            <p
                              role="status"
                              style={{
                                margin: 0,
                                padding: "6px 10px",
                                borderRadius: 6,
                                fontSize: 12,
                                background: testSmsResult.ok
                                  ? "rgba(22, 163, 74, 0.1)"
                                  : "rgba(185, 28, 28, 0.1)",
                                color: testSmsResult.ok
                                  ? "var(--cg-success, #15803d)"
                                  : "var(--cg-danger, #b91c1c)",
                              }}
                            >
                              {testSmsResult.message}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {draftStep.type === "upsert_opportunity" && (() => {
                      const stagesForSelected = getStagesForPipeline(pipelineStages, draftStep.pipeline_id);
                      const allowPrev = draftStep.allow_move_previous_stage !== false;
                      const allowDup = Boolean(draftStep.allow_duplicate_opportunities);
                      return (
                        <>
                          <label>
                            IN PIPELINE
                            <select
                              aria-label="In pipeline"
                              value={draftStep.pipeline_id || ""}
                              disabled={p.readOnly || p.busy || pipelinesLoading}
                              onChange={e => {
                                const nextPipeId = e.target.value;
                                const nextStages = getStagesForPipeline(pipelineStages, nextPipeId);
                                setDraftStep({
                                  ...draftStep,
                                  pipeline_id: nextPipeId,
                                  stage_id: nextStages[0]?.id || "",
                                });
                                setDrawerError("");
                              }}
                            >
                              <option value="">
                                {pipelinesLoading ? "Loading pipelines…" : activePipelines.length ? "Select a pipeline" : "No pipelines configured"}
                              </option>
                              {activePipelines.map(pl => (
                                <option key={pl.id} value={pl.id}>
                                  {pl.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            IN PIPELINE STAGE
                            <select
                              aria-label="In pipeline stage"
                              value={draftStep.stage_id || ""}
                              disabled={p.readOnly || p.busy || !draftStep.pipeline_id || stagesForSelected.length === 0}
                              onChange={e => {
                                setDraftStep({ ...draftStep, stage_id: e.target.value });
                                setDrawerError("");
                              }}
                            >
                              <option value="">
                                {!draftStep.pipeline_id
                                  ? "Select a pipeline first"
                                  : stagesForSelected.length
                                    ? "Select a stage"
                                    : "No stages in this pipeline"}
                              </option>
                              {stagesForSelected.map(st => (
                                <option key={st.id} value={st.id}>
                                  {st.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            OPPORTUNITY NAME
                            <input
                              aria-label="Opportunity name"
                              placeholder="e.g. {{contact.name}} — Membership (optional)"
                              maxLength={160}
                              value={draftStep.opportunity_name || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, opportunity_name: e.target.value });
                                setDrawerError("");
                              }}
                            />
                            <small style={{ color: "var(--cg-muted)", fontWeight: 400 }}>
                              Leave blank to use the contact&apos;s name on create (or keep existing name on update).
                            </small>
                          </label>
                          <label>
                            OPPORTUNITY SOURCE
                            <input
                              aria-label="Opportunity source"
                              placeholder="e.g. Facebook Ad, Website, Referral"
                              maxLength={120}
                              value={draftStep.opportunity_source || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, opportunity_source: e.target.value });
                                setDrawerError("");
                              }}
                            />
                            <small style={{ color: "var(--cg-muted)", fontWeight: 400 }}>
                              If the source is empty, it remains unchanged on update or uses the contact&apos;s source on create.
                            </small>
                          </label>
                          <label>
                            OPPORTUNITY VALUE
                            <input
                              aria-label="Opportunity value"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="e.g. 250.00"
                              value={draftStep.opportunity_value ?? ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                const raw = e.target.value;
                                setDraftStep({
                                  ...draftStep,
                                  opportunity_value: raw === "" ? null : raw,
                                });
                                setDrawerError("");
                              }}
                            />
                          </label>
                          <label>
                            STATUS
                            <select
                              aria-label="Opportunity status"
                              value={draftStep.status || "Open"}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, status: e.target.value });
                                setDrawerError("");
                              }}
                            >
                              {OPPORTUNITY_STATUSES.map(st => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label
                            className="cg-wf-toggle-row"
                            style={{ display: "flex", alignItems: "center", gap: 10, cursor: p.readOnly || p.busy ? "not-allowed" : "pointer" }}
                          >
                            <input
                              type="checkbox"
                              checked={allowPrev}
                              disabled={p.readOnly || p.busy}
                              style={{ width: "auto" }}
                              onChange={e => setDraftStep({ ...draftStep, allow_move_previous_stage: e.target.checked })}
                            />
                            <span>ALLOW OPPORTUNITY TO MOVE TO ANY PREVIOUS STAGE IN PIPELINE</span>
                          </label>
                          <label
                            className="cg-wf-toggle-row"
                            style={{ display: "flex", alignItems: "center", gap: 10, cursor: p.readOnly || p.busy ? "not-allowed" : "pointer" }}
                          >
                            <input
                              type="checkbox"
                              checked={allowDup}
                              disabled={p.readOnly || p.busy}
                              style={{ width: "auto" }}
                              onChange={e => setDraftStep({ ...draftStep, allow_duplicate_opportunities: e.target.checked })}
                            />
                            <span>ALLOW DUPLICATE OPPORTUNITIES</span>
                          </label>
                        </>
                      );
                    })()}

                    {draftStep.type === "find_opportunity" && (() => {
                      const stagesForFilter = getStagesForPipeline(pipelineStages, draftStep.pipeline_id);
                      return (
                        <>
                          <label>
                            IN PIPELINE (OPTIONAL)
                            <select
                              aria-label="Find opportunity pipeline filter"
                              value={draftStep.pipeline_id || ""}
                              disabled={p.readOnly || p.busy || pipelinesLoading}
                              onChange={e => {
                                const nextPipeId = e.target.value || undefined;
                                setDraftStep({
                                  ...draftStep,
                                  pipeline_id: nextPipeId,
                                  stage_id: undefined,
                                });
                                setDrawerError("");
                              }}
                            >
                              <option value="">{pipelinesLoading ? "Loading pipelines…" : "Any pipeline"}</option>
                              {activePipelines.map(pl => (
                                <option key={pl.id} value={pl.id}>
                                  {pl.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            IN PIPELINE STAGE (OPTIONAL)
                            <select
                              aria-label="Find opportunity stage filter"
                              value={draftStep.stage_id || ""}
                              disabled={p.readOnly || p.busy || !draftStep.pipeline_id || stagesForFilter.length === 0}
                              onChange={e => {
                                setDraftStep({ ...draftStep, stage_id: e.target.value || undefined });
                                setDrawerError("");
                              }}
                            >
                              <option value="">
                                {!draftStep.pipeline_id ? "Select a pipeline first (any stage)" : "Any stage"}
                              </option>
                              {stagesForFilter.map(st => (
                                <option key={st.id} value={st.id}>
                                  {st.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            OPPORTUNITY NAME (OPTIONAL)
                            <input
                              aria-label="Find opportunity name filter"
                              placeholder="Leave blank for any name"
                              maxLength={160}
                              value={draftStep.opportunity_name || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, opportunity_name: e.target.value || undefined });
                                setDrawerError("");
                              }}
                            />
                          </label>
                          <label>
                            OPPORTUNITY SOURCE (OPTIONAL)
                            <input
                              aria-label="Find opportunity source filter"
                              placeholder="Leave blank for any source"
                              maxLength={120}
                              value={draftStep.opportunity_source || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, opportunity_source: e.target.value || undefined });
                                setDrawerError("");
                              }}
                            />
                          </label>
                          <label>
                            OPPORTUNITY VALUE (OPTIONAL)
                            <input
                              aria-label="Find opportunity value filter"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Leave blank for any value"
                              value={draftStep.opportunity_value ?? ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                const raw = e.target.value;
                                setDraftStep({
                                  ...draftStep,
                                  opportunity_value: raw === "" ? null : raw,
                                });
                                setDrawerError("");
                              }}
                            />
                          </label>
                          <label>
                            OPPORTUNITY STATUS
                            <select
                              aria-label="Opportunity status filter"
                              value={draftStep.status || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, status: e.target.value || undefined });
                                setDrawerError("");
                              }}
                            >
                              <option value="">Any status</option>
                              {OPPORTUNITY_STATUSES.map(st => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </label>
                        </>
                      );
                    })()}

                    {draftStep.type === "branch" && isStructuredConditionStep(draftStep) && (() => {
                      const condBranches = getConditionBranches(draftStep);
                      const otherSteps = p.steps.filter(s => s.id !== draftStep.id);
                      const updateBranches = (nextBranches: ConditionBranch[]) => {
                        setDraftStep({ ...draftStep, branches: nextBranches });
                        setDrawerError("");
                      };
                      const updateBranch = (branchId: string, patch: Partial<ConditionBranch>) => {
                        updateBranches(condBranches.map(b => (b.id === branchId ? { ...b, ...patch } : b)));
                      };
                      const updateSegment = (branchId: string, segId: string, patch: Partial<ConditionSegment>) => {
                        updateBranches(
                          condBranches.map(b =>
                            b.id !== branchId
                              ? b
                              : { ...b, segments: b.segments.map(seg => (seg.id === segId ? { ...seg, ...patch } : seg)) },
                          ),
                        );
                      };
                      const updateRule = (branchId: string, segId: string, ruleId: string, patch: Partial<ConditionRule>) => {
                        updateBranches(
                          condBranches.map(b =>
                            b.id !== branchId
                              ? b
                              : {
                                  ...b,
                                  segments: b.segments.map(seg =>
                                    seg.id !== segId
                                      ? seg
                                      : { ...seg, rules: seg.rules.map(r => (r.id === ruleId ? { ...r, ...patch } : r)) },
                                  ),
                                },
                          ),
                        );
                      };
                      return (
                        <div className="cg-condition-editor" style={{ display: "grid", gap: 14 }}>
                          <label>
                            SCENARIO RECIPE
                            <select
                              aria-label="Scenario recipe"
                              value={draftStep.condition_recipe || "build_your_own"}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                const baseline = conditionBaseline.current && conditionBaseline.current.id === draftStep.id
                                  ? conditionBaseline.current
                                  : draftStep;
                                const nextRecipe = e.target.value;
                                if (nextRecipe === "outside_business_hours" || nextRecipe === "morning_afternoon_evening") {
                                  const recipe = nextRecipe === "outside_business_hours"
                                    ? createOutsideBusinessHoursRecipe()
                                    : createMorningAfternoonEveningRecipe();
                                  setDraftStep({
                                    ...applyConditionRecipe(baseline, recipe),
                                    condition_recipe: nextRecipe,
                                  });
                                } else {
                                  setDraftStep({ ...baseline, condition_recipe: "build_your_own" });
                                }
                                setDrawerError("");
                              }}
                            >
                              <option value="build_your_own">Build your own</option>
                              <option value="morning_afternoon_evening">Morning / Afternoon / Evening (+ None)</option>
                              <option value="outside_business_hours">Outside Business Hours (After 8:00 PM / Before 9:00 AM)</option>
                            </select>
                            <small style={{ color: "var(--cg-muted)" }}>
                              Choose a pre-built recipe or build custom If/Else branches using Tags, Current hour, or Time of the day ({p.state.location.timezone}).
                            </small>
                          </label>

                          <div style={{ display: "grid", gap: 10 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", color: "var(--cg-muted)" }}>
                              BRANCHES
                            </span>

                            {condBranches.map((br, brIndex) => (
                              <div
                                key={br.id}
                                style={{
                                  display: "grid",
                                  gap: 10,
                                  padding: 12,
                                  borderRadius: 10,
                                  border: "1px solid var(--cg-line, rgba(255,255,255,0.12))",
                                  background: "rgba(255,255,255,0.02)",
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <input
                                    aria-label={`Branch ${brIndex + 1} name`}
                                    value={br.name}
                                    disabled={p.readOnly || p.busy}
                                    placeholder="Branch"
                                    onChange={e => updateBranch(br.id, { name: e.target.value })}
                                    style={{ flex: 1 }}
                                  />
                                  {condBranches.length > 1 && (
                                    <button
                                      type="button"
                                      className="cg-button"
                                      aria-label={`Remove branch ${br.name || brIndex + 1}`}
                                      disabled={p.readOnly || p.busy}
                                      onClick={() => updateBranches(condBranches.filter(b => b.id !== br.id))}
                                      style={{ padding: "6px 8px" }}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>

                                {br.segments.map((seg, segIndex) => (
                                  <div
                                    key={seg.id}
                                    style={{
                                      display: "grid",
                                      gap: 8,
                                      padding: 10,
                                      borderRadius: 8,
                                      border: "1px solid var(--cg-line, rgba(255,255,255,0.09))",
                                      background: "rgba(255,255,255,0.02)",
                                    }}
                                  >
                                    {segIndex > 0 && (
                                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                        <span style={{ fontSize: 12, fontWeight: 700, color: "#a78bfa" }}>OR SEGMENT</span>
                                        <button
                                          type="button"
                                          className="cg-button"
                                          disabled={p.readOnly || p.busy}
                                          onClick={() => updateBranch(br.id, { segments: br.segments.filter(s => s.id !== seg.id) })}
                                          style={{ padding: "2px 6px", fontSize: 12 }}
                                        >
                                          Remove segment
                                        </button>
                                      </div>
                                    )}

                                    {seg.rules.map((rule, ruleIndex) => {
                                      const opMeta = CONDITION_OPERATOR_META[rule.operator] || CONDITION_OPERATOR_META.includes;
                                      return (
                                        <div key={rule.id} style={{ display: "grid", gap: 8 }}>
                                          {ruleIndex > 0 && (
                                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--cg-muted)" }}>
                                                {seg.combinator.toUpperCase()}
                                              </span>
                                              <button
                                                type="button"
                                                className="cg-button"
                                                disabled={p.readOnly || p.busy}
                                                onClick={() =>
                                                  updateSegment(br.id, seg.id, {
                                                    rules: seg.rules.filter(r => r.id !== rule.id),
                                                  })
                                                }
                                                style={{ padding: "2px 6px", fontSize: 12 }}
                                              >
                                                <Trash2 size={12} />
                                              </button>
                                            </div>
                                          )}

                                          <select
                                            aria-label="Condition metric"
                                            value={rule.field}
                                            disabled={p.readOnly || p.busy}
                                            onChange={e => {
                                              const raw = e.target.value;
                                              const nextField =
                                                raw === "current_hour"
                                                  ? "current_hour"
                                                  : raw === "time_of_day"
                                                    ? "time_of_day"
                                                    : raw === "reply_intent"
                                                      ? "reply_intent"
                                                      : "tags";
                                              const existingTimeOp: ConditionRuleOperator =
                                                rule.operator === "on_or_before" || rule.operator === "between"
                                                  ? rule.operator
                                                  : "on_or_after";
                                              if (nextField === "reply_intent") {
                                                updateRule(br.id, seg.id, rule.id, {
                                                  field: "reply_intent",
                                                  equals: rule.equals === "negative" ? "negative" : "positive",
                                                  operator: "includes",
                                                  tags: undefined,
                                                  time: undefined,
                                                  end_time: undefined,
                                                });
                                              } else if (nextField === "current_hour") {
                                                updateRule(br.id, seg.id, rule.id, {
                                                  field: "current_hour",
                                                  operator: existingTimeOp,
                                                  time: normalizeToWholeHour(rule.time, existingTimeOp === "on_or_before" ? "11:00" : "07:00"),
                                                  end_time: existingTimeOp === "between" ? normalizeToWholeHour(rule.end_time, "11:00") : undefined,
                                                  tags: undefined,
                                                });
                                              } else if (nextField === "time_of_day") {
                                                updateRule(br.id, seg.id, rule.id, {
                                                  field: "time_of_day",
                                                  operator: existingTimeOp,
                                                  time: rule.time || "20:00",
                                                  end_time: existingTimeOp === "between" ? (rule.end_time || "20:00") : undefined,
                                                  tags: undefined,
                                                });
                                              } else {
                                                updateRule(br.id, seg.id, rule.id, {
                                                  field: "tags",
                                                  operator: "includes",
                                                  tags: rule.tags || [],
                                                  time: undefined,
                                                  end_time: undefined,
                                                });
                                              }
                                            }}
                                          >
                                            <option value="tags">Tags</option>
                                            <option value="current_hour">Current hour</option>
                                            <option value="time_of_day">Time of the day</option>
                                            <option value="reply_intent">Reply intent</option>
                                          </select>

                                          {rule.field === "current_hour" || rule.field === "time_of_day" ? (
                                            (() => {
                                              const isHour = rule.field === "current_hour";
                                              const timeOptions = isHour ? CURRENT_HOUR_OPTIONS : TIME_OF_DAY_OPTIONS;
                                              const defaultStart = isHour
                                                ? (rule.operator === "on_or_before" ? "11:00" : "07:00")
                                                : (rule.operator === "on_or_before" ? "09:00" : "20:00");
                                              const defaultEnd = isHour ? "11:00" : "20:00";
                                              const startValue = isHour
                                                ? normalizeToWholeHour(rule.time, defaultStart)
                                                : (rule.time || defaultStart);
                                              const endValue = isHour
                                                ? normalizeToWholeHour(rule.end_time, defaultEnd)
                                                : (rule.end_time || defaultEnd);
                                              return (
                                                <>
                                                  <select
                                                    aria-label="Condition operator"
                                                    value={
                                                      rule.operator === "on_or_before" || rule.operator === "between"
                                                        ? rule.operator
                                                        : "on_or_after"
                                                    }
                                                    disabled={p.readOnly || p.busy}
                                                    onChange={e => {
                                                      const nextOp = e.target.value as ConditionRuleOperator;
                                                      const fallbackStart = isHour
                                                        ? (nextOp === "on_or_before" ? "11:00" : "07:00")
                                                        : (nextOp === "on_or_before" ? "09:00" : "20:00");
                                                      updateRule(br.id, seg.id, rule.id, {
                                                        operator: nextOp,
                                                        time: rule.time
                                                          ? (isHour ? normalizeToWholeHour(rule.time, fallbackStart) : rule.time)
                                                          : fallbackStart,
                                                        end_time: nextOp === "between"
                                                          ? (rule.end_time
                                                            ? (isHour ? normalizeToWholeHour(rule.end_time, defaultEnd) : rule.end_time)
                                                            : defaultEnd)
                                                          : undefined,
                                                      });
                                                    }}
                                                  >
                                                    <option value="on_or_after">Is on or after</option>
                                                    <option value="on_or_before">Is on or before</option>
                                                    <option value="between">Is between</option>
                                                  </select>

                                                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                                    <select
                                                      aria-label={isHour ? "Current hour" : "Time of day"}
                                                      value={startValue}
                                                      disabled={p.readOnly || p.busy}
                                                      style={{ flex: 1 }}
                                                      onChange={e => updateRule(br.id, seg.id, rule.id, { time: e.target.value })}
                                                    >
                                                      {timeOptions.map(opt => (
                                                        <option key={opt.value} value={opt.value}>
                                                          {opt.label}
                                                        </option>
                                                      ))}
                                                    </select>
                                                    {rule.operator === "between" && (
                                                      <>
                                                        <span style={{ fontSize: 12, color: "var(--cg-muted)" }}>and</span>
                                                        <select
                                                          aria-label={isHour ? "End current hour" : "End time of day"}
                                                          value={endValue}
                                                          disabled={p.readOnly || p.busy}
                                                          style={{ flex: 1 }}
                                                          onChange={e => updateRule(br.id, seg.id, rule.id, { end_time: e.target.value })}
                                                        >
                                                          {timeOptions.map(opt => (
                                                            <option key={opt.value} value={opt.value}>
                                                              {opt.label}
                                                            </option>
                                                          ))}
                                                        </select>
                                                      </>
                                                    )}
                                                  </div>
                                                  <small style={{ fontSize: 12, color: "var(--cg-muted)", lineHeight: 1.35 }}>
                                                    {isHour
                                                      ? rule.operator === "on_or_before"
                                                        ? `The condition will be true before ${formatHourEnd12h(startValue)} (${p.state.location.timezone}).`
                                                        : rule.operator === "between"
                                                          ? `The condition will be true from ${formatTime12h(startValue)} through ${formatHourEnd12h(endValue)} (${p.state.location.timezone}).`
                                                          : `The condition will be true post ${formatTime12h(startValue)} (${p.state.location.timezone}).`
                                                      : rule.operator === "on_or_before"
                                                        ? `The condition will be true up to ${formatTime12h(startValue)} (${p.state.location.timezone}).`
                                                        : rule.operator === "between"
                                                          ? `The condition will be true between ${formatTime12h(startValue)} and ${formatTime12h(endValue)} (${p.state.location.timezone}).`
                                                          : `The condition will be true from ${formatTime12h(startValue)} onward (${p.state.location.timezone}).`}
                                                  </small>
                                                </>
                                              );
                                            })()
                                          ) : rule.field === "reply_intent" ? (
                                            <select
                                              aria-label="Reply intent"
                                              value={rule.equals === "negative" ? "negative" : "positive"}
                                              disabled={p.readOnly || p.busy}
                                              onChange={e => updateRule(br.id, seg.id, rule.id, {
                                                field: "reply_intent",
                                                equals: e.target.value === "negative" ? "negative" : "positive",
                                              })}
                                            >
                                              <option value="positive">Positive reply</option>
                                              <option value="negative">Negative reply</option>
                                            </select>
                                          ) : (
                                            <>
                                              <select
                                                aria-label="Condition operator"
                                                value={rule.operator === "does_not_include" ? "does_not_include" : "includes"}
                                                disabled={p.readOnly || p.busy}
                                                onChange={e =>
                                                  updateRule(br.id, seg.id, rule.id, {
                                                    operator: e.target.value as ConditionRuleOperator,
                                                  })
                                                }
                                              >
                                                <option value="includes">Includes</option>
                                                <option value="does_not_include">Does not include</option>
                                              </select>

                                              <WorkflowTagPicker
                                                label=""
                                                values={rule.tags || []}
                                                tags={tagOptions}
                                                disabled={p.readOnly || p.busy}
                                                placeholder="Select or create tags…"
                                                onChange={nextTags => updateRule(br.id, seg.id, rule.id, { tags: nextTags })}
                                                onCreateTag={p.onCreateTag}
                                                onError={setDrawerError}
                                              />
                                              <small style={{ fontSize: 12, color: "var(--cg-muted)", lineHeight: 1.35 }}>
                                                {opMeta.helperText}
                                              </small>
                                            </>
                                          )}
                                        </div>
                                      );
                                    })}

                                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
                                      <select
                                        aria-label="Segment combinator"
                                        value={seg.combinator}
                                        disabled={p.readOnly || p.busy}
                                        onChange={e =>
                                          updateSegment(br.id, seg.id, {
                                            combinator: e.target.value === "or" ? "or" : "and",
                                          })
                                        }
                                        style={{ width: "auto", minWidth: 74 }}
                                      >
                                        <option value="and">AND</option>
                                        <option value="or">OR</option>
                                      </select>
                                      <button
                                        type="button"
                                        className="cg-button"
                                        aria-label="Add condition to segment"
                                        disabled={p.readOnly || p.busy}
                                        onClick={() => {
                                          const lastRule = seg.rules[seg.rules.length - 1];
                                          const nextField = lastRule?.field || "tags";
                                          const nextOp: ConditionRuleOperator =
                                            nextField === "current_hour" || nextField === "time_of_day"
                                              ? lastRule?.operator === "on_or_after"
                                                ? "on_or_before"
                                                : "on_or_after"
                                              : "includes";
                                          updateSegment(br.id, seg.id, {
                                            rules: [...seg.rules, createDefaultConditionRule(nextOp, [], nextField)],
                                          });
                                        }}
                                        style={{ padding: "5px 9px" }}
                                      >
                                        <Plus size={13} />
                                      </button>
                                    </div>
                                  </div>
                                ))}

                                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                                  <button
                                    type="button"
                                    className="cg-button"
                                    disabled={p.readOnly || p.busy}
                                    onClick={() =>
                                      updateBranch(br.id, {
                                        segments: [...br.segments, createDefaultConditionSegment()],
                                      })
                                    }
                                    style={{ fontSize: 12 }}
                                  >
                                    + Add segment
                                  </button>
                                </div>

                                <label style={{ fontSize: 12 }}>
                                  WHEN TRUE, GO TO
                                  <select
                                    aria-label={`Branch ${br.name || brIndex + 1} next step`}
                                    value={br.target || ""}
                                    disabled={p.readOnly || p.busy}
                                    onChange={e => updateBranch(br.id, { target: e.target.value })}
                                  >
                                    <option value="">End of branch (END)</option>
                                    {otherSteps.map(s => (
                                      <option key={s.id} value={s.id}>
                                        {s.label || kinds.find(k => k.type === s.type)?.label || s.type}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              </div>
                            ))}

                            <div>
                              <button
                                type="button"
                                className="cg-button"
                                disabled={p.readOnly || p.busy}
                                onClick={() =>
                                  updateBranches([
                                    ...condBranches,
                                    createDefaultConditionBranch(`Branch ${condBranches.length + 1}`),
                                  ])
                                }
                              >
                                + Add branch
                              </button>
                            </div>
                          </div>

                          <div
                            style={{
                              display: "grid",
                              gap: 8,
                              padding: 12,
                              borderRadius: 10,
                              border: "1px solid var(--cg-line, rgba(255,255,255,0.12))",
                              background: "rgba(255,255,255,0.02)",
                            }}
                          >
                            <div>
                              <strong style={{ fontSize: 13 }}>None branch</strong>
                              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                                When no condition is met
                              </p>
                            </div>
                            <input
                              aria-label="None branch name"
                              value={draftStep.none_label ?? "None"}
                              disabled={p.readOnly || p.busy}
                              placeholder="None"
                              onChange={e => setDraftStep({ ...draftStep, none_label: e.target.value })}
                            />
                            <label style={{ fontSize: 12 }}>
                              WHEN FALSE / NONE, GO TO
                              <select
                                aria-label="None branch next step"
                                value={draftStep.none_target || ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => setDraftStep({ ...draftStep, none_target: e.target.value })}
                              >
                                <option value="">End of branch (END)</option>
                                {otherSteps.map(s => (
                                  <option key={s.id} value={s.id}>
                                    {s.label || kinds.find(k => k.type === s.type)?.label || s.type}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        </div>
                      );
                    })()}

                    {draftStep.type === "branch" && !isStructuredConditionStep(draftStep) && (
                      <>
                        <label>
                          CONDITION FIELD
                          <select
                            aria-label="Condition field"
                            value={draftStep.field || "contact_tag"}
                            disabled={p.readOnly || p.busy}
                            onChange={e => {
                              const nextField = e.target.value as WorkflowStep["field"];
                              setDraftStep({
                                ...draftStep,
                                field: nextField,
                                ...(nextField === "contact_tag" ? { operator: draftStep.operator || "includes_any", tags: draftStep.tags || [] } : {}),
                                ...(nextField === "opportunity_found" ? { equals: draftStep.equals || "true" } : {}),
                                ...(nextField === "opportunity_status" ? { equals: draftStep.equals || "Won" } : {}),
                              });
                              setDrawerError("");
                            }}
                          >
                            <option value="contact_tag">Contact Tags (Safety Guard)</option>
                            <option value="opportunity_found">Opportunity Found (from Find Opportunity)</option>
                            <option value="opportunity_status">Opportunity Status</option>
                            <option value="stage">Stage</option>
                            <option value="consent">Consent</option>
                            <option value="verified">Guardian Verified</option>
                            <option value="hold">Contact Hold</option>
                          </select>
                        </label>
                        {draftStep.field === "contact_tag" ? (
                          <>
                            <label>
                              OPERATOR
                              <select
                                aria-label="Tag condition operator"
                                value={draftStep.operator || "includes_any"}
                                disabled={p.readOnly || p.busy}
                                onChange={e => setDraftStep({ ...draftStep, operator: e.target.value as "includes_any" | "excludes_all" })}
                              >
                                <option value="includes_any">Includes any of these tags</option>
                                <option value="excludes_all">Excludes all of these tags</option>
                              </select>
                            </label>
                            <WorkflowTagPicker
                              label="CONDITION TAGS"
                              values={draftStep.tags || []}
                              tags={tagOptions}
                              disabled={p.readOnly || p.busy}
                              placeholder="Search or type a new tag…"
                              onChange={nextTags => {
                                setDraftStep({ ...draftStep, tags: nextTags });
                                setDrawerError("");
                              }}
                              onCreateTag={p.onCreateTag}
                              onError={setDrawerError}
                              error={drawerError}
                              searchValue={stepPendingTag}
                              onSearchChange={setStepPendingTag}
                            />
                          </>
                        ) : draftStep.field === "opportunity_found" ? (
                          <label>
                            OPPORTUNITY FOUND IS
                            <select
                              aria-label="Opportunity found equals"
                              value={draftStep.equals || "true"}
                              disabled={p.readOnly || p.busy}
                              onChange={e => setDraftStep({ ...draftStep, equals: e.target.value })}
                            >
                              <option value="true">True (found)</option>
                              <option value="false">False (not found)</option>
                            </select>
                          </label>
                        ) : draftStep.field === "opportunity_status" ? (
                          <label>
                            OPPORTUNITY STATUS EQUALS
                            <select
                              aria-label="Opportunity status equals"
                              value={draftStep.equals || "Won"}
                              disabled={p.readOnly || p.busy}
                              onChange={e => setDraftStep({ ...draftStep, equals: e.target.value })}
                            >
                              <option value="Won">Won</option>
                              <option value="Open">Open</option>
                              <option value="Lost">Lost</option>
                              <option value="Abandoned">Abandoned</option>
                            </select>
                          </label>
                        ) : (
                          <label>
                            EQUALS
                            <input
                              value={draftStep.equals || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => setDraftStep({ ...draftStep, equals: e.target.value })}
                            />
                          </label>
                        )}
                      </>
                    )}

                    {(draftStep.type === "branch" && !isStructuredConditionStep(draftStep)) && (
                      <>
                        {drawerTargetSelect(draftStep, "yes", "If yes")}
                        {drawerTargetSelect(draftStep, "no", "If no")}
                        {drawerTargetSelect(draftStep, "unknown", "If unknown")}
                      </>
                    )}

                    {draftStep.type === "tag" && (
                      <WorkflowTagPicker
                        label="TAGS TO ADD"
                        values={resolveStepTagNames(draftStep, tagOptions)}
                        tags={tagOptions}
                        disabled={p.readOnly || p.busy}
                        placeholder="Search or type a new tag…"
                        onChange={nextTags => {
                          setDraftStep(canonicalizeStepTags({ ...draftStep, tags: nextTags }, tagOptions));
                          setDrawerError("");
                        }}
                        onCreateTag={p.onCreateTag}
                        onError={setDrawerError}
                        error={drawerError}
                        searchValue={stepPendingTag}
                        onSearchChange={setStepPendingTag}
                      />
                    )}

                    {draftStep.type === "remove_tag" && (
                      <>
                        <WorkflowTagPicker
                          label="TAGS TO REMOVE"
                          values={resolveStepTagNames(draftStep, tagOptions)}
                          tags={tagOptions}
                          disabled={p.readOnly || p.busy}
                          placeholder="Search or type a new tag…"
                          onChange={nextTags => {
                            setDraftStep({ ...draftStep, tags: nextTags, tag_id: undefined });
                            setDrawerError("");
                          }}
                          onCreateTag={p.onCreateTag}
                          onError={setDrawerError}
                          error={drawerError}
                          searchValue={stepPendingTag}
                          onSearchChange={setStepPendingTag}
                        />
                        <small style={{ color: "var(--cg-muted)" }}>
                          Removes matching tags from the contact. Tags not on the contact are skipped automatically.
                        </small>
                      </>
                    )}

                    {draftStep.type === "internal_notification" && (() => {
                      const channel: InternalNotificationChannel = draftStep.notification_channel || "sms";
                      const userTypeOptions = getUserTypeOptionsForChannel(channel);
                      const userType: InternalNotificationUserType =
                        draftStep.notify_user_type && userTypeOptions.some(o => o.value === draftStep.notify_user_type)
                          ? draftStep.notify_user_type
                          : getDefaultUserTypeForChannel(channel);
                      const messageText = draftStep.text || "";
                      const wordCount = messageText.trim() ? messageText.trim().split(/\s+/).length : 0;
                      const staffOwners = Array.from(
                        new Set(p.state.threads.map(t => (t.owner || "").trim()).filter(Boolean)),
                      );
                      const insertNotifToken = (token: string) => {
                        setDraftStep({ ...draftStep, text: `${messageText}${messageText && !messageText.endsWith(" ") ? " " : ""}${token}` });
                      };
                      const followersBlock = (
                        <div
                          style={{
                            display: "grid",
                            gap: 8,
                            padding: 10,
                            borderRadius: 8,
                            border: "1px solid var(--cg-line, rgba(255,255,255,0.12))",
                            background: "rgba(255,255,255,0.02)",
                          }}
                        >
                          <strong style={{ fontSize: 12 }}>Notify followers</strong>
                          <label className="cg-wf-toggle-row" style={{ margin: 0, alignItems: "center" }}>
                            <input
                              type="checkbox"
                              aria-label="Notify contact followers"
                              checked={Boolean(draftStep.notify_contact_followers)}
                              disabled={p.readOnly || p.busy}
                              style={{ width: "auto" }}
                              onChange={e => setDraftStep({ ...draftStep, notify_contact_followers: e.target.checked })}
                            />
                            <span style={{ fontSize: 12.5 }}>Contact followers</span>
                          </label>
                          <label className="cg-wf-toggle-row" style={{ margin: 0, alignItems: "center" }}>
                            <input
                              type="checkbox"
                              aria-label="Notify opportunity followers"
                              checked={Boolean(draftStep.notify_opportunity_followers)}
                              disabled={p.readOnly || p.busy}
                              style={{ width: "auto" }}
                              onChange={e => setDraftStep({ ...draftStep, notify_opportunity_followers: e.target.checked })}
                            />
                            <span style={{ fontSize: 12.5 }}>Opportunity followers</span>
                          </label>
                        </div>
                      );
                      const userTypeBlock = (
                        <>
                          <label>
                            TO USER TYPE
                            <select
                              aria-label="Notification recipient type"
                              value={userType}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({
                                  ...draftStep,
                                  notify_user_type: e.target.value as InternalNotificationUserType,
                                });
                                setDrawerError("");
                              }}
                            >
                              {userTypeOptions.map(opt => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </label>

                          {userType === "particular_user" && (
                            <label>
                              PARTICULAR USER
                              <input
                                aria-label="Particular staff user"
                                list="cg-notif-staff-list"
                                placeholder="Enter staff name or user ID…"
                                value={draftStep.notify_user_id || ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, notify_user_id: e.target.value });
                                  setDrawerError("");
                                }}
                              />
                              {staffOwners.length > 0 && (
                                <datalist id="cg-notif-staff-list">
                                  {staffOwners.map(o => <option key={o} value={o} />)}
                                </datalist>
                              )}
                            </label>
                          )}

                          {channel === "sms" && userType === "custom_number" && (
                            <label>
                              TO CUSTOM NUMBER
                              <input
                                type="tel"
                                aria-label="Custom SMS number"
                                placeholder="+1 (201) 555-0123"
                                value={draftStep.notify_custom_number || ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, notify_custom_number: e.target.value });
                                  setDrawerError("");
                                }}
                              />
                              <small style={{ color: "var(--cg-muted)" }}>
                                Enter the phone number that should receive this internal SMS notification.
                              </small>
                            </label>
                          )}

                          {channel === "email" && userType === "custom_email" && (
                            <label>
                              TO CUSTOM EMAIL
                              <input
                                type="text"
                                aria-label="Custom email address"
                                placeholder="gm@facility.com, owner@facility.com"
                                value={draftStep.notify_custom_email || ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, notify_custom_email: e.target.value });
                                  setDrawerError("");
                                }}
                              />
                              <small style={{ color: "var(--cg-muted)" }}>
                                Separate multiple email addresses with commas.
                              </small>
                            </label>
                          )}
                        </>
                      );

                      return (
                        <div style={{ display: "grid", gap: 12 }}>
                          <label>
                            TYPE OF NOTIFICATION
                            <select
                              aria-label="Type of notification"
                              value={channel}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                const nextChannel = e.target.value as InternalNotificationChannel;
                                const nextAllowed = getUserTypeOptionsForChannel(nextChannel).map(o => o.value);
                                const nextUserType =
                                  draftStep.notify_user_type && nextAllowed.includes(draftStep.notify_user_type)
                                    ? draftStep.notify_user_type
                                    : getDefaultUserTypeForChannel(nextChannel);
                                setDraftStep({
                                  ...draftStep,
                                  notification_channel: nextChannel,
                                  notify_user_type: nextUserType,
                                });
                                setDrawerError("");
                              }}
                            >
                              {INTERNAL_NOTIFICATION_CHANNELS.map(ch => (
                                <option key={ch.value} value={ch.value}>{ch.label}</option>
                              ))}
                            </select>
                          </label>

                          {channel === "sms" && (
                            <>
                              {userTypeBlock}
                              {followersBlock}
                              <label>
                                MESSAGE
                                <textarea
                                  aria-label="Internal SMS notification message"
                                  rows={5}
                                  placeholder="Type your internal SMS notification…"
                                  value={messageText}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => {
                                    setDraftStep({ ...draftStep, text: e.target.value });
                                    setDrawerError("");
                                  }}
                                />
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                    {[
                                      { label: "Contact Name", token: "{{contact.name}}" },
                                      { label: "First Name", token: "{{contact.first_name}}" },
                                      { label: "Location", token: "{{location.name}}" },
                                    ].map(tk => (
                                      <button
                                        key={tk.token}
                                        type="button"
                                        className="cg-button"
                                        style={{ padding: "2px 6px", fontSize: 12 }}
                                        disabled={p.readOnly || p.busy}
                                        onClick={() => insertNotifToken(tk.token)}
                                      >
                                        + {tk.label}
                                      </button>
                                    ))}
                                  </div>
                                  <small style={{ color: "var(--cg-muted)" }}>
                                    {messageText.length} characters | {wordCount} {wordCount === 1 ? "word" : "words"}
                                  </small>
                                </div>
                              </label>

                              <div style={{ display: "grid", gap: 6 }}>
                                <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                                  ATTACHMENTS
                                </span>
                                <div style={{ display: "flex", gap: 6 }}>
                                  <input
                                    type="url"
                                    aria-label="Add attachment URL"
                                    placeholder="Add files through URL (https://…)"
                                    value={smsAttachmentUrlInput}
                                    disabled={p.readOnly || p.busy}
                                    onChange={e => setSmsAttachmentUrlInput(e.target.value)}
                                    style={{ flex: 1 }}
                                  />
                                  <button
                                    type="button"
                                    className="cg-button"
                                    disabled={p.readOnly || p.busy || !smsAttachmentUrlInput.trim()}
                                    onClick={handleAddSmsAttachmentUrl}
                                  >
                                    + Add
                                  </button>
                                </div>
                                {Array.isArray(draftStep.attachments) && draftStep.attachments.length > 0 && (
                                  <div style={{ display: "grid", gap: 4 }}>
                                    {draftStep.attachments.map((att, attIdx) => (
                                      <div
                                        key={`${att.url}-${attIdx}`}
                                        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 12 }}
                                      >
                                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                          <Paperclip size={12} style={{ marginRight: 4 }} />
                                          {att.name || att.url}
                                        </span>
                                        <button
                                          type="button"
                                          className="cg-button"
                                          style={{ padding: "2px 6px", fontSize: 12 }}
                                          onClick={() =>
                                            setDraftStep({
                                              ...draftStep,
                                              attachments: (draftStep.attachments || []).filter((_, i) => i !== attIdx),
                                            })
                                          }
                                        >
                                          <X size={12} />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              <div style={{ display: "grid", gap: 6 }}>
                                <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                                  TEST PHONE NUMBER
                                </span>
                                <div style={{ display: "flex", gap: 6 }}>
                                  <input
                                    type="tel"
                                    aria-label="Test phone number for internal SMS"
                                    placeholder="+1 (201) 555-0123"
                                    value={testSmsPhone}
                                    disabled={p.busy || testSmsSending}
                                    onChange={e => setTestSmsPhone(e.target.value)}
                                    style={{ flex: 1 }}
                                  />
                                  <button
                                    type="button"
                                    className="cg-button"
                                    disabled={p.busy || testSmsSending || !testSmsPhone.trim() || !messageText.trim()}
                                    onClick={() => void handleSendTestSms()}
                                  >
                                    {testSmsSending ? "Sending…" : "Send test SMS"}
                                  </button>
                                </div>
                                {testSmsResult && (
                                  <small style={{ color: testSmsResult.ok ? "var(--cg-green)" : "var(--ui-danger-text, #f87171)" }}>
                                    {testSmsResult.message}
                                  </small>
                                )}
                              </div>
                            </>
                          )}

                          {channel === "email" && (
                            <>
                              <label>
                                From Name
                                <input
                                  aria-label="Internal email From Name"
                                  placeholder="From name"
                                  value={draftStep.from_name || ""}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => setDraftStep({ ...draftStep, from_name: e.target.value })}
                                />
                                <small style={{ color: "var(--cg-muted)" }}>
                                  If &apos;From Name&apos; and &apos;From Email&apos; fields are empty then Email will be sent using Default Values
                                </small>
                              </label>
                              <label>
                                From Email
                                <input
                                  type="email"
                                  aria-label="Internal email From Email"
                                  placeholder="From email"
                                  value={draftStep.from_email || ""}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => setDraftStep({ ...draftStep, from_email: e.target.value })}
                                />
                              </label>
                              {userTypeBlock}
                              {followersBlock}
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                <label>
                                  Cc
                                  <input
                                    aria-label="Internal email Cc"
                                    placeholder="cc@facility.com"
                                    value={draftStep.cc || ""}
                                    disabled={p.readOnly || p.busy}
                                    onChange={e => setDraftStep({ ...draftStep, cc: e.target.value })}
                                  />
                                </label>
                                <label>
                                  Bcc
                                  <input
                                    aria-label="Internal email Bcc"
                                    placeholder="bcc@facility.com"
                                    value={draftStep.bcc || ""}
                                    disabled={p.readOnly || p.busy}
                                    onChange={e => setDraftStep({ ...draftStep, bcc: e.target.value })}
                                  />
                                </label>
                              </div>
                              <label>
                                Subject *
                                <input
                                  aria-label="Internal email subject"
                                  placeholder="Subject"
                                  value={draftStep.subject || ""}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => {
                                    setDraftStep({ ...draftStep, subject: e.target.value });
                                    setDrawerError("");
                                  }}
                                />
                              </label>
                              <label>
                                Message
                                <textarea
                                  aria-label="Internal email notification message"
                                  rows={6}
                                  placeholder="Type a message…"
                                  value={messageText}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => {
                                    setDraftStep({ ...draftStep, text: e.target.value });
                                    setDrawerError("");
                                  }}
                                />
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                    {[
                                      { label: "Contact Name", token: "{{contact.name}}" },
                                      { label: "First Name", token: "{{contact.first_name}}" },
                                      { label: "Location", token: "{{location.name}}" },
                                    ].map(tk => (
                                      <button
                                        key={tk.token}
                                        type="button"
                                        className="cg-button"
                                        style={{ padding: "2px 6px", fontSize: 12 }}
                                        disabled={p.readOnly || p.busy}
                                        onClick={() => insertNotifToken(tk.token)}
                                      >
                                        + {tk.label}
                                      </button>
                                    ))}
                                  </div>
                                  <small style={{ color: "var(--cg-muted)" }}>
                                    {messageText.length} characters | {wordCount} {wordCount === 1 ? "word" : "words"}
                                  </small>
                                </div>
                              </label>
                              <div style={{ display: "grid", gap: 6 }}>
                                <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--cg-muted)" }}>
                                  TEST EMAILS
                                </span>
                                <div style={{ display: "flex", gap: 6 }}>
                                  <input
                                    type="email"
                                    aria-label="Test email address for internal notification"
                                    placeholder="Test emails"
                                    value={testEmailsInput}
                                    disabled={p.busy || testEmailSending}
                                    onChange={e => setTestEmailsInput(e.target.value)}
                                    style={{ flex: 1 }}
                                  />
                                  <button
                                    type="button"
                                    className="cg-button"
                                    disabled={p.busy || testEmailSending || !testEmailsInput.trim() || !String(draftStep.subject || "").trim() || !messageText.trim()}
                                    onClick={() => void handleSendTestEmail()}
                                  >
                                    {testEmailSending ? "Sending…" : "Send test mail"}
                                  </button>
                                </div>
                                {testEmailResult && (
                                  <small style={{ color: testEmailResult.ok ? "var(--cg-green)" : "var(--ui-danger-text, #f87171)" }}>
                                    {testEmailResult.message}
                                  </small>
                                )}
                              </div>
                            </>
                          )}

                          {channel === "in_app" && (
                            <>
                              <label>
                                TITLE
                                <input
                                  aria-label="In-app notification title"
                                  placeholder="Enter notification title…"
                                  value={draftStep.notification_title || ""}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => {
                                    setDraftStep({ ...draftStep, notification_title: e.target.value });
                                    setDrawerError("");
                                  }}
                                />
                              </label>
                              <label>
                                MESSAGE
                                <textarea
                                  aria-label="In-app notification message"
                                  rows={5}
                                  placeholder="Type a message…"
                                  value={messageText}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e => {
                                    setDraftStep({ ...draftStep, text: e.target.value });
                                    setDrawerError("");
                                  }}
                                />
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                    {[
                                      { label: "Contact Name", token: "{{contact.name}}" },
                                      { label: "First Name", token: "{{contact.first_name}}" },
                                      { label: "Location", token: "{{location.name}}" },
                                    ].map(tk => (
                                      <button
                                        key={tk.token}
                                        type="button"
                                        className="cg-button"
                                        style={{ padding: "2px 6px", fontSize: 12 }}
                                        disabled={p.readOnly || p.busy}
                                        onClick={() => insertNotifToken(tk.token)}
                                      >
                                        + {tk.label}
                                      </button>
                                    ))}
                                  </div>
                                  <small style={{ color: "var(--cg-muted)" }}>
                                    {messageText.length} characters | {wordCount} {wordCount === 1 ? "word" : "words"}
                                  </small>
                                </div>
                              </label>
                              <label>
                                REDIRECT PAGE
                                <select
                                  aria-label="Notification redirect page"
                                  value={draftStep.notification_redirect || "contact"}
                                  disabled={p.readOnly || p.busy}
                                  onChange={e =>
                                    setDraftStep({
                                      ...draftStep,
                                      notification_redirect: e.target.value as InternalNotificationRedirect,
                                    })
                                  }
                                >
                                  {INTERNAL_NOTIFICATION_REDIRECTS.map(r => (
                                    <option key={r.value} value={r.value}>{r.label}</option>
                                  ))}
                                </select>
                              </label>
                              {userTypeBlock}
                              {followersBlock}
                            </>
                          )}
                        </div>
                      );
                    })()}

                    {draftStep.type === "add_to_workflow" && (() => {
                      const otherWorkflows = p.snapshot.workflows.filter(w => w.id !== workflow?.id);
                      return (
                        <div style={{ display: "grid", gap: 12 }}>
                          <label>
                            WORKFLOW
                            <select
                              aria-label="Target workflow to add contact to"
                              value={draftStep.target_workflow_id || ""}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                setDraftStep({ ...draftStep, target_workflow_id: e.target.value });
                                setDrawerError("");
                              }}
                            >
                              <option value="">Select workflow</option>
                              {otherWorkflows.map(w => (
                                <option key={w.id} value={w.id}>
                                  {w.name} ({w.status === "published" ? "Published" : "Draft"})
                                </option>
                              ))}
                            </select>
                            {otherWorkflows.length === 0 && (
                              <small style={{ color: "var(--cg-muted)" }}>
                                Create another workflow in this location to enroll contacts into it.
                              </small>
                            )}
                          </label>
                          <label className="cg-wf-toggle-row" style={{ margin: 0, alignItems: "center" }}>
                            <input
                              type="checkbox"
                              aria-label="Pass input trigger parameters"
                              checked={Boolean(draftStep.pass_trigger_params)}
                              disabled={p.readOnly || p.busy}
                              style={{ width: "auto" }}
                              onChange={e => setDraftStep({ ...draftStep, pass_trigger_params: e.target.checked })}
                            />
                            <div>
                              <strong style={{ fontSize: 12 }}>PASS INPUT TRIGGER PARAMETERS</strong>
                              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--cg-muted)" }}>
                                Carry the originating trigger context into the target workflow run.
                              </p>
                            </div>
                          </label>
                        </div>
                      );
                    })()}

                    {draftStep.type === "remove_from_workflow" && (() => {
                      const scope: RemoveWorkflowScope = draftStep.remove_workflow_scope || "current";
                      const otherWorkflows = p.snapshot.workflows.filter(w => w.id !== workflow?.id);
                      return (
                        <div style={{ display: "grid", gap: 12 }}>
                          <label>
                            WORKFLOW
                            <select
                              aria-label="Remove from workflow scope"
                              value={scope}
                              disabled={p.readOnly || p.busy}
                              onChange={e => {
                                const nextScope = e.target.value as RemoveWorkflowScope;
                                setDraftStep({
                                  ...draftStep,
                                  remove_workflow_scope: nextScope,
                                  target_workflow_id:
                                    nextScope === "another"
                                      ? draftStep.target_workflow_id || otherWorkflows[0]?.id || ""
                                      : "",
                                });
                                setDrawerError("");
                              }}
                            >
                              {REMOVE_WORKFLOW_SCOPES.map(opt => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </label>
                          {scope === "another" && (
                            <label>
                              SELECT WORKFLOW
                              <select
                                aria-label="Specific workflow to remove contact from"
                                value={draftStep.target_workflow_id || ""}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  setDraftStep({ ...draftStep, target_workflow_id: e.target.value });
                                  setDrawerError("");
                                }}
                              >
                                <option value="">Select workflow</option>
                                {otherWorkflows.map(w => (
                                  <option key={w.id} value={w.id}>
                                    {w.name} ({w.status === "published" ? "Published" : "Draft"})
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      );
                    })()}

                    {draftStep.type === "exit" && <p style={{ margin: 0, color: "var(--cg-muted)" }}>Ends this workflow run for the contact.</p>}
                    {draftStep.type === "sms" && <small style={{ color: "var(--cg-muted)" }}>Sends via the location&apos;s connected SMS number (only skipped if the contact replied STOP).</small>}
                    {draftStep.type === "email" && <small style={{ color: "var(--cg-muted)" }}>Sends via the location&apos;s connected Google Workspace / Gmail OAuth account with fail-closed merge tokens.</small>}
                    {drawerError && <p role="alert" style={{ margin: 0, color: "var(--ui-danger-text, #f87171)", fontSize: 12, fontWeight: 650 }}>{drawerError}</p>}
                  </div>

                  <div className="cg-wf-drawer-foot">
                    <button
                      type="button"
                      className="cg-button"
                      style={{ color: "var(--ui-danger-text, #f87171)" }}
                      disabled={p.busy || p.readOnly}
                      onClick={deleteDraftStep}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                    <div className="cg-actions">
                      <button type="button" className="cg-button" onClick={cancelStepDrawer}>Cancel</button>
                      <button type="button" className="cg-button primary" disabled={p.busy || p.readOnly} onClick={() => void commitDraftStep()}>
                        Save action
                      </button>
                    </div>
                  </div>
                </aside>
              )}
            </div>
          ) : tab === "Settings" ? (
            <div className="cg-wf-settings-stack">
              <div>
                <h2 style={{ margin: "0 0 4px" }}>Workflow settings</h2>
                <p style={{ margin: 0, fontSize: 13, color: "var(--cg-muted)" }}>
                  Configure how this workflow runs. Click Save in the top right when finished.
                </p>
              </div>

              <div className="cg-wf-settings-card">
                <h3>Contact</h3>
                <label className="cg-wf-toggle-row">
                  <input
                    type="checkbox"
                    aria-label="Allow re-entry"
                    checked={reentry === "after_exit"}
                    disabled={p.readOnly || p.busy}
                    style={{ width: "auto", marginTop: 3 }}
                    onChange={e => p.setValue("reentry", e.target.checked ? "after_exit" : "never")}
                  />
                  <div>
                    <strong>Allow re-entry</strong>
                    <p>Allows a contact to re-enter once they have exited this workflow. Active enrollments are skipped.</p>
                  </div>
                </label>

                <label className="cg-wf-toggle-row">
                  <input
                    type="checkbox"
                    aria-label="Stop on response"
                    checked={stopOnResponse}
                    disabled={p.readOnly || p.busy}
                    style={{ width: "auto", marginTop: 3 }}
                    onChange={e => p.setValue("stop_on_response", e.target.checked ? "true" : "false")}
                  />
                  <div>
                    <strong>Stop on response</strong>
                    <p>Ends active workflow runs for a contact immediately when they reply via SMS.</p>
                  </div>
                </label>

                {workflow && p.onTogglePause && (
                  <label className="cg-wf-toggle-row">
                    <input
                      type="checkbox"
                      aria-label="Pause new enrollments"
                      checked={Boolean(workflow.pause_new)}
                      disabled={p.readOnly || p.busy}
                      style={{ width: "auto", marginTop: 3 }}
                      onChange={e => { void p.onTogglePause?.(e.target.checked, false); }}
                    />
                    <div>
                      <strong>Pause new enrollments</strong>
                      <p>Stops new contacts from entering this workflow while existing runs remain unaffected.</p>
                    </div>
                  </label>
                )}

                <div className="cg-form">
                  {(["source", "program", "stage"] as const).map(key => (
                    <label key={key}>
                      Filter by {key}
                      <input
                        value={p.value(`filter_${key}`, workflow?.filters?.[key] || "")}
                        disabled={p.readOnly || p.busy}
                        onChange={e => p.setValue(`filter_${key}`, e.target.value)}
                      />
                      <small>Leave blank for all {key} values.</small>
                    </label>
                  ))}
                  <WorkflowTagPicker
                    label="Filter by tag"
                    values={p.value("filter_tag", workflow?.filters?.tag || "") ? [p.value("filter_tag", workflow?.filters?.tag || "")] : []}
                    maxTags={1}
                    tags={tagOptions}
                    disabled={p.readOnly || p.busy}
                    placeholder="Search or type a new tag…"
                    onChange={nextTags => p.setValue("filter_tag", nextTags[0] || "")}
                    onCreateTag={p.onCreateTag}
                  />
                </div>
              </div>

              <div className="cg-wf-settings-card">
                <h3>Communication</h3>
                <label style={{ display: "grid", gap: 6, maxWidth: 340, fontSize: 12, color: "var(--cg-muted)" }}>
                  Timezone
                  <input value={`Account timezone (${p.state.location.timezone})`} readOnly disabled />
                  <small>Wait steps and time window executions proceed based on this location timezone.</small>
                </label>

                <label className="cg-wf-toggle-row">
                  <input
                    type="checkbox"
                    aria-label="Enable Specific Time Window"
                    checked={timeWindow.enabled}
                    disabled={p.readOnly || p.busy}
                    style={{ width: "auto", marginTop: 3 }}
                    onChange={e => setTimeWindow({ enabled: e.target.checked })}
                  />
                  <div>
                    <strong>Specific time</strong>
                    <p>Only send outbound workflow SMS during specific hours and days ({p.state.location.timezone}).</p>
                  </div>
                </label>

                {timeWindow.enabled && (
                  <div style={{ display: "grid", gap: 12, paddingLeft: 26 }}>
                    <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                      <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--cg-muted)" }}>
                        Start time
                        <input
                          type="time"
                          aria-label="Time window start"
                          value={timeWindow.start_time}
                          disabled={p.readOnly || p.busy}
                          onChange={e => setTimeWindow({ start_time: e.target.value })}
                        />
                      </label>
                      <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--cg-muted)" }}>
                        End time
                        <input
                          type="time"
                          aria-label="Time window end"
                          value={timeWindow.end_time}
                          disabled={p.readOnly || p.busy}
                          onChange={e => setTimeWindow({ end_time: e.target.value })}
                        />
                      </label>
                    </div>
                    <div>
                      <span style={{ display: "block", fontSize: 12, marginBottom: 6, color: "var(--cg-muted)" }}>
                        Active days ({p.state.location.timezone})
                      </span>
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                        {WEEKDAY_LABELS.map(({ day, short, label }) => {
                          const activeDay = timeWindow.days.includes(day);
                          return (
                            <label
                              key={day}
                              style={{ display: "flex", alignItems: "center", gap: 5, cursor: p.readOnly || p.busy ? "default" : "pointer", fontSize: 13 }}
                            >
                              <input
                                type="checkbox"
                                aria-label={label}
                                checked={activeDay}
                                disabled={p.readOnly || p.busy}
                                style={{ width: "auto" }}
                                onChange={() => {
                                  const nextDays = activeDay
                                    ? timeWindow.days.filter(d => d !== day)
                                    : [...timeWindow.days, day].sort((a, b) => a - b);
                                  setTimeWindow({ days: nextDays });
                                }}
                              />
                              <span>{short}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <p className="cg-notice" style={{ margin: 0 }}>
                  STOP (DND) and location transport rules always apply. Saving edits on a published workflow saves a new draft until you switch Publish back on.
                </p>
              </div>
            </div>
          ) : tab === "Enrollment history" ? (
            <WorkflowEnrollmentHistoryTab
              rows={enrollmentHistoryRows}
              timezone={p.snapshot.timezone || "America/Chicago"}
              busy={p.busy}
              readOnly={p.readOnly}
              autoRefreshing={hasActiveWorkflowRuns}
              onRefresh={p.onRefresh}
              onOpenContactLogs={threadId => {
                setLogThreadFilter(threadId);
                setTab("Execution logs");
              }}
              onJumpToStep={stepId => {
                const targetStep = p.steps.find(s => s.id === stepId);
                setTab("Builder");
                if (targetStep) openStepDrawer(targetStep, false);
              }}
              onCancelRun={p.onCancelRun}
            />
          ) : (
            <WorkflowExecutionLogsTab
              rows={executionLogRows}
              enrollmentRows={enrollmentHistoryRows}
              workflowName={name || workflow?.name || "workflow"}
              timezone={p.snapshot.timezone || "America/Chicago"}
              busy={p.busy}
              autoRefreshing={hasActiveWorkflowRuns}
              threadFilter={logThreadFilter}
              threadFilterLabel={logThreadFilterLabel}
              onClearThreadFilter={() => setLogThreadFilter("")}
              onFilterByThread={threadId => setLogThreadFilter(threadId)}
              onJumpToStep={stepId => {
                const targetStep = p.steps.find(s => s.id === stepId);
                setTab("Builder");
                if (targetStep) openStepDrawer(targetStep, false);
              }}
              onRefresh={p.onRefresh}
            />
          )}
        </>
      )}

      {testOpen && workflow && (
        <CRMExperienceDialog label="Test workflow" busy={p.busy || testLeadCreating} onClose={() => setTestOpen(false)}>
          {p.feedback}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }}>Test workflow</h2>
            <span
              className="cg-badge"
              style={{
                fontSize: 11,
                padding: "3px 8px",
                borderRadius: 999,
                border: "1px solid var(--cg-line)",
                background: workflow.status === "published" ? "rgba(34,197,94,0.12)" : "rgba(245,158,11,0.12)",
                color: workflow.status === "published" ? "var(--cg-green, #16a34a)" : "var(--cg-amber, #d97706)",
              }}
            >
              {workflow.status === "published" ? `Published v${workflow.version}` : "Draft · runs saved draft steps"}
            </span>
          </div>

          {p.onTestEnroll && !p.readOnly && (
            <div role="tablist" aria-label="Test workflow mode" style={{ display: "flex", gap: 6, marginTop: 10, marginBottom: 10 }}>
              <button
                type="button"
                role="tab"
                aria-selected={testMode === "lead"}
                className={`cg-button${testMode === "lead" ? " primary" : ""}`}
                style={{ flex: 1 }}
                onClick={() => { setTestMode("lead"); setTestCompleted(false); setTestLeadError(""); }}
              >
                Send test lead
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={testMode === "simulate"}
                className={`cg-button${testMode === "simulate" ? " primary" : ""}`}
                style={{ flex: 1 }}
                onClick={() => { setTestMode("simulate"); setTestRunDone(false); setTestLeadError(""); }}
              >
                Simulate only (no messages)
              </button>
            </div>
          )}

          {testMode === "lead" && p.onTestEnroll && !p.readOnly ? (
            <div style={{ display: "grid", gap: 10 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--cg-muted)" }}>
                Send a test lead through <strong>{workflow.name}</strong> ({workflow.status === "published" ? `Published v${workflow.version}` : "saved Draft"}). Real workflow actions (SMS, Email, Tags, Notifications) will execute for this test contact and be logged as a <strong>Test workflow run</strong>.
              </p>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <strong style={{ fontSize: 13 }}>{testLeadCreateOpen ? "New test lead" : "Choose an existing test contact"}</strong>
                <button
                  type="button"
                  className="cg-button"
                  style={{ minHeight: 28, padding: "4px 10px", fontSize: 12, flexShrink: 0 }}
                  disabled={p.busy || testLeadCreating}
                  onClick={() => {
                    setTestLeadCreateOpen(v => !v);
                    setTestLeadError("");
                    setTestRunDone(false);
                  }}
                >
                  {testLeadCreateOpen ? "Use existing contact" : "+ Create new test lead"}
                </button>
              </div>

              {testLeadCreateOpen ? (
                <div style={{ display: "grid", gap: 8, padding: 10, borderRadius: 8, border: "1px solid var(--cg-line)" }}>
                  <label style={{ display: "grid", gap: 4 }}>
                    <span>Full name</span>
                    <input
                      aria-label="New test lead name"
                      placeholder="e.g. Test Lead"
                      value={newTestLead.name}
                      onChange={e => { setNewTestLead(prev => ({ ...prev, name: e.target.value })); setTestLeadError(""); }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 4 }}>
                    <span>Phone number (for SMS steps)</span>
                    <input
                      aria-label="New test lead phone"
                      placeholder="e.g. +15551234567"
                      value={newTestLead.phone}
                      onChange={e => { setNewTestLead(prev => ({ ...prev, phone: e.target.value })); setTestLeadError(""); }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 4 }}>
                    <span>Email (optional, for Email steps)</span>
                    <input
                      type="email"
                      aria-label="New test lead email"
                      placeholder="e.g. test@example.com"
                      value={newTestLead.email}
                      onChange={e => { setNewTestLead(prev => ({ ...prev, email: e.target.value })); setTestLeadError(""); }}
                    />
                  </label>
                </div>
              ) : (
                <>
                  <label style={{ display: "grid", gap: 4 }}>
                    <span>Search contact by name, phone, or email</span>
                    <input
                      aria-label="Search test lead contact"
                      placeholder="Type name, phone, or email…"
                      value={testLeadSearch}
                      onChange={e => setTestLeadSearch(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 4 }}>
                    <span>Select test lead</span>
                    <select
                      aria-label="Select test lead"
                      value={testThread}
                      onChange={e => { setTestThread(e.target.value); setTestRunDone(false); setTestLeadError(""); }}
                    >
                      <option value="">Choose a contact</option>
                      {p.state.threads
                        .filter(t => {
                          const q = testLeadSearch.trim().toLowerCase();
                          if (!q) return true;
                          const email = (t as { email?: string | null }).email || "";
                          return `${t.parent || ""} ${t.athlete || ""} ${t.phone || ""} ${email}`.toLowerCase().includes(q);
                        })
                        .map(thread => {
                          const email = (thread as { email?: string | null }).email || "";
                          return (
                            <option key={thread.id} value={thread.id}>
                              {thread.parent || "Contact"} {thread.phone ? `(${thread.phone})` : ""} {email ? `· ${email}` : ""} {thread.athlete ? `· ${thread.athlete}` : ""}
                            </option>
                          );
                        })}
                    </select>
                  </label>
                </>
              )}

              {(() => {
                const firstSms = p.steps.find(s => s.type === "sms");
                const firstEmail = p.steps.find(s => s.type === "email");
                const selected = !testLeadCreateOpen ? p.state.threads.find(t => t.id === testThread) : null;
                const displayName = testLeadCreateOpen ? (newTestLead.name.trim() || "Test Lead") : (selected?.parent || "");
                if (!displayName || (!firstSms?.text && !firstEmail?.subject)) return null;
                const resolvePreview = (tpl: string) =>
                  tpl
                    .replace(/\{\{\s*contact\.name\s*\}\}/g, displayName)
                    .replace(/\{\{\s*contact\.first_name\s*\}\}/g, displayName.split(/\s+/)[0] || displayName)
                    .replace(/\{\{\s*location\.name\s*\}\}/g, p.state.location.name);
                return (
                  <div className="cg-notice">
                    {firstSms?.text && (
                      <div>
                        <strong>First SMS preview for {displayName}:</strong>
                        <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{resolvePreview(firstSms.text)}</p>
                      </div>
                    )}
                    {!firstSms?.text && firstEmail?.subject && (
                      <div>
                        <strong>First Email preview for {displayName}:</strong>
                        <p style={{ margin: "4px 0 0" }}>{resolvePreview(firstEmail.subject)}</p>
                      </div>
                    )}
                  </div>
                );
              })()}

              {testLeadError && (
                <div className="cg-notice" role="alert" style={{ borderColor: "var(--ui-danger, #ef4444)", color: "var(--ui-danger-text, #f87171)" }}>
                  {testLeadError}
                </div>
              )}

              {testRunDone && (
                <div className="cg-notice" role="status" style={{ borderColor: "var(--cg-green)", display: "grid", gap: 8 }}>
                  <strong>Test lead sent through {workflow.name}!</strong>
                  <p style={{ margin: 0, fontSize: 12 }}>
                    Inspect the live pathway in Enrollment history or Execution logs.
                  </p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="cg-button"
                      onClick={() => {
                        setTestOpen(false);
                        setTab("Enrollment history");
                      }}
                    >
                      View Enrollment history
                    </button>
                    <button
                      type="button"
                      className="cg-button"
                      onClick={() => {
                        if (testRunThreadId) setLogThreadFilter(testRunThreadId);
                        setTestOpen(false);
                        setTab("Execution logs");
                      }}
                    >
                      View Execution logs
                    </button>
                  </div>
                </div>
              )}

              <div className="cg-actions" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="cg-button primary"
                  disabled={
                    p.busy ||
                    testLeadCreating ||
                    dirty ||
                    p.steps.length === 0 ||
                    (testLeadCreateOpen ? !newTestLead.name.trim() || (!newTestLead.phone.trim() && !newTestLead.email.trim()) : !testThread)
                  }
                  onClick={async () => {
                    setTestRunDone(false);
                    setTestLeadError("");
                    let targetThreadId = testThread;
                    if (testLeadCreateOpen) {
                      const locId = effectiveLocationIdForPipelines;
                      if (!locId) {
                        setTestLeadError("Location is not available.");
                        return;
                      }
                      setTestLeadCreating(true);
                      try {
                        const createId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                          ? crypto.randomUUID()
                          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
                        const res = await fetch(`/api/crm/contacts${p.preview ? "?preview=1" : ""}`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({
                            location_id: locId,
                            command: {
                              kind: "contact_create",
                              key: `test-lead:${createId}`,
                              id: createId,
                              name: newTestLead.name.trim(),
                              phone: newTestLead.phone.trim(),
                              email: newTestLead.email.trim(),
                              source: "Test Workflow",
                            },
                          }),
                        });
                        const payload = await res.json().catch(() => ({}));
                        if (!res.ok) {
                          setTestLeadError(payload?.error || "Could not create test lead.");
                          return;
                        }
                        const contactsList = Array.isArray(payload?.data?.contacts)
                          ? payload.data.contacts
                          : Array.isArray(payload?.contacts)
                            ? payload.contacts
                            : [];
                        const created = contactsList.find(
                          (c: { id?: string; phone?: string; email?: string; name?: string }) =>
                            c.id === createId ||
                            (newTestLead.phone.trim() && c.phone && c.phone.replace(/\D/g, "").endsWith(newTestLead.phone.replace(/\D/g, "").slice(-10))) ||
                            (newTestLead.email.trim() && c.email?.toLowerCase() === newTestLead.email.trim().toLowerCase()),
                        );
                        targetThreadId = created?.opportunities?.[0]?.thread_id || "";
                        if (!targetThreadId) {
                          setTestLeadError("Test lead was created, but its conversation thread could not be located. Switch to Use existing contact and select it.");
                          void p.onRefresh?.();
                          return;
                        }
                        setTestThread(targetThreadId);
                        setTestLeadCreateOpen(false);
                        setNewTestLead({ name: "", phone: "", email: "" });
                      } catch {
                        setTestLeadError("Network error while creating test lead.");
                        return;
                      } finally {
                        setTestLeadCreating(false);
                      }
                    }
                    if (!targetThreadId) return;
                    if (await p.onTestEnroll!(targetThreadId)) {
                      setTestRunThreadId(targetThreadId);
                      setTestRunDone(true);
                    }
                  }}
                >
                  {testLeadCreating ? "Creating test lead…" : p.busy ? "Running test…" : testLeadCreateOpen ? "Create & run test" : "Run test"}
                </button>
                <button type="button" className="cg-button" onClick={() => setTestOpen(false)}>Close</button>
              </div>
            </div>
          ) : (
            <>
              <p>The server simulates the saved draft. No contact is enrolled and no message is sent.</p>
              <label>
                Sample conversation{" "}
                <select
                  aria-label="Test conversation"
                  value={testThread}
                  onChange={e => { setTestThread(e.target.value); setTestCompleted(false); }}
                >
                  <option value="">Choose a conversation</option>
                  {p.state.threads.map(thread => (
                    <option key={thread.id} value={thread.id}>{thread.parent} · {thread.athlete}</option>
                  ))}
                </select>
              </label>
              {(() => {
                const apptTrig = workflowTriggers.find(t => t.type === "appointment_status");
                if (!apptTrig) return null;
                const threadAppts = testThread ? locationAppointments.filter(a => a.thread_id === testThread) : [];
                const candidateAppts = threadAppts.length > 0 ? threadAppts : locationAppointments;
                const chosenAppt =
                  candidateAppts.find(a => a.id === testAppointmentId) ||
                  threadAppts[0] ||
                  candidateAppts[0] ||
                  null;
                const evalResult = evaluateAppointmentTriggerMatch(apptTrig, chosenAppt, locationCalendars);
                return (
                  <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                    <label>
                      Test appointment{" "}
                      <select
                        aria-label="Test appointment"
                        value={chosenAppt?.id || ""}
                        onChange={e => setTestAppointmentId(e.target.value)}
                      >
                        {candidateAppts.length === 0 && <option value="">No appointments found in this location</option>}
                        {candidateAppts.map(appt => (
                          <option key={appt.id} value={appt.id}>
                            {appt.parent || "Contact"} · {appt.calendar_name || "Calendar"} ({formatAppointmentStatusLabel(appt.status)})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div
                      className="cg-notice"
                      style={{
                        borderColor: evalResult.matched ? "var(--cg-green)" : "var(--ui-danger, #ef4444)",
                      }}
                    >
                      <strong>
                        Appointment trigger check: {evalResult.matched ? "Matches all filters" : "Does not match"}
                      </strong>
                      {evalResult.passedFilters.map((msg, i) => (
                        <p key={`ap-${i}`} style={{ margin: "4px 0 0", fontSize: 12 }}>✓ {msg}</p>
                      ))}
                      {evalResult.failedFilters.map((msg, i) => (
                        <p key={`af-${i}`} style={{ margin: "4px 0 0", fontSize: 12, color: "var(--ui-danger-text, #f87171)" }}>
                          ✗ {msg}
                        </p>
                      ))}
                    </div>
                  </div>
                );
              })()}
              <div className="cg-actions">
                <button
                  type="button"
                  className="cg-button"
                  disabled={p.busy || dirty || !testThread}
                  onClick={async () => {
                    setTestCompleted(false);
                    if (await p.onTest(testThread)) setTestCompleted(true);
                  }}
                >
                  Run simulation
                </button>
                <button type="button" className="cg-button" onClick={() => setTestOpen(false)}>Close test</button>
              </div>
              {testCompleted && p.snapshot.simulation && (
                <div className="cg-history" aria-live="polite">
                  {p.snapshot.simulation.steps.map((step, index) => (
                    <article key={`${step.id}:${index}`}>
                      <strong>{step.type}</strong>
                      <p>{step.result}</p>
                      <small>{step.at}</small>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </CRMExperienceDialog>
      )}
      {testEnrollOpen && workflow && p.onEnroll && (
        <CRMExperienceDialog label="Test Enroll (1 Contact)" busy={p.busy} onClose={() => setTestEnrollOpen(false)}>
          {p.feedback}
          <h2>Test Enroll (1 Contact)</h2>
          <p>Enroll a single test contact into <strong>{workflow.name}</strong> (Published v{workflow.version}) to verify real execution and rendered SMS before launching a bulk drip.</p>
          <label>
            Search by name or phone
            <input
              aria-label="Search test contact"
              placeholder="Type name or phone number…"
              value={testEnrollSearch}
              onChange={e => setTestEnrollSearch(e.target.value)}
            />
          </label>
          <label>
            Select contact
            <select
              aria-label="Test enroll contact"
              value={testEnrollThread}
              onChange={e => { setTestEnrollThread(e.target.value); setTestEnrollDone(false); }}
            >
              <option value="">Choose a contact</option>
              {p.state.threads
                .filter(t => {
                  const q = testEnrollSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${t.parent || ""} ${t.athlete || ""} ${t.phone || ""}`.toLowerCase().includes(q);
                })
                .map(thread => (
                  <option key={thread.id} value={thread.id}>
                    {thread.parent || "Contact"} {thread.phone ? `(${thread.phone})` : ""} {thread.athlete ? `· ${thread.athlete}` : ""}
                  </option>
                ))}
            </select>
          </label>
          {(() => {
            const firstSms = p.steps.find(s => s.type === "sms");
            const selected = p.state.threads.find(t => t.id === testEnrollThread);
            if (!firstSms?.text || !selected) return null;
            const previewText = firstSms.text
              .replace(/\{\{\s*contact\.name\s*\}\}/g, selected.parent || "Contact")
              .replace(/\{\{\s*contact\.first_name\s*\}\}/g, (selected.parent || "Contact").split(/\s+/)[0] || "Contact")
              .replace(/\{\{\s*location\.name\s*\}\}/g, p.state.location.name);
            return (
              <div className="cg-notice" style={{ marginTop: 8 }}>
                <strong>First SMS preview for {selected.parent || "Contact"}:</strong>
                <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{previewText}</p>
              </div>
            );
          })()}
          {testEnrollDone && (
            <p className="cg-notice" role="status">
              Enrolled! Check Enrollment history and Execution logs to inspect the live run.
            </p>
          )}
          <div className="cg-actions" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="cg-button primary"
              disabled={p.busy || !testEnrollThread}
              onClick={async () => {
                setTestEnrollDone(false);
                if (await p.onEnroll!(testEnrollThread)) {
                  setTestEnrollDone(true);
                }
              }}
            >
              {p.busy ? "Enrolling…" : "Enroll 1 Contact Now"}
            </button>
            <button type="button" className="cg-button" onClick={() => setTestEnrollOpen(false)}>Close</button>
          </div>
        </CRMExperienceDialog>
      )}
    </section>
  );
}
