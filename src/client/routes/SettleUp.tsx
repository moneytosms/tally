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
// Order: summary, who pays whom (the viewer's payments first, then everyone else's,
// collapsed), the graph, net positions (collapsed), settlements recorded, export. Each figure appears once, except the graph, which
// is a second view of the same transfers.
import { useState } from "react";
import { useParams } from "react-router";
import {
  Amount,
  Avatar,
  Button,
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
  buttonClass,
  pushToast,
} from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import { ExportSheet } from "~/client/components/ExportSheet";
import { SettleGraph, type Selection } from "~/client/components/SettleGraph";
import {
  WhyTrail,
  TrailList,
  disclosureSummaryClass,
  fullyExplained,
  quietControlClass,
} from "~/client/components/WhyTrail";
import { TransferRow } from "~/client/components/TransferRow";
import { paiseToRupeeString, rupeesToPaise } from "~/client/components/SplitEditor";
import { formatPaise } from "~/shared/money";
import { formatDate } from "~/client/lib/format";
import {
  useBalances,
  useCreateSettlement,
  useCrossLedgerBalances,
  useDeleteSettlement,
  useExpenseSearch,
  useLedger,
  useMe,
  useMembers,
  useNudge,
  useOnline,
} from "~/client/lib/queries";
import { ApiError } from "~/client/lib/api";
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

