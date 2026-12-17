import type { BotSettings, RoutingSettings } from './settings';
import { containsKeyword } from './text-match';

/**
 * Rules router: picks the main or the stronger model for one turn.
 * Deterministic and outside the model; no extra AI call. Browser-safe (the
 * UI uses the labels).
 *
 * Signals that switch to the stronger model:
 *   upset         upset or angry wording, or shouting in capitals
 *   sensitive     refund, complaint, legal, injury and similar topics
 *   multi_step    two or more kinds of request detail in one message
 *                 (several days, several times, several questions, more
 *                 than one child, "also"/"reschedule"...)
 *   keyword       a word or phrase the manager added
 *   no_progress   many turns in a row with no successful action
 *   tool_failure  an action failed in the previous turn
 *   output_check  the previous reply was rejected by the output check
 * Message length alone is never a signal.
 *
 * Stickiness is per conversation: once switched, later turns stay on the
 * stronger model; optionally they go back after N calm turns.
 */

export type TextSignal = 'upset' | 'sensitive' | 'multi_step' | 'keyword';
export type RouteSignal = TextSignal | 'no_progress' | 'tool_failure' | 'output_check';

export interface RouteState {
  /** Set while the conversation is on the stronger model. */
  stickyModel: string | null;
  stickyReason: string | null;
  /** Turns on the stronger model since the last signal. */
  calmTurns: number;
  /** Turns in a row without a successful action. */
  turnsSinceProgress: number;
}

export const INITIAL_ROUTE_STATE: Readonly<RouteState> = Object.freeze({ stickyModel: null, stickyReason: null, calmTurns: 0, turnsSinceProgress: 0 });

export interface RouteDecision {
  model: string;
  /** Logged on every call (crm_ai_usage.route_reason, crm_ai_route_decisions.reason). */
  reason: string;
  signals: RouteSignal[];
  sticky: boolean;
  /** Conversation state after this decision. */
  next: RouteState;
}

const UPSET = /\b(angry|furious|livid|mad at|upset|frustrat\w*|annoy\w*|irritat\w*|ridiculous|unacceptable|outrageous|terrible|horrible|awful|worst|disappoint\w*|fed up|sick of|tired of|not happy|unhappy|so rude|rude|waste of|scam|ripped off|wtf|pissed)\b/iu;
const SENSITIVE = /\b(refunds?|refunded|money back|charge ?backs?|charged twice|double charged|overcharged|disputes?|complain\w*|lawyers?|attorneys?|legal|lawsuits?|sue|suing|court|injur\w*|hurt|concussion|hospital|police|harass\w*|abus\w*|discriminat\w*|better business bureau|bbb|cancel (my|our|the) (membership|account|subscription|contract))\b/iu;
const WEEKDAYS = /\b(mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)?s?\b/giu;
const TIMES = /\b(\d{1,2}(:\d{2})?\s?(am|pm)|noon|morning|afternoon|evening|tonight)\b/giu;
const SIBLINGS = /\b((both|two|2|three|3|all) (of )?(my |our )?(kids|boys|girls|sons|daughters|children|athletes|players))\b|\b(my|our) (son|daughter|boy|girl)\b[\s\S]*\b(and|plus) (my|our|his|her) (son|daughter|brother|sister|boy|girl)\b/iu;
const CONNECTIVES = /\b(and also|also|as well as|and then|after that|plus|another one|reschedule|move (it|him|her|them|my|our)|switch (to|it)|instead of|every week|weekly|recurring|each week)\b/iu;

function shouting(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (letters.length < 10) return false;
  const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
  return upper / letters.length >= 0.8;
}

function distinctMatches(text: string, pattern: RegExp): number {
  return new Set([...text.matchAll(pattern)].map((m) => m[1]?.toLowerCase().slice(0, 3) ?? m[0].toLowerCase())).size;
}

/** How many kinds of request detail a message has (multi_step at 2 or more). */
export function requestComplexity(text: string): number {
  let score = 0;
  if (distinctMatches(text, WEEKDAYS) >= 2) score += 1;
  if (distinctMatches(text, TIMES) >= 2) score += 1;
  if ((text.match(/\?/g) ?? []).length >= 2) score += 1;
  if (SIBLINGS.test(text)) score += 1;
  if (CONNECTIVES.test(text)) score += 1;
  return score;
}

/** Signals found in one inbound message, in a fixed order. */
export function detectSignals(text: string, routing: RoutingSettings): TextSignal[] {
  const found: TextSignal[] = [];
  if (routing.signals.upset && (UPSET.test(text) || shouting(text))) found.push('upset');
  if (routing.signals.sensitive && SENSITIVE.test(text)) found.push('sensitive');
  if (routing.signals.multi_step && requestComplexity(text) >= 2) found.push('multi_step');
  if (routing.keywords.some((keyword) => containsKeyword(text, keyword))) found.push('keyword');
  return found;
}

const signalReason = (signals: readonly RouteSignal[]) => `signal:${signals.join('+')}`.slice(0, 120);

