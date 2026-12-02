"use client";

import { useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { FieldWrapper, fieldClasses } from "./Input";

type PasswordInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> & {
  label?: ReactNode;
  helper?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
};

export function PasswordInput({
  label,
  helper,
  error,
  optional,
  className = "",
  id,
  ...rest
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <FieldWrapper id={id} label={label} helper={helper} error={error} optional={optional}>
      <div className="ui-input-wrap">
        <input
          {...rest}
          id={id}
          type={visible ? "text" : "password"}
          aria-invalid={error ? true : rest["aria-invalid"]}
          className={fieldClasses(`pr-10 ${className}`)}
        />
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => setVisible((v) => !v)}
          className="ui-input-adornment"
          tabIndex={-1}
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>
    </FieldWrapper>
  );
}
