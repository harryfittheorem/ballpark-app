import type {
  ConditionBranch,
  ConditionRule,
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
};

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultConditionRule(
  operator: ConditionRuleOperator = "includes",
  tags: string[] = [],
): ConditionRule {
  return {
    id: makeId("rule"),
    field: "tags",
    operator,
    tags,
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
        if (rule.operator !== "includes" && rule.operator !== "does_not_include") {
          return `Unsupported operator on branch "${br.name}".`;
        }
        const cleanTags = (rule.tags || []).map(t => t.trim()).filter(Boolean);
        if (cleanTags.length === 0) {
          return `Select at least one tag for "${br.name}".`;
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

export function evaluateConditionRule(rule: ConditionRule, contactTags: string[]): boolean {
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

export function evaluateConditionBranch(branch: ConditionBranch, contactTags: string[]): boolean {
  const segments = branch.segments || [];
  if (segments.length === 0) return false;
  // Segments are OR'd together
  return segments.some(seg => {
    const rules = seg.rules || [];
    if (rules.length === 0) return false;
    if (seg.combinator === "or") {
      return rules.some(r => evaluateConditionRule(r, contactTags));
    }
    return rules.every(r => evaluateConditionRule(r, contactTags));
  });
}

export function evaluateConditionStep(
  step: WorkflowStep,
  contactTags: string[],
): { matchedBranch: ConditionBranch | null; routeLabel: string; target: string } {
  const branches = getConditionBranches(step);
  for (const br of branches) {
    if (evaluateConditionBranch(br, contactTags)) {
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
  branchKey: { kind: "branch"; branchId: string } | { kind: "none" };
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
    // A nested structured Condition forks into its own sub-branches; stop linear chain here.
    if (isStructuredConditionStep(step)) break;
    curId = (step.next || "").trim();
  }
  return chain;
}

/** Collect all step IDs owned by any structured Condition branch so they render inside branch columns instead of the main trunk. */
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
      curId = (step.next || "").trim();
    }
  };

  for (const step of steps) {
    if (isStructuredConditionStep(step)) {
      for (const br of step.branches || []) walk(br.target);
      walk(step.none_target);
    }
  }
  return owned;
}

/** Insert `newStep` into a Condition's left/right branch chain with isolated `__end__` termination. */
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
  const wiredNewStep: WorkflowStep = isStructuredConditionStep(newStep)
    ? { ...newStep }
    : { ...newStep, next: cleanPrevNext || END_SENTINEL };

  return [...updated, wiredNewStep];
}

/** Remove `deletedId` and relink any Condition branch or `step.next` pointing to it. */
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
      }
      return nextStep;
    });
}

