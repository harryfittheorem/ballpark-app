export type CustomerKind = "lead" | "autopay" | "package" | "former" | "review";
export type ContactMembership = {
  id: string; plan: string; type: string; status: string; remaining: number | null;
  expires_at: string | null; expiry_known: boolean; started_at: string | null; subscription: boolean; ending: boolean;
};
import { matchesContactRules, type ContactAdvanced } from "./contact-rules";
import type { CustomDefinition, CustomValue } from "./custom-data";
export type ContactTag = { id: string; name: string; entity: "adult" | "family" | "athlete" };
export type ContactAthlete = { id: string; name: string; memberships: ContactMembership[]; tags?: ContactTag[] };
export type ContactOpportunity = {
  id?: string; name?: string; status?: string; pipeline_id?: string; stage_id?: string; stage_keys?: string[];
  thread_id: string; kid_id: string | null; athlete: string; stage: string;
  owner: string | null; source: string; program: string; next_action: string; updated_at: string | null;
};
export type ContactProfile = { name: string; email: string; phone: string; timezone: string; note: string; owner: string; source: string };
export type CRMContact = Omit<ContactProfile, "timezone"> & {
  id: string; family_id: string | null; phone: string; timezone?: string; version: number; updated_at: string | null;
  athletes: ContactAthlete[]; opportunities: ContactOpportunity[]; tags?: ContactTag[];
  created_at?: string | null; last_activity_at?: string | null; sms_permission?: string; dnd?: boolean;
  tag_scopes?: { family: boolean; adult: boolean };
  custom_definitions?: CustomDefinition[]; custom_values?: CustomValue[];
};
export type ContactFilters = { segment: string; owner: string; source: string; stage: string; plan: string; query: string; sort: string; advanced?: ContactAdvanced };
export type ContactList = { id: string; name: string; filters: ContactFilters; version: number; scope?: "private" | "location"; can_edit?: boolean };
export type ContactsSnapshot = { contacts: CRMContact[]; lists: ContactList[]; generated_at: string; custom_definitions?: CustomDefinition[]; tags?: ContactTag[]; permissions?: { manage_tags: boolean; bulk_tags: boolean; share_lists: boolean }; list_counts?: Record<string,number>; matching_ids?: string[] };
export const EMPTY_FILTERS: ContactFilters = { segment: "all", owner: "", source: "", stage: "", plan: "", query: "", sort: "recent" };
export const CONTACT_SEGMENTS = [
  ["all", "All contacts"], ["lead", "Leads only"], ["paying", "Paying customers"],
  ["autopay", "Autopay members"], ["package", "Active packages"], ["former", "Former / expired"], ["review", "Needs review"],
] as const;
export const CUSTOMER_LABELS: Record<CustomerKind, string> = {
  lead: "Lead", autopay: "Autopay member", package: "Package customer", former: "Former / expired", review: "Needs review",
};
export function membershipKind(m: ContactMembership, now: number): CustomerKind {
  if (["cancelled", "canceled", "expired", "inactive"].includes(m.status)) return "former";
  if (m.status !== "active" || (m.started_at && (!Number.isFinite(Date.parse(m.started_at)) || Date.parse(m.started_at) > now))) return "review";
  if (m.type === "otc") {
    if (m.remaining !== null && m.remaining <= 0) return "former";
    if (m.expiry_known && m.expires_at && Number.isFinite(Date.parse(m.expires_at)) && Date.parse(m.expires_at) <= now) return "former";
    if (m.remaining === null || !Number.isFinite(m.remaining) || !m.expiry_known || (m.expires_at && !Number.isFinite(Date.parse(m.expires_at)))) return "review";
    return "package";
  }
  if (m.type === "eft" && m.subscription && !m.ending) return "autopay";
  return "review";
}
export function contactKinds(contact: CRMContact, now: number): Set<CustomerKind> {
  const memberships = contact.athletes.flatMap(a => a.memberships);
  const kinds = new Set(memberships.map(m => membershipKind(m, now)));
  // Only exact relational family/athlete links establish absence of a paid plan.
  if (!contact.family_id || contact.opportunities.some(o => !o.kid_id)) kinds.add("review");
  // family_id=null contacts came from public booking forms — classify as leads too
  if (!contact.family_id || contact.athletes.some(a => !a.memberships.length)) kinds.add("lead");
  if (!kinds.size) kinds.add("review");
  return kinds;
}
export function inContactSegment(contact: CRMContact, segment: string, now: number): boolean {
  const kinds = contactKinds(contact, now), paid = kinds.has("autopay") || kinds.has("package");
  if (segment === "all") return true;
  if (segment === "paying") return paid;
  if (segment === "lead") return kinds.has("lead") && !paid && !kinds.has("former");
  if (segment === "former") return kinds.has("former") && !paid && !kinds.has("review");
  return kinds.has(segment as CustomerKind);
}
export const contactOwners = (c: CRMContact) => c.owner ? [c.owner] : c.opportunities.map(o => o.owner || "");
export const contactSources = (c: CRMContact) => c.source ? [c.source] : c.opportunities.map(o => o.source);
export const opportunityInStage = (o: ContactOpportunity, stage: string) => (o.stage_keys || [o.stage_id, o.stage]).includes(stage);
export function filterContacts(contacts: CRMContact[], f: ContactFilters, now: number): CRMContact[] {
  return contacts.filter(c => inContactSegment(c, f.segment, now)
    && (!f.owner || contactOwners(c).includes(f.owner))
    && (!f.source || contactSources(c).includes(f.source))
    // A plan and stage filter must match the SAME athlete, not different siblings.
    && (!f.plan || c.athletes.some(a => a.memberships.some(m => m.plan === f.plan)
      && (!f.stage || c.opportunities.some(o => o.kid_id === a.id && opportunityInStage(o, f.stage)))))
    && (!f.stage || f.plan || c.opportunities.some(o => opportunityInStage(o, f.stage)))
    && `${c.name} ${c.phone} ${c.email} ${contactOwners(c)} ${contactSources(c)} ${(c.tags || []).map(t => t.name)} ${c.athletes.map(a => `${a.name} ${a.memberships.map(m => m.plan)} ${(a.tags || []).map(t => t.name)}`)} ${c.opportunities.map(o => `${o.athlete} ${o.program} ${o.next_action}`)}`.toLowerCase().includes(f.query.trim().toLowerCase())
    && matchesContactRules(c, f.advanced, now, f.plan, f.stage)
  ).sort((a, b) => f.sort === "name" ? a.name.localeCompare(b.name)
    : f.sort === "owner" ? contactOwners(a).join().localeCompare(contactOwners(b).join()) || a.name.localeCompare(b.name)
    : f.sort === "created_desc" ? (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0) || a.name.localeCompare(b.name)
    : f.sort === "created_asc" ? (Date.parse(a.created_at || "") || 0) - (Date.parse(b.created_at || "") || 0) || a.name.localeCompare(b.name)
    : (Date.parse(b.updated_at || "") || 0) - (Date.parse(a.updated_at || "") || 0) || a.name.localeCompare(b.name));
}
