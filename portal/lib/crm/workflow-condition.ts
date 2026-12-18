import type {
  ConditionBranch,
  ConditionRule,
  ConditionRuleField,
  ConditionRuleOperator,
  ConditionSegment,
  WorkflowStep,
} from "./suite-types";

export const CONDITION_OPERATOR_META: Record<
  ConditionRuleOperator,
  { label: string; summaryVerb: string; helperText: string }
> = {
  includes: {
    label: "Includes",
    summaryVerb: "includes",
    helperText: "The condition will be true if all of the selected tags are added to the contact",
  },
  does_not_include: {
    label: "Does not include",
    summaryVerb: "does not include",
    helperText: "The condition will be true if any of the selected tags is not added to the contact",
  },
  on_or_after: {
    label: "Is on or after",
    summaryVerb: "is on or after",
    helperText: "The condition will be true at or after the selected time in the location timezone",
  },
  on_or_before: {
    label: "Is on or before",
    summaryVerb: "is on or before",
    helperText: "The condition will be true at or before the selected time in the location timezone",
  },
  between: {
    label: "Is between",
    summaryVerb: "is between",
    helperText: "The condition will be true when the location time falls within the selected range",
  },
};

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const TIME_OF_DAY_OPTIONS: Array<{ value: string; label: string }> = (() => {
  const opts: Array<{ value: string; label: string }> = [];
  for (let h = 0; h < 24; h += 1) {
    for (let m = 0; m < 60; m += 15) {
      const hh = String(h).padStart(2, "0");
      const mm = String(m).padStart(2, "0");
      const value = `${hh}:${mm}`;
      opts.push({ value, label: formatTime12h(value) });
    }
  }
  return opts;
})();

export const CURRENT_HOUR_OPTIONS: Array<{ value: string; label: string }> = (() => {
  const opts: Array<{ value: string; label: string }> = [];
  for (let h = 0; h < 24; h += 1) {
    const value = `${String(h).padStart(2, "0")}:00`;
    opts.push({ value, label: formatTime12h(value) });
  }
  return opts;
})();

export function formatTime12h(hhmm: string | undefined): string {
  const raw = (hhmm || "").trim();
  const m = raw.match(HHMM_RE);
  if (!m) return raw || "—";
  const h24 = Number(m[1]);
  const mins = m[2];
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mins} ${suffix}`;
}

export function parseTimeToMinutes(hhmm: string | undefined): number | null {
  const m = (hhmm || "").trim().match(HHMM_RE);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function parseTimeToHour(hhmm: string | undefined): number | null {
  const m = (hhmm || "").trim().match(HHMM_RE);
  if (!m) return null;
  return Number(m[1]);
}

export function normalizeToWholeHour(hhmm: string | undefined, fallback = "07:00"): string {
  const hour = parseTimeToHour(hhmm);
  if (hour === null) return fallback;
  return `${String(hour).padStart(2, "0")}:00`;
}

export function formatHourEnd12h(hhmm: string | undefined): string {
  const hour = parseTimeToHour(hhmm);
  if (hour === null) return "—";
  const suffix = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(h12).padStart(2, "0")}:59:59 ${suffix}`;
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultConditionRule(
  operator: ConditionRuleOperator = "includes",
  tags: string[] = [],
  field: ConditionRuleField = "tags",
): ConditionRule {
  if (field === "current_hour") {
    const normalizedOp: ConditionRuleOperator =
      operator === "on_or_before" || operator === "between" ? operator : "on_or_after";
    return {
      id: makeId("rule"),
      field: "current_hour",
      operator: normalizedOp,
      time: normalizedOp === "on_or_before" ? "11:00" : "07:00",
      ...(normalizedOp === "between" ? { end_time: "11:00" } : {}),
    };
  }
  if (field === "time_of_day") {
    return {
      id: makeId("rule"),
      field: "time_of_day",
      operator: operator === "on_or_before" || operator === "between" ? operator : "on_or_after",
      time: operator === "on_or_before" ? "09:00" : "20:00",
      ...(operator === "between" ? { end_time: "20:00" } : {}),
    };
  }
  return {
    id: makeId("rule"),
    field: "tags",
    operator: operator === "does_not_include" ? "does_not_include" : "includes",
    tags,
  };
}

