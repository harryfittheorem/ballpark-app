import type { GateReason, GateResult } from './contact-gate';
import { isOptOutMessage } from './opt-out';
import { containsKeyword } from './text-match';
import { isQuietTime, quietHoursEnd, type QuietHours } from './quiet-hours';
import type { BotSettings } from './settings';

/**
 * Deterministic safety checks. They run outside the model, on every path:
 * before any model call (preCheck) and immediately before every send
 * (finalCheck), including held, retried and released messages.
 */

export type Channel = 'test' | 'sms';
export type BotStatus = 'draft' | 'active' | 'paused' | 'archived';
export type ConversationState = 'active' | 'handoff' | 'closed';

/** The test chat may exercise drafts; a real channel needs a live bot. */
export function botCanRespond(status: BotStatus, channel: Channel): boolean {
  return channel === 'test' ? status === 'draft' || status === 'active' : status === 'active';
}

export function quietHoursFor(settings: BotSettings, locationTimezone: string): QuietHours {
  return { ...settings.quiet_hours, timezone: settings.quiet_hours.timezone ?? locationTimezone };
}


export interface PreCheckInput {
  text: string;
  settings: BotSettings;
  channel: Channel;
  botStatus: BotStatus;
  conversationState: ConversationState;
  handoffUntil: Date | null;
  suppressed: boolean;
  /** Who the bot may talk to (contact-gate.ts): Enabled, not on DND, not stopped by a booking. */
  contact: GateResult;
  newerInbound: boolean;
  recentInboundCount: number;
  botReplyCount: number;
  timezone: string;
  now: Date;
}

export type ContactDropReason = `contact_${GateReason}`;

export type PreCheck =
  | { action: 'proceed'; resumeFromHandoff: boolean }
  | { action: 'opt_out' }
  | { action: 'drop'; reason: 'suppressed' | ContactDropReason | 'bot_unavailable' | 'conversation_closed' | 'with_staff' | 'superseded' | 'rate_limited' }
  | { action: 'defer'; reason: 'quiet_hours'; until: Date }
  | { action: 'handoff'; reason: 'handoff_keyword' | 'reply_limit' };

export function preCheck(input: PreCheckInput): PreCheck {
  // Opt-out first, whatever else is true: it must always be recorded.
  if (isOptOutMessage(input.text, input.settings.opt_out.extra_keywords)) return { action: 'opt_out' };
  if (input.suppressed) return { action: 'drop', reason: 'suppressed' };
  if (!input.contact.allowed) return { action: 'drop', reason: `contact_${input.contact.reason}` };
  if (!botCanRespond(input.botStatus, input.channel)) return { action: 'drop', reason: 'bot_unavailable' };
  if (input.conversationState === 'closed') return { action: 'drop', reason: 'conversation_closed' };
  let resumeFromHandoff = false;
  if (input.conversationState === 'handoff') {
    if (!input.handoffUntil || input.handoffUntil.getTime() > input.now.getTime()) return { action: 'drop', reason: 'with_staff' };
    resumeFromHandoff = true;
  }
  if (input.newerInbound) return { action: 'drop', reason: 'superseded' };
  if (input.recentInboundCount > input.settings.limits.max_inbound_per_window) return { action: 'drop', reason: 'rate_limited' };
  const until = quietHoursEnd(input.now, quietHoursFor(input.settings, input.timezone));
  if (until) return { action: 'defer', reason: 'quiet_hours', until };
  if (input.settings.handoff.keywords.some((keyword) => containsKeyword(input.text, keyword))) return { action: 'handoff', reason: 'handoff_keyword' };
  if (input.botReplyCount >= input.settings.limits.max_bot_replies_per_conversation) return { action: 'handoff', reason: 'reply_limit' };
  return { action: 'proceed', resumeFromHandoff };
}

export type DeliveryKind = 'reply' | 'fallback' | 'handoff_notice';

export interface FinalCheckInput {
  kind: DeliveryKind;
  settings: BotSettings;
  channel: Channel;
  botStatus: BotStatus;
  conversationState: ConversationState;
  suppressed: boolean;
  /** Re-read just before sending: Disable, DND or a booking mid-turn stops every message, the hand-off notice too. */
  contact: GateResult;
  newerInbound: boolean;
  timezone: string;
  now: Date;
}

export type FinalCheck =
  | { action: 'send' }
  | { action: 'hold'; until: Date }
  | { action: 'drop'; reason: 'suppressed' | ContactDropReason | 'bot_unavailable' | 'conversation_closed' | 'with_staff' | 'superseded' };

export function finalCheck(input: FinalCheckInput): FinalCheck {
  if (input.suppressed) return { action: 'drop', reason: 'suppressed' };
  if (!input.contact.allowed) return { action: 'drop', reason: `contact_${input.contact.reason}` };
  if (input.conversationState === 'closed') return { action: 'drop', reason: 'conversation_closed' };
  if (input.kind === 'handoff_notice') {
    // The notice tells the customer a person is coming; it is sent even if the
    // bot was paused meanwhile, but never to an opted-out contact or in quiet hours.
  } else {
    if (!botCanRespond(input.botStatus, input.channel)) return { action: 'drop', reason: 'bot_unavailable' };
    if (input.conversationState === 'handoff') return { action: 'drop', reason: 'with_staff' };
    if (input.newerInbound) return { action: 'drop', reason: 'superseded' };
  }
  const quiet = quietHoursFor(input.settings, input.timezone);
  if (isQuietTime(input.now, quiet)) {
    const until = quietHoursEnd(input.now, quiet);
    if (until) return { action: 'hold', until };
  }
  return { action: 'send' };
}
