// Sort is client-side over already-fetched expenses. paidAt and total both
// need dedicated orderings - swapping the comparator sign is an easy mistake.
import { describe, expect, it } from "vitest";
import {
  dayHeading,
  encodeExpenseParams,
  expenseHref,
  groupByDay,
  parseExpenseParams,
  sortExpenses,
} from "./LedgerDetail";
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

describe("day groups", () => {
  // Local times, so the calendar day does not depend on the machine's zone.
  const at = (value: string) => new Date(value).getTime();

  it("groups a sorted list by local calendar day, in either direction", () => {
    const list = [
      mk("late", at("2026-12-28T23:59:00"), 100_00), // ₹100
      mk("early", at("2026-12-28T00:00:00"), 100_00),
      mk("before", at("2026-12-27T23:59:00"), 100_00),
    ];
    const ids = (xs: Expense[]) => groupByDay(xs).map((g) => [g.day, g.expenses.map((e) => e.id)]);
    expect(ids(list)).toEqual([
      ["2026-12-28", ["late", "early"]],
      ["2026-12-27", ["before"]],
    ]);
    expect(ids([...list].reverse())).toEqual([
      ["2026-12-27", ["before"]],
      ["2026-12-28", ["early", "late"]],
    ]);
    expect(groupByDay([])).toEqual([]);
  });

  it("names today and yesterday, and dates everything else", () => {
    const now = at("2027-01-01T10:00:00");
    expect(dayHeading(at("2027-01-01T00:00:00"), now)).toBe("Today");
    expect(dayHeading(at("2026-12-31T23:00:00"), now)).toBe("Yesterday");
    expect(dayHeading(at("2026-12-30T12:00:00"), now)).toMatch(/30 Dec.* 2026/);
    expect(dayHeading(at("2027-01-02T12:00:00"), now)).toMatch(/2 Jan.* 2027/);
  });
});
