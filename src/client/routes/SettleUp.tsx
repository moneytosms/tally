// Settle up. SPEC §6: the payer declares, the payee is notified, not asked, and
// the balance moves on declaration.
//
// The manual path is a peer of the UPI path, never behind it - a missing UPI app
// is a silent, undetectable no-op, so nothing may depend on the link opening.
//
// This screen is the one place a member checks the arithmetic by hand: every
// figure comes from the server, and the only sum computed here is the visible
// check line over net positions. Nothing here changes a calculation.
//
// Order: summary, who pays whom (the action), the graph, net positions (collapsed),
// settlements recorded, export. Each figure appears once, except the graph, which
// is a second view of the same transfers.
import { useRef, useState } from "react";
import { useParams } from "react-router";
import {
  Amount,
  Avatar,
  Button,
  buttonClass,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Icon,
  Input,
  Notice,
  Rupees,
  ScreenSkeleton,
  SectionHeading,
  Segmented,
  Sheet,
  Skeleton,
  pushToast,
} from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import { ExportSheet } from "~/client/components/ExportSheet";
import { SettleGraph, type Selection } from "~/client/components/SettleGraph";
import { WhyTrail, TrailList, disclosureSummaryClass, fullyExplained } from "~/client/components/WhyTrail";
import { paiseToRupeeString, rupeesToPaise } from "~/client/components/SplitEditor";
import { formatPaise } from "~/shared/money";
import { formatDate } from "~/client/lib/format";
import {
  useBalances,
  useCreateSettlement,
  useCrossLedgerBalances,
  useExpenseSearch,
  useLedger,
  useMe,
  useMembers,
  useNudge,
  useOnline,
} from "~/client/lib/queries";
import { ApiError } from "~/client/lib/api";
import { groupTransfers } from "./settlementState";
import { t } from "~/client/i18n";

export type SettleMethod = "upi" | "manual" | "forgiven";

/** Partial settles are first-class: anything above zero and up to the suggestion. */
export function settleAmount(raw: string, suggested: number): { paise: number } | { error: string } {
  const paise = rupeesToPaise(raw);
  if (paise === null || paise <= 0) return { error: t("settle.errorAmount") };
  if (paise > suggested) return { error: t("settle.errorTooMuch") };
  return { paise };
}

/** `am` is rupees with two decimals, built from the integer paise as a string.
 *  Never `paise / 100` - this is the money path. */
export function upiLink(input: { vpa: string; name: string; paise: number; note?: string }): string {
  const q = [
    `pa=${encodeURIComponent(input.vpa)}`,
    `pn=${encodeURIComponent(input.name)}`,
    `am=${paiseToRupeeString(input.paise)}`,
    "cu=INR",
  ];
  if (input.note) q.push(`tn=${encodeURIComponent(input.note)}`);
  return `upi://pay?${q.join("&")}`;
}

type PaymentMethod = Exclude<SettleMethod, "forgiven">;

/** A link is a hand-off only. Neither visiting it nor coming back records a payment. */
export function PaymentChoice({
  method,
  onChange,
  vpa,
  name,
  paise,
  disabled,
}: {
  method: PaymentMethod;
  onChange: (m: PaymentMethod) => void;
  vpa: string | null;
  name: string;
  paise: number | null;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="mb-4 min-w-0 border-b border-[var(--line)] pb-4">
      <legend className="text-[14px] font-medium">{t("settle.methodLabel")}</legend>
      <div className="flex flex-wrap gap-x-5">
        {(["upi", "manual"] as const).map((m) => (
          <label key={m} className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px]">
            <input
              type="radio"
              name="settle-method"
              className={`size-4 accent-[var(--moss)] ${focusRing}`}
              checked={method === m}
              onChange={() => onChange(m)}
            />
            {t(`settle.method.${m}`)}
          </label>
        ))}
      </div>
      {method === "upi" && !vpa && (
        <p className="text-[14px] text-[var(--ink-2)]">{t("settle.receipt.upiUnavailable")}</p>
      )}
      {method === "upi" && vpa && !disabled && paise !== null && (
        <>
          <a
            href={upiLink({ vpa, name, paise, note: t("app.name") })}
            className={buttonClass({ variant: "ghost", block: true })}
          >
            {t("settle.openUpi")}
          </a>
          <p className="mt-2 text-[14px] text-[var(--ink-2)]">{t("settle.receipt.handoff")}</p>
        </>
      )}
    </fieldset>
  );
}

