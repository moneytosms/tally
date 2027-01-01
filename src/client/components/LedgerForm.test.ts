// The server default is OFF for every ledger (ADR 0007). Which kinds the create
// form overrides that for is the whole decision, so it is pinned here rather
// than living only inside a JSX default.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { LedgerForm, invitesDefaultFor } from "./LedgerForm";

describe("invitesDefaultFor", () => {
  it("starts a trip and a pair with invites on", () => {
    expect(invitesDefaultFor("trip")).toBe(true);
    expect(invitesDefaultFor("pair")).toBe(true);
  });

  it("leaves a standing group on the server's off default", () => {
    expect(invitesDefaultFor("group")).toBe(false);
  });
});

describe("<LedgerForm>", () => {
  it("says up front that a trip needs an end date", () => {
    const form = createElement(LedgerForm, { kind: "trip", onDone: () => {} });
    const html = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, null, form)),
    );
    expect(html).toContain("End date (required)");
    // The names are how submit finds the field it has to focus.
    expect(html).toContain('name="name"');
    expect(html).toContain('name="endDate"');
  });
});
