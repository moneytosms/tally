// What ONE expense did to the viewer: what they paid minus what was theirs.
// It is not a balance (settlements and other expenses are not in it), and it is
// never stored.
import type { Paise } from "~/shared/money";
import type { Expense } from "~/client/lib/queries";

export type ExpenseEffect =
  /** Signed: positive for lent, negative for borrowed. On a refund the signs keep
   *  their meaning but the words differ (you get back / you give back). */
  | { kind: "lent" | "borrowed"; paise: Paise }
  /** even: involved, nothing moves. none: not involved. pending: splits not known yet. */
  | { kind: "even" | "none" | "pending" };

export function expenseEffect(
  expense: Pick<Expense, "total" | "payerMemberId" | "splits">,
  myMemberId: string,
): ExpenseEffect {
  // An optimistic just-added row has no splits. Any number here would claim the
  // whole total was lent.
  if (expense.splits.length === 0) return { kind: "pending" };
  const paidByMe = expense.payerMemberId === myMemberId;
  const mine = expense.splits.find((s) => s.memberId === myMemberId);
  if (!paidByMe && !mine) return { kind: "none" };
  const paise = (paidByMe ? expense.total : 0) - (mine?.amount ?? 0);
  if (paise === 0) return { kind: "even" };
  return { kind: paise > 0 ? "lent" : "borrowed", paise };
}
