// ADR 0008: a restricted account (joined via a ledger invite) has no
// self-service way to create a ledger. LedgersTab's empty state is the one
// place that offer is unconditionally in the markup (no click needed to
// reveal it), so it's the cheapest place to assert it is gone.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { LedgersTab } from "./LedgersTab";
import { qk, type Me, type LedgerSummary, type ActivityEvent } from "~/client/lib/queries";
import { t } from "~/client/i18n";

const baseMe: Me = {
  id: "u_ada",
  displayName: "Ada",
  vpa: null,
  isOwner: false,
  accountType: "full",
  email: null,
  hasPassword: false,
  credentials: [],
};

function renderTab(me: Me, ledgers: LedgerSummary[] = [], activity: ActivityEvent[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.ledgers, ledgers);
  client.setQueryData(qk.me, me);
  client.setQueryData(qk.recentActivity, activity);

  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(LedgersTab)),
    ),
  );
}

describe("<LedgersTab> ledger-creation affordance", () => {
  it("offers to create a ledger for a full account", () => {
    const html = renderTab(baseMe);
    expect(html).toContain(t("add.trip"));
    expect(html).toContain(t("add.group"));
    expect(html).toContain(t("add.pair"));
  });

  it("hides ledger creation for a restricted account", () => {
    const html = renderTab({ ...baseMe, accountType: "restricted" });
    expect(html).not.toContain(t("add.trip"));
    expect(html).not.toContain(t("add.group"));
    expect(html).not.toContain(t("add.pair"));
  });
});

const ledger: LedgerSummary = {
  id: "goa",
  name: "Goa",
  pinned: true,
  archivedAt: null,
  budget: null,
  endDate: null,
  spent: 0,
  lastActivityAt: 1,
  invitesEnabled: false,
  memberCount: 2,
  emoji: null,
  color: null,
  net: 50000,
};

describe("home statement", () => {
  it("shows both directions when they net to zero and keeps creation outside Starred", () => {
    const html = renderTab(baseMe, [ledger, { ...ledger, id: "rent", name: "Flat", pinned: false, net: -50000 }]);
    expect(html).toContain('href="/balances"');
    expect(html).toContain(t("home.owed"));
    expect(html).toContain(t("home.owe"));
    expect(html.match(/href="\/ledgers\/goa"/g)).toHaveLength(1);
    expect(html.match(/href="\/ledgers\/rent"/g)).toHaveLength(1);
    expect(html.indexOf(t("home.otherLedgers"))).toBeGreaterThan(html.indexOf(t("home.starred")));
    expect(html.indexOf(t("home.newLedger"))).toBeGreaterThan(html.indexOf(t("home.otherLedgers")));
  });

  it("opens an expense directly unless the feed already shows its deletion", () => {
    const event: ActivityEvent = {
      id: "e",
      kind: "added",
      ledgerId: ledger.id,
      expenseId: "cab",
      at: 1,
      actorName: "Ada",
      description: "Cab",
      amount: 200,
      fromName: null,
      toName: null,
    };
    const href = 'href="/ledgers/goa?expense=cab"';
    expect(renderTab(baseMe, [ledger], [event])).toContain(href);
    expect(renderTab(baseMe, [ledger], [{ ...event, id: "d", kind: "deleted" }, event])).not.toContain(href);
  });
});
