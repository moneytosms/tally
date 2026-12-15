import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { focusRing, useModalFocus } from "./focus";
import { Icon } from "./Icon";
import { t } from "~/client/i18n";

// Matches the sheet-panel-out keyframe duration in tokens.css. The panel stays
// mounted this long after close so the slide-down actually plays instead of
// the sheet just vanishing (issue #45).
const CLOSE_MS = 180;

/** Bottom sheet / modal. Escape and backdrop close it; focus moves in, Tab stays
 *  inside it, and focus returns to whatever opened it. The slide transitions are killed by the global
 *  prefers-reduced-motion rule in tokens.css. */
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  // Stays true through the close animation - `open` itself flips the instant
  // the caller asks, which would otherwise unmount before the transition runs.
  // Capture the trigger before mounting children: a native autoFocus input
  // otherwise becomes its own return target.
  const trigger = useRef<HTMLElement | null>(null);
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      return setMounted(true);
    }
    const timer = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  useModalFocus(panel, open && mounted, () => onOpenChange(false), trigger);

  if (!mounted) return null;

  return (
    <div inert={!open} className="fixed inset-0 z-50 flex flex-col justify-end md:items-center md:justify-center">
      <div
        className="absolute inset-0"
        style={{
          background: "rgb(0 0 0 / 38%)",
          animation: `sheet-backdrop-in .18s ease-out ${open ? "" : "reverse"}`,
        }}
        onClick={() => onOpenChange(false)}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        // dvh, not vh: on mobile Chrome vh is the LARGEST viewport, so a 90vh
        // sheet can run under the URL bar and hide its own submit button.
        // md+: a centred dialog, not a bottom sheet (animation keyed in tokens.css).
        className={`paper-ground relative flex max-h-[90dvh] flex-col overflow-hidden rounded-t-[14px] outline-none border-t md:max-h-[85dvh] md:w-full md:max-w-[520px] md:rounded-[14px] md:border ${
          open ? "sheet-in" : "sheet-out"
        }`}
        style={{ background: "var(--paper)", borderColor: "var(--line)" }}
      >
        <div
          className="relative flex shrink-0 items-center gap-3 border-b px-4 py-3"
          style={{ background: "var(--paper)", borderColor: "var(--line)" }}
        >
          <h2 id={titleId} className="serif min-w-0 flex-1 truncate text-[19px]">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("action.close")}
            className={`-mr-2 grid min-h-11 min-w-11 place-items-center rounded-[6px] transition-colors hover:bg-[var(--paper-sunk)] ${focusRing}`}
            style={{ color: "var(--ink-2)" }}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="relative flex min-h-0 flex-col overflow-y-auto overscroll-contain px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>
  );
}
