"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { FieldWrapper } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";

/** Small form fields shared by the AI Bots settings panels. */

/** One item per line, for word lists. Keeps the typed text while editing. */
export function LinesField({ label, helper, value, onChange, disabled, max, placeholder, rows = 4 }: {
  label: ReactNode;
  helper?: ReactNode;
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  max?: number;
  placeholder?: string;
  rows?: number;
}) {
  const id = useId();
  const parse = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
  const [text, setText] = useState(value.join("\n"));
  useEffect(() => {
    setText((current) => (parse(current).join("\n") === value.join("\n") ? current : value.join("\n")));
  }, [value]);
  const count = parse(text).length;
  return (
    <FieldWrapper id={id} label={label} helper={<>{helper}{helper ? " " : ""}One per line{max ? ` (up to ${max})` : ""}.{max && count > max ? ` You have ${count}.` : ""}</>}>
      <textarea id={id} className="ui-input" rows={rows} disabled={disabled} placeholder={placeholder} value={text}
        onChange={(event) => { setText(event.target.value); onChange(parse(event.target.value)); }} />
    </FieldWrapper>
  );
}

/** Whole numbers, with the typed text kept until it is a valid number. */
export function NumberField({ label, helper, value, onChange, min, max, disabled, suffix }: {
  label: ReactNode;
  helper?: ReactNode;
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  disabled?: boolean;
  suffix?: string;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((current) => (Number(current) === value ? current : String(value))); }, [value]);
  const n = Number(text);
  const invalid = text.trim() === "" || !Number.isInteger(n) || n < min || n > max;
  return (
    <FieldWrapper id={id} label={label} helper={helper} error={invalid ? `Enter a whole number from ${min.toLocaleString()} to ${max.toLocaleString()}.` : undefined}>
      <div className="aib-inline">
        <input id={id} className="ui-input" type="number" inputMode="numeric" min={min} max={max} step={1} disabled={disabled} value={text} aria-invalid={invalid || undefined}
          onChange={(event) => {
            setText(event.target.value);
            const next = Number(event.target.value);
            if (event.target.value.trim() !== "" && Number.isInteger(next) && next >= min && next <= max) onChange(next);
          }} />
        {suffix ? <span className="aib-muted">{suffix}</span> : null}
      </div>
    </FieldWrapper>
  );
}

export function TextField({ label, helper, value, onChange, disabled, maxLength, multiline, rows = 3, placeholder, optional }: {
  label: ReactNode;
  helper?: ReactNode;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  maxLength: number;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  optional?: boolean;
}) {
  const id = useId();
  const counter = <span className="aib-count">{value.length.toLocaleString()} / {maxLength.toLocaleString()}</span>;
  return (
    <FieldWrapper id={id} label={label} optional={optional} helper={<>{helper} {counter}</>}>
      {multiline
        ? <textarea id={id} className="ui-input" rows={rows} maxLength={maxLength} disabled={disabled} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
        : <input id={id} className="ui-input" maxLength={maxLength} disabled={disabled} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />}
    </FieldWrapper>
  );
}

export function ToggleField({ label, helper, checked, onChange, disabled }: {
  label: ReactNode;
  helper?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="aib-toggle">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-labelledby={`${id}-label`} aria-describedby={helper ? `${id}-help` : undefined} />
      <div>
        <span id={`${id}-label`} className="ui-label">{label}</span>
        {helper ? <p id={`${id}-help`} className="ui-helper">{helper}</p> : null}
      </div>
    </div>
  );
}

export function SelectField({ label, helper, value, onChange, disabled, children }: {
  label: ReactNode;
  helper?: ReactNode;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <FieldWrapper id={id} label={label} helper={helper}>
      <select id={id} className="ui-input" disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
    </FieldWrapper>
  );
}

/** A titled group inside a settings tab. */
export function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="aib-section">
      <header>
        <h3>{title}</h3>
        {description ? <p className="ui-helper">{description}</p> : null}
      </header>
      <div className="aib-fields">{children}</div>
    </section>
  );
}
