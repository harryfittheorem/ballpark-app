import { compareCustom, type CustomType, customOperators } from "./custom-data";
import { membershipKind, opportunityInStage, type CRMContact, type ContactAthlete, type ContactMembership } from "./contacts-model";

export type RuleField = "status" | "plan" | "remaining" | "expiry" | "pipeline" | "stage" | "opportunity_status" | "source" | "owner" | "name" | "permission" | "dnd" | "created" | "updated" | "activity" | `custom:${string}`;
export type RuleOperator = "eq" | "ne" | "contains" | "lte" | "gt" | "before" | "after";
export type ContactRule = { id: string; field: RuleField; op: RuleOperator; value: string };
export type ContactRuleGroup = { id: string; join: "AND" | "OR"; rules: ContactRule[] };
export type ContactAdvanced = {
  version: 1; join: "AND" | "OR"; groups: ContactRuleGroup[];
  tagScope: "contact" | "athlete"; tagMode: "any" | "all" | "none"; tagIds: string[];
};
export const RULE_FIELDS: [RuleField, string][] = [
  ["status", "Customer status"], ["plan", "Plan"], ["remaining", "Sessions remaining"],
  ["expiry", "Expiry"], ["pipeline", "Opportunity pipeline"], ["stage", "Opportunity stage"],
  ["opportunity_status", "Opportunity status"], ["source", "Source"], ["owner", "Owner"],
  ["name", "Contact name"], ["dnd", "DND (Do Not Disturb)"], ["permission", "SMS consent record"], ["created", "Date created"],
  ["updated", "Updated date"], ["activity", "Last activity date"],
];
export const RULE_OPERATORS: Record<RuleOperator, string> = {
  eq: "is", ne: "is not", contains: "contains", lte: "is less than or equal to",
  gt: "is greater than", before: "before", after: "after",
};
const dates = new Set<RuleField>(["expiry", "created", "updated", "activity"]);
const athleteFields = new Set<RuleField>(["status", "plan", "remaining", "expiry", "stage"]);
export const isDateRule = (field: RuleField) => dates.has(field);
export const ruleOperators = (field: RuleField, customType?: CustomType): RuleOperator[] => customType ? customOperators(customType) : dates.has(field) ? ["eq", "before", "after"]
  : field === "remaining" ? ["eq", "ne", "lte", "gt"]
  : field === "pipeline" || field === "opportunity_status" || field === "dnd" ? ["eq", "ne"]
  : ["eq", "ne", "contains"];
export const daysAgoDateKey = (days: number, nowMs = Date.now()): string => {
  const base = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  return new Date(base - Math.max(0, days) * 86400000).toISOString().slice(0, 10);
};
export const shiftDateKey = (dateStr: string, deltaDays: number): string => {
  const parsed = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return dateStr;
  return new Date(parsed + deltaDays * 86400000).toISOString().slice(0, 10);
};
export const emptyAdvanced = (): ContactAdvanced => ({
  version: 1, join: "AND", groups: [], tagScope: "contact", tagMode: "any", tagIds: [],
});
export const advancedCount = (value?: ContactAdvanced) => value ? value.groups.reduce((n, g) => n + g.rules.length, 0) + value.tagIds.length : 0;

const dateKey = (value: string | null | undefined) => {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Date(value).toISOString().slice(0, 10);
};
const combine = (values: boolean[], join: "AND" | "OR") => !values.length || (join === "AND" ? values.every(Boolean) : values.some(Boolean));

/** Bind all athlete, membership and athlete-tag conditions to one candidate.
 * An unknown value cannot satisfy a negative comparison. Tags never grant consent. */
