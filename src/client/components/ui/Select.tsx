import type { SelectHTMLAttributes } from "react";
import { focusRing } from "./focus";

/** Sunken select matching <Input>. Native - the platform's own picker is better
 *  on a phone than anything worth building here. */
export function Select({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`min-h-11 min-w-0 w-full rounded-[var(--radius)] border px-3 text-[16px] transition-colors disabled:cursor-not-allowed disabled:opacity-60 placeholder:text-[var(--supporting)] ${focusRing} ${className}`}
      style={{
        background: "var(--surface-field)",
        borderColor:
          props["aria-invalid"] === true || props["aria-invalid"] === "true" ? "var(--danger)" : "var(--control-edge)",
        color: "var(--foreground)",
        ...props.style,
      }}
    />
  );
}
