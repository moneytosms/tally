import { api, ApiError } from "~/client/lib/api";
import type { Me } from "~/client/lib/queries";

export function inviteDestination(ledgerId: string | null) {
  return ledgerId ? `/ledgers/${encodeURIComponent(ledgerId)}` : "/";
}

export type InviteOutcome = { destination: string } | { problem: "unavailable" | "retry" | "changed" };

/** The only source of a destination is the accept response. Never take a
 *  redirect from a link or guess a ledger from the current membership list. */
export async function joinAs(token: string, accountId: string): Promise<InviteOutcome> {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return { problem: "unavailable" };
  try {
    // A different tab might have replaced the session since the prompt opened.
    const current = await api<Me>("/api/me");
    if (current.id !== accountId) return { problem: "changed" };
    const joined = await api<{ ledgerId: string | null }>(`/api/invites/${token}/accept`, { method: "POST" });
    return { destination: inviteDestination(joined.ledgerId) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { problem: "changed" };
    if (error instanceof ApiError && error.code === "invite") return { problem: "unavailable" };
    return { problem: "retry" };
  }
}
