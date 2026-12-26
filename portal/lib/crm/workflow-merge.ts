import { resolveCustom, type CustomDefinition, type CustomScalar, type CustomValue } from "./custom-data";
import { resolveBulkMergeText, type BulkMergeContext } from "./bulk-messaging-types";

export function subjectAliasesForMerge(ctx: {
  locationId?: string;
  contactId?: string;
  threadId?: string;
  opportunityId?: string;
}): Set<string> {
  const ids = new Set<string>();
  const add = (value?: string | null) => {
    const trimmed = String(value || "").trim();
    if (!trimmed) return;
    ids.add(trimmed);
    const colon = trimmed.indexOf(":");
    if (colon > 0) ids.add(trimmed.slice(colon + 1));
  };
  add(ctx.locationId);
  add(ctx.contactId);
  add(ctx.threadId);
  add(ctx.opportunityId);
  if (ctx.threadId && !ctx.threadId.includes(":")) ids.add(`thread:${ctx.threadId}`);
  if (ctx.contactId?.startsWith("family:")) ids.add(`family:${ctx.contactId.slice(7)}`);
  return ids;
}

function formatCustomMergeValue(def: CustomDefinition, value: CustomScalar): string {
  if (value === "" || (Array.isArray(value) && value.length === 0)) return "";
  if (def.type === "single_select" || def.type === "multi_select") {
    const ids = Array.isArray(value) ? value : [String(value)];
    return ids.map(id => def.options.find(option => option.id === id)?.label || "").filter(Boolean).join(", ");
  }
  return String(value);
}

function resolveWorkflowCustomToken(
  ref: string,
  ctx: BulkMergeContext & { opportunityId?: string; threadId?: string },
): { label: string; text: string; known: boolean } {
  const customRef = ref.slice(7);
  const definitions = ctx.definitions || [];
  const def = definitions.find(item => !item.archived && (item.id === customRef || item.key === customRef));
  if (!def) return { label: ref, text: "", known: false };
  const aliases = subjectAliasesForMerge(ctx);
  const row = (ctx.values || []).find(value =>
    value.definition_id === def.id && (aliases.size === 0 || aliases.has(value.subject_id)),
  ) || (ctx.values || []).find(value => value.definition_id === def.id);
  return {
    label: def.label || ref,
    text: row ? formatCustomMergeValue(def, row.value) : "",
    known: true,
  };
}

