'use client';

import type { ComponentProps } from "react";

/** On/off switch (role="switch"). Pair with a visible label via aria-labelledby or wrap in <label>. */
export function Switch({ checked, onCheckedChange, className = "", ...rest }: Omit<ComponentProps<"button">, "onChange" | "role"> & { checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return <button {...rest} type="button" role="switch" aria-checked={checked} className={`ui-switch ${className}`.trim()} onClick={() => onCheckedChange(!checked)} />;
}
