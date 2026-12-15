import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useModalFocus } from "./focus";
import { Button } from "./Button";
import { t } from "~/client/i18n";

/** Modal confirm. Focus moves into the dialog and never lands on the destructive
 *  button by default. Escape cancels; focus returns to whatever opened it. */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = t("action.cancel"),
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  body?: string;
  /** A specific verb, e.g. "Delete expense". Never a generic "Confirm". */
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(panel, true, () => {
    if (!busy) onCancel();
  });

  // Leave transformed sheets and form elements: their stacking contexts otherwise
  // clip the backdrop, and Enter must never submit the underlying form.
  const dialog = (
    <div className="fixed inset-0 z-[55] flex items-center justify-center px-4">
      <div aria-hidden="true" className="scrim-enter absolute inset-0" style={{ background: "rgb(0 0 0 / 38%)" }} />
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-describedby={body ? bodyId : undefined}
        className="dialog-enter relative max-h-[90dvh] w-full max-w-sm overflow-auto wrap-anywhere rounded-[10px] border p-4"
        style={{ background: "var(--paper)", borderColor: "var(--line)" }}
      >
        <h2 id={titleId} className="serif text-[19px]">
          {title}
        </h2>
        {body && (
          <p id={bodyId} className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--ink-2)" }}>
            {body}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? "danger" : "primary"} isLoading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
  return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
