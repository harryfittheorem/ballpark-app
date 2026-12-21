export const CALL_SHEET_HELP =
  "We'll call your phone first, then connect you to the contact.";

export function formatCallingHelp(message: string): string {
  const trimmed = message.trim();
  if (!trimmed) return 'Calling is not ready for this contact.';
  const lower = trimmed.toLowerCase();

  if (
    lower.includes('dnd') ||
    lower.includes('blocked for this contact') ||
    lower.includes('valid destination phone') ||
    lower.includes('paused') ||
    lower.includes('unavailable') ||
    lower.includes('not approved') ||
    lower.includes('not enabled for your staff account')
  ) {
    return trimmed;
  }

  if (
    lower.includes('callback phone') ||
    lower.includes('handset') ||
    lower.includes('staff phone') ||
    lower.includes('your phone')
  ) {
    if (lower.includes('staff profile') || lower.includes('calling settings')) {
      return trimmed;
    }
    return `${trimmed} Add your callback phone in front-desk calling settings, then try again.`;
  }

  if (lower.includes('not connected') || lower.includes('twilio')) {
    if (lower.includes('twilio') && lower.includes('setup')) {
      return trimmed;
    }
    return `${trimmed} Check Twilio and the location calling setup on the front desk.`;
  }

  return trimmed;
}
