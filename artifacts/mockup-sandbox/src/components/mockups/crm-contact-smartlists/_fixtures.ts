import type { CRMContact, ContactMembership, ContactsSnapshot } from "./_contacts-model";

// Local synthetic data adapter for the verbatim extraction. Never calls fetch,
// storage, the portal, providers or a database.
const membership = (id: string, patch: Partial<ContactMembership> = {}): ContactMembership => ({
  id, plan: "10-session hitting package", type: "otc", status: "active",
  remaining: 6, expiry_known: true, expires_at: "2027-01-31T23:59:59Z",
  started_at: "2026-09-01T00:00:00Z", subscription: false, ending: false, ...patch,
});
const contact = (id: string, name: string, athlete: string, patch: Partial<CRMContact> = {}): CRMContact => ({
  id: `family:${id}`, family_id: id, name, email: `${name.toLowerCase().replaceAll(" ", ".")}@example.test`,
  phone: "+1500555010" + id, note: "", owner: "Maya Chen", source: "Website inquiry", version: 0,
  updated_at: "2026-11-28T15:00:00Z",
  athletes: [{ id: `kid-${id}`, name: athlete, memberships: [] }],
  opportunities: [{ thread_id: `thread-${id}`, kid_id: `kid-${id}`, athlete, stage: "New inquiry", owner: "Maya Chen", source: "Website inquiry", program: "Hitting evaluation", next_action: "Review inquiry", updated_at: null }],
  ...patch,
});
export const syntheticContacts: CRMContact[] = [
  contact("1", "Avery Morgan", "Eli Morgan"),
  contact("2", "Jordan Diaz", "Sam Diaz", {
    athletes: [{ id: "kid-2", name: "Sam Diaz", memberships: [membership("m2", { type: "eft", plan: "Performance membership", subscription: true, remaining: null, expires_at: null })] }],
  }),
  contact("3", "Taylor Bennett", "Avery Bennett", {
    source: "Referral",
    athletes: [{ id: "kid-3", name: "Avery Bennett", memberships: [membership("m3")] }, { id: "kid-3b", name: "Miles Bennett", memberships: [] }],
    opportunities: [
      { thread_id: "thread-3", kid_id: "kid-3", athlete: "Avery Bennett", stage: "Enrolled", owner: "Maya Chen", source: "Referral", program: "10-session hitting package", next_action: "6 sessions remaining", updated_at: null },
      { thread_id: "thread-3b", kid_id: "kid-3b", athlete: "Miles Bennett", stage: "New inquiry", owner: "Maya Chen", source: "Referral", program: "Youth fundamentals", next_action: "Review new inquiry", updated_at: null },
    ],
  }),
  contact("4", "Casey Reed", "Quinn Reed", {
    athletes: [{ id: "kid-4", name: "Quinn Reed", memberships: [membership("m4", { remaining: 0, expires_at: "2026-11-01T00:00:00Z" })] }],
    owner: "Jordan Lee", source: "Front desk",
  }),
  contact("5", "Jamie Ellis", "Cam Ellis", {
    athletes: [{ id: "kid-5", name: "Cam Ellis", memberships: [membership("m5", { status: "cancelled", type: "eft", plan: "Unlimited training", subscription: true })] }],
    owner: "Jordan Lee", source: "Phone",
  }),
  contact("6", "Riley Harper", "Leo Harper", {
    athletes: [{ id: "kid-6", name: "Leo Harper", memberships: [membership("m6", { expiry_known: false, expires_at: null })] }],
    source: "Referral",
  }),
];
let data: ContactsSnapshot = { contacts: structuredClone(syntheticContacts), lists: [], generated_at: "2026-11-29T12:00:00Z" };
export async function fixtureFetch(_url: string, init?: RequestInit): Promise<{
  ok: boolean; json: () => Promise<{ data?: ContactsSnapshot; error?: string }>;
}> {
  if (init?.method === "POST") {
    const { command: c } = JSON.parse(String(init.body));
    if (c.kind === "list_save") {
      const previous = data.lists.find(l => l.id === c.id);
      data.lists = [...data.lists.filter(l => l.id !== c.id), { id: c.id, name: c.name, filters: c.filters, version: (previous?.version || 0) + 1 }];
    } else if (c.kind === "list_delete") data.lists = data.lists.filter(l => l.id !== c.id);
    else if (c.kind === "contact_save") data.contacts = data.contacts.map(row => row.id === c.contact_id ? { ...row, ...c.data, version: row.version + 1 } : row);
    else if (c.kind === "contact_create") data.contacts.unshift(contact(c.id, c.name, "", {
      id: `thread:${c.id}`, family_id: null, email: c.email, phone: c.phone, source: c.source, athletes: [], opportunities: [],
    }));
    else return { ok: false, json: async () => ({ error: "This operation is outside the isolated preview." }) };
  }
  return { ok: true, json: async () => ({ data: structuredClone(data) }) };
}
