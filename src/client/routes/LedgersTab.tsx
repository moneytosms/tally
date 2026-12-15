import { useState } from "react";
import { Link } from "react-router";
import {
  Amount,
  Button,
  Icon,
  EmptyState,
  IconButton,
  LedgerMark,
  PageHeader,
  ScreenSkeleton,
  SectionHeading,
  Skeleton,
  focusRing,
} from "~/client/components/ui";
import { Sheet } from "~/client/components/ui/Sheet";
import { expenseHref } from "./LedgerDetail";
import { sentence } from "~/client/components/ActivityRow";
import { LedgerForm, type LedgerKind } from "~/client/components/LedgerForm";
import {
  useLedgers,
  useMe,
  useRecentActivity,
  useTogglePin,
  type ActivityEvent,
  type LedgerSummary,
} from "~/client/lib/queries";
import { formatRelative } from "~/client/lib/format";
import { t } from "~/client/i18n";

const DAY = 86_400_000;
const KINDS: LedgerKind[] = ["trip", "group", "pair"];
export const daysLeft = (endDate: number) => Math.ceil((endDate - Date.now()) / DAY);

/** "4 days left" / "ended", or null for a ledger with no end date. The same phrase
 *  on the card and in the ledger's own header, so they cannot drift apart. */
export const runFor = (endDate: number | null) =>
  endDate === null
    ? null
    : daysLeft(endDate) > 0
      ? t("ledger.daysLeft", { count: daysLeft(endDate) })
      : t("ledger.ended");

/** Burn rate. Only shown when the ledger has both an end date and a budget -
 *  without both there is nothing to burn against. Integer paise throughout. */
export function BurnRate({ ledger }: { ledger: LedgerSummary }) {
  if (ledger.budget === null || ledger.endDate === null) return null;
  const pct = Math.max(0, Math.min(100, Math.round((ledger.spent * 100) / ledger.budget)));
  const days = daysLeft(ledger.endDate);
  const perDay = days > 0 ? Math.floor(Math.max(0, ledger.budget - ledger.spent) / days) : 0;
  return (
    <div className="mt-2.5">
      <div
        className="h-1 overflow-hidden rounded-full border"
        style={{ background: "var(--paper-sunk)", borderColor: "var(--line)" }}
      >
        {/* Over budget is worth seeing, not just capping the bar at full. */}
        <i
          className="block h-full"
          style={{
            width: `${pct}%`,
            background: ledger.spent > ledger.budget ? "var(--clay)" : "var(--moss)",
            opacity: 0.75,
          }}
        />
      </div>
      {/* Two columns, not three: at 430px a third column breaks "a day left"
          across three lines and the row stops reading as numbers. */}
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 gap-y-1.5">
        <Amount paise={ledger.spent} label={t("ledger.spent")} tone="neutral" />
        <Amount paise={ledger.budget} label={t("ledger.budget")} tone="neutral" />
        {days > 0 && <Amount paise={perDay} label={t("ledger.perDayLeft")} tone="neutral" />}
      </div>
    </div>
  );
}

/** One ledger as a row: identity, name, who and how recent, and the position.
 *  The star is a sibling of the link, not inside it: nested interactive elements are invalid. */
