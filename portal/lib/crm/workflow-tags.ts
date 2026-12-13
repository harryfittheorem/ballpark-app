import type { WorkflowStep, WorkflowTrigger } from "./suite-types";

export type TagSummary = { id?: string; name: string };

export function normalizeTagName(raw: string): string {
  return String(raw || "").trim();
}

export function tagKey(raw: string): string {
  return normalizeTagName(raw).toLowerCase();
}

/**
 * Trim, deduplicate case-insensitively, and resolve to canonical casing of
 * matching tags that already exist in the current location.
 */
export function dedupeTagNames(
  tags: string[],
  existingTags: TagSummary[] = [],
): string[] {
  const canonicalByKey = new Map<string, string>();
  for (const existing of existingTags) {
    const clean = normalizeTagName(existing.name);
    if (clean) canonicalByKey.set(clean.toLowerCase(), clean);
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const clean = normalizeTagName(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(canonicalByKey.get(key) ?? clean);
  }
  return result;
}

/**
 * Shared validation rule for all required tag fields (Add tag, Remove tag,
 * tag-based conditions).
 */
export function validateRequiredTags(tags: string[]): string | null {
  const cleaned = dedupeTagNames(tags);
  if (cleaned.length === 0) {
    return "Select at least one tag.";
  }
  return null;
}

/**
 * Extract canonical tag names from any tag-bearing workflow step
 * (`tag`, `remove_tag`, or `branch` with `field === "contact_tag"`).
 */
export function resolveStepTagNames(
  step: Pick<WorkflowStep, "type" | "field" | "tag_id" | "tags">,
  existingTags: TagSummary[] = [],
): string[] {
  const names: string[] = [];
  if (Array.isArray(step.tags)) {
    names.push(...step.tags);
  }
  if (step.tag_id) {
    const byId = existingTags.find(t => t.id && t.id === step.tag_id);
    if (byId?.name) names.push(byId.name);
    else if (step.type === "remove_tag") names.push(step.tag_id);
  }
  return dedupeTagNames(names, existingTags);
}

/**
 * Return any tag names in `candidateTags` that do not exist in `existingTags`
 * (case-insensitive, trimmed comparison).
 */
export function findMissingTagNames(
  candidateTags: string[],
  existingTags: TagSummary[],
): string[] {
  const existingKeys = new Set(
    existingTags.map(t => tagKey(t.name)).filter(Boolean),
  );
  const missingSeen = new Set<string>();
  const missing: string[] = [];
  for (const raw of candidateTags) {
    const clean = normalizeTagName(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!existingKeys.has(key) && !missingSeen.has(key)) {
      missingSeen.add(key);
      missing.push(clean);
    }
  }
  return missing;
}

/**
 * Find any tag names referenced by workflow triggers (both `contact_has_tags`
 * and single-tag `tag` filters) that do not exist in the current location
 * (case-insensitive, trimmed comparison).
 */
export function findMissingTriggerTags(
  triggers: WorkflowTrigger[],
  existingTags: TagSummary[],
): string[] {
  const collected: string[] = [];
  for (const trig of triggers) {
    if (Array.isArray(trig.filters?.contact_has_tags)) {
      collected.push(...trig.filters.contact_has_tags);
    }
    if (trig.filters?.tag) {
      collected.push(trig.filters.tag);
    }
    if (Array.isArray(trig.filters?.stage_filters)) {
      for (const sf of trig.filters.stage_filters) {
        if (sf.kind === "tag" && Array.isArray(sf.tags)) {
          collected.push(...sf.tags);
        }
      }
    }
    if (Array.isArray(trig.filters?.contact_filters)) {
      for (const cf of trig.filters.contact_filters) {
        if (cf.kind === "tag" && Array.isArray(cf.tags)) {
          collected.push(...cf.tags);
        }
      }
    }
  }
  return findMissingTagNames(collected, existingTags);
}

/**
 * Return triggers with all tag names trimmed, deduplicated case-insensitively,
 * and matched to the canonical casing of existing location tags.
 */
export function canonicalizeTriggerTags(
  triggers: WorkflowTrigger[],
  existingTags: TagSummary[],
): WorkflowTrigger[] {
  return triggers.map(trig => {
    if (!trig.filters) return trig;
    const nextFilters = { ...trig.filters };
    if (Array.isArray(nextFilters.contact_has_tags)) {
      const cleaned = dedupeTagNames(nextFilters.contact_has_tags, existingTags);
      if (cleaned.length > 0) nextFilters.contact_has_tags = cleaned;
      else delete nextFilters.contact_has_tags;
    }
    if (typeof nextFilters.tag === "string") {
      const cleaned = dedupeTagNames([nextFilters.tag], existingTags);
      if (cleaned.length > 0) nextFilters.tag = cleaned[0];
      else delete nextFilters.tag;
    }
    if (Array.isArray(nextFilters.stage_filters)) {
      nextFilters.stage_filters = nextFilters.stage_filters.map(sf =>
        sf.kind === "tag"
          ? { ...sf, tags: dedupeTagNames(sf.tags || [], existingTags) }
          : sf,
      );
    }
    if (Array.isArray(nextFilters.contact_filters)) {
      nextFilters.contact_filters = nextFilters.contact_filters
        .map(cf => ({ ...cf, tags: dedupeTagNames(cf.tags || [], existingTags) }))
        .filter(cf => cf.tags.length > 0);
      if (nextFilters.contact_filters.length === 0) {
        delete nextFilters.contact_filters;
      }
    }
    return { ...trig, filters: nextFilters };
  });
}

/**
 * Canonicalize tag references on a workflow step (`tag`, `remove_tag`, or
 * `branch` with `field === "contact_tag"`). For `tag` (Add tag), also populates
 * `tag_id` with the first matching tag's ID for backward compatibility.
 */
export function canonicalizeStepTags(
  step: WorkflowStep,
  existingTags: TagSummary[],
): WorkflowStep {
  if (step.type === "tag") {
    const cleaned = resolveStepTagNames(step, existingTags);
    const firstMatch = cleaned[0]
      ? existingTags.find(t => tagKey(t.name) === tagKey(cleaned[0]))
      : undefined;
    return {
      ...step,
      tags: cleaned,
      tag_id: firstMatch?.id || step.tag_id || undefined,
    };
  }
  if (step.type === "remove_tag") {
    const cleaned = resolveStepTagNames(step, existingTags);
    return {
      ...step,
      tags: cleaned,
      tag_id: undefined,
    };
  }
  if (step.type === "branch" && step.field === "contact_tag") {
    const cleaned = dedupeTagNames(step.tags || [], existingTags);
    return {
      ...step,
      tags: cleaned,
    };
  }
  return step;
}

/**
 * Runtime helper for Remove tag: removes matching tags (case-insensitive,
 * trimmed) and silently skips any tag not present on the contact.
 */
export function applyRemoveTags(
  contactTagNames: string[],
  tagsToRemove: string[],
): { remaining: string[]; removed: string[]; skipped: string[] } {
  const contactKeys = new Set(contactTagNames.map(tagKey).filter(Boolean));
  const removeKeys = new Set(tagsToRemove.map(tagKey).filter(Boolean));
  const removed: string[] = [];
  const skipped: string[] = [];
  for (const raw of dedupeTagNames(tagsToRemove)) {
    if (contactKeys.has(tagKey(raw))) removed.push(raw);
    else skipped.push(raw);
  }
  const remaining = contactTagNames.filter(name => !removeKeys.has(tagKey(name)));
  return { remaining, removed, skipped };
}

/**
 * Validate a Contact tag (`tag_changed`) trigger:
 * - Must explicitly choose either "Tag added" ('added') or "Tag removed" ('removed').
 * - Must specify a non-empty tag name.
 */
export function validateTagTrigger(trigger: WorkflowTrigger): string | null {
  if (trigger.type !== "tag_changed") return null;
  const action = trigger.filters?.tag_action;
  if (action !== "added" && action !== "removed") {
    return "Choose either Tag added or Tag removed for the Contact tag trigger.";
  }
  const tag = normalizeTagName(trigger.filters?.tag || "");
  if (!tag) {
    return "Select a tag for the Contact tag trigger.";
  }
  return null;
}

/**
 * Pure mirror of `crm_suite_trigger_matches` for Contact tag (`tag_changed`) events.
 * Fires only when `tag_action` ('added' | 'removed') and tag name/id both match.
 */
export function matchesTagTrigger(
  trigger: WorkflowTrigger,
  event: { tag_action?: string; tag?: string; tag_id?: string },
  existingTags: TagSummary[] = [],
): boolean {
  if (trigger.type !== "tag_changed") return false;
  const reqAction = trigger.filters?.tag_action;
  if (reqAction !== "added" && reqAction !== "removed") return false;
  if ((event.tag_action || "").toLowerCase().trim() !== reqAction) return false;
  const reqTagKey = tagKey(trigger.filters?.tag || "");
  if (!reqTagKey) return false;
  const eventTagKey = tagKey(event.tag || "");
  const eventTagId = (event.tag_id || "").toLowerCase().trim();
  if (eventTagKey === reqTagKey || eventTagId === reqTagKey) return true;
  if (eventTagId) {
    const resolved = existingTags.find(t => (t.id || "").toLowerCase() === eventTagId);
    if (resolved && tagKey(resolved.name) === reqTagKey) return true;
  }
  return false;
}
