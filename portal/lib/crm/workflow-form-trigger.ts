import type { FormSubmittedFilterRow, WorkflowTrigger } from "./suite-types";

export type FormFilterKind = "form" | "tag" | "source";

export type LeadCaptureFormOption = {
  id: string;
  name: string;
  slug: string;
  status?: string;
};

export const FORM_FILTER_LABELS: Record<FormFilterKind, string> = {
  form: "Form is",
  tag: "Contact tag",
  source: "Source is",
};

export function createEmptyFormFilter(kind: FormFilterKind): FormSubmittedFilterRow {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `form-${kind}-${Math.random().toString(36).slice(2, 9)}`;
  if (kind === "tag") {
    return { id, kind: "tag", operator: "contains_any", tags: [] };
  }
  if (kind === "source") {
    return { id, kind: "source", value: "" };
  }
  return { id, kind: "form", form_ids: [] };
}

export function createDefaultFormFilters(): FormSubmittedFilterRow[] {
  return [createEmptyFormFilter("form")];
}

export function getFormTriggerFilterRows(
  trigger?: WorkflowTrigger,
  defaultWhenEmpty = false,
): FormSubmittedFilterRow[] {
  if (!trigger || trigger.type !== "form_submitted") {
    return defaultWhenEmpty ? createDefaultFormFilters() : [];
  }
  const raw = trigger.filters?.form_filters;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map(row => {
      if (row.kind === "tag") {
        const op =
          row.operator === "equals" || row.operator === "not_equals" || row.operator === "contains_any"
            ? row.operator
            : "contains_any";
        return {
          id: row.id || createEmptyFormFilter("tag").id,
          kind: "tag" as const,
          operator: op,
          tags: Array.isArray(row.tags)
            ? [...new Set(row.tags.map(x => String(x || "").trim()).filter(Boolean))]
            : [],
        };
      }
      if (row.kind === "source") {
        return {
          id: row.id || createEmptyFormFilter("source").id,
          kind: "source" as const,
          value: String(row.value || "").trim(),
        };
      }
      return {
        id: row.id || createEmptyFormFilter("form").id,
        kind: "form" as const,
        form_ids: Array.isArray(row.form_ids)
          ? [...new Set(row.form_ids.map(x => String(x || "").trim()).filter(Boolean))]
          : [],
      };
    });
  }
  return defaultWhenEmpty ? createDefaultFormFilters() : [];
}

export function formatFormTriggerSummary(
  trigger: WorkflowTrigger,
  forms: LeadCaptureFormOption[],
): string {
  const rows = getFormTriggerFilterRows(trigger, false);
  const parts: string[] = [];

  const formRow = rows.find((r): r is Extract<FormSubmittedFilterRow, { kind: "form" }> => r.kind === "form");
  const formIds = formRow?.form_ids || [];
  if (formIds.length > 0) {
    const names = formIds.map(id => {
      const match = forms.find(f => f.id === id || f.slug === id);
      return match?.name || id;
    });
    parts.push(names.length === 1 ? `Form is ${names[0]}` : `Form is ${names[0]} (+${names.length - 1} more)`);
  } else {
    parts.push("Form is Any");
  }

  for (const row of rows) {
    if (row.kind === "tag" && row.tags.length > 0) {
      const opLabel =
        row.operator === "not_equals" ? "does not include" : row.operator === "equals" ? "is" : "includes";
      parts.push(`Tag ${opLabel} ${row.tags.join(", ")}`);
    } else if (row.kind === "source" && row.value.trim()) {
      parts.push(`Source is ${row.value.trim()}`);
    }
  }

  return parts.join(" • ");
}

export function evaluateFormTriggerMatch(
  trigger: WorkflowTrigger,
  submission: {
    form_id?: string | null;
    form_slug?: string | null;
    source?: string | null;
    contact_tags?: string[];
  },
): { matched: boolean; failedReason?: string } {
  if (trigger.type !== "form_submitted") {
    return { matched: false, failedReason: "Trigger is not Form submitted" };
  }
  const rows = getFormTriggerFilterRows(trigger, false);
  const subFormId = (submission.form_id || "").trim();
  const subFormSlug = (submission.form_slug || "").trim();
  const subSource = (submission.source || "").trim().toLowerCase();
  const contactTags = new Set((submission.contact_tags || []).map(t => t.trim().toLowerCase()).filter(Boolean));

  for (const row of rows) {
    if (row.kind === "form") {
      const reqIds = row.form_ids.map(x => x.trim()).filter(Boolean);
      if (reqIds.length > 0) {
        const hit =
          (subFormId !== "" && reqIds.includes(subFormId)) ||
          (subFormSlug !== "" && reqIds.includes(subFormSlug));
        if (!hit) {
          return { matched: false, failedReason: "Submitted form does not match selected form filter" };
        }
      }
    } else if (row.kind === "tag") {
      const reqTags = row.tags.map(t => t.trim().toLowerCase()).filter(Boolean);
      if (reqTags.length > 0) {
        if (row.operator === "not_equals") {
          if (reqTags.some(t => contactTags.has(t))) {
            return { matched: false, failedReason: "Contact has excluded tag" };
          }
        } else if (row.operator === "equals") {
          if (!reqTags.every(t => contactTags.has(t))) {
            return { matched: false, failedReason: "Contact is missing required tag(s)" };
          }
        } else {
          if (!reqTags.some(t => contactTags.has(t))) {
            return { matched: false, failedReason: "Contact does not have any matching tag" };
          }
        }
      }
    } else if (row.kind === "source") {
      const reqSrc = row.value.trim().toLowerCase();
      if (reqSrc && reqSrc !== subSource) {
        return { matched: false, failedReason: `Source is ${subSource || "none"} (expected ${reqSrc})` };
      }
    }
  }

  return { matched: true };
}