export function createMorningAfternoonEveningRecipe(): {
  label: string;
  branches: ConditionBranch[];
  none_label: string;
} {
  return {
    label: "Morning / Afternoon / Evening",
    branches: [
      {
        id: makeId("br"),
        name: "Morning",
        segments: [
          {
            id: makeId("seg"),
            combinator: "and",
            rules: [
              {
                id: makeId("rule"),
                field: "current_hour",
                operator: "on_or_after",
                time: "07:00",
              },
              {
                id: makeId("rule"),
                field: "current_hour",
                operator: "on_or_before",
                time: "11:00",
              },
            ],
          },
        ],
        target: "",
      },
      {
        id: makeId("br"),
        name: "Afternoon",
        segments: [
          {
            id: makeId("seg"),
            combinator: "and",
            rules: [
              {
                id: makeId("rule"),
                field: "current_hour",
                operator: "on_or_after",
                time: "12:00",
              },
              {
                id: makeId("rule"),
                field: "current_hour",
                operator: "on_or_before",
                time: "17:00",
              },
            ],
          },
        ],
        target: "",
      },
      {
        id: makeId("br"),
        name: "Evening",
        segments: [
          {
            id: makeId("seg"),
            combinator: "and",
            rules: [
              {
                id: makeId("rule"),
                field: "current_hour",
                operator: "on_or_after",
                time: "18:00",
              },
              {
                id: makeId("rule"),
                field: "current_hour",
                operator: "on_or_before",
                time: "20:00",
              },
            ],
          },
        ],
        target: "",
      },
    ],
    none_label: "None",
  };
}

export function applyConditionRecipe(
  baseline: WorkflowStep,
  recipe: { label: string; branches: ConditionBranch[]; none_label: string },
): WorkflowStep {
  const previous = getConditionBranches(baseline);
  const branches = recipe.branches.map((branch, index) => ({
    ...branch,
    target: (previous[index]?.target || "").trim(),
  }));
  const extras = previous
    .slice(branches.length)
    .map(branch => (branch.target || "").trim())
    .filter(target => target && target !== "__end__");
  if (branches.length > 0 && extras.length > 0 && !(branches[branches.length - 1].target || "").trim()) {
    branches[branches.length - 1] = { ...branches[branches.length - 1], target: extras[0] };
  }
  return {
    ...baseline,
    label: baseline.label?.trim() ? baseline.label : recipe.label,
    branches,
    none_label: recipe.none_label || baseline.none_label,
    none_target: baseline.none_target,
    next: baseline.next,
  };
}

export function createOutsideBusinessHoursRecipe(): {
  label: string;
  branches: ConditionBranch[];
  none_label: string;
} {
  return {
    label: "Did They Opt In Outside Of Biz Hours?",
    branches: [
      {
        id: makeId("br"),
        name: "After Hours (Evening)",
        segments: [
          {
            id: makeId("seg"),
            combinator: "and",
            rules: [
              {
                id: makeId("rule"),
                field: "time_of_day",
                operator: "on_or_after",
                time: "20:00",
              },
            ],
          },
        ],
        target: "",
      },
      {
        id: makeId("br"),
        name: "After Hours (Early Morning)",
        segments: [
          {
            id: makeId("seg"),
            combinator: "and",
            rules: [
              {
                id: makeId("rule"),
                field: "time_of_day",
                operator: "on_or_before",
                time: "09:00",
              },
            ],
          },
        ],
        target: "",
      },
    ],
    none_label: "During Business Hours",
  };
}

export function createDefaultConditionSegment(
  operator: ConditionRuleOperator = "includes",
  tags: string[] = [],
): ConditionSegment {
  return {
    id: makeId("seg"),
    combinator: "and",
    rules: [createDefaultConditionRule(operator, tags)],
  };
}

