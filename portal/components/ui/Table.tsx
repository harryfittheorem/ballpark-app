import type { HTMLAttributes, ReactNode, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";

/** Scrollable glass frame + table. The frame is focusable so keyboard users can scroll wide tables. */
export function Table({ className = "", wrapClassName = "", caption, children, ...rest }: TableHTMLAttributes<HTMLTableElement> & { wrapClassName?: string; caption?: ReactNode }) {
  return (
    <div className={`ui-table-wrap ${wrapClassName}`.trim()} tabIndex={0} role="region" aria-label={typeof caption === "string" ? caption : undefined}>
      <table {...rest} className={`ui-table ${className}`.trim()}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

type Align = "left" | "right" | "center";
const alignClass = (align?: Align) => (align === "right" ? "is-right" : align === "center" ? "is-center" : "");

export function Th({ align, className = "", sort, onSort, children, ...rest }: ThHTMLAttributes<HTMLTableCellElement> & { align?: Align; sort?: "ascending" | "descending" | "none"; onSort?: () => void }) {
  return (
    <th {...rest} scope={rest.scope ?? "col"} aria-sort={sort && sort !== "none" ? sort : undefined} className={`${alignClass(align)} ${className}`.trim() || undefined}>
      {onSort ? (
        <button type="button" className="ui-sort" onClick={onSort}>
          {children}
          <span aria-hidden="true">{sort === "ascending" ? "▲" : sort === "descending" ? "▼" : "↕"}</span>
        </button>
      ) : children}
    </th>
  );
}

export function Td({ align, className = "", ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { align?: Align }) {
  return <td {...rest} className={`${alignClass(align)} ${className}`.trim() || undefined} />;
}

/** Table row. Pass `onClick` to make the whole row clickable (pointer, hover, keyboard Enter/Space). */
export function Tr({ onClick, selected, className = "", children, ...rest }: HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }) {
  const clickable = Boolean(onClick);
  return (
    <tr
      {...rest}
      onClick={onClick}
      tabIndex={clickable ? 0 : rest.tabIndex}
      aria-selected={selected || undefined}
      onKeyDown={clickable ? (event) => {
        rest.onKeyDown?.(event);
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          event.currentTarget.click();
        }
      } : rest.onKeyDown}
      className={`${clickable ? "is-clickable" : ""} ${className}`.trim() || undefined}
    >
      {children}
    </tr>
  );
}
