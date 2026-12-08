import { randomUUID } from 'node:crypto';
import type { CRMContext } from './http';
import { applicationOrigin } from './connections';
import { assertUUID } from './local';
import { openCredential, sealCredential, vaultReady } from './credentialVault';
import { GoogleReviews, ReviewError, accountName, locationName, reviewId, pageToken, hash,
  contentHash, replyHash, reviewAuthorization, validateReviewConfig, type ReviewConfig, type ReviewGrant, type ReviewTransport } from './googleReviews';
import { reviewStore, type ReviewStore, type ReviewDocument, type ReviewTemporary } from './reviews-store';
import type { ReviewsStatus } from './reviews-types';

type Dependencies = {
  request?: ReviewTransport; store?: ReviewStore;
  /** Test injection only; never provided by the HTTP route. */
  config?: (callback: string) => ReviewConfig; synthetic?: boolean;
};
const day = 86400000;
const iso = (time = Date.now()) => new Date(time).toISOString();
const managers = ['owner', 'admin', 'super_admin'];
const pending = (doc: ReviewDocument) => doc.operation && ['attempting', 'unknown', 'conflict'].includes(doc.operation.status);
const scope = (ctx: CRMContext, location: string, kind: string) => `crm:reviews:${ctx.tenantId}:${location}:${kind}`;
function callbackURL(request: Request, preview: boolean) {
  // Two fixed registered URIs, not a new OAuth registration per facility.
  return `${applicationOrigin(request)}/api/crm/reviews/callback${preview ? '?preview=1' : ''}`;
}
function configuration(callback: string): ReviewConfig {
  const config = { client_id: process.env.CRM_REVIEWS_GOOGLE_CLIENT_ID || '', client_secret: process.env.CRM_REVIEWS_GOOGLE_CLIENT_SECRET || '', redirect_uri: callback };
  validateReviewConfig(config);
  // Sharing Gmail's client could make Google revocation affect existing grants.
  if (config.client_id === process.env.CRM_GOOGLE_CLIENT_ID ||
    !process.env.CRM_REVIEWS_GOOGLE_PROJECT_NUMBER ||
    process.env.CRM_REVIEWS_GOOGLE_PROJECT_NUMBER === process.env.CRM_GOOGLE_PROJECT_NUMBER ||
    !config.client_id.startsWith(process.env.CRM_REVIEWS_GOOGLE_PROJECT_NUMBER + '-')) throw new ReviewError('configuration');
  return config;
}
async function temporary(ctx: CRMContext, location: string, doc: ReviewDocument): Promise<ReviewTemporary> {
  if (!doc.temporary || Date.parse(doc.temporary_expires || '') <= Date.now()) return { pages: {} };
  const value = JSON.parse(await openCredential(doc.temporary, scope(ctx, location, 'content'), ctx.preview)) as ReviewTemporary;
  for (const [key, page] of Object.entries(value.pages)) if (Date.parse(page.expires) <= Date.now()) delete value.pages[key];
  if (Date.parse(value.inventory_expires || '') <= Date.now()) {
    delete value.accounts; delete value.accounts_next; delete value.locations; delete value.locations_next; delete value.account;
  }
  return value;
}
async function protectTemporary(ctx: CRMContext, location: string, doc: ReviewDocument, value: ReviewTemporary) {
  const expiries = Object.values(value.pages).map(page => Date.parse(page.expires));
  if (value.inventory_expires) expiries.push(Date.parse(value.inventory_expires));
  if (!expiries.length) { delete doc.temporary; delete doc.temporary_expires; return; }
  doc.temporary = await sealCredential(JSON.stringify(value), scope(ctx, location, 'content'), ctx.preview);
  // SQL can purge opaque content without decrypting it. Re-encryption never
  // extends the lifetime of an older observation.
  doc.temporary_expires = iso(Math.min(...expiries));
}
function canProviderCall(doc: ReviewDocument) {
  if (Date.parse(doc.next_refresh_at || '') > Date.now()) throw new Error(`Google refresh is cooling down until ${doc.next_refresh_at}.`);
}
function writeBody(body: Record<string, unknown>) {
  const kind = body.kind;
  const comment = kind === 'delete' ? '' : body.comment;
  if (!['put', 'delete'].includes(String(kind)) || typeof comment !== 'string' ||
    kind === 'put' && (!comment.trim() || comment.length > 4096)) throw new ReviewError('invalid');
  return { kind: kind as 'put' | 'delete', comment, id: reviewId(String(body.review_id || '')) };
}
export function reviewsHandlers(resolve: (request: Request) => Promise<CRMContext>, deps: Dependencies = {}) {
  const provider = new GoogleReviews(deps.request), store = deps.store || reviewStore;
  async function handle(request: Request, mode: 'read' | 'write' | 'callback') {
    let ctx: CRMContext | undefined, location = '', lease: string | undefined, doc: ReviewDocument | undefined;
    let savedRevision = 0;
    const persist = async () => {
      const saved = await store(ctx!, location, 'save', lease, doc);
      if (!saved) throw new Error('Review change could not be saved.');
      savedRevision = saved.revision;
    };
    try {
      const url = new URL(request.url);
      if (mode === 'write' && (request.headers.get('origin') !== applicationOrigin(request) ||
        !request.headers.get('content-type')?.includes('application/json'))) return Response.json({ error: 'Same-origin JSON required' }, { status: 403 });
      ctx = await resolve(request);
      location = assertUUID(url.searchParams.get('location_id') || '');
      if (!ctx.locations.some(value => value.id === location)) return Response.json({ error: 'Location not authorized' }, { status: 403 });
      const manage = managers.includes(ctx.role);
      const callback = callbackURL(request, ctx.preview);
      const synthetic = deps.synthetic === true && ctx.preview && !!deps.request && !!deps.config;
      let config: ReviewConfig | undefined;
      try { config = (deps.config || configuration)(callback); validateReviewConfig(config); } catch { /* Honest setup status. */ }
      let stored;
      let storage = true;
      try { stored = await store(ctx, location, 'read'); } catch { storage = false; }
      const readiness = {
        project: synthetic || process.env.CRM_REVIEWS_PROJECT_APPROVED === 'true',
        oauth: !!config && (synthetic || process.env.CRM_REVIEWS_OAUTH_REVIEWED === 'true'),
        storage: storage && await vaultReady(ctx.preview),
        retention: synthetic || process.env.CRM_REVIEWS_RETENTION_APPROVED === 'true',
        authorization: synthetic || process.env.CRM_REVIEWS_AUTHORIZATION_APPROVED === 'true',
        public_replies: synthetic || process.env.CRM_REVIEWS_PUBLIC_REPLIES_APPROVED === 'true',
        blockers: [] as string[],
      };
      if (!readiness.project) readiness.blockers.push('Platform: Google Cloud Business Profile API approval and non-zero project quota have not been confirmed.');
      if (!readiness.oauth) readiness.blockers.push('Platform: a separate reviewed Business Profile OAuth client, business.manage consent scope and HTTPS callback registration are required. Gmail authorization is unrelated.');
      if (!readiness.storage) readiness.blockers.push('Platform: secure Reviews storage is not provisioned for this release target.');
      if (!readiness.retention) readiness.blockers.push('Platform: secure cache expiry/purge scheduling must be approved before real access.');
      if (!readiness.authorization) readiness.blockers.push('Real Google authorization has not been approved. Synthetic acceptance is not Google OAuth verification.');
      if (!readiness.public_replies) readiness.blockers.push('Public Google reply acceptance requires separate approval. No public posting is enabled.');
      doc = stored?.document || {};
      savedRevision = stored?.revision || 0;
      if (doc.oauth && Date.parse(doc.oauth.expires) <= Date.now()) delete doc.oauth;
      if (doc.operation && Date.parse(doc.operation.expires) <= Date.now()) delete doc.operation;
      let temp = await temporary(ctx, location, doc);
      let pageKey = url.searchParams.get('page_key') || 'first';
      let extra: Record<string, unknown> = {};
      if (mode !== 'read') {
        if (!storage || !readiness.storage) throw new Error(readiness.blockers.join(' '));
        const raw = mode === 'write' ? await request.text() : '';
        if (raw.length > 16000) throw new ReviewError('invalid');
        const body: Record<string, unknown> = raw ? JSON.parse(raw) : {};
        const action = mode === 'callback' ? 'callback' : String(body.action || '');
        const actions = ['connect','callback','disconnect','accounts','locations','select','sync','preview','reply','reconcile','accept_provider'];
        if (!actions.includes(action)) throw new ReviewError('invalid');
        if (!manage && action !== 'sync') return Response.json({ error: 'Facility manager permission required' }, { status: 403 });
        if (action !== 'disconnect' && ![readiness.project, readiness.oauth, readiness.retention, readiness.authorization].every(Boolean)) throw new Error(readiness.blockers.join(' '));
        lease = randomUUID();
        const locked = await store(ctx, location, 'acquire', lease);
        if (!locked) throw new Error('Review connection busy.');
        doc = locked.document; savedRevision = locked.revision;
        doc.receipts = (doc.receipts || []).filter(receipt => Date.parse(receipt.expires) > Date.now());
        temp = await temporary(ctx, location, doc);
        if (mode === 'write' && body.revision !== savedRevision) throw new Error('Reviews changed in another session. Refresh and review before continuing.');
        if (pending(doc) && !['reconcile','accept_provider','disconnect','connect','callback'].includes(action)) throw new Error('Reconcile the previous uncertain public reply before continuing. It will not be retried automatically.');
        const access = async () => {
          if (!doc!.grant || !['connected', 'authorized'].includes(doc!.state || '')) throw new ReviewError('authorization');
          let grant = JSON.parse(await openCredential(doc!.grant!, scope(ctx!, location, 'grant'), ctx!.preview)) as ReviewGrant;
          if (grant.expires_at < Date.now() + 60000) {
            grant = await provider.refresh(config!, grant);
            doc!.grant = await sealCredential(JSON.stringify(grant), scope(ctx!, location, 'grant'), ctx!.preview);
            await persist();
          }
          return grant.access_token;
        };
        const mapped = () => {
          if (!doc!.mapping) throw new Error('Select the correct verified Google business location first.');
          return doc!.mapping;
        };
        // Per-connection provider call cooldown covers inventory, previews and
        // reconciliation too, not just full review pages.
        const reserveCall = async () => {
          canProviderCall(doc!);
          if (Date.parse(doc!.last_provider_call || '') > Date.now() - 2000) throw new Error('Wait a moment before the next Google request.');
          doc!.last_provider_call = iso();
          await persist();
        };
        if (action === 'connect') {
          if (body.confirm_authority !== true || !ctx.sessionId) throw new Error('Confirm owner/manager authority in a verified staff session.');
          const auth = reviewAuthorization(config!);
          const boundState = `${ctx.preview ? 'p' : 'l'}.${location}.${auth.state}`;
          const authorization = new URL(auth.url);
          authorization.searchParams.set('state', boundState);
          doc.oauth = { hash: hash(boundState), actor: ctx.userId, session: hash(ctx.sessionId), redirect: callback,
            verifier: await sealCredential(auth.verifier, scope(ctx, location, 'oauth'), ctx.preview), expires: iso(Date.now() + 600000) };
          await persist();
          extra.authorization_url = authorization.toString();
        } else if (action === 'callback') {
          const auth = doc.oauth;
          if (!ctx.sessionId || !auth || auth.actor !== ctx.userId || auth.session !== hash(ctx.sessionId) ||
            auth.hash !== hash(url.searchParams.get('state') || '') || auth.redirect !== callback || Date.parse(auth.expires) <= Date.now()) throw new ReviewError('authorization');
          delete doc.oauth;
          await persist(); // Consume once, including Google cancellation.
          if (url.searchParams.has('error')) throw new ReviewError('authorization');
          const verifier = await openCredential(auth.verifier, scope(ctx, location, 'oauth'), ctx.preview);
          const grant = await provider.exchange(config!, url.searchParams.get('code') || '', verifier);
          // Reconnect cannot retain stale account/location content, but preserves
          // per-location review link, request templates, and sent-request history.
          doc = { state: pending(doc) && doc.mapping ? 'connected' : 'authorized',
            ...(pending(doc) ? { operation: doc.operation, mapping: doc.mapping } : {}),
            receipts: doc.receipts,
            ...(doc.request_settings ? { request_settings: doc.request_settings } : {}),
            ...(doc.request_log ? { request_log: doc.request_log } : {}),
            grant: await sealCredential(JSON.stringify(grant), scope(ctx, location, 'grant'), ctx.preview) };
          temp = { pages: {} };
          await persist();
        } else if (action === 'disconnect') {
          if (body.confirm_disconnect !== true) throw new Error('Confirm disconnection and cache cleanup.');
          const grant = doc.grant ? JSON.parse(await openCredential(doc.grant, scope(ctx, location, 'grant'), ctx.preview)) as ReviewGrant : null;
          const preservedRequestData = {
            ...(doc.request_settings ? { request_settings: doc.request_settings } : {}),
            ...(doc.request_log ? { request_log: doc.request_log } : {}),
          };
          // Purge immediately even if Google revocation is temporarily down.
          doc = { state: 'disconnect_pending', ...(doc.grant ? { grant: doc.grant } : {}), ...preservedRequestData };
          temp = { pages: {} }; await persist();
          if (grant && !await provider.revoke(grant)) throw new Error('Local review content was purged. Google revocation is not confirmed; retry Disconnect or remove this separate app in Google account permissions.');
          doc = { state: 'disconnected', ...preservedRequestData }; await persist();
        } else if (action === 'accounts') {
          await reserveCall();
          const token = pageToken(String(body.page_token || ''));
          if (token && token !== temp.accounts_next) throw new ReviewError('invalid');
          const result = await provider.accounts(await access(), token);
          temp.accounts = result.accounts; temp.accounts_next = result.next;
          delete temp.locations; delete temp.locations_next; delete temp.account;
          temp.inventory_expires = iso(Date.now() + 3600000);
        } else if (action === 'locations') {
          const account = accountName(String(body.account || ''));
          if (!temp.accounts?.some(value => value.name === account)) throw new Error('Select an account from the current authorized Google account page.');
          const token = pageToken(String(body.page_token || ''));
          if (token && (token !== temp.locations_next || temp.account !== account)) throw new ReviewError('invalid');
          await reserveCall();
          const result = await provider.locations(await access(), account, token);
          temp.locations = result.locations; temp.locations_next = result.next; temp.account = account;
          // Do not extend the account observation's lifetime.
        } else if (action === 'select') {
          const account = accountName(String(body.account || '')), selected = locationName(String(body.location || ''));
          if (body.confirm_mapping !== true || temp.account !== account || !temp.locations?.some(value => value.name === selected)) throw new Error('Confirm the matching location from this authorized account’s current inventory.');
          await reserveCall();
          const token = await access();
          await provider.verified(token, selected);
          // A successful review read proves this account/location pair is
          // accessible, in addition to the verification observation.
          const page = await provider.reviews(token, account, selected);
          doc.mapping = { account, location: selected }; doc.state = 'connected';
          delete doc.error; doc.failures = 0;
          temp = { pages: { first: { data: page, token: '', observed: iso(), expires: iso(Date.now() + day) } } };
          doc.last_successful_sync = iso(); doc.next_refresh_at = iso(Date.now() + 60000);
        } else if (action === 'sync') {
          const mapping = mapped();
          const token = pageToken(String(body.page_token || ''));
          pageKey = token ? hash(token) : 'first';
          if (token && !Object.values(temp.pages).some(page => page.data.nextPageToken === token) && !temp.pages[pageKey]) throw new Error('Load the preceding review page first; this cursor expired or is not authorized.');
          const cached = temp.pages[pageKey];
          if (cached && body.refresh !== true && Date.parse(cached.observed) > Date.now() - 300000) {
            // Served from cache: navigation and repeated clicks make no call.
          } else {
            await reserveCall();
            const accessToken = await access();
            await provider.verified(accessToken, mapping.location);
            const page = await provider.reviews(accessToken, mapping.account, mapping.location, token);
            if (!token) temp.pages = {}; // Provider changed order; invalidate old cursors.
            temp.pages[pageKey] = { data: page, token, observed: iso(), expires: iso(Date.now() + day) };
            const keys = Object.keys(temp.pages);
            while (keys.length > 5) { const key = keys.splice(keys[0] === 'first' ? 1 : 0, 1)[0]; delete temp.pages[key]; }
            doc.last_successful_sync = iso(); doc.next_refresh_at = iso(Date.now() + 60000);
            doc.failures = 0; delete doc.error;
          }
        } else if (['preview','reply'].includes(action)) {
          if (!readiness.public_replies && action === 'reply') throw new Error('Public reply approval is not enabled.');
          const { kind, comment, id } = writeBody(body), mapping = mapped();
          await reserveCall();
          const token = await access();
          await provider.verified(token, mapping.location);
          const current = await provider.review(token, mapping.account, mapping.location, id);
          if (kind === 'delete' && !current.reviewReply) throw new Error('There is no business reply to delete. The customer review cannot be deleted here.');
          if (action === 'preview') {
            extra.preview = { review: current, baseline: replyHash(current), comment, kind };
          } else {
            if (body.confirm_public !== true || typeof body.baseline !== 'string' || replyHash(current) !== body.baseline) throw new ReviewError('conflict');
            const operationId = assertUUID(String(body.operation_id || ''));
            if (doc.receipts.some(receipt => receipt.id === operationId)) throw new Error('This action was already attempted. Refresh its outcome; do not retry it.');
            if (doc.receipts.length >= 1000) throw new Error('This facility reached its bounded public-action limit for 30 days. Wait for older operation receipts to expire.');
            doc.receipts.push({ id: operationId, expires: iso(Date.now() + 30 * day) });
            doc.operation = { id: operationId, reviewId: id, kind, expected: hash(kind === 'delete' ? null : comment),
              baseline: body.baseline, status: 'attempting', expires: iso(Date.now() + 30 * day) };
            await persist(); // Journal BEFORE public call. Crash is uncertain.
            try {
              await provider.reply(token, mapping.account, mapping.location, id, kind, comment);
              const observed = await provider.review(token, mapping.account, mapping.location, id);
              doc.operation.status = contentHash(observed) === doc.operation.expected ? 'confirmed' : 'conflict';
            } catch {
              doc.operation.status = 'unknown';
              doc.error = 'Google did not confirm the public reply outcome. Reconcile before any new reply; no automatic retry will occur.';
            }
            temp.pages = {}; // Never manufacture a new provider cache snapshot.
            delete doc.next_refresh_at;
          }
        } else if (action === 'reconcile') {
          if (!doc.operation || !pending(doc)) throw new Error('There is no uncertain public action to reconcile.');
          const mapping = mapped();
          await reserveCall();
          const current = await provider.review(await access(), mapping.account, mapping.location, doc.operation.reviewId);
          doc.operation.status = contentHash(current) === doc.operation.expected ? 'confirmed' : 'conflict';
          doc.error = doc.operation.status === 'confirmed' ? undefined : 'Google currently shows a different reply. Review it and explicitly accept provider state before making a new, separately confirmed change.';
          extra.preview = { review: current, baseline: replyHash(current), comment: '', kind: doc.operation.kind };
        } else if (action === 'accept_provider') {
          if (body.confirm_public !== true || doc.operation?.status !== 'conflict') throw new Error('Reconcile and explicitly accept the current Google reply first.');
          // Acknowledges the observation only; never repeats a public write.
          doc.operation.status = 'confirmed'; delete doc.error; temp.pages = {};
        }
        await protectTemporary(ctx, location, doc, temp);
        await persist();
        if (mode === 'callback') return new Response(null, { status: 303, headers: {
          Location: `${applicationOrigin(request)}/${ctx.role === 'admin' ? 'admin' : 'owner'}/crm?view=reviews${ctx.preview ? '&preview=1' : ''}&google_reviews=connected`,
          'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }
      const page = temp.pages[pageKey];
      const response: ReviewsStatus = {
        state: storage ? doc.state || 'disconnected' : 'setup_required', revision: savedRevision,
        can_manage: manage, can_reply: manage &&
          [readiness.project,readiness.oauth,readiness.storage,readiness.retention,readiness.authorization,readiness.public_replies].every(Boolean) &&
          doc.state === 'connected' && !pending(doc),
        readiness, synthetic, mapping: doc.mapping, page: page?.data, page_key: pageKey,
        observed_at: page?.observed, last_successful_sync: doc.last_successful_sync, next_refresh_at: doc.next_refresh_at,
        error: doc.error, operation: doc.operation && { id: doc.operation.id, reviewId: doc.operation.reviewId, kind: doc.operation.kind, status: doc.operation.status },
        content_expires_at: doc.temporary_expires,
        ...(manage ? { accounts: temp.accounts, accounts_next: temp.accounts_next, locations: temp.locations, locations_next: temp.locations_next } : {}),
      };
      return Response.json({ ...response, ...extra }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (failure) {
      const safe = failure instanceof ReviewError ? failure.message : failure instanceof Error &&
        !/psql|SQL|cipher|token|postgres|supabase|JSON/i.test(failure.message) ? failure.message.slice(0, 500) : 'Reviews could not be confirmed. Refresh status and check platform setup.';
      if (lease && ctx && doc) {
        if (failure instanceof ReviewError) {
          if (mode !== 'callback' && (failure.code === 'authorization' || failure.code === 'access')) {
            doc.state = 'authorization_required'; delete doc.temporary; delete doc.temporary_expires;
          }
          if (mode !== 'callback' && ['quota','unavailable','access','authorization','verification'].includes(failure.code)) {
            doc.failures = Math.min(10, (doc.failures || 0) + 1);
            doc.next_refresh_at = iso(Date.now() + Math.max(failure.retryAfter * 1000, Math.min(3600000, 60000 * 2 ** (doc.failures - 1))));
            doc.error = safe;
          }
        }
        try { await persist(); } catch { /* An attempting journal remains unknown. */ }
      }
      return Response.json({ error: safe, ...(mode === 'callback' ? { authorization_result: 'not_confirmed', next: 'Return to Reviews and refresh connection status.' } : {}) },
        { status: /sign-in|not authorized/i.test(safe) ? 403 : 409, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    } finally {
      if (lease && ctx) await store(ctx, location, 'release', lease).catch(() => {});
    }
  }
  return {
    GET: (request: Request) => handle(request, 'read'),
    POST: (request: Request) => handle(request, 'write'),
    callback: (request: Request) => {
      const url = new URL(request.url), state = url.searchParams.get('state') || '';
      const match = /^([pl])\.([a-f0-9-]{36})\.[a-f0-9]{64}$/.exec(state);
      if (!match) return Promise.resolve(Response.json({ error: 'Google callback state is invalid.' }, {
        status: 409, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }));
      // The embedded routing hints are untrusted until the encrypted/session-
      // bound consume-once state is checked inside handle. They grant no access.
      url.searchParams.set('location_id', match[2]);
      if (match[1] === 'p') url.searchParams.set('preview', '1');
      else url.searchParams.delete('preview');
      return handle(new Request(url, request), 'callback');
    },
  };
}
