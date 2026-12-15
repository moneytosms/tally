import { useEffectEvent, useLayoutEffect, type RefObject } from "react";

export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus)]";

const layers: HTMLElement[] = [];
let previousOverflow = "";

function tabStops(panel: HTMLElement) {
  return Array.from(
    panel.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex], [contenteditable]"),
  ).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      !el.closest("[inert]") &&
      el.checkVisibility?.({ visibilityProperty: true }) !== false,
  );
}

/** Sheets can open confirmations both as children and as siblings. Only the top
 * panel handles Tab and Escape. Switching busy state must not reset the opener. */
export function useModalFocus(
  panel: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: () => void,
  trigger?: RefObject<HTMLElement | null>,
) {
  const escape = useEffectEvent(onEscape);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!active || !el) return;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const opener = el.contains(focused) ? trigger?.current : focused;
    const previous = layers.at(-1);
    if (previous) previous.inert = true;
    else {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    layers.push(el);
    if (!el.contains(focused)) {
      const cancel = el.getAttribute("role") === "alertdialog" ? tabStops(el)[0] : undefined;
      (cancel ?? el).focus();
    }

    const onKey = (e: KeyboardEvent) => {
      if (layers.at(-1) !== el || e.isComposing || e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        escape();
        return;
      }
      if (e.key !== "Tab") return;
      const stops = tabStops(el);
      const first = stops[0];
      const last = stops.at(-1);
      const current = document.activeElement;
      if (!first || !last || !el.contains(current) || current === el || current === (e.shiftKey ? first : last)) {
        e.preventDefault();
        ((e.shiftKey ? last : first) ?? el).focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const wasTop = layers.at(-1) === el;
      layers.splice(layers.indexOf(el), 1);
      el.inert = false;
      if (!wasTop) return;
      const next = layers.at(-1);
      if (next) next.inert = false;
      else document.body.style.overflow = previousOverflow;
      if (opener?.isConnected && !opener.closest("[inert]")) opener.focus();
      else next?.focus();
    };
  }, [active, panel, trigger]);
}
