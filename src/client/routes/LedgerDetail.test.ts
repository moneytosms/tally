// Sort is client-side over already-fetched expenses. paidAt and total both
// need dedicated orderings - swapping the comparator sign is an easy mistake.
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route, Outlet } from "react-router";
import { qk } from "~/client/lib/queries";
import { t } from "~/client/i18n";
import { LedgerLayout } from "./LedgerLayout";
import { LedgerDetail, encodeExpenseParams, expenseHref, parseExpenseParams, sortExpenses } from "./LedgerDetail";
import type { Expense } from "~/client/lib/queries";

const mk = (id: string, paidAt: number, total: number, createdAt = paidAt): Expense => ({
  id,
  ledgerId: "L1",
  description: id,
  total,
  paidAt,
  createdAt,
  payerMemberId: "m_ada",
  categoryId: null,
  notes: null,
  mode: "equal",
  splits: [],
});

const expenses = [
  mk("mid", 2_000, 500_00), // ₹500
  mk("oldest", 1_000, 100_00), // ₹100
  mk("newest", 3_000, 900_00), // ₹900
];

describe("sortExpenses", () => {
  it("orders newest first by paidAt descending", () => {
    expect(sortExpenses(expenses, "newest").map((e) => e.id)).toEqual(["newest", "mid", "oldest"]);
  });

  it("orders oldest first by paidAt ascending", () => {
    expect(sortExpenses(expenses, "oldest").map((e) => e.id)).toEqual(["oldest", "mid", "newest"]);
  });

  it("orders by amount high to low", () => {
    expect(sortExpenses(expenses, "amountHigh").map((e) => e.id)).toEqual(["newest", "mid", "oldest"]);
  });

  it("orders by amount low to high", () => {
    expect(sortExpenses(expenses, "amountLow").map((e) => e.id)).toEqual(["oldest", "mid", "newest"]);
  });

  // paidAt is a calendar day, so same-day expenses tie on it. Entry time decides.
  it("breaks a same-day tie by entry time, latest entered first", () => {
    const day = 5_000;
    const sameDay = [mk("first", day, 100_00, 10), mk("third", day, 100_00, 30), mk("second", day, 100_00, 20)]; // ₹100 each
    expect(sortExpenses(sameDay, "newest").map((e) => e.id)).toEqual(["third", "second", "first"]);
    expect(sortExpenses(sameDay, "oldest").map((e) => e.id)).toEqual(["first", "second", "third"]);
    expect(sortExpenses(sameDay, "amountHigh").map((e) => e.id)).toEqual(["third", "second", "first"]);
  });

  it("does not mutate the input array", () => {
    const copy = [...expenses];
    sortExpenses(expenses, "oldest");
    expect(expenses).toEqual(copy);
  });

  it("sorts negative totals (refunds) correctly by amount", () => {
    const withRefund = [...expenses, mk("refund", 4_000, -50_00)];
    expect(sortExpenses(withRefund, "amountLow").map((e) => e.id)).toEqual(["refund", "oldest", "mid", "newest"]);
  });
});

describe("expense query in the URL", () => {
  // Local-midnight timestamps, so the day round trip does not depend on the machine's zone.
  const oct22 = new Date("2026-10-22T00:00:00").getTime();
  const oct30End = new Date("2026-10-30T23:59:59.999").getTime();

  it("round trips every filter and a non-default sort", () => {
    const query = {
      q: "coffee",
      categoryId: "cat_food",
      memberId: "m_ada",
      from: oct22,
      to: oct30End,
      sort: "amountHigh" as const,
    };
    const params = encodeExpenseParams(query);
    expect(params.get("from")).toBe("2026-10-22");
    expect(params.get("to")).toBe("2026-10-30");
    expect(parseExpenseParams(params)).toEqual(query);
  });

  it("omits defaults so the default view has a clean URL", () => {
    expect(encodeExpenseParams({ sort: "newest" }).toString()).toBe("");
  });

  it("ignores unknown params and unknown sort values", () => {
    const parsed = parseExpenseParams(new URLSearchParams("sort=toString&page=3&q="));
    expect(parsed).toEqual({
      sort: "newest",
      q: undefined,
      categoryId: undefined,
      memberId: undefined,
      from: undefined,
      to: undefined,
    });
  });

  it("ignores invalid dates, including impossible ones", () => {
    const parsed = parseExpenseParams(new URLSearchParams("from=22-10-2026&to=2026-02-31"));
    expect(parsed.from).toBeUndefined();
    expect(parsed.to).toBeUndefined();
  });
});

describe("opening an expense from a link", () => {
  it("is not a filter, so the next filter change drops it", () => {
    const params = new URLSearchParams(expenseHref("L1", "e1").split("?")[1]);
    expect(params.get("expense")).toBe("e1");
    expect(encodeExpenseParams(parseExpenseParams(params)).has("expense")).toBe(false);
  });
});

function renderRegister(rows: Expense[], search = "", archived = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.ledger("L1"), {
    id: "L1",
    name: "Trip",
    memberCount: 2,
    archivedAt: archived ? 1 : null,
    net: 0,
    budget: null,
    endDate: null,
  });
  client.setQueryData(qk.me, { id: "ada", accountType: "full" });
  client.setQueryData(qk.categories, []);
  client.setQueryData(qk.members("L1"), [
    { id: "m_ada", nickname: "Ada", userId: "ada", guestName: null, leftAt: null },
  ]);
  client.setQueryData(qk.expenses("L1"), rows);
  client.setQueryData([...qk.expenses("L1"), "search", {}], rows);
  return renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client },
      h(
        MemoryRouter,
        { initialEntries: ["/ledgers/L1" + search] },
        h(
          Routes,
          {},
          h(
            Route,
            { element: h(Outlet, { context: { addExpense: () => {} } }) },
            h(
              Route,
              { path: "/ledgers/:ledgerId", element: h(LedgerLayout) },
              h(Route, { index: true, element: h(LedgerDetail) }),
            ),
          ),
        ),
      ),
    ),
  );
}

describe("ledger register", () => {
  const morning = new Date("2026-07-01T09:00:00").getTime();
  const rows = [mk("Breakfast", morning, 100), mk("Lunch", morning + 3600000, 200), mk("Cab", morning + 86400000, 150)];
  it("groups dates once per local day, keeping amount sorts ungrouped", () => {
    for (const search of ["", "?sort=oldest"]) {
      const html = renderRegister(rows, search);
      expect(html.match(/<time /g)).toHaveLength(2);
      expect(html).toContain('dateTime="2026-07-01"');
    }
    const html = renderRegister(rows, "?sort=amountHigh");
    expect(html).not.toContain("<time ");
    expect(html.indexOf("Lunch")).toBeLessThan(html.indexOf("Cab"));
    expect(html.indexOf("Cab")).toBeLessThan(html.indexOf("Breakfast"));
    expect(html).toContain(t("filter.remove", { name: t("sort.amountHigh") }));
  });
  it("doesn't invent a personal share for a nonparticipant", () => {
    expect(renderRegister(rows)).not.toContain(t("expense.yourShare"));
    const refund = { ...mk("Return", morning, -200), splits: [{ memberId: "m_ada", amount: -100 }] };
    const html = renderRegister([refund]);
    expect(html).toContain(t("expense.refund"));
    expect(html).toContain(t("expense.yourShare"));
  });
  it("offers first steps only on active empty ledgers", () => {
    const active = renderRegister([]);
    const archived = renderRegister([], "", true);
    for (const label of [t("expense.add"), t("ledgerNav.addPeople")]) {
      expect(active).toContain(label);
      expect(archived).not.toContain(label);
    }
  });
});
