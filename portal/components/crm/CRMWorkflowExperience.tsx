"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronUp, Plus, Search, Trash2, X } from "lucide-react";
import type { CRMState } from "@/lib/crm/types";
import type { SuiteSnapshot, SuiteWorkflow, WorkflowStep, WorkflowTimeWindow, WorkflowTrigger } from "@/lib/crm/suite-types";
import CRMExperienceDialog from "./CRMExperienceDialog";
import CRMCustomMerge from "./CRMCustomMerge";
import type { ReactNode } from "react";
import "./ghl-experience.css";

type Props = {
  snapshot: SuiteSnapshot; state: CRMState; workflow: SuiteWorkflow | null; steps: WorkflowStep[];
  selectedId: string; busy: boolean; readOnly: boolean;
  locationId?: string; preview?: boolean;
  value: (key: string, fallback?: string) => string; setValue: (key: string, value: string) => void;
  onSelect: (id: string) => void; onSteps: (steps: WorkflowStep[]) => void;
  onSave: (stepsOverride?: WorkflowStep[]) => Promise<boolean>; onPublish?: () => Promise<boolean>;
  onTogglePause?: (pauseNew: boolean, pauseOutbound: boolean) => Promise<boolean>;
  onTest: (threadId: string) => Promise<boolean>;
  onEnroll?: (threadId: string) => Promise<boolean>;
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

function WorkflowTagPicker({
  label,
  value,
  valueMode,
  tags,
  disabled,
  placeholder,
  onSelect,
  onCreateTag,
}: {
  label: string;
  value: string;
  valueMode: "id" | "name";
  tags: TagOption[];
  disabled: boolean;
  placeholder: string;
  onSelect: (nextValue: string) => void;
  onCreateTag?: (name: string) => Promise<{ id: string; name: string } | null>;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const selectedTag = value
    ? tags.find(t => (valueMode === "id" ? t.id === value : t.name.toLowerCase() === value.toLowerCase()))
    : undefined;
  const selectedLabel = selectedTag?.name || (valueMode === "name" ? value : "");
  const trimmed = search.trim();
  const matches = tags.filter(t => !trimmed || t.name.toLowerCase().includes(trimmed.toLowerCase()));
  const exactMatch = Boolean(trimmed) && tags.some(t => t.name.trim().toLowerCase() === trimmed.toLowerCase());
  const canCreate = Boolean(onCreateTag && trimmed && !exactMatch && !disabled);

  const handleCreate = async () => {
    if (!canCreate || !onCreateTag || creating) return;
    setCreating(true);
    try {
      const created = await onCreateTag(trimmed);
      if (created) {
        onSelect(valueMode === "id" ? created.id : created.name);
        setSearch("");
        setOpen(false);
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="cg-tag-combobox">
      <span className="cg-tag-combobox-label">{label}</span>
      {selectedLabel && (
        <div className="cg-tag-selected-row">
          <span className="cg-tag-pill">{selectedLabel}</span>
          {!disabled && (
            <button
              type="button"
              className="cg-tag-clear"
              aria-label={`Clear ${label.toLowerCase()}`}
              onClick={() => onSelect("")}
            >
              <X size={12} />
            </button>
          )}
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
          onChange={e => { setSearch(e.target.value); setOpen(true); }}
          onKeyDown={e => {
            if (e.key === "Enter" && canCreate && !matches.length) {
              e.preventDefault();
              void handleCreate();
            }
          }}
        />
      </div>
      {(open || Boolean(trimmed)) && !disabled && (
        <div className="cg-tag-dropdown" role="listbox" aria-label={`${label} options`}>
          {matches.map(tag => {
            const isSelected = valueMode === "id" ? value === tag.id : value.toLowerCase() === tag.name.toLowerCase();
            return (
              <button
                type="button"
                key={tag.id}
                className={isSelected ? "selected" : ""}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  onSelect(valueMode === "id" ? tag.id : tag.name);
                  setSearch("");
                  setOpen(false);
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
              <span>{creating ? "Creating…" : <>Create &amp; select <strong>&ldquo;{trimmed}&rdquo;</strong></>}</span>
            </button>
          )}
          {!matches.length && !canCreate && <p className="cg-tag-empty">No matching tags.</p>}
        </div>
      )}
    </div>
  );
}

const kinds: { type: WorkflowStep["type"]; label: string; subtitle: string }[] = [
  { type: "wait", label: "Wait", subtitle: "Pause this workflow run for a set duration." },
  { type: "branch", label: "Condition", subtitle: "Route contacts down yes, no, or unknown paths." },
  { type: "reply_or_timeout", label: "Reply or timeout", subtitle: "Wait for a reply or branch when time expires." },
  { type: "task", label: "Staff task", subtitle: "Create an internal follow-up task for staff." },
  { type: "tag", label: "Apply tag", subtitle: "Add a specified tag to the contact." },
  { type: "remove_tag", label: "Remove tag", subtitle: "Remove one or more tags from the contact." },
  { type: "find_opportunity", label: "Find opportunity", subtitle: "Check if the contact has a matching opportunity (e.g. Won)." },
  { type: "draft", label: "Message draft", subtitle: "Prepare a draft message for staff review." },
  { type: "sms", label: "SMS action", subtitle: "Send an automated SMS message to the contact." },
  { type: "email", label: "Send email", subtitle: "Send an automated email via the location's Gmail OAuth." },
  { type: "exit", label: "Exit", subtitle: "End this workflow run for the contact." },
];

const triggers: Array<[WorkflowTrigger["type"], string]> = [
  ["lead_created", "New inquiry"],
  ["stage_changed", "Stage changed"],
  ["tag_changed", "Tag changed"],
  ["booking", "Booking updated"],
  ["attendance", "Attendance updated"],
  ["enrollment", "Enrollment updated"],
  ["customer_replied", "Customer Replied"],
];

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

function formatWaitSummary(minutes: number | undefined): string {
  const m = minutes ?? 30;
  if (m >= 1440 && m % 1440 === 0) {
    const d = m / 1440;
    return `Wait ${d} ${d === 1 ? "day" : "days"}`;
  }
  if (m >= 60 && m % 60 === 0) {
    const h = m / 60;
    return `Wait ${h} ${h === 1 ? "hour" : "hours"}`;
  }
  return `Wait ${m} ${m === 1 ? "minute" : "minutes"}`;
}

export default function CRMWorkflowExperience(p: Props) {
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState("Builder");
  const [query, setQuery] = useState("");
  const [insert, setInsert] = useState<number | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [testThread, setTestThread] = useState("");
  const [testCompleted, setTestCompleted] = useState(false);
  const [testEnrollOpen, setTestEnrollOpen] = useState(false);
  const [testEnrollSearch, setTestEnrollSearch] = useState("");
  const [testEnrollThread, setTestEnrollThread] = useState("");
  const [testEnrollDone, setTestEnrollDone] = useState(false);
  const [waitUnits, setWaitUnits] = useState<Record<string, "minutes" | "hours" | "days">>({});
  const [logThreadFilter, setLogThreadFilter] = useState("");
  const [mergePickerOpen, setMergePickerOpen] = useState(false);

  // Right-hand inspector drawer state (step-level save like GoHighLevel)
  const [drawerMode, setDrawerMode] = useState<"none" | "trigger" | "step">("none");
  const [draftStep, setDraftStep] = useState<WorkflowStep | null>(null);
  const [draftStepIsNew, setDraftStepIsNew] = useState(false);
  const [draftInsertAfter, setDraftInsertAfter] = useState<number>(-1);
  const [drawerError, setDrawerError] = useState("");
  const [triggerDraft, setTriggerDraft] = useState<{
    id: string;
    isNew: boolean;
    type: WorkflowTrigger["type"];
    source: string;
    program: string;
    stage: string;
    tag: string;
    replied_to_workflow_id: string;
    contains_phrases: string;
    contact_has_tags: string;
  } | null>(null);
  const [saveNotice, setSaveNotice] = useState("");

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
  const tags = p.snapshot.records.filter(r => r.kind === "tag");
  const tagOptions: TagOption[] = tags.map(tag => ({ id: tag.id, name: String(tag.data.name || tag.id) }));
  const runs = p.snapshot.records.filter(r => r.kind === "run" && r.data.workflow_id === workflow?.id);
  const record = p.snapshot.records.find(r => r.id === workflow?.id);
  const history = Array.isArray(record?.data.history) ? record.data.history as Record<string, unknown>[] : [];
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

  const validTargets = (step: WorkflowStep, list: WorkflowStep[] = p.steps) =>
    !["branch", "reply_or_timeout"].includes(step.type) ||
    Boolean(step.yes && step.no && list.some(s => s.id === step.yes) && list.some(s => s.id === step.no) &&
      (!step.unknown || list.some(s => s.id === step.unknown)));

  const validateSingleStep = (step: WorkflowStep, list: WorkflowStep[]): string => {
    if (["task", "draft", "sms"].includes(step.type) && !String(step.text || "").trim()) {
      return step.type === "task" ? "Enter task instructions before saving this action." : "Enter message wording before saving this action.";
    }
    if (step.type === "email") {
      if (!String(step.subject || "").trim() || /[\r\n]/.test(String(step.subject || ""))) {
        return "Enter a single-line email subject before saving this action.";
      }
      if (!String(step.text || "").trim()) {
        return "Enter email body wording before saving this action.";
      }
    }
    if (["wait", "reply_or_timeout"].includes(step.type) && (!Number.isInteger(step.minutes) || Number(step.minutes) <= 0)) {
      return "Set a wait duration of at least 1 minute.";
    }
    if (step.type === "branch" && step.field === "contact_tag" && (!Array.isArray(step.tags) || step.tags.length === 0)) {
      return "Add at least one tag name for this condition.";
    }
    if (!validTargets(step, list)) {
      return "Choose valid branch targets before saving this action.";
    }
    return "";
  };

  const missingWording = p.steps.some(
    step =>
      (["task", "draft", "sms"].includes(step.type) && !String(step.text || "").trim()) ||
      (step.type === "email" && (!String(step.subject || "").trim() || !String(step.text || "").trim())),
  );
  const invalidWait = p.steps.some(step => ["wait", "reply_or_timeout"].includes(step.type) && (!Number.isInteger(step.minutes) || Number(step.minutes) <= 0));
  const invalidTargets = p.steps.some(step => !validTargets(step));
  const valid = Boolean(name.trim() && p.steps.length && !missingWording && !invalidWait && !invalidTargets);
  const saveBlocker = !name.trim()
    ? "Enter a workflow name above to save."
    : !p.steps.length
      ? "Add at least one action step and click Save action."
      : missingWording
        ? "One or more message/task steps need wording."
        : invalidWait
          ? "Set a wait duration of at least 1 minute."
          : invalidTargets
            ? "Choose valid branch targets before saving."
            : "";

  const isPublishedActive = Boolean(
    workflow && workflow.status === "published" && !workflow.pause_new && !workflow.pause_outbound,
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

  function setDraftWaitValue(step: WorkflowStep, displayVal: number, unit: "minutes" | "hours" | "days") {
    const mult = unit === "days" ? 1440 : unit === "hours" ? 60 : 1;
    setDraftStep({ ...step, minutes: Math.max(1, Math.round(displayVal * mult)) });
  }

  const closeDrawer = () => {
    setDrawerMode("none");
    setDraftStep(null);
    setDraftStepIsNew(false);
    setDrawerError("");
    setMergePickerOpen(false);
    setTriggerDraft(null);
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
      isNew,
      type: t.type,
      source: t.filters?.source || "",
      program: t.filters?.program || "",
      stage: t.filters?.stage || "",
      tag: t.filters?.tag || "",
      replied_to_workflow_id: t.filters?.replied_to_workflow_id || "",
      contains_phrases: (t.filters?.contains_phrases || []).join(", "),
      contact_has_tags: (t.filters?.contact_has_tags || []).join(", "),
    });
    setDraftStep(null);
    setDraftStepIsNew(false);
    setDrawerError("");
    setMergePickerOpen(false);
    setDrawerMode("trigger");
  };

  const saveTriggerDrawer = () => {
    if (!triggerDraft) return;
    const phrases = triggerDraft.contains_phrases
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    const hasTags = triggerDraft.contact_has_tags
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    const built: WorkflowTrigger = {
      id: triggerDraft.id,
      type: triggerDraft.type,
      filters: {
        ...(triggerDraft.source.trim() ? { source: triggerDraft.source.trim() } : {}),
        ...(triggerDraft.program.trim() ? { program: triggerDraft.program.trim() } : {}),
        ...(triggerDraft.stage.trim() ? { stage: triggerDraft.stage.trim() } : {}),
        ...(triggerDraft.tag.trim() ? { tag: triggerDraft.tag.trim() } : {}),
        ...(triggerDraft.type === "customer_replied" && triggerDraft.replied_to_workflow_id
          ? { replied_to_workflow_id: triggerDraft.replied_to_workflow_id }
          : {}),
        ...(triggerDraft.type === "customer_replied" && phrases.length > 0
          ? { contains_phrases: phrases }
          : {}),
        ...(triggerDraft.type === "customer_replied" && hasTags.length > 0
          ? { contact_has_tags: hasTags }
          : {}),
      },
    };
    const nextTriggers = triggerDraft.isNew
      ? [...workflowTriggers, built]
      : workflowTriggers.map(item => (item.id === built.id ? built : item));
    p.setValue("triggers", JSON.stringify(nextTriggers));
    if (nextTriggers[0]) {
      p.setValue("trigger", nextTriggers[0].type);
      p.setValue("filter_source", nextTriggers[0].filters?.source || "");
      p.setValue("filter_program", nextTriggers[0].filters?.program || "");
      p.setValue("filter_stage", nextTriggers[0].filters?.stage || "");
      p.setValue("filter_tag", nextTriggers[0].filters?.tag || "");
    }
    setTestCompleted(false);
    setSaveNotice("Trigger saved — click Save in the top right to save the workflow.");
    closeDrawer();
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
    setDraftStep({ ...step });
    setDraftStepIsNew(isNew);
    setDraftInsertAfter(insertAfter);
    setDrawerError("");
    setMergePickerOpen(false);
    setTriggerDraft(null);
    setDrawerMode("step");
  };

  const startAddStep = (type: WorkflowStep["type"], after: number) => {
    const kindMeta = kinds.find(k => k.type === type);
    const step: WorkflowStep = {
      id: crypto.randomUUID(),
      type,
      label: kindMeta?.label || type,
      ...(["wait", "reply_or_timeout"].includes(type) ? { minutes: 30 } : {}),
      ...(type === "branch" ? { field: "contact_tag", operator: "includes_any", tags: [] } : {}),
      ...(type === "remove_tag" ? { tags: [] } : {}),
      ...(type === "find_opportunity" ? { status: "Won" } : {}),
      ...(type === "email" ? { subject: "", text: "" } : {}),
      ...(["draft", "sms", "task", "reply_or_timeout"].includes(type) ? { text: "" } : {}),
    };
    setInsert(null);
    openStepDrawer(step, true, after);
  };

  const commitDraftStep = (): WorkflowStep[] | null => {
    if (!draftStep) return p.steps;
    const candidateSteps = draftStepIsNew
      ? (() => {
          const next = [...p.steps];
          next.splice(draftInsertAfter + 1, 0, draftStep);
          return next;
        })()
      : p.steps.map(s => (s.id === draftStep.id ? draftStep : s));
    const err = validateSingleStep(draftStep, candidateSteps);
    if (err) {
      setDrawerError(err);
      return null;
    }
    p.onSteps(candidateSteps);
    setTestCompleted(false);
    setSaveNotice("Action saved — click Save in the top right to save the workflow.");
    closeDrawer();
    return candidateSteps;
  };

  const deleteDraftStep = () => {
    if (!draftStep) return;
    if (!draftStepIsNew) {
      p.onSteps(p.steps.filter(s => s.id !== draftStep.id));
      setTestCompleted(false);
      setSaveNotice("Action removed — click Save in the top right to save the workflow.");
    }
    closeDrawer();
  };

  const handleWorkflowSave = async (): Promise<boolean> => {
    let stepsOverride: WorkflowStep[] | undefined;
    // If an action or trigger drawer is open, commit it first so the user's edits are never lost
    if (drawerMode === "step" && draftStep) {
      const committed = commitDraftStep();
      if (!committed) return false;
      stepsOverride = committed;
    } else if (drawerMode === "trigger" && triggerDraft) {
      saveTriggerDrawer();
      await new Promise(resolve => window.setTimeout(resolve, 20));
    }
    const ok = await p.onSave(stepsOverride);
    if (ok) {
      setSaveNotice("Workflow saved.");
    }
    return ok;
  };

  const handlePublishToggle = async () => {
    if (p.busy || p.readOnly || !p.onPublish) return;
    if (isPublishedActive) {
      if (!p.onTogglePause) return;
      const ok = await p.onTogglePause(true, true);
      if (ok) setSaveNotice("Workflow set to Draft (paused).");
      return;
    }
    let stepsOverride: WorkflowStep[] | undefined;
    // Switching ON -> Publish (save unsaved changes first if needed)
    if (drawerMode === "step" && draftStep) {
      const committed = commitDraftStep();
      if (!committed) return;
      stepsOverride = committed;
    } else if (drawerMode === "trigger" && triggerDraft) {
      saveTriggerDrawer();
      await new Promise(resolve => window.setTimeout(resolve, 20));
    }
    if (!valid && !stepsOverride) {
      setSaveNotice(saveBlocker || "Complete required workflow fields before publishing.");
      return;
    }
    if (!workflow || dirty || stepsOverride) {
      const saved = await p.onSave(stepsOverride);
      if (!saved) return;
    }
    const published = await p.onPublish();
    if (published) {
      setSaveNotice("Workflow published.");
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
    if (step.type === "wait") return formatWaitSummary(step.minutes);
    if (step.type === "tag") {
      const tagName = tagOptions.find(t => t.id === step.tag_id)?.name;
      return tagName ? `Add tag: ${tagName}` : "No tag selected yet";
    }
    if (step.type === "remove_tag") {
      const names = (step.tags || []).filter(Boolean);
      const legacyName = step.tag_id ? tagOptions.find(t => t.id === step.tag_id)?.name || step.tag_id : "";
      const all = [...names, ...(legacyName && !names.includes(legacyName) ? [legacyName] : [])];
      return all.length ? `Remove: ${all.join(", ")}` : "No tags selected to remove";
    }
    if (step.type === "find_opportunity") {
      return step.status ? `Find ${step.status} opportunity` : "Find any opportunity";
    }
    if (step.type === "email") {
      return step.subject?.trim() ? `Subject: ${step.subject.trim()}` : "Click to set subject & body…";
    }
    if (step.type === "sms" || step.type === "draft" || step.type === "task") {
      return step.text?.trim() ? step.text.trim() : "Click to add wording…";
    }
    if (step.type === "branch") {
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
    if (step.type === "exit") return "End this workflow run";
    return "";
  };

  const insertControl = (index: number) => (
    <div className="cg-node-wrap">
      <div className="cg-line" />
      <button
        type="button"
        className="cg-plus"
        aria-label={index < 0 ? "Add first action" : `Add action after step ${index + 1}`}
        disabled={p.readOnly || p.busy}
        onClick={() => setInsert(insert === index ? null : index)}
      >
        +
      </button>
      {insert === index && (
        <div className="cg-actions" aria-label="Choose action type" style={{ justifyContent: "center", marginTop: 8 }}>
          {kinds.map(kind => (
            <button type="button" className="cg-button" key={kind.type} onClick={() => startAddStep(kind.type, index)}>
              {kind.label}
            </button>
          ))}
        </div>
      )}
      <div className="cg-line" />
    </div>
  );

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

  return (
    <section className="crm-ghl-live" aria-label="Workflow workspace">
      {!editing ? (
        <>
          <header className="cg-heading">
            <div>
              <span className="cg-eyebrow">{p.state.location.name} · Automation</span>
              <h1>Workflows</h1>
              <p>Clear, reviewable follow-up rules for the front desk team.</p>
            </div>
            <button className="cg-button primary" disabled={p.readOnly || p.busy} onClick={() => choose("__new__")}>
              <Plus size={16} /> Create workflow
            </button>
          </header>
          <div className="cg-toolbar">
            <label className="cg-search">
              <input aria-label="Search workflows" placeholder="Search workflows" value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            <span className="cg-count">{p.snapshot.workflows.length + 1} workflows</span>
          </div>
          <div className="cg-table-wrap">
            <table className="cg-table">
              <thead>
                <tr>
                  <th>Workflow name</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {"location inquiry follow-up".includes(query.toLowerCase()) && (
                  <tr>
                    <td>
                      <strong>Location inquiry follow-up</strong>
                      <small>Built-in sequence · v{p.state.workflow.version}</small>
                    </td>
                    <td>New inquiry</td>
                    <td>{p.state.workflow.enabled ? "Enabled" : "Paused"}</td>
                    <td>
                      <button className="cg-button" onClick={p.onOpenLocationWorkflow}>Open location workflow</button>
                    </td>
                  </tr>
                )}
                {p.snapshot.workflows
                  .filter(w => `${w.name} ${w.trigger} ${w.status}`.toLowerCase().includes(query.toLowerCase()))
                  .map(w => (
                    <tr key={w.id}>
                      <td>
                        <strong>{w.name}</strong>
                        <small>{w.steps.length} steps · v{w.version}</small>
                      </td>
                      <td>{triggers.find(t => t[0] === w.trigger)?.[1] || w.trigger}</td>
                      <td>
                        {w.status === "published" && !w.pause_new && !w.pause_outbound ? "Published" : w.status}
                        <small>
                          {w.pause_new ? "New runs paused" : "New runs enabled"} · {w.pause_outbound ? "Outbound paused" : "Outbound enabled"}
                        </small>
                      </td>
                      <td>
                        <button className="cg-button" onClick={() => choose(w.id)}>Open builder</button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          {/* Persistent Workflow-Level Header Bar (visible across Builder, Settings, History, Logs) */}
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
                disabled={p.busy || !workflow || dirty}
                title={dirty ? "Save workflow before testing" : "Simulate this saved workflow"}
                onClick={() => { setTestOpen(true); setTestCompleted(false); }}
              >
                Test workflow
              </button>
              {p.onEnroll && (
                <button
                  type="button"
                  className="cg-button"
                  disabled={p.busy || p.readOnly || !workflow || workflow.status !== "published" || dirty}
                  title={!workflow || workflow.status !== "published" ? "Publish this workflow first to test-enroll a contact" : "Enroll 1 test contact into this published workflow"}
                  onClick={() => { setTestEnrollOpen(true); setTestEnrollDone(false); setTestEnrollSearch(""); }}
                >
                  Test Enroll (1 Contact)
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={isPublishedActive}
                aria-label={isPublishedActive ? "Workflow is published; click to switch to draft" : "Workflow is draft; click to publish"}
                className={`cg-wf-publish-toggle${p.busy || p.readOnly || !p.onPublish || (!isPublishedActive && !valid && drawerMode === "none") ? " disabled" : ""}`}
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
                disabled={p.busy || p.readOnly || (!dirty && drawerMode === "none") || (!valid && drawerMode === "none")}
                title={saveBlocker || (dirty ? "Save all workflow changes" : "All changes saved")}
                onClick={() => void handleWorkflowSave()}
              >
                {p.busy ? "Saving…" : "Save"}
                {(dirty || drawerMode !== "none") && <span className="cg-unsaved-dot" aria-label="Unsaved changes" />}
              </button>
            </div>
          </div>

          {(saveBlocker || saveNotice) && (
            <div className="cg-notice" style={{ marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span>{saveBlocker || saveNotice}</span>
              {saveNotice && !saveBlocker && (
                <button type="button" className="cg-button" style={{ minHeight: 24, padding: "2px 8px", fontSize: 11 }} onClick={() => setSaveNotice("")}>
                  Dismiss
                </button>
              )}
            </div>
          )}

          <div className="cg-tabs" role="tablist">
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

          {tab === "Builder" ? (
            <div className={`cg-wf-workspace${drawerMode !== "none" ? " has-drawer" : ""}`}>
              <div className="cg-canvas">
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", width: "100%", maxWidth: 780 }}>
                  {workflowTriggers.map((trig, idx) => {
                    const trigLabel = triggers.find(t => t[0] === trig.type)?.[1] || trig.type;
                    const repliedWf = trig.filters?.replied_to_workflow_id
                      ? p.snapshot.workflows.find(w => w.id === trig.filters?.replied_to_workflow_id)?.name
                      : "";
                    const summaryParts: string[] = [];
                    if (repliedWf) summaryParts.push(`Workflow: ${repliedWf}`);
                    if (trig.filters?.contains_phrases?.length) summaryParts.push(`Phrases: ${trig.filters.contains_phrases.join(", ")}`);
                    if (trig.filters?.contact_has_tags?.length) summaryParts.push(`Tags: ${trig.filters.contact_has_tags.join(", ")}`);
                    if (trig.filters?.stage) summaryParts.push(`Stage: ${trig.filters.stage}`);
                    if (trig.filters?.tag) summaryParts.push(`Tag: ${trig.filters.tag}`);
                    const isSelected = drawerMode === "trigger" && triggerDraft?.id === trig.id;
                    return (
                      <div key={trig.id} style={{ flex: "1 1 240px", maxWidth: 340 }}>
                        <button
                          type="button"
                          className={`cg-node-card${isSelected ? " selected" : ""}`}
                          onClick={() => openTriggerDrawer(trig, false)}
                        >
                          <div className="cg-node-card-head">
                            <span className="cg-node-card-title">
                              <span>Trigger {workflowTriggers.length > 1 ? idx + 1 : ""}</span>
                              <span className="cg-node-badge">{trigLabel}</span>
                            </span>
                            <span className="cg-count" style={{ fontSize: 11 }}>Edit</span>
                          </div>
                          <p className="cg-node-preview">
                            {summaryParts.length ? summaryParts.join(" · ") : `Starts when: ${trigLabel}`}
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

                {p.steps.map((step, index) => {
                  const kindMeta = kinds.find(k => k.type === step.type);
                  const isSelected = drawerMode === "step" && draftStep?.id === step.id;
                  const stepErr = validateSingleStep(step, p.steps);
                  return (
                    <div key={step.id} className="cg-node-wrap">
                      <button
                        type="button"
                        className={`cg-node-card${isSelected ? " selected" : ""}${stepErr ? " invalid" : ""}`}
                        onClick={() => openStepDrawer(step, false)}
                      >
                        <div className="cg-node-card-head">
                          <span className="cg-node-card-title">
                            <span>{step.label || kindMeta?.label || step.type}</span>
                            <span className="cg-node-badge">Step {index + 1}</span>
                          </span>
                          <span className="cg-count" style={{ fontSize: 11 }}>{kindMeta?.label || step.type}</span>
                        </div>
                        <p className="cg-node-preview">{stepErr || stepSummary(step)}</p>
                      </button>
                      {insertControl(index)}
                    </div>
                  );
                })}

                {!p.steps.length && (
                  <p className="cg-empty">Click + above to add your first action, then click Save action.</p>
                )}
              </div>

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
                        {triggers.map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                      </select>
                    </label>
                    {triggerDraft.type === "customer_replied" ? (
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
                        </label>
                        <label>
                          Contains phrases (comma-separated, case-insensitive)
                          <input
                            aria-label="Contains phrases"
                            placeholder="yes, start, interested"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.contains_phrases}
                            onChange={e => setTriggerDraft({ ...triggerDraft, contains_phrases: e.target.value })}
                          />
                          <small style={{ color: "var(--cg-muted)" }}>Fires if the inbound SMS contains any listed phrase. Leave blank to match any reply.</small>
                        </label>
                        <label>
                          Contact has tags (comma-separated, all required)
                          <input
                            aria-label="Contact has tags"
                            placeholder="fitt-bot"
                            disabled={p.readOnly || p.busy}
                            value={triggerDraft.contact_has_tags}
                            onChange={e => setTriggerDraft({ ...triggerDraft, contact_has_tags: e.target.value })}
                          />
                        </label>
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
                          value={triggerDraft.tag}
                          valueMode="name"
                          tags={tagOptions}
                          disabled={p.readOnly || p.busy}
                          placeholder="Search or type a new tag…"
                          onSelect={next => setTriggerDraft({ ...triggerDraft, tag: next })}
                          onCreateTag={p.onCreateTag}
                        />
                        <small style={{ color: "var(--cg-muted)" }}>Leave blank to match any value. Filters apply before enrollment.</small>
                      </>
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
                      <button type="button" className="cg-button primary" disabled={p.readOnly || p.busy} onClick={saveTriggerDrawer}>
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
                    <button type="button" className="cg-button" aria-label="Close action editor" onClick={closeDrawer}>
                      <X size={15} />
                    </button>
                  </div>

                  <div className="cg-wf-drawer-body">
                    <label>
                      ACTION NAME
                      <input
                        aria-label="Action name"
                        value={draftStep.label ?? ""}
                        placeholder={kinds.find(k => k.type === draftStep.type)?.label || draftStep.type}
                        disabled={p.readOnly || p.busy}
                        onChange={e => { setDraftStep({ ...draftStep, label: e.target.value }); setDrawerError(""); }}
                      />
                    </label>

                    {["wait", "reply_or_timeout"].includes(draftStep.type) && (
                      <div className="cg-wait-row">
                        <label style={{ flex: 1 }}>
                          Wait duration
                          <input
                            aria-label="Wait amount"
                            type="number"
                            min={1}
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

                    {draftStep.type === "email" && (
                      <>
                        <label>
                          EMAIL SUBJECT
                          <input
                            aria-label="Email subject"
                            placeholder="Quick update from {{location.name}}"
                            value={draftStep.subject ?? ""}
                            disabled={p.readOnly || p.busy}
                            onChange={e => { setDraftStep({ ...draftStep, subject: e.target.value }); setDrawerError(""); }}
                          />
                        </label>
                        <label>
                          EMAIL BODY
                          <textarea
                            aria-label="Email body"
                            placeholder="Hi {{contact.first_name}}, …"
                            value={draftStep.text ?? ""}
                            disabled={p.readOnly || p.busy}
                            onChange={e => { setDraftStep({ ...draftStep, text: e.target.value }); setDrawerError(""); }}
                          />
                        </label>
                      </>
                    )}

                    {["task", "draft", "sms", "reply_or_timeout"].includes(draftStep.type) && (
                      <label>
                        {draftStep.type === "task" ? "TASK INSTRUCTIONS" : "MESSAGE WORDING"}
                        <textarea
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
                              text={draftStep.text ?? ""}
                              onChange={nextText => { setDraftStep({ ...draftStep, text: nextText }); setDrawerError(""); }}
                              contactOptions={mergeContactOptions}
                              opportunityOptions={mergeOpportunityOptions}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {draftStep.type === "find_opportunity" && (
                      <>
                        <label>
                          OPPORTUNITY STATUS
                          <select
                            aria-label="Opportunity status filter"
                            value={draftStep.status || ""}
                            disabled={p.readOnly || p.busy}
                            onChange={e => setDraftStep({ ...draftStep, status: e.target.value || undefined })}
                          >
                            <option value="">Any status</option>
                            <option value="Won">Won</option>
                            <option value="Open">Open</option>
                            <option value="Lost">Lost</option>
                            <option value="Abandoned">Abandoned</option>
                          </select>
                        </label>
                        <label>
                          PIPELINE ID (OPTIONAL)
                          <input
                            placeholder="Leave blank for any pipeline"
                            value={draftStep.pipeline_id || ""}
                            disabled={p.readOnly || p.busy}
                            onChange={e => setDraftStep({ ...draftStep, pipeline_id: e.target.value.trim() || undefined })}
                          />
                        </label>
                        <label>
                          STAGE ID (OPTIONAL)
                          <input
                            placeholder="Leave blank for any stage"
                            value={draftStep.stage_id || ""}
                            disabled={p.readOnly || p.busy}
                            onChange={e => setDraftStep({ ...draftStep, stage_id: e.target.value.trim() || undefined })}
                          />
                        </label>
                      </>
                    )}

                    {draftStep.type === "branch" && (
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
                            <label>
                              TAG NAMES (COMMA-SEPARATED)
                              <input
                                aria-label="Condition tag names"
                                placeholder="Won, Member, Booked, Showed, No-show, Canceled"
                                value={(draftStep.tags || []).join(", ")}
                                disabled={p.readOnly || p.busy}
                                onChange={e => {
                                  const nextTags = e.target.value.split(",").map(s => s.trim()).filter(Boolean);
                                  setDraftStep({ ...draftStep, tags: nextTags });
                                  setDrawerError("");
                                }}
                              />
                            </label>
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

                    {["branch", "reply_or_timeout"].includes(draftStep.type) && (
                      <>
                        {drawerTargetSelect(draftStep, "yes", draftStep.type === "branch" ? "If yes" : "If contact replies")}
                        {drawerTargetSelect(draftStep, "no", draftStep.type === "branch" ? "If no" : "If time expires")}
                        {drawerTargetSelect(draftStep, "unknown", "If unknown")}
                      </>
                    )}

                    {draftStep.type === "tag" && (
                      <WorkflowTagPicker
                        label="TAGS"
                        value={draftStep.tag_id || ""}
                        valueMode="id"
                        tags={tagOptions}
                        disabled={p.readOnly || p.busy}
                        placeholder="Search or type a new tag…"
                        onSelect={next => { setDraftStep({ ...draftStep, tag_id: next }); setDrawerError(""); }}
                        onCreateTag={p.onCreateTag}
                      />
                    )}

                    {draftStep.type === "remove_tag" && (
                      <label>
                        TAGS TO REMOVE (COMMA-SEPARATED NAMES)
                        <input
                          aria-label="Tags to remove"
                          placeholder="e.g. cold-lead, fitt-bot"
                          value={(draftStep.tags || []).join(", ")}
                          disabled={p.readOnly || p.busy}
                          onChange={e => {
                            const nextTags = e.target.value.split(",").map(s => s.trim()).filter(Boolean);
                            setDraftStep({ ...draftStep, tags: nextTags });
                            setDrawerError("");
                          }}
                        />
                        <small style={{ color: "var(--cg-muted)" }}>Deletes matching contact taggings when this step executes.</small>
                      </label>
                    )}

                    {draftStep.type === "exit" && <p style={{ margin: 0, color: "var(--cg-muted)" }}>Ends this workflow run for the contact.</p>}
                    {draftStep.type === "sms" && <small style={{ color: "var(--cg-muted)" }}>Sending remains subject to DND (STOP), time window, and location transport policy.</small>}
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
                      <button type="button" className="cg-button" onClick={closeDrawer}>Cancel</button>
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
                    value={p.value("filter_tag", workflow?.filters?.tag || "")}
                    valueMode="name"
                    tags={tagOptions}
                    disabled={p.readOnly || p.busy}
                    placeholder="Search or type a new tag…"
                    onSelect={next => p.setValue("filter_tag", next)}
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
          ) : (
            <div className="cg-panel cg-history">
              <h2>{tab}</h2>
              {tab === "Enrollment history" ? (
                runs.length ? (
                  runs.map(run => (
                    <article key={run.id}>
                      <strong>{String(run.data.status || "Unknown")}</strong>
                      <p>{String(run.data.reason || "No reason recorded")}</p>
                      <small>{new Date(run.updated_at).toLocaleString()}</small>
                    </article>
                  ))
                ) : (
                  <p>No persisted enrollments for this workflow.</p>
                )
              ) : (
                (() => {
                  const filteredRuns = logThreadFilter
                    ? runs.filter(run => String(run.data.thread_id || "") === logThreadFilter)
                    : runs;
                  const matchedThread = logThreadFilter ? p.state.threads.find(t => t.id === logThreadFilter) : undefined;
                  return (
                    <>
                      {logThreadFilter && (
                        <div className="cg-notice" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                          <span>
                            Showing execution logs for{" "}
                            <strong>
                              {matchedThread ? `${matchedThread.parent}${matchedThread.athlete ? ` · ${matchedThread.athlete}` : ""}` : `contact thread ${logThreadFilter.slice(-8)}`}
                            </strong>
                          </span>
                          <button type="button" className="cg-button" onClick={() => setLogThreadFilter("")}>Show all logs</button>
                        </div>
                      )}
                      {!logThreadFilter && history.map((entry, index) => (
                        <article key={index}>
                          <strong>Published version {String(entry.version || "")}</strong>
                          <p>{String(entry.published_at || "")}</p>
                        </article>
                      ))}
                      {filteredRuns.map(run => {
                        const runThread = p.state.threads.find(t => t.id === String(run.data.thread_id || ""));
                        const runHistory = Array.isArray(run.data.history) ? run.data.history as Record<string, unknown>[] : [];
                        return (
                          <article key={run.id}>
                            <strong>{String(run.data.status || "Unknown")}{runThread ? ` · ${runThread.parent}` : ""}</strong>
                            <p>{String(run.data.reason || run.data.exit_reason || "No execution detail recorded")}</p>
                            <small>{new Date(run.updated_at).toLocaleString()}{run.data.cursor ? ` · Step: ${String(run.data.cursor)}` : ""}</small>
                            {runHistory.length > 0 && (
                              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 11 }}>
                                {runHistory.map((step, i) => (
                                  <li key={i}>
                                    {String(step.step || step.type || step.action || "Step")}: {String(step.result || step.status || "")}
                                    {step.at ? ` (${new Date(String(step.at)).toLocaleString()})` : ""}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </article>
                        );
                      })}
                      {!filteredRuns.length && (logThreadFilter || !history.length) && (
                        <p>{logThreadFilter ? "No execution log records found for this contact in this workflow." : "No execution records have been persisted for this workflow."}</p>
                      )}
                      <small>This view shows persisted run summaries and publication history, not invented per-step delivery events.</small>
                    </>
                  );
                })()
              )}
            </div>
          )}
        </>
      )}

      {testOpen && (
        <CRMExperienceDialog label="Test workflow" busy={p.busy} onClose={() => setTestOpen(false)}>
          {p.feedback}
          <h2>Test saved workflow</h2>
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
