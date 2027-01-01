// Generated initials on a squircle. No image upload, no storage, no gravatar.
import { ledgerColorVar, type LedgerColor } from "./LedgerMark";

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase() || "?";

// Identity only, drawn from the ledger colours: none of them is the owed or owe colour.
const TINTS = ["sky", "plum", "clay", "rose", "moss", "ochre"] as const satisfies readonly LedgerColor[];

/** The same name always gets the same colour, on every screen. */
export function avatarColor(name: string): LedgerColor {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return TINTS[hash % TINTS.length]!;
}

export function Avatar({ name, size = 29 }: { name: string; size?: number }) {
  const tint = ledgerColorVar(avatarColor(name));
  return (
    <span
      aria-hidden="true"
      className="grid flex-none place-items-center rounded-[6px] border text-[12px] font-semibold"
      style={{
        width: size,
        height: size,
        borderColor: tint?.solid,
        background: tint?.wash,
        color: "var(--ink)",
      }}
    >
      {initials(name)}
    </span>
  );
}