export function createDefaultConditionBranch(name = "Branch"): ConditionBranch {
  return {
    id: makeId("br"),
    name,
    segments: [createDefaultConditionSegment()],
    target: "",
  };
}

export function isStructuredConditionStep(step: WorkflowStep): boolean {
  return step.type === "branch" && Array.isArray(step.branches) && step.branches.length > 0;
}

export function isReplyOrTimeoutStep(step: WorkflowStep): boolean {
  return step.type === "reply_or_timeout";
}

export function isBranchForkStep(step: WorkflowStep): boolean {
  return isStructuredConditionStep(step) || isReplyOrTimeoutStep(step);
}

export function validateReplyOrTimeoutStep(step: WorkflowStep, allSteps: WorkflowStep[]): string | null {
  if (!isReplyOrTimeoutStep(step)) return null;
  const validIds = new Set(allSteps.map(s => s.id));
  const checkTarget = (raw: string | undefined, branchLabel: string): string | null => {
    const t = (raw || "").trim();
    if (!t || t === END_SENTINEL) return null;
    if (!validIds.has(t)) {
      return `${branchLabel} branch points to a deleted step.`;
    }
    return null;
  };
  return (
    checkTarget(step.yes, "Replied") ||
    checkTarget(step.no, "Timed out") ||
    checkTarget(step.unknown, "Unknown")
  );
}

export function getConditionBranches(step: WorkflowStep): ConditionBranch[] {
  if (Array.isArray(step.branches) && step.branches.length > 0) {
    return step.branches;
  }
  if (step.type === "branch" && step.field === "contact_tag") {
    const op: ConditionRuleOperator =
      step.operator === "excludes_all" || step.operator === "does_not_include"
        ? "does_not_include"
        : "includes";
    return [
      {
        id: "legacy-branch-1",
        name: "Branch",
        segments: [
          {
            id: "legacy-seg-1",
            combinator: "and",
            rules: [
              {
                id: "legacy-rule-1",
                field: "tags",
                operator: op,
                tags: Array.isArray(step.tags) ? step.tags : [],
              },
            ],
          },
        ],
        target: step.yes || "",
      },
    ];
  }
  return [createDefaultConditionBranch("Branch")];
}

export function formatConditionRuleSummary(rule: ConditionRule): string {
  if (rule.field === "reply_intent") {
    const expected = (rule.equals || "positive").trim().toLowerCase() === "negative" ? "negative" : "positive";
    return `If reply intent is ${expected}`;
  }
  if (rule.field === "current_hour") {
    const startLabel = formatTime12h(rule.time);
    if (rule.operator === "between") {
      return `If "Current hour" is between "${startLabel}" and "${formatTime12h(rule.end_time)}"`;
    }
    const verb = rule.operator === "on_or_before" ? "is on or before" : "is on or after";
    return `If "Current hour" ${verb} "${startLabel}"`;
  }
  if (rule.field === "time_of_day") {
    const startLabel = formatTime12h(rule.time);
    if (rule.operator === "between") {
      return `If "Time of the day" is between "${startLabel}" and "${formatTime12h(rule.end_time)}"`;
    }
    const verb = rule.operator === "on_or_before" ? "is on or before" : "is on or after";
    return `If "Time of the day" ${verb} "${startLabel}"`;
  }
  const meta = CONDITION_OPERATOR_META[rule.operator] || CONDITION_OPERATOR_META.includes;
  const cleanTags = (rule.tags || []).map(t => t.trim()).filter(Boolean);
  if (cleanTags.length === 0) {
    return `If "Tags" ${meta.summaryVerb} …`;
  }
  const quoted = cleanTags.map(t => `"${t}"`).join(", ");
  return `If "Tags" ${meta.summaryVerb} ${quoted}`;
}

export function formatConditionBranchSummary(branch: ConditionBranch): string {
  const segSummaries = (branch.segments || [])
    .map(seg => {
      const ruleSummaries = (seg.rules || []).map(formatConditionRuleSummary);
      if (ruleSummaries.length === 0) return "";
      const joiner = seg.combinator === "or" ? " OR " : " AND ";
      return ruleSummaries.join(joiner);
    })
    .filter(Boolean);
  return segSummaries.length > 0 ? segSummaries.join(" OR ") : "No conditions configured";
}

