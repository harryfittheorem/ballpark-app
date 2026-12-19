/**
 * Shared regression location. Frisco Academy is the default for browser
 * and member tests. REGRESSION_LOCATION_ID selects another location when set.
 */
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

/** Frisco Academy, from public.locations where name = 'Frisco Academy'. */
export const FRISCO_LOCATION_ID = 'a1180001-0000-0000-0000-000000000002';
export const FRISCO_LOCATION_NAME = 'Frisco Academy';
export const PORTAL_LOCATION_COOKIE = 'portal-location';

export function regressionLocationId(env = process.env) {
  const configured = typeof env.REGRESSION_LOCATION_ID === 'string' ? env.REGRESSION_LOCATION_ID.trim() : '';
  return configured || FRISCO_LOCATION_ID;
}

export function regressionLocationNameFallback(env = process.env) {
  const configured = typeof env.REGRESSION_LOCATION_NAME === 'string' ? env.REGRESSION_LOCATION_NAME.trim() : '';
  if (configured) return configured;
  if (regressionLocationId(env) === FRISCO_LOCATION_ID) return FRISCO_LOCATION_NAME;
  return '';
}

export async function resolveRegressionLocation(env = process.env) {
  const id = regressionLocationId(env);
  const fallbackName = regressionLocationNameFallback(env);
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return { id, name: fallbackName || FRISCO_LOCATION_NAME };
  }
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data, error } = await admin.from('locations').select('id, name').eq('id', id).maybeSingle();
  if (error) throw new Error(`regression location lookup: ${error.message}`);
  if (!data?.name) {
    throw new Error(`regression location ${id} is not in public.locations`);
  }
  return { id: data.id, name: data.name };
}

export function portalLocationCookie(baseUrl, locationId) {
  const target = new URL(baseUrl);
  return {
    name: PORTAL_LOCATION_COOKIE,
    value: locationId,
    domain: target.hostname,
    path: '/',
    httpOnly: false,
    secure: target.protocol === 'https:',
    sameSite: 'Lax',
  };
}
