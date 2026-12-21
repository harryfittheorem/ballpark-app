import { assertUUID, literal, localSQL } from "./local";

export interface TwilioLocationRow {
  location_id: string;
  tenant_id: string;
  account_sid: string | null;
  sender: string | null;
  credential_ref: string | null;
  connection: string;
  webhook_url: string | null;
}

function pickByPhone(rows: TwilioLocationRow[], phone: string, peerLocationIds: string[]): TwilioLocationRow | null {
  const byPhone = rows.filter(row => row.sender === phone);
  if (byPhone.length === 1) return byPhone[0];
  if (byPhone.length > 1) {
    const peer = byPhone.filter(row => peerLocationIds.includes(row.location_id));
    return peer.length === 1 ? peer[0] : null;
  }
  return null;
}
/** Phone number first. A disconnected binding still receives STOP. A shared sender resolves only when one location already has that peer. */
export function pickTwilioLocation(rows: TwilioLocationRow[], phone: string, peerLocationIds: string[]): TwilioLocationRow | null {
  const known = rows.filter(row => row.account_sid);
  const live = known.filter(row => row.connection !== "missing");
  const liveMatch = pickByPhone(live, phone, peerLocationIds);
  if (liveMatch) return liveMatch;
  if (live.some(row => row.sender === phone)) return null;
  if (live.length === 1) return live[0];
  return pickByPhone(known.filter(row => row.connection === "missing"), phone, peerLocationIds);
}

async function peerLocations(preview: boolean, phone: string | null, ids: string[]): Promise<string[]> {
  if (!phone || !ids.length) return [];
  if (preview) {
    const list = ids.map(id => `'${assertUUID(id)}'`).join(",");
    const found = await localSQL(`SELECT COALESCE(jsonb_agg(DISTINCT location_id),'[]'::jsonb) FROM crm_threads WHERE phone=${literal(phone)}#>>'{}' AND location_id IN (${list});`);
    return Array.isArray(found) ? found.map(String) : [];
  }
  const { createServiceClient } = await import("../supabase/serviceClient");
  const { data, error } = await createServiceClient().from("crm_threads").select("location_id").eq("phone", phone).in("location_id", ids);
  if (error) throw new Error("Provider connection lookup unavailable");
  return (data || []).map(row => String(row.location_id));
}

export async function resolveTwilioLocation(account: string, phone: string, peer: string | null, preview: boolean): Promise<TwilioLocationRow | null> {
  if (!account) return null;
  let rows: TwilioLocationRow[] = [];
  if (preview) {
    const found = await localSQL(`SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'location_id',location_id,'tenant_id',tenant_id,'account_sid',account_sid,'sender',sender,
      'credential_ref',credential_ref,'connection',connection,'webhook_url',webhook_url)),'[]'::jsonb)
      FROM crm_locations WHERE account_sid=${literal(account)}#>>'{}';`);
    rows = Array.isArray(found) ? found as TwilioLocationRow[] : [];
  } else {
    const { createServiceClient } = await import("../supabase/serviceClient");
    const { data, error } = await createServiceClient().from("crm_locations")
      .select("location_id,tenant_id,account_sid,sender,credential_ref,connection,webhook_url").eq("account_sid", account);
    if (error) throw new Error("Provider connection lookup unavailable");
    rows = (data || []) as TwilioLocationRow[];
  }
  const phoneRows = rows.filter(row => row.sender === phone);
  const peers = phoneRows.length > 1 ? await peerLocations(preview, peer, phoneRows.map(row => row.location_id)) : [];
  return pickTwilioLocation(rows, phone, peers);
}
