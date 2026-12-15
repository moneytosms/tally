// Balances tab. SPEC §10: "what do I owe Rahul overall" is a different question
// from "what happened on the Goa trip", so it gets its own tab.
//
// Cross-ledger net per friend on top. Below, one card per ledger that links to that
// ledger's Settle tab, where the full plan and its trails live. The per-ledger
// transfers are still loaded here, because bulk settle needs them.
import { useRef, useState } from "react";
import { Link } from "react-router";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import {
  Amount,
  Avatar,
  Button,
  Card,
  EmptyState,
  focusRing,
  Icon,
  LedgerMark,
  Notice,
  PageHeader,
  pushToast,
  SectionHeading,
  Sheet,
  Skeleton,
  type LedgerColor,
} from "~/client/components/ui";
import { PaymentChoice } from "~/client/routes/SettleUp";
import {
  qk,
  type LedgerBalances,
  useCrossLedgerBalances,
  useLedgers,
  useMe,
  type Member,
  useOnline,
  type BulkSettleResult,
  type CrossLedgerBalance,
  type LedgerSummary,
} from "~/client/lib/queries";
import { api } from "~/client/lib/api";
import { formatPaise } from "~/shared/money";
import { bulkReadiness } from "./settlementState";
import { t } from "~/client/i18n";

/** Paise the friend still owes the viewer once bulk settle records `recorded`. `net` is the
 *  server sign (positive = viewer owes them). Zero means the row and the sheet agree. */
export function bulkRemainder(net: number, recorded: number): number {
  return recorded - net;
}

/** The note says "{name} owes you {remainder}", which is only true for a positive remainder. */
export function bulkNoteShown(remainder: number): boolean {
  return remainder > 0;
}

/** Skipped legs that were NOT recorded. A `duplicate` is already recorded, so it is not counted. */
export function bulkNotRecorded(skipped: Array<{ reason?: string }>): number {
  return skipped.filter((s) => s.reason !== "duplicate").length;
}

/** Which body a query should render. Error and loading are never the settled empty state:
 *  an empty list only counts once the data has actually arrived. Stale data beats an error. */
export function queryView(q: {
  data: unknown[] | undefined;
  isError: boolean;
}): "loading" | "error" | "empty" | "rows" {
  if (q.data === undefined) return q.isError ? "error" : "loading";
  return q.data.length === 0 ? "empty" : "rows";
}

/** One leg of a bulk settle: what I owe one person in one ledger. */
type Contribution = {
  ledgerId: string;
  ledgerName: string;
  ledgerColor: LedgerColor | null;
  ledgerEmoji: string | null;
  fromMemberId: string;
  toMemberId: string;
  toUserId: string | null;
  amount: number;
};