function LedgerRow({ ledger }: { ledger: LedgerSummary }) {
  const togglePin = useTogglePin(ledger.id);
  const archived = ledger.archivedAt !== null;
  const run = runFor(ledger.endDate);
  const meta = t(run ? "home.ledgerMetaRun" : "home.ledgerMeta", {
    members: t("expense.member", { count: ledger.memberCount }),
    run: run ?? "",
    activity: formatRelative(ledger.lastActivityAt),
  });

  return (
    <div className="row-in flex items-center gap-1 border-b border-[var(--line)]">
      <Link
        to={`/ledgers/${ledger.id}`}
        className={`min-w-0 flex-1 rounded-md py-3 pr-1 transition-colors hover:bg-[var(--paper-2)] active:bg-[var(--paper-sunk)] ${focusRing}`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 sm:gap-x-3">
          <div className="flex min-w-0 flex-[1_1_8rem] items-center gap-2 sm:gap-3">
            <LedgerMark size="md" color={ledger.color} emoji={ledger.emoji} name={ledger.name} />
            <div className="min-w-0">
              <div className="line-clamp-2 text-[16px] leading-snug font-medium [overflow-wrap:anywhere]">
                {ledger.name}
              </div>
              <div className="mt-0.5 text-[13px] leading-snug text-[var(--ink-3)]">{meta}</div>
            </div>
          </div>
          <Amount
            paise={ledger.net}
            label={t("ledger.yourPosition")}
            stack
            className="ml-auto text-right [&>span]:self-end [&>.tnum]:font-medium"
          />
        </div>
      </Link>
      {!archived && (
        <IconButton
          icon={ledger.pinned ? "starFilled" : "star"}
          label={`${t(ledger.pinned ? "ledger.unpin" : "ledger.pin")}: ${ledger.name}`}
          pressed={ledger.pinned}
          disabled={togglePin.isPending}
          size="sm"
          onClick={() => togglePin.mutate(!ledger.pinned)}
        />
      )}
    </div>
  );
}

/** What happened lately, across every ledger. Nothing here is a balance - it is
 *  history, so an empty feed just hides rather than claiming "all settled". Each
 *  expense opens in place in its ledger, unless the feed also shows its deletion. */
function RecentActivity() {
  const { data, isPending, error } = useRecentActivity();
  if (isPending) return <Skeleton className="h-24 w-full" />;
  if (error || (data ?? []).length === 0) return null;
  const deleted = new Set(data.filter((e) => e.kind === "deleted").map((e) => e.expenseId));
  return (
    <section>
      <SectionHeading>{t("home.recent")}</SectionHeading>
      <ul className="rounded-[7px] border px-3.5" style={{ background: "var(--paper-2)", borderColor: "var(--line)" }}>
        {data.map((e) => (
          <ActivityItem key={e.id} event={e} deleted={deleted.has(e.expenseId)} />
        ))}
      </ul>
    </section>
  );
}

function ActivityItem({ event, deleted }: { event: ActivityEvent; deleted: boolean }) {
  const href =
    event.ledgerId && event.expenseId && !deleted
      ? expenseHref(event.ledgerId, event.expenseId)
      : `/ledgers/${event.ledgerId}`;
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] [overflow-wrap:anywhere]">{sentence(event)}</span>
        <span className="block text-[13px] [overflow-wrap:anywhere]" style={{ color: "var(--ink-3)" }}>
          <time dateTime={new Date(event.at).toISOString()}>{formatRelative(event.at)}</time>
          {event.ledgerName && <> · {event.ledgerName}</>}
        </span>
      </span>
    </>
  );
  return (
    <li className="border-b last:border-b-0" style={{ borderColor: "var(--line)" }}>
      {event.ledgerId ? (
        <Link to={href} className={`flex items-center gap-2.5 py-3 hover:bg-[var(--paper-sunk)] ${focusRing}`}>
          {body}
          <Icon name="chevronRight" size={16} />
        </Link>
      ) : (
        <div className="flex items-start gap-2.5 py-2.5">{body}</div>
      )}
    </li>
  );
}

