/** Plain words for what a tool does, so copy never needs the tool's name. */
export type Area = 'booking' | 'payment' | 'message' | 'other';
export interface ToolWords { action: string; noun: string; record: string; area: Area; nothing: string }

const NOTHING: Record<string, string> = {
  booking: 'Nothing was booked.', payment: 'Nothing was charged.', refund: 'No money was refunded.', message: 'Nothing was sent.', other: 'Nothing was changed.',
};
const w = (action: string, noun: string, record: string, area: Area = 'other', nothing = NOTHING[area]): ToolWords => ({ action, noun, record, area, nothing });

const WORDS: Record<string, ToolWords> = {
  create_booking: w('book a session', 'the booking', 'the calendar', 'booking'),
  cancel_booking: w('cancel the booking', 'the cancellation', 'the calendar', 'booking', NOTHING.other),
  crm_lead_booking: w('book the assessment', 'the assessment booking', 'the calendar', 'booking'),
  attendance: w('update attendance', 'the attendance change', 'the booking', 'other'),
  checkin_update: w('update the check-in', 'the check-in change', 'the booking', 'other'),
  cage_assign: w('assign the cage', 'the cage change', 'the booking', 'other'),
  pos_checkout_saved_card: w('charge the card', 'the sale', "the family's payments", 'payment'),
  payment_retry: w('retry the payment', 'the payment', "the family's payments", 'payment'),
  membership_activate: w('activate the membership', 'the activation', "the player's membership", 'payment'),
  transaction_refund: w('refund the payment', 'the refund', 'the payment', 'payment', NOTHING.refund),
  payment_refund_partial: w('refund part of the payment', 'the refund', 'the payment', 'payment', NOTHING.refund),
  payment_waive: w('waive the payment', 'the waiver', 'the payment', 'other'),
  scheduled_charge_update: w('change the scheduled payment', 'the scheduled payment change', "the family's payments", 'other'),
  payment_change_billing_date: w('change the billing date', 'the billing date change', "the player's membership", 'other'),
  membership_cancel: w('cancel the membership', 'the cancellation', "the player's membership", 'other'),
  membership_change_price: w('change the membership price', 'the price change', "the player's membership", 'other'),
  membership_plan_change: w('change the membership plan', 'the plan change', 'the membership plan', 'other'),
  pack_update: w('update the session pack', 'the pack change', 'the session pack', 'other'),
  pack_assign: w('add the session pack', 'the pack sale', "the player's packs", 'other'),
  pause_membership: w('pause the membership', 'the pause', "the player's membership", 'other'),
  resume_membership: w('resume the membership', 'the change', "the player's membership", 'other'),
  enrollment_create: w('enroll the player', 'the enrollment', "the family's profile", 'other'),
  enrollment_send_link: w('send the enrollment link', 'the enrollment link', "the family's profile", 'message'),
  crm_send_text: w('send the text', 'the text', 'the conversation', 'message'),
  member_email: w('send the email', 'the email', 'the conversation', 'message'),
  coach_message_send: w('send the message', 'the message', 'the conversation', 'message'),
  coach_reply_parent: w('send the reply', 'the reply', 'the conversation', 'message'),
  crm_bulk_message: w('send the bulk message', 'the bulk message', 'the bulk message list', 'message'),
  followup_bulk_email: w('send the follow-up emails', 'the follow-up emails', 'the follow-up list', 'message'),
  renewal_reminder: w('send the renewal reminder', 'the reminder', "the player's profile", 'message'),
  reengagement_email: w('send the email', 'the email', "the player's profile", 'message'),
  waiver_reminder: w('send the waiver reminder', 'the reminder', "the family's waivers", 'message'),
  crm_test_send: w('send the test message', 'the test message', 'your inbox', 'message'),
  transaction_resend_receipt: w('resend the receipt', 'the receipt', 'the payment', 'message'),
  crm_workflow_publish: w('turn on the workflow', 'the workflow', 'the workflow', 'other'),
  announcement_publish: w('publish the announcement', 'the announcement', 'the announcements list', 'other'),
  announcement_save: w('save the announcement', 'the announcement', 'the announcements list', 'other'),
  announcement_delete: w('delete the announcement', 'the deletion', 'the announcements list', 'other'),
  training_video_change: w('change the training video', 'the video change', 'the training videos', 'other'),
  homework_rules_change: w('change the homework rules', 'the homework rule change', 'the homework rules', 'other'),
  training_playbook_change: w('change the Training Playbook', 'the Playbook change', 'the Training Playbook', 'other'),
  camp_change: w('change the camp', 'the camp change', 'the camp', 'other'),
  crm_command: w('update the CRM', 'the CRM change', 'the CRM record', 'other'),
  crm_action: w('update the CRM', 'the CRM change', 'the CRM record', 'other'),
  crm_messaging_setup: w('change the messaging setup', 'the setup change', 'the messaging settings', 'other'),
  stripe_connect_disconnect: w('disconnect Stripe', 'the disconnect', 'the payment settings', 'other'),
  waiver_publish_version: w('publish the new waiver', 'the new waiver', 'the waivers page', 'other'),
};

/** Words for any tool; new tools fall back to their title. */
export function toolWords(tool: string, args: Record<string, unknown> = {}, title?: string): ToolWords {
  if (tool === 'pack_update' && args.action === 'refund') return w('refund the session pack', 'the refund', 'the session pack', 'payment', NOTHING.refund);
  if (tool === 'scheduled_charge_update' && args.action === 'cancel') return w('cancel the scheduled payment', 'the cancellation', "the family's payments");
  if (Object.hasOwn(WORDS, tool)) return WORDS[tool];
  const words = (title ?? 'make that change').replace(/^\W+/, '');
  return w(words.charAt(0).toLowerCase() + words.slice(1), 'the change', 'the record');
}
