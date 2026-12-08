import { randomUUID } from 'node:crypto';
import type { CRMContext } from './http';
import { applicationOrigin } from './connections';
import { assertUUID, localExecute, localSnapshot } from './local';
import { explicitMessage, messagingRPC, type MessagingChannel, type MessagingState } from './messaging';
import { reviewStore, type ReviewDocument, type ReviewStore } from './reviews-store';
import {
  DEFAULT_REVIEW_REQUEST_SETTINGS,
  type ReviewRequestChannel,
  type ReviewRequestChannelStatus,
  type ReviewRequestRecord,
  type ReviewRequestSettings,
  type ReviewRequestsResponse,
} from './reviews-types';
import type { CRMState } from './types';

const MANAGERS = ['owner', 'admin', 'super_admin'];
const MAX_REQUEST_LOG = 200;

export type ReviewRequestDeps = {
  store?: ReviewStore;
  sendMessage?: (
    ctx: CRMContext,
    location: string,
    channel: MessagingChannel,
    body: Record<string, unknown>,
    request: Request,
  ) => Promise<{ status: string; provider_id?: string; provider_thread?: string }>;
  readChannelStatus?: (
    ctx: CRMContext,
    location: string,
    channel: MessagingChannel,
    threadId?: string,
  ) => Promise<MessagingState & { conversation?: { revision?: number; email?: string; hold?: string | null } }>;
  previewSnapshot?: (location: string, ctx: CRMContext) => Promise<CRMState>;
  previewExecute?: (location: string, command: Record<string, unknown>, ctx: CRMContext) => Promise<CRMState>;
};

export function validateReviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 500) throw new Error('Google review link must be 500 characters or fewer.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS Google review link (for example, https://g.page/r/...).');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Google review link must start with https://.');
  }
  return parsed.toString();
}

export function normalizeSettings(saved?: Partial<ReviewRequestSettings> | null): ReviewRequestSettings {
  return {
    review_url: typeof saved?.review_url === 'string' ? saved.review_url : DEFAULT_REVIEW_REQUEST_SETTINGS.review_url,
    sms_template:
      typeof saved?.sms_template === 'string' && saved.sms_template.trim()
        ? saved.sms_template
        : DEFAULT_REVIEW_REQUEST_SETTINGS.sms_template,
    email_subject:
      typeof saved?.email_subject === 'string' && saved.email_subject.trim()
        ? saved.email_subject
        : DEFAULT_REVIEW_REQUEST_SETTINGS.email_subject,
    email_template:
      typeof saved?.email_template === 'string' && saved.email_template.trim()
        ? saved.email_template
        : DEFAULT_REVIEW_REQUEST_SETTINGS.email_template,
    ...(saved?.updated_at ? { updated_at: saved.updated_at } : {}),
    ...(saved?.updated_by ? { updated_by: saved.updated_by } : {}),
  };
}

function validateSettingsInput(body: Record<string, unknown>, actorId: string): ReviewRequestSettings {
  const review_url = validateReviewUrl(String(body.review_url ?? ''));
  const sms_template = String(body.sms_template ?? '').trim();
  const email_subject = String(body.email_subject ?? '').trim();
  const email_template = String(body.email_template ?? '').trim();

  if (!sms_template || sms_template.length > 1000) {
    throw new Error('SMS review request template is required and must be 1,000 characters or fewer.');
  }
  if (!email_subject || email_subject.length > 200 || /[\r\n]/.test(email_subject)) {
    throw new Error('Email subject is required, single-line, and 200 characters or fewer.');
  }
  if (!email_template || email_template.length > 3000) {
    throw new Error('Email review request template is required and must be 3,000 characters or fewer.');
  }

  return {
    review_url,
    sms_template,
    email_subject,
    email_template,
    updated_at: new Date().toISOString(),
    updated_by: actorId,
  };
}

