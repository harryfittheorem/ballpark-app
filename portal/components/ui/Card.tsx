import type { HTMLAttributes, ReactNode } from "react";

type Padding = "none" | "sm" | "md" | "lg";

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Thin gold light-line across the top edge. */
  accent?: boolean;
  padding?: Padding;
  /** Opaque surface instead of frosted glass (for dense data). */
  solid?: boolean;
  /** Hover lift + edge glow for cards that are clickable as a whole. */
  interactive?: boolean;
  children: ReactNode;
};

export function cardClasses({ accent = false, padding = "md", solid = false, interactive = false, className = "" }: Omit<CardProps, "children"> = {}) {
  return [
    "ui-card",
    solid ? "ui-card--solid" : "",
    accent ? "ui-card--accent" : "",
    interactive ? "ui-card--interactive" : "",
    `ui-card-pad-${padding}`,
    className,
  ].filter(Boolean).join(" ");
}

export function Card({ accent = false, padding = "md", solid = false, interactive = false, className = "", children, ...rest }: CardProps) {
  return (
    <div {...rest} className={cardClasses({ accent, padding, solid, interactive, className })}>
      {accent ? <span aria-hidden className="ui-card-accent" /> : null}
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, className = "" }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={`ui-card-head ${className}`.trim()}>
      <div className="min-w-0">
        <h2 className="ui-card-title">{title}</h2>
        {subtitle ? <p className="ui-card-subtitle">{subtitle}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function CardSectionLabel({ children }: { children: ReactNode }) {
  return <h2 className="ui-section-label">{children}</h2>;
}

type PanelProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  title?: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  padding?: Padding;
  solid?: boolean;
  children: ReactNode;
};

/** A titled section card: eyebrow, heading, optional description and actions. */
export function Panel({ title, eyebrow, description, actions, padding = "md", solid = false, className = "", children, ...rest }: PanelProps) {
  return (
    <section {...rest} className={cardClasses({ padding, solid, className })}>
      {title || eyebrow || actions ? (
        <header className="ui-panel-head">
          <div className="min-w-0">
            {eyebrow ? <p className="ui-section-label">{eyebrow}</p> : null}
            {title ? <h2 className="ui-card-title" style={eyebrow ? { marginTop: 6 } : undefined}>{title}</h2> : null}
            {description ? <p className="ui-card-subtitle">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
