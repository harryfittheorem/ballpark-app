import type { ReactNode } from "react";
import type { CalendarErrors } from "../../lib/crm/calendar-form";

type Props = { label: string; field: string; errors?: CalendarErrors; full?: boolean; children: ReactNode; hint?: string };
export function CalendarField({ label, field, errors = {}, full, children, hint }: Props) {
  return <div className={`ccp-field ${full ? "full" : ""}`}>
    <label className="ccp-label" htmlFor={`ccp-${field}`}>{label}</label>{children}
    {(errors[field] || hint) && <small className={`ccp-hint ${errors[field] ? "error" : ""}`} id={`ccp-error-${field}`}>{errors[field] || hint}</small>}
  </div>;
}
export const hoursSummary = (windows: { start: string; end: string }[]) => windows.map(w => `${w.start}–${w.end}`).join(", ") || "Closed";
