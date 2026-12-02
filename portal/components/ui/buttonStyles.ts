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
