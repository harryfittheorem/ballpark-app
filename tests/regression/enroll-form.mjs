/**
 * The kiosk enroll card is the only place these placeholders are filled.
 * getByPlaceholder('Carlos') also matches "Carlos Martinez" elsewhere on the
 * portal, and a retry can see the previous page plus the new one.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

export function kioskSection(page, label) {
  return page.locator('.gx-kiosk-card').last()
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::*[1]');
}

export function kioskInput(page, sectionLabel, placeholder) {
  return kioskSection(page, sectionLabel).locator(`input[placeholder="${placeholder}"]`);
}

export async function membershipStatusesForEmail(email, env = process.env) {
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !email) return [];
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data: families, error } = await admin.from('families').select('id').eq('parent_email', email);
  if (error) throw new Error(`membership lookup: ${error.message}`);
  const statuses = [];
  for (const family of families ?? []) {
    const { data, error: membershipError } = await admin.from('memberships').select('id, status').eq('family_id', family.id);
    if (membershipError) throw new Error(`membership lookup: ${membershipError.message}`);
    statuses.push(...(data ?? []));
  }
  return statuses;
}

export async function deleteEnrollmentByEmail(email, env = process.env) {
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !email) return;
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data: families, error } = await admin.from('families').select('id').eq('parent_email', email);
  if (error) throw new Error(`cleanup families: ${error.message}`);
  for (const family of families ?? []) {
    const payment = await admin.from('payment_events').delete().eq('family_id', family.id);
    if (payment.error) throw new Error(`cleanup payment_events: ${payment.error.message}`);
    const charges = await admin.from('scheduled_charges').delete().eq('family_id', family.id);
    if (charges.error) throw new Error(`cleanup scheduled_charges: ${charges.error.message}`);
    const memberships = await admin.from('memberships').delete().eq('family_id', family.id);
    if (memberships.error) throw new Error(`cleanup memberships: ${memberships.error.message}`);
    const kids = await admin.from('kids').delete().eq('family_id', family.id);
    if (kids.error) throw new Error(`cleanup kids: ${kids.error.message}`);
    const removed = await admin.from('families').delete().eq('id', family.id);
    if (removed.error) throw new Error(`cleanup family: ${removed.error.message}`);
  }
}