/** The model for this turn, why, and the conversation's next routing state. */
export function routeTurn(input: { settings: BotSettings; text: string; state: RouteState }): RouteDecision {
  const { settings, state } = input;
  const routing = settings.routing;
  const main = settings.default_model;
  const strong = settings.escalation_model;

  if (routing.mode === 'off') {
    return { model: main, reason: 'router_off', signals: [], sticky: false, next: { ...state, stickyModel: null, stickyReason: null, calmTurns: 0 } };
  }

  const signals: RouteSignal[] = detectSignals(input.text, routing);
  if (routing.signals.no_progress && state.turnsSinceProgress >= routing.no_progress_turns) signals.push('no_progress');

  if (signals.length) {
    const reason = signalReason(signals);
    return { model: strong, reason, signals, sticky: false, next: { ...state, stickyModel: strong, stickyReason: reason, calmTurns: 0 } };
  }
  if (state.stickyModel) {
    const reset = routing.sticky_reset_turns;
    if (reset !== null && state.calmTurns >= reset) {
      return { model: main, reason: 'sticky_reset', signals: [], sticky: false, next: { ...state, stickyModel: null, stickyReason: null, calmTurns: 0 } };
    }
    // The stronger model of the current settings, even if the conversation
    // switched under an older one.
    return {
      model: strong, reason: `sticky:${state.stickyReason ?? 'signal'}`.slice(0, 160), signals: [], sticky: true,
      next: { ...state, stickyModel: strong, calmTurns: state.calmTurns + 1 },
    };
  }
  return { model: main, reason: 'default_model', signals: [], sticky: false, next: { ...state } };
}

export interface TurnOutcome {
  /** A tool call failed during the turn. */
  toolFailed: boolean;
  /** The reply was rejected by the output check. */
  outputRejected: boolean;
  /** A tool call (other than handing over) succeeded. */
  progress: boolean;
  /** The parent asked a question and the bot replied normally. */
  answered?: boolean;
  /** The bot has at least one action besides handing over. */
  actionsEnabled?: boolean;
}

/**
 * answered / no_actions: the turn does not count toward "no progress" (the
 * counter is left as it was).
 */
export type OutcomeLabel = 'tool_failure' | 'output_check' | 'progress' | 'answered' | 'no_actions' | 'no_progress';

const QUESTION_START = /^\s*(who|what|when|where|why|how|which|whose|do|does|did|can|could|is|are|was|were|will|would|should|may|might|have|has)\b/i;

/** A question: it has a question mark or starts with a question word. */
export function isQuestion(text: string): boolean {
  return text.includes('?') || QUESTION_START.test(text);
}

/**
 * State after a turn. A failed action or a rejected reply switches the NEXT
 * turns to the stronger model: the current turn is never re-run, so no action
 * can be repeated.
 */
export function afterTurn(settings: BotSettings, state: RouteState, outcome: TurnOutcome): { label: OutcomeLabel; next: RouteState } {
  const failed = outcome.toolFailed || outcome.outputRejected;
  const notCounted = !failed && !outcome.progress && (outcome.answered === true || outcome.actionsEnabled === false);
  const turnsSinceProgress = outcome.progress ? 0 : notCounted ? state.turnsSinceProgress : state.turnsSinceProgress + 1;
  const routing = settings.routing;
  const failure: RouteSignal | null = outcome.toolFailed && routing.signals.tool_failure ? 'tool_failure'
    : outcome.outputRejected && routing.signals.output_check ? 'output_check' : null;
  if (routing.mode === 'rules' && failure) {
    const reason = signalReason([failure]);
    return { label: failure, next: { stickyModel: settings.escalation_model, stickyReason: reason, calmTurns: 0, turnsSinceProgress } };
  }
  const label: OutcomeLabel = outcome.toolFailed ? 'tool_failure' : outcome.outputRejected ? 'output_check' : outcome.progress ? 'progress'
    : outcome.answered ? 'answered' : outcome.actionsEnabled === false ? 'no_actions' : 'no_progress';
  return { label, next: { ...state, turnsSinceProgress } };
}

export const SIGNAL_LABELS: Readonly<Record<RouteSignal, string>> = Object.freeze({
  upset: 'the parent seems upset',
  sensitive: 'refund, complaint, legal or injury topic',
  multi_step: 'a request with several parts',
  keyword: 'one of your switch words',
  no_progress: 'several turns without progress',
  tool_failure: 'an action failed',
  output_check: 'a reply failed the output check',
});

/** Plain-language label for a route reason, for staff. */
export function routeReasonLabel(reason: string | null | undefined): string {
  if (!reason || reason === 'default_model') return 'Main model';
  if (reason === 'router_off') return 'Main model (smart switching off)';
  if (reason === 'sticky_reset') return 'Back to the main model after calm messages';
  const sticky = reason.startsWith('sticky:');
  const core = sticky ? reason.slice('sticky:'.length) : reason;
  const names = core.startsWith('signal:') ? core.slice('signal:'.length).split('+') : [];
  const why = names.map((n) => SIGNAL_LABELS[n as RouteSignal] ?? n).join(', ');
  if (sticky) return why ? `Stronger model (still, since ${why})` : 'Stronger model (still)';
  return why ? `Stronger model: ${why}` : reason;
}
