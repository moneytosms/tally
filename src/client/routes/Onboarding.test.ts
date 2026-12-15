import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { qk, type Me } from "~/client/lib/queries";
import { Onboarding } from "./Onboarding";
import { YouTab } from "./YouTab";
import { inviteDestination, joinAs } from "./inviteDestination";

const account: Me = {
  id: "u_ada",
  displayName: "Ada",
  vpa: null,
  isOwner: false,
  accountType: "restricted",
  email: "ada@example.test",
  hasPassword: true,
  credentials: [],
};

function render(view: ComponentType, user: Me, path: string) {
  const client = new QueryClient();
  client.setQueryData(qk.me, user);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, { initialEntries: [path] }, createElement(view)),
    ),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("signed-in invite", () => {
  it("asks for confirmation without exposing a token or accepting on render", () => {
    const fetch = vi.fn();
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", fetch);
    const html = render(Onboarding, account, "/welcome?invite=secret-token");
    expect(html).toContain("Accept invite");
    expect(html).toContain(account.email);
    expect(html).not.toContain("secret-token");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the accepted ledger for password and passkey users, or home for instance invites", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(account))
      .mockResolvedValueOnce(Response.json({ ledgerId: "L1" }))
      .mockResolvedValueOnce(Response.json(account))
      .mockResolvedValueOnce(Response.json({ ledgerId: null }));
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", fetch);
    expect(await joinAs("valid", account.id)).toEqual({ destination: "/ledgers/L1" });
    expect(fetch.mock.calls[1]).toMatchObject(["/api/invites/valid/accept", { method: "POST" }]);
    expect(await joinAs("instance", account.id)).toEqual({ destination: "/" });
    expect(inviteDestination("L1")).toBe("/ledgers/L1");
    expect(inviteDestination(null)).toBe("/");
  });

  it("never posts a path-like token or spends an invite after the account changes", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...account, id: "other" }));
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", fetch);
    expect(await joinAs("../other", account.id)).toEqual({ problem: "unavailable" });
    expect(await joinAs("valid", account.id)).toEqual({ problem: "changed" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/me");
  });

  it("distinguishes a spent or revoked invite from a retryable network failure", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(account))
      .mockResolvedValueOnce(Response.json({ code: "invite" }, { status: 400 }))
      .mockRejectedValueOnce(new TypeError("offline"));
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", fetch);
    expect(await joinAs("used", account.id)).toEqual({ problem: "unavailable" });
    expect(await joinAs("other", account.id)).toEqual({ problem: "retry" });
  });
});

describe("sign-in methods", () => {
  it("warns only when there is no password and no passkey", () => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    const html = render(YouTab, account, "/you");
    expect(html).toContain("You sign in with a password");
    expect(html).not.toContain("locks you out");
    expect(render(YouTab, { ...account, hasPassword: false, email: null }, "/you")).toContain("locks you out");
  });
});
