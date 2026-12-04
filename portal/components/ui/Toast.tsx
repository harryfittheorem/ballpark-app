'use client';

import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

export type ToastTone = "info" | "success" | "warning" | "danger";

export interface ToastInput {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** Milliseconds; 0 keeps it until dismissed. Default 5000. */
  duration?: number;
}

const ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle } as const;

/** A single toast card (also usable statically, e.g. in the style guide). */
export function Toast({ title, description, tone = "info", onDismiss }: ToastInput & { onDismiss?: () => void }) {
  const Icon = ICONS[tone];
  return (
    <div className={`ui-toast ui-toast--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={17} aria-hidden="true" />
      <div className="ui-toast-body">
        <strong>{title}</strong>
        {description ? <p>{description}</p> : null}
      </div>
      {onDismiss ? (
        <button type="button" className="ui-iconbtn ui-iconbtn--sm" style={{ width: 24, height: 24, marginTop: -2 }} aria-label="Dismiss" onClick={onDismiss}>
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

/** Mount once around a subtree; children call useToast() to show messages. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Array<ToastInput & { id: number }>>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => setToasts(list => list.filter(toast => toast.id !== id)), []);
  const show = useCallback((toast: ToastInput) => {
    const id = ++next.current;
    setToasts(list => [...list.slice(-3), { ...toast, id }]);
    const duration = toast.duration ?? 5000;
    if (duration > 0) window.setTimeout(() => dismiss(id), duration);
  }, [dismiss]);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="ui-toast-region" aria-live="polite">
        {toasts.map(({ id, ...toast }) => <Toast key={id} {...toast} onDismiss={() => dismiss(id)} />)}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const show = useContext(ToastContext);
  if (!show) throw new Error("useToast must be used inside <ToastProvider>.");
  return show;
}
