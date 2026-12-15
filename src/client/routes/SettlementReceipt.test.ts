import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { TrailList } from "~/client/components/WhyTrail";
import { PaymentChoice } from "./SettleUp";
import { groupTransfers, bulkReadiness, canPrintReport } from "./settlementState";

describe("settlement receipt", () => {
  it("groups both sides of my position before unrelated transfers without changing the plan", () => {
    const rows = [
      { fromMemberId: "A", toMemberId: "B" },
      { fromMemberId: "A", toMemberId: "me" },
      { fromMemberId: "me", toMemberId: "C" },
    ];
    expect(groupTransfers(rows, "me").map((g) => g.rows)).toEqual([[rows[2], rows[1]], [rows[0]]]);
    expect(groupTransfers(rows).map((g) => g.rows)).toEqual([rows]);
  });
  it("links to the expense receipt and distinguishes a direct subtotal from the plan", () => {
    const render = (amount: number) =>
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(TrailList, {
            fromName: "Anu",
            toName: "Manu",
            amount,
            ledgerId: "trip",
            trail: [{ kind: "expense", id: "1", expenseId: "e&2", amount: 10050, at: 123456, description: "Dinner" }],
          }),
        ),
      );
    expect(render(10050)).toContain("/ledgers/trip?expense=e%262");
    expect(render(10050)).toContain("Direct balance between Anu and Manu");
    expect(render(10050)).not.toContain("other people");
    expect(render(15000)).toContain("other people");
  });
  it("only offers a UPI handoff for a valid request and never renders a submit control in the handoff", () => {
    const render = (method: "upi" | "manual", vpa: string | null, disabled: boolean, paise: number | null = 7) =>
      renderToStaticMarkup(
        createElement(PaymentChoice, { method, vpa, disabled, paise, name: "Asha", onChange: () => {} }),
      );
    expect(render("upi", "asha@bank", false)).toContain("am=0.07");
    expect(render("upi", "asha@bank", false)).not.toContain("<button");
    expect(render("upi", "asha@bank", false)).toContain("won’t record");
    expect(render("manual", "asha@bank", false)).not.toContain("upi://");
    expect(render("upi", null, false)).not.toContain("upi://");
    expect(render("upi", "asha@bank", true)).not.toContain("upi://");
    expect(render("upi", "asha@bank", false, null)).not.toContain("upi://");
  });
  it("does not preview a partial bulk payment when one contributing ledger is stale", () => {
    const ready = { isError: false, isPending: false, fetchStatus: "idle" };
    expect(bulkReadiness([ready])).toBe("ready");
    expect(bulkReadiness([ready, { ...ready, fetchStatus: "fetching" }])).toBe("pending");
    expect(bulkReadiness([ready, { ...ready, isError: true }])).toBe("error");
  });
  it("blocks cached reports when any request failed or is refreshing", () => {
    expect(canPrintReport(true, true, false, false)).toBe(true);
    expect(canPrintReport(true, true, true, false)).toBe(false);
    expect(canPrintReport(true, true, false, true)).toBe(false);
    expect(canPrintReport(false, true, false, false)).toBe(false);
    expect(canPrintReport(true, false, false, false)).toBe(false);
  });
});
