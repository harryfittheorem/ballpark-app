import { useId, type ReactNode } from "react";

/**
 * CSS-only tooltip shown on hover and keyboard focus. The trigger must be
 * focusable (button, link) so keyboard users can reach it.
 */
export function Tooltip({ content, side = "top", children, className = "" }: { content: ReactNode; side?: "top" | "bottom"; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <span className={`ui-tooltip ${side === "bottom" ? "ui-tooltip--bottom" : ""} ${className}`.replace(/\s+/g, " ").trim()} aria-describedby={id}>
      {children}
      <span role="tooltip" id={id} className="ui-tooltip-bubble">{content}</span>
    </span>
  );
}
