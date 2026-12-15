// Amounts are paise, written as integers with the rupee value in a comment.
import { beforeEach, describe, expect, it } from "vitest";
import expensesRouter from "~/server/routes/expenses";
import insightsRouter from "~/server/routes/insights";
import { SESSION_COOKIE, createSession } from "~/server/auth/session";
import { type Harness, NOW, mount, req, setup } from "~/server/routes/_test-harness";

let h: Harness;
let app: ReturnType<typeof mount>;

beforeEach(async () => {
  h = await setup();
  app = mount(h, expensesRouter, insightsRouter);
});

type Insights = {
  totals: { spent: number; paid: number; expenseCount: number; ledgerCount: number };
  byCategory: Array<{
    categoryId: string | null;
    name: string;
    icon: string | null;
    spent: number;
    count: number;
    items: Array<{ expenseId: string; ledgerName: string | null; description: string; paidAt: number; amount: number }>;
  }>;
  byMonth: Array<{ month: string; spent: number }>;
  mostSpentWith: Array<{ userId: string; displayName: string; sharedExpenseCount: number; sharedTotal: number }>;
};

const expense = (ledgerId: string, body: object) =>
  app.request(
    req(h, `/api/ledgers/${ledgerId}/expenses`, {
      method: "POST",
      json: { description: "x", paidAtEpochMs: NOW, categoryId: null, notes: null, mode: "equal", ...body },
    }),
  );

const insights = async (qs = "") => (await (await app.request(req(h, `/api/insights${qs}`))).json()) as Insights;

