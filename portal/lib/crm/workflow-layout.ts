import type { WorkflowStep } from "./suite-types";

export interface CanvasPoint {
  x: number;
  y: number;
}

/** Keep dragged cards on the canvas and away from a negative origin. */
export function clampCanvasPoint(x: number, y: number): CanvasPoint {
  const round = (value: number) => Math.round(Number.isFinite(value) ? value : 0);
  return {
    x: Math.max(-40, Math.min(2400, round(x))),
    y: Math.max(-40, Math.min(4000, round(y))),
  };
}

export function stepCanvasPoint(step: Pick<WorkflowStep, "canvas_x" | "canvas_y"> | null | undefined): CanvasPoint {
  return clampCanvasPoint(step?.canvas_x ?? 0, step?.canvas_y ?? 0);
}

export function withCanvasPoint(step: WorkflowStep, x: number, y: number): WorkflowStep {
  const point = clampCanvasPoint(x, y);
  return { ...step, canvas_x: point.x, canvas_y: point.y };
}
