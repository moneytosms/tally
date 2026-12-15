# Tally UI overhaul: first implementation batch

This batch keeps the paper-ledger identity: a compact balance statement, a ruled expense register, and the expense trail behind a suggested transfer.

- Keep labelled primary actions clear of scrolling content. The mobile Add expense action has a dedicated row; the desktop rail retains its Add expense button.
- Prefer shared action and control-edge tokens. Ledger identity colours are distinct from the meaning of an amount. Keep the amount's direction in text, not only colour.
- A draft keeps its intended ledger. On-screen dismissals ask before discarding edits. Exact refund amounts stay signed in storage; the entry field can use a decimal keypad.
- Put the relevant personal settlement and its explanation ahead of the full transfer plan. Opening a UPI app and recording payment are separate actions. Tally does not move money.
- The public site keeps the railway-ticket visual and foregrounds a readable, fictional transfer trail. Its screenshot gallery still shows the existing captures until the preview images are deliberately refreshed.

## Verify locally

Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm vitest run` and `pnpm build`. For the independent Astro site, install with `npm ci` from `site/` and run `npm run check`, `npm run build` and `npm run verify`. The site smoke runner also checks the actual landing sections with the site preview server running.

Use the fictional `/demo` for the Goa → Add expense → Settle journey. Check a narrow phone and desktop, keyboard focus on close/discard, and all restored editor values. Evaluate Safari, physical-device keyboards, screen readers and real passkey/UPI handoff separately before promoting this branch. Never use a real payment or real account for the demo check.
