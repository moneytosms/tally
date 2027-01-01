// Split modes, per-participant values, and a live preview of the resolved paise.
//
// The maths is NOT here. `resolveSplits` in ~/shared/money owns it, including the
// rounding rule; this file only collects input and renders what that returns.
//
// The rupee-string parsers live here too because this is the module that owns the
// money input path. ExpenseForm and SettleUp import them (a separate lib file
// isn't mine to add, and a cycle back through ExpenseForm would be worse).
import { formatPaise, resolveSplits, type SplitMode } from "~/shared/money";
import { Amount, Avatar, Card, Field, Input, Segmented } from "~/client/components/ui";
import { useOnline } from "~/client/lib/queries";
import { t } from "~/client/i18n";

export type SplitParticipant = { memberId: string; name: string };

/** Rupees typed by a human -> integer paise. String surgery only: `Number(x) * 100`
 *  is a float in the money path and turns 32.99 into 3298.9999999999995.
 *  Returns null for anything that isn't an amount. */
export function rupeesToPaise(input: string): number | null {
  const s = input.trim().replace(/[,\s]/g, "").replace(/^−/, "-");
  const m = /^(-?)(\d*)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m || (!m[2] && m[3] === undefined)) return null;
  const paise = Number(m[2] || "0") * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -paise : paise;
}

