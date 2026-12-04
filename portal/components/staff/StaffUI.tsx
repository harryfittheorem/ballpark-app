import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Gold Glass building blocks for the admin (front desk) and coach pages.
 * Server-safe (no hooks); styles live in app/glass-staff.css.
 */

/** Page wrapper: entry animation, consistent spacing and inline form validation styling. */
export function StaffPage({ children, tight = false, className = "" }: { children: ReactNode; tight?: boolean; className?: string }) {
  return <div className={`st-page ${tight ? "st-page--tight" : ""} ${className}`.replace(/\s+/g, " ").trim()}>{children}</div>;
}

export function StaffPageHeader({ eyebrow, title, description, actions, back }: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="st-head">
      <div className="st-head-main">
        {back ? <BackLink href={back.href}>{back.label}</BackLink> : null}
        {eyebrow ? <p className="st-eyebrow">{eyebrow}</p> : null}
        <h1 className="st-title">{title}</h1>
        {description ? <p className="st-sub">{description}</p> : null}
      </div>
      {actions ? <div className="st-head-actions">{actions}</div> : null}
    </header>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="st-back">
      <ArrowLeft size={14} aria-hidden="true" />
      {children}
    </Link>
  );
}

export function StaffSection({ title, count, action, muted = false, children, className = "" }: {
  title: ReactNode;
  count?: number;
  action?: ReactNode;
  muted?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`st-section ${className}`.trim()}>
      <div className="st-section-head">
        <h2 className={`st-section-title ${muted ? "is-muted" : ""}`.trim()}>
          {title}
          {count !== undefined ? <span className="st-count">{count}</span> : null}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const NOTICE_ICONS = { success: CheckCircle2, danger: XCircle, warning: AlertTriangle, info: Info } as const;

/** Flash message shown after a server action redirect (?ok= / ?error=). */
export function Notice({ tone = "info", children }: { tone?: keyof typeof NOTICE_ICONS; children: ReactNode }) {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div className={`st-notice st-notice--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={16} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Initials avatar for athletes, coaches and families. */
export function Initials({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";
  return <span className={`st-avatar ${size === "lg" ? "st-avatar--lg" : ""}`.trim()} aria-hidden="true">{letters}</span>;
}
