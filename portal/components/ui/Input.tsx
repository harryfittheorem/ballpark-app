import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

export function fieldClasses(extra = "") {
  return `ui-input ${extra}`.trim();
}

export function FieldWrapper({
  id,
  label,
  helper,
  error,
  optional,
  children,
}: {
  id?: string;
  label?: ReactNode;
  helper?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="ui-field">
      {label ? (
        <label htmlFor={id} className="ui-label">
          <span>{label}</span>
          {optional ? <span className="ui-label-optional">optional</span> : null}
        </label>
      ) : null}
      {children}
      {error ? <p className="ui-error" role="alert">{error}</p> : helper ? <p className="ui-helper">{helper}</p> : null}
    </div>
  );
}

type FieldProps = { label?: ReactNode; helper?: ReactNode; error?: ReactNode; optional?: boolean };

export function Input({ label, helper, error, optional, className = "", ...rest }: InputHTMLAttributes<HTMLInputElement> & FieldProps) {
  return (
    <FieldWrapper id={rest.id} label={label} helper={helper} error={error} optional={optional}>
      <input {...rest} aria-invalid={error ? true : rest["aria-invalid"]} className={fieldClasses(className)} />
    </FieldWrapper>
  );
}

export function TextArea({ label, helper, error, optional, className = "", ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldProps) {
  return (
    <FieldWrapper id={rest.id} label={label} helper={helper} error={error} optional={optional}>
      <textarea {...rest} aria-invalid={error ? true : rest["aria-invalid"]} className={fieldClasses(className)} />
    </FieldWrapper>
  );
}

/** Alias with the common spelling. */
export const Textarea = TextArea;

export function Select({ label, helper, error, optional, className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & FieldProps) {
  return (
    <FieldWrapper id={rest.id} label={label} helper={helper} error={error} optional={optional}>
      <select {...rest} aria-invalid={error ? true : rest["aria-invalid"]} className={fieldClasses(className)}>
        {children}
      </select>
    </FieldWrapper>
  );
}
