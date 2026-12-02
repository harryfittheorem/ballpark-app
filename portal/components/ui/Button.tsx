import Link from "next/link";
import { forwardRef, type ComponentProps, type ReactNode } from "react";
import { Spinner } from "./Loader";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export function buttonClasses({
  variant = "primary",
  size = "md",
  block = false,
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  className?: string;
} = {}) {
  return ["ui-btn", `ui-btn--${variant}`, `ui-btn--${size}`, block ? "ui-btn--block" : "", className]
    .filter(Boolean)
    .join(" ");
}

type ButtonProps = ComponentProps<"button"> & {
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

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", className = "", loading = false, loadingLabel, icon, block, disabled, children, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      className={buttonClasses({ variant, size, block, className })}
    >
      {loading ? <Spinner size={size === "lg" ? 16 : 14} /> : icon}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
});

type LinkButtonProps = ComponentProps<typeof Link> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  block?: boolean;
  children: ReactNode;
};

export function LinkButton({
  variant = "primary",
  size = "md",
  className = "",
  icon,
  block,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <Link {...rest} className={buttonClasses({ variant, size, block, className })}>
      {icon}
      {children}
    </Link>
  );
}

type IconButtonProps = Omit<ComponentProps<"button">, "children"> & {
  /** Required accessible name; also shown as the native tooltip. */
  label: string;
  icon: ReactNode;
  variant?: "ghost" | "secondary" | "primary";
  size?: ButtonSize;
  loading?: boolean;
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = "ghost", size = "md", loading = false, className = "", disabled, type = "button", title, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      aria-label={label}
      title={title ?? label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={["ui-iconbtn", `ui-iconbtn--${size}`, variant !== "ghost" ? `ui-iconbtn--${variant}` : "", className].filter(Boolean).join(" ")}
    >
      {loading ? <Spinner size={14} /> : icon}
    </button>
  );
});
