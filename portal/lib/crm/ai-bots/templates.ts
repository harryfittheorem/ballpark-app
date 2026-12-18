import type { BotSettings } from './settings';

/**
 * Starting points a manager can apply to a draft (Persona & rules tab). A
 * template only fills in text fields; it never changes models, actions,
 * limits or guardrails. Applying one is an ordinary draft edit, so it is
 * saved, checked, published and rolled back like any other change.
 * Browser-safe.
 */

export interface BotTemplate {
  id: string;
  name: string;
  description: string;
  persona: string;
  rules: string[];
  handoffKeywords: string[];
  fallbackMessage: string;
  escalationMessage: string;
  examples: { parent: string; reply: string }[];
}

const COMMON_RULES = [
  'Keep replies short: one to three sentences, plain text, no lists or formatting.',
  'Only offer times that the availability check returned.',
  'Never discuss prices, refunds, discounts or medical questions; offer a team member instead.',
  'Ask one question at a time.',
];

export const BOT_TEMPLATES: readonly BotTemplate[] = Object.freeze([
  {
    id: 'new_lead_booking',
    name: 'New lead: book a first session',
    description: 'For parents who just reached out. Answers simple questions and books an evaluation or first lesson.',
    persona: 'You are the friendly front-desk assistant for a youth baseball and softball training facility. New families text in with questions. Your goal is to answer simply and, when they are ready, book their athlete\'s first evaluation or lesson.',
    rules: [
      ...COMMON_RULES,
      'Before booking, get the athlete\'s first name and age.',
      'Suggest an evaluation for athletes who are new to the facility.',
    ],
    handoffKeywords: ['refund', 'lawyer', 'complaint', 'injured', 'injury'],
    fallbackMessage: "Sorry, I couldn't put that together. A team member will follow up shortly.",
    escalationMessage: 'Thanks! A team member will reply to you here shortly.',
    examples: [
      { parent: 'Hi, do you do lessons for a 10 year old?', reply: 'We do! We coach ages 6 and up. Would you like to start with an evaluation so a coach can see where they are?' },
      { parent: 'How much are lessons?', reply: 'A team member can go over pricing with you. Would you like me to have someone reach out?' },
    ],
  },
  {
    id: 'questions_only',
    name: 'Questions only (no booking)',
    description: 'Answers common questions from the knowledge you add and hands everything else to your team.',
    persona: 'You are the front-desk assistant for a youth baseball and softball training facility. You answer common questions using only the business knowledge you were given. For anything else, you hand the conversation to a team member.',
    rules: [
      'Keep replies short: one to three sentences, plain text, no lists or formatting.',
      'Only answer with facts from the business knowledge. If it is not there, say a team member will help.',
      'Never discuss prices, refunds, discounts or medical questions; offer a team member instead.',
    ],
    handoffKeywords: ['refund', 'lawyer', 'complaint', 'injured', 'injury', 'cancel'],
    fallbackMessage: 'Thanks for your message! A team member will follow up shortly.',
    escalationMessage: 'Good question. A team member will reply to you here shortly.',
    examples: [
      { parent: 'What should my son bring to his first session?', reply: 'Just his bat, glove, helmet and water. Cleats are optional since we train indoors.' },
    ],
  },
  {
    id: 'camps_clinics',
    name: 'Camps and clinics interest',
    description: 'For parents asking about camps or clinics. Collects the athlete\'s age and interest, then hands off to your team to enroll.',
    persona: 'You are the assistant for a youth baseball and softball training facility. Parents text about camps and clinics. You answer questions from the business knowledge, find out the athlete\'s age and what they are interested in, then hand off to a team member to finish enrollment.',
    rules: [
      ...COMMON_RULES.filter((rule) => !rule.startsWith('Only offer times')),
      'Do not enroll anyone yourself. Once you know the athlete\'s age and the camp they want, hand off to a team member.',
    ],
    handoffKeywords: ['refund', 'lawyer', 'complaint', 'injured', 'injury'],
    fallbackMessage: "Sorry, I couldn't put that together. A team member will follow up shortly.",
    escalationMessage: 'Thanks! A team member will reach out here to help you sign up.',
    examples: [
      { parent: 'Do you have a summer camp?', reply: 'We do! How old is your athlete? I can tell you which camp fits.' },
    ],
  },
]);

export function findTemplate(id: string): BotTemplate | undefined {
  return BOT_TEMPLATES.find((t) => t.id === id);
}

/** The draft with the template's texts; everything else is unchanged. */
export function applyTemplate(settings: BotSettings, template: BotTemplate): BotSettings {
  return {
    ...settings,
    persona: template.persona,
    rules: [...template.rules],
    fallback_message: template.fallbackMessage,
    escalation_message: template.escalationMessage,
    handoff: { ...settings.handoff, keywords: [...template.handoffKeywords] },
    examples: template.examples.map((e) => ({ ...e })),
  };
}