/** The viewer's payments (what they pay, then what comes to them) apart from everyone else's. */
export function groupTransfers<T extends { fromMemberId: string; toMemberId: string }>(
  rows: T[],
  viewerId?: string,
): { mine: T[]; others: T[] } {
  const involves = (r: T) => r.fromMemberId === viewerId || r.toMemberId === viewerId;
  return {
    mine: sortTransfers(rows.filter(involves), viewerId),
    others: rows.filter((r) => !involves(r)),
  };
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

  // The status takes a line of its own below the row's controls.
  return (
    <>
      <button
        type="button"
        className={quietControlClass}
        disabled={nudge.isPending || nudge.isSuccess}
        onClick={() => nudge.mutate({ ledgerId, toUserId })}
      >
        {t("notifications.nudge")}
      </button>
      <span role="status" aria-live="polite" className="order-last basis-full text-[13px] text-[var(--ink-3)]">
        {message}
      </span>
    </>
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
  const remove = useDeleteSettlement(ledgerId);
  const [removingId, setRemovingId] = useState<string | null>(null);
  // Null until the viewer opens or closes "Between others" themselves.
  const [othersToggled, setOthersToggled] = useState<boolean | null>(null);

  const ledger = useLedger(ledgerId);
  const [activeKey, setActiveKey] = useState<TransferKey | null>(null);
  const [amountRaw, setAmountRaw] = useState("");
  const [method, setMethod] = useState<SettleMethod>("manual");
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState("");
  const [confirmWriteOff, setConfirmWriteOff] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const online = useOnline();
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
  const changeMethod = (m: SettleMethod) => {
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
    setActiveKey({ fromMemberId: tr.fromMemberId, toMemberId: tr.toMemberId });
    setAmountRaw(paiseToRupeeString(tr.amount));
    setMethod(vpaOf(tr.toMemberId) ? "upi" : "manual");
    setNote("");
    setFailure("");
  };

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

  const active = activeTransfer(transfers, activeKey);
  // Settled elsewhere: forget the key, so the same pair later doesn't reopen this sheet.
  if (activeKey && !active) setActiveKey(null);
  const payeeVpa = active ? vpaOf(active.toMemberId) : null;
  // How it was paid is a record, so UPI is always selectable. Only the
  // "Open UPI app" shortcut needs the payee's VPA.
  const shown = method;
  const parsed = active ? settleAmount(amountRaw, active.amount) : null;
  const paise = parsed && "paise" in parsed ? parsed.paise : null;
  const sheetTitle = active ? t("settle.pays", { from: name(active.fromMemberId), to: name(active.toMemberId) }) : "";

  const { mine, others } = groupTransfers(transfers, myMemberId);
  // The one primary action on the screen: the viewer's first outgoing transfer.
  const primaryTransfer = mine.find((tr) => tr.fromMemberId === myMemberId);
  const othersOpen = othersToggled ?? mine.length === 0;
  const person = (id: string) => ({ name: name(id), isViewer: id === myMemberId });
  const removing = settlements.find((s) => s.id === removingId) ?? null;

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
  // A trail left open inside the collapsed "Between others" is not on screen.
  const trailShownAbove =
    view === "plan" &&
    edgeSel !== null &&
    openTrails.has(pairKey(edgeSel)) &&
    (othersOpen || mine.some((tr) => pairKey(tr) === pairKey(edgeSel)));
  const rerouted =
    view === "plan" && edgeSel && !fullyExplained(trailOf, edgeSel.amount) ? reroutedReason(edgeSel, pairs) : null;
  const showRerouted = rerouted !== null && rerouted.payerOwes.length + rerouted.payeeOwed.length > 0;

  async function record() {
    if (!active || paise === null) return;
    setFailure("");
    try {
      const { id } = await create.mutateAsync({
        fromMemberId: active.fromMemberId,
        toMemberId: active.toMemberId,
        amount: paise,
        method: shown,
        note: note.trim() || null,
      });
      setActiveKey(null);
      // `mutate`, so Undo still works once this screen is gone; failures reach
      // the default error toast.
      pushToast(t("settle.recorded"), "success", { label: t("action.undo"), onClick: () => remove.mutate(id) });
    } catch (err) {
      setFailure(err instanceof ApiError && err.code === "offline" ? t("offline.body") : t("settle.failed"));
    }
  }

  // Writing off forgives real money, so it is confirmed first. UPI and manual record directly.
  const onRecord = () => {
    if (shown === "forgiven") setConfirmWriteOff(true);
    else void record();
  };

  function paymentRow(tr: (typeof transfers)[number], compact: boolean) {
    const key = pairKey(tr);
    const outgoing = tr.fromMemberId === myMemberId;
    const owedToMe = tr.toMemberId === myMemberId;
    const names = { from: name(tr.fromMemberId), to: name(tr.toMemberId) };
    const nudgeUserId = owedToMe && !archived ? (member(tr.fromMemberId)?.userId ?? null) : null;
    const markPaid = (className: string) => (
      <button type="button" className={className} aria-label={t("settle.markPaidFor", names)} onClick={() => open(tr)}>
        {t("settle.markPaid")}
      </button>
    );
    const row = (
      <>
        <TransferRow
          from={person(tr.fromMemberId)}
          to={person(tr.toMemberId)}
          paise={tr.amount}
          sentence={t("settle.pays", names)}
          compact={compact}
        />
        <WhyTrail
          fromName={names.from}
          toName={names.to}
          amount={tr.amount}
          trail={tr.trail ?? []}
          label={t(compact || nudgeUserId !== null ? "settle.whyShort" : "settle.why")}
          open={openTrails.has(key)}
          onToggle={(isOpen) => setTrailOpen(key, isOpen)}
          aside={
            <>
              {nudgeUserId !== null && <Nudge ledgerId={ledgerId} toUserId={nudgeUserId} />}
              {compact && !archived && markPaid(quietControlClass)}
            </>
          }
          action={
            compact || archived ? null : outgoing ? (
              <Button
                size="sm"
                variant={tr === primaryTransfer ? "primary" : "ghost"}
                className="flex-none"
                onClick={() => open(tr)}
              >
                {t("settle.startSettle")}
              </Button>
            ) : (
              markPaid(`${buttonClass({ variant: "ghost", size: "sm" })} flex-none`)
            )
          }
        />
      </>
    );
    return compact ? (
      <li key={key} className="border-b pt-3 pb-1 last:border-b-0" style={{ borderColor: "var(--line)" }}>
        {row}
      </li>
    ) : (
      <Card as="li" key={key}>
        {row}
      </Card>
    );
  }

  return (
    <>
      {archived && (
        <div className="mb-2">
          <Notice>{t("settle.archivedNote")}</Notice>
        </div>
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Amount paise={totals.spent} label={t("settle.totalSpent")} tone="neutral" />
        <span className="text-[13px] text-[var(--ink-3)]">
          {t("settle.expenseCount", { count: totals.expenseCount })}
        </span>
      </div>
      {transfers.length === 0 && (
        <div className="mt-2">
          <EmptyState title={t("settle.allSettled")} body={t("settle.allSettledBody")} />
        </div>
      )}

      {transfers.length > 0 && (
        <section className="mt-5">
          <SectionHeading>{t("settle.whoHeading")}</SectionHeading>
          <p className="mb-2 text-[13px] text-[var(--ink-3)]">{t("settle.whoExplain")}</p>
          <h3 className="mx-0.5 mb-2 text-[13px] font-medium">{t("settle.yourPayments")}</h3>
          {mine.length === 0 ? (
            <p className="text-[13px] text-[var(--ink-3)]">{t("settle.noneOfYours")}</p>
          ) : (
            <ul className="flex flex-col gap-2">{mine.map((tr) => paymentRow(tr, false))}</ul>
          )}
          {others.length > 0 && (
            <details
              className="mt-3"
              open={othersOpen}
              onToggle={(e) => {
                // A trail's own toggle cannot bubble here, but setting `open` from code fires this too.
                if (e.currentTarget.open !== othersOpen) setOthersToggled(e.currentTarget.open);
              }}
            >
              <summary className={`${disclosureSummaryClass} gap-1.5 border-[var(--line-2)]`}>
                <Icon name={othersOpen ? "down" : "forward"} size={16} />
                {t("settle.betweenOthers", { count: others.length })}
              </summary>
              <ul className="mt-1">{others.map((tr) => paymentRow(tr, true))}</ul>
            </details>
          )}
        </section>
      )}

      <section className="mt-5">
        <SectionHeading>{t("settle.graph.heading")}</SectionHeading>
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
                      {t("settle.graph.rerouted", { from: name(edgeSel.fromMemberId), to: name(edgeSel.toMemberId) })}
                    </p>
                  </div>
                )}
                <div className="mt-2 border-t pt-2" style={{ borderColor: "var(--line)" }}>
                  {trailShownAbove ? (
                    <p className="py-2 text-[13px] text-[var(--ink-3)]">{t("settle.graph.trailAbove")}</p>
                  ) : (
                    <TrailList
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

      <section className="mt-5">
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

      <section className="mt-5">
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
              const names = { from: name(s.fromMemberId), to: name(s.toMemberId) };
              const forgiven = s.method === "forgiven";
              const sentence = t(forgiven ? "settle.wroteOff" : "settle.paidTo", names);
              return (
                <Card as="li" key={s.id}>
                  <TransferRow
                    from={person(s.fromMemberId)}
                    to={person(s.toMemberId)}
                    paise={s.amount}
                    sentence={sentence}
                    compact
                  />
                  <div className="mt-1 flex min-h-11 items-center justify-between gap-3">
                    <div className="min-w-0 text-[13px] text-[var(--ink-3)]">
                      {/* The arrow alone would read as a payment. */}
                      {forgiven && <div className="text-[var(--ink-2)]">{sentence}</div>}
                      <div className="break-words">{meta}</div>
                    </div>
                    {!archived && online && (
                      <button
                        type="button"
                        className={`${quietControlClass} flex-none justify-end`}
                        aria-label={t("settle.removeFor", { line: sentence, date })}
                        onClick={() => setRemovingId(s.id)}
                      >
                        {t("settle.remove")}
                      </button>
                    )}
                  </div>
                </Card>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-5">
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

      <Sheet open={active !== null} onOpenChange={(o) => !o && setActiveKey(null)} title={sheetTitle}>
        {active && (
          <>
            <Field label={t("settle.amount")} error={parsed && "error" in parsed ? parsed.error : undefined}>
              <Rupees value={amountRaw} onChange={changeAmount} />
              <span className="mt-1.5 block text-[13px] text-[var(--ink-3)]">{t("settle.partialHint")}</span>
            </Field>

            <div className="mb-3 flex items-center gap-4">
              {paise !== active.amount && <Amount paise={active.amount} label={t("settle.suggested")} tone="neutral" />}
              {paise !== null && paise < active.amount && (
                <Amount paise={active.amount - paise} label={t("settle.remaining")} tone="neutral" />
              )}
            </div>

            <fieldset className="mb-3">
              <legend className="mb-1.5 block text-[13px] text-[var(--ink-3)]">{t("settle.methodLabel")}</legend>
              {(["upi", "manual", "forgiven"] as const).map((m) => (
                <label key={m} className="flex min-h-11 items-center gap-2.5 text-[14px]">
                  <input
                    type="radio"
                    name="settle-method"
                    className={focusRing}
                    style={{ accentColor: "var(--moss)" }}
                    checked={shown === m}
                    onChange={() => changeMethod(m)}
                  />
                  <span>{t(`settle.method.${m}`)}</span>
                </label>
              ))}
              {shown === "upi" && !payeeVpa && (
                <p className="text-[13px] text-[var(--ink-3)]">
                  {t("settle.noVpa", { name: name(active.toMemberId) })}
                </p>
              )}
              {shown === "forgiven" && <p className="text-[13px] text-[var(--ink-2)]">{t("settle.forgivenExplain")}</p>}
            </fieldset>

            {/* Convenience on top of the record, never a substitute for it. */}
            {shown === "upi" && payeeVpa && paise !== null && (
              <a
                href={upiLink({ vpa: payeeVpa, name: name(active.toMemberId), paise, note: t("app.name") })}
                className={`mb-3 inline-flex min-h-11 items-center rounded-[6px] border px-4 text-[14px] ${focusRing}`}
                style={{ borderColor: "var(--line-2)", color: "var(--ink)" }}
              >
                {t("settle.openUpi")}
              </a>
            )}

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
              {failure}
            </p>

            <Button block disabled={paise === null} isLoading={create.isPending} onClick={onRecord}>
              {t("settle.record")}
            </Button>
          </>
        )}
      </Sheet>

      {confirmWriteOff && active && (
        <ConfirmDialog
          title={t("settle.writeOffTitle")}
          body={t("settle.writeOffBody")}
          confirmLabel={t("settle.writeOffConfirm")}
          busy={create.isPending}
          onCancel={() => setConfirmWriteOff(false)}
          onConfirm={() => void record().then(() => setConfirmWriteOff(false))}
        />
      )}

      {removing && !archived && (
        <ConfirmDialog
          title={t("settle.removeTitle")}
          body={t(removing.method === "forgiven" ? "settle.removeWriteOffBody" : "settle.removeBody", {
            from: name(removing.fromMemberId),
            to: name(removing.toMemberId),
            amount: online ? formatPaise(removing.amount) : t("offline.noAmount"),
          })}
          confirmLabel={t("settle.removeConfirm")}
          busy={remove.isPending}
          onCancel={() => setRemovingId(null)}
          onConfirm={() =>
            remove.mutate(removing.id, {
              onSuccess: () => pushToast(t("settle.removed"), "success"),
              onSettled: () => setRemovingId(null),
            })
          }
        />
      )}
    </>
  );
}