export default function BalancesTab() {
  const friends = useCrossLedgerBalances();
  const ledgers = useLedgers();
  const me = useMe();
  const online = useOnline();
  const [bulkFor, setBulkFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (ledgers.data ?? []).filter((l) => l.archivedAt === null);
  const rows = friends.data ?? [];
  const view = queryView(friends);
  const ledgerView = queryView(ledgers);
  const friend = rows.find((f) => f.userId === bulkFor && f.net > 0);

  // Subscribe to the same query keys as ledger detail. Only fetch a plan
  // when requested, not two extra network requests per ledger on every visit.
  const balances = useQueries({
    queries: open.map((l) => ({
      queryKey: qk.balances(l.id),
      queryFn: () => api<LedgerBalances>(`/api/ledgers/${l.id}/balances`),
      enabled: !!friend && online,
    })),
  });
  const members = useQueries({
    queries: open.map((l) => ({
      queryKey: qk.members(l.id),
      queryFn: () => api<Member[]>(`/api/ledgers/${l.id}/members`),
      enabled: !!friend && online,
    })),
  });
  const sources = [friends, ledgers, me, ...balances, ...members];
  const readiness = bulkReadiness(sources);
  const all: Contribution[] = open.flatMap((ledger, index) => {
    const roster = members[index]?.data ?? [];
    const myMemberId = roster.find((m) => m.userId === me.data?.id)?.id;
    return (balances[index]?.data?.transfers ?? [])
      .filter((tr) => tr.fromMemberId === myMemberId)
      .map((tr) => ({
        ledgerId: ledger.id,
        ledgerName: ledger.name,
        ledgerColor: ledger.color,
        ledgerEmoji: ledger.emoji,
        fromMemberId: tr.fromMemberId,
        toMemberId: tr.toMemberId,
        toUserId: roster.find((m) => m.id === tr.toMemberId)?.userId ?? null,
        amount: tr.amount,
      }));
  });
  if (!online) return <EmptyState title={t("offline.title")} body={t("offline.body")} />;
  return (
    <>
      <PageHeader title={t("tabs.balances")} subtitle={t("balances.subtitle")} />

      {((friends.isError && friends.data) || (ledgers.isError && ledgers.data)) && (
        <Notice
          action={
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void friends.refetch();
                void ledgers.refetch();
              }}
            >
              {t("action.retry")}
            </Button>
          }
        >
          {t("settle.receipt.stale")}
        </Notice>
      )}
      {view === "loading" && <RowsSkeleton />}
      {view === "error" && <QueryError onRetry={() => friends.refetch()} />}
      {view === "empty" && <EmptyState title={t("empty.balances")} body={t("balances.emptyBody")} />}
      {view === "rows" && (
        <section>
          <SectionHeading>{t("settle.receipt.byPerson")}</SectionHeading>
          <ul className="divide-y divide-[var(--line)] border-y border-[var(--line-2)]">
            {rows.map((f) => {
              // The API returns the obligation from THEIR side ("positive = they are
              // owed, by me"). Every label and colour in this row is written from the
              // viewer's side, so flip it once, here, rather than at each use.
              const mine = -f.net;
              return (
                <li key={f.userId} className="flex flex-wrap items-center justify-between gap-2.5 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={f.displayName} />
                    <div className="min-w-0">
                      <div className="text-[16px] font-medium [overflow-wrap:anywhere]">{f.displayName}</div>
                      <Amount paise={mine} label={t("balances.overall")} />
                    </div>
                  </div>
                  {mine < 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("settle.receipt.settleWith", { name: f.displayName })}
                      disabled={busy}
                      onClick={() => setBulkFor(f.userId)}
                    >
                      {t("balances.settleUp")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Guests have no VPA and no user, so they never reach this tab. Said out
          loud rather than silently omitted (SPEC §6) - but only once there is a
          list for them to be missing from. */}
      {view === "rows" && (
        <p className="mt-2 mb-5 text-[13px]" style={{ color: "var(--ink-3)" }}>
          {t("balances.guestsSkipped")}
        </p>
      )}

      {(ledgerView === "loading" || ledgerView === "error" || open.length > 0) && (
        <>
          <SectionHeading>{t("balances.perLedger")}</SectionHeading>
          {ledgerView === "loading" && <RowsSkeleton count={2} />}
          {ledgerView === "error" && <QueryError onRetry={() => ledgers.refetch()} />}
          {open.length > 0 && (
            <div className="flex flex-col gap-2">
              {open.map((l) => (
                <LedgerPlan key={l.id} ledger={l} />
              ))}
            </div>
          )}
        </>
      )}

      <Sheet
        open={bulkFor !== null}
        onOpenChange={(o) => !o && !busy && setBulkFor(null)}
        title={t("balances.settleAcross")}
      >
        {readiness === "error" ? (
          <Notice
            tone="danger"
            action={
              <Button variant="ghost" onClick={() => sources.forEach((q) => void q.refetch())}>
                {t("settle.receipt.refresh")}
              </Button>
            }
          >
            {t("settle.receipt.retryBalance")}
          </Notice>
        ) : !friend ? (
          <p role="status">{t("balances.nothingToSettle")}</p>
        ) : (
          <BulkSettle
            key={friend.userId}
            friend={friend}
            legs={all.filter((c) => c.toUserId === friend.userId)}
            busy={busy}
            setBusy={setBusy}
            ready={readiness === "ready"}
            onDone={() => setBulkFor(null)}
          />
        )}
      </Sheet>
    </>
  );
}

function RowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-[60px] w-full" />
      ))}
    </div>
  );
}

function QueryError({ onRetry }: { onRetry: () => void }) {
  return (
    <Notice
      tone="danger"
      action={
        <Button size="sm" variant="ghost" onClick={onRetry}>
          {t("action.retry")}
        </Button>
      }
    >
      {t("error.generic")}
    </Notice>
  );
}

function LedgerPlan({ ledger }: { ledger: LedgerSummary }) {
  // The whole card is the way in: one target, not a card plus a button repeated per ledger.
  // The link stretches over the card's padding so the entire card is the tap target.
  return (
    <Card interactive>
      <Link
        to={`/ledgers/${ledger.id}/settle`}
        className={`-m-3.5 -my-3 flex items-center gap-2.5 rounded-[7px] px-3.5 py-3 ${focusRing}`}
        style={{ color: "var(--ink)" }}
      >
        <LedgerMark color={ledger.color} emoji={ledger.emoji} name={ledger.name} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-medium">{ledger.name}</div>
          <Amount paise={ledger.net} label={t("ledger.yourPosition")} />
        </div>
        <span className="flex flex-none items-center gap-1 text-[13px]" style={{ color: "var(--ink-2)" }}>
          {t("balances.seeHow")}
          <Icon name="forward" size={16} />
        </span>
      </Link>
    </Card>
  );
}