export function formatConditionStepSummary(step: WorkflowStep): string {
  const branches = getConditionBranches(step);
  if (branches.length === 1) {
    return formatConditionBranchSummary(branches[0]);
  }
  return `${branches.length} branches · ${formatConditionBranchSummary(branches[0])}`;
}

export function validateConditionStep(step: WorkflowStep, allSteps: WorkflowStep[]): string | null {
  if (!isStructuredConditionStep(step)) return null;
  const validIds = new Set(allSteps.map(s => s.id));
  const branches = step.branches || [];
  if (branches.length === 0) {
    return "Add at least one branch.";
  }
  for (const br of branches) {
    if (!br.name || !br.name.trim()) {
      return "Every branch requires a name.";
    }
    if (!Array.isArray(br.segments) || br.segments.length === 0) {
      return `Branch "${br.name}" requires at least one condition segment.`;
    }
    for (const seg of br.segments) {
      if (!Array.isArray(seg.rules) || seg.rules.length === 0) {
        return `Branch "${br.name}" has an empty segment.`;
      }
      for (const rule of seg.rules) {
        if (rule.field === "reply_intent") {
          const expected = (rule.equals || "").trim().toLowerCase();
          if (expected !== "positive" && expected !== "negative") {
            return `Choose positive or negative reply intent for "${br.name}".`;
          }
          continue;
        }
        if (rule.field === "time_of_day" || rule.field === "current_hour") {
          if (rule.operator !== "on_or_after" && rule.operator !== "on_or_before" && rule.operator !== "between") {
            return `Unsupported time operator on branch "${br.name}".`;
          }
          if (parseTimeToMinutes(rule.time) === null) {
            return `Select a valid ${rule.field === "current_hour" ? "hour" : "time"} for "${br.name}".`;
          }
          if (rule.operator === "between" && parseTimeToMinutes(rule.end_time) === null) {
            return `Select a valid end ${rule.field === "current_hour" ? "hour" : "time"} for "${br.name}".`;
          }
        } else {
          if (rule.operator !== "includes" && rule.operator !== "does_not_include") {
            return `Unsupported operator on branch "${br.name}".`;
          }
          const cleanTags = (rule.tags || []).map(t => t.trim()).filter(Boolean);
          if (cleanTags.length === 0) {
            return `Select at least one tag for "${br.name}".`;
          }
        }
      }
    }
    if (br.target && br.target.trim() && !validIds.has(br.target.trim())) {
      return `Branch "${br.name}" points to a deleted step.`;
    }
  }
  if (step.none_target && step.none_target.trim() && !validIds.has(step.none_target.trim())) {
    return "None branch points to a deleted step.";
  }
  return null;
}

export function evaluateConditionRule(
  rule: ConditionRule,
  contactTags: string[],
  nowLocalMinutes?: number,
  replyIntent?: string | null,
): boolean {
  if (rule.field === "reply_intent") {
    const expected = (rule.equals || "positive").trim().toLowerCase();
    return (replyIntent || "neutral").trim().toLowerCase() === expected;
  }
  if (rule.field === "current_hour") {
    const startHour = parseTimeToHour(rule.time);
    if (startHour === null) return false;
    const currentHour =
      typeof nowLocalMinutes === "number"
        ? Math.floor((((nowLocalMinutes % 1440) + 1440) % 1440) / 60)
        : new Date().getHours();
    if (rule.operator === "on_or_before") {
      return currentHour <= startHour;
    }
    if (rule.operator === "between") {
      const endHour = parseTimeToHour(rule.end_time);
      if (endHour === null) return false;
      return startHour <= endHour
        ? currentHour >= startHour && currentHour <= endHour
        : currentHour >= startHour || currentHour <= endHour;
    }
    return currentHour >= startHour;
  }
  if (rule.field === "time_of_day") {
    const startMin = parseTimeToMinutes(rule.time);
    if (startMin === null) return false;
    const currentMin =
      typeof nowLocalMinutes === "number"
        ? nowLocalMinutes
        : new Date().getHours() * 60 + new Date().getMinutes();
    if (rule.operator === "on_or_before") {
      return currentMin <= startMin;
    }
    if (rule.operator === "between") {
      const endMin = parseTimeToMinutes(rule.end_time);
      if (endMin === null) return false;
      return startMin <= endMin
        ? currentMin >= startMin && currentMin <= endMin
        : currentMin >= startMin || currentMin <= endMin;
    }
    return currentMin >= startMin;
  }
  const contactSet = new Set(contactTags.map(t => t.trim().toLowerCase()).filter(Boolean));
  const required = (rule.tags || []).map(t => t.trim().toLowerCase()).filter(Boolean);
  if (required.length === 0) return false;
  const hasAll = required.every(tag => contactSet.has(tag));
  if (rule.operator === "does_not_include") {
    // True if ANY selected tag is not added to the contact
    return !hasAll;
  }
  // Includes: True if ALL selected tags are added to the contact
  return hasAll;
}

