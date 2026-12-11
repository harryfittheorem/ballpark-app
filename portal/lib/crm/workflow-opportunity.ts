import type { SalesPipeline, SalesStage } from "./pipeline-types";
import type { WorkflowStep } from "./suite-types";

export const OPPORTUNITY_STATUSES = ["Open", "Won", "Lost", "Abandoned"] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

export function isValidOpportunityStatus(value: unknown): value is OpportunityStatus {
  return typeof value === "string" && (OPPORTUNITY_STATUSES as readonly string[]).includes(value);
}

export function normalizeOpportunityValue(
  raw: number | string | null | undefined,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, error: "Opportunity value must be a non-negative number." };
    }
    return { ok: true, value: Math.round(raw * 100) / 100 };
  }
  const trimmed = String(raw).trim().replace(/^\$/, "").replace(/,/g, "");
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { ok: false, error: "Opportunity value must be a valid non-negative dollar amount (up to 2 decimals)." };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { ok: false, error: "Opportunity value must be a non-negative number." };
  }
  return { ok: true, value: Math.round(parsed * 100) / 100 };
}

export function getActivePipelines(pipelines: SalesPipeline[]): SalesPipeline[] {
  return pipelines
    .filter(p => !p.archived)
    .slice()
    .sort((a, b) => a.position - b.position);
}

export function getStagesForPipeline(stages: SalesStage[], pipelineId?: string | null): SalesStage[] {
  if (!pipelineId) return [];
  return stages
    .filter(s => !s.archived && s.pipeline_id === pipelineId)
    .slice()
    .sort((a, b) => a.position - b.position);
}

export function validateUpsertOpportunityStep(
  step: Pick<
    WorkflowStep,
    "pipeline_id" | "stage_id" | "status" | "opportunity_name" | "opportunity_source" | "opportunity_value"
  >,
  stages?: SalesStage[],
): string {
  const pipelineId = String(step.pipeline_id || "").trim();
  const stageId = String(step.stage_id || "").trim();
  if (!pipelineId) return "Select a pipeline before saving this action.";
  if (!stageId) return "Select a pipeline stage before saving this action.";
  if (stages && stages.length > 0) {
    const matchingStage = stages.find(s => s.id === stageId && !s.archived);
    if (matchingStage && matchingStage.pipeline_id !== pipelineId) {
      return "Selected stage does not belong to the selected pipeline.";
    }
  }
  const status = String(step.status || "").trim();
  if (!isValidOpportunityStatus(status)) {
    return "Select a valid opportunity status (Open, Won, Lost, or Abandoned).";
  }
  const name = String(step.opportunity_name || "").trim();
  if (name.length > 160) {
    return "Opportunity name must be 160 characters or fewer.";
  }
  const source = String(step.opportunity_source || "").trim();
  if (source.length > 120) {
    return "Opportunity source must be 120 characters or fewer.";
  }
  const valueCheck = normalizeOpportunityValue(step.opportunity_value);
  if (!valueCheck.ok) return valueCheck.error;
  return "";
}

export function validateFindOpportunityStep(
  step: Pick<
    WorkflowStep,
    "pipeline_id" | "stage_id" | "status" | "opportunity_name" | "opportunity_source" | "opportunity_value"
  >,
  stages?: SalesStage[],
): string {
  const status = String(step.status || "").trim();
  if (status && !isValidOpportunityStatus(status)) {
    return "Opportunity status filter must be Open, Won, Lost, Abandoned, or Any status.";
  }
  const pipelineId = String(step.pipeline_id || "").trim();
  const stageId = String(step.stage_id || "").trim();
  if (stageId && !pipelineId) {
    return "Select a pipeline before choosing a pipeline stage.";
  }
  if (pipelineId && stageId && stages && stages.length > 0) {
    const matchingStage = stages.find(s => s.id === stageId && !s.archived);
    if (matchingStage && matchingStage.pipeline_id !== pipelineId) {
      return "Selected stage does not belong to the selected pipeline.";
    }
  }
  const name = String(step.opportunity_name || "").trim();
  if (name.length > 160) {
    return "Opportunity name filter must be 160 characters or fewer.";
  }
  const source = String(step.opportunity_source || "").trim();
  if (source.length > 120) {
    return "Opportunity source filter must be 120 characters or fewer.";
  }
  const valueCheck = normalizeOpportunityValue(step.opportunity_value);
  if (!valueCheck.ok) return valueCheck.error;
  return "";
}

export function formatOpportunityStepSummary(
  step: WorkflowStep,
  pipelines: SalesPipeline[],
  stages: SalesStage[],
): string {
  const pipelineName = step.pipeline_id
    ? pipelines.find(p => p.id === step.pipeline_id)?.name || "Selected pipeline"
    : "";
  const stageName = step.stage_id
    ? stages.find(s => s.id === step.stage_id)?.name || "Selected stage"
    : "";
  const valCheck = normalizeOpportunityValue(step.opportunity_value);
  const valueLabel = valCheck.ok && valCheck.value !== null ? `$${valCheck.value.toLocaleString("en-US", { minimumFractionDigits: valCheck.value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}` : "";

  if (step.type === "upsert_opportunity") {
    const parts: string[] = [];
    if (pipelineName && stageName) parts.push(`${pipelineName} → ${stageName}`);
    else if (pipelineName) parts.push(pipelineName);
    if (step.status) parts.push(step.status);
    if (valueLabel) parts.push(valueLabel);
    if (step.opportunity_name?.trim()) parts.push(step.opportunity_name.trim());
    return parts.length ? parts.join(" · ") : "Choose pipeline & stage…";
  }

  // find_opportunity
  const parts: string[] = [];
  if (step.status) parts.push(`Status: ${step.status}`);
  if (pipelineName && stageName) parts.push(`${pipelineName} → ${stageName}`);
  else if (pipelineName) parts.push(pipelineName);
  if (step.opportunity_name?.trim()) parts.push(`Name: ${step.opportunity_name.trim()}`);
  if (step.opportunity_source?.trim()) parts.push(`Source: ${step.opportunity_source.trim()}`);
  if (valueLabel) parts.push(`Value: ${valueLabel}`);
  return parts.length ? `Find (${parts.join(" · ")})` : "Find any opportunity";
}
