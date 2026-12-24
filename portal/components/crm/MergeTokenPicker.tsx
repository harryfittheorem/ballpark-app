"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search, Tag } from "lucide-react";
import { searchPicker, tokenFor, type PickerCategory, type PickerField } from "@/lib/crm/merge-picker";

interface Props {
  categories: PickerCategory[];
  loading?: boolean;
  disabled?: boolean;
  /** Called with the finished token, for example {{custom.UUID|there}}. */
  onInsert: (token: string) => void;
}

/**
 * Pick a merge field the way staff think about it: Contact, Location or
 * Opportunity, then a folder, then the field. Search finds a field in any
 * folder. Choosing a field inserts it and closes the picker.
 */
export function MergeTokenPicker({ categories, loading = false, disabled = false, onInsert }: Props) {
  const [open, setOpen] = useState(false);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [fallback, setFallback] = useState("");

  const category = categories.find((c) => c.id === categoryId) ?? null;
  const folder = category?.folders.find((f) => f.id === folderId) ?? null;
  const hits = useMemo(() => searchPicker(categories, query), [categories, query]);
  const searching = query.trim().length > 0;

  function close() { setOpen(false); setCategoryId(null); setFolderId(null); setQuery(""); }
  function pick(field: PickerField) { onInsert(tokenFor(field, fallback)); close(); }
  function back() { if (folderId) setFolderId(null); else setCategoryId(null); }

  const fieldRow = (field: PickerField, path?: string) => (
    <li key={field.id}>
      <button type="button" className="cd-pick-row" onClick={() => pick(field)}>
        <span className="cd-pick-label">{field.label}{path && <small>{path}</small>}</span>
        {field.hint && <small className="cd-pick-hint">{field.hint}</small>}
      </button>
    </li>
  );

  if (!open) {
    return (
      <button type="button" className="cd-pick-open" disabled={disabled} onClick={() => setOpen(true)} aria-expanded="false">
        <Tag size={14} aria-hidden="true" /> {loading ? "Loading merge fields…" : "Insert merge field"}
      </button>
    );
  }

  return (
    <div className="cd-pick" role="group" aria-label="Insert merge field">
      <div className="cd-pick-top">
        {category && !searching
          ? <button type="button" className="cd-pick-back" onClick={back} aria-label="Back"><ChevronLeft size={16} aria-hidden="true" /></button>
          : <Tag size={14} aria-hidden="true" />}
        <strong>{searching ? "Search results" : folder ? `${category?.label} › ${folder.label}` : category ? category.label : "Merge fields"}</strong>
        <button type="button" className="cd-pick-close" onClick={close}>Close</button>
      </div>
      <label className="cd-pick-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" aria-label="Search merge fields" placeholder="Type to search" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      </label>
      <ul className="cd-pick-list">
        {loading && <li className="cd-pick-empty">Loading…</li>}
        {!loading && categories.length === 0 && <li className="cd-pick-empty">No merge fields are set up yet.</li>}
        {!loading && searching && (hits.length === 0
          ? <li className="cd-pick-empty">Nothing matches “{query.trim()}”.</li>
          : hits.map((h) => fieldRow(h.field, h.path)))}
        {!loading && !searching && !category && categories.map((c) => (
          <li key={c.id}>
            <button type="button" className="cd-pick-row" onClick={() => setCategoryId(c.id)}>
              <span className="cd-pick-label">{c.label}</span>
              <small className="cd-pick-hint">{c.count}</small><ChevronRight size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
        {!loading && !searching && category && !folder && <>
          {category.fields.map((f) => fieldRow(f))}
          {category.folders.map((f) => (
            <li key={f.id}>
              <button type="button" className="cd-pick-row folder" onClick={() => setFolderId(f.id)}>
                <span className="cd-pick-label">{f.label}</span>
                <small className="cd-pick-hint">{f.fields.length}</small><ChevronRight size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </>}
        {!loading && !searching && folder && folder.fields.map((f) => fieldRow(f))}
      </ul>
      <label className="cd-pick-fallback">
        If a contact has no value, use
        <input aria-label="Custom field fallback" value={fallback} maxLength={120} placeholder="Leave blank to leave it out" onChange={(e) => setFallback(e.target.value)} />
        <small>Applies to custom fields you add next. Name and location fields don&apos;t need one.</small>
      </label>
    </div>
  );
}
