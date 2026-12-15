import { Fragment, useEffect, useRef, useState } from "react";
import { useOutletContext, useParams, useSearchParams } from "react-router";
import {
  Amount,
  Badge,
  Button,
  Icon,
  EmptyState,
  Field,
  FilterChip,
  Input,
  SearchField,
  Select,
  Skeleton,
} from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import { FilterSheet } from "~/client/components/FilterSheet";
import { ExpenseSheet } from "~/client/components/ExpenseSheet";
import {
  useCategories,
  useExpenseSearch,
  useExpenses,
  useMe,
  useMembers,
  type Expense,
  type ExpenseFilters,
  type Member,
} from "~/client/lib/queries";
import { formatDate } from "~/client/lib/format";
import { t } from "~/client/i18n";
import type { LedgerActions } from "./LedgerLayout";
import { compareExpensesNewest } from "~/shared/expenseOrder";

const memberName = (m: Member | undefined) => m?.nickname ?? t("member.unknown");

export type ExpenseSort = "newest" | "oldest" | "amountHigh" | "amountLow";
export type ExpenseQuery = ExpenseFilters & { sort: ExpenseSort };

const sortComparators: Record<ExpenseSort, (a: Expense, b: Expense) => number> = {
  newest: compareExpensesNewest,
  oldest: (a, b) => compareExpensesNewest(b, a),
  amountHigh: (a, b) => b.total - a.total || compareExpensesNewest(a, b),
  amountLow: (a, b) => a.total - b.total || compareExpensesNewest(a, b),
};

export function sortExpenses(expenses: Expense[], sort: ExpenseSort): Expense[] {
  return [...expenses].sort(sortComparators[sort]);
}

// Days in the URL are local yyyy-mm-dd. `to` is end-of-day so the picked day is inclusive.
const pad = (n: number) => String(n).padStart(2, "0");
const toDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const fromDay = (value: string | null | undefined, end: boolean): number | undefined => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const ms = new Date(`${value}T${end ? "23:59:59.999" : "00:00:00"}`).getTime();
  // Rejects impossible dates such as 2026-02-31, which Date would silently roll over.
  return Number.isNaN(ms) || toDay(ms) !== value ? undefined : ms;
};

/** Opens one expense's sheet on arrival. Not a filter, so encodeExpenseParams drops it. */
export const EXPENSE_PARAM = "expense";

/** Link to a ledger's expense list with that expense's sheet open. */
export const expenseHref = (ledgerId: string, expenseId: string) =>
  `/ledgers/${ledgerId}?${EXPENSE_PARAM}=${encodeURIComponent(expenseId)}`;

/** Search, filters and sort live in the URL so they survive opening an expense and the Back button. */
export function parseExpenseParams(params: URLSearchParams): ExpenseQuery {
  const sort = params.get("sort") as ExpenseSort;
  return {
    q: params.get("q") || undefined,
    sort: Object.hasOwn(sortComparators, sort) ? sort : "newest",
    categoryId: params.get("category") || undefined,
    memberId: params.get("person") || undefined,
    from: fromDay(params.get("from"), false),
    to: fromDay(params.get("to"), true),
  };
}

export function encodeExpenseParams(query: ExpenseQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.sort !== "newest") params.set("sort", query.sort);
  if (query.categoryId) params.set("category", query.categoryId);
  if (query.memberId) params.set("person", query.memberId);
  if (query.from !== undefined) params.set("from", toDay(query.from));
  if (query.to !== undefined) params.set("to", toDay(query.to));
  return params;
}

function ExpenseRow({
  expense,
  payer,
  myMemberId,
  onSelect,
  byAmount,
}: {
  expense: Expense;
  payer: Member | undefined;
  myMemberId?: string;
  onSelect: (expense: Expense) => void;
  byAmount: boolean;
}) {
  // A Refund is an Expense with a negative total. It must not read as an expense.
  const isRefund = expense.total < 0;
  const myShare = myMemberId ? expense.splits.find((s) => s.memberId === myMemberId) : undefined;
  const who = t(isRefund ? "expense.refundedBy" : "expense.paidByName", { name: memberName(payer) });
  // When sorting by total, the prominent figure is the one that determined the order.
  const total = <Amount paise={expense.total} label={t("expense.total")} tone="neutral" className="justify-end" />;
  const share = myShare && (
    <Amount paise={myShare.amount} label={t("expense.yourShare")} tone="neutral" className="justify-end" />
  );
  return (
    <button
      type="button"
      onClick={() => onSelect(expense)}
      className={`row-in flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-[var(--line)] py-3 text-left transition-colors hover:bg-[var(--paper-2)] active:bg-[var(--paper-sunk)] ${focusRing}`}
    >
      <span className="min-w-0 flex-[1_1_7rem]">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="line-clamp-2 text-[16px] leading-snug font-medium [overflow-wrap:anywhere]">
            {expense.description}
          </span>
          {isRefund && <Badge>{t("expense.refund")}</Badge>}
        </span>
        <span className="mt-1 block text-[13px] leading-snug text-[var(--ink-3)] [overflow-wrap:anywhere]">
          {byAmount ? t("expense.rowMeta", { who, date: formatDate(expense.paidAt) }) : who}
        </span>
      </span>
      <span className="ml-auto flex max-w-full flex-col items-end text-right">
        <span className="flex [&_.tnum]:font-medium">{byAmount || !share ? total : share}</span>
        {share && (
          <span className="flex [&_.tnum]:text-[13px] [&_.tnum]:text-[var(--ink-2)]!">{byAmount ? share : total}</span>
        )}
      </span>
    </button>
  );
}