function BulkSettle({
  friend,
  legs,
  onDone,
  busy,
  setBusy,
  ready,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  ready: boolean;
  friend: CrossLedgerBalance;
  legs: Contribution[];
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const online = useOnline();
  const submitting = useRef(false);
  const [method, setMethod] = useState<"upi" | "manual">(friend.vpa ? "upi" : "manual");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [status, setStatus] = useState("");
  const total = legs.reduce((a, c) => a + c.amount, 0);
  const remainder = bulkRemainder(friend.net, total);

  // One server-side batched write across every contributing ledger, so a bulk settle
  // cannot half-apply (SPEC §11). Guests come back in `skipped` - they have no VPA
  // and are settled by hand - rather than being silently dropped.
  async function record() {
    if (submitting.current || !online || !ready || unconfirmed) return;
    submitting.current = true;
    setBusy(true);
    setStatus("");
    try {
      const res = await api<BulkSettleResult>("/api/settlements/bulk", {
        method: "POST",
        body: JSON.stringify({ toUserId: friend.userId, method, note: null }),
      });
      const done = res.settlements.length;
      const skipped = bulkNotRecorded(res.skipped);
      // Nothing written is not a success. It used to report "recorded" anyway and
      // close the sheet, which is exactly how a settle-up came to be "done" while
      // the balance it was meant to clear sat there unchanged.
      if (done === 0) {
        setStatus(t(skipped === 0 ? "balances.alreadyRecorded" : "balances.recordedNone"));
        return;
      }
      // Only a full success may name the amount: with guest legs skipped, the
      // total would overstate what was actually recorded.
      pushToast(
        skipped === 0
          ? t("balances.recorded", { amount: formatPaise(res.total) })
          : t("balances.recordedSome", { done, total: done + skipped }),
        "success",
      );
      if (skipped > 0) pushToast(t("balances.skippedNotRecorded", { count: skipped }), "error");
      onDone();
    } catch {
      setUnconfirmed(true);
      pushToast(t("settle.receipt.uncertain"), "error");
      setStatus(t("settle.receipt.uncertain"));
    } finally {
      for (const key of [qk.crossLedger, qk.ledgers]) qc.invalidateQueries({ queryKey: key });
      for (const leg of legs) qc.invalidateQueries({ queryKey: qk.balances(leg.ledgerId) });
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!ready && !unconfirmed) return <p role="status">{t("settle.receipt.pendingBalance")}</p>;
  if (!unconfirmed && legs.length === 0) return <p className="text-[13px]">{t("balances.nothingToSettle")}</p>;

  return (
    <>
      <div className="mb-3">
        <Amount paise={total} label={t("balances.bulkTotal", { name: friend.displayName })} tone="neutral" hero />
        {bulkNoteShown(remainder) && (
          <p className="mt-2 text-[13px]" style={{ color: "var(--ink-2)" }}>
            {online
              ? t("balances.bulkNote", {
                  recorded: formatPaise(total),
                  name: friend.displayName,
                  remainder: formatPaise(remainder),
                })
              : t("balances.bulkNoteOffline", { name: friend.displayName })}
          </p>
        )}
      </div>

      <div className="mb-3">
        <SectionHeading as="h3">{t("balances.contributing")}</SectionHeading>
        <ul className="flex flex-col gap-1">
          {legs.map((c) => (
            <li key={c.ledgerId} className="flex flex-wrap items-center gap-2.5 border-b border-[var(--line)] py-2">
              <LedgerMark color={c.ledgerColor} emoji={c.ledgerEmoji} name={c.ledgerName} size="sm" />
              <span className="min-w-0 flex-[1_1_8rem] text-[15px] [overflow-wrap:anywhere]">{c.ledgerName}</span>
              <Amount paise={c.amount} label={t("settle.suggested")} tone="neutral" />
            </li>
          ))}
        </ul>
      </div>

      <PaymentChoice
        method={method}
        onChange={setMethod}
        vpa={friend.vpa}
        name={friend.displayName}
        paise={total}
        disabled={busy || !online || !ready || unconfirmed}
      />
      <p role="status" aria-live="polite" className="mb-2 text-[13px]" style={{ color: "var(--ink-2)" }}>
        {status}
      </p>

      <p className="mb-2 text-[13px]" style={{ color: "var(--ink-2)" }}>
        {t("settle.receipt.recordHint")} {t("balances.recordAllHint")}
      </p>
      <Button block disabled={unconfirmed || !ready || !online} isLoading={busy} onClick={record}>
        {t("balances.recordAll")}
      </Button>
    </>
  );
}
