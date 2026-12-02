import type { ReactNode } from "react";

export function EmptyState({ icon, title, children, action, plain = false, className = "" }: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Drop the dashed frame (when already inside a card). */
  plain?: boolean;
  className?: string;
}) {
  return (
    <div className={`ui-empty ${plain ? "ui-empty--plain" : ""} ${className}`.replace(/\s+/g, " ").trim()}>
      {icon ? <div className="ui-empty-icon" aria-hidden="true">{icon}</div> : null}
      <h3 className="ui-empty-title">{title}</h3>
      {children ? <div className="ui-empty-body">{children}</div> : null}
      {action ? <div className="ui-empty-action">{action}</div> : null}
    </div>
  );
}