export function LedgerDetail() {
  const { ledgerId = "" } = useParams();
  const actions = useOutletContext<LedgerActions | null>();
  const members = useMembers(ledgerId);
  const categories = useCategories();
  const me = useMe();

  const [params, setParams] = useSearchParams();
  const { sort, ...filters } = parseExpenseParams(params);
  // Replace, not push: each keystroke or filter change must not add a Back step.
  const update = (change: (query: ExpenseQuery) => ExpenseQuery) =>
    setParams((prev) => encodeExpenseParams(change(parseExpenseParams(prev))), { replace: true });

  // Typing is local; the URL (and the request) follows after a pause.
  const [qInput, setQInput] = useState(filters.q ?? "");
  const qTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(qTimer.current), []);
  const onSearch = (value: string) => {
    setQInput(value);
    clearTimeout(qTimer.current);
    qTimer.current = setTimeout(() => update((q) => ({ ...q, q: value || undefined })), 250);
  };
  const clearAll = () => {
    clearTimeout(qTimer.current);
    setQInput("");
    update(() => ({ sort: "newest" }));
  };
  const patch = (p: Partial<ExpenseQuery>) => {
    // Applying a chip while typing must not let the older debounce overwrite the new filter.
    clearTimeout(qTimer.current);
    update((q) => ({ ...q, q: qInput || undefined, ...p }));
  };

  const [sheetOpen, setSheetOpen] = useState(false);
  // Store the id, not the expense: the detail is read from the list each render, so a restore or edit shows.
  // `?expense=<id>` opens one directly, e.g. from an insights category.
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get(EXPENSE_PARAM));
  const closeExpense = () => {
    setSelectedId(null);
    if (params.has(EXPENSE_PARAM))
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete(EXPENSE_PARAM);
          return next;
        },
        { replace: true },
      );
  };

  // The unfiltered list is kept alongside the filtered one purely so the result
  // count can say "3 of 20" - the server is the only thing that filters.
  const all = useExpenses(ledgerId);
  const expenses = useExpenseSearch(ledgerId, filters);
  // If the expense leaves the list (e.g. deleted), the sheet closes.
  const selected = (all.data ?? []).find((e) => e.id === selectedId);

  const byId = new Map((members.data ?? []).map((m) => [m.id, m]));
  const myMemberId = (members.data ?? []).find((m) => m.userId === me.data?.id)?.id;
  const byAmount = sort === "amountHigh" || sort === "amountLow";
  const rows = sortExpenses(expenses.data ?? [], sort);

  // Search is not a filter: it is shown in the field, not as a chip or in the count.
  const filterCount =
    [filters.categoryId, filters.memberId, filters.from, filters.to].filter((v) => v !== undefined).length +
    (sort !== "newest" ? 1 : 0);
  const applied = filterCount > 0 || Boolean(filters.q);
  const showToolbar = (all.data?.length ?? 0) > 0 || applied;

  const category = (categories.data ?? []).find((c) => c.id === filters.categoryId);
  const member = (members.data ?? []).find((m) => m.id === filters.memberId);
  const chips: { key: string; label: string; reset: Partial<ExpenseQuery> }[] = [
    ...(filters.categoryId
      ? [
          {
            key: "category",
            label: category?.name ?? t("search.category"),
            reset: { categoryId: undefined },
          },
        ]
      : []),
    ...(filters.memberId
      ? [
          {
            key: "member",
            label: member ? memberName(member) : t("search.member"),
            reset: { memberId: undefined },
          },
        ]
      : []),
    ...(filters.from !== undefined
      ? [
          {
            key: "from",
            label: t("search.chipFrom", { date: formatDate(filters.from) }),
            reset: { from: undefined },
          },
        ]
      : []),
    ...(filters.to !== undefined
      ? [
          {
            key: "to",
            label: t("search.chipTo", { date: formatDate(filters.to) }),
            reset: { to: undefined },
          },
        ]
      : []),
    ...(sort !== "newest" ? [{ key: "sort", label: t(`sort.${sort}`), reset: { sort: "newest" as const } }] : []),
  ];

  return (
    <>
      {showToolbar && (
        <div className="sticky top-0 z-10 pb-2" style={{ background: "var(--paper)" }}>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SearchField
                value={qInput}
                onChange={onSearch}
                label={t("search.label")}
                placeholder={t("search.placeholder")}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-label={
                filterCount ? `${t("filter.open")}, ${t("badge.count", { count: filterCount })}` : t("filter.open")
              }
              aria-haspopup="dialog"
              onClick={() => setSheetOpen(true)}
            >
              <Icon name="filter" size={18} />
              <span className="hidden min-[360px]:inline">{t("filter.activityOpen")}</span>
              {filterCount > 0 && <span className="tnum text-[var(--moss-2)]">{filterCount}</span>}
            </Button>
          </div>
        </div>
      )}

      {showToolbar && applied && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <FilterChip key={c.key} removeLabel={t("filter.remove", { name: c.label })} onRemove={() => patch(c.reset)}>
              {c.label}
            </FilterChip>
          ))}
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[13px]" style={{ color: "var(--ink-3)" }} role="status" aria-live="polite">
              {t("search.results", { count: rows.length, total: all.data?.length ?? rows.length })}
              {expenses.isFetching && !expenses.isPending && ` · ${t("search.updating")}`}
            </span>
            {chips.length + Number(Boolean(filters.q)) > 1 && rows.length > 0 && (
              <button
                type="button"
                onClick={clearAll}
                className={`min-h-11 text-[14px] font-medium text-[var(--moss-2)] hover:underline ${focusRing}`}
              >
                {t("filter.clearAll")}
              </button>
            )}
          </div>
        </div>
      )}

      {expenses.isPending ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-[68px] w-full" />
          <Skeleton className="h-[68px] w-full" />
          <Skeleton className="h-[68px] w-full" />
        </div>
      ) : expenses.error ? (
        <EmptyState
          title={t("error.generic")}
          body={t("error.network")}
          action={
            <Button size="sm" variant="ghost" onClick={() => expenses.refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        applied ? (
          <EmptyState
            title={t("search.none")}
            action={
              <Button size="sm" variant="ghost" onClick={clearAll}>
                {t("filter.clearAll")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t("empty.expenses")}
            body={actions?.addExpense ? t("empty.expensesBody") : undefined}
            action={
              actions?.addExpense && (
                <div className="flex flex-wrap justify-center gap-2">
                  {actions.addPeople && (
                    <Button variant="ghost" onClick={actions.addPeople}>
                      {t("ledgerNav.addPeople")}
                    </Button>
                  )}
                  <Button onClick={actions.addExpense}>{t("expense.add")}</Button>
                </div>
              )
            }
          />
        )
      ) : (
        rows.map((e, index) => (
          <Fragment key={e.id}>
            {!byAmount && (index === 0 || toDay(e.paidAt) !== toDay(rows[index - 1]!.paidAt)) && (
              <h2 className="mt-4 border-b border-[var(--line-2)] pb-1.5 text-[13px] font-semibold text-[var(--ink-2)]">
                <time dateTime={toDay(e.paidAt)}>{formatDate(e.paidAt)}</time>
              </h2>
            )}
            <ExpenseRow
              byAmount={byAmount}
              expense={e}
              payer={byId.get(e.payerMemberId)}
              myMemberId={myMemberId}
              onSelect={(x) => setSelectedId(x.id)}
            />
          </Fragment>
        ))
      )}

      <FilterSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title={t("filter.title")}
        showLabel={t("filter.showExpenses", { count: rows.length })}
        onClear={clearAll}
      >
        <Field label={t("sort.label")}>
          <Select value={sort} onChange={(e) => patch({ sort: e.target.value as ExpenseSort })}>
            <option value="newest">{t("sort.newest")}</option>
            <option value="oldest">{t("sort.oldest")}</option>
            <option value="amountHigh">{t("sort.amountHigh")}</option>
            <option value="amountLow">{t("sort.amountLow")}</option>
          </Select>
        </Field>
        <Field label={t("search.category")}>
          <Select value={filters.categoryId ?? ""} onChange={(e) => patch({ categoryId: e.target.value || undefined })}>
            <option value="">{t("search.anyCategory")}</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.icon} {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("search.member")}>
          <Select value={filters.memberId ?? ""} onChange={(e) => patch({ memberId: e.target.value || undefined })}>
            <option value="">{t("search.anyMember")}</option>
            {(members.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.nickname}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("search.from")}>
          <Input
            type="date"
            value={filters.from !== undefined ? toDay(filters.from) : ""}
            onChange={(e) => patch({ from: fromDay(e.target.value, false) })}
          />
        </Field>
        <Field label={t("search.to")}>
          <Input
            type="date"
            value={filters.to !== undefined ? toDay(filters.to) : ""}
            onChange={(e) => patch({ to: fromDay(e.target.value, true) })}
          />
        </Field>
      </FilterSheet>

      {selected && (
        <ExpenseSheet
          ledgerId={ledgerId}
          expense={selected}
          members={members.data ?? []}
          open
          onOpenChange={(o) => !o && closeExpense()}
        />
      )}
    </>
  );
}