/** Integer paise -> "1234.56", by string construction. Never `paise / 100`. */
export function paiseToRupeeString(paise: number): string {
  const abs = Math.abs(paise);
  return `${paise < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Raw text per participant -> the numbers resolveSplits wants. NaN is deliberate:
 *  it fails resolveSplits' integer check rather than silently becoming 0. */
export function splitValues(
  mode: SplitMode,
  participants: SplitParticipant[],
  raw: Record<string, string>,
): number[] | undefined {
  if (mode === "equal") return undefined;
  return participants.map((p) => {
    const text = (raw[p.memberId] ?? "").trim();
    if (mode === "exact") return rupeesToPaise(text) ?? NaN;
    return /^\d+$/.test(text) ? Number(text) : NaN;
  });
}

const errorKeys: Array<[RegExp, string]> = [
  [/exact splits/, "expense.error.exactSum"],
  [/percents must sum/, "expense.error.percentSum"],
  [/value per participant|integers/, "expense.error.numbers"],
  [/positive/, "expense.error.positiveValue"],
  [/one participant/, "expense.error.noParticipants"],
  [/out of range/, "expense.error.tooLarge"],
  [/total must be/, "expense.error.amount"],
];

export type PreviewInput = {
  total: number;
  mode: SplitMode;
  payerIndex: number;
  participants: SplitParticipant[];
  raw: Record<string, string>;
};

/** What is wrong with the per-person entries, before the maths is asked. Blank
 *  (and, in exact, 0) means "not filled in yet", which is not a mistake: there is
 *  no zero share, so nothing here ever turns one into a saved split. */
function entryProblem({ total, mode, participants, raw }: PreviewInput): string | null {
  if (mode === "equal" || total === 0) return null;
  const missing: string[] = [];
  let entered = 0;
  let opposite = false;
  for (const p of participants) {
    const text = (raw[p.memberId] ?? "").trim();
    if (!text) {
      missing.push(p.name);
    } else if (mode === "exact") {
      const paise = rupeesToPaise(text);
      if (paise === null) return t("expense.error.exactFormat");
      if (paise * Math.sign(total) < 0) opposite = true;
      if (paise === 0) missing.push(p.name);
      entered += paise;
    } else {
      if (/^[-−]/.test(text)) return t("expense.error.negative");
      if (!/^\d+$/.test(text)) return t("expense.error.numbers");
      if (Number(text) === 0) return t("expense.error.positiveValue");
      entered += Number(text);
    }
  }
  // An entry against the total's sign is usually a slip, but the split is valid if it still adds up.
  if (opposite && (missing.length > 0 || entered !== total))
    return t(total < 0 ? "expense.error.refundSign" : "expense.error.negative");
  if (missing.length === 0) return null;
  // Already adds up, so the empty ones are meant to get nothing: say who to take out.
  const target = mode === "exact" ? total : mode === "percent" ? 100 : null;
  return entered === target
    ? t("expense.error.leaveOut", { names: missing.join(", ") })
    : t("expense.error.incomplete");
}

/** Problems that mean "keep typing", not "that is wrong". They block submit and
 *  are named beside it, but draw no red on the split itself; for the two sums the
 *  left/over line below the rows already gives the figure. */
const unfinished = ["expense.error.incomplete", "expense.error.exactSum", "expense.error.percentSum"];

/** The single source of truth for "is this expense saveable, and what will it store".
 *  ExpenseForm calls it to gate submit; SplitEditor calls it to draw the preview. */
export function preview(input: PreviewInput): { splits: number[] } | { error: string } {
  const { total, mode, payerIndex, participants, raw } = input;
  const problem = participants.length > 0 ? entryProblem(input) : null;
  if (problem) return { error: problem };
  try {
    return {
      splits: resolveSplits({
        total,
        mode,
        participantCount: participants.length,
        payerIndex,
        values: splitValues(mode, participants, raw),
      }),
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const hit = errorKeys.find(([re]) => re.test(message));
    return { error: t(hit ? hit[1] : "expense.error.split") };
  }
}

/** How far a split is from fully allocated while the user is still typing.
 *  `null` means nothing to show: `equal` has no per-person entry, and a split
 *  that already matches has nothing left to flag (issue #37).
 *
 *  exact/percent: summed directly from the raw entries - the same kind of
 *  arithmetic `splitValues` does, just tolerant of blanks (0, not an error)
 *  since this runs on every keystroke, not just a complete split.
 *
 *  shares: no direct sum makes sense (shares don't need to add to anything).
 *  Instead this reuses `preview()` - the exact resolution the save path
 *  computes - and diffs its resolved paise against the total. That diff is
 *  always 0 once shares resolve at all (resolveSplits' remainder always lands
 *  on a participant), so this only ever reports something while entries are
 *  still incomplete or invalid, which `preview` already flags as an error. */
export function remainingToAllocate(input: PreviewInput): { unit: "paise" | "percent"; amount: number } | null {
  const { total, mode, participants, raw } = input;
  if (mode === "equal") return null;

  if (mode === "shares") {
    const result = preview(input);
    if (!("splits" in result)) return null;
    const amount = total - result.splits.reduce((a, b) => a + b, 0);
    return amount === 0 ? null : { unit: "paise", amount };
  }

  const entered = participants.reduce((sum, p) => {
    const text = (raw[p.memberId] ?? "").trim();
    const value = mode === "exact" ? rupeesToPaise(text) : /^\d+$/.test(text) ? Number(text) : null;
    return sum + (value ?? 0);
  }, 0);
  const target = mode === "percent" ? 100 : total;
  const amount = target - entered;
  return amount === 0 ? null : { unit: mode === "percent" ? "percent" : "paise", amount };
}

/** Per-person text only means something in the mode it was typed in ("250" is
 *  rupees in exact, a weight in shares), so switching mode starts those inputs empty. */
export function rawForMode(from: SplitMode, to: SplitMode, raw: Record<string, string>): Record<string, string> {
  return from === to ? raw : {};
}

const modes: SplitMode[] = ["equal", "exact", "shares", "percent"];

/**
 * The answer to "so what do I owe", in one line, for the case where one line is
 * the whole truth: an equal split that divides exactly.
 *
 * It is deliberately NOT used when the shares differ. Odd paise go to the payer,
 * so "₹33.33 each" across three people on ₹100 is a wrong number about money -
 * and a wrong number is the one thing this app does not do. That case falls back
 * to the per-person list, which shows the ₹33.34 too.
 */
function PerHead({ each, count }: { each: number; count: number }) {
  return (
    <Card className="flex items-baseline justify-between gap-3">
      <Amount paise={each} label={t("expense.splitEvenly")} tone="neutral" />
      <span className="flex-none text-[13px]" style={{ color: "var(--ink-3)" }}>
        {t("expense.selectedCount", { count })}
      </span>
    </Card>
  );
}

export function SplitEditor({
  total,
  mode,
  payerIndex,
  participants,
  raw,
  onModeChange,
  onRawChange,
}: PreviewInput & {
  onModeChange: (mode: SplitMode) => void;
  onRawChange: (raw: Record<string, string>) => void;
}) {
  const result = preview({ total, mode, payerIndex, participants, raw });
  const splits = "splits" in result ? result.splits : undefined;
  // A blank amount is not a split error - the amount field says that itself.
  const error =
    total !== 0 && "error" in result && !unfinished.some((key) => t(key) === result.error) ? result.error : undefined;
  const online = useOnline();
  // Before there is an amount, there is nothing for rupee entries to be over.
  const left = remainingToAllocate({ total, mode, payerIndex, participants, raw });
  const remaining = left && (left.unit === "percent" || total !== 0) ? left : null;
  // A refund counts downwards, so "over" is past the total on its own side of zero.
  const over = remaining !== null && remaining.amount * (remaining.unit === "paise" ? Math.sign(total) : 1) < 0;
  const isRefund = total < 0;
  const unit = t(`expense.value.${mode}`);
  // "Equal" is the mode; "even" is whether it actually came out that way.
  const evenSplit =
    mode === "equal" && splits !== undefined && splits.length > 0 && splits.every((s) => s === splits[0]);
  // Equal with no amount yet: no share to show and nothing to type, so no list.
  const equalPending = mode === "equal" && splits === undefined;

  return (
    <section className="mb-3">
      {/* The amount field above already shows the total, so no card repeats it. */}
      {isRefund && (
        <p className="mb-3 text-[13px]" style={{ color: "var(--ink-2)" }}>
          {t("expense.refundNote")}
        </p>
      )}

      {/* Field carries the split-level error so it is announced with the section
          it belongs to. role=group, not a nested control, so the <label> has
          nothing to steal focus to. */}
      <Field label={t("expense.split")} error={error}>
        {/* One choice of four, so one joined control. */}
        <Segmented
          label={t("expense.split")}
          options={modes.map((m) => ({ value: m, label: t(`expense.splitMode.${m}`) }))}
          value={mode}
          onChange={(m) => {
            onRawChange(rawForMode(mode, m, raw));
            onModeChange(m);
          }}
        />
      </Field>

      {/* An even split has nothing to type and nothing to compare, so one line
          says all of it. Everything else - the other modes, and an equal split
          with a remainder - still needs the per-person list. Membership is the
          picker's job now, so no row carries a remove button. */}
      {evenSplit ? (
        <PerHead each={splits?.[0] ?? 0} count={participants.length} />
      ) : equalPending ? null : (
        <ul
          className="rounded-[7px] border px-3.5 py-1"
          style={{ background: "var(--paper-2)", borderColor: "var(--line)" }}
        >
          {participants.map((p, i) => (
            <li
              key={p.memberId}
              className="flex items-center gap-2.5 border-b py-2 last:border-b-0"
              style={{ borderColor: "var(--line)" }}
            >
              <Avatar name={p.name} />
              <span className="min-w-0 flex-1 truncate text-[15px]">{p.name}</span>
              {/* An equal split reaches this list only to SHOW an uneven
                  remainder. There is nothing to type in that mode. */}
              {mode !== "equal" && (
                <span className="w-[104px] flex-none">
                  <Input
                    inputMode="decimal"
                    value={raw[p.memberId] ?? ""}
                    aria-label={`${p.name} - ${unit}`}
                    onChange={(e) => onRawChange({ ...raw, [p.memberId]: e.target.value })}
                  />
                </span>
              )}
              <span className="w-[92px] flex-none text-right">
                {splits ? (
                  <Amount paise={splits[i] ?? 0} label={t("expense.shareLabel")} tone="neutral" />
                ) : (
                  <span className="text-[13px]" style={{ color: "var(--ink-3)" }}>
                    {t("expense.sharePending")}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {/* Only worth saying when there IS a remainder to explain. On an even
          split it is a warning about something that did not happen. */}
      {!evenSplit && !equalPending && (
        <p className="mt-1.5 text-[13px]" style={{ color: "var(--ink-3)" }}>
          {t("expense.remainderNote")}
        </p>
      )}

      {/* Display-only: submit is gated by `preview` (issue #37). Disappears the
          instant allocation matches the total. */}
      {remaining && (
        <p role="status" className="mt-1.5 text-[13px]" style={{ color: over ? "var(--clay)" : "var(--ink-2)" }}>
          {/* Offline: the word, never the number (SPEC §10). */}
          {online
            ? t(over ? "expense.overAllocated" : "expense.remainingToAllocate", {
                amount:
                  remaining.unit === "percent"
                    ? `${Math.abs(remaining.amount)}%`
                    : formatPaise(Math.abs(remaining.amount)),
              })
            : t(over ? "expense.overAllocatedOffline" : "expense.remainingOffline")}
        </p>
      )}
    </section>
  );
}
