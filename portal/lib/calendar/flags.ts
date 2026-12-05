/** Default on. Set CALENDAR_HUB_ENABLED=false to restore the previous nav and routes without a code change. */
export function calendarHubEnabled(value = process.env.CALENDAR_HUB_ENABLED): boolean {
  return value !== 'false';
}