/** The viewer's own position first, then everyone else by name. */
export function sortPositions<T extends { memberId: string; name: string }>(rows: T[], viewerId?: string): T[] {
  return [...rows].sort((a, b) =>
    a.memberId === viewerId ? -1 : b.memberId === viewerId ? 1 : a.name.localeCompare(b.name),
  );
}

/** Transfers the viewer pays come first; the rest keep the server's order. */
export function sortTransfers<T extends { fromMemberId: string }>(rows: T[], viewerId?: string): T[] {
  return [...rows].sort((a, b) => Number(b.fromMemberId === viewerId) - Number(a.fromMemberId === viewerId));
}

/** Integer paise, so exact. Zero when the server's net positions balance. */
export function netSum(positions: Array<{ net: number }>): number {
  return positions.reduce((sum, p) => sum + p.net, 0);
}

type Transfer = { fromMemberId: string; toMemberId: string; amount: number };
type TransferKey = { fromMemberId: string; toMemberId: string };

/** Identity of a transfer or direct debt: its payer and payee. */
export function pairKey(key: TransferKey): string {
  return `${key.fromMemberId}>${key.toMemberId}`;
}

/** The open transfer, looked up fresh: if it was settled elsewhere it is gone, so the sheet closes. */
export function activeTransfer<T extends TransferKey>(transfers: T[], key: TransferKey | null): T | null {
  if (!key) return null;
  return transfers.find((tr) => tr.fromMemberId === key.fromMemberId && tr.toMemberId === key.toMemberId) ?? null;
}

/** Why a suggested transfer exists when its own trail does not explain it: the
 *  direct debts around its payer and payee. The transfer's own pair is left out,
 *  since a direct debt is the trail, not a reroute. */
export function reroutedReason<P extends { fromMemberId: string; toMemberId: string; amount: number }>(
  transfer: TransferKey,
  pairs: P[],
): { payerOwes: P[]; payeeOwed: P[] } {
  const others = pairs.filter(
    (p) => !(p.fromMemberId === transfer.fromMemberId && p.toMemberId === transfer.toMemberId),
  );
  return {
    payerOwes: others.filter((p) => p.fromMemberId === transfer.fromMemberId),
    payeeOwed: others.filter((p) => p.toMemberId === transfer.toMemberId),
  };
}

/** One plain sentence per member. Repeats the name rather than using pronouns. */
export function memberLine(p: {
  name: string;
  paid: number;
  share: number;
  settledOut: number;
  settledIn: number;
  net: number;
}): string {
  const out = p.settledOut !== 0 ? t("settle.graph.sentenceSettledOut", { amount: formatPaise(p.settledOut) }) : "";
  const inn = p.settledIn !== 0 ? t("settle.graph.sentenceSettledIn", { amount: formatPaise(p.settledIn) }) : "";
  const outcome =
    p.net > 0
      ? t("settle.graph.outcomeOwed", { name: p.name, amount: formatPaise(p.net) })
      : p.net < 0
        ? t("settle.graph.outcomeOwes", { name: p.name, amount: formatPaise(-p.net) })
        : t("settle.graph.outcomeSettled", { name: p.name });
  const base = t("settle.graph.sentence", {
    name: p.name,
    paid: formatPaise(p.paid),
    share: formatPaise(p.share),
  });
  return t("settle.graph.sentenceFull", { base, out, inn, outcome });
}

