import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExpenseRow } from "./ExpenseRow";
import type { Expense } from "~/client/lib/queries";

const expense = (total: number, payerMemberId: string, splits: Expense["splits"]): Expense => ({
  id: "e1",
  ledgerId: "L1",
  description: "Cab",
  total,
  paidAt: 0,
  createdAt: 0,
  payerMemberId,
  categoryId: null,
  notes: null,
  mode: "equal",
  splits,
});

const render = (e: Expense) =>
  renderToStaticMarkup(
    createElement(ExpenseRow, {
      expense: e,
      payer: { id: "a", userId: "u", guestName: null, nickname: "Rahul", leftAt: null },
      myMemberId: "me",
      onSelect: () => {},
    }),
  );

const both = (total: number) => [
  { memberId: "me", amount: total / 2 },
  { memberId: "a", amount: total / 2 },
];

describe("ExpenseRow", () => {
  it("says borrowed with a signed amount when someone else paid", () => {
    const html = render(expense(200_00, "a", both(200_00))); // ₹200
    expect(html).toContain("You borrowed");
    expect(html).toContain("Rahul paid");
    expect(html).toContain("−</span>₹100.00");
  });

  it("uses refund words and shows the total without a double negative", () => {
    const html = render(expense(-200_00, "a", both(-200_00))); // ₹200 back
    expect(html).toContain("You get back");
    expect(html).toContain("Rahul received");
    expect(html).toContain("+</span>₹100.00");
    expect(html).not.toContain("−");
  });

  it("shows no effect while the splits are unknown", () => {
    const html = render(expense(200_00, "me", [])); // ₹200
    expect(html).toContain("Saving…");
    expect(html).not.toContain("You lent");
  });
});
