import Link from "next/link";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

/** KPI tile: label, large value, optional unit and trend/footnote. Pass `href` to make it a link. */
export function StatTile({ label, value, unit, icon, trend, footnote, accent = false, href, className = "" }: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  icon?: ReactNode;
  trend?: { direction: "up" | "down" | "flat"; text: ReactNode };
  footnote?: ReactNode;
  accent?: boolean;
  href?: string;
  className?: string;
}) {
  const classes = `ui-stat ${accent ? "ui-stat--accent" : ""} ${className}`.replace(/\s+/g, " ").trim();
  const body = (
    <>
      <span className="ui-stat-label"><span>{label}</span>{icon}</span>
      <strong className="ui-stat-value">{value}{unit ? <small>{unit}</small> : null}</strong>
      {trend || footnote ? (
        <span className={`ui-stat-foot ${trend?.direction === "up" ? "is-up" : trend?.direction === "down" ? "is-down" : ""}`}>
          {trend?.direction === "up" ? <ArrowUpRight size={13} aria-hidden="true" /> : trend?.direction === "down" ? <ArrowDownRight size={13} aria-hidden="true" /> : null}
          {trend?.text}
          {footnote ? <span>{footnote}</span> : null}
        </span>
      ) : null}
    </>
  );
  return href ? <Link href={href} className={classes}>{body}</Link> : <div className={classes}>{body}</div>;
}
