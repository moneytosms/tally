// One payment, drawn the way it moves: payer, an arrow carrying the amount, payee.
// Used for suggested payments and for recorded settlements, so both read alike.
import { Amount, Avatar } from "~/client/components/ui";
import { t } from "~/client/i18n";

export type TransferPerson = { name: string; isViewer?: boolean };

export function TransferRow({
  from,
  to,
  paise,
  sentence,
  compact = false,
}: {
  from: TransferPerson;
  to: TransferPerson;
  paise: number;
  /** The row as one sentence, for screen readers: the drawing itself is hidden from them. */
  sentence: string;
  compact?: boolean;
}) {
  return (
    <div className="@container">
      <span className="sr-only">{sentence}</span>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        <Person person={from} compact={compact} />
        <div className="flex min-w-[6rem] flex-col items-center gap-1">
          <Amount paise={paise} label={t("settle.amount")} tone="neutral" stack className="!items-center !gap-0" />
          <span aria-hidden="true" className="flex w-full items-center">
            <span className="h-px flex-1" style={{ background: "var(--line-2)" }} />
            <svg width="7" height="10" viewBox="0 0 7 10" fill="none" className="-ml-1.5 flex-none">
              <path d="m1 1 5 4-5 4" stroke="var(--ink-2)" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </span>
        </div>
        <Person person={to} compact={compact} end />
      </div>
    </div>
  );
}

/** Beside the avatar when there is room, under it when there is not. */
function Person({ person, compact, end = false }: { person: TransferPerson; compact: boolean; end?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`flex min-w-0 items-center gap-2 @max-[20rem]:flex-col @max-[20rem]:gap-1 ${end ? "justify-end" : ""}`}
    >
      <Avatar name={person.name} size={compact ? 24 : 32} />
      <span
        className={`max-w-full min-w-0 truncate ${compact ? "text-[13px]" : "text-[15px] font-medium"}`}
        title={person.name}
      >
        {person.isViewer ? t("settle.youName") : person.name}
      </span>
    </div>
  );
}
