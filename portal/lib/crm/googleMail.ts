import { createHash, randomBytes } from 'node:crypto';

// Provider protocol only. Callers must authorize the actor/location, reserve
// OAuth state/send attempts durably, and encrypt grants before persisting.
// This module never uses the shared Replit workspace mailbox.
export const gmailScopes = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
] as const;
export type GoogleMailConfig = { client_id: string; client_secret: string; redirect_uri: string };
export type GoogleMailGrant = { access_token: string; refresh_token: string; expires_at: number; scopes: string[] };
export type GoogleMailMessage = {
  id: string; thread_id: string; from: string; subject: string; text: string;
  rfc_message_id: string; references: string[]; received_at: number;
};
type Transport = typeof fetch;
export class GoogleMailError extends Error {
  constructor(public code: 'configuration' | 'authorization_required' | 'provider_unavailable' | 'invalid_message' | 'missing_scope') {
    super({
      configuration: 'Google mailbox authorization is not provisioned for this application.',
      authorization_required: 'Google mailbox authorization expired, was revoked, or lacks access. Reconnect this location.',
      provider_unavailable: 'Google did not confirm the operation. No automatic send retry is allowed.',
      invalid_message: 'An exact approved staff correspondent and valid private-thread reply are required.',
      missing_scope: 'Google did not grant both mailbox read and send permissions.',
    }[code]);
  }
}
const endpoint = 'https://gmail.googleapis.com/gmail/v1/users/me';
const address = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
export function staffEmail(value: string) {
  if (typeof value !== 'string' || value.length > 254 || !address.test(value) || /[\r\n]/.test(value)) throw new GoogleMailError('invalid_message');
  return value.toLowerCase();
}
function opaque(value: string) {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw new GoogleMailError('invalid_message');
  return value;
}
function validateConfig(config: GoogleMailConfig) {
  let uri: URL;
  try { uri = new URL(config.redirect_uri); } catch { throw new GoogleMailError('configuration'); }
  if (!/^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(config.client_id) ||
      typeof config.client_secret !== 'string' || config.client_secret.length < 10 ||
      uri.protocol !== 'https:' || uri.username || uri.password || uri.hash) throw new GoogleMailError('configuration');
}
export function newGoogleAuthorization(config: GoogleMailConfig) {
  validateConfig(config);
  const state = randomBytes(32).toString('hex'), verifier = randomBytes(32).toString('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config.client_id, redirect_uri: config.redirect_uri, response_type: 'code',
    scope: gmailScopes.join(' '), access_type: 'offline', prompt: 'consent select_account',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  }).toString();
  // Store state hash + encrypted verifier server-side, scoped to the initiating
  // session/actor/location, with expiry and atomic consume-once semantics.
  return { url: url.toString(), state, verifier };
}
async function boundedJSON(response: Response, limit = 150000): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  if (!reader) throw new GoogleMailError('provider_unavailable');
  const chunks: Uint8Array[] = []; let bytes = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    bytes += next.value.length;
    if (bytes > limit) { await reader.cancel(); throw new GoogleMailError('provider_unavailable'); }
    chunks.push(next.value);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new GoogleMailError('provider_unavailable'); }
}
async function tokenRequest(config: GoogleMailConfig, fields: Record<string, string>, request: Transport) {
  validateConfig(config);
  let response: Response;
  try {
    response = await request('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.client_id, client_secret: config.client_secret, ...fields }) });
  } catch { throw new GoogleMailError('provider_unavailable'); }
  if (!response.ok) throw new GoogleMailError(response.status === 400 || response.status === 401 ? 'authorization_required' : 'provider_unavailable');
  return boundedJSON(response, 16000);
}
function grant(data: Record<string, unknown>, previous?: GoogleMailGrant): GoogleMailGrant {
  const scopes = typeof data.scope === 'string' ? data.scope.split(' ') : previous?.scopes || [];
  if (!gmailScopes.every(s => scopes.includes(s))) throw new GoogleMailError('missing_scope');
  const refresh = data.refresh_token || previous?.refresh_token, seconds = Number(data.expires_in);
  if (data.token_type !== 'Bearer' || typeof data.access_token !== 'string' || !data.access_token ||
      typeof refresh !== 'string' || !refresh || !Number.isInteger(seconds) || seconds < 30 || seconds > 86400) throw new GoogleMailError('authorization_required');
  return { access_token: data.access_token, refresh_token: refresh, scopes, expires_at: Date.now() + seconds * 1000 };
}
export async function exchangeGoogleCode(config: GoogleMailConfig, code: string, verifier: string, request: Transport = fetch) {
  if (!code || code.length > 4000 || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) throw new GoogleMailError('authorization_required');
  return grant(await tokenRequest(config, { code, code_verifier: verifier, redirect_uri: config.redirect_uri, grant_type: 'authorization_code' }, request));
}
export async function refreshGoogleGrant(config: GoogleMailConfig, previous: GoogleMailGrant, request: Transport = fetch) {
  return grant(await tokenRequest(config, { refresh_token: previous.refresh_token, grant_type: 'refresh_token' }, request), previous);
}
async function gmailGet(access: string, path: string, request: Transport) {
  let response: Response;
  try { response = await request(endpoint + path, { redirect: 'error', signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${access}` } }); }
  catch { throw new GoogleMailError('provider_unavailable'); }
  if (!response.ok) throw new GoogleMailError([401,403].includes(response.status) ? 'authorization_required' : 'provider_unavailable');
  return boundedJSON(response);
}
export async function googleMailboxProfile(access: string, request: Transport = fetch) {
  const profile = await gmailGet(access, '/profile', request);
  if (typeof profile.emailAddress !== 'string') throw new GoogleMailError('authorization_required');
  return { email: staffEmail(profile.emailAddress) };
}
// Search only approved exact staff addresses after the connection boundary.
// A search result is not yet trusted: fetchStaffMessage validates From again.
export async function listStaffMessageIds(access: string, approved: string[], after: number, request: Transport = fetch) {
  if (!approved.length || approved.length > 10 || !Number.isFinite(after) || after < 0) throw new GoogleMailError('invalid_message');
  const q = `in:inbox after:${Math.floor(after / 1000)} {${approved.map(v => `from:${JSON.stringify(staffEmail(v))}`).join(' ')}}`;
  const data = await gmailGet(access, '/messages?' + new URLSearchParams({ q, maxResults: '10' }), request);
  if (data.messages === undefined) return [];
  if (!Array.isArray(data.messages) || data.messages.length > 10) throw new GoogleMailError('provider_unavailable');
  return data.messages.map((value: { id?: unknown }) => opaque(String(value.id || '')));
}
function messageId(value: string) {
  if (!/^<[^<>\s\r\n]{1,250}>$/.test(value)) throw new GoogleMailError('invalid_message');
  return value;
}
export async function fetchStaffMessage(access: string, id: string, approved: string[], after: number, request: Transport = fetch): Promise<GoogleMailMessage> {
  if (!approved.length || approved.length > 10 || !Number.isFinite(after) || after < 0) throw new GoogleMailError('invalid_message');
  const data = await gmailGet(access, `/messages/${opaque(id)}?format=full`, request);
  type Part = { filename?: string; mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
  const payload = data.payload as Part, labels = data.labelIds as string[];
  if (data.id !== id || !payload || !Array.isArray(payload.headers) || !payload.headers.every(h => h && typeof h.name === 'string' && typeof h.value === 'string') ||
      !Array.isArray(labels) || !labels.includes('INBOX') ||
      !Number.isFinite(Number(data.internalDate)) || Number(data.internalDate) < after) throw new GoogleMailError('invalid_message');
  const header = (name: string) => {
    const values = payload.headers!.filter(h => h.name.toLowerCase() === name);
    if (values.length > 1) throw new GoogleMailError('invalid_message');
    return values[0]?.value || '';
  };
  const fromHeader = header('from'), from = staffEmail(fromHeader.match(/<([^<>]+)>$/)?.[1] || fromHeader);
  if (!approved.map(staffEmail).includes(from) || /[\r\n]/.test(fromHeader) || /\b(cc|bcc):/i.test(fromHeader)) throw new GoogleMailError('invalid_message');
  const subject = header('subject');
  if (Buffer.byteLength(subject) > 512 || /[\r\n]/.test(subject)) throw new GoogleMailError('invalid_message');
  const plain = (part: Part, depth: number): string => {
    if (depth > 6 || part.filename) return '';
    if (part.mimeType === 'text/plain' && typeof part.body?.data === 'string') return Buffer.from(part.body.data, 'base64url').toString('utf8');
    return Array.isArray(part.parts) ? part.parts.slice(0,20).map(p => plain(p,depth+1)).filter(Boolean).join('\n') : '';
  };
  const text = plain(payload,0);
  if (!text || text.length > 4000) throw new GoogleMailError('invalid_message'); // Never render provider HTML.
  const references = (header('references').match(/<[^<>\s\r\n]+>/g) || []).slice(-19).map(messageId);
  return { id: opaque(String(data.id)), thread_id: opaque(String(data.threadId)), from, subject, text,
    rfc_message_id: messageId(header('message-id')), references, received_at: Number(data.internalDate) };
}
export function staffReplyEnvelope(mailbox: string, original: GoogleMailMessage, approved: string[], text: string, operation: string) {
  const from = staffEmail(mailbox), to = staffEmail(original.from);
  if (!approved.map(staffEmail).includes(to) || to === from || !text.trim() || text.length > 4000 ||
      !/^[a-f0-9-]{36}$/.test(operation) || /[\r\n]/.test(original.subject) || Buffer.byteLength(original.subject) > 512) throw new GoogleMailError('invalid_message');
  const id = `<clubhouse.${operation}@${from.split('@')[1]}>`;
  const refs = [...original.references.slice(-19).map(messageId),messageId(original.rfc_message_id)].join(' ');
  const mime = [`From: ${from}`,`To: ${to}`,`Subject: =?UTF-8?B?${Buffer.from(original.subject).toString('base64')}?=`,
    `Message-ID: ${id}`,`In-Reply-To: ${messageId(original.rfc_message_id)}`,`References: ${refs}`,
    'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
    Buffer.from(text).toString('base64').match(/.{1,76}/g)!.join('\r\n')].join('\r\n');
  return { rfc_message_id: id, thread_id: opaque(original.thread_id), raw: Buffer.from(mime).toString('base64url') };
}
// Persist a unique attempting row BEFORE calling. A lost/5xx/invalid response
// is unknown, never a reason to re-send. Gmail acceptance is NOT delivery.
export async function sendStaffReply(access: string, envelope: ReturnType<typeof staffReplyEnvelope>, request: Transport = fetch) {
  try {
    const response = await request(endpoint + '/messages/send', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: envelope.thread_id, raw: envelope.raw }) });
    if (!response.ok) return { status: response.status >= 400 && response.status < 500 ? 'rejected' : 'unknown',
      authorization_required:[401,403].includes(response.status),rfc_message_id: envelope.rfc_message_id };
    const data = await boundedJSON(response,16000);
    if (data.threadId !== envelope.thread_id || typeof data.id !== 'string') throw new Error();
    return { status: 'accepted', id: opaque(data.id), rfc_message_id: envelope.rfc_message_id };
  } catch { return { status: 'unknown', rfc_message_id: envelope.rfc_message_id }; }
}
export async function reconcileStaffReply(access: string, rfcId: string, threadId: string, request: Transport = fetch) {
  const target = messageId(rfcId), thread = opaque(threadId);
  const data = await gmailGet(access,'/messages?' + new URLSearchParams({
    q:`in:sent rfc822msgid:${JSON.stringify(target.slice(1,-1))}`,maxResults:'2',
  }),request);
  if (!Array.isArray(data.messages) || data.messages.length !== 1) return null;
  const id = opaque(String(data.messages[0]?.id || ''));
  const found = await gmailGet(access,`/messages/${id}?format=metadata&metadataHeaders=Message-ID`,request);
  const payload=found.payload as {headers?: {name:string;value:string}[]};
  const headers=Array.isArray(payload?.headers) ? payload.headers.filter(h=>h.name?.toLowerCase()==='message-id') : [];
  return found.id===id && found.threadId===thread && headers.length===1 && headers[0].value===target ? id : null;
}
export async function revokeGoogleGrant(refreshToken: string, request: Transport = fetch) {
  try {
    const response=await request('https://oauth2.googleapis.com/revoke',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({token:refreshToken})});
    return response.status===200;
  } catch { return false; }
}
export type MailEnvelopeOptions = {
  html?: string;
  fromName?: string;
  cc?: string[];
  bcc?: string[];
  preheader?: string;
  allowSelf?: boolean;
};

function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeBase64Lines(content: string): string {
  const b64 = Buffer.from(content, 'utf8').toString('base64');
  return (b64.match(/.{1,76}/g) || ['']).join('\r\n');
}

export function newMailEnvelope(
  mailbox: string,
  recipient: string,
  subject: string,
  text: string,
  operation: string,
  options: MailEnvelopeOptions = {},
) {
  const from = staffEmail(mailbox), to = staffEmail(recipient);
  const plain = String(text || '').trim();
  const htmlBody = String(options.html || '').trim();
  if ((!options.allowSelf && to === from) || (!plain && !htmlBody) || plain.length > 8000 || htmlBody.length > 60000 ||
    !/^[a-f0-9-]{36}$/.test(operation) || !subject.trim() || /[\r\n]/.test(subject) || subject.length > 240) {
    throw new GoogleMailError('invalid_message');
  }
  const rfc_message_id = `<clubhouse.${operation}@${from.split('@')[1]}>`;
  const cleanFromName = sanitizeHeaderValue(options.fromName || '');
  const fromHeader = cleanFromName
    ? `From: =?UTF-8?B?${Buffer.from(cleanFromName).toString('base64')}?= <${from}>`
    : `From: ${from}`;
  const ccList = (options.cc || []).map(addr => staffEmail(addr));
  const bccList = (options.bcc || []).map(addr => staffEmail(addr));

  const headers = [
    fromHeader,
    `To: ${to}`,
    ...(ccList.length ? [`Cc: ${ccList.join(', ')}`] : []),
    ...(bccList.length ? [`Bcc: ${bccList.join(', ')}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    `Message-ID: ${rfc_message_id}`,
    'MIME-Version: 1.0',
  ];

  let mime: string;
  if (htmlBody) {
    const boundary = `clubhouse_${operation.replace(/-/g, '')}`;
    const preheader = sanitizeHeaderValue(options.preheader || '');
    const finalHtml = preheader
      ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${preheader.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>${htmlBody}`
      : htmlBody;
    const fallbackText = plain || htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    mime = [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Lines(fallbackText),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Lines(finalHtml),
      `--${boundary}--`,
    ].join('\r\n');
  } else {
    mime = [
      ...headers,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Lines(plain),
    ].join('\r\n');
  }
  return { rfc_message_id, raw: Buffer.from(mime).toString('base64url') };
}
export async function sendNewMail(access: string, envelope: ReturnType<typeof newMailEnvelope>, request: Transport = fetch) {
  try {
    const response = await request(endpoint + '/messages/send', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: envelope.raw }) });
    if (!response.ok) return { status: response.status < 500 ? 'failed' : 'unknown', authorization_required: [401,403].includes(response.status) };
    const data = await boundedJSON(response, 16000);
    return { status: 'accepted', id: opaque(String(data.id || '')), thread_id: opaque(String(data.threadId || '')) };
  } catch { return { status: 'unknown' }; }
}
/** Enumerate only known outbound conversation threads, not mailbox history. */
export async function listConversationReplies(access: string, thread: string, request: Transport = fetch) {
  const result = await gmailGet(access, `/threads/${opaque(thread)}?format=metadata&metadataHeaders=From&metadataHeaders=Message-ID`, request);
  if (result.id !== thread || !Array.isArray(result.messages) || result.messages.length > 100) throw new GoogleMailError('provider_unavailable');
  return result.messages.map((message: {id?: string; threadId?: string; internalDate?: string; labelIds?: string[]; payload?: {headers?: {name:string;value:string}[]}}) => ({
    id: opaque(String(message.id || '')), thread_id: opaque(String(message.threadId || '')),
    after: Number(message.internalDate), inbox: message.labelIds?.includes('INBOX') === true,
    from: message.payload?.headers?.filter(h=>h.name.toLowerCase()==='from').map(h=>h.value) || [],
  }));
}
export async function reconcileNewMail(access: string, rfcId: string, request: Transport = fetch) {
  const target = messageId(rfcId);
  const result = await gmailGet(access, '/messages?' + new URLSearchParams({
    q: `in:sent rfc822msgid:${JSON.stringify(target.slice(1,-1))}`, maxResults: '2',
  }), request);
  if (!Array.isArray(result.messages) || result.messages.length !== 1) return null;
  const id = opaque(String(result.messages[0]?.id || ''));
  const found = await gmailGet(access, `/messages/${id}?format=metadata&metadataHeaders=Message-ID`, request);
  const headers = (found.payload as {headers?: {name:string;value:string}[]})?.headers?.filter(h=>h.name.toLowerCase()==='message-id') || [];
  return found.id === id && headers.length === 1 && headers[0].value === target
    ? { id, thread_id: opaque(String(found.threadId || '')) } : null;
}
