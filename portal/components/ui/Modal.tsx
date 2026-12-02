'use client';

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./Button";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  /** Block closing by Escape / backdrop (e.g. while saving). */
  dismissible?: boolean;
  /** Force a theme for this overlay (it renders in a portal, outside any scoped data-theme). */
  theme?: "dark" | "light";
  children: ReactNode;
}

function Dialog({ open, onClose, title, description, footer, size = "md", dismissible = true, theme, children, variant }: DialogProps & { variant: "modal" | "drawer" }) {
  const titleId = useId();
  const descId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Keep the dialog mounted briefly after closing so it can animate out.
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) { setMounted(false); return; }
    const timer = window.setTimeout(() => setMounted(false), 180);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const first = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel.current)?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && dismissible) { event.stopPropagation(); closeRef.current(); }
      if (event.key !== "Tab" || !panel.current) return;
      const nodes = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!nodes.length) return;
      const [head, tail] = [nodes[0], nodes[nodes.length - 1]];
      if (event.shiftKey && document.activeElement === head) { event.preventDefault(); tail.focus(); }
      else if (!event.shiftKey && document.activeElement === tail) { event.preventDefault(); head.focus(); }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, dismissible]);

  if ((!open && !mounted) || typeof document === "undefined") return null;
  return createPortal(
    <div data-theme={theme} data-state={open ? "open" : "closing"} aria-hidden={open ? undefined : true} className={`ui-overlay ${variant === "drawer" ? "ui-overlay--drawer" : ""}`} onMouseDown={event => { if (open && event.target === event.currentTarget && dismissible) onClose(); }}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`ui-dialog ${variant === "drawer" ? "ui-drawer" : `ui-dialog--${size}`}`}
      >
        <div className="ui-dialog-head">
          <div className="min-w-0">
            <h2 id={titleId} className="ui-dialog-title">{title}</h2>
            {description ? <p id={descId} className="ui-dialog-desc">{description}</p> : null}
          </div>
          {dismissible ? <IconButton label="Close" icon={<X size={16} />} size="sm" onClick={onClose} /> : null}
        </div>
        <div className="ui-dialog-body">{children}</div>
        {footer ? <div className="ui-dialog-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/** Centered dialog with focus trap, Escape/backdrop close and scroll lock. */
export function Modal(props: DialogProps) {
  return <Dialog {...props} variant="modal" />;
}

/** Right-side sheet with the same behaviour as Modal. */
export function Drawer(props: Omit<DialogProps, "size">) {
  return <Dialog {...props} variant="drawer" />;
}
