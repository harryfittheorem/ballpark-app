import type { AssistantContext, AssistantRole } from './context';
import type { MessageCode, MessageParams } from './userMessages';
import { todayAt } from './zonedTime';

export type JsonSchema = { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: false };

/**
 * One MCP tool. `read` tools return data scoped to the caller; `action` tools
 * only return a proposal — nothing changes until a person confirms it.
 */
export interface AssistantTool {
  name: string;
  title: string;
  description: string;
  kind: 'read' | 'action';
  inputSchema: JsonSchema;
  allowed: (ctx: AssistantContext) => boolean;
  run: (ctx: AssistantContext, args: Record<string, unknown>) => Promise<unknown>;
}

export class ToolInputError extends Error {
  /** `user` names the catalog copy for the person when the reason is known. */
  constructor(message: string, readonly user?: { code: MessageCode; params?: MessageParams }) { super(message); }
}

export const roles = (...list: AssistantRole[]) => (ctx: AssistantContext) => list.includes(ctx.role);
export const frontDesk = (ctx: AssistantContext) => ctx.role === 'owner' || ctx.role === 'admin' || (ctx.role === 'coach' && ctx.isStaff);
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const obj = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({ type: 'object', properties, required, additionalProperties: false });

export function str(args: Record<string, unknown>, key: string, opts: { required?: boolean; max?: number } = {}): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === '') {
    if (opts.required) throw new ToolInputError(`${key} is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw new ToolInputError(`${key} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length > (opts.max ?? 200)) throw new ToolInputError(`${key} is too long.`);
  return trimmed;
}
export function id(args: Record<string, unknown>, key: string): string {
  const value = str(args, key, { required: true })!;
  if (!uuid.test(value)) throw new ToolInputError(`${key} must be an id returned by another tool.`);
  return value;
}

export function day(args: Record<string, unknown>, key: string): Date {
  const value = str(args, key);
  // "Today" is the facility's calendar day (Central time), not the server's UTC day.
  if (!value) return new Date(`${todayAt('America/Chicago')}T12:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ToolInputError(`${key} must be YYYY-MM-DD.`);
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) throw new ToolInputError(`${key} is not a valid date.`);
  return date;
}

