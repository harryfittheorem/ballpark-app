"use client";

import { forwardRef, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Spinner } from "./Loader";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "./buttonStyles";

export type ButtonProps = Omit<ComponentProps<"button">, "onClick"> & {
  /** May return a Promise; the button shows its loading state until it settles. */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => unknown;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows the shared spinner, disables the button and sets aria-busy. */
  loading?: boolean;
  /** Replaces the label while loading (defaults to the normal label). */
  loadingLabel?: ReactNode;
  /** Optional leading icon. */
  icon?: ReactNode;
  block?: boolean;
  children: ReactNode;
};

/**
 * Pending feedback without per-page wiring:
 *  - inside a form with a server action, the pressed submit button shows the
 *    spinner and every submit button in that form is disabled until it settles;
 *  - when onClick returns a Promise, the button stays busy until it settles,
 *    so a second click cannot start the same save twice.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", className = "", loading = false, loadingLabel, icon, block, disabled, children, onClick, type, ...rest },
  ref,
) {
  const form = useFormStatus();
  const [clickPending, setClickPending] = useState(false);
  const [pressed, setPressed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!form.pending) setPressed(false); }, [form.pending]);
  const isSubmit = (type ?? "submit") === "submit";
  const formBusy = isSubmit && form.pending;
  const busy = loading || clickPending || (formBusy && pressed);
  return (
    <button
      {...rest}
      type={type}
      ref={ref}
      onClick={(event) => {
        if (isSubmit) setPressed(true);
        const result: unknown = onClick?.(event);
        if (result && typeof (result as Promise<unknown>).then === "function") {
          setClickPending(true);
          void (result as Promise<unknown>).finally(() => { if (mounted.current) setClickPending(false); });
        }
      }}
      disabled={disabled || busy || formBusy}
      aria-busy={busy || undefined}
      data-loading={busy || undefined}
      className={buttonClasses({ variant, size, block, className })}
    >
      {busy ? <Spinner size={size === "lg" ? 16 : 14} /> : icon}
      {busy && loadingLabel ? loadingLabel : children}
    </button>
  );
});
