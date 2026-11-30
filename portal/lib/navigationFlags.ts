/** Server-owned rollout switch. Unset, empty or any value other than "true" keeps the established sidebars. */
export function groupedNavigationEnabled(value = process.env.PORTAL_GROUPED_NAVIGATION_ENABLED): boolean {
  return value === 'true';
}
