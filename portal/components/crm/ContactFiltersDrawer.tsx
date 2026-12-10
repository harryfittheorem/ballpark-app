"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Search, X } from "lucide-react";
import {
  CUSTOMER_LABELS,
  EMPTY_FILTERS,
  type ContactFilters,
  type ContactTag,
} from "@/lib/crm/contacts-model";
import {
  daysAgoDateKey,
  emptyAdvanced,
  shiftDateKey,
  type ContactAdvanced,
  type ContactRule,
  type ContactRuleGroup,
  type RuleField,
  type RuleOperator,
} from "@/lib/crm/contact-rules";
import type { CustomDefinition } from "@/lib/crm/custom-data";
import type { SalesPipeline, SalesStage } from "@/lib/crm/pipeline-types";

type DateMode = "more_than_days" | "last_days" | "between" | "before" | "after" | "on";

type FieldItem = {
  id: string;
  category: "contact" | "pipeline" | "tags" | "custom";
  label: string;
  field?: RuleField;
  kind: "date" | "dnd" | "pipeline" | "stage" | "opp_status" | "select" | "text" | "number" | "tags" | "custom";
};

export type ActiveFilterChip = {
  id: string;
  label: string;
  onRemove: () => void;
};

const DATE_FIELDS = new Set<RuleField>(["created", "updated", "activity", "expiry"]);
const OPP_STATUSES = ["Open", "Won", "Lost", "Abandoned"] as const;

