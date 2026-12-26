"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  useCustomCatalog,
  type CustomDataProps,
  type CustomDefinition,
  type CustomFolder,
  type CustomOption,
  type CustomType,
  type CustomScope,
  type CustomData,
  type CustomValue,
  type LocationValueUsage,
  typeLabel,
} from "./CRMCustomDataShared";
import { CUSTOM_TYPES, customToken, normalizeCustomKey } from "@/lib/crm/custom-data";

type DefinitionDraft = {
  id?: string;
  version?: number;
  key: string;
  label: string;
  scope: CustomScope | "location";
  type: CustomType;
  folder_id: string | null;
  order: number;
  options: CustomOption[];
  archived: boolean;
  initialValue?: string;
};
type FolderDraft = { id?: string; version?: number; label: string; order: number };
type NewLocationValueDraft = { label: string; value: string };
type DeleteTarget = {
  definition: CustomDefinition;
  usage: LocationValueUsage | null;
  loading: boolean;
  error: string;
};

const blankDefinition = (): DefinitionDraft => ({
  key: "",
  label: "",
  scope: "contact",
  type: "short_text",
  folder_id: null,
  order: 0,
  options: [],
  archived: false,
});

function generateUniqueCustomKey(label: string, existingKeys: Set<string>): string {
  let base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!base || !/^[a-z]/.test(base)) {
    base = `cv_${base || "value"}`;
  }
  base = base.slice(0, 56);
  if (!existingKeys.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!existingKeys.has(candidate)) return candidate;
  }
  return `cv_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export default function CRMCustomDataSettings(props: CustomDataProps) {
  const { catalog, loading, error, reload, post } = useCustomCatalog(props);
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [definition, setDefinition] = useState<DefinitionDraft | null>(null);
  const [folder, setFolder] = useState<FolderDraft | null>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [locationNotice, setLocationNotice] = useState("");
  const [locationError, setLocationError] = useState("");
  const [busy, setBusy] = useState(false);
  const [locationDraft, setLocationDraft] = useState<Record<string, { set: boolean; value: unknown }>>({});
  const [newLocationValue, setNewLocationValue] = useState<NewLocationValueDraft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [definitionConflict, setDefinitionConflict] = useState(false);

  useEffect(() => {
    setLocationDraft({});
    setNewLocationValue(null);
    setDeleteTarget(null);
    setLocationNotice("");
    setLocationError("");
  }, [props.locationId]);

  const data = catalog as CustomData | null;
  const definitions = useMemo(
    () =>
      (data?.definitions ?? [])
        .filter(
          item =>
            (includeArchived || !item.archived) &&
            `${item.label} ${item.key} ${item.scope} ${item.type}`
              .toLowerCase()
              .includes(search.toLowerCase()),
        )
        .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)),
    [data, includeArchived, search],
  );
  const folders = useMemo(
    () =>
      (data?.folders ?? [])
        .filter(
          item =>
            (includeArchived || !item.archived) &&
            item.label.toLowerCase().includes(search.toLowerCase()),
        )
        .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)),
    [data, includeArchived, search],
  );
  const locationFields = useMemo(
    () =>
      (data?.definitions ?? [])
        .filter(item => item.scope === "location" && !item.archived)
        .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)),
    [data],
  );
  const locationValues = useMemo(
    () => new Map((data?.values ?? []).map((value: CustomValue) => [value.definition_id, value] as const)),
    [data],
  );

  async function saveDefinition() {
    if (!definition || !definition.label.trim()) return;
    const existingKeys = new Set((data?.definitions ?? []).map(d => d.key));
    const rawKey = definition.key.trim() || definition.label.trim();
    const normalizedKey = definition.id
      ? definition.key.trim()
      : existingKeys.has(normalizeCustomKey(rawKey))
        ? generateUniqueCustomKey(rawKey, existingKeys)
        : normalizeCustomKey(rawKey);
    if (
      !normalizedKey ||
      (definition.type.includes("select") &&
        definition.options.filter(option => !option.archived).length === 0)
    ) {
      setActionError("Enter a label and a valid lowercase key (for example: booking_link).");
      return;
    }
    const targetId = definition.id ?? crypto.randomUUID();
    const initialLocValue =
      !definition.id && definition.scope === "location"
        ? (definition.initialValue ?? "").trim()
        : "";
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await post({
        kind: "definition_save",
        id: targetId,
        version: definition.version ?? 0,
        data: {
          key: normalizedKey,
          label: definition.label.trim(),
          scope: definition.scope,
          type: definition.type,
          folder_id: definition.folder_id,
          order: definition.order,
          options: definition.options,
          archived: definition.archived,
        },
      });
      if (initialLocValue !== "") {
        await post({
          kind: "value_save",
          definition_id: targetId,
          subject_id: props.locationId,
          version: 0,
          value: initialLocValue,
        });
      }
      setDefinition(null);
      setNotice(
        initialLocValue !== ""
          ? `Field definition and value saved (${customToken(targetId)}).`
          : "Field definition saved.",
      );
      await reload();
    } catch (e) {
      setDefinitionConflict(!!(e && typeof e === "object" && "conflict" in e));
      setActionError(e instanceof Error ? e.message : "Definition was not saved.");
    } finally {
      setBusy(false);
    }
  }

  async function saveFolder() {
    if (!folder?.label.trim()) return;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await post({
        kind: "folder_save",
        id: folder.id ?? crypto.randomUUID(),
        version: folder.version ?? 0,
        data: { label: folder.label.trim(), order: folder.order, archived: false },
      });
      setFolder(null);
      setNotice("Folder saved.");
      await reload();
    } catch (e) {
      setDefinitionConflict(!!(e && typeof e === "object" && "conflict" in e));
      setActionError(e instanceof Error ? e.message : "Folder was not saved.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveFolder(item: CustomFolder) {
    const activeChildren = (data?.definitions ?? []).filter(
      def => def.folder_id === item.id && !def.archived,
    );
    if (activeChildren.length) {
      setActionError("Move or archive the active fields in this folder before archiving it.");
      return;
    }
    if (!window.confirm(`Archive “${item.label}”? It will remain in history.`)) return;
    setBusy(true);
    try {
      await post({
        kind: "folder_save",
        id: item.id,
        version: item.version,
        data: { label: item.label, order: item.order, archived: true },
      });
      await reload();
    } catch (e) {
      setDefinitionConflict(!!(e && typeof e === "object" && "conflict" in e));
      setActionError(e instanceof Error ? e.message : "Folder was not archived.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveDefinition(item: CustomDefinition) {
    if (!window.confirm(`Archive “${item.label}”? Existing values and references are retained.`)) return;
    setBusy(true);
    setActionError("");
    try {
      await post({
        kind: "definition_save",
        id: item.id,
        version: item.version,
        data: {
          key: item.key,
          label: item.label,
          scope: item.scope,
          type: item.type,
          folder_id: item.folder_id,
          order: item.order,
          options: item.options,
          archived: true,
        },
      });
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Field was not archived.");
    } finally {
      setBusy(false);
    }
  }

  async function moveDefinition(item: CustomDefinition, step: -1 | 1) {
    const index = definitions.findIndex(row => row.id === item.id);
    const neighbor = definitions[index + step];
    if (!neighbor) return;
    const updates = [item, neighbor].map((row, i) =>
      post({
        kind: "definition_save",
        id: row.id,
        version: row.version,
        data: {
          key: row.key,
          label: row.label,
          scope: row.scope,
          type: row.type,
          folder_id: row.folder_id,
          order:
            item.order === neighbor.order
              ? row.order + (i === 0 ? step : -step)
              : i === 0
                ? neighbor.order
                : item.order,
          options: row.options,
          archived: row.archived,
        },
      }),
    );
    setBusy(true);
    try {
      await Promise.all(updates);
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Ordering was not saved.");
    } finally {
      setBusy(false);
    }
  }

  function editDefinition(item: CustomDefinition) {
    setDefinition({
      id: item.id,
      version: item.version,
      key: item.key,
      label: item.label,
      scope: item.scope,
      type: item.type,
      folder_id: item.folder_id,
      order: item.order,
      options: item.options.map(option => ({ ...option })),
      archived: item.archived,
    });
  }

  const addOption = () =>
    setDefinition(current =>
      current
        ? { ...current, options: [...current.options, { id: crypto.randomUUID(), label: "", archived: false }] }
        : current,
    );
  const changeOption = (id: string, patch: Partial<CustomOption>) =>
    setDefinition(current =>
      current
        ? {
            ...current,
            options: current.options.map(option => (option.id === id ? { ...option, ...patch } : option)),
          }
        : current,
    );

  async function refreshKeepDefinitionDraft() {
    const fresh = await reload();
    if (!fresh) return;
    if (definition?.id) {
      const latest = fresh.definitions.find(item => item.id === definition.id);
      if (latest) setDefinition(current => (current ? { ...current, version: latest.version } : current));
    }
    if (folder?.id) {
      const latest = fresh.folders.find(item => item.id === folder.id);
      if (latest) setFolder(current => (current ? { ...current, version: latest.version } : current));
    }
    setDefinitionConflict(false);
    setActionError("Latest version loaded. Your draft is retained; compare changes before saving again.");
  }

  async function addLocationCustomValue() {
    if (!newLocationValue || !newLocationValue.label.trim()) return;
    const label = newLocationValue.label.trim();
    const initialValue = newLocationValue.value;
    const existingKeys = new Set((data?.definitions ?? []).map(d => d.key));
    const generatedKey = generateUniqueCustomKey(label, existingKeys);
    const newId = crypto.randomUUID();

    setBusy(true);
    setLocationError("");
    setLocationNotice("");
    try {
      await post({
        kind: "definition_save",
        id: newId,
        version: 0,
        data: {
          key: generatedKey,
          label,
          scope: "location",
          type: "short_text",
          folder_id: null,
          order: locationFields.length * 10,
          options: [],
          archived: false,
        },
      });
      if (initialValue.trim() !== "") {
        await post({
          kind: "value_save",
          definition_id: newId,
          subject_id: props.locationId,
          version: 0,
          value: initialValue.trim(),
        });
      }
      setNewLocationValue(null);
      setLocationNotice(`Added custom value “${label}” (${customToken(newId)}).`);
      await reload();
    } catch (e) {
      setLocationError(e instanceof Error ? e.message : "Could not add custom value.");
    } finally {
      setBusy(false);
    }
  }

  async function saveLocationValue(def: CustomDefinition) {
    const saved = locationValues.get(def.id);
    const current = locationDraft[def.id] ?? { set: !!saved, value: saved?.value };
    setBusy(true);
    setLocationError("");
    setLocationNotice("");
    try {
      await post({
        kind: "value_save",
        definition_id: def.id,
        subject_id: props.locationId,
        version: saved?.version ?? 0,
        ...(current.set ? { value: current.value } : { unset: true }),
      });
      setLocationDraft(prev => {
        const next = { ...prev };
        delete next[def.id];
        return next;
      });
      setLocationNotice(`${def.label} saved.`);
      await reload();
    } catch (e) {
      setLocationError(e instanceof Error ? e.message : `Could not save ${def.label}.`);
    } finally {
      setBusy(false);
    }
  }

  async function clearLocationValue(def: CustomDefinition) {
    const saved = locationValues.get(def.id);
    if (!saved) {
      setLocationDraft(prev => {
        const next = { ...prev };
        delete next[def.id];
        return next;
      });
      return;
    }
    setBusy(true);
    setLocationError("");
    setLocationNotice("");
    try {
      await post({
        kind: "value_save",
        definition_id: def.id,
        subject_id: props.locationId,
        version: saved.version,
        unset: true,
      });
      setLocationDraft(prev => {
        const next = { ...prev };
        delete next[def.id];
        return next;
      });
      setLocationNotice(`${def.label} cleared (now unset).`);
      await reload();
    } catch (e) {
      setLocationError(e instanceof Error ? e.message : `Could not clear ${def.label}.`);
    } finally {
      setBusy(false);
    }
  }

  async function startDeleteLocationValue(def: CustomDefinition) {
    setLocationError("");
    setLocationNotice("");
    setDeleteTarget({ definition: def, usage: null, loading: true, error: "" });
    try {
      const payload = await post({
        kind: "location_value_usage",
        definition_id: def.id,
      });
      setDeleteTarget({
        definition: def,
        usage: payload.usage ?? null,
        loading: false,
        error: "",
      });
    } catch (e) {
      setDeleteTarget({
        definition: def,
        usage: null,
        loading: false,
        error: e instanceof Error ? e.message : "Could not check workflow usage for this custom value.",
      });
    }
  }

  async function confirmDeleteLocationValue() {
    if (!deleteTarget) return;
    const def = deleteTarget.definition;
    setBusy(true);
    setLocationError("");
    setLocationNotice("");
    try {
      await post({
        kind: "location_value_delete",
        definition_id: def.id,
        version: def.version,
        confirm: true,
      });
      setLocationDraft(prev => {
        const next = { ...prev };
        delete next[def.id];
        return next;
      });
      setDeleteTarget(null);
      setLocationNotice(`Deleted custom value “${def.label}”.`);
      await reload();
    } catch (e) {
      setLocationError(e instanceof Error ? e.message : `Could not delete ${def.label}.`);
    } finally {
      setBusy(false);
    }
  }

  const renderLocationValue = (def: CustomDefinition) => {
    const saved = locationValues.get(def.id);
    const hasDraft = Object.prototype.hasOwnProperty.call(locationDraft, def.id);
    const current = hasDraft
      ? locationDraft[def.id]
      : { set: !!saved, value: saved?.value };
    const update = (value: unknown) =>
      setLocationDraft(state => ({ ...state, [def.id]: { set: true, value } }));
    const options = def.options.filter(option => !option.archived);

    let input: ReactNode;
    if (def.type === "boolean") {
      input = (
        <select
          className="cd-select"
          aria-label={`${def.label} value`}
          disabled={!data?.manage || busy}
          value={current.set ? (current.value === true ? "true" : "false") : ""}
          onChange={e => {
            if (e.target.value === "") {
              setLocationDraft(state => ({ ...state, [def.id]: { set: false, value: undefined } }));
            } else {
              update(e.target.value === "true");
            }
          }}
        >
          <option value="">Unset</option>
          <option value="true">True</option>
          <option value="false">False</option>
        </select>
      );
    } else if (def.type === "single_select") {
      input = (
        <select
          className="cd-select"
          aria-label={`${def.label} value`}
          disabled={!data?.manage || busy}
          value={current.set && typeof current.value === "string" ? current.value : ""}
          onChange={e => update(e.target.value)}
        >
          <option value="">Choose value</option>
          {options.map(option => (
            <option
              key={option.id}
              value={option.id}
              disabled={option.archived && current.value !== option.id}
            >
              {option.label}
              {option.archived ? " · archived" : ""}
            </option>
          ))}
        </select>
      );
    } else if (def.type === "multi_select") {
      input = (
        <div className="cd-option-checks">
          {options.map(option => (
            <label key={option.id}>
              <input
                type="checkbox"
                disabled={
                  !data?.manage ||
                  busy ||
                  (option.archived &&
                    !(Array.isArray(current.value) && (current.value as string[]).includes(option.id)))
                }
                checked={Array.isArray(current.value) && (current.value as string[]).includes(option.id)}
                onChange={e => {
                  const selected = Array.isArray(current.value) ? (current.value as string[]) : [];
                  update(
                    e.target.checked
                      ? [...selected, option.id]
                      : selected.filter(id => id !== option.id),
                  );
                }}
              />
              {option.label}
              {option.archived ? " · archived" : ""}
            </label>
          ))}
        </div>
      );
    } else if (def.type === "long_text") {
      input = (
        <textarea
          className="cd-textarea"
          aria-label={`${def.label} value`}
          placeholder="Unset — enter a reusable value"
          disabled={!data?.manage || busy}
          value={current.set && typeof current.value === "string" ? current.value : ""}
          onChange={e => update(e.target.value)}
        />
      );
    } else {
      input = (
        <input
          className="cd-input"
          aria-label={`${def.label} value`}
          placeholder="Unset — enter a reusable value"
          disabled={!data?.manage || busy}
          type={
            def.type === "number"
              ? "number"
              : def.type === "date"
                ? "date"
                : def.type === "email"
                  ? "email"
                  : def.type === "phone"
                    ? "tel"
                    : def.type === "url"
                      ? "url"
                      : "text"
          }
          step={def.type === "number" ? "any" : undefined}
          value={
            current.set && (typeof current.value === "number" || typeof current.value === "string")
              ? current.value
              : ""
          }
          onChange={e =>
            update(def.type === "number" && e.target.value !== "" ? Number(e.target.value) : e.target.value)
          }
        />
      );
    }

    const changed =
      current.set !== !!saved ||
      (current.set && JSON.stringify(current.value) !== JSON.stringify(saved?.value));

    return (
      <article className="cd-item" key={def.id} data-testid={`location-custom-value-${def.key}`}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="cd-value-meta">
            <strong>{def.label}</strong>
            <span className="cd-badge">{def.type.replaceAll("_", " ")}</span>
          </div>
          {input}
          <small style={{ display: "block", marginTop: 4 }}>
            {saved ? `Saved · version ${saved.version}` : "Unset · no value stored"} ·{" "}
            <code>{customToken(def.id)}</code>
          </small>
        </div>
        <div className="cd-row-actions">
          <button
            className="cd-button primary"
            type="button"
            disabled={!data?.manage || !changed || busy}
            onClick={() => void saveLocationValue(def)}
          >
            Save
          </button>
          <button
            className="cd-button"
            type="button"
            disabled={!data?.manage || (!saved && !hasDraft) || busy}
            onClick={() => void clearLocationValue(def)}
            title="Clear the stored value while keeping this custom field"
          >
            Clear value
          </button>
          <button
            className="cd-button danger"
            type="button"
            disabled={!data?.manage || busy}
            onClick={() => void startDeleteLocationValue(def)}
            title="Delete this custom value from this location"
          >
            Delete custom value
          </button>
        </div>
      </article>
    );
  };

  return (
    <section className="cd-shell cd-panel" aria-label="Custom data settings">
      <header className="cd-head">
        <div>
          <span className="cd-kicker">CRM DATA MODEL</span>
          <h2>Custom fields</h2>
          <p>
            Organize location-scoped details without changing membership, payment, consent or
            recipient records.
          </p>
        </div>
        <button
          className="cd-button primary"
          type="button"
          disabled={!data?.manage || busy}
          onClick={() => {
            setDefinition(blankDefinition());
            setActionError("");
          }}
        >
          New field
        </button>
      </header>
      <div className="cd-warning">
        <strong>No secrets.</strong> Do not store passwords, payment details, identity credentials,
        consent evidence, guardian verification or channel authorization here. Custom data is CRM
        metadata only.
      </div>
      <p className="cd-help">
        File uploads, signatures, custom objects, rich objects and scripts are not supported.
        Reusable values cannot change an authenticated sender.
      </p>
      {error && (
        <div className="cd-alert" role="alert">
          {error}{" "}
          <button type="button" className="cd-button" onClick={() => void reload()}>
            Retry
          </button>
        </div>
      )}
      {actionError && (
        <div className="cd-alert" role="alert">
          {actionError}
          {definitionConflict && (
            <button
              type="button"
              className="cd-button"
              style={{ marginLeft: 8 }}
              onClick={() => void refreshKeepDefinitionDraft()}
            >
              Refresh and keep draft
            </button>
          )}
          <button
            type="button"
            className="cd-button"
            style={{ marginLeft: 8 }}
            onClick={() => void reload()}
          >
            Refresh catalog
          </button>
        </div>
      )}
      {notice && (
        <p className="cd-success" role="status">
          {notice}
        </p>
      )}
      {!loading && !data?.manage && (
        <div className="cd-alert" role="status">
          You have view-only access for this location. Owner, admin, or location manager permission
          is required to add, edit, clear, or delete custom fields and reusable values.
        </div>
      )}
      {loading && !data ? (
        <>
          <div className="cd-loading" />
          <div className="cd-loading" />
        </>
      ) : (
        <>
          <div className="cd-toolbar">
            <input
              className="cd-input"
              type="search"
              placeholder="Search fields and keys"
              aria-label="Search custom fields"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <label className="cd-muted">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={e => setIncludeArchived(e.target.checked)}
              />{" "}
              Include archived
            </label>
            <button
              type="button"
              className="cd-button"
              disabled={!data?.manage || busy}
              onClick={() => setFolder({ label: "", order: (data?.folders.length ?? 0) * 10 })}
            >
              New folder
            </button>
          </div>
          {folder && (
            <div className="cd-editor">
              <div className="cd-grid">
                <label className="cd-field">
                  Folder name
                  <input
                    className="cd-input"
                    disabled={busy}
                    value={folder.label}
                    onChange={e => setFolder({ ...folder, label: e.target.value })}
                    maxLength={80}
                  />
                </label>
                <label className="cd-field">
                  Order
                  <input
                    className="cd-input"
                    disabled={busy}
                    type="number"
                    step="1"
                    value={folder.order}
                    onChange={e => setFolder({ ...folder, order: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="cd-row-actions" style={{ marginTop: 12 }}>
                <button
                  className="cd-button primary"
                  disabled={busy || !folder.label.trim()}
                  onClick={() => void saveFolder()}
                >
                  Save folder
                </button>
                <button className="cd-button" disabled={busy} onClick={() => setFolder(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {folders.length > 0 && (
            <div className="cd-list" style={{ marginBottom: 16 }}>
              {folders.map(item => (
                <div className="cd-item" key={item.id}>
                  <div>
                    <strong>{item.label}</strong>{" "}
                    <span className={`cd-badge ${item.archived ? "archived" : ""}`}>
                      {item.archived ? "Archived" : "Folder"}
                    </span>
                    <small>Order {item.order}</small>
                  </div>
                  <div className="cd-row-actions">
                    <button
                      className="cd-button"
                      disabled={!data?.manage || busy}
                      onClick={() =>
                        setFolder({
                          id: item.id,
                          version: item.version,
                          label: item.label,
                          order: item.order,
                        })
                      }
                    >
                      Edit
                    </button>
                    {!item.archived && (
                      <button
                        className="cd-button danger"
                        disabled={!data?.manage || busy}
                        onClick={() => void archiveFolder(item)}
                      >
                        Archive
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {definition && (
            <div className="cd-editor" aria-label="Field definition editor">
              <div className="cd-head">
                <div>
                  <span className="cd-kicker">
                    {definition.id ? "EDIT DEFINITION" : "NEW DEFINITION"}
                  </span>
                  <h3>{definition.id ? "Edit field" : "Create field"}</h3>
                </div>
              </div>
              <div className="cd-grid">
                <label className="cd-field">
                  Label
                  <input
                    className="cd-input"
                    disabled={busy}
                    value={definition.label}
                    maxLength={100}
                    onChange={e => {
                      const nextLabel = e.target.value;
                      const existingKeys = new Set((data?.definitions ?? []).map(d => d.key));
                      const prevAutoKey = generateUniqueCustomKey(definition.label, existingKeys);
                      const prevNormKey = normalizeCustomKey(definition.label);
                      const shouldAutoKey =
                        !definition.id &&
                        (!definition.key ||
                          definition.key === prevAutoKey ||
                          definition.key === prevNormKey);
                      setDefinition({
                        ...definition,
                        label: nextLabel,
                        ...(shouldAutoKey
                          ? { key: generateUniqueCustomKey(nextLabel, existingKeys) }
                          : {}),
                      });
                    }}
                  />
                </label>
                <label className="cd-field">
                  Immutable key
                  <input
                    className="cd-input"
                    value={definition.key}
                    disabled={!!definition.id || busy}
                    maxLength={64}
                    pattern="[a-z][a-z0-9_]{0,63}"
                    placeholder="e.g. booking_link"
                    onChange={e => setDefinition({ ...definition, key: e.target.value })}
                    onBlur={e => {
                      if (!definition.id) {
                        setDefinition({ ...definition, key: normalizeCustomKey(e.target.value) });
                      }
                    }}
                  />
                  {!definition.id && (
                    <span className="cd-meta">
                      Lowercase letters, numbers, and underscores only (auto-formatted from label).
                    </span>
                  )}
                </label>
                <label className="cd-field">
                  Subject scope
                  <select
                    className="cd-select"
                    value={definition.scope}
                    disabled={!!definition.id || busy}
                    onChange={e =>
                      setDefinition({
                        ...definition,
                        scope: e.target.value as DefinitionDraft["scope"],
                      })
                    }
                  >
                    <option value="contact">Contact</option>
                    <option value="opportunity">Opportunity</option>
                    <option value="location">Location reusable value</option>
                  </select>
                  {!definition.id && (
                    <span className="cd-meta">
                      Pick &ldquo;Location reusable value&rdquo; for links or values shared across workflows.
                    </span>
                  )}
                </label>
                {!definition.id && definition.scope === "location" && (
                  <label className="cd-field">
                    Initial value (optional)
                    <input
                      className="cd-input"
                      disabled={busy}
                      placeholder="e.g. https://your-booking-link.com or coach name"
                      value={definition.initialValue ?? ""}
                      onChange={e =>
                        setDefinition({ ...definition, initialValue: e.target.value })
                      }
                    />
                    <span className="cd-meta">
                      Saved immediately for this location so workflows can populate it right away.
                    </span>
                  </label>
                )}
                <label className="cd-field">
                  Type
                  <select
                    className="cd-select"
                    value={definition.type}
                    disabled={!!definition.id || busy}
                    onChange={e =>
                      setDefinition({
                        ...definition,
                        type: e.target.value as CustomType,
                        options: [],
                      })
                    }
                  >
                    {CUSTOM_TYPES.map(type => (
                      <option key={type} value={type}>
                        {type.replaceAll("_", " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="cd-field">
                  Folder
                  <select
                    className="cd-select"
                    disabled={busy}
                    value={definition.folder_id ?? ""}
                    onChange={e =>
                      setDefinition({ ...definition, folder_id: e.target.value || null })
                    }
                  >
                    <option value="">No folder</option>
                    {(data?.folders ?? [])
                      .filter(f => !f.archived)
                      .map(f => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="cd-field">
                  Order
                  <input
                    className="cd-input"
                    disabled={busy}
                    type="number"
                    step="1"
                    value={definition.order}
                    onChange={e => setDefinition({ ...definition, order: Number(e.target.value) })}
                  />
                </label>
              </div>
              {definition.type.includes("select") && (
                <div style={{ marginTop: 16 }}>
                  <div className="cd-row-actions">
                    <strong>Options</strong>
                    <button
                      className="cd-button"
                      type="button"
                      disabled={busy}
                      onClick={addOption}
                    >
                      Add option
                    </button>
                  </div>
                  {definition.options.map(option => (
                    <div className="cd-inline-option" key={option.id}>
                      <input
                        className="cd-input"
                        aria-label="Option label"
                        value={option.label}
                        disabled={option.archived || busy}
                        onChange={e => changeOption(option.id, { label: e.target.value })}
                      />
                      <small>
                        {option.archived ? "Archived · ID retained" : `ID ${option.id.slice(0, 8)}`}
                      </small>
                      {!option.archived && (
                        <button
                          className="cd-button danger"
                          type="button"
                          disabled={busy}
                          onClick={() => changeOption(option.id, { archived: true })}
                        >
                          Archive
                        </button>
                      )}
                    </div>
                  ))}
                  <p className="cd-help">
                    Option IDs remain stable; archiving an option never erases saved values.
                  </p>
                </div>
              )}
              <div className="cd-row-actions" style={{ marginTop: 16 }}>
                <button
                  className="cd-button primary"
                  disabled={
                    busy ||
                    !definition.label.trim() ||
                    !definition.key.trim() ||
                    (definition.type.includes("select") &&
                      (!definition.options.some(o => !o.archived) ||
                        definition.options.some(o => !o.archived && !o.label.trim())))
                  }
                  onClick={() => void saveDefinition()}
                >
                  Save definition
                </button>
                <button className="cd-button" disabled={busy} onClick={() => setDefinition(null)}>
                  Cancel
                </button>
              </div>
              {definition.id && (
                <>
                  <p className="cd-help" style={{ marginTop: 10 }}>
                    Key, scope and type are locked after creation. Change the label, folder, order,
                    options or archive state.
                  </p>
                  <label
                    className="cd-muted"
                    style={{ display: "flex", gap: 7, alignItems: "center", marginTop: 9 }}
                  >
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={definition.archived}
                      onChange={e => setDefinition({ ...definition, archived: e.target.checked })}
                    />{" "}
                    Archived
                  </label>
                </>
              )}
            </div>
          )}
          <div className="cd-list">
            {definitions.map((item, index) => (
              <article className="cd-item" key={item.id}>
                <div>
                  <strong>{item.label}</strong>{" "}
                  <span className={`cd-badge ${item.archived ? "archived" : ""}`}>
                    {item.archived ? "Archived" : typeLabel(item.type)}
                  </span>
                  <small>
                    <code>{item.key}</code> · {item.scope} ·{" "}
                    {data?.folders.find(f => f.id === item.folder_id)?.label || "No folder"} · order{" "}
                    {item.order}
                  </small>
                  {item.options.length > 0 && (
                    <small>
                      {item.options
                        .map(option => `${option.label}${option.archived ? " (archived)" : ""}`)
                        .join(" · ")}
                    </small>
                  )}
                </div>
                <div className="cd-row-actions">
                  <button
                    className="cd-button"
                    disabled={!data?.manage}
                    onClick={() => editDefinition(item)}
                  >
                    Edit
                  </button>
                  <button
                    className="cd-button"
                    disabled={busy || !data?.manage || index === 0}
                    aria-label="Move field up"
                    onClick={() => void moveDefinition(item, -1)}
                  >
                    ↑
                  </button>
                  <button
                    className="cd-button"
                    disabled={busy || !data?.manage || index === definitions.length - 1}
                    aria-label="Move field down"
                    onClick={() => void moveDefinition(item, 1)}
                  >
                    ↓
                  </button>
                  {!item.archived && (
                    <button
                      className="cd-button danger"
                      disabled={busy || !data?.manage}
                      onClick={() => void archiveDefinition(item)}
                    >
                      Archive
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          {!definitions.length && (
            <div className="cd-empty">
              No fields match this view. Create a definition or adjust the search.
            </div>
          )}

          <section style={{ marginTop: 26 }} aria-label="Location reusable values">
            <div className="cd-head">
              <div>
                <span className="cd-kicker">REUSABLE VALUES</span>
                <h3>Location fields</h3>
                <p>
                  One editable value scoped to this facility. Use these in workflow SMS and email
                  merge tokens.
                </p>
              </div>
              <button
                type="button"
                className="cd-button primary"
                disabled={!data?.manage || busy}
                onClick={() => {
                  setNewLocationValue({ label: "", value: "" });
                  setLocationError("");
                  setLocationNotice("");
                }}
              >
                Add custom value
              </button>
            </div>

            {!data?.manage && (
              <div className="cd-alert" role="status" style={{ marginBottom: 12 }}>
                You do not have permission to add, edit, clear, or delete custom values for this
                location. Ask an owner or location admin for manager access.
              </div>
            )}

            {locationError && (
              <div className="cd-alert" role="alert" style={{ marginBottom: 12 }}>
                {locationError}
                <button
                  type="button"
                  className="cd-button"
                  style={{ marginLeft: 8 }}
                  onClick={() => void reload()}
                >
                  Refresh
                </button>
              </div>
            )}

            {locationNotice && (
              <p className="cd-success" role="status" style={{ marginBottom: 12 }}>
                {locationNotice}
              </p>
            )}

            {newLocationValue && (
              <div className="cd-editor" aria-label="Add location custom value" style={{ marginBottom: 14 }}>
                <div className="cd-head">
                  <div>
                    <span className="cd-kicker">NEW LOCATION VALUE</span>
                    <h3>Add custom value</h3>
                  </div>
                </div>
                <div className="cd-grid">
                  <label className="cd-field">
                    Name
                    <input
                      className="cd-input"
                      aria-label="Custom value name"
                      placeholder="e.g. Coach Name or Schedule"
                      disabled={busy}
                      maxLength={100}
                      value={newLocationValue.label}
                      onChange={e =>
                        setNewLocationValue({ ...newLocationValue, label: e.target.value })
                      }
                    />
                  </label>
                  <label className="cd-field">
                    Value
                    <input
                      className="cd-input"
                      aria-label="Custom value text"
                      placeholder="Enter value (optional)"
                      disabled={busy}
                      maxLength={2000}
                      value={newLocationValue.value}
                      onChange={e =>
                        setNewLocationValue({ ...newLocationValue, value: e.target.value })
                      }
                    />
                  </label>
                </div>
                <p className="cd-help" style={{ marginTop: 8 }}>
                  A unique merge token (<code>{"{{custom.UUID}}"}</code>) is created automatically
                  and immediately available in workflow SMS and email editors.
                </p>
                <div className="cd-row-actions" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="cd-button primary"
                    disabled={busy || !newLocationValue.label.trim()}
                    onClick={() => void addLocationCustomValue()}
                  >
                    {busy ? "Saving…" : "Save custom value"}
                  </button>
                  <button
                    type="button"
                    className="cd-button"
                    disabled={busy}
                    onClick={() => setNewLocationValue(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {deleteTarget && (
              <div
                className="cd-editor"
                role="alertdialog"
                aria-label={`Confirm delete ${deleteTarget.definition.label}`}
                style={{ marginBottom: 14, borderColor: "var(--cg-danger, #b91c1c)" }}
              >
                <div className="cd-head">
                  <div>
                    <span className="cd-kicker">CONFIRM DELETION</span>
                    <h3>Delete “{deleteTarget.definition.label}”?</h3>
                  </div>
                </div>
                {deleteTarget.loading ? (
                  <p className="cd-muted">Checking workflows referencing this custom value…</p>
                ) : deleteTarget.error ? (
                  <p className="cd-alert" role="alert">
                    {deleteTarget.error}
                  </p>
                ) : (
                  <>
                    <p style={{ margin: "0 0 8px", fontSize: 13 }}>
                      This clears the stored value for this location and removes{" "}
                      <strong>{deleteTarget.definition.label}</strong> (
                      <code>{customToken(deleteTarget.definition.id)}</code>) from Location fields
                      and merge pickers.
                    </p>
                    {deleteTarget.usage && deleteTarget.usage.workflows.length > 0 ? (
                      <div className="cd-warning" style={{ marginBottom: 10 }}>
                        <strong>
                          Used by {deleteTarget.usage.workflows.length}{" "}
                          {deleteTarget.usage.workflows.length === 1 ? "workflow" : "workflows"} in
                          this location:
                        </strong>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                          {deleteTarget.usage.workflows.map(wf => (
                            <li key={wf.id}>
                              {wf.name} ({wf.status})
                            </li>
                          ))}
                        </ul>
                        <p style={{ margin: "6px 0 0", fontSize: 12 }}>
                          Remove this token from those workflows before or after deleting so sends
                          are not blocked.
                        </p>
                      </div>
                    ) : (
                      <p className="cd-help" style={{ marginBottom: 10 }}>
                        No workflows in this location currently reference this custom value.
                      </p>
                    )}
                  </>
                )}
                <div className="cd-row-actions">
                  <button
                    type="button"
                    className="cd-button danger"
                    disabled={busy || deleteTarget.loading || Boolean(deleteTarget.error)}
                    onClick={() => void confirmDeleteLocationValue()}
                  >
                    {busy ? "Deleting…" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="cd-button"
                    disabled={busy}
                    onClick={() => setDeleteTarget(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {locationFields.length > 0 ? (
              <div className="cd-list">{locationFields.map(renderLocationValue)}</div>
            ) : (
              <div className="cd-empty">
                No location custom values yet. Click “Add custom value” to create one.
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
