import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { qk } from "~/client/lib/queries";
import { InsightsTab } from "./InsightsTab";
import { describe, expect, it } from "vitest";
import { parseCustomRange } from "~/client/routes/InsightsTab";

describe("parseCustomRange", () => {
  it("returns local start-of-day/end-of-day bounds, inclusive", () => {
    const bounds = parseCustomRange("2026-01-01", "2026-01-31");
    expect(bounds).not.toBeNull();
    const from = new Date(bounds!.from);
    const to = new Date(bounds!.to);
    expect([from.getFullYear(), from.getMonth(), from.getDate()]).toEqual([2026, 0, 1]);
    expect([from.getHours(), from.getMinutes(), from.getSeconds()]).toEqual([0, 0, 0]);
    expect([to.getFullYear(), to.getMonth(), to.getDate()]).toEqual([2026, 0, 31]);
    expect([to.getHours(), to.getMinutes(), to.getSeconds()]).toEqual([23, 59, 59]);
    expect(bounds!.to).toBeGreaterThan(bounds!.from);
  });

  it("is inclusive of a single-day range", () => {
    const bounds = parseCustomRange("2026-03-15", "2026-03-15");
    expect(bounds).not.toBeNull();
    expect(bounds!.to).toBeGreaterThan(bounds!.from); // spans the whole day
  });

  it("returns null when the end date is before the start date", () => {
    expect(parseCustomRange("2026-03-15", "2026-03-10")).toBeNull();
  });

  it("returns null when either input is empty", () => {
    expect(parseCustomRange("", "2026-03-15")).toBeNull();
    expect(parseCustomRange("2026-03-15", "")).toBeNull();
    expect(parseCustomRange("", "")).toBeNull();
  });
});

it.each([90_000, 0, -90_000])("shows payment activity with zero personal share (%i)", (paid) => {
  const client = new QueryClient();
  client.setQueryData(qk.insights(null, null), {
    totals: { paid, spent: 0, expenseCount: paid === 0 ? 2 : 1, ledgerCount: 1 },
    byCategory: [],
    byMonth: [],
    mostSpentWith: [],
  });
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(InsightsTab))),
  );
  expect(html).toMatch(/your share/i);
  expect(html).toContain("You paid");
  expect(html).toContain("You paid for others");
  if (paid) expect(html).toContain("₹900.00");
  if (paid < 0) expect(html).toContain("−");
  expect(html).not.toContain("Most spent with");
});
