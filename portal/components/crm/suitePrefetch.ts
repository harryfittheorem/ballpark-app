/**
 * Shares the CRM suite request between the workspace (which needs the
 * capability flags as soon as it mounts) and the suite panel (which mounts
 * once the conversation state has arrived). Without this the panel waited for
 * /api/crm and then requested /api/crm/suite a second time.
 *
 * Entries are short-lived and used for a first load only; every later reload
 * or command goes to the network as before.
 */
export type SuiteResult = { ok: boolean; status: number; payload: unknown };

const FRESH_MS = 15_000;
const entries = new Map<string, { at: number; result: Promise<SuiteResult> }>();

function request(url: string): Promise<SuiteResult> {
  return fetch(url, { credentials: "include", headers: { Accept: "application/json" } })
    .then(async (response) => ({ ok: response.ok, status: response.status, payload: await response.json().catch(() => null) }));
}

/** Start (or join) the suite request for this URL. */
export function shareSuite(url: string): Promise<SuiteResult> {
  const hit = entries.get(url);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.result;
  const result = request(url);
  entries.set(url, { at: Date.now(), result });
  result.catch(() => entries.delete(url));
  return result;
}

/** Use a fresh shared response once, if one exists; otherwise null. */
export function takeSharedSuite(url: string): Promise<SuiteResult> | null {
  const hit = entries.get(url);
  entries.delete(url);
  return hit && Date.now() - hit.at < FRESH_MS ? hit.result : null;
}