async function inspectChannels(
  ctx: CRMContext,
  location: string,
  deps: ReviewRequestDeps,
): Promise<{ sms: ReviewRequestChannelStatus; email: ReviewRequestChannelStatus }> {
  if (ctx.preview) {
    try {
      const snap = await (deps.previewSnapshot || localSnapshot)(location, ctx);
      const smsReady = ['connected', 'rehearsal', 'simulated'].includes((snap.location.connection || '').toLowerCase()) && !!snap.location.sender;
      return {
        sms: {
          ready: smsReady,
          mode: snap.location.connection || 'rehearsal',
          sender: snap.location.sender || undefined,
          reason: smsReady ? undefined : 'Connect Twilio in Settings to send SMS review requests.',
        },
        email: {
          ready: true,
          mode: 'simulated',
          reason: undefined,
        },
      };
    } catch {
      return {
        sms: { ready: false, reason: 'Preview SMS channel status is unavailable.' },
        email: { ready: true, mode: 'simulated' },
      };
    }
  }

  const readChannel = deps.readChannelStatus || ((c, loc, ch) => messagingRPC(c, loc, ch, 'read') as Promise<MessagingState>);
  const [smsResult, emailResult] = await Promise.allSettled([
    readChannel(ctx, location, 'sms'),
    readChannel(ctx, location, 'email'),
  ]);

  const toStatus = (
    settled: PromiseSettledResult<MessagingState>,
    label: string,
  ): ReviewRequestChannelStatus => {
    if (settled.status !== 'fulfilled' || !settled.value) {
      return { ready: false, reason: `Connect and enable ${label} in Settings before sending ${label} review requests.` };
    }
    const st = settled.value;
    const active = ['test', 'live'].includes(st.mode) && st.connection_current && (!st.expires_at || Date.parse(st.expires_at) > Date.now());
    return {
      ready: active,
      mode: st.mode,
      sender: st.sender,
      reason: active ? undefined : `${label} messaging is currently ${st.mode || 'off'}. Enable it in Settings first.`,
    };
  };

  return {
    sms: toStatus(smsResult, 'Twilio SMS'),
    email: toStatus(emailResult, 'Gmail'),
  };
}