export function buildActiveFilterChips({
  filters,
  setFilters,
  tags,
  pipelines,
  stages,
  stageLabels,
  definitions,
}: {
  filters: ContactFilters;
  setFilters: (updater: (f: ContactFilters) => ContactFilters) => void;
  tags: ContactTag[];
  pipelines: SalesPipeline[];
  stages: SalesStage[];
  stageLabels: Record<string, string>;
  definitions: CustomDefinition[];
}): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];
  const pipelineName = (id: string) => pipelines.find(p => p.id === id)?.name || id;
  const stageName = (id: string) => {
    const found = stages.find(s => s.id === id);
    if (found) {
      const pName = pipelines.find(p => p.id === found.pipeline_id)?.name;
      return pName ? `${pName} › ${found.name}` : found.name;
    }
    return stageLabels[id] || id;
  };
  const fieldLabel = (field: RuleField): string => {
    if (field.startsWith("custom:")) {
      const def = definitions.find(d => `custom:${d.id}` === field);
      return def?.label || "Custom field";
    }
    const map: Record<string, string> = {
      created: "Created",
      updated: "Updated",
      activity: "Last activity",
      expiry: "Expiry",
      pipeline: "Pipeline",
      stage: "Stage",
      opportunity_status: "Opportunity status",
      source: "Source",
      owner: "Owner",
      name: "Name",
      status: "Status",
      plan: "Plan",
      remaining: "Sessions",
      permission: "SMS consent",
      dnd: "DND",
    };
    return map[field] || field;
  };
  const opLabel = (field: RuleField, op: RuleOperator): string => {
    if (field === "pipeline" || field === "stage" || field === "opportunity_status") {
      return op === "ne" ? "Exclude" : "Include";
    }
    if (DATE_FIELDS.has(field)) {
      return op === "before" ? "before" : op === "after" ? "after" : "on";
    }
    const map: Record<RuleOperator, string> = {
      eq: "is",
      ne: "is not",
      contains: "contains",
      lte: "≤",
      gt: ">",
      before: "before",
      after: "after",
    };
    return map[op] || op;
  };
  const valueLabel = (field: RuleField, value: string): string => {
    if (field === "pipeline") return pipelineName(value);
    if (field === "stage") return stageName(value);
    if (field === "status") return CUSTOMER_LABELS[value as keyof typeof CUSTOMER_LABELS] || value;
    if (field.startsWith("custom:")) {
      const def = definitions.find(d => `custom:${d.id}` === field);
      return def?.options.find(o => o.id === value)?.label || value;
    }
    return value;
  };

  if (filters.owner) {
    chips.push({
      id: "quick:owner",
      label: `Owner: ${filters.owner}`,
      onRemove: () => setFilters(f => ({ ...f, owner: "" })),
    });
  }
  if (filters.source) {
    chips.push({
      id: "quick:source",
      label: `Source: ${filters.source}`,
      onRemove: () => setFilters(f => ({ ...f, source: "" })),
    });
  }
  if (filters.stage) {
    chips.push({
      id: "quick:stage",
      label: `Stage: ${stageName(filters.stage)}`,
      onRemove: () => setFilters(f => ({ ...f, stage: "" })),
    });
  }
  if (filters.plan) {
    chips.push({
      id: "quick:plan",
      label: `Plan: ${filters.plan}`,
      onRemove: () => setFilters(f => ({ ...f, plan: "" })),
    });
  }

  const adv = filters.advanced;
  if (adv) {
    for (const group of adv.groups) {
      // Detect a "between" date group (2 rules on the same date field: after + before)
      if (
        group.join === "AND" &&
        group.rules.length === 2 &&
        DATE_FIELDS.has(group.rules[0].field) &&
        group.rules[0].field === group.rules[1].field &&
        group.rules[0].op === "after" &&
        group.rules[1].op === "before"
      ) {
        const start = shiftDateKey(group.rules[0].value, 1);
        const end = shiftDateKey(group.rules[1].value, -1);
        chips.push({
          id: `group:${group.id}`,
          label: `${fieldLabel(group.rules[0].field)}: ${start} → ${end}`,
          onRemove: () =>
            setFilters(f => {
              const cur = f.advanced || emptyAdvanced();
              return { ...f, advanced: { ...cur, groups: cur.groups.filter(g => g.id !== group.id) } };
            }),
        });
        continue;
      }
      for (const rule of group.rules) {
        const chipLabel =
          rule.field === "dnd"
            ? (rule.op === "ne" && rule.value === "enabled") || (rule.op === "eq" && rule.value === "disabled")
              ? "DND: Exclude DND"
              : "DND: Include only DND"
            : `${fieldLabel(rule.field)}: ${opLabel(rule.field, rule.op)} ${valueLabel(rule.field, rule.value)}`;
        chips.push({
          id: `rule:${group.id}:${rule.id}`,
          label: chipLabel,
          onRemove: () =>
            setFilters(f => {
              const cur = f.advanced || emptyAdvanced();
              const nextGroups = cur.groups
                .map(g => (g.id === group.id ? { ...g, rules: g.rules.filter(r => r.id !== rule.id) } : g))
                .filter(g => g.rules.length > 0);
              return { ...f, advanced: { ...cur, groups: nextGroups } };
            }),
        });
      }
    }
    if (adv.tagIds.length > 0) {
      const modeText = adv.tagMode === "none" ? "Exclude" : adv.tagMode === "all" ? "Has all" : "Has any";
      for (const tagId of adv.tagIds) {
        const tag = tags.find(t => t.id === tagId);
        chips.push({
          id: `tag:${tagId}`,
          label: `Tag (${modeText}): ${tag?.name || tagId}`,
          onRemove: () =>
            setFilters(f => {
              const cur = f.advanced || emptyAdvanced();
              return { ...f, advanced: { ...cur, tagIds: cur.tagIds.filter(id => id !== tagId) } };
            }),
        });
      }
    }
  }
  return chips;
}

