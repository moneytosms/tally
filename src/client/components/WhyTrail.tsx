// "why?" - the trail behind a suggested transfer. SPEC §6 calls this a
// requirement, not a nicety: it is the answer to the complaint that always-on
// simplification reliably produces.
//
// <details> is keyboard reachable and announced as a disclosure with no JS.
//
// The trail is computed SERVER-SIDE and arrives on the transfer (see
// trailFor in src/server/routes/balances.ts). It has to be: the client's
// expense list cannot see settlements, so a trail built here could only ever
// list gross expenses and would disagree with the very number it sits under
// the moment anyone settled partially. Every row that moved money between
// these two people is in it, signed, including the settlements.
//
// transferPlan() is a greedy net-position simplification: a suggested transfer
// can still legitimately be between two people who share nothing at all. That
// is what `explained` distinguishes - a trail that accounts for the whole
// amount says so by saying nothing, and anything short of it says so out loud
// rather than implying the list is complete.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { expenseHref } from "~/client/routes/LedgerDetail";
import { Amount } from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import type { TrailRow } from "~/client/lib/queries";
import { formatDate } from "~/client/lib/format";
import { t } from "~/client/i18n";

/** The disclosure summary, shared with SettleUp's direct-debts disclosure: looks like a ghost sm Button. */
export const disclosureSummaryClass = `inline-flex min-h-11 cursor-pointer list-none items-center rounded-[7px] border px-3 text-[14px] font-medium ${focusRing}`;

/** Signed paise the trail accounts for, from the transfer's own direction:
 *  positive is "part of why `from` owes `to`". */
export function trailNet(rows: TrailRow[]): number {
  return rows.reduce((sum, r) => sum + r.amount, 0);
}

/** Does the trail account for the whole suggested amount? Only then is the list
 *  the complete answer to "why?". */
export function fullyExplained(rows: TrailRow[], amount: number): boolean {
  return rows.length > 0 && trailNet(rows) === amount;
}

/** The disclosure. Uncontrolled unless `open` is given: then the caller owns it
 *  and hears each change through `onToggle`. */
export function WhyTrail({
  ledgerId,
  fromName,
  toName,
  amount,
  trail,
  open,
  onToggle,
  children,
}: {
  ledgerId?: string;
  fromName: string;
  toName: string;
  amount: number;
  trail: TrailRow[];
  open?: boolean;
  children?: ReactNode;
  onToggle?: (open: boolean) => void;
}) {
  return (
    <details className="group mt-1" open={open} onToggle={(e) => onToggle?.(e.currentTarget.open)}>
      <summary
        className={`inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[6px] text-[14px] font-medium text-[var(--moss)] hover:underline ${focusRing}`}
        aria-label={t("settle.receipt.whyFor", { from: fromName, to: toName })}
      >
        <span aria-hidden="true" className="group-open:rotate-90">
          ›
        </span>
        {t("settle.receipt.why")}
      </summary>
      <TrailList ledgerId={ledgerId} fromName={fromName} toName={toName} amount={amount} trail={trail} />
      {children}
    </details>
  );
}

/** The trail rows, always expanded. WhyTrail wraps them in a disclosure; the
 *  printed settle report shows them straight. */
export function TrailList({
  ledgerId,
  fromName,
  toName,
  amount,
  trail,
}: {
  ledgerId?: string;
  fromName: string;
  toName: string;
  amount: number;
  trail: TrailRow[];
}) {
  return trail.length === 0 ? (
    <p className="py-2 text-[13px] text-[var(--ink-3)]">{t("settle.receipt.indirect")}</p>
  ) : (
    <>
      <ul className="border-y border-[var(--line-2)]">
        {trail.map((r) => {
          // The sign already says who paid: a row that adds to what `from`
          // owes came from `to`'s pocket, and vice versa.
          const payer = r.amount > 0 ? toName : fromName;
          return (
            <li
              key={`${r.kind}-${r.id}`}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-3 last:border-b-0"
              style={{ borderColor: "var(--line)" }}
            >
              <span className="min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]">
                <span className="block text-[14px] font-medium">
                  {r.kind === "settlement" ? (
                    t("settle.trailSettlement")
                  ) : ledgerId && r.expenseId ? (
                    <Link
                      className={`inline-block py-1 underline underline-offset-4 ${focusRing}`}
                      to={expenseHref(ledgerId, r.expenseId)}
                    >
                      {r.description}
                    </Link>
                  ) : (
                    r.description
                  )}
                </span>
                <span className="block text-[13px] text-[var(--ink-3)]">
                  {t("settle.trailMeta", {
                    date: formatDate(r.at),
                    by:
                      r.kind === "settlement"
                        ? t("settle.trailSettledBy", { name: payer })
                        : t("expense.paidByName", { name: payer }),
                  })}
                </span>
              </span>
              {/* Sign is from the payer-of-the-transfer's side: negative = they
                      owe it. `subject` makes the spoken direction match - this is
                      never the viewer's own balance. */}
              <Amount paise={-r.amount} label={t("settle.trailShare", { name: fromName })} subject={fromName} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
        <span className="text-[14px] font-medium [overflow-wrap:anywhere]">
          {t("settle.receipt.directNet", { from: fromName, to: toName })}
        </span>
        <Amount paise={-trailNet(trail)} label={t("settle.netPosition")} subject={fromName} />
      </div>
      {!fullyExplained(trail, amount) && (
        <p className="py-2 text-[13px] text-[var(--ink-3)]">{t("settle.trailSimplified")}</p>
      )}
    </>
  );
}