describe("GET /insights", () => {
  it("sums only the caller's own shares into totals.spent", async () => {
    // ₹100.00 total, Ada's share is ₹50.00
    await expense("L1", {
      total: 10_000,
      payerMemberId: "m_bob",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    });

    const i = await insights();
    expect(i.totals.spent).toBe(5_000); // ₹50.00, not the ₹100.00 total
    expect(i.totals.expenseCount).toBe(1);
  });

  it("counts totals.paid for expenses the caller paid, even ones they didn't split", async () => {
    // Ada pays for Bob and the guest only - Ada is not a participant.
    await expense("L1", {
      total: 8_000,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_bob" }, { memberId: "m_guest" }],
    }); // ₹80.00

    const i = await insights();
    expect(i.totals.expenseCount).toBe(1);
    expect(i.totals.paid).toBe(8_000);
    expect(i.totals.spent).toBe(0); // not a participant, so no share
  });

  it("counts paid-only expenses even when a refund zeroes out the total", async () => {
    for (const total of [90_000, -90_000]) {
      await expense("L1", {
        total,
        payerMemberId: "m_ada",
        participants: [{ memberId: "m_bob" }, { memberId: "m_guest" }],
      });
    }
    expect((await insights()).totals).toEqual({ spent: 0, paid: 0, expenseCount: 2, ledgerCount: 1 });
  });

  it("deduplicates the payer's own split and reconciles both signed member columns on a refund", async () => {
    await expense("L1", {
      total: -9_000,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    });
    expect((await insights()).totals).toEqual({ spent: -4_500, paid: -9_000, expenseCount: 1, ledgerCount: 1 });
    const ledger = await ledgerInsights("L1");
    expect(ledger.byMember.reduce((sum, m) => sum + m.paid, 0)).toBe(-9_000);
    expect(ledger.byMember.reduce((sum, m) => sum + m.share, 0)).toBe(-9_000);
  });

  it("orders byCategory by spent descending and collapses uncategorised", async () => {
    await expense("L1", {
      total: 10_000,
      payerMemberId: "m_ada",
      categoryId: "cat_food",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹50.00
    await expense("L1", {
      total: 20_000,
      payerMemberId: "m_ada",
      categoryId: "cat_transport",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹100.00
    await expense("L1", {
      total: 4_000,
      payerMemberId: "m_ada",
      categoryId: null,
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹20.00

    const i = await insights();
    expect(i.byCategory.map((c) => c.categoryId)).toEqual(["cat_transport", "cat_food", null]);
    expect(i.byCategory.find((c) => c.categoryId === null)).toMatchObject({
      name: "Uncategorised",
      spent: 2_000,
      count: 1,
    });
    expect(i.byCategory.find((c) => c.categoryId === "cat_food")).toMatchObject({ name: "Food & Drink", spent: 5_000 });
  });

  it("lists each category's expenses newest first, at the caller's share, summing to spent", async () => {
    const jan = Date.UTC(2026, 0, 15);
    const feb = Date.UTC(2026, 1, 15);
    await expense("L1", {
      description: "Older",
      total: 10_000, // ₹100.00, Ada's share ₹50.00
      paidAtEpochMs: jan,
      payerMemberId: "m_bob",
      categoryId: "cat_food",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    });
    await expense("L1", {
      description: "Newer",
      total: 3_000, // ₹30.00, Ada's share ₹30.00
      paidAtEpochMs: feb,
      payerMemberId: "m_ada",
      categoryId: "cat_food",
      participants: [{ memberId: "m_ada" }],
    });

    const food = (await insights()).byCategory.find((c) => c.categoryId === "cat_food")!;
    expect(food.items.map((i) => [i.description, i.amount, i.paidAt])).toEqual([
      ["Newer", 3_000, feb],
      ["Older", 5_000, jan],
    ]);
    expect(food.items.every((i) => typeof i.ledgerName === "string")).toBe(true);
    expect(food.items.reduce((a, i) => a + i.amount, 0)).toBe(food.spent);
  });

  it("fills a gap month with 0, ascending", async () => {
    const jan = Date.UTC(2026, 0, 15);
    const apr = Date.UTC(2026, 3, 15);
    await expense("L1", {
      total: 2_000,
      paidAtEpochMs: jan,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹20.00
    await expense("L1", {
      total: 4_000,
      paidAtEpochMs: apr,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹40.00

    const i = await insights();
    expect(i.byMonth.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    expect(i.byMonth.map((m) => m.spent)).toEqual([2_000, 0, 0, 4_000]);
  });

  it("ranks mostSpentWith by sharedTotal and excludes the guest", async () => {
    // Ada shares two expenses with Bob, one with the guest.
    await expense("L1", {
      total: 10_000,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹50.00
    await expense("L1", {
      total: 6_000,
      payerMemberId: "m_bob",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹30.00
    await expense("L1", {
      total: 4_000,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }, { memberId: "m_guest" }],
    }); // Ada: ₹20.00

    const i = await insights();
    expect(i.mostSpentWith).toEqual([
      { userId: "u_bob", displayName: "Bob", sharedExpenseCount: 2, sharedTotal: 8_000 },
    ]);
  });

  it("excludes a soft-deleted expense from every figure", async () => {
    const { id } = (await (
      await expense("L1", {
        total: 10_000,
        payerMemberId: "m_ada",
        participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
      })
    ) // ₹50.00
      .json()) as { id: string };
    await expense("L1", {
      total: 2_000,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // ₹10.00

    await app.request(req(h, `/api/ledgers/L1/expenses/${id}`, { method: "DELETE" }));

    const i = await insights();
    expect(i.totals.spent).toBe(1_000); // only the ₹2,000 (₹10.00) expense
    expect(i.totals.expenseCount).toBe(1);
    expect(i.mostSpentWith).toEqual([
      { userId: "u_bob", displayName: "Bob", sharedExpenseCount: 1, sharedTotal: 1_000 },
    ]);
  });

  it("returns zeros and empty arrays for a user with no expenses", async () => {
    const i = await insights();
    expect(i).toEqual({
      totals: { spent: 0, paid: 0, expenseCount: 0, ledgerCount: 0 },
      byCategory: [],
      byMonth: [],
      mostSpentWith: [],
    });
  });

  it("`from` excludes older expenses", async () => {
    const jan = Date.UTC(2026, 0, 15);
    const mar = Date.UTC(2026, 2, 15);
    await expense("L1", {
      total: 2_000,
      paidAtEpochMs: jan,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹20.00
    await expense("L1", {
      total: 4_000,
      paidAtEpochMs: mar,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹40.00

    const i = await insights(`?from=${Date.UTC(2026, 1, 1)}`);
    expect(i.totals.spent).toBe(4_000);
    expect(i.byMonth).toEqual([{ month: "2026-03", spent: 4_000 }]);
  });

  it("`to` excludes newer expenses, inclusive of the boundary instant", async () => {
    const jan = Date.UTC(2026, 0, 15);
    const feb = Date.UTC(2026, 1, 15);
    const mar = Date.UTC(2026, 2, 15);
    await expense("L1", {
      total: 2_000,
      paidAtEpochMs: jan,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹20.00
    await expense("L1", {
      total: 4_000,
      paidAtEpochMs: feb,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹40.00
    await expense("L1", {
      total: 8_000,
      paidAtEpochMs: mar,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹80.00

    const i = await insights(`?to=${feb}`);
    expect(i.totals.spent).toBe(6_000); // jan + feb, not mar
    expect(i.byMonth).toEqual([
      { month: "2026-01", spent: 2_000 },
      { month: "2026-02", spent: 4_000 },
    ]);
  });

  it("`from` and `to` together select an inclusive window", async () => {
    const jan = Date.UTC(2026, 0, 15);
    const feb = Date.UTC(2026, 1, 15);
    const mar = Date.UTC(2026, 2, 15);
    await expense("L1", {
      total: 2_000,
      paidAtEpochMs: jan,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹20.00
    await expense("L1", {
      total: 4_000,
      paidAtEpochMs: feb,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹40.00
    await expense("L1", {
      total: 8_000,
      paidAtEpochMs: mar,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    }); // ₹80.00

    const i = await insights(`?from=${feb}&to=${feb}`);
    expect(i.totals.spent).toBe(4_000); // feb only
    expect(i.byMonth).toEqual([{ month: "2026-02", spent: 4_000 }]);
  });

  it("`to` also bounds totals.paid and mostSpentWith", async () => {
    const feb = Date.UTC(2026, 1, 15);
    const mar = Date.UTC(2026, 2, 15);
    await expense("L1", {
      total: 10_000,
      paidAtEpochMs: feb,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹50.00
    await expense("L1", {
      total: 6_000,
      paidAtEpochMs: mar,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    }); // Ada: ₹30.00

    const i = await insights(`?to=${feb}`);
    expect(i.totals.paid).toBe(10_000);
    expect(i.mostSpentWith).toEqual([
      { userId: "u_bob", displayName: "Bob", sharedExpenseCount: 1, sharedTotal: 5_000 },
    ]);
  });

  it("401s without a session", async () => {
    expect((await app.request(new Request("http://tally.test/api/insights"))).status).toBe(401);
  });
});

type LedgerInsights = {
  totals: { spent: number; expenseCount: number };
  byCategory: Array<{
    categoryId: string | null;
    name: string;
    icon: string | null;
    spent: number;
    count: number;
    items: Array<{ expenseId: string; ledgerName: string | null; description: string; paidAt: number; amount: number }>;
  }>;
  byMonth: Array<{ month: string; spent: number }>;
  byMember: Array<{ memberId: string; nickname: string; paid: number; share: number }>;
};

const ledgerInsights = async (ledgerId: string) =>
  (await (await app.request(req(h, `/api/ledgers/${ledgerId}/insights`))).json()) as LedgerInsights;

describe("GET /ledgers/:ledgerId/insights", () => {
  it("sums the WHOLE ledger's spend, not just the caller's share", async () => {
    // ₹100.00 total, split evenly between Bob and the guest - Ada (the caller) is not a participant.
    await expense("L1", {
      total: 10_000,
      payerMemberId: "m_bob",
      participants: [{ memberId: "m_bob" }, { memberId: "m_guest" }],
    });

    const i = await ledgerInsights("L1");
    expect(i.totals.spent).toBe(10_000); // whole ledger, not Ada's (zero) share
    expect(i.totals.expenseCount).toBe(1);
  });

  it("lists a category's expenses at their full total, without a ledger name", async () => {
    await expense("L1", {
      description: "Cab",
      total: 6_000, // ₹60.00
      payerMemberId: "m_bob",
      categoryId: "cat_transport",
      participants: [{ memberId: "m_bob" }, { memberId: "m_guest" }],
    });

    const cat = (await ledgerInsights("L1")).byCategory.find((c) => c.categoryId === "cat_transport")!;
    expect(cat.items).toMatchObject([{ description: "Cab", amount: 6_000, ledgerName: null }]);
  });

  it("reports byMember paid vs share separately, including a member with only a share", async () => {
    // Bob pays ₹80.00, split evenly between Ada and Bob (₹40.00 each).
    await expense("L1", {
      total: 8_000,
      payerMemberId: "m_bob",
      participants: [{ memberId: "m_ada" }, { memberId: "m_bob" }],
    });

    const i = await ledgerInsights("L1");
    const ada = i.byMember.find((m) => m.memberId === "m_ada")!;
    const bob = i.byMember.find((m) => m.memberId === "m_bob")!;
    expect(ada).toMatchObject({ paid: 0, share: 4_000 });
    expect(bob).toMatchObject({ paid: 8_000, share: 4_000 });
  });

  it("orders byCategory by spent descending, using the expense total (not a per-viewer share)", async () => {
    await expense("L1", {
      total: 10_000,
      payerMemberId: "m_bob",
      categoryId: "cat_food",
      participants: [{ memberId: "m_bob" }, { memberId: "m_guest" }],
    });
    await expense("L1", {
      total: 20_000,
      payerMemberId: "m_bob",
      categoryId: "cat_transport",
      participants: [{ memberId: "m_bob" }, { memberId: "m_guest" }],
    });

    const i = await ledgerInsights("L1");
    expect(i.byCategory.map((c) => c.categoryId)).toEqual(["cat_transport", "cat_food"]);
    expect(i.byCategory.find((c) => c.categoryId === "cat_food")).toMatchObject({ spent: 10_000, count: 1 });
  });

  it("fills a gap month with 0, ascending, scoped to this ledger only", async () => {
    const jan = Date.UTC(2026, 0, 15);
    const mar = Date.UTC(2026, 2, 15);
    await expense("L1", {
      total: 2_000,
      paidAtEpochMs: jan,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    });
    await expense("L1", {
      total: 4_000,
      paidAtEpochMs: mar,
      payerMemberId: "m_ada",
      participants: [{ memberId: "m_ada" }],
    });

    const i = await ledgerInsights("L1");
    expect(i.byMonth.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(i.byMonth.map((m) => m.spent)).toEqual([2_000, 0, 4_000]);
  });

  it("403s a real member of a different ledger, leaking nothing from it", async () => {
    // Bob is a member of L1 only. L2 (Ada + Cy) has real expense data.
    await expense("L1", { total: 2_000, payerMemberId: "m_ada", participants: [{ memberId: "m_ada" }] });
    const bobToken = await createSession(h.db, "u_bob", Date.now());
    const bobCookie = `${SESSION_COOKIE}=${bobToken}`;

    const res = await app.request(
      new Request("http://tally.test/api/ledgers/L2/insights", { headers: { cookie: bobCookie } }),
    );
    expect(res.status).toBe(403);
  });

  it("403s a nonexistent ledger", async () => {
    const res = await app.request(req(h, "/api/ledgers/does-not-exist/insights"));
    expect(res.status).toBe(403);
  });

  it("401s without a session", async () => {
    expect((await app.request(new Request("http://tally.test/api/ledgers/L1/insights"))).status).toBe(401);
  });

  it("resolves a member's name via displayName when nickname is null", async () => {
    // A user-backed member with no explicit nickname - the common case for
    // anyone who never renamed themselves in a ledger.
    h.sql
      .prepare(
        "INSERT INTO ledger_members (id, ledger_id, user_id, guest_name, nickname, joined_at) VALUES (?,?,?,?,?,?)",
      )
      .run("m_cy", "L1", "u_cy", null, null, NOW + 3);
    await expense("L1", { total: 4_000, payerMemberId: "m_cy", participants: [{ memberId: "m_cy" }] });

    const i = await ledgerInsights("L1");
    const cy = i.byMember.find((m) => m.memberId === "m_cy")!;
    expect(cy.nickname).toBe("Cy"); // Cy's displayName, not blank
  });

  it("still shows a departed member's name when they have expense history", async () => {
    await expense("L1", {
      total: 6_000,
      payerMemberId: "m_bob",
      participants: [{ memberId: "m_bob" }, { memberId: "m_ada" }],
    });

    // Bob leaves after paying/sharing.
    h.sql.prepare("UPDATE ledger_members SET left_at = ? WHERE id = ?").run(NOW + 10, "m_bob");

    const i = await ledgerInsights("L1");
    const bob = i.byMember.find((m) => m.memberId === "m_bob")!;
    expect(bob).toMatchObject({ nickname: "Bob", paid: 6_000, share: 3_000 });
  });
});
