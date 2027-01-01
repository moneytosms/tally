import { Amount, Badge, Icon } from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import { expenseEffect } from "~/client/lib/expenseEffect";
import type { Category, Expense, Member } from "~/client/lib/queries";
import { formatDate } from "~/client/lib/format";
import { t } from "~/client/i18n";

// Amount, reshaped for the row: the total sits inside a sentence with its label
// for screen readers only; the effect stacks against the right edge.
const inlineTotal =
  "[&>span:first-child]:sr-only [&>span:last-child]:text-[13px] [&>span:last-child]:text-[color:var(--ink-2)]!";
const rightStack = "flex-none items-end! gap-0.5! text-right";

function Effect({ expense, myMemberId }: { expense: Expense; myMemberId: string }) {
  const effect = expenseEffect(expense, myMemberId);
  if (effect.kind === "lent" || effect.kind === "borrowed") {
    const refundWords = effect.kind === "lent" ? "getBack" : "giveBack";
    return (
      <Amount
        paise={effect.paise}
        label={t("expenseRow.effect")}
        words={t(`expenseRow.${expense.total < 0 ? refundWords : effect.kind}`)}
        stack
        className={rightStack}
      />
    );
  }
  const quiet =
    effect.kind === "pending"
      ? "saving"
      : effect.kind === "none"
        ? "notInvolved"
        : expense.payerMemberId === myMemberId
          ? "onlyYou"
          : "noShare";
  return (
    <span className="flex-none text-[13px]" style={{ color: "var(--ink-3)" }}>
      {t(`expenseRow.${quiet}`)}
    </span>
  );
}

export function ExpenseRow({
  expense,
  payer,
  category,
  myMemberId,
  showDate = false,
  onSelect,
}: {
  expense: Expense;
  payer: Member | undefined;
  category?: Category;
  myMemberId?: string;
  /** For lists that are not grouped under day headings. */
  showDate?: boolean;
  onSelect: (expense: Expense) => void;
}) {
  // A Refund is an Expense with a negative total. It must not read as an expense.
  const isRefund = expense.total < 0;
  const mine = myMemberId !== undefined && expense.payerMemberId === myMemberId;
  const who = mine
    ? t(isRefund ? "expenseRow.youReceived" : "expenseRow.youPaid")
    : t(isRefund ? "expenseRow.received" : "expenseRow.paid", { name: payer?.nickname ?? t("member.unknown") });
  return (
    <li className="row-in">
      <button
        type="button"
        onClick={() => onSelect(expense)}
        className={`row-press flex min-h-11 w-full items-center gap-2.5 rounded-[6px] px-3 py-2.5 text-left hover:bg-[var(--paper-sunk)] ${focusRing} focus-visible:-outline-offset-2!`}
      >
        <span
          aria-hidden="true"
          className="grid size-9 flex-none place-items-center rounded-[6px] border text-[18px] leading-none"
          style={{ background: "var(--paper-sunk)", borderColor: "var(--line)", color: "var(--ink-2)" }}
        >
          {category?.icon || <Icon name="ledgers" />}
        </span>
        <span className="block min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="line-clamp-2 min-w-0 text-[15px] leading-snug font-medium break-words">
              {expense.description}
            </span>
            {isRefund && <Badge>{t("expense.refund")}</Badge>}
          </span>
          {category && <span className="sr-only">{t("expenseRow.category", { name: category.name })}</span>}
          {/* Wraps rather than cuts: only an over-long name is ever truncated. */}
          <span className="flex flex-wrap items-baseline gap-x-1 text-[13px]" style={{ color: "var(--ink-3)" }}>
            <span className="max-w-full truncate">{who}</span>
            <Amount paise={Math.abs(expense.total)} label={t("expense.total")} tone="neutral" className={inlineTotal} />
            {showDate && <span className="w-full">{formatDate(expense.paidAt)}</span>}
          </span>
        </span>
        {/* Unknown viewer (members still loading): claim nothing. */}
        {myMemberId !== undefined && <Effect expense={expense} myMemberId={myMemberId} />}
      </button>
    </li>
  );
}
