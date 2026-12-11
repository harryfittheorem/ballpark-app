/** Shared, pure contract for CRM editors, Smart Lists and workflow consumers. */
export const CUSTOM_TYPES = ["short_text", "long_text", "number", "date", "boolean", "single_select", "multi_select", "email", "phone", "url"] as const;
export type CustomType = typeof CUSTOM_TYPES[number];
export type CustomScope = "contact" | "opportunity" | "location";
export type CustomOption = { id: string; label: string; archived: boolean };
export type CustomDefinition = {
  id: string; version: number; key: string; label: string; scope: CustomScope; type: CustomType;
  folder_id: string | null; order: number; options: CustomOption[]; archived: boolean;
};
export type CustomFolder = { id: string; version: number; label: string; order: number; archived: boolean };
export type CustomScalar = string | number | boolean | string[];
export type CustomValue = { definition_id: string; subject_id: string; value: CustomScalar; version: number };
export type CustomSnapshot = { definitions: CustomDefinition[]; folders: CustomFolder[]; values: CustomValue[]; manage: boolean };
export const CUSTOM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const customToken = (id: string) => `{{custom.${id}}}`;
export function assertResolvedCustomWording(...parts: string[]) {
  if (parts.some(part => /\{\{|\}\}/.test(part))) throw new Error("Unresolved merge references block sending. Review the custom-data preview; no message was sent.");
}

export function validateCustomValue(def: CustomDefinition, value: unknown): asserts value is CustomScalar {
  if (def.archived) throw new Error(`${def.label} is archived`);
  const fail = () => { throw new Error(`Invalid ${def.type} value for ${def.label}`); };
  if (def.type === "number") { if (typeof value !== "number" || !Number.isFinite(value)) fail(); return; }
  if (def.type === "boolean") { if (typeof value !== "boolean") fail(); return; }
  if (def.type === "multi_select") {
    if (!Array.isArray(value) || value.length > 100 || new Set(value).size !== value.length ||
      value.some(v => typeof v !== "string" || !def.options.some(o => o.id === v && !o.archived))) fail();
    return;
  }
  if (typeof value !== "string") return fail();
  if (value.length > (def.type === "long_text" ? 10000 : 2000)) fail();
  if (def.type === "single_select") {
    if (value !== "" && !def.options.some(o => o.id === value && !o.archived)) fail();
    return;
  }
  // Empty is deliberately stored, distinct from an unset row.
  if (value === "") return;
  if (def.type === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) fail();
  if (def.type === "email" && (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) fail();
  if (def.type === "phone" && !/^\+[1-9][0-9]{7,14}$/.test(value)) fail();
  if (def.type === "url") { try { if (!["https:", "http:"].includes(new URL(value).protocol)) fail(); } catch { fail(); } }
}

export function validateCustomDefinition(def: CustomDefinition) {
  if (!CUSTOM_UUID.test(def.id) || !/^[a-z][a-z0-9_]{0,63}$/.test(def.key) ||
    !def.label?.trim() || def.label.length > 120 || !CUSTOM_TYPES.includes(def.type) ||
    !["contact", "opportunity", "location"].includes(def.scope) || !Number.isInteger(def.order) ||
    Math.abs(def.order) > 100000 || typeof def.archived !== "boolean" ||
    (def.folder_id !== null && !CUSTOM_UUID.test(def.folder_id))) throw new Error("Invalid custom definition");
  if (!Array.isArray(def.options) || def.options.length > 100 ||
    new Set(def.options.map(o => o.id)).size !== def.options.length ||
    def.options.some(o => !CUSTOM_UUID.test(o.id) || !o.label?.trim() || o.label.length > 120 || typeof o.archived !== "boolean") ||
    (!["single_select", "multi_select"].includes(def.type) && def.options.length)) throw new Error("Invalid field options");
  if (def.scope === "location" && /password|secret|token|api_?key|credential|sender|from_email/i.test(`${def.key} ${def.label}`))
    throw new Error("Custom values are content, not credentials or sender configuration");
}

/** No recursive expansion, HTML evaluation, optional fallbacks or unknown tokens. */
export function resolveCustom(text: string, definitions: CustomDefinition[], values: CustomValue[],
  subjects: Partial<Record<CustomScope, string>>): { text: string; errors: string[] } {
  const errors: string[] = [];
  const rendered = text.replace(/\{\{([^{}]+)\}\}/g, (token, ref: string) => {
    const trimmedRef = ref.trim();
    const customRef = trimmedRef.startsWith("custom.") ? trimmedRef.slice(7) : "";
    const def = customRef
      ? definitions.find(d => d.id === customRef || d.key === customRef)
      : undefined;
    const fail = (reason: string) => { errors.push(`${def?.label || trimmedRef}: ${reason}`); return token; };
    if (!def) return fail("missing reference");
    if (def.archived) return fail("archived reference");
    const subject = subjects[def.scope];
    if (!subject) return fail(`choose a ${def.scope} context`);
    const row = values.find(v => v.definition_id === def.id && v.subject_id === subject);
    if (!row) return fail("required value is unset");
    try { validateCustomValue(def, row.value); } catch { return fail("invalid value or archived option"); }
    if (row.value === "" || Array.isArray(row.value) && !row.value.length) return fail("required value is empty");
    let result: string;
    if (def.type === "single_select" || def.type === "multi_select") {
      const ids = Array.isArray(row.value) ? row.value : [row.value];
      result = ids.map(id => def.options.find(o => o.id === id)!.label).join(", ");
    } else result = String(row.value);
    if (/\{\{|\}\}/.test(result)) return fail("nested references are not allowed");
    return result;
  });
  if (/\{\{|\}\}/.test(rendered) && !errors.length) errors.push("Malformed merge reference");
  return { text: rendered, errors };
}

export type CustomOperator = "eq" | "ne" | "contains" | "lte" | "gt" | "before" | "after";
export function customOperators(type: CustomType): CustomOperator[] {
  return type === "number" ? ["eq", "ne", "lte", "gt"] : type === "date" ? ["eq", "ne", "before", "after"]
    : type === "boolean" || type === "single_select" ? ["eq", "ne"] : ["eq", "ne", "contains"];
}
export function compareCustom(def: CustomDefinition | undefined, row: CustomValue | undefined, op: CustomOperator, operand: string): boolean {
  if (!def || !row || def.archived || !customOperators(def.type).includes(op)) return false;
  try { validateCustomValue(def, row.value); } catch { return false; }
  const raw = row.value;
  if (def.type === "number") {
    if (operand.trim() === "" || !Number.isFinite(Number(operand))) return false;
    const n = Number(operand);
    return op === "eq" ? raw === n : op === "ne" ? raw !== n : op === "lte" ? Number(raw) <= n : Number(raw) > n;
  }
  if (def.type === "boolean") return ["true", "false"].includes(operand) && (op === "eq" ? raw === (operand === "true") : raw !== (operand === "true"));
  try { validateCustomValue(def, def.type === "multi_select" ? [operand] : operand); } catch { return false; }
  if (Array.isArray(raw)) return op === "contains" ? raw.includes(operand) : op === "eq" ? raw.length === 1 && raw[0] === operand : !raw.includes(operand);
  const a = String(raw).toLowerCase(), b = operand.toLowerCase();
  return op === "eq" ? a === b : op === "ne" ? a !== b : op === "contains" ? a.includes(b) : ["before", "lte"].includes(op) ? a < b : a > b;
}