export function LedgersTab() {
  const { data, isPending, error, refetch } = useLedgers();
  const me = useMe();
  // "choose" shows the three kinds; a kind shows its form. One sheet for both.
  const [sheet, setSheet] = useState<"choose" | LedgerKind | null>(null);

  if (isPending) return <ScreenSkeleton />;
  if (error)
    return (
      <EmptyState
        title={t("error.generic")}
        body={t("error.network")}
        action={
          <Button variant="ghost" onClick={() => refetch()}>
            {t("action.retry")}
          </Button>
        }
      />
    );

  const active = data.filter((l) => l.archivedAt === null);
  const archived = data.filter((l) => l.archivedAt !== null);
  const starred = active.filter((l) => l.pinned);
  const unstarred = active.filter((l) => !l.pinned);
  const overall = active.reduce((sum, l) => sum + l.net, 0);
  // Net alone hides the shape of it: being owed 5000 and owing 5000 is not the
  // same situation as owing nothing, and only one of them needs settling.
  const owed = active.reduce((sum, l) => sum + Math.max(0, l.net), 0);
  const owe = active.reduce((sum, l) => sum + Math.min(0, l.net), 0);
  // ADR 0008: a restricted account has no self-service way to create a ledger -
  // it waits on the owner to add it to one, or to promote it.
  const restricted = me.data?.accountType !== "full";
  // Never attach creation to the Starred group.
  const newLedger = restricted ? undefined : (
    <Button variant="ghost" size="sm" onClick={() => setSheet("choose")}>
      <Icon name="plus" size={16} />
      {t("home.newLedger")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t("app.name")}
        railTitle
        mark
        subtitle={me.data ? t("home.greeting", { name: me.data.displayName }) : undefined}
      />

      {active.length === 0 ? (
        // The empty state is the first thing a new account sees, so it carries its own
        // way out rather than pointing at the FAB and hoping.
        <EmptyState
          title={t("empty.ledgers")}
          body={t("empty.ledgersBody")}
          action={
            restricted ? undefined : (
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setSheet("trip")}>{t("add.trip")}</Button>
                <Button variant="ghost" onClick={() => setSheet("group")}>
                  {t("add.group")}
                </Button>
                <Button variant="ghost" onClick={() => setSheet("pair")}>
                  {t("add.pair")}
                </Button>
              </div>
            )
          }
        />
      ) : (
        <>
          <section className="mt-2 mb-5 border-y border-[var(--line-2)] py-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div>
                <Amount paise={overall} label={t("balances.overall")} hero />
                <p className="mt-1.5 text-[13px] text-[var(--ink-3)]">{t("home.overallCaption")}</p>
              </div>
              <Link
                to="/balances"
                className={`inline-flex min-h-11 items-center gap-1 rounded-md text-[14px] font-medium text-[var(--moss-2)] underline-offset-4 hover:underline ${focusRing}`}
              >
                {t("home.viewBalances")}
                <Icon name="chevronRight" size={16} />
              </Link>
            </div>
            {owed !== 0 && owe !== 0 && (
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-[var(--line)] pt-3">
                <Amount
                  paise={owed}
                  label={t("home.owed")}
                  tone="neutral"
                  stack
                  className="flex-1 [&>.tnum]:font-medium"
                />
                <Amount
                  paise={Math.abs(owe)}
                  label={t("home.owe")}
                  tone="neutral"
                  stack
                  className="flex-1 [&>.tnum]:font-medium"
                />
              </div>
            )}
          </section>

          {/* Starred and the rest get their own headings only when both exist. */}
          {starred.length > 0 && unstarred.length > 0 ? (
            <>
              <SectionHeading>{t("home.starred")}</SectionHeading>
              {starred.map((ledger) => (
                <LedgerRow key={ledger.id} ledger={ledger} />
              ))}
              <SectionHeading action={newLedger}>{t("home.otherLedgers")}</SectionHeading>
              {unstarred.map((ledger) => (
                <LedgerRow key={ledger.id} ledger={ledger} />
              ))}
            </>
          ) : (
            <>
              <SectionHeading action={newLedger}>{t("tabs.ledgers")}</SectionHeading>
              {active.map((ledger) => (
                <LedgerRow key={ledger.id} ledger={ledger} />
              ))}
            </>
          )}

          <div className="mt-5">
            <RecentActivity />
          </div>
        </>
      )}

      {/* Archived ledgers are settled history: present, but folded away so they never
          compete with the ledgers people are actually spending on. Shown even with no
          active ledgers, or they would vanish from home. */}
      {archived.length > 0 && (
        <details className="mt-5">
          <summary
            className={`flex min-h-11 cursor-pointer items-center rounded-[7px] border px-4 text-[14px] font-medium ${focusRing}`}
            style={{ borderColor: "var(--line-2)", color: "var(--ink-2)" }}
          >
            {t("home.archived", { count: archived.length })}
          </summary>
          <div className="mt-2">
            {archived.map((ledger) => (
              <LedgerRow key={ledger.id} ledger={ledger} />
            ))}
          </div>
        </details>
      )}

      <Sheet open={sheet !== null} onOpenChange={(o) => !o && setSheet(null)} title={t("home.newLedger")}>
        {sheet === "choose" ? (
          <div className="flex flex-col gap-2">
            {KINDS.map((k) => (
              <Button key={k} variant="ghost" block onClick={() => setSheet(k)}>
                <span className="flex flex-col items-center gap-0.5 py-1">
                  <span className="text-[15px] font-semibold">{t(`add.${k}`)}</span>
                  <span className="text-[13px] font-normal" style={{ color: "var(--ink-3)" }}>
                    {t(`add.${k}Body`)}
                  </span>
                </span>
              </Button>
            ))}
          </div>
        ) : (
          sheet && <LedgerForm kind={sheet} onDone={() => setSheet(null)} />
        )}
      </Sheet>
    </>
  );
}
