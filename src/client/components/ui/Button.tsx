import type { ButtonHTMLAttributes } from "react";
import { focusRing } from "./focus";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "text" | "danger";
  size?: "md" | "sm";
  /** Full width of its container. */
  block?: boolean;
  /** issue #44: a mutation's `isPending` - shows a spinner beside the
   *  label instead of just going `disabled`, which reads as "broken", not "working". */
  isLoading?: boolean;
};

// Classes, not inline styles, so hover can reach the background. A caller's
// `style` still wins for one-off overrides.
const secondary =
  "border-[var(--control-edge)] bg-[var(--surface-raised)] text-[var(--foreground)] hover:bg-[var(--surface-field)]";
const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "border-transparent bg-[var(--action)] text-[var(--on-action)] hover:bg-[var(--action-hover)]",
  secondary,
  ghost: secondary, // Backward-compatible name for the existing outlined action.
  text: "border-transparent bg-transparent text-[var(--action)] hover:bg-[var(--moss-wash)] hover:underline underline-offset-4",
  danger: "border-[var(--clay)] bg-[var(--clay-wash)] text-[var(--danger)] hover:underline underline-offset-4",
};

function Spinner() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[15px] w-[15px] shrink-0 motion-safe:animate-spin">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** The button's look as a class string, for a `Link` or `a` that must look like a Button. */
export function buttonClass({
  variant = "primary",
  size = "md",
  block = false,
}: Pick<ButtonProps, "variant" | "size" | "block"> = {}) {
  return `inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-[var(--radius)] border py-1.5 leading-snug wrap-anywhere ${
    size === "sm" ? "px-3 text-[14px] font-medium" : "px-4 text-[15px] font-semibold"
  } ${variants[variant]} ${block ? "w-full" : ""} transition-[background-color,border-color,transform,filter] duration-150 ease-out motion-safe:enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 aria-busy:cursor-wait aria-busy:opacity-100 ${focusRing}`;
}

export function Button({
  variant = "primary",
  size = "md",
  block = false,
  isLoading = false,
  disabled,
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      {...props}
      // 44px minimum tap target - dense visuals do not mean dense touch targets.
      className={`${buttonClass({ variant, size, block })} ${className}`}
    >
      {isLoading && <Spinner />}
      {children}
    </button>
  );
}
