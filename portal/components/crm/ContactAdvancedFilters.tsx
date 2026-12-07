"use client";
import { Plus, Trash2, X } from "lucide-react";
import { CUSTOMER_LABELS, type ContactTag } from "@/lib/crm/contacts-model";
import type { CustomDefinition } from "@/lib/crm/custom-data";
import {
  RULE_FIELDS, RULE_OPERATORS, emptyAdvanced, isDateRule, ruleOperators,
  type ContactAdvanced, type ContactRule, type RuleField,
} from "@/lib/crm/contact-rules";

export default function ContactAdvancedFilters({ value, onChange, tags, options, count, busy, onApply, onSave, onClose, definitions = [], stageLabels }: {
  value: ContactAdvanced; onChange: (value: ContactAdvanced) => void; tags: ContactTag[];
  options: Partial<Record<RuleField, string[]>>; count: number; busy: boolean;
  stageLabels?: Record<string, string>;
  onApply: () => void; onSave: () => void; onClose: () => void;
  definitions?: CustomDefinition[];
}) {
  const edit = (group: string, id: string, patch: Partial<ContactRule>) => onChange({
    ...value, groups: value.groups.map(g => g.id === group ? { ...g, rules: g.rules.map(r => r.id === id ? { ...r, ...patch } : r) } : g),
  });
  const newRule = (): ContactRule => ({ id: crypto.randomUUID(), field: "status", op: "eq", value: "former" });
  const addGroup = () => onChange({ ...value, groups: [...value.groups, { id: crypto.randomUUID(), join: "OR", rules: [newRule()] }] });
  const definition = (field: RuleField) => definitions.find(d => `custom:${d.id}` === field && d.scope === "contact");
  const choices = (field: RuleField) => definition(field)?.type === "boolean" ? ["true", "false"]
    : ["single_select", "multi_select"].includes(definition(field)?.type || "") ? definition(field)!.options.filter(o => !o.archived).map(o => o.id)
    : field === "status" ? Object.keys(CUSTOMER_LABELS)
    : field === "permission" ? ["recorded", "not_recorded", "unknown"] : options[field];
  const label = (field: RuleField, choice: string) => field === "status" ? CUSTOMER_LABELS[choice as keyof typeof CUSTOMER_LABELS] || choice
    : field === "permission" ? ({ recorded: "Recorded", not_recorded: "Not recorded", unknown: "Unknown" })[choice] || choice : definition(field)?.options.find(o => o.id === choice)?.label || choice;
  return <section className="ghc-advanced" aria-label="Advanced contact filters">
    <header><div><h2>Advanced Filters</h2><p>Add conditions to the existing status and everyday filters. Dates use UTC calendar days.</p></div>
      <button className="ghc-btn" aria-label="Close advanced filters" onClick={onClose}><X size={16}/></button></header>
    <fieldset disabled={busy}>
      <div className="ghc-rule-groups">{value.groups.map((group, index) => <section className="ghc-rule-group" key={group.id}>
        <header><strong>Group {index + 1}</strong><label>Match<select aria-label={`Group ${index + 1} match`} value={group.join}
          onChange={e => onChange({ ...value, groups: value.groups.map(g => g.id === group.id ? { ...g, join: e.target.value as "AND" | "OR" } : g) })}>
          <option value="AND">All conditions</option><option value="OR">Any condition</option></select></label>
          <button type="button" className="ghc-btn" aria-label={`Remove group ${index + 1}`} onClick={() => onChange({ ...value, groups: value.groups.filter(g => g.id !== group.id) })}><Trash2 size={14}/></button></header>
        {group.rules.map((rule, r) => <div className="ghc-rule" key={rule.id}>
          <select aria-label={`Group ${index + 1} condition ${r + 1} field`} value={rule.field} onChange={e => {
            const field = e.target.value as RuleField;
            edit(group.id, rule.id, { field, op: "eq", value: "" });
          }}>{RULE_FIELDS.map(([field, name]) => <option key={field} value={field}>{name}</option>)}
            {definitions.filter(d => d.scope === "contact" && !d.archived).map(d => <option key={d.id} value={`custom:${d.id}`}>Custom · {d.label}</option>)}
            {rule.field.startsWith("custom:") && !definitions.some(d => `custom:${d.id}` === rule.field && !d.archived) && <option value={rule.field}>Unavailable custom field</option>}</select>
          <select aria-label={`Group ${index + 1} condition ${r + 1} comparison`} value={rule.op} onChange={e => edit(group.id, rule.id, { op: e.target.value as ContactRule["op"] })}>
            {ruleOperators(rule.field, definition(rule.field)?.type).map(op => <option key={op} value={op}>{isDateRule(rule.field) && op === "eq" ? "on date" : RULE_OPERATORS[op]}</option>)}</select>
          {choices(rule.field) ? <select aria-label={`Group ${index + 1} condition ${r + 1} value`} value={rule.value} onChange={e => edit(group.id, rule.id, { value: e.target.value })}>
            <option value="">Choose value</option>{[...new Set([...choices(rule.field)!, ...(rule.value ? [rule.value] : [])])].map(choice => <option key={choice} value={choice}>{rule.field === "stage" ? stageLabels?.[choice] || choice : label(rule.field, choice)}</option>)}</select>
            : <input aria-label={`Group ${index + 1} condition ${r + 1} value`} type={isDateRule(rule.field) || definition(rule.field)?.type === "date" ? "date" : rule.field === "remaining" || definition(rule.field)?.type === "number" ? "number" : "text"}
              min={rule.field === "remaining" ? 0 : undefined} maxLength={200} value={rule.value} onChange={e => edit(group.id, rule.id, { value: e.target.value })}/>}
          <button className="ghc-btn" aria-label={`Remove group ${index + 1} condition ${r + 1}`} onClick={() => onChange({
            ...value, groups: value.groups.map(g => g.id === group.id ? { ...g, rules: g.rules.filter(item => item.id !== rule.id) } : g).filter(g => g.rules.length),
          })}><X size={14}/></button>
        </div>)}
        <button className="ghc-btn" disabled={group.rules.length >= 8} onClick={() => onChange({
          ...value, groups: value.groups.map(g => g.id === group.id ? { ...g, rules: [...g.rules, newRule()] } : g),
        })}><Plus size={13}/>Add condition</button>
      </section>)}</div>
      <div className="ghc-rule-join"><label>Match groups<select aria-label="Match rule groups" value={value.join} onChange={e => onChange({ ...value, join: e.target.value as "AND" | "OR" })}>
        <option value="AND">All groups · AND</option><option value="OR">Any group · OR</option></select></label>
        <button className="ghc-btn" disabled={value.groups.length >= 4} onClick={addGroup}><Plus size={13}/>Add nested group</button></div>
      <div className="ghc-tag-criteria"><strong>Tags</strong><label>Scope<select aria-label="Tag filter scope" value={value.tagScope} onChange={e => onChange({ ...value, tagScope: e.target.value as "contact" | "athlete", tagIds: [] })}>
        <option value="contact">Contact / household</option><option value="athlete">Athlete</option></select></label>
        <select aria-label="Tag matching mode" value={value.tagMode} onChange={e => onChange({ ...value, tagMode: e.target.value as ContactAdvanced["tagMode"] })}>
          <option value="any">Include any</option><option value="all">Include all</option><option value="none">Include none</option></select>
        <div>{tags.filter(tag => value.tagScope === "athlete" ? tag.entity === "athlete" : tag.entity !== "athlete").map(tag => <label key={tag.id}>
          <input type="checkbox" checked={value.tagIds.includes(tag.id)} disabled={!value.tagIds.includes(tag.id) && value.tagIds.length >= 20} onChange={e => onChange({ ...value, tagIds: e.target.checked ? [...value.tagIds, tag.id] : value.tagIds.filter(id => id !== tag.id) })}/>
          {tag.name}<small>{tag.entity === "family" ? "household" : tag.entity === "adult" ? "contact" : "athlete"}</small></label>)}
          {!tags.length && <span>No tags defined for this location yet.</span>}</div></div>
      <p className="ghc-filter-help">Conditions about a plan, sessions, stage or athlete tag match the same athlete. Consent records are not send eligibility. Unknown dates and balances do not satisfy comparisons.</p>
      <footer><strong>{count} matching contacts</strong><button className="ghc-btn" onClick={() => onChange(emptyAdvanced())}>Clear advanced filters</button><button className="ghc-btn" onClick={onApply}>Apply advanced filters</button><button className="ghc-btn primary" onClick={onSave}>Save as Smart List</button></footer>
    </fieldset>
  </section>;
}
