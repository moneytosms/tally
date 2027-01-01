// The only place a money value may reach the screen.
//
// Two invariants live here so they cannot be forgotten by a caller:
//   1. Never a bare number - a sign and a label are always rendered, and colour
//      only reinforces what the sign and the words already say.
//   2. Offline renders NO NUMBER AT ALL (SPEC §10). A wrong number about money
//      is worse than no number.
//
// `label` says WHAT the amount is ("your position", "total"). The component renders
// the direction words itself ("You owe", "Priya is owed"); callers never do.
//
// The direction words are ONLY true of a position. An expense total, a share, or
// another member's position is not the viewer's balance, so:
//   - tone="neutral" shows no direction at all - it is a magnitude.
//   - `subject` names whose position it is, and the direction is said about them.
import { formatPaise, type Paise } from "~/shared/money";
import { useOnline } from "~/client/lib/queries";
import { t } from "~/client/i18n";

export type AmountProps = {
  paise: Paise;
  /** Already localised - pass t("…"), not a key. */
  label: string;
  /** "position": a signed net position, in the owed/owe colours, with direction words. "neutral": a magnitude, e.g. an expense total. */
  tone?: "position" | "neutral";
  /** Whose position this is, when it is not the viewer's. Shown as "Priya owes".
   *  Omit for the viewer's own net; ignored entirely when tone="neutral". */
  subject?: string;
  /** Replaces the default direction words, for a signed amount that is not a balance:
   *  one expense's effect on the viewer ("You lent"), not what they owe overall. */
  words?: string;
  /** Serif hero treatment, label stacked above. */
  hero?: boolean;
  /** Label above the value, for a narrow cell. Implied by `hero`. */
  stack?: boolean;
  className?: string;
};

export function Amount({
  paise,
  label,
  tone = "position",
  subject,
  words,
  hero = false,
  stack = false,
  className = "",
}: AmountProps) {
  const online = useOnline();
  const direction = paise > 0 ? "positive" : paise < 0 ? "negative" : "zero";
  // Direction replaces the visible label for a position. Offline shows no amount,
  // so it shows no direction either - the label stays visible instead.
  const directionText =
    tone === "neutral" || !online
      ? ""
      : words !== undefined
        ? words
        : subject
          ? t(`amount.visible.their.${direction}`, { name: subject })
          : t(`amount.visible.${direction}`);
  const sign = tone === "neutral" ? (paise < 0 ? "−" : "") : { positive: "+", negative: "−", zero: "±" }[direction];
  const color =
    tone === "neutral"
      ? "var(--ink)"
      : direction === "positive"
        ? "var(--owed)"
        : direction === "negative"
          ? "var(--owe)"
          : "var(--ink-2)";
  const smallText = hero ? "text-[14px]" : "text-[13px]";
  const stacked = hero || stack;

  return (
    <span
      className={`inline-flex ${stacked ? "flex-col items-start gap-1" : "flex-wrap items-baseline gap-x-1.5"} ${className}`}
    >
      <span
        className={`${smallText} leading-tight ${directionText ? "sr-only" : ""}`}
        style={{ color: "var(--ink-3)" }}
      >
        {label}
      </span>
      {directionText && (
        <span className={`${smallText} leading-tight`} style={{ color: "var(--ink-2)" }}>
          {directionText}
        </span>
      )}
      <span
        className={`whitespace-nowrap ${hero ? "serif tnum text-[38px] leading-none font-medium tracking-[-0.02em]" : "tnum text-[16px]"}`}
        style={{ color: online ? color : "var(--ink-3)" }}
      >
        {online ? (
          <>
            <span aria-hidden="true" className={hero ? "mr-0.5 font-normal" : ""}>
              {sign}
            </span>
            {hero ? <HeroFigure text={formatPaise(Math.abs(paise))} /> : formatPaise(Math.abs(paise))}
          </>
        ) : (
          t("offline.noAmount")
        )}
      </span>
    </span>
  );
}

/** Hero typesetting: the rupees carry the figure, the paise step back to a
 *  smaller size, like a ledger book's pence column. Same colour, same text. */
function HeroFigure({ text }: { text: string }) {
  const dot = text.lastIndexOf(".");
  if (dot < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, dot)}
      <span className="text-[0.55em] tracking-normal">{text.slice(dot)}</span>
    </>
  );
}