export function reviewRequestsHandlers(
  resolve: (request: Request) => Promise<CRMContext>,
  deps: ReviewRequestDeps = {},
) {
  const store = deps.store || reviewStore;
  const sendMessage = deps.sendMessage || explicitMessage;

  async function handle(request: Request, write: boolean): Promise<Response> {
    let ctx: CRMContext | undefined;
    let location = '';
    let lease: string | undefined;

    try {
      const url = new URL(request.url);
      if (
        write &&
        (request.headers.get('origin') !== applicationOrigin(request) ||
          !request.headers.get('content-type')?.includes('application/json'))
      ) {
        return Response.json({ error: 'Same-origin JSON required.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
      }

      ctx = await resolve(request);
      location = assertUUID(url.searchParams.get('location_id') || '');
      if (!ctx.locations.some(item => item.id === location)) {
        return Response.json({ error: 'Location not authorized.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
      }

      const canManage = MANAGERS.includes(ctx.role);

      if (!write) {
        const stored = await store(ctx, location, 'read').catch(() => null);
        const doc = stored?.document || {};
        const channels = await inspectChannels(ctx, location, deps);
        const payload: ReviewRequestsResponse = {
          revision: stored?.revision || 0,
          can_manage: canManage,
          settings: normalizeSettings(doc.request_settings),
          requests: Array.isArray(doc.request_log) ? doc.request_log : [],
          channels,
        };
        return Response.json(payload, { headers: { 'Cache-Control': 'no-store' } });
      }

      const raw = await request.text();
      if (raw.length > 20000) {
        return Response.json({ error: 'Request payload is too large.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      }
      let body: Record<string, unknown>;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        return Response.json({ error: 'Invalid JSON request body.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      }

      const action = String(body.action || '');
      if (action === 'save_settings') {
        if (!canManage) {
          return Response.json(
            { error: 'Facility manager permission is required to update review link and templates.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const nextSettings = validateSettingsInput(body, ctx.userId);
        lease = randomUUID();
        const locked = await store(ctx, location, 'acquire', lease);
        if (!locked) throw new Error('Reviews storage is busy. Please try again.');
        if (typeof body.revision === 'number' && body.revision !== locked.revision) {
          throw new Error('Review settings changed in another session. Refresh before saving.');
        }
        const nextDoc: ReviewDocument = {
          ...locked.document,
          request_settings: nextSettings,
        };
        const saved = await store(ctx, location, 'save', lease, nextDoc);
        if (!saved) throw new Error('Review settings could not be saved.');
        const channels = await inspectChannels(ctx, location, deps);
        const payload: ReviewRequestsResponse = {
          revision: saved.revision,
          can_manage: canManage,
          settings: normalizeSettings(saved.document.request_settings),
          requests: Array.isArray(saved.document.request_log) ? saved.document.request_log : [],
          channels,
        };
        return Response.json(payload, { headers: { 'Cache-Control': 'no-store' } });
      }

      if (action === 'send_request') {
        if (body.confirm_send !== true) {
          return Response.json(
            { error: 'Explicit staff confirmation is required to send a review request.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const channel = String(body.channel || '') as ReviewRequestChannel;
        if (channel !== 'sms' && channel !== 'email') {
          return Response.json({ error: 'Choose SMS or Email to send a review request.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
        }
        const threadId = assertUUID(String(body.thread_id || ''));
        const text = String(body.text || '').trim();
        const subject = String(body.subject || DEFAULT_REVIEW_REQUEST_SETTINGS.email_subject).trim();
        const contactName = String(body.contact_name || 'Contact').trim().slice(0, 120) || 'Contact';
        let destination = String(body.destination || '').trim().slice(0, 254);
        const key = body.key ? assertUUID(String(body.key)) : randomUUID();

        if (!text || text.length > (channel === 'sms' ? 1600 : 4000)) {
          return Response.json(
            { error: channel === 'sms' ? 'SMS review request must be between 1 and 1,600 characters.' : 'Email review request must be between 1 and 4,000 characters.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        if (channel === 'email' && (!subject || subject.length > 200 || /[\r\n]/.test(subject))) {
          return Response.json(
            { error: 'Email subject must be single-line and 200 characters or fewer.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }

        const existingStored = await store(ctx, location, 'read').catch(() => null);
        const currentSettings = normalizeSettings(existingStored?.document?.request_settings);
        const reviewUrl = String(body.review_url || currentSettings.review_url || '').trim();

        let sendStatus = 'accepted';
        if (ctx.preview) {
          const snap = await (deps.previewSnapshot || localSnapshot)(location, ctx);
          const thread = snap.threads.find(t => t.id === threadId);
          if (!thread) {
            return Response.json({ error: 'Selected conversation was not found for this location.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
          }
          if (thread.hold === 'STOP') {
            return Response.json({ error: 'Contact is on DND (replied STOP). Review request was not sent.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
          }
          if (channel === 'sms') {
            destination = destination || thread.phone || '';
            await (deps.previewExecute || ((loc, cmd, c) => localExecute(loc, cmd as never, c)))(
              location,
              { kind: 'send', key, thread_id: threadId, revision: thread.revision, text },
              ctx,
            );
            sendStatus = 'queued';
          } else {
            if (!destination) {
              return Response.json({ error: 'Email address is required to send an email review request.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
            }
            sendStatus = 'simulated';
          }
        } else {
          const readChannel = deps.readChannelStatus || ((c, loc, ch, tId) =>
            messagingRPC(c, loc, ch, 'read', tId ? { thread_id: tId } : {}) as Promise<MessagingState & { conversation?: { revision?: number; email?: string; hold?: string | null } }>);
          const threadState = await readChannel(ctx, location, channel, threadId);
          if (threadState.conversation?.hold === 'STOP') {
            return Response.json({ error: 'Contact is on DND (replied STOP). Review request was not sent.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
          }
          const threadRevision =
            typeof body.thread_revision === 'number'
              ? body.thread_revision
              : threadState.conversation?.revision;
          if (channel === 'email' && !destination && threadState.conversation?.email) {
            destination = threadState.conversation.email;
          }
          const sent = await sendMessage(
            ctx,
            location,
            channel,
            {
              confirm_send: true,
              key,
              thread_id: threadId,
              thread_revision: threadRevision,
              text,
              ...(channel === 'email' ? { subject } : {}),
            },
            request,
          );
          sendStatus = sent.status || 'accepted';
        }

        const record: ReviewRequestRecord = {
          id: key,
          thread_id: threadId,
          contact_name: contactName,
          destination,
          channel,
          status: sendStatus,
          sent_at: new Date().toISOString(),
          actor_id: ctx.userId,
          review_url: reviewUrl,
          message_preview: text.slice(0, 160),
        };

        lease = randomUUID();
        const locked = await store(ctx, location, 'acquire', lease);
        if (!locked) throw new Error('Review request was sent, but history storage was busy.');
        const priorLog = Array.isArray(locked.document.request_log) ? locked.document.request_log : [];
        const deduped = [record, ...priorLog.filter(item => item.id !== record.id)].slice(0, MAX_REQUEST_LOG);
        const saved = await store(ctx, location, 'save', lease, {
          ...locked.document,
          request_log: deduped,
        });
        const channels = await inspectChannels(ctx, location, deps);
        const payload: ReviewRequestsResponse = {
          revision: saved?.revision ?? locked.revision,
          can_manage: canManage,
          settings: normalizeSettings((saved?.document || locked.document).request_settings),
          requests: deduped,
          channels,
          record,
        };
        return Response.json(payload, { headers: { 'Cache-Control': 'no-store' } });
      }

      return Response.json({ error: 'Unsupported review request action.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    } catch (failure) {
      const rawMessage = failure instanceof Error ? failure.message : 'Review request action failed.';
      const safe = !/psql|SQL|cipher|token|postgres|supabase/i.test(rawMessage)
        ? rawMessage.slice(0, 400)
        : 'Review request could not be completed. Refresh and try again.';
      const status = /sign-in|not authorized|permission/i.test(safe) ? 403 : 409;
      return Response.json({ error: safe }, { status, headers: { 'Cache-Control': 'no-store' } });
    } finally {
      if (lease && ctx) {
        await store(ctx, location, 'release', lease).catch(() => {});
      }
    }
  }

  return {
    GET: (request: Request) => handle(request, false),
    POST: (request: Request) => handle(request, true),
  };
}
