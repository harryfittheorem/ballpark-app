'use client';

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<T extends string = string> {
  value: T;
  label: ReactNode;
  count?: number;
  disabled?: boolean;
}

/**
 * Accessible tab strip (roving focus, arrow keys, Home/End). Render the panel
 * yourself with `tabPanelProps(id, value)` for the aria wiring.
 */
export function Tabs<T extends string>({ items, value, onChange, label, idBase, className = "" }: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  idBase?: string;
  className?: string;
}) {
  const generated = useId();
  const base = idBase ?? generated;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.disabled);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const position = enabled.findIndex(entry => entry.index === index);
    let next: number | null = null;
    if (event.key === "ArrowRight") next = enabled[(position + 1) % enabled.length].index;
    if (event.key === "ArrowLeft") next = enabled[(position - 1 + enabled.length) % enabled.length].index;
    if (event.key === "Home") next = enabled[0].index;
    if (event.key === "End") next = enabled[enabled.length - 1].index;
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(items[next].value);
  }

  return (
    <div role="tablist" aria-label={label} className={`ui-tabs ${className}`.trim()}>
      {items.map((item, index) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={node => { refs.current[index] = node; }}
            type="button"
            role="tab"
            id={`${base}-tab-${item.value}`}
            aria-controls={`${base}-panel-${item.value}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            className="ui-tab"
            onClick={() => onChange(item.value)}
            onKeyDown={event => onKeyDown(event, index)}
          >
            {item.label}
            {item.count !== undefined ? <span className="ui-tab-count">{item.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function tabPanelProps(idBase: string, value: string) {
  return { role: "tabpanel" as const, id: `${idBase}-panel-${value}`, "aria-labelledby": `${idBase}-tab-${value}`, tabIndex: 0 };
}
