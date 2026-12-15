// A ledger's shell: header, position, and the sections as tabs. Each section is
// a child route, so the header and position stay put while switching between them.
import { Suspense, useState } from "react";
import { Link, NavLink, Outlet, useOutletContext, useLocation, useMatch, useParams } from "react-router";
import {
  Amount,
  EmptyState,
  LedgerMark,
  PageHeader,
  ScreenSkeleton,
  Sheet,
  Icon,
  focusRing,
} from "~/client/components/ui";
import { LedgerMenu, MembersPanel } from "~/client/components/LedgerMenu";
import { BurnRate, runFor } from "~/client/routes/LedgersTab";
import { useLedger } from "~/client/lib/queries";
import { t } from "~/client/i18n";

export type LedgerActions = { addExpense?: () => void; addPeople?: () => void };

export function LedgerLayout() {
  const shell = useOutletContext<Pick<LedgerActions, "addExpense"> | null>();
  const [membersOpen, setMembersOpen] = useState(false);
  const { ledgerId = "" } = useParams();
  const ledger = useLedger(ledgerId);
  const { pathname } = useLocation();
  // The position is shown once, on the Expenses tab. Other tabs would repeat it.
  const onExpenses = useMatch({ path: "/ledgers/:ledgerId", end: true }) !== null;

  // Back stays available while loading or failing, so there is no dead end.
  if (ledger.isPending) {
    return (
      <>
        <PageHeader title={t("app.name")} back="/" />
        <ScreenSkeleton />
      </>
    );
  }
  if (ledger.error) {
    return (
      <>
        <PageHeader title={t("app.name")} back="/" />
        <EmptyState title={t("error.generic")} body={t("error.network")} />
      </>
    );
  }

  const l = ledger.data;
  const openMembers = () => setMembersOpen(true);
  const actions: LedgerActions = l.archivedAt === null ? { addExpense: shell?.addExpense, addPeople: openMembers } : {};
  const sections = [
    { to: `/ledgers/${ledgerId}`, label: t("ledgerNav.expenses"), end: true },
    { to: `/ledgers/${ledgerId}/settle`, label: t("ledgerNav.settle") },
    { to: `/ledgers/${ledgerId}/activity`, label: t("ledgerNav.activity") },
    { to: `/ledgers/${ledgerId}/insights`, label: t("ledgerNav.insights") },
  ];

  return (
    <>
      <PageHeader
        leading={<LedgerMark color={l.color} emoji={l.emoji} name={l.name} size="md" />}
        title={l.name}
        subtitle={runFor(l.endDate) ?? undefined}
        back="/"
        action={
          <>
            <button
              type="button"
              onClick={openMembers}
              aria-haspopup="dialog"
              aria-label={t("expense.member", { count: l.memberCount })}
              className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md text-[14px] text-[var(--ink-2)] hover:bg-[var(--paper-sunk)] ${focusRing}`}
            >
              <Icon name="users" size={18} />
              <span className="sm:hidden">{l.memberCount}</span>
              <span className="hidden sm:inline">{t("expense.member", { count: l.memberCount })}</span>
            </button>
            <LedgerMenu ledger={l} />
          </>
        }
      />

      <Sheet open={membersOpen} onOpenChange={setMembersOpen} title={t("ledger.menu.members")}>
        {membersOpen && <MembersPanel ledgerId={ledgerId} />}
      </Sheet>

      {onExpenses && (
        <section className="border-t border-[var(--line)] pt-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Amount paise={l.net} label={t("ledger.yourPosition")} hero />
            {l.net !== 0 && (
              <Link
                to={`/ledgers/${ledgerId}/settle`}
                className={`inline-flex min-h-11 items-center gap-1 rounded-md text-[14px] font-medium text-[var(--moss-2)] underline-offset-4 hover:underline ${focusRing}`}
              >
                {t("ledgerNav.why")}
                <Icon name="chevronRight" size={16} />
              </Link>
            )}
          </div>
          <BurnRate ledger={l} />
        </section>
      )}

      <nav
        aria-label={t("ledgerNav.label")}
        className="mb-3 flex flex-wrap justify-between gap-x-2 border-b border-[var(--line-2)]"
      >
        {sections.map((section) => (
          <NavLink
            key={section.to}
            to={section.to}
            end={section.end}
            className={({ isActive }) =>
              `flex min-h-11 flex-auto items-center justify-center border-b-2 text-[13px] font-medium sm:text-[15px] ${isActive ? "border-[var(--moss)] text-[var(--moss-2)]" : "border-transparent text-[var(--ink-2)] hover:bg-[var(--paper-sunk)]"} ${focusRing}`
            }
          >
            {section.label}
          </NavLink>
        ))}
      </nav>

      <Suspense fallback={<ScreenSkeleton />}>
        {/* Only the tab content fades; the header above stays put between tabs. */}
        <div key={pathname} className="page-in">
          <Outlet context={actions} />
        </div>
      </Suspense>
    </>
  );
}
