/**
 * Plain-language versions of workflow save errors raised by the database.
 * The raw text names internal branch ids ("Branch target yes must name a step"),
 * which tells a staff member nothing about what to fix.
 */
const BRANCH_LABELS: Record<string, string> = {
  yes: "Replied",
  no: "Timed out",
  unknown: "Unknown reply",
};

export function friendlyWorkflowError(raw: string): string {
  const match = /Branch target (\S+) must name a step/i.exec(raw);
  if (match) {
    const label = BRANCH_LABELS[match[1].toLowerCase()];
    const which = label ? `The "${label}" branch` : "A branch";
    return `${which} has no action yet. Add at least one action to every branch of each Condition or Reply-or-timeout step (or remove that step), then save again.`;
  }
  if (/Step next target must name a step/i.test(raw)) {
    return "A step points to an action that no longer exists. Open the step before it and re-add the next action, then save again.";
  }
  return raw;
}