export function evaluateConditionBranch(
  branch: ConditionBranch,
  contactTags: string[],
  nowLocalMinutes?: number,
): boolean {
  const segments = branch.segments || [];
  if (segments.length === 0) return false;
  // Segments are OR'd together
  return segments.some(seg => {
    const rules = seg.rules || [];
    if (rules.length === 0) return false;
    if (seg.combinator === "or") {
      return rules.some(r => evaluateConditionRule(r, contactTags, nowLocalMinutes));
    }
    return rules.every(r => evaluateConditionRule(r, contactTags, nowLocalMinutes));
  });
}

export function evaluateConditionStep(
  step: WorkflowStep,
  contactTags: string[],
  nowLocalMinutes?: number,
): { matchedBranch: ConditionBranch | null; routeLabel: string; target: string } {
  const branches = getConditionBranches(step);
  for (const br of branches) {
    if (evaluateConditionBranch(br, contactTags, nowLocalMinutes)) {
      return {
        matchedBranch: br,
        routeLabel: br.name || "Branch",
        target: br.target || "",
      };
    }
  }
  return {
    matchedBranch: null,
    routeLabel: step.none_label?.trim() || "None",
    target: step.none_target || "",
  };
}

export const END_SENTINEL = "__end__";

export type BranchInsertContext = {
  condStepId: string;
  branchKey:
    | { kind: "branch"; branchId: string }
    | { kind: "none" }
    | { kind: "reply" }
    | { kind: "timeout" };
  afterStepId: string | null;
};

/** Walk a branch's step chain starting at `startId` following `step.next` until `__end__` or cycle. */
export function collectBranchChain(
  startId: string | undefined,
  stepById: Map<string, WorkflowStep>,
  outerVisited?: Set<string>,
): WorkflowStep[] {
  const chain: WorkflowStep[] = [];
  const seen = new Set<string>(outerVisited);
  let curId = (startId || "").trim();
  while (curId && curId !== END_SENTINEL && !seen.has(curId)) {
    const step = stepById.get(curId);
    if (!step) break;
    seen.add(curId);
    chain.push(step);
    // A nested fork (structured Condition or Reply or timeout) forks into its own sub-branches; stop linear chain here.
    if (isBranchForkStep(step)) break;
    curId = (step.next || "").trim();
  }
  return chain;
}

/** Collect all step IDs owned by any Condition or Reply-or-timeout branch so they render inside branch columns instead of the main trunk. */
export function getBranchOwnedStepIds(steps: WorkflowStep[]): Set<string> {
  const stepById = new Map(steps.map(s => [s.id, s]));
  const owned = new Set<string>();

  const walk = (startId: string | undefined) => {
    let curId = (startId || "").trim();
    while (curId && curId !== END_SENTINEL && !owned.has(curId)) {
      const step = stepById.get(curId);
      if (!step) break;
      owned.add(curId);
      if (isStructuredConditionStep(step)) {
        for (const br of step.branches || []) walk(br.target);
        walk(step.none_target);
        break;
      }
      if (isReplyOrTimeoutStep(step)) {
        walk(step.yes);
        walk(step.no);
        walk(step.unknown);
        break;
      }
      curId = (step.next || "").trim();
    }
  };

  for (const step of steps) {
    if (isStructuredConditionStep(step)) {
      for (const br of step.branches || []) walk(br.target);
      walk(step.none_target);
    } else if (isReplyOrTimeoutStep(step)) {
      walk(step.yes);
      walk(step.no);
      walk(step.unknown);
    }
  }
  return owned;
}

