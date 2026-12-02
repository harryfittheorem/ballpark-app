"use client";

import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Spinner } from "./Loader";

/**
 * Drop-in replacement for a plain `<button type="submit">` inside a form
 * whose `action` is a server action. While the action runs, the button is
 * disabled (no double submits), marked busy and shows the shared spinner.
 * Styling is left to the caller's className.
 */
export function FormSubmit({ children, disabled, pendingLabel, ...rest }: Omit<ComponentProps<"button">, "type"> & { pendingLabel?: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button {...rest} type="submit" disabled={disabled || pending} aria-busy={pending || undefined} data-loading={pending || undefined}>
      {pending && <Spinner size={12} className="mr-1.5 align-[-1px]" />}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