export default function ContactFiltersDrawer({
  filters,
  setFilters,
  tags,
  pipelines,
  stages,
  stageLabels,
  owners,
  sources,
  plans,
  definitions = [],
  now,
  count,
  busy,
  onSaveSmartList,
  onClose,
}: {
  filters: ContactFilters;
  setFilters: (updater: (f: ContactFilters) => ContactFilters) => void;
  tags: ContactTag[];
  pipelines: SalesPipeline[];
  stages: SalesStage[];
  stageLabels: Record<string, string>;
  owners: string[];
  sources: string[];
  plans: string[];
  definitions?: CustomDefinition[];
  now: number;
  count: number;
  busy: boolean;
  onSaveSmartList: () => void;
  onClose: () => void;
}) {
  const [fieldQuery, setFieldQuery] = useState("");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    contact: true,
    pipeline: true,
    tags: true,
    custom: false,
  });
  const [activeFieldId, setActiveFieldId] = useState<string>("created");

  // Date field editor state
  const [dateMode, setDateMode] = useState<DateMode>("more_than_days");
  const [daysInput, setDaysInput] = useState("14");
  const [dateSingle, setDateSingle] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Generic / Pipeline / Select rule editor state
  const [ruleOp, setRuleOp] = useState<RuleOperator>("eq");
  const [ruleValue, setRuleValue] = useState("");
  const [tagSearch, setTagSearch] = useState("");

  const advanced = filters.advanced || emptyAdvanced();
  const activeChips = useMemo(
    () => buildActiveFilterChips({ filters, setFilters, tags, pipelines, stages, stageLabels, definitions }),
    [filters, setFilters, tags, pipelines, stages, stageLabels, definitions]
  );

  const activePipelines = useMemo(
    () => pipelines.filter(p => !p.archived).sort((a, b) => a.position - b.position),
    [pipelines]
  );
  const stageOptions = useMemo(() => {
    const pipelineMap = new Map(pipelines.map(p => [p.id, p.name]));
    const fromPipelines = stages
      .filter(s => !s.archived)
      .map(s => ({
        id: s.id,
        label: pipelineMap.get(s.pipeline_id) ? `${pipelineMap.get(s.pipeline_id)} › ${s.name}` : s.name,
      }));
    if (fromPipelines.length) return fromPipelines;
    return Object.entries(stageLabels).map(([id, label]) => ({ id, label }));
  }, [pipelines, stages, stageLabels]);

  const allFields = useMemo<FieldItem[]>(() => {
    const base: FieldItem[] = [
      { id: "dnd", category: "contact", label: "DND (Do Not Disturb)", field: "dnd", kind: "dnd" },
      { id: "created", category: "contact", label: "Created date", field: "created", kind: "date" },
      { id: "name", category: "contact", label: "Contact name", field: "name", kind: "text" },
      { id: "source", category: "contact", label: "Contact source", field: "source", kind: "select" },
      { id: "owner", category: "contact", label: "Owner", field: "owner", kind: "select" },
      { id: "status", category: "contact", label: "Customer status", field: "status", kind: "select" },
      { id: "plan", category: "contact", label: "Membership plan", field: "plan", kind: "select" },
      { id: "remaining", category: "contact", label: "Sessions remaining", field: "remaining", kind: "number" },
      { id: "updated", category: "contact", label: "Updated date", field: "updated", kind: "date" },
      { id: "activity", category: "contact", label: "Last activity date", field: "activity", kind: "date" },
      { id: "pipeline", category: "pipeline", label: "Opportunity pipeline", field: "pipeline", kind: "pipeline" },
      { id: "stage", category: "pipeline", label: "Pipeline stage", field: "stage", kind: "stage" },
      { id: "opportunity_status", category: "pipeline", label: "Opportunity status", field: "opportunity_status", kind: "opp_status" },
      { id: "tags", category: "tags", label: "Tags (include / exclude)", kind: "tags" },
    ];
    const customItems: FieldItem[] = definitions
      .filter(d => d.scope === "contact" && !d.archived)
      .map(d => ({
        id: `custom:${d.id}`,
        category: "custom",
        label: d.label,
        field: `custom:${d.id}` as RuleField,
        kind: "custom",
      }));
    return [...base, ...customItems];
  }, [definitions]);

  const filteredFields = useMemo(() => {
    const q = fieldQuery.trim().toLowerCase();
    if (!q) return allFields;
    return allFields.filter(item => item.label.toLowerCase().includes(q));
  }, [allFields, fieldQuery]);

  const pushGroup = (rules: ContactRule[], join: "AND" | "OR" = "AND") => {
    if (!rules.length) return;
    const nextGroup: ContactRuleGroup = { id: crypto.randomUUID(), join, rules };
    setFilters(f => {
      const cur = f.advanced || emptyAdvanced();
      return { ...f, advanced: { ...cur, join: "AND", groups: [...cur.groups, nextGroup] } };
    });
  };

  const clearAllFilters = () => {
    setFilters(f => ({
      ...EMPTY_FILTERS,
      segment: f.segment,
      sort: f.sort,
      query: f.query,
    }));
  };

  const selectField = (item: FieldItem) => {
    if (activeFieldId === item.id) {
      setActiveFieldId("");
      return;
    }
    setActiveFieldId(item.id);
    setRuleValue(item.kind === "dnd" ? "enabled" : "");
    if (item.kind === "text") setRuleOp("contains");
    else if (item.kind === "dnd") setRuleOp("ne");
    else setRuleOp("eq");
  };

  const applyDateRule = (field: RuleField) => {
    if (dateMode === "more_than_days") {
      const days = Math.max(1, Math.floor(Number(daysInput) || 0));
      if (!days) return;
      pushGroup([{ id: crypto.randomUUID(), field, op: "before", value: daysAgoDateKey(days, now) }]);
      return;
    }
    if (dateMode === "last_days") {
      const days = Math.max(1, Math.floor(Number(daysInput) || 0));
      if (!days) return;
      pushGroup([{ id: crypto.randomUUID(), field, op: "after", value: daysAgoDateKey(days + 1, now) }]);
      return;
    }
    if (dateMode === "between") {
      if (!dateFrom || !dateTo) return;
      const [start, end] = dateFrom <= dateTo ? [dateFrom, dateTo] : [dateTo, dateFrom];
      pushGroup([
        { id: crypto.randomUUID(), field, op: "after", value: shiftDateKey(start, -1) },
        { id: crypto.randomUUID(), field, op: "before", value: shiftDateKey(end, 1) },
      ], "AND");
      return;
    }
    if (!dateSingle) return;
    const op: RuleOperator = dateMode === "before" ? "before" : dateMode === "after" ? "after" : "eq";
    pushGroup([{ id: crypto.randomUUID(), field, op, value: dateSingle }]);
  };

  const applySimpleRule = (field: RuleField) => {
    const trimmed = ruleValue.trim();
    if (!trimmed) return;
    pushGroup([{ id: crypto.randomUUID(), field, op: ruleOp, value: trimmed }]);
    setRuleValue("");
  };

  const renderFieldEditor = (item: FieldItem) => {
    if (item.kind === "dnd") {
      const mode: "exclude" | "include" = ruleOp === "eq" ? "include" : "exclude";
      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>DND filter for contacts &amp; bulk actions</label>
            <div className="gfd-seg">
              <button type="button" className={mode === "exclude" ? "active" : ""} onClick={() => setRuleOp("ne")}>
                Exclude DND
              </button>
              <button type="button" className={mode === "include" ? "active" : ""} onClick={() => setRuleOp("eq")}>
                Include only DND
              </button>
            </div>
          </div>
          <p className="gfd-hint">
            {mode === "exclude"
              ? "Hides contacts with DND enabled so they are excluded from the list and any bulk actions."
              : "Shows only contacts with DND enabled (STOP)."}
          </p>
          <div className="gfd-editor-actions">
            <button
              type="button"
              className="ghc-btn primary"
              disabled={busy}
              onClick={() => {
                // Replace any existing DND rule so Exclude / Include stay mutually exclusive.
                setFilters(f => {
                  const cur = f.advanced || emptyAdvanced();
                  const withoutDnd = cur.groups
                    .map(g => ({ ...g, rules: g.rules.filter(r => r.field !== "dnd") }))
                    .filter(g => g.rules.length > 0);
                  const nextGroup: ContactRuleGroup = {
                    id: crypto.randomUUID(),
                    join: "AND",
                    rules: [{ id: crypto.randomUUID(), field: "dnd", op: mode === "exclude" ? "ne" : "eq", value: "enabled" }],
                  };
                  return { ...f, advanced: { ...cur, join: "AND", groups: [...withoutDnd, nextGroup] } };
                });
              }}
            >
              <Plus size={13} /> {mode === "exclude" ? "Exclude DND contacts" : "Include only DND contacts"}
            </button>
          </div>
        </div>
      );
    }

    if (item.kind === "date" && item.field) {
      const dateField = item.field;
      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>Condition</label>
            <select value={dateMode} onChange={e => setDateMode(e.target.value as DateMode)}>
              <option value="more_than_days">More than X days ago</option>
              <option value="last_days">Within last X days</option>
              <option value="between">Between specific dates</option>
              <option value="before">Before date</option>
              <option value="after">After date</option>
              <option value="on">On exact date</option>
            </select>
          </div>

          {(dateMode === "more_than_days" || dateMode === "last_days") && (
            <>
              <div className="gfd-presets">
                {(dateMode === "more_than_days" ? [14, 30, 60, 90] : [7, 14, 30, 60]).map(d => (
                  <button
                    key={d}
                    type="button"
                    className={`gfd-preset ${daysInput === String(d) ? "active" : ""}`}
                    onClick={() => setDaysInput(String(d))}
                  >
                    {dateMode === "more_than_days" ? `> ${d} days` : `Last ${d} days`}
                  </button>
                ))}
              </div>
              <div className="gfd-field">
                <label>{dateMode === "more_than_days" ? "More than how many days ago?" : "Within the last how many days?"}</label>
                <div className="gfd-days-input">
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={daysInput}
                    onChange={e => setDaysInput(e.target.value)}
                  />
                  <span>days</span>
                </div>
              </div>
            </>
          )}

          {dateMode === "between" && (
            <div className="gfd-date-range">
              <div className="gfd-field">
                <label>From</label>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
              </div>
              <div className="gfd-field">
                <label>To</label>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
              </div>
            </div>
          )}

          {(dateMode === "before" || dateMode === "after" || dateMode === "on") && (
            <div className="gfd-field">
              <label>Date</label>
              <input type="date" value={dateSingle} onChange={e => setDateSingle(e.target.value)} />
            </div>
          )}

          <div className="gfd-editor-actions">
            <button
              type="button"
              className="ghc-btn primary"
              disabled={
                busy ||
                (dateMode === "between" ? !dateFrom || !dateTo :
                  dateMode === "more_than_days" || dateMode === "last_days" ? !(Number(daysInput) > 0) : !dateSingle)
              }
              onClick={() => applyDateRule(dateField)}
            >
              <Plus size={13} /> Apply filter
            </button>
          </div>
        </div>
      );
    }

    if (item.kind === "pipeline") {
      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>Action</label>
            <div className="gfd-seg">
              <button type="button" className={ruleOp === "eq" ? "active" : ""} onClick={() => setRuleOp("eq")}>Include in list</button>
              <button type="button" className={ruleOp === "ne" ? "active" : ""} onClick={() => setRuleOp("ne")}>Exclude from list</button>
            </div>
          </div>
          <div className="gfd-field">
            <label>Pipeline</label>
            <select value={ruleValue} onChange={e => setRuleValue(e.target.value)}>
              <option value="">Choose a pipeline…</option>
              {activePipelines.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          {!activePipelines.length && <p className="gfd-hint">No pipelines configured yet.</p>}
          <div className="gfd-editor-actions">
            <button type="button" className="ghc-btn primary" disabled={busy || !ruleValue} onClick={() => applySimpleRule("pipeline")}>
              <Plus size={13} /> {ruleOp === "ne" ? "Exclude pipeline" : "Include pipeline"}
            </button>
          </div>
        </div>
      );
    }

    if (item.kind === "stage") {
      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>Action</label>
            <div className="gfd-seg">
              <button type="button" className={ruleOp === "eq" ? "active" : ""} onClick={() => setRuleOp("eq")}>Include in list</button>
              <button type="button" className={ruleOp === "ne" ? "active" : ""} onClick={() => setRuleOp("ne")}>Exclude from list</button>
            </div>
          </div>
          <div className="gfd-field">
            <label>Pipeline stage</label>
            <select value={ruleValue} onChange={e => setRuleValue(e.target.value)}>
              <option value="">Choose a stage…</option>
              {stageOptions.map(s => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
          <div className="gfd-editor-actions">
            <button type="button" className="ghc-btn primary" disabled={busy || !ruleValue} onClick={() => applySimpleRule("stage")}>
              <Plus size={13} /> {ruleOp === "ne" ? "Exclude stage" : "Include stage"}
            </button>
          </div>
        </div>
      );
    }

    if (item.kind === "opp_status") {
      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>Action</label>
            <div className="gfd-seg">
              <button type="button" className={ruleOp === "eq" ? "active" : ""} onClick={() => setRuleOp("eq")}>Include in list</button>
              <button type="button" className={ruleOp === "ne" ? "active" : ""} onClick={() => setRuleOp("ne")}>Exclude from list</button>
            </div>
          </div>
          <div className="gfd-field">
            <label>Status</label>
            <select value={ruleValue} onChange={e => setRuleValue(e.target.value)}>
              <option value="">Choose status…</option>
              {OPP_STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
            </select>
          </div>
          <div className="gfd-editor-actions">
            <button type="button" className="ghc-btn primary" disabled={busy || !ruleValue} onClick={() => applySimpleRule("opportunity_status")}>
              <Plus size={13} /> Apply filter
            </button>
          </div>
        </div>
      );
    }

    if (item.kind === "tags") {
      const scopedTags = tags
        .filter(t => (advanced.tagScope === "athlete" ? t.entity === "athlete" : t.entity !== "athlete"))
        .filter(t => !tagSearch.trim() || t.name.toLowerCase().includes(tagSearch.trim().toLowerCase()));
      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>Match mode</label>
            <div className="gfd-seg">
              <button type="button" className={advanced.tagMode === "any" ? "active" : ""} onClick={() => setFilters(f => ({ ...f, advanced: { ...(f.advanced || emptyAdvanced()), tagMode: "any" } }))}>Include any</button>
              <button type="button" className={advanced.tagMode === "all" ? "active" : ""} onClick={() => setFilters(f => ({ ...f, advanced: { ...(f.advanced || emptyAdvanced()), tagMode: "all" } }))}>Include all</button>
              <button type="button" className={advanced.tagMode === "none" ? "active" : ""} onClick={() => setFilters(f => ({ ...f, advanced: { ...(f.advanced || emptyAdvanced()), tagMode: "none" } }))}>Exclude</button>
            </div>
          </div>
          <div className="gfd-field">
            <label>Scope</label>
            <select
              value={advanced.tagScope}
              onChange={e => setFilters(f => ({ ...f, advanced: { ...(f.advanced || emptyAdvanced()), tagScope: e.target.value as "contact" | "athlete", tagIds: [] } }))}
            >
              <option value="contact">Contact / household</option>
              <option value="athlete">Athlete</option>
            </select>
          </div>
          <div className="gfd-tag-search">
            <Search size={13} />
            <input placeholder="Search tags…" value={tagSearch} onChange={e => setTagSearch(e.target.value)} />
          </div>
          <div className="gfd-tag-list">
            {scopedTags.map(tag => {
              const checked = advanced.tagIds.includes(tag.id);
              return (
                <label key={tag.id} className="gfd-tag-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={e =>
                      setFilters(f => {
                        const cur = f.advanced || emptyAdvanced();
                        const nextIds = e.target.checked
                          ? [...cur.tagIds, tag.id]
                          : cur.tagIds.filter(id => id !== tag.id);
                        return { ...f, advanced: { ...cur, tagIds: nextIds } };
                      })
                    }
                  />
                  <span>{tag.name}</span>
                  <small>{tag.entity === "family" ? "household" : tag.entity === "adult" ? "contact" : "athlete"}</small>
                </label>
              );
            })}
            {!scopedTags.length && <p className="gfd-hint">No matching tags.</p>}
          </div>
        </div>
      );
    }

    if (item.field) {
      const f = item.field;
      const selectOpts: { value: string; label: string }[] | null =
        f === "owner" ? owners.map(v => ({ value: v, label: v }))
        : f === "source" ? sources.map(v => ({ value: v, label: v }))
        : f === "plan" ? plans.map(v => ({ value: v, label: v }))
        : f === "status" ? Object.entries(CUSTOMER_LABELS).map(([value, label]) => ({ value, label }))
        : f.startsWith("custom:") ? (() => {
            const def = definitions.find(d => `custom:${d.id}` === f);
            if (!def) return null;
            if (def.type === "boolean") return [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];
            if (def.type === "single_select" || def.type === "multi_select") {
              return def.options.filter(o => !o.archived).map(o => ({ value: o.id, label: o.label }));
            }
            return null;
          })()
        : null;

      return (
        <div className="gfd-editor">
          <div className="gfd-field">
            <label>Condition</label>
            <select value={ruleOp} onChange={e => setRuleOp(e.target.value as RuleOperator)}>
              {item.kind === "number" ? (
                <>
                  <option value="eq">is equal to</option>
                  <option value="ne">is not equal to</option>
                  <option value="lte">is less than or equal to</option>
                  <option value="gt">is greater than</option>
                </>
              ) : (
                <>
                  <option value="eq">is</option>
                  <option value="ne">is not</option>
                  {!selectOpts && <option value="contains">contains</option>}
                </>
              )}
            </select>
          </div>
          <div className="gfd-field">
            <label>Value</label>
            {selectOpts ? (
              <select value={ruleValue} onChange={e => setRuleValue(e.target.value)}>
                <option value="">Choose value…</option>
                {selectOpts.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            ) : (
              <input
                type={item.kind === "number" ? "number" : "text"}
                min={item.kind === "number" ? 0 : undefined}
                placeholder={`Enter ${item.label.toLowerCase()}…`}
                value={ruleValue}
                onChange={e => setRuleValue(e.target.value)}
              />
            )}
          </div>
          <div className="gfd-editor-actions">
            <button type="button" className="ghc-btn primary" disabled={busy || !ruleValue.trim()} onClick={() => applySimpleRule(f)}>
              <Plus size={13} /> Apply filter
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  const sections: { id: "contact" | "pipeline" | "tags" | "custom"; title: string }[] = [
    { id: "contact", title: "Contact information" },
    { id: "pipeline", title: "Opportunity & Pipeline" },
    { id: "tags", title: "Tags" },
    ...(definitions.some(d => d.scope === "contact" && !d.archived) ? [{ id: "custom" as const, title: "Custom fields" }] : []),
  ];

  return (
    <div className="gfd-backdrop" role="presentation" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="gfd-drawer" role="dialog" aria-modal="true" aria-label="Contact filters">
        <header className="gfd-header">
          <div className="gfd-header-title">
            <h2>Filters</h2>
            {activeChips.length > 0 && <span className="gfd-count-pill">{activeChips.length} active</span>}
          </div>
          <button type="button" className="gfd-close" aria-label="Close filters" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="gfd-search-bar">
          <Search size={14} />
          <input
            aria-label="Search filter fields"
            placeholder="Search field"
            value={fieldQuery}
            onChange={e => setFieldQuery(e.target.value)}
          />
          {fieldQuery && (
            <button type="button" className="gfd-clear-search" aria-label="Clear search" onClick={() => setFieldQuery("")}>
              <X size={13} />
            </button>
          )}
        </div>

        {activeChips.length > 0 && (
          <div className="gfd-active-strip">
            <div className="gfd-active-head">
              <span>Active filters</span>
              <button type="button" className="gfd-link" onClick={clearAllFilters}>Clear all</button>
            </div>
            <div className="gfd-chips">
              {activeChips.map(chip => (
                <span key={chip.id} className="gfd-chip">
                  <span>{chip.label}</span>
                  <button type="button" aria-label={`Remove ${chip.label}`} onClick={chip.onRemove}><X size={11} /></button>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="gfd-body">
          {sections.map(sec => {
            const items = filteredFields.filter(item => item.category === sec.id);
            if (!items.length) return null;
            const isOpen = Boolean(fieldQuery.trim()) || openSections[sec.id];
            return (
              <section key={sec.id} className="gfd-section">
                <button
                  type="button"
                  className="gfd-section-toggle"
                  aria-expanded={isOpen}
                  onClick={() => setOpenSections(prev => ({ ...prev, [sec.id]: !prev[sec.id] }))}
                >
                  {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>{sec.title}</span>
                </button>
                {isOpen && (
                  <div className="gfd-field-list">
                    {items.map(item => {
                      const expanded = activeFieldId === item.id;
                      return (
                        <div key={item.id} className={`gfd-field-row ${expanded ? "expanded" : ""}`}>
                          <button type="button" className="gfd-field-btn" onClick={() => selectField(item)}>
                            <span>{item.label}</span>
                            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </button>
                          {expanded && renderFieldEditor(item)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
          {!filteredFields.length && <p className="gfd-hint" style={{ padding: "16px 20px" }}>No matching filter fields.</p>}
        </div>

        <footer className="gfd-footer">
          <div className="gfd-footer-count">
            <strong>{count}</strong> matching {count === 1 ? "contact" : "contacts"}
          </div>
          <div className="gfd-footer-actions">
            {activeChips.length > 0 && (
              <button type="button" className="ghc-btn" onClick={clearAllFilters}>Clear</button>
            )}
            <button type="button" className="ghc-btn" disabled={busy} onClick={onSaveSmartList}>Save Smart List</button>
            <button type="button" className="ghc-btn primary" onClick={onClose}>Done</button>
          </div>
        </footer>
      </aside>
    </div>
  );
}