/** Insert `newStep` into a Condition or Reply-or-timeout branch chain with isolated `__end__` termination. */
export function wireStepIntoBranch(
  steps: WorkflowStep[],
  ctx: BranchInsertContext,
  newStep: WorkflowStep,
): WorkflowStep[] {
  let prevNext = "";
  const updated = steps.map(s => {
    if (ctx.afterStepId === null) {
      if (s.id !== ctx.condStepId) return s;
      if (ctx.branchKey.kind === "none") {
        prevNext = (s.none_target || "").trim();
        return { ...s, none_target: newStep.id };
      }
      if (ctx.branchKey.kind === "reply") {
        prevNext = (s.yes || "").trim();
        return { ...s, yes: newStep.id };
      }
      if (ctx.branchKey.kind === "timeout") {
        prevNext = (s.no || "").trim();
        return { ...s, no: newStep.id };
      }
      const targetBranchId = ctx.branchKey.branchId;
      return {
        ...s,
        branches: (s.branches || []).map(br => {
          if (br.id !== targetBranchId) return br;
          prevNext = (br.target || "").trim();
          return { ...br, target: newStep.id };
        }),
      };
    }
    if (s.id === ctx.afterStepId) {
      prevNext = (s.next || "").trim();
      return { ...s, next: newStep.id };
    }
    return s;
  });

  const existingIds = new Set(steps.map(s => s.id));
  const cleanPrevNext = prevNext && prevNext !== END_SENTINEL && existingIds.has(prevNext) ? prevNext : "";
  const wiredNewStep: WorkflowStep = isBranchForkStep(newStep)
    ? { ...newStep }
    : { ...newStep, next: cleanPrevNext || END_SENTINEL };

  return [...updated, wiredNewStep];
}

/** Remove `deletedId` and relink any Condition branch, Reply-or-timeout branch, or `step.next` pointing to it. */
export function removeStepFromBranchGraph(
  steps: WorkflowStep[],
  deletedId: string,
): WorkflowStep[] {
  const deleted = steps.find(s => s.id === deletedId);
  const replacementRaw = (deleted?.next || "").trim();
  const replacementTarget = replacementRaw === END_SENTINEL ? "" : replacementRaw;

  return steps
    .filter(s => s.id !== deletedId)
    .map(s => {
      let nextStep = s;
      if ((s.next || "").trim() === deletedId) {
        nextStep = { ...nextStep, next: replacementRaw || END_SENTINEL };
      }
      if (isStructuredConditionStep(nextStep)) {
        const nextBranches = (nextStep.branches || []).map(br =>
          (br.target || "").trim() === deletedId ? { ...br, target: replacementTarget } : br,
        );
        const nextNone =
          (nextStep.none_target || "").trim() === deletedId
            ? replacementTarget
            : nextStep.none_target;
        nextStep = { ...nextStep, branches: nextBranches, none_target: nextNone };
      } else if (isReplyOrTimeoutStep(nextStep)) {
        const nextYes = (nextStep.yes || "").trim() === deletedId ? replacementTarget : nextStep.yes;
        const nextNo = (nextStep.no || "").trim() === deletedId ? replacementTarget : nextStep.no;
        const nextUnknown =
          (nextStep.unknown || "").trim() === deletedId ? replacementTarget : nextStep.unknown;
        nextStep = { ...nextStep, yes: nextYes, no: nextNo, unknown: nextUnknown };
      }
      return nextStep;
    });
}

