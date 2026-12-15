// Who this expense is split between: one tap per person, on the ledger's own
// roster.
//
// This replaces a remove-button on every row plus a separate "add participant"
// dropdown - two controls, in two places, for one question. Leaving someone out
// is still the ONLY way to exclude them; there is no zero share (SPEC §5), and
// an unselected avatar says that more plainly than a row that had to be deleted.
//
// Expand to review the entire roster, including excluded members.
import { Avatar, Button } from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import { t } from "~/client/i18n";

export type PickableMember = { id: string; name: string };

export function ParticipantPicker({
  members,
  selectedIds,
  onChange,
}: {
  members: PickableMember[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const selected = new Set(selectedIds);
  const allIn = members.length > 0 && members.every((m) => selected.has(m.id));

  // Toggling preserves ROSTER order rather than tap order. The order of
  // participants is what the remainder rule distributes against, so it must not
  // depend on the sequence someone happened to tap in.
  const toggle = (id: string) => {
    const next = selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
    const order = new Map(members.map((m, i) => [m.id, i]));
    onChange(next.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)));
  };

  const included = members.filter((m) => selected.has(m.id));
  return (
    <details className="group border-y" style={{ borderColor: "var(--line)" }}>
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-2 [overflow-wrap:anywhere] [&::-webkit-details-marker]:hidden ${focusRing}`}
      >
        <span className="text-[14px]" style={{ color: "var(--ink-2)" }}>
          {t("expense.participants")}
        </span>
        <span className="ml-auto text-[15px] font-medium">
          {t("expense.selectedCount", { count: included.length })}
        </span>
        <span className="text-[14px] font-semibold" style={{ color: "var(--action)" }}>
          <span className="group-open:hidden">{t("action.edit")}</span>
          <span className="hidden group-open:inline">{t("action.close")}</span>
        </span>
      </summary>
      {!allIn && members.length > 0 && (
        <Button variant="ghost" size="sm" onClick={() => onChange(members.map((m) => m.id))}>
          {t("expense.everyone")}
        </Button>
      )}
      <ul className="pb-2">
        {members.map((m) => (
          <li key={m.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-1.5">
              <Avatar name={m.name} size={28} />
              <span className="min-w-0 flex-1 text-[15px] [overflow-wrap:anywhere]">{m.name}</span>
              <input
                type="checkbox"
                checked={selected.has(m.id)}
                onChange={() => toggle(m.id)}
                className={`size-5 shrink-0 accent-[var(--action)] ${focusRing}`}
              />
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}
