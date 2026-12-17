import type { RemoveWorkflowScope, SuiteWorkflow, WorkflowStep } from "./suite-types";

export const REMOVE_WORKFLOW_SCOPES: Array<{
  value: RemoveWorkflowScope;
  label: string;
}> = [
  { value: "current", label: "Current workflow" },
  { value: "another", label: "Another workflow" },
  { value: "all_except_current", label: "All workflows except current workflow" },
  { value: "all", label: "All workflows" },
];

export function validateWorkflowEnrollmentStep(
  step: WorkflowStep,
  workflows: Pick<SuiteWorkflow, "id" | "name">[],
  currentWorkflowId?: string | null,
): string | null {
  if (step.type === "add_to_workflow") {
    const targetId = String(step.target_workflow_id || "").trim();
    if (!targetId) {
      return "Select a workflow to add the contact to.";
    }
    if (currentWorkflowId && targetId === currentWorkflowId) {
      return "Choose a different workflow than the current one.";
    }
    if (workflows.length > 0 && !workflows.some(w => w.id === targetId)) {
      return "Selected workflow no longer exists in this location.";
    }
    return null;
  }

  if (step.type === "remove_from_workflow") {
    const scope: RemoveWorkflowScope = step.remove_workflow_scope || "current";
    if (!["current", "another", "all_except_current", "all"].includes(scope)) {
      return "Choose a valid removal scope.";
    }
    if (scope === "another") {
      const targetId = String(step.target_workflow_id || "").trim();
      if (!targetId) {
        return "Select which workflow to remove the contact from.";
      }
      if (workflows.length > 0 && !workflows.some(w => w.id === targetId)) {
        return "Selected workflow no longer exists in this location.";
      }
    }
    return null;
  }

  return null;
}

export function formatWorkflowEnrollmentSummary(
  step: WorkflowStep,
  workflows: Pick<SuiteWorkflow, "id" | "name">[],
): string {
  const wfName = (id?: string) => {
    const clean = String(id || "").trim();
    if (!clean) return "Select workflow…";
    return workflows.find(w => w.id === clean)?.name || "Deleted workflow";
  };

  if (step.type === "add_to_workflow") {
    const base = `Add to "${wfName(step.target_workflow_id)}"`;
    return step.pass_trigger_params ? `${base} · Pass trigger params` : base;
  }

  if (step.type === "remove_from_workflow") {
    const scope: RemoveWorkflowScope = step.remove_workflow_scope || "current";
    if (scope === "current") return "Remove from current workflow";
    if (scope === "another") return `Remove from "${wfName(step.target_workflow_id)}"`;
    if (scope === "all_except_current") return "Remove from all workflows except current";
    return "Remove from all workflows";
  }

  return "";
}
