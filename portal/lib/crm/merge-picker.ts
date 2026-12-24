import { CUSTOM_UUID, type CustomDefinition, type CustomFolder, type CustomScope } from './custom-data';

/**
 * Structure for the "Insert merge field" picker: Contact / Location /
 * Opportunity, then folders, then fields. Pure (no React, no server imports)
 * so the screen and the tests share it.
 *
 * Only tokens the workflow resolver understands are offered as built-ins
 * (SAFE_BUILTINS in workflow-merge.ts). Custom fields always use the stable
 * {{custom.UUID}} form, with an optional |fallback.
 */

export interface PickerField {
  id: string;
  label: string;
  /** Token with no fallback. */
  token: string;
  /** Custom fields can carry "|fallback"; built-ins cannot. */
  custom: boolean;
  /** Small type hint such as "long text"; empty for built-ins. */
  hint: string;
}
export interface PickerFolder { id: string; label: string; fields: PickerField[] }
export interface PickerCategory {
  id: CustomScope;
  label: string;
  /** Built-in fields first, then custom fields that are not in a folder. */
  fields: PickerField[];
  folders: PickerFolder[];
  count: number;
}
export interface PickerHit { field: PickerField; path: string }

const BUILTINS: Record<CustomScope, PickerField[]> = {
  contact: [
    { id: 'builtin:contact.name', label: 'Full name', token: '{{contact.name}}', custom: false, hint: '' },
    { id: 'builtin:contact.first_name', label: 'First name', token: '{{contact.first_name}}', custom: false, hint: '' },
  ],
  location: [{ id: 'builtin:location.name', label: 'Location name', token: '{{location.name}}', custom: false, hint: '' }],
  opportunity: [],
};
const SCOPES: Array<{ id: CustomScope; label: string }> = [
  { id: 'contact', label: 'Contact' },
  { id: 'location', label: 'Location' },
  { id: 'opportunity', label: 'Opportunity' },
];

const byOrder = (a: { order: number; label: string }, b: { order: number; label: string }) =>
  a.order - b.order || a.label.localeCompare(b.label);

function toField(def: CustomDefinition): PickerField {
  return { id: def.id, label: def.label, token: `{{custom.${def.id}}}`, custom: true, hint: def.type.replaceAll('_', ' ') };
}

/** Empty categories are left out, so staff never open a menu with nothing in it. */
export function buildPickerCategories(definitions: CustomDefinition[], folders: CustomFolder[]): PickerCategory[] {
  const liveFolders = new Map(folders.filter((f) => !f.archived).map((f) => [f.id, f]));
  const live = definitions.filter((d) => !d.archived && CUSTOM_UUID.test(d.id)).sort(byOrder);
  const result: PickerCategory[] = [];
  for (const scope of SCOPES) {
    const own = live.filter((d) => d.scope === scope.id);
    const loose = own.filter((d) => !d.folder_id || !liveFolders.has(d.folder_id));
    const inFolders: PickerFolder[] = [...liveFolders.values()].sort(byOrder)
      .map((f) => ({ id: f.id, label: f.label, fields: own.filter((d) => d.folder_id === f.id).map(toField) }))
      .filter((f) => f.fields.length > 0);
    const fields = [...BUILTINS[scope.id], ...loose.map(toField)];
    const count = fields.length + inFolders.reduce((n, f) => n + f.fields.length, 0);
    if (count > 0) result.push({ id: scope.id, label: scope.label, fields, folders: inFolders, count });
  }
  return result;
}

/** Case-insensitive match on the field name, folder or category; at most `limit` hits. */
export function searchPicker(categories: PickerCategory[], query: string, limit = 40): PickerHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: PickerHit[] = [];
  const add = (field: PickerField, path: string) => {
    if (hits.length < limit && `${field.label} ${path}`.toLowerCase().includes(q)) hits.push({ field, path });
  };
  for (const category of categories) {
    for (const field of category.fields) add(field, category.label);
    for (const folder of category.folders) for (const field of folder.fields) add(field, `${category.label} › ${folder.label}`);
  }
  return hits;
}

/** The text to insert. A fallback is only added to custom fields, and braces/pipes are stripped from it. */
export function tokenFor(field: PickerField, fallback: string): string {
  if (!field.custom) return field.token;
  const clean = fallback.trim().replace(/[{}|]/g, '').slice(0, 120);
  return clean ? field.token.replace(/\}\}$/, `|${clean}}}`) : field.token;
}
