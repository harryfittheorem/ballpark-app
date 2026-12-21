import { createHash } from 'node:crypto';
import { renderEmailLayout, type EmailTheme } from '../../emailTheme';
import type { SmsRpc } from './channels/sms-twilio';

/**
 * Spend alert emails (Phase 6). The worker claims alerts from the outbox on
 * crm_ai_spend_alerts (crm_ai_claim_spend_alert_emails), emails each
 * recipient (account owners; for a bot's limit also the admins of its
 * location) and records the result. One email per recipient, each with a
 * Resend idempotency key, so a retried alert never emails anyone twice within
 * Resend's idempotency window. An alert is tried at most three times.
 *
 * The emails name the bot, location, limit and amounts only: never a
 * contact, message or phone number.
 */

export interface ClaimedAlert {
  id: string;
  kind: 'warning' | 'over_cap' | 'blocked';
  scope: 'tenant' | 'bot';
  period: 'day' | 'month';
  limit_usd: number;
  spent_usd: number;
  on_cap: 'pause_handoff' | 'alert_only';
  bot_name: string | null;
  location_name: string | null;
  recipients: string[];
}

export interface AlertEmail { to: string; subject: string; text: string; html: string; idempotencyKey: string }
export type SendAlertEmail = (email: AlertEmail) => Promise<{ ok: boolean }>;

export interface AlertEmailDeps {
  rpc: SmsRpc;
  send: SendAlertEmail;
  branding?: { theme?: EmailTheme | null; businessName?: string | null; logoUrl?: string | null };
  log?: (event: { scope: 'ai-bots-alert-email'; alertId: string; outcome: string }) => void;
}

const money = (n: number) => `$${Number(n).toFixed(2)}`;

function parseAlert(raw: unknown): ClaimedAlert | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !['warning', 'over_cap', 'blocked'].includes(String(r.kind))) return null;
  if (!['tenant', 'bot'].includes(String(r.scope)) || !['day', 'month'].includes(String(r.period))) return null;
  return {
    id: r.id, kind: r.kind as ClaimedAlert['kind'], scope: r.scope as ClaimedAlert['scope'], period: r.period as ClaimedAlert['period'],
    limit_usd: Number(r.limit_usd), spent_usd: Number(r.spent_usd),
    on_cap: r.on_cap === 'alert_only' ? 'alert_only' : 'pause_handoff',
    bot_name: typeof r.bot_name === 'string' ? r.bot_name : null,
    location_name: typeof r.location_name === 'string' ? r.location_name : null,
    recipients: Array.isArray(r.recipients) ? r.recipients.filter((e): e is string => typeof e === 'string' && /^[^\s@]+@[^\s@]+$/.test(e)) : [],
  };
}

/** Subject and body for one alert. */
export function alertEmailContent(
  alert: ClaimedAlert,
  branding?: { theme?: EmailTheme | null; businessName?: string | null; logoUrl?: string | null },
): { subject: string; text: string; html: string } {
  const period = alert.period === 'day' ? 'daily' : 'monthly';
  const whose = alert.scope === 'bot'
    ? `The AI bot "${alert.bot_name ?? 'AI bot'}"${alert.location_name ? ` at ${alert.location_name}` : ''}`
    : 'Your account\'s AI bots';
  const amounts = `${money(alert.spent_usd)} of the ${period} limit of ${money(alert.limit_usd)}`;
  let subject: string;
  let what: string;
  let tone: 'warning' | 'danger' | 'info' = 'warning';
  if (alert.kind === 'warning') {
    subject = `AI bot spending: ${alert.scope === 'bot' ? alert.bot_name ?? 'a bot' : 'your account'} is near its ${period} limit`;
    what = `${whose} has used ${amounts}. Nothing has changed yet.`;
    tone = 'warning';
  } else if (alert.kind === 'blocked' || alert.on_cap === 'pause_handoff') {
    subject = `AI bot paused: ${period} spending limit reached`;
    what = `${whose} reached ${amounts}. The bot has stopped replying and conversations went to your team. It starts again when the ${alert.period === 'day' ? 'day' : 'month'} resets, or sooner if you raise the limit.`;
    tone = 'danger';
  } else {
    subject = `AI bot spending: over the ${period} limit (alert only)`;
    what = `${whose} is at ${amounts}. This limit is set to alert only, so the bot keeps replying.`;
    tone = 'warning';
  }
  const where = 'You can change limits in the portal: Settings > Automations > AI Bots, then the bot\'s Usage tab.';
  const text = `${what}\n\n${where}\n`;
  const html = renderEmailLayout({
    theme: branding?.theme,
    businessName: branding?.businessName?.trim() || 'AI Bots',
    logoUrl: branding?.logoUrl,
    locationName: alert.location_name,
    eyebrow: 'AI Bot Spending Alert',
    heading: subject,
    callout: {
      title: alert.kind === 'warning' ? 'Approaching Limit' : 'Limit Reached',
      text: what,
      tone,
    },
    details: [
      { label: 'Scope', value: alert.scope === 'bot' ? (alert.bot_name ?? 'AI bot') : 'Account-wide' },
      { label: 'Period', value: period === 'daily' ? 'Daily' : 'Monthly' },
      { label: 'Spent', value: money(alert.spent_usd), emphasize: true, tone },
      { label: 'Limit', value: money(alert.limit_usd) },
    ],
    paragraphs: [where],
  });
  return { subject, text, html };
}

/** Same recipient, same alert: same key, so Resend sends it once. */
export function alertIdempotencyKey(alertId: string, recipient: string): string {
  return `ai-spend-alert/${alertId}/${createHash('sha256').update(recipient.toLowerCase()).digest('hex').slice(0, 24)}`;
}

export async function sendSpendAlertEmails(deps: AlertEmailDeps, limit = 10): Promise<{ sent: number; retry: number; skipped: number }> {
  const summary = { sent: 0, retry: 0, skipped: 0 };
  const claimed = await deps.rpc('crm_ai_claim_spend_alert_emails', { p_limit: limit, p_lease_seconds: 300 });
  if (claimed.error || !Array.isArray(claimed.data)) return summary;
  for (const raw of claimed.data) {
    const alert = parseAlert(raw);
    const id = raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string' ? (raw as { id: string }).id : null;
    if (!id) continue;
    let result: 'sent' | 'retry' | 'skipped';
    if (!alert || alert.recipients.length === 0) {
      result = 'skipped';
    } else {
      const content = alertEmailContent(alert, deps.branding);
      let allOk = true;
      for (const to of alert.recipients) {
        try {
          const sent = await deps.send({ to, ...content, idempotencyKey: alertIdempotencyKey(alert.id, to) });
          if (!sent.ok) allOk = false;
        } catch {
          allOk = false;
        }
      }
      result = allOk ? 'sent' : 'retry';
    }
    const done = await deps.rpc('crm_ai_finish_spend_alert_email', { p_alert: id, p_result: result });
    // Left "sending": the lease runs out and it is claimed again (Resend drops the repeats).
    deps.log?.({ scope: 'ai-bots-alert-email', alertId: id, outcome: done.error ? `${result}_unrecorded` : result });
    summary[result] += 1;
  }
  return summary;
}
