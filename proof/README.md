# Tally: machine-checked proof of the money maths

Lean 4 proof (`Tally/*.lean`, no Mathlib, no `sorry`) that Tally's split, balance and settle-up
rules are correct for every input, plus a differential test tying the proof to the real TypeScript.

| Promise | Theorem (Lean) | Mirrors |
|---|---|---|
| Splits always add up to the total | `resolveSplits_sum` | `src/shared/money.ts` `resolveSplits` |
| Rounding leftover < 1 paisa per person | `remainder_bound`, `equal_remainder_bound` | same |
| Every ledger sums to zero | `netPositions_sum_zero` | `src/server/balances.ts` `netPositions` |
| paid - share + out - in = net | `net_breakdown` | `memberBreakdown` |
| Settlements never overshoot | `settlement_never_overshoots`, `settlement_effect` | `routes/settlements.ts` bound |
| Transfer plan clears everyone, <= n-1 positive transfers, debtor -> creditor | `plan_settles`, `plan_small`, `plan_direction`, `transferPlan_correct` | `transferPlan` |

Re-check:

    cd proof && lake build && lake env lean Tally/Axioms.lean
    lake build difftest && cd .. && node proof/diff/diff-test.mjs     # SEED=n N_RESOLVE=n N_LEDGER=n

Not covered: DB layer, trail/grossPairs, bulk settle, recurring, the concurrent-settle race noted in
`routes/settlements.ts`, and JS-number range (Lean uses unbounded Int).
`Tally-Proof-Explained.pdf` is the plain-language write-up (`explainer.html` + `build-pdf.cjs`).