/** A reminder to whoever owes me. The endpoint and its 12-hour server-side rate
 *  limit already existed; nothing in the UI ever called it. Guests have no user,
 *  so there is nobody to notify - the button is simply absent for them. */
function Nudge({ ledgerId, toUserId }: { ledgerId: string; toUserId: string | null }) {
  const nudge = useNudge();
  if (toUserId === null) return null;

  const message = nudge.isSuccess
    ? t("notifications.nudgeSent")
    : nudge.error instanceof ApiError && nudge.error.code === "too_soon"
      ? t("notifications.nudgeTooSoon")
      : nudge.error
        ? t("error.generic")
        : "";

  return (
    <div className="mt-2 flex items-center gap-2.5">
      <Button
        size="sm"
        variant="ghost"
        disabled={nudge.isPending || nudge.isSuccess}
        onClick={() => nudge.mutate({ ledgerId, toUserId })}
      >
        {t("notifications.nudge")}
      </Button>
      <span role="status" aria-live="polite" className="text-[13px] text-[var(--ink-3)]">
        {message}
      </span>
    </div>
  );
}

/** Mounted only when a member is selected, so the expense list is fetched lazily. */
function MemberExpenses({ ledgerId, memberId, name }: { ledgerId: string; memberId: string; name: string }) {
  const expenses = useExpenseSearch(ledgerId, { memberId });
  if (expenses.isPending || expenses.isPlaceholderData)
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  if (expenses.isError)
    return (
      <p role="alert" className="text-[13px] text-[var(--clay)]">
        {t("settle.graph.loadFailed")}
      </p>
    );
  if (expenses.data.length === 0)
    return <p className="text-[13px] text-[var(--ink-3)]">{t("settle.graph.noExpenses", { name })}</p>;
  return (
    <ul>
      {expenses.data.map((e) => {
        const share = e.splits.find((s) => s.memberId === memberId);
        return (
          <li
            key={e.id}
            className="flex items-start justify-between gap-3 border-b py-2 last:border-b-0"
            style={{ borderColor: "var(--line)" }}
          >
            <div className="min-w-0">
              <div className="truncate text-[15px]">{e.description}</div>
              <div className="text-[13px] text-[var(--ink-3)]">{formatDate(e.paidAt)}</div>
            </div>
            <div className="flex flex-none flex-col items-end gap-1">
              {e.payerMemberId === memberId && (
                <Amount paise={e.total} label={t("settle.graph.paidLabel")} tone="neutral" />
              )}
              {share && <Amount paise={share.amount} label={t("settle.graph.shareLabel")} tone="neutral" />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const viewOptions: { value: "plan" | "direct"; label: string }[] = [
  { value: "plan", label: t("settle.graph.planView") },
  { value: "direct", label: t("settle.graph.directView") },
];

export default function SettleUp() {
  const { ledgerId = "" } = useParams();
  const balances = useBalances(ledgerId);
  const members = useMembers(ledgerId);
  const me = useMe();
  const friends = useCrossLedgerBalances();
  const create = useCreateSettlement(ledgerId);

  const ledger = useLedger(ledgerId);
  const [activeKey, setActiveKey] = useState<TransferKey | null>(null);
  const [amountRaw, setAmountRaw] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("manual");
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState("");
  const [confirmWriteOff, setConfirmWriteOff] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const online = useOnline();
  const [mapOpen, setMapOpen] = useState(false);
  const submitting = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [view, setView] = useState<"plan" | "direct">("plan");
  const [selection, setSelection] = useState<Selection | null>(null);
  // Transfer-plan "why?" disclosures that are open. The selected-arrow panel
  // defers to an open one rather than repeating its trail.
  const [openTrails, setOpenTrails] = useState<ReadonlySet<string>>(() => new Set());

  const roster = members.data ?? [];
  const member = (id: string) => roster.find((m) => m.id === id);
  const myMemberId = roster.find((m) => m.userId === me.data?.id)?.id;
  const vpaOf = (id: string) => {
    const userId = member(id)?.userId;
    return userId ? ((friends.data ?? []).find((f) => f.userId === userId)?.vpa ?? null) : null;
  };

  // Any input change makes the last failure stale.
  const changeAmount = (raw: string) => {
    setAmountRaw(raw);
    setFailure("");
  };
  const changeMethod = (m: PaymentMethod) => {
    setMethod(m);
    setFailure("");
  };
  const setTrailOpen = (key: string, isOpen: boolean) =>
    setOpenTrails((prev) => {
      const next = new Set(prev);
      if (isOpen) next.add(key);
      else next.delete(key);
      return next;
    });

  const open = (tr: Transfer) => {
    setConfirmWriteOff(false);
    setUnconfirmed(false);
    setActiveKey({ fromMemberId: tr.fromMemberId, toMemberId: tr.toMemberId });
    setAmountRaw(paiseToRupeeString(tr.amount));
    setMethod(vpaOf(tr.toMemberId) ? "upi" : "manual");
    setNote("");
    setFailure("");
  };

  if (!online) return <EmptyState title={t("offline.title")} body={t("offline.body")} />;
  if (balances.isPending) return <ScreenSkeleton />;
  if (balances.isError)
    return (
      <EmptyState
        title={t("error.generic")}
        body={t("error.network")}
        action={
          <Button variant="ghost" onClick={() => void balances.refetch()}>
            {t("action.retry")}
          </Button>
        }
      />
    );

  const { positions, transfers, pairs, settlements, totals } = balances.data;
  // Server names are authoritative here, including for members who have left.
  const name = (id: string) =>
    positions.find((p) => p.memberId === id)?.name || member(id)?.nickname || t("member.unknown");
  const idle = roster.filter((m) => !positions.some((p) => p.memberId === m.id));
  const sum = netSum(positions);
  const archived = Boolean(ledger.data?.archivedAt);
  const unavailable = archived || !ledger.data || ledger.isError || balances.fetchStatus !== "idle" || create.isPending;

  const active = activeTransfer(transfers, activeKey);
  // Settled elsewhere: forget the key, so the same pair later doesn't reopen this sheet.
  if (activeKey && !active) setActiveKey(null);
  const payeeVpa = active && !friends.isError && !members.isError ? vpaOf(active.toMemberId) : null;
  // How it was paid is a record, so UPI is always selectable. Only the
  // "Open UPI app" shortcut needs the payee's VPA.
  const shown = method;
  const parsed = active ? settleAmount(amountRaw, active.amount) : null;
  const paise = parsed && "paise" in parsed ? parsed.paise : null;
  const sheetTitle = active ? t("settle.pays", { from: name(active.fromMemberId), to: name(active.toMemberId) }) : "";

  if (confirmWriteOff && (!active || paise === null || archived)) setConfirmWriteOff(false);
  const groups = groupTransfers(transfers, myMemberId);

  const named = sortPositions(
    positions.map((p) => ({ ...p, name: name(p.memberId) })),
    myMemberId,
  );
  const edges = view === "plan" ? transfers : pairs;
  const edgeSel =
    selection?.kind === "edge"
      ? (edges.find((e) => e.fromMemberId === selection.fromMemberId && e.toMemberId === selection.toMemberId) ?? null)
      : null;
  const memberSel =
    selection?.kind === "member" ? (named.find((p) => p.memberId === selection.memberId) ?? null) : null;
  // Gone from this view or data: forget it, so it cannot reappear later (same pattern as activeKey).
  if (selection && !edgeSel && !memberSel) setSelection(null);
  const trailOf = edgeSel?.trail ?? [];
  const trailShownAbove = view === "plan" && edgeSel !== null && openTrails.has(pairKey(edgeSel));
  const rerouted =
    view === "plan" && edgeSel && !fullyExplained(trailOf, edgeSel.amount) ? reroutedReason(edgeSel, pairs) : null;
  const showRerouted = rerouted !== null && rerouted.payerOwes.length + rerouted.payeeOwed.length > 0;

  async function record(paymentMethod: SettleMethod) {
    if (!active || paise === null || submitting.current || unavailable || unconfirmed) return;
    submitting.current = true;
    setFailure("");
    try {
      await create.mutateAsync({
        fromMemberId: active.fromMemberId,
        toMemberId: active.toMemberId,
        amount: paise,
        method: paymentMethod,
        note: note.trim() || null,
      });
      setActiveKey(null);
      pushToast(t("settle.recorded"), "success");
    } catch (err) {
      if (err instanceof ApiError && err.code === "offline") setFailure(t("offline.body"));
      else if (err instanceof ApiError && err.status >= 400 && err.status < 500) setFailure(t("settle.failed"));
      else {
        // A lost response is not proof the write failed. Require review of
        // the refreshed transfer plan before another submission.
        setUnconfirmed(true);
        pushToast(t("settle.receipt.uncertain"), "error");
        await balances.refetch();
      }
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      {archived && (
        <div className="mb-2">
          <Notice>{t("settle.archivedNote")}</Notice>
        </div>
      )}

      {transfers.length === 0 && (
        <div className="mt-2">
          <EmptyState title={t("settle.allSettled")} body={t("settle.allSettledBody")} />
        </div>
      )}

      {groups.map((group) => (
        <section key={group.heading}>
          <SectionHeading>{t(group.heading)}</SectionHeading>
          <ul className="divide-y divide-[var(--line)] border-y border-[var(--line-2)]">
            {group.rows.map((tr) => {
              const mine = tr.fromMemberId === myMemberId;
              const incoming = tr.toMemberId === myMemberId;
              const key = pairKey(tr);
              const indirect = !fullyExplained(tr.trail ?? [], tr.amount);
              const context = indirect && openTrails.has(key) ? reroutedReason(tr, pairs) : null;
              const from = name(tr.fromMemberId),
                to = name(tr.toMemberId);
              const direction = mine
                ? t("settle.receipt.youPay", { name: to })
                : incoming
                  ? t("settle.receipt.paysYou", { name: from })
                  : t("settle.pays", { from, to });
              return (
                <li key={key} className="py-4 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-[1_1_12rem]">
                      <h3 className={mine || incoming ? "text-[19px] font-semibold" : "text-[16px] font-medium"}>
                        {direction}
                      </h3>
                      <Amount
                        paise={tr.amount}
                        label={t("settle.suggested")}
                        tone="neutral"
                        hero={mine || incoming}
                        className="mt-1"
                      />
                    </div>
                    {!archived && (
                      <Button
                        variant="ghost"
                        disabled={unavailable}
                        onClick={() => open(tr)}
                        aria-label={
                          mine ? t("settle.receipt.settleWith", { name: to }) : t("settle.recordFor", { name: from })
                        }
                      >
                        {mine ? t("settle.startSettle") : t("settle.recordFor", { name: from })}
                      </Button>
                    )}
                  </div>
                  {indirect && <p className="mt-2 text-[14px] text-[var(--ink-2)]">{t("settle.receipt.viaOthers")}</p>}
                  <WhyTrail
                    ledgerId={ledgerId}
                    fromName={from}
                    toName={to}
                    amount={tr.amount}
                    trail={tr.trail ?? []}
                    open={openTrails.has(key)}
                    onToggle={(isOpen) => setTrailOpen(key, isOpen)}
                  >
                    {context && context.payerOwes.length + context.payeeOwed.length > 0 && (
                      <div className="border-t border-[var(--line)] pt-2">
                        <h4 className="text-[14px] font-medium">{t("settle.graph.reroutedHeading")}</h4>
                        {[...context.payerOwes, ...context.payeeOwed].map((p) => (
                          <Amount
                            key={pairKey(p)}
                            paise={p.amount}
                            label={t("settle.owes", { from: name(p.fromMemberId), to: name(p.toMemberId) })}
                            tone="neutral"
                            className="w-full justify-between py-1"
                          />
                        ))}
                        <p className="text-[14px] text-[var(--ink-2)]">{t("settle.graph.rerouted", { from, to })}</p>
                      </div>
                    )}
                  </WhyTrail>
                  {incoming && !archived && (
                    <Nudge ledgerId={ledgerId} toUserId={member(tr.fromMemberId)?.userId ?? null} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className="mt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <Amount paise={totals.spent} label={t("settle.totalSpent")} tone="neutral" />
          <span className="text-[13px] text-[var(--ink-3)]">
            {t("settle.expenseCount", { count: totals.expenseCount })}
          </span>
        </div>

        <Button className="my-3" size="sm" variant="ghost" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)}>
          {t(mapOpen ? "settle.receipt.hideMap" : "settle.receipt.map")}
        </Button>
        {mapOpen && (
          <>
            <p className="mb-3 text-[13px] text-[var(--ink-3)]">{t("settle.graph.explain")}</p>
            {!online ? (
              <p className="text-[13px] text-[var(--ink-3)]">{t("offline.body")}</p>
            ) : (
              <>
                <Segmented label={t("settle.graph.heading")} options={viewOptions} value={view} onChange={setView} />

                {named.length > 0 && (
                  <div className="mt-3">
                    <SettleGraph
                      positions={named.map((p) => ({ memberId: p.memberId, name: p.name, net: p.net }))}
                      edges={edges}
                      selected={selection}
                      onSelect={setSelection}
                      label={t("settle.graph.label")}
                    />
                  </div>
                )}

                {edgeSel && (
                  <Card className="mt-3">
                    <div className="text-[15px] font-medium">
                      {view === "plan"
                        ? t("settle.pays", { from: name(edgeSel.fromMemberId), to: name(edgeSel.toMemberId) })
                        : t("settle.owes", { from: name(edgeSel.fromMemberId), to: name(edgeSel.toMemberId) })}
                    </div>
                    <Amount paise={edgeSel.amount} label={t("settle.amount")} tone="neutral" className="mt-1" />
                    {showRerouted && rerouted && (
                      <div className="mt-2 border-t pt-2" style={{ borderColor: "var(--line)" }}>
                        <h3 className="mb-1 text-[13px] font-medium">{t("settle.graph.reroutedHeading")}</h3>
                        {[...rerouted.payerOwes, ...rerouted.payeeOwed].map((p) => (
                          <Amount
                            key={`${p.fromMemberId}-${p.toMemberId}`}
                            paise={p.amount}
                            label={t("settle.owes", { from: name(p.fromMemberId), to: name(p.toMemberId) })}
                            tone="neutral"
                            className="w-full justify-between"
                          />
                        ))}
                        <p className="mt-1 text-[13px] text-[var(--ink-3)]">
                          {t("settle.graph.rerouted", {
                            from: name(edgeSel.fromMemberId),
                            to: name(edgeSel.toMemberId),
                          })}
                        </p>
                      </div>
                    )}
                    <div className="mt-2 border-t pt-2" style={{ borderColor: "var(--line)" }}>
                      {trailShownAbove ? (
                        <p className="py-2 text-[13px] text-[var(--ink-3)]">{t("settle.graph.trailAbove")}</p>
                      ) : (
                        <TrailList
                          ledgerId={ledgerId}
                          fromName={name(edgeSel.fromMemberId)}
                          toName={name(edgeSel.toMemberId)}
                          amount={edgeSel.amount}
                          trail={trailOf}
                        />
                      )}
                    </div>
                  </Card>
                )}

                {memberSel && (
                  <Card className="mt-3">
                    <p className="text-[14px]">{memberLine(memberSel)}</p>
                    <h3 className="mt-3 mb-1 text-[13px] font-medium">
                      {t("settle.graph.detailMember", { name: memberSel.name })}
                    </h3>
                    <MemberExpenses
                      key={memberSel.memberId}
                      ledgerId={ledgerId}
                      memberId={memberSel.memberId}
                      name={memberSel.name}
                    />
                  </Card>
                )}
              </>
            )}
          </>
        )}
        {pairs.length > 0 && (
          <details className="mt-3">
            <summary className={disclosureSummaryClass} style={{ borderColor: "var(--line-2)", color: "var(--ink)" }}>
              {t("settle.pairsText")}
            </summary>
            <p className="py-2 text-[13px] text-[var(--ink-3)]">{t("settle.pairsExplain")}</p>
            <ul>
              {pairs.map((p) => (
                <li key={pairKey(p)} className="border-b py-1.5 last:border-b-0" style={{ borderColor: "var(--line)" }}>
                  <Amount
                    paise={p.amount}
                    label={t("settle.owes", { from: name(p.fromMemberId), to: name(p.toMemberId) })}
                    tone="neutral"
                    className="w-full justify-between"
                  />
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section>
        <SectionHeading>{t("settle.netHeading")}</SectionHeading>
        <details>
          <summary className={disclosureSummaryClass} style={{ borderColor: "var(--line-2)", color: "var(--ink)" }}>
            {t("settle.netShow")}
          </summary>
          <p className="mt-2 mb-2 text-[13px] text-[var(--ink-3)]">{t("settle.netExplain")}</p>
          <ul className="flex flex-col gap-2">
            {named.map((p) => {
              const mine = p.memberId === myMemberId;
              return (
                <Card as="li" key={p.memberId}>
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={p.name} />
                      <span className="truncate text-[15px] font-medium">
                        {mine ? t("settle.you", { name: p.name }) : p.name}
                      </span>
                    </div>
                    <Amount
                      paise={p.net}
                      label={t("settle.netPosition")}
                      tone="position"
                      subject={mine ? undefined : p.name}
                    />
                  </div>
                  <div className="mt-2.5 flex flex-col gap-1.5 border-t pt-2.5" style={{ borderColor: "var(--line)" }}>
                    <Amount paise={p.paid} label={t("settle.paid")} tone="neutral" className="w-full justify-between" />
                    <Amount
                      paise={p.share}
                      label={t("settle.shareOfExpenses")}
                      tone="neutral"
                      className="w-full justify-between"
                    />
                    {p.settledOut !== 0 && (
                      <Amount
                        paise={p.settledOut}
                        label={t("settle.settlementsSent")}
                        tone="neutral"
                        className="w-full justify-between"
                      />
                    )}
                    {p.settledIn !== 0 && (
                      <Amount
                        paise={p.settledIn}
                        label={t("settle.settlementsReceived")}
                        tone="neutral"
                        className="w-full justify-between"
                      />
                    )}
                  </div>
                </Card>
              );
            })}
          </ul>
          {idle.map((m) => (
            <p key={m.id} className="mt-2 text-[13px] text-[var(--ink-3)]">
              {t("settle.noActivity", { name: m.nickname })}
            </p>
          ))}
          <div className="mt-3">
            {sum === 0 ? (
              <Amount paise={0} label={t("settle.checkLabel")} tone="neutral" />
            ) : (
              <p role="alert" className="text-[13px] text-[var(--clay)]">
                {t("settle.checkFailed")} <Amount paise={sum} label={t("settle.checkSum")} tone="neutral" />
              </p>
            )}
          </div>
        </details>
      </section>

      <section>
        <SectionHeading>{t("settle.settlementsHeading")}</SectionHeading>
        {settlements.length === 0 ? (
          <p className="text-[13px] text-[var(--ink-3)]">{t("settle.noSettlements")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {settlements.map((s) => {
              const date = formatDate(s.declaredAt);
              const method = t(`settle.method.${s.method}`);
              const meta = s.note
                ? t("settle.recordMetaNote", { date, method, note: s.note })
                : t("settle.recordMeta", { date, method });
              return (
                <Card
                  as="li"
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 [overflow-wrap:anywhere]"
                >
                  <div className="min-w-0">
                    <div className="text-[15px]">
                      {s.method === "forgiven"
                        ? t("settle.wroteOff", { from: name(s.fromMemberId), to: name(s.toMemberId) })
                        : t("settle.paidTo", { from: name(s.fromMemberId), to: name(s.toMemberId) })}
                    </div>
                    <div className="text-[13px] text-[var(--ink-3)]">{meta}</div>
                  </div>
                  <Amount paise={s.amount} label={t("settle.amount")} tone="neutral" />
                </Card>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <SectionHeading>{t("settle.export.heading")}</SectionHeading>
        {!online ? (
          <p className="text-[13px] text-[var(--ink-3)]">{t("offline.body")}</p>
        ) : (
          <Button variant="ghost" onClick={() => setExportOpen(true)}>
            <Icon name="download" size={18} />
            {t("settle.export.open")}
          </Button>
        )}
      </section>

      <ExportSheet ledgerId={ledgerId} open={exportOpen} onClose={() => setExportOpen(false)} />

      <Sheet
        open={active !== null}
        onOpenChange={(o) => !o && !submitting.current && !confirmWriteOff && setActiveKey(null)}
        title={sheetTitle}
      >
        {active && (
          <>
            <fieldset disabled={create.isPending || unconfirmed} className="min-w-0">
              <Field label={t("settle.amount")} error={parsed && "error" in parsed ? parsed.error : undefined}>
                <Rupees value={amountRaw} onChange={changeAmount} />
                <span className="mt-1.5 block text-[13px] text-[var(--ink-3)]">{t("settle.partialHint")}</span>
              </Field>

              <div className="mb-3 flex flex-wrap items-center gap-4">
                {paise !== active.amount && (
                  <Amount paise={active.amount} label={t("settle.suggested")} tone="neutral" />
                )}
                {paise !== null && paise < active.amount && (
                  <Amount paise={active.amount - paise} label={t("settle.remaining")} tone="neutral" />
                )}
              </div>

              <PaymentChoice
                method={shown}
                onChange={changeMethod}
                vpa={payeeVpa}
                name={name(active.toMemberId)}
                paise={paise}
                disabled={unavailable || unconfirmed}
              />
              <Field label={t("settle.note")}>
                <Input
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setFailure("");
                  }}
                />
              </Field>

              <p role="alert" aria-live="assertive" className="mb-2 text-[13px] text-[var(--clay)]">
                {unconfirmed ? t("settle.receipt.uncertain") : failure}
              </p>

              <p className="mb-2 text-[14px] text-[var(--ink-2)]">{t("settle.receipt.recordHint")}</p>
              <Button
                block
                disabled={paise === null || unavailable || unconfirmed}
                isLoading={create.isPending && !confirmWriteOff}
                onClick={() => void record(shown)}
              >
                {t("settle.receipt.record")}
              </Button>
              <details className="mt-3">
                <summary className={disclosureSummaryClass}>{t("settle.receipt.more")}</summary>
                <p className="my-2 text-[14px] text-[var(--ink-2)]">{t("settle.forgivenExplain")}</p>
                <Button
                  variant="danger"
                  disabled={paise === null || unavailable || unconfirmed}
                  onClick={() => setConfirmWriteOff(true)}
                >
                  {t("settle.receipt.writeOff")}
                </Button>
              </details>
            </fieldset>
          </>
        )}
      </Sheet>

      {confirmWriteOff && active && paise !== null && !archived && (
        <ConfirmDialog
          title={t("settle.writeOffTitle")}
          body={t("settle.receipt.writeConfirm", {
            amount: formatPaise(paise),
            from: name(active.fromMemberId),
            to: name(active.toMemberId),
          })}
          confirmLabel={t("settle.writeOffConfirm")}
          busy={create.isPending}
          onCancel={() => !submitting.current && setConfirmWriteOff(false)}
          onConfirm={() => void record("forgiven").then(() => setConfirmWriteOff(false))}
        />
      )}
    </>
  );
}
