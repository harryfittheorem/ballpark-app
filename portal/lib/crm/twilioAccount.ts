import { createHash } from 'node:crypto';
import type { CRMNumber } from './connection-types';

export type TwilioCredentials = { account: string; token: string };
export type TwilioRequest = typeof fetch;
const ac = /^AC[a-f0-9]{32}$/i, pn = /^PN[a-f0-9]{32}$/i;
export function validateTwilioCredential(input: TwilioCredentials) {
  if (!ac.test(input.account) || !/^[a-f0-9]{32}$/i.test(input.token)) {
    throw new Error('Enter a valid Account SID and account Auth Token from Twilio. Test credentials cannot receive real callbacks.');
  }
}
// Fixed provider origin/path. Never follow a provider next_page_uri or browser URL.
export async function twilioRequest(credentials: TwilioCredentials, resource: string, fields?: URLSearchParams, request: TwilioRequest = fetch) {
  validateTwilioCredential(credentials);
  if (!/^(?:\.json|\/IncomingPhoneNumbers(?:\/PN[a-f0-9]{32})?\.json(?:\?PageSize=1000)?|\/(?:Messages|Calls)\/(?:SM|MM|CA)[a-f0-9]{32}\.json)$/.test(resource)) throw new Error('Unsupported account operation');
  let response: Response;
  try {
    response = await request(`https://api.twilio.com/2010-04-01/Accounts/${credentials.account}${resource}`, {
      method: fields ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Basic ' + Buffer.from(`${credentials.account}:${credentials.token}`).toString('base64'),
        ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body: fields,
    });
  } catch { throw new Error(fields ? 'Routing outcome uncertain. Check connection health before trying again; no send was attempted.' : 'Twilio could not be reached; existing work stays paused.'); }
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403
    ? 'Twilio authorization rejected. Check the selected account and its Auth Token, then reconnect.'
    : fields ? 'Twilio did not confirm routing. Refresh health before retrying.' : 'Twilio account inspection failed; try health check again.');
  try { return await response.json(); } catch { throw new Error('Twilio returned an invalid response; keep the pilot paused.'); }
}
export function safeNumber(row: Record<string, unknown>, account: string): CRMNumber {
  if (row.account_sid !== account || !pn.test(String(row.sid)) || !/^\+[1-9]\d{7,14}$/.test(String(row.phone_number))) throw new Error('Twilio returned an invalid number binding');
  const cap = row.capabilities as Record<string, unknown> | undefined;
  const text = (key: string) => typeof row[key] === 'string' ? String(row[key]).slice(0, 2000) : '';
  return { sid: String(row.sid), phone: String(row.phone_number), name: text('friendly_name'),
    sms: cap?.sms === true || cap?.SMS === true, voice: cap?.voice === true || cap?.Voice === true,
    sms_url: text('sms_url'), voice_url: text('voice_url'), sms_method: text('sms_method'), voice_method: text('voice_method'),
    sms_application_sid: text('sms_application_sid'), voice_application_sid: text('voice_application_sid'), trunk_sid: text('trunk_sid') };
}
export async function inspectTwilio(credentials: TwilioCredentials, request?: TwilioRequest): Promise<{
  account_name: string; account_type: string; account_status: string; numbers: CRMNumber[]; registration: string;
}> {
  const account = await twilioRequest(credentials, '.json', undefined, request);
  if (account.sid !== credentials.account || account.status !== 'active') throw new Error('Selected Twilio account is not active or does not match');
  const numbers = await twilioRequest(credentials, '/IncomingPhoneNumbers.json?PageSize=1000', undefined, request);
  if (!Array.isArray(numbers.incoming_phone_numbers)) throw new Error('Twilio number inventory unavailable');
  return { account_name: String(account.friendly_name || 'Twilio account').slice(0, 180),
    account_type: String(account.type), account_status: 'active',
    numbers: numbers.incoming_phone_numbers.map((row: Record<string, unknown>) => safeNumber(row, credentials.account)),
    registration: 'Not certified by connection. US local A2P 10DLC / toll-free verification, trial verified-recipient restrictions and account permissions must be satisfied. No number is purchased by Clubhouse.' };
}
export function routingFingerprint(number: CRMNumber) {
  // JSONB reorders object keys. Fingerprint routing values in a fixed order,
  // not serialization order, so persisted previews compare consistently.
  return createHash('sha256').update(JSON.stringify([
    number.sid, number.phone, number.sms, number.voice,
    number.sms_url, number.voice_url, number.sms_method, number.voice_method,
    number.sms_application_sid, number.voice_application_sid, number.trunk_sid,
  ])).digest('hex');
}
export async function routeTwilioNumber(credentials: TwilioCredentials, sid: string, fingerprint: string, callback: string, request?: TwilioRequest) {
  if (!pn.test(sid)) throw new Error('Select a number from the verified inventory');
  const number = safeNumber(await twilioRequest(credentials, `/IncomingPhoneNumbers/${sid}.json`, undefined, request), credentials.account);
  if (routingFingerprint(number) !== fingerprint) throw new Error('Number routing changed since preview. Refresh inventory and review again.');
  if (!number.sms || !number.voice) throw new Error('A number supporting both SMS and voice is required');
  // Applications/trunks override URLs. Never silently detach a live application.
  if (number.sms_application_sid || number.voice_application_sid || number.trunk_sid) throw new Error('Number is controlled by an application or trunk. Choose a dedicated staging number; existing routing was not changed.');
  const result = safeNumber(await twilioRequest(credentials, `/IncomingPhoneNumbers/${sid}.json`,
    new URLSearchParams({ SmsUrl: callback, SmsMethod: 'POST', VoiceUrl: callback, VoiceMethod: 'POST' }), request), credentials.account);
  if (result.sms_url !== callback || result.voice_url !== callback || result.sms_method !== 'POST' || result.voice_method !== 'POST') throw new Error('Twilio routing was not confirmed; keep paused and check health.');
  return result;
}
/** SMS-only approval. Never writes VoiceUrl, VoiceMethod, applications or trunks. */
export async function routeTwilioSMS(credentials: TwilioCredentials, sid: string, fingerprint: string, callback: string, request?: TwilioRequest) {
  if (!pn.test(sid)) throw new Error('Select an existing verified number');
  const number = safeNumber(await twilioRequest(credentials, `/IncomingPhoneNumbers/${sid}.json`, undefined, request), credentials.account);
  if (routingFingerprint(number) !== fingerprint || !number.sms || number.sms_application_sid) throw new Error('SMS routing changed or is controlled by another application; no routing change was made');
  const routed = safeNumber(await twilioRequest(credentials, `/IncomingPhoneNumbers/${sid}.json`,
    new URLSearchParams({ SmsUrl: callback, SmsMethod: 'POST' }), request), credentials.account);
  if (routed.sms_url !== callback || routed.sms_method !== 'POST' ||
    routed.voice_url !== number.voice_url || routed.voice_method !== number.voice_method ||
    routed.voice_application_sid !== number.voice_application_sid || routed.trunk_sid !== number.trunk_sid) {
    throw new Error('SMS routing outcome requires review; voice routing was not requested to change');
  }
  return routed;
}
