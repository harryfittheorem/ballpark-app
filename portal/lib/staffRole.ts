/**
 * Staff roles live in app_metadata, which only the server (service role) can write.
 * user_metadata is editable by the account holder and must never grant access.
 */
export type TrustedStaffRole = { app_role: string; tenant_slug?: string };

export async function setTrustedStaffRole(userId: string, role: TrustedStaffRole): Promise<{ error: string | null }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { error: 'Server config error' };
  try {
    // GoTrue merges these keys into the existing app_metadata.
    const res = await fetch(`${url}/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ app_metadata: role }),
    });
    return { error: res.ok ? null : `Could not save the staff role (${res.status}).` };
  } catch {
    return { error: 'Could not save the staff role.' };
  }
}

/** Removes a just-invited account whose role could not be saved, so the email can be retried. */
export async function removeUnfinishedStaffUser(userId: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  await fetch(`${url}/auth/v1/admin/users/${userId}`, {
    method: 'DELETE',
    headers: { apikey: key!, Authorization: `Bearer ${key}` },
  }).catch(() => { /* best-effort cleanup */ });
}
