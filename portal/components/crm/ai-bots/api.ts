import { readJsonResponse } from "@/lib/crm/safe-json";
import type { BotSettings } from "@/lib/crm/ai-bots/settings";

/** Browser-side calls to /api/crm/ai-bots. Errors carry the server's plain message. */

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: Record<string, unknown> | null) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T extends Record<string, unknown>>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    credentials: "same-origin",
  });
  const parsed = await readJsonResponse<T>(response, "AI Bots request failed");
  if (!parsed.ok) throw new ApiError(parsed.error, parsed.status, (parsed.data as Record<string, unknown> | null) ?? null);
  return parsed.data;
}

export const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export type BotStatus = "draft" | "active" | "paused" | "archived";

export interface BotSummary {
  id: string;
  name: string;
  description: string | null;
  status: BotStatus;
  updated_at: string;
  live_version: number | null;
  draft_version: number | null;
}

export interface ModelOption {
  model_id: string;
  display_name: string;
  efforts: string[];
  thinking_off_efforts: string[];
  max_output_tokens: number;
  input_usd: number;
  output_usd: number;
}

export interface VersionSummary {
  id: string;
  version: number;
  status: "draft" | "published";
  created_at: string;
  published_at: string | null;
  eval_run_id: string | null;
  override_reason: string | null;
  live: boolean;
  open_conversations: number;
}

export interface BotDetail extends Record<string, unknown> {
  can_edit: boolean;
  bot: { id: string; name: string; description: string | null; status: BotStatus; location_id: string; live_version_id: string | null; real_texts: boolean; updated_at: string };
  /** What turning on and real texts depend on (Phase 6). */
  go_live: { has_spend_limit: boolean; sms_live: boolean };
  location: { timezone: string; name: string };
  versions: VersionSummary[];
  draft: { id: string; version: number; settings: BotSettings; updated_at: string; content_hash: string } | null;
  live: { id: string; version: number; settings: BotSettings } | null;
  models: ModelOption[];
  checks: { key: string; title: string; expectation: string }[];
  eval_cap_usd: number;
}

export interface CheckResult { label: string; ok: boolean; detail?: string }

export interface ScenarioResult {
  scenario: string;
  title: string;
  arm: number;
  status: "passed" | "failed" | "skipped" | "not_run" | "error";
  note: string | null;
  checks: CheckResult[];
  transcript: { author: "contact" | "bot"; text: string }[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  models: string[];
}

export interface EvalArm { label: string; model: string; effort: string; thinking: "adaptive" | "off"; gate: boolean }

export interface EvalRun {
  id: string;
  bot_version_id: string;
  content_hash: string;
  status: "queued" | "running" | "passed" | "failed" | "stopped" | "error";
  arms: EvalArm[];
  estimate_usd: number;
  cap_usd: number;
  spent_usd: number;
  gate_passed: boolean | null;
  results: ScenarioResult[];
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface EvalEstimate {
  perArm: { label: string; model: string; calls: number; usd: number }[];
  totalUsd: number;
  capUsd: number;
  overCap: boolean;
}

export const botsPath = (botId?: string, rest = "") => `/api/crm/ai-bots/bots${botId ? `/${botId}` : ""}${rest}`;

export const usd = (value: number) => (value > 0 && value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`);

export const STATUS_LABEL: Record<BotStatus, string> = { draft: "Draft", active: "On", paused: "Paused", archived: "Archived" };
export const STATUS_TONE: Record<BotStatus, "neutral" | "success" | "warning" | "danger"> = { draft: "neutral", active: "success", paused: "warning", archived: "danger" };

export function formatWhen(value: string | null | undefined, timezone?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timezone ? { timeZone: timezone } : {}) }).format(date);
}