export function matchesContactRules(contact: CRMContact, advanced: ContactAdvanced | undefined, now: number, quickPlan = "", quickStage = ""): boolean {
  if (!advanced || !advancedCount(advanced)) return true;
  const matchTags = (tags: { id: string }[] = []) => {
    if (!advanced.tagIds.length) return true;
    const ids = new Set(tags.map(t => t.id));
    return advanced.tagMode === "all" ? advanced.tagIds.every(id => ids.has(id))
      : advanced.tagMode === "none" ? advanced.tagIds.every(id => !ids.has(id)) : advanced.tagIds.some(id => ids.has(id));
  };
  const hasAthlete = !!quickPlan || advanced.tagScope === "athlete" && advanced.tagIds.length > 0
    || advanced.groups.some(g => g.rules.some(r => athleteFields.has(r.field)));
  const test = (rule: ContactRule, athlete?: ContactAthlete, membership?: ContactMembership): boolean => {
    if (rule.field.startsWith("custom:")) {
      const id = rule.field.slice(7);
      return compareCustom(contact.custom_definitions?.find(d => d.id === id && d.scope === "contact"),
        contact.custom_values?.find(v => v.definition_id === id && v.subject_id === contact.id), rule.op, rule.value);
    }
    let values: (string | number | null | undefined)[];
    switch (rule.field) {
      case "status": values = [membership ? membershipKind(membership, now) : athlete && contact.family_id ? "lead" : undefined]; break;
      case "plan": values = [membership?.plan]; break;
      case "remaining": values = [membership?.remaining]; break;
      case "expiry": values = [membership?.expiry_known ? dateKey(membership.expires_at) : undefined]; break;
      case "pipeline": values = contact.opportunities.map(o => o.pipeline_id); break;
      case "opportunity_status": values = contact.opportunities.map(o => o.status); break;
      case "stage": values = contact.opportunities.filter(o => !athlete || o.kid_id === athlete.id).flatMap(o => o.stage_keys || [o.stage_id, o.stage]); break;
      case "source": values = contact.source ? [contact.source] : contact.opportunities.map(o => o.source); break;
      case "owner": values = contact.owner ? [contact.owner] : contact.opportunities.map(o => o.owner); break;
      case "name": values = [contact.name]; break;
      case "permission": values = [contact.sms_permission]; break;
      case "dnd": values = [contact.dnd === true || String(contact.sms_permission || "").toLowerCase() === "stop" ? "enabled" : "disabled"]; break;
      case "created": values = [dateKey(contact.created_at)]; break;
      case "updated": values = [dateKey(contact.updated_at)]; break;
      case "activity": values = [dateKey(contact.last_activity_at)]; break;
      default: return false;
    }
    if (rule.field === "status" && values[0] === "review" && (rule.value !== "review" || rule.op !== "eq")) return false;
    if (rule.field === "permission" && values[0] === "unknown" && (rule.value !== "unknown" || rule.op !== "eq")) return false;
    const known = values.filter(v => v !== null && v !== undefined && v !== "");
    if (!rule.value.trim()) return false;
    // Excluding a pipeline or opportunity status includes contacts with no matching opportunity (including 0 opportunities).
    if (!known.length) {
      return (rule.field === "pipeline" || rule.field === "opportunity_status") && rule.op === "ne";
    }
    const compare = (raw: string | number) => {
      if (rule.field === "remaining") {
        const a = Number(raw), b = Number(rule.value);
        return Number.isFinite(a) && Number.isFinite(b) && (rule.op === "eq" ? a === b : rule.op === "ne" ? a !== b : rule.op === "lte" ? a <= b : a > b);
      }
      const a = String(raw).toLowerCase(), b = rule.value.toLowerCase();
      return rule.op === "eq" ? a === b : rule.op === "ne" ? a !== b : rule.op === "contains" ? a.includes(b) : rule.op === "before" ? a < b : a > b;
    };
    return rule.op === "ne" ? known.every(v => compare(v as string | number)) : known.some(v => compare(v as string | number));
  };
  const candidate = (athlete?: ContactAthlete, membership?: ContactMembership) =>
    (!quickPlan || membership?.plan === quickPlan)
    && (!quickStage || !athlete || contact.opportunities.some(o => o.kid_id === athlete.id && opportunityInStage(o, quickStage)))
    && (advanced.tagScope !== "athlete" || (!advanced.tagIds.length || !!athlete) && matchTags(athlete?.tags))
    && combine(advanced.groups.map(g => combine(g.rules.map(r => test(r, athlete, membership)), g.join)), advanced.join);
  if (advanced.tagScope === "contact" && !matchTags(contact.tags)) return false;
  return hasAthlete && contact.athletes.length > 0 ? contact.athletes.some(a => a.memberships.length
    ? a.memberships.some(m => candidate(a, m)) : candidate(a)) : candidate();
}
