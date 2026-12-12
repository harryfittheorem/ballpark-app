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
