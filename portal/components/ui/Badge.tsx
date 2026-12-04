import type { HTMLAttributes, ReactNode } from "react";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: BadgeTone;
  /** Fully rounded pill shape. */
  pill?: boolean;
  /** Leading status dot. */
  dot?: boolean;
  children: ReactNode;
};

export function Badge({ tone = "neutral", pill = false, dot = false, className = "", children, ...rest }: BadgeProps) {
  return (
    <span {...rest} className={["ui-badge", `ui-badge--${tone}`, pill ? "ui-badge--pill" : "", dot ? "ui-badge--dot" : "", className].filter(Boolean).join(" ")}>
      {children}
    </span>
  );
}

export function Pill(props: Omit<BadgeProps, "pill">) {
  return <Badge {...props} pill />;
}
