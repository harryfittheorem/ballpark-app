import Link from "next/link";
import { forwardRef, type ComponentProps, type ReactNode } from "react";
import { Spinner } from "./Loader";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "./buttonStyles";

export { buttonClasses, type ButtonSize, type ButtonVariant } from "./buttonStyles";
export { Button, type ButtonProps } from "./ButtonBase";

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