const SAFE_BUILTINS = new Set(["contact.name", "contact.first_name", "location.name"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;

export function parseTokenRef(rawInner: string): { ref: string; fallback?: string } {
  const pipeIdx = rawInner.indexOf("|");
  if (pipeIdx < 0) return { ref: rawInner.trim() };
  return {
    ref: rawInner.slice(0, pipeIdx).trim(),
    fallback: rawInner.slice(pipeIdx + 1).trim(),
  };
}

export function tokenDisplayLabel(ref: string, definitions?: CustomDefinition[]): string {
  if (ref.startsWith("custom.")) {
    const customRef = ref.slice(7);
    const def = (definitions ?? []).find(d => d.id === customRef || d.key === customRef);
    if (def?.label) return def.label;
  }
  return ref;
}

export function formatMergeWarnings(warnings: string[]): string {
  if (!warnings.length) return "";
  const unique = [...new Set(warnings)];
  return `Warning: unset merge token(s): ${unique.join(", ")}`;
}

/** Validate workflow template wording for safe merge tokens (mirrors crm_suite_validate_tokens). */
export function validateWorkflowMergeTokens(
  text: string,
  definitions?: CustomDefinition[],
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (/\[[^\]]*\]/.test(text)) {
    errors.push("Bracket placeholders are not allowed; use safe merge tokens.");
  }
  const stripped = text.replace(/\{\{[^{}]+\}\}/g, "");
  if (/\{\{|\}\}/.test(stripped)) {
    errors.push("Malformed, unclosed, or nested merge token.");
  }
  const re = /\{\{([^{}]+)\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const { ref } = parseTokenRef(match[1]);
    if (SAFE_BUILTINS.has(ref)) continue;
    if (ref.startsWith("custom.")) {
      const customRef = ref.slice(7);
      if (!UUID_RE.test(customRef) && !KEY_RE.test(customRef)) {
        errors.push(`Invalid custom merge token: {{${ref}}}`);
        continue;
      }
      if (definitions) {
        const found = definitions.find(
          d => !d.archived && (d.id === customRef || d.key === customRef),
        );
        if (!found) {
          const archivedDef = definitions.find(
            d => d.archived && (d.id === customRef || d.key === customRef),
          );
          errors.push(
            archivedDef
              ? `Archived custom field: ${archivedDef.label} ({{${ref}}})`
              : `Unknown custom field: {{${ref}}}`,
          );
        }
      }
      continue;
    }
    errors.push(`Unknown merge token: {{${ref}}}`);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Resolve merge tokens for a workflow message in contact/opportunity/location context.
 * Supports optional inline fallback values via `{{token|default value}}`.
 * Unset or empty known merge tokens substitute their fallback (or empty string)
 * and emit a run warning instead of blocking workflow SMS/email delivery.
 * Malformed/unclosed braces or nested `{{...}}` inside values return errors so raw tokens never send.
 */
export function resolveWorkflowMessageText(
  template: string,
  ctx: BulkMergeContext & { opportunityId?: string; threadId?: string },
): { ok: boolean; text: string; errors: string[]; warnings: string[] } {
  if (!template) return { ok: false, text: "", errors: ["Message wording is empty."], warnings: [] };
  const warnings: string[] = [];
  const errors: string[] = [];

  // Detect unclosed or malformed braces before replacing well-formed tokens.
  const strippedCheck = template.replace(/\{\{[^{}]+\}\}/g, "");
  if (/\{\{|\}\}/.test(strippedCheck)) {
    errors.push("Malformed, unclosed, or nested merge token.");
  }

  const replaced = template.replace(/\{\{([^{}]+)\}\}/g, (_full, rawInner: string) => {
    const { ref, fallback } = parseTokenRef(rawInner);
    const bareToken = `{{${ref}}}`;
    if (ref.startsWith("custom.")) {
      const custom = resolveWorkflowCustomToken(ref, ctx);
      if (custom.known && custom.text !== "") {
        if (/\{\{|\}\}/.test(custom.text)) {
          errors.push(`${custom.label} ({{${ref}}}): value contains disallowed {{ }} braces`);
          return bareToken;
        }
        return custom.text;
      }
    }
    let resolved = resolveBulkMergeText(bareToken, ctx);

    if (
      (resolved.errors.length > 0 || /\{\{|\}\}/.test(resolved.text)) &&
      ctx.opportunityId &&
      ref.startsWith("custom.")
    ) {
      resolved = resolveCustom(bareToken, ctx.definitions ?? [], ctx.values ?? [], {
        location: ctx.locationId,
        contact: ctx.contactId,
        opportunity: ctx.opportunityId,
      });
    }

    // If the resolved value itself contains nested braces, treat as an error so raw tokens cannot escape.
    if (resolved.errors.some(e => /nested references/i.test(e))) {
      const label = tokenDisplayLabel(ref, ctx.definitions);
      errors.push(`${label} ({{${ref}}}): value contains disallowed {{ }} braces`);
      return bareToken;
    }

    if (resolved.errors.length === 0 && !/\{\{|\}\}/.test(resolved.text) && resolved.text !== "") {
      return resolved.text;
    }

    const label = tokenDisplayLabel(ref, ctx.definitions);
    if (fallback) {
      warnings.push(`${label} (used fallback)`);
      return fallback;
    }
    warnings.push(`${label} (blanked)`);
    return "";
  });

  if (errors.length > 0) {
    return { ok: false, text: "", errors, warnings };
  }

  // Final hard guard: never allow any raw {{ or }} braces to survive rendering.
  if (/\{\{|\}\}/.test(replaced)) {
    return {
      ok: false,
      text: "",
      errors: ["Unresolved or malformed merge token remains in rendered message."],
      warnings,
    };
  }

  const text = replaced.replace(/[ \t]{2,}/g, " ").trim();
  if (!text) return { ok: false, text: "", errors: ["Message wording is empty."], warnings };
  return { ok: true, text, errors: [], warnings };
}

export type TestSmsMergeResult = {
  ok: boolean;
  text: string;
  errors: string[];
  warnings: string[];
  usedContactFallback: boolean;
};

/**
 * Validate and render a workflow SMS template with a hard pre-send guard.
 * Blocks dispatch if any unknown, archived, or malformed merge token exists or if any raw `{{...}}` remains.
 * When no contact matches (`contactMatched === false`), substitutes `"there"` for `{{contact.first_name}}`
 * (and `{{contact.name}}`) and records that fallback clearly.
 */
export function resolveWorkflowSmsWithGuard(
  template: string,
  ctx: BulkMergeContext & {
    opportunityId?: string;
    contactMatched?: boolean;
    recipientPhone?: string;
  },
): TestSmsMergeResult {
  const trimmed = String(template || "").trim();
  if (!trimmed) {
    return {
      ok: false,
      text: "",
      errors: ["Enter message wording before sending."],
      warnings: [],
      usedContactFallback: false,
    };
  }

  const validation = validateWorkflowMergeTokens(trimmed, ctx.definitions);
  if (!validation.valid) {
    return {
      ok: false,
      text: "",
      errors: validation.errors,
      warnings: [],
      usedContactFallback: false,
    };
  }

  const referencesContactName = /\{\{\s*contact\.(?:first_name|name)(?:\s*\|[^{}]*)?\s*\}\}/.test(trimmed);
  const contactMatched = ctx.contactMatched !== false && Boolean(String(ctx.contactName || "").trim());
  const effectiveContactName = contactMatched ? String(ctx.contactName || "").trim() : "there";
  const usedContactFallback = !contactMatched && referencesContactName;

  const rendered = resolveWorkflowMessageText(trimmed, {
    ...ctx,
    contactName: effectiveContactName,
  });

  const warnings = [...rendered.warnings];
  if (usedContactFallback) {
    const phoneSuffix = ctx.recipientPhone ? ` for ${ctx.recipientPhone}` : "";
    warnings.unshift(`No matching contact${phoneSuffix}; used "there" for contact name`);
  }

  if (!rendered.ok) {
    return {
      ok: false,
      text: "",
      errors: rendered.errors.length ? rendered.errors : ["Message wording could not be rendered."],
      warnings,
      usedContactFallback,
    };
  }

  // Final hard pre-send guard: raw {{...}} tokens must NEVER reach the recipient.
  if (/\{\{|\}\}/.test(rendered.text)) {
    const leftover = rendered.text.match(/\{\{[^{}]*\}\}/g) || ["malformed braces"];
    return {
      ok: false,
      text: "",
      errors: [`Unresolved merge token(s) blocked from sending: ${leftover.join(", ")}`],
      warnings,
      usedContactFallback,
    };
  }

  return {
    ok: true,
    text: rendered.text,
    errors: [],
    warnings,
    usedContactFallback,
  };
}
