import type { FacebookLeadFormFilterRow, WorkflowTrigger } from "./suite-types";

export type FacebookFilterKind = "page" | "form";

export type FacebookPageOption = {
  id: string;
  name: string;
};

export type FacebookFormOption = {
  id: string;
  meta_form_id: string;
  page_id: string;
  name: string;
  active?: boolean;
};

export const FACEBOOK_FILTER_LABELS: Record<FacebookFilterKind, string> = {
  page: "Page is",
  form: "Form is",
};

export function createEmptyFacebookFilter(kind: FacebookFilterKind): FacebookLeadFormFilterRow {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `fb-${kind}-${Math.random().toString(36).slice(2, 9)}`;
  if (kind === "page") {
    return { id, kind: "page", page_id: "" };
  }
  return { id, kind: "form", form_ids: [] };
}

export function createDefaultFacebookFilters(): FacebookLeadFormFilterRow[] {
  return [
    createEmptyFacebookFilter("page"),
    createEmptyFacebookFilter("form"),
  ];
}

export function getFacebookTriggerFilterRows(
  trigger?: WorkflowTrigger,
  defaultWhenEmpty = false,
): FacebookLeadFormFilterRow[] {
  if (!trigger || trigger.type !== "facebook_lead_form_submitted") {
    return defaultWhenEmpty ? createDefaultFacebookFilters() : [];
  }
  const raw = trigger.filters?.facebook_filters;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map(row => {
      if (row.kind === "page") {
        return { id: row.id || createEmptyFacebookFilter("page").id, kind: "page", page_id: String(row.page_id || "").trim() };
      }
      return {
        id: row.id || createEmptyFacebookFilter("form").id,
        kind: "form",
        form_ids: Array.isArray(row.form_ids)
          ? [...new Set(row.form_ids.map(x => String(x || "").trim()).filter(Boolean))]
          : [],
      };
    });
  }
  return defaultWhenEmpty ? createDefaultFacebookFilters() : [];
}

export function getSelectedFacebookPageId(rows: FacebookLeadFormFilterRow[]): string {
  const pageRow = rows.find((r): r is Extract<FacebookLeadFormFilterRow, { kind: "page" }> => r.kind === "page");
  return pageRow?.page_id?.trim() || "";
}

export function getFormsForFacebookPage(
  forms: FacebookFormOption[],
  pageId: string,
): FacebookFormOption[] {
  const cleanPageId = pageId.trim();
  if (!cleanPageId) return forms;
  return forms.filter(f => f.page_id === cleanPageId);
}

export function pruneFormsForFacebookPage(
  rows: FacebookLeadFormFilterRow[],
  pageId: string,
  forms: FacebookFormOption[],
): FacebookLeadFormFilterRow[] {
  const cleanPageId = pageId.trim();
  if (!cleanPageId || forms.length === 0) return rows;
  const allowedIds = new Set<string>();
  for (const f of forms) {
    if (f.page_id === cleanPageId) {
      if (f.meta_form_id) allowedIds.add(f.meta_form_id);
      if (f.id) allowedIds.add(f.id);
    }
  }
  return rows.map(row => {
    if (row.kind !== "form" || row.form_ids.length === 0) return row;
    return {
      ...row,
      form_ids: row.form_ids.filter(id => allowedIds.has(id)),
    };
  });
}

export function formatFacebookTriggerSummary(
  trigger: WorkflowTrigger,
  pages: FacebookPageOption[],
  forms: FacebookFormOption[],
): string {
  const rows = getFacebookTriggerFilterRows(trigger, false);
  const pageRow = rows.find((r): r is Extract<FacebookLeadFormFilterRow, { kind: "page" }> => r.kind === "page");
  const formRow = rows.find((r): r is Extract<FacebookLeadFormFilterRow, { kind: "form" }> => r.kind === "form");

  const pageId = pageRow?.page_id?.trim() || "";
  const pageName = pageId
    ? pages.find(p => p.id === pageId)?.name || pageId
    : "Any";

  const formIds = formRow?.form_ids || [];
  let formSummary = "Any";
  if (formIds.length > 0) {
    const names = formIds.map(id => {
      const match = forms.find(f => f.meta_form_id === id || f.id === id);
      return match?.name || id;
    });
    formSummary = names.length === 1 ? names[0] : `${names[0]} (+${names.length - 1} more)`;
  }

  return `Page is ${pageName} • Form is ${formSummary}`;
}

export function evaluateFacebookTriggerMatch(
  trigger: WorkflowTrigger,
  submission: { page_id?: string | null; meta_form_id?: string | null; form_id?: string | null },
): { matched: boolean; failedReason?: string } {
  if (trigger.type !== "facebook_lead_form_submitted") {
    return { matched: false, failedReason: "Trigger is not Facebook lead form submitted" };
  }
  const rows = getFacebookTriggerFilterRows(trigger, false);
  const subPageId = (submission.page_id || "").trim();
  const subMetaFormId = (submission.meta_form_id || "").trim();
  const subFormId = (submission.form_id || "").trim();

  for (const row of rows) {
    if (row.kind === "page") {
      const reqPageId = row.page_id.trim();
      if (reqPageId && reqPageId !== subPageId) {
        return { matched: false, failedReason: `Page is ${reqPageId} (received ${subPageId || "none"})` };
      }
    } else if (row.kind === "form") {
      const reqFormIds = row.form_ids.map(x => x.trim()).filter(Boolean);
      if (reqFormIds.length > 0) {
        const hit =
          (subMetaFormId !== "" && reqFormIds.includes(subMetaFormId)) ||
          (subFormId !== "" && reqFormIds.includes(subFormId));
        if (!hit) {
          return {
            matched: false,
            failedReason: `Form is not in selected forms (${reqFormIds.join(", ")})`,
          };
        }
      }
    }
  }

  return { matched: true };
}
