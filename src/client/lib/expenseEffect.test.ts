import { describe, expect, it } from "vitest";
import { expenseEffect } from "./expenseEffect";

const mk = (total: number, payerMemberId: string, shares: Record<string, number>) => ({
  total,
  payerMemberId,
  splits: Object.entries(shares).map(([memberId, amount]) => ({ memberId, amount })),
});

describe("expenseEffect", () => {
  // ₹6,500.00 split six ways, odd paise on the payer.
  const cab = mk(650_000, "rahul", { rahul: 108_335, me: 108_333, a: 108_333, b: 108_333, c: 108_333, d: 108_333 });

  it("is borrowed when someone else paid my share", () => {
    expect(expenseEffect(cab, "me")).toEqual({ kind: "borrowed", paise: -108_333 }); // −₹1,083.33
  });

  it("is lent when I paid for others", () => {
    expect(expenseEffect(cab, "rahul")).toEqual({ kind: "lent", paise: 541_665 }); // +₹5,416.65
  });

  it("is the whole total when the payer is not a participant", () => {
    const e = mk(900_00, "me", { a: 450_00, b: 450_00 }); // ₹900
    expect(expenseEffect(e, "me")).toEqual({ kind: "lent", paise: 900_00 });
    expect(expenseEffect(e, "a")).toEqual({ kind: "borrowed", paise: -450_00 });
  });

  it("is even when I paid only for myself, or my share is zero", () => {
    expect(expenseEffect(mk(100_00, "me", { me: 100_00 }), "me")).toEqual({ kind: "even" }); // ₹100
    expect(expenseEffect(mk(100_00, "a", { a: 100_00, me: 0 }), "me")).toEqual({ kind: "even" });
  });

  it("is none when I neither paid nor share", () => {
    expect(expenseEffect(mk(100_00, "a", { a: 50_00, b: 50_00 }), "me")).toEqual({ kind: "none" }); // ₹100
  });

  it("is pending with no splits, even when I paid", () => {
    expect(expenseEffect(mk(100_00, "me", {}), "me")).toEqual({ kind: "pending" }); // ₹100
    expect(expenseEffect(mk(100_00, "a", {}), "me")).toEqual({ kind: "pending" });
  });

  it("flips the sign on a refund", () => {
    const refund = mk(-600_00, "a", { a: -300_00, me: -300_00 }); // ₹600 back to a
    expect(expenseEffect(refund, "me")).toEqual({ kind: "lent", paise: 300_00 });
    expect(expenseEffect(refund, "a")).toEqual({ kind: "borrowed", paise: -300_00 });
  });

  it.each([
    ["expense", cab, ["rahul", "me", "a", "b", "c", "d"]],
    ["refund", mk(-100_00, "a", { a: -33_34, b: -33_33, c: -33_33 }), ["a", "b", "c"]], // ₹100
    ["payer outside the split", mk(100_00, "z", { a: 50_00, b: 50_00 }), ["z", "a", "b"]], // ₹100
  ])("sums to zero across members: %s", (_name, expense, members) => {
    const sum = members.reduce((total, id) => {
      const effect = expenseEffect(expense, id);
      return total + ("paise" in effect ? effect.paise : 0);
    }, 0);
    expect(sum).toBe(0);
  });
});
