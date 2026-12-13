import type { SalesOpportunity, SalesPipeline, SalesStage } from "./pipeline-types";
import type { StageChangedFilterRow, WorkflowTrigger } from "./suite-types";
import { getActivePipelines, getStagesForPipeline, isValidOpportunityStatus, OPPORTUNITY_STATUSES } from "./workflow-opportunity";
import { dedupeTagNames, findMissingTagNames, tagKey, type TagSummary } from "./workflow-tags";

export type StageFilterKind = StageChangedFilterRow["kind"];
export type StageStatusOperator = "is" | "is_not";
export type StageTagOperator = "equals" | "not_equals" | "contains_any" | "contains_all";

export const STAGE_FILTER_LABELS: Record<StageFilterKind, string> = {
  pipeline: "In pipeline",
  stage: "Pipeline stage",
  status: "Status",
  tag: "Tag",
};

export const STATUS_OPERATOR_LABELS: Record<StageStatusOperator, string> = {
  is: "Is",
  is_not: "Is not",
};

export const TAG_OPERATOR_LABELS: Record<StageTagOperator, string> = {
  equals: "Equals to",
  not_equals: "Does not equal",
  contains_any: "Contains any",
  contains_all: "Contains all",
};

export function createEmptyStageFilter(kind: StageFilterKind): StageChangedFilterRow {
  const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `sf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (kind === "pipeline") return { id, kind: "pipeline", pipeline_id: "" };
  if (kind === "stage") return { id, kind: "stage", stage_ids: [] };
  if (kind === "status") return { id, kind: "status", operator: "is", value: "Open" };
  return { id, kind: "tag", operator: "equals", tags: [] };
}

export function getStageTriggerFilterRows(trigger?: WorkflowTrigger | null): StageChangedFilterRow[] {
  if (!trigger || trigger.type !== "stage_changed") return [];
  const f = trigger.filters;
  if (!f) return [];
  if (Array.isArray(f.stage_filters)) {
    return f.stage_filters.map((row, i) => ({
      ...row,
      id: row.id || `sf-${i}`,
    }));
  }
  const rows: StageChangedFilterRow[] = [];
  if (f.pipeline_id) {
    rows.push({ id: "sf-pipeline", kind: "pipeline", pipeline_id: f.pipeline_id });
  }
  if (Array.isArray(f.stage_ids) && f.stage_ids.length > 0) {
    rows.push({ id: "sf-stage", kind: "stage", stage_ids: f.stage_ids });
  }
  if (f.status_value && isValidOpportunityStatus(f.status_value)) {
    rows.push({
      id: "sf-status",
      kind: "status",
      operator: f.status_operator === "is_not" ? "is_not" : "is",
      value: f.status_value,
    });
  }
  if (Array.isArray(f.tag_values) && f.tag_values.length > 0) {
    const op = f.tag_operator && f.tag_operator in TAG_OPERATOR_LABELS ? f.tag_operator : "equals";
    rows.push({ id: "sf-tag", kind: "tag", operator: op, tags: f.tag_values });
  }
  return rows;
}

export function getSelectedPipelineIdFromRows(rows: StageChangedFilterRow[]): string {
  const pipeRow = rows.find((r): r is Extract<StageChangedFilterRow, { kind: "pipeline" }> => r.kind === "pipeline" && Boolean(r.pipeline_id));
  return pipeRow?.pipeline_id || "";
}

/**
 * When the selected pipeline changes, remove any stage_ids from `stage` filter rows
 * that do not belong to the new pipeline.
 */
export function pruneStagesForPipeline(
  rows: StageChangedFilterRow[],
  newPipelineId: string,
  allStages: SalesStage[],
): StageChangedFilterRow[] {
  if (!newPipelineId) return rows;
  const validStageIds = new Set(getStagesForPipeline(allStages, newPipelineId).map(s => s.id));
  return rows.map(row => {
    if (row.kind !== "stage") return row;
    return {
      ...row,
      stage_ids: row.stage_ids.filter(id => validStageIds.has(id)),
    };
  });
}

export function validateStageTriggerFilters(
  rows: StageChangedFilterRow[],
  pipelines: SalesPipeline[],
  stages: SalesStage[],
  tags: TagSummary[],
  options?: { loaded?: boolean },
): { fieldErrors: Record<string, string>; warnings: string[] } {
  const fieldErrors: Record<string, string> = {};
  const warnings: string[] = [];
  const loaded = options?.loaded !== false;
  const activePipelines = getActivePipelines(pipelines);
  const activePipelineIds = new Set(activePipelines.map(p => p.id));
  const activeStageMap = new Map(stages.filter(s => !s.archived).map(s => [s.id, s]));
  const selectedPipelineId = getSelectedPipelineIdFromRows(rows);

  for (const row of rows) {
    if (row.kind === "pipeline") {
      if (!row.pipeline_id) {
        fieldErrors[row.id] = "Select a pipeline.";
      } else if (loaded && pipelines.length > 0 && !activePipelineIds.has(row.pipeline_id)) {
        warnings.push("Selected pipeline was deleted or archived.");
      }
    } else if (row.kind === "stage") {
      if (!Array.isArray(row.stage_ids) || row.stage_ids.length === 0) {
        fieldErrors[row.id] = "Select at least one pipeline stage.";
      } else if (loaded && stages.length > 0) {
        const missing = row.stage_ids.filter(id => !activeStageMap.has(id));
        if (missing.length > 0) {
          warnings.push("One or more selected pipeline stages were deleted or archived.");
        }
        if (selectedPipelineId) {
          const mismatched = row.stage_ids.filter(id => {
            const st = activeStageMap.get(id);
            return st && st.pipeline_id !== selectedPipelineId;
          });
          if (mismatched.length > 0) {
            fieldErrors[row.id] = "One or more selected stages do not belong to the chosen pipeline.";
          }
        }
      }
    } else if (row.kind === "status") {
      if (row.operator !== "is" && row.operator !== "is_not") {
        fieldErrors[row.id] = "Choose Is or Is not.";
      } else if (!(OPPORTUNITY_STATUSES as readonly string[]).includes(row.value)) {
        fieldErrors[row.id] = "Select a valid status (Open, Won, Lost, or Abandoned).";
      }
    } else if (row.kind === "tag") {
      const cleaned = dedupeTagNames(row.tags || [], tags);
      if (cleaned.length === 0) {
        fieldErrors[row.id] = "Select at least one tag.";
      } else if (loaded && tags.length > 0) {
        const missing = findMissingTagNames(cleaned, tags);
        if (missing.length > 0) {
          warnings.push(`Tag${missing.length === 1 ? "" : "s"} no longer found in this location: ${missing.join(", ")}.`);
        }
      }
    }
  }

  return { fieldErrors, warnings };
}

export function formatStageTriggerSummary(
  trigger: WorkflowTrigger,
  pipelines: SalesPipeline[],
  stages: SalesStage[],
): string {
  const rows = getStageTriggerFilterRows(trigger);
  if (rows.length === 0) {
    return "No filters: fires on any pipeline stage change";
  }
  const parts: string[] = [];
  for (const row of rows) {
    if (row.kind === "pipeline" && row.pipeline_id) {
      const name = pipelines.find(p => p.id === row.pipeline_id)?.name || "Deleted pipeline";
      parts.push(`In pipeline is "${name}"`);
    } else if (row.kind === "stage" && row.stage_ids.length > 0) {
      const names = row.stage_ids.map(id => stages.find(s => s.id === id)?.name || "Deleted stage");
      const label = names.length === 1 ? `"${names[0]}"` : `"${names[0]}" +${names.length - 1}`;
      parts.push(`Stage is ${label}`);
    } else if (row.kind === "status" && row.value) {
      const op = row.operator === "is_not" ? "is not" : "is";
      parts.push(`Status ${op} "${row.value}"`);
    } else if (row.kind === "tag" && row.tags.length > 0) {
      const opLabel = TAG_OPERATOR_LABELS[row.operator] || "Equals to";
      const label = row.tags.length === 1 ? `"${row.tags[0]}"` : `"${row.tags[0]}" +${row.tags.length - 1}`;
      parts.push(`Tag ${opLabel.toLowerCase()} ${label}`);
    }
  }
  if (parts.length === 0) return "No filters: fires on any pipeline stage change";
  if (parts.length <= 2) return parts.join(" • ");
  return `${parts[0]} • ${parts[1]} • +${parts.length - 2} more`;
}

export function evaluateStageTriggerMatch(
  trigger: WorkflowTrigger,
  opportunity: Pick<SalesOpportunity, "pipeline_id" | "stage_id" | "status"> | null | undefined,
  contactTagNames: string[],
  pipelines: SalesPipeline[] = [],
  stages: SalesStage[] = [],
): { matched: boolean; passedFilters: string[]; failedFilters: string[] } {
  const rows = getStageTriggerFilterRows(trigger);
  const passedFilters: string[] = [];
  const failedFilters: string[] = [];

  if (rows.length === 0) {
    return {
      matched: Boolean(opportunity),
      passedFilters: opportunity ? ["No filters (matches any pipeline stage change)"] : [],
      failedFilters: opportunity ? [] : ["Contact has no opportunity in any pipeline"],
    };
  }

  if (!opportunity) {
    return {
      matched: false,
      passedFilters: [],
      failedFilters: ["Contact has no opportunity to evaluate against pipeline stage filters"],
    };
  }

  const contactSet = new Set(contactTagNames.map(tagKey).filter(Boolean));

  for (const row of rows) {
    if (row.kind === "pipeline") {
      const expectedName = pipelines.find(p => p.id === row.pipeline_id)?.name || row.pipeline_id;
      const actualName = pipelines.find(p => p.id === opportunity.pipeline_id)?.name || opportunity.pipeline_id;
      if (opportunity.pipeline_id === row.pipeline_id) {
        passedFilters.push(`In pipeline is "${expectedName}"`);
      } else {
        failedFilters.push(`In pipeline: expected "${expectedName}", contact is in "${actualName}"`);
      }
    } else if (row.kind === "stage") {
      const expectedNames = row.stage_ids.map(id => stages.find(s => s.id === id)?.name || id);
      const actualName = stages.find(s => s.id === opportunity.stage_id)?.name || opportunity.stage_id;
      if (row.stage_ids.includes(opportunity.stage_id)) {
        passedFilters.push(`Pipeline stage is "${actualName}"`);
      } else {
        failedFilters.push(`Pipeline stage: expected ${expectedNames.map(n => `"${n}"`).join(" or ")}, contact is in "${actualName}"`);
      }
    } else if (row.kind === "status") {
      const same = opportunity.status.toLowerCase() === row.value.toLowerCase();
      const ok = row.operator === "is_not" ? !same : same;
      const opText = row.operator === "is_not" ? "is not" : "is";
      if (ok) {
        passedFilters.push(`Status ${opText} "${row.value}"`);
      } else {
        failedFilters.push(`Status: expected ${opText} "${row.value}", opportunity is "${opportunity.status}"`);
      }
    } else if (row.kind === "tag") {
      const reqKeys = row.tags.map(tagKey).filter(Boolean);
      let ok = false;
      if (row.operator === "equals" || row.operator === "contains_all") {
        ok = reqKeys.length > 0 && reqKeys.every(k => contactSet.has(k));
      } else if (row.operator === "not_equals") {
        ok = reqKeys.every(k => !contactSet.has(k));
      } else if (row.operator === "contains_any") {
        ok = reqKeys.some(k => contactSet.has(k));
      }
      const opText = TAG_OPERATOR_LABELS[row.operator] || row.operator;
      if (ok) {
        passedFilters.push(`Tag ${opText.toLowerCase()} "${row.tags.join(", ")}"`);
      } else {
        failedFilters.push(
          `Tag (${opText} "${row.tags.join(", ")}"): contact tags are ${contactTagNames.length ? contactTagNames.join(", ") : "none"}`,
        );
      }
    }
  }

  return {
    matched: failedFilters.length === 0,
    passedFilters,
    failedFilters,
  };
}
