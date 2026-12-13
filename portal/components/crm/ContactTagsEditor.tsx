"use client";
import { useState } from "react";
import { Check, Plus, Search } from "lucide-react";
import type { CRMContact, ContactTag } from "@/lib/crm/contacts-model";

export const tagScopeLabel = (entity: ContactTag["entity"]) => ({ family: "Household", adult: "Contact (adult)", athlete: "Athlete" })[entity];
export default function ContactTagsEditor({ contact, tags, busy, canCreate, onCommand, onCreateAndApply, initialAthlete = "" }: {
  contact: CRMContact; tags: ContactTag[]; busy: boolean; canCreate: boolean;
  onCommand: (command: Record<string, unknown>) => Promise<boolean>;
  onCreateAndApply?: (entity: ContactTag["entity"], name: string, athleteId?: string) => Promise<boolean>;
  initialAthlete?: string;
}) {
  const [scope, setScope] = useState<ContactTag["entity"]>(initialAthlete ? "athlete" : contact.family_id ? "family" : "adult");
  const [athleteId, setAthleteId] = useState(initialAthlete || contact.athletes[0]?.id || "");
  const [query, setQuery] = useState(""), [name, setName] = useState("");
  const current = scope === "athlete" ? contact.athletes.find(a => a.id === athleteId)?.tags || [] : contact.tags || [];
  const trimmedQuery = query.trim();
  const available = tags.filter(tag => tag.entity === scope && tag.name.toLowerCase().includes(trimmedQuery.toLowerCase()));
  const exactMatch = Boolean(trimmedQuery) && tags.some(tag => tag.entity === scope && tag.name.trim().toLowerCase() === trimmedQuery.toLowerCase());
  const canQuickCreate = Boolean(canCreate && trimmedQuery && !exactMatch);
  const handleQuickCreate = async () => {
    if (!canQuickCreate || busy) return;
    const ok = onCreateAndApply
      ? await onCreateAndApply(scope, trimmedQuery, scope === "athlete" ? athleteId : undefined)
      : await onCommand({ kind: "tag_define", key: crypto.randomUUID(), entity: scope, name: trimmedQuery });
    if (ok) setQuery("");
  };
  return <section className="ghc-tag-editor" aria-label="Contact tags">
    <h3>Tags</h3><p>Labels help organize contacts. They do not change identity, memberships, consent or workflows.</p>
    <fieldset disabled={busy}><div className="ghc-tag-scope">
      <label className="ghc-field">Apply tag to<select aria-label="Apply tag to" value={scope} onChange={e => setScope(e.target.value as ContactTag["entity"])}>
        {contact.family_id && <option value="family">Household</option>}<option value="adult" disabled={contact.tag_scopes?.adult === false}>Contact (adult){contact.tag_scopes?.adult === false ? " · no linked adult record" : ""}</option>
        {contact.athletes.length > 0 && <option value="athlete">Athlete</option>}</select></label>
      {scope === "athlete" && <label className="ghc-field">Athlete<select aria-label="Tag athlete" value={athleteId} onChange={e => setAthleteId(e.target.value)}>
        {contact.athletes.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
    </div>
    <label className="ghc-tag-search"><Search size={14}/><input aria-label="Search tags" placeholder="Search or type a new tag…" maxLength={80} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && canQuickCreate && !available.length) { e.preventDefault(); void handleQuickCreate(); } }}/></label>
    <div className="ghc-tag-picker">{available.map(tag => {
      const added = current.some(t => t.id === tag.id);
      return <button type="button" aria-pressed={added} key={tag.id} onClick={() => void onCommand({
        kind: "tag_update", key: crypto.randomUUID(), tag_id: tag.id, operation: added ? "remove" : "add",
        targets: [{ contact_id: contact.id, ...(scope === "athlete" ? { athlete_id: athleteId } : {}) }],
      })}><span className={added ? "checked" : ""}>{added && <Check size={12}/>}</span>{tag.name}<small>{added ? "Added · remove" : "Add"}</small></button>;
    })}{canQuickCreate && <button type="button" className="ghc-tag-create-inline" onClick={() => void handleQuickCreate()}>
      <span><Plus size={12}/></span>Create &amp; add <strong>&ldquo;{trimmedQuery}&rdquo;</strong><small>New {tagScopeLabel(scope).toLowerCase()} tag</small>
    </button>}{!available.length && !canQuickCreate && <p>No matching {tagScopeLabel(scope).toLowerCase()} tags.</p>}</div>
    {canCreate && <form className="ghc-create-tag" onSubmit={async e => {
      e.preventDefault();
      const trimmed = name.trim();
      if (!trimmed) return;
      const ok = onCreateAndApply
        ? await onCreateAndApply(scope, trimmed, scope === "athlete" ? athleteId : undefined)
        : await onCommand({ kind: "tag_define", key: crypto.randomUUID(), entity: scope, name: trimmed });
      if (ok) { setName(""); setQuery(""); }
    }}><label className="ghc-field">Create a new {tagScopeLabel(scope).toLowerCase()} tag<input aria-label="New tag name" required maxLength={80} value={name} onChange={e => setName(e.target.value)}/></label>
      <button className="ghc-btn" disabled={!name.trim()}><Plus size={14}/>Create tag</button></form>}
    </fieldset>
  </section>;
}
