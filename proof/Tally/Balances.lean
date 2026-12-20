/-!
# Part 2 - Net positions (`netPositions` / `memberBreakdown` in `src/server/balances.ts`)

The TS keeps a `Map<memberId, paise>` and calls `add(member, delta)`.  We model that
`Map` as an association list with exactly the same update rule, and the two loops as
the list of `add` calls they make.
-/
set_option linter.deprecated false

namespace Tally

structure Split where
  memberId : String
  amount : Int

structure Expense where
  payer : String
  total : Int
  splits : List Split

structure Settlement where
  fromM : String
  toM : String
  amount : Int

/-- `net.set(k, (net.get(k) ?? 0) + d)` on an insertion-ordered Map. -/
def mapAdd : List (String × Int) → String → Int → List (String × Int)
  | [], k, d => [(k, d)]
  | (k', v) :: rest, k, d => if k' = k then (k', v + d) :: rest else (k', v) :: mapAdd rest k d

/-- What the Map holds for key `j` (0 if absent, like `?? 0`). -/
def keySum (m : List (String × Int)) (j : String) : Int :=
  (m.map fun p => if p.1 = j then p.2 else 0).sum

/-- Sum of every value in the Map. -/
def sumVals (m : List (String × Int)) : Int := (m.map fun p => p.2).sum

/-- The `add` calls made for one expense: payer credited, participant debited, per split. -/
def expensePostings (e : Expense) : List (String × Int) :=
  e.splits.flatMap fun s => [(e.payer, s.amount), (s.memberId, -s.amount)]

/-- `from` paid `to`: `from` owes less (+), `to` is owed less (-). -/
def settlementPostings (s : Settlement) : List (String × Int) :=
  [(s.fromM, s.amount), (s.toM, -s.amount)]

def postings (es : List Expense) (ss : List Settlement) : List (String × Int) :=
  es.flatMap expensePostings ++ ss.flatMap settlementPostings

/-- `netPositions`: run every `add` against an empty Map. -/
def netPositions (es : List Expense) (ss : List Settlement) : List (String × Int) :=
  (postings es ss).foldl (fun m p => mapAdd m p.1 p.2) []

/-! ### The Map behaves like a plain per-key running total -/

theorem keySum_mapAdd (m : List (String × Int)) (k : String) (d : Int) (j : String) :
    keySum (mapAdd m k d) j = keySum m j + (if j = k then d else 0) := by
  induction m with
  | nil => simp [mapAdd, keySum]; split <;> simp_all [eq_comm]
  | cons p r ih =>
    obtain ⟨k', v⟩ := p
    simp only [mapAdd]
    split
    · rename_i h; subst h; simp [keySum]; split <;> simp_all [eq_comm]; omega
    · simp [keySum] at ih ⊢; rw [ih]; omega

theorem sumVals_mapAdd (m : List (String × Int)) (k : String) (d : Int) :
    sumVals (mapAdd m k d) = sumVals m + d := by
  induction m with
  | nil => simp [mapAdd, sumVals]
  | cons p r ih =>
    obtain ⟨k', v⟩ := p
    simp only [mapAdd]
    split
    · simp [sumVals]; omega
    · simp [sumVals] at ih ⊢; omega

def postSum (ps : List (String × Int)) (j : String) : Int := keySum ps j

theorem foldl_keySum (ps m : List (String × Int)) (j : String) :
    keySum (ps.foldl (fun m p => mapAdd m p.1 p.2) m) j = keySum m j + keySum ps j := by
  induction ps generalizing m with
  | nil => simp [keySum]
  | cons p r ih =>
    simp only [List.foldl_cons]
    rw [ih, keySum_mapAdd]
    have h : keySum (p :: r) j = (if p.1 = j then p.2 else 0) + keySum r j := by simp [keySum]
    rw [h]
    by_cases h1 : p.1 = j
    · have h2 : j = p.1 := h1.symm
      rw [if_pos h1, if_pos h2]; omega
    · have h2 : ¬ j = p.1 := fun e => h1 e.symm
      rw [if_neg h1, if_neg h2]; omega

theorem foldl_sumVals (ps m : List (String × Int)) :
    sumVals (ps.foldl (fun m p => mapAdd m p.1 p.2) m) = sumVals m + sumVals ps := by
  induction ps generalizing m with
  | nil => simp [sumVals]
  | cons p r ih =>
    simp only [List.foldl_cons]
    rw [ih, sumVals_mapAdd]
    have : sumVals (p :: r) = p.2 + sumVals r := by simp [sumVals]
    omega

/-- The Map really holds, for each member, the sum of that member's `add` calls. -/
theorem netPositions_keySum (es ss j) :
    keySum (netPositions es ss) j = keySum (postings es ss) j := by
  unfold netPositions
  rw [foldl_keySum]; simp [keySum]

/-! ### Invariant: a ledger always sums to zero -/

theorem sumVals_append (a b : List (String × Int)) : sumVals (a ++ b) = sumVals a + sumVals b := by
  simp [sumVals, List.sum_append]

theorem sumVals_flatMap_zero {α} (l : List α) (f : α → List (String × Int))
    (h : ∀ x ∈ l, sumVals (f x) = 0) : sumVals (l.flatMap f) = 0 := by
  induction l with
  | nil => simp [sumVals]
  | cons x xs ih =>
    simp only [List.flatMap_cons, sumVals_append]
    rw [h x (by simp), ih (fun y hy => h y (by simp [hy]))]; rfl

theorem expensePostings_zero (e : Expense) : sumVals (expensePostings e) = 0 := by
  unfold expensePostings
  apply sumVals_flatMap_zero
  intro s _; simp [sumVals]; omega

theorem settlementPostings_zero (s : Settlement) : sumVals (settlementPostings s) = 0 := by
  simp [settlementPostings, sumVals]; omega

/-- **Theorem 2 (nobody gains money from nowhere).**  For ANY expenses and settlements, all
net positions in a ledger add up to exactly zero: what is owed always equals what is owing.
(SPEC section 12, first invariant.)  This holds structurally - it does not even need the
splits to match the totals. -/
theorem netPositions_sum_zero (es ss) : sumVals (netPositions es ss) = 0 := by
  unfold netPositions
  rw [foldl_sumVals]
  have h0 : sumVals ([] : List (String × Int)) = 0 := by simp [sumVals]
  rw [h0]
  have h := sumVals_append (es.flatMap expensePostings) (ss.flatMap settlementPostings)
  have h1 := sumVals_flatMap_zero es expensePostings (fun e _ => expensePostings_zero e)
  have h2 := sumVals_flatMap_zero ss settlementPostings (fun s _ => settlementPostings_zero s)
  unfold postings
  simp only [sumVals] at h h1 h2 ⊢
  omega

/-! ### Each member's number can be explained: paid - share + settled out - settled in -/

def splitSum (e : Expense) : Int := (e.splits.map fun s => s.amount).sum

def paid (es : List Expense) (j : String) : Int :=
  (es.map fun e => if e.payer = j then e.total else 0).sum
def share (es : List Expense) (j : String) : Int :=
  (es.map fun e => (e.splits.map fun s => if s.memberId = j then s.amount else 0).sum).sum
def settledOut (ss : List Settlement) (j : String) : Int :=
  (ss.map fun s => if s.fromM = j then s.amount else 0).sum
def settledIn (ss : List Settlement) (j : String) : Int :=
  (ss.map fun s => if s.toM = j then s.amount else 0).sum

theorem keySum_append (a b : List (String × Int)) (j : String) :
    keySum (a ++ b) j = keySum a j + keySum b j := by
  simp [keySum, List.sum_append]

theorem keySum_flatMap {α} (l : List α) (f : α → List (String × Int)) (j : String) :
    keySum (l.flatMap f) j = (l.map fun x => keySum (f x) j).sum := by
  induction l with
  | nil => simp [keySum]
  | cons x xs ih => simp only [List.flatMap_cons, keySum_append, ih, List.map_cons, List.sum_cons]

theorem keySum_splits (payer : String) (sp : List Split) (j : String) :
    keySum (sp.flatMap fun s => [(payer, s.amount), (s.memberId, -s.amount)]) j =
      (if payer = j then (sp.map fun s => s.amount).sum else 0)
        - (sp.map fun s => if s.memberId = j then s.amount else 0).sum := by
  induction sp with
  | nil => simp [keySum]
  | cons s r ih =>
    simp only [List.flatMap_cons, keySum_append, ih, List.map_cons, List.sum_cons]
    have h : keySum [(payer, s.amount), (s.memberId, -s.amount)] j
        = (if payer = j then s.amount else 0) + (if s.memberId = j then -s.amount else 0) := by
      simp [keySum]
    rw [h]
    by_cases h1 : payer = j <;> by_cases h2 : s.memberId = j <;> simp [h1, h2] <;> omega

/-- **Theorem 3 (every number can be explained).**  For every member, net position =
what they paid - their share of everything + what they handed over - what they received.
This is the working shown on the Settle screen; it holds because each expense's splits add
up to its total (Theorem 1). -/
theorem net_breakdown (es : List Expense) (ss : List Settlement)
    (hsum : ∀ e ∈ es, splitSum e = e.total) (j : String) :
    keySum (netPositions es ss) j = paid es j - share es j + settledOut ss j - settledIn ss j := by
  rw [netPositions_keySum]
  unfold postings
  rw [keySum_append, keySum_flatMap, keySum_flatMap]
  have hE : ∀ (l : List Expense), (∀ e ∈ l, splitSum e = e.total) →
      (l.map fun e => keySum (expensePostings e) j).sum = paid l j - share l j := by
    intro l hl
    induction l with
    | nil => simp [paid, share]
    | cons e r ih =>
      have ih' := ih (fun x hx => hl x (by simp [hx]))
      have he : keySum (expensePostings e) j
          = (if e.payer = j then e.total else 0)
            - (e.splits.map fun s => if s.memberId = j then s.amount else 0).sum := by
        unfold expensePostings; rw [keySum_splits, ← hl e (by simp)]; rfl
      simp only [List.map_cons, List.sum_cons, paid, share] at *
      rw [he]; omega
  have hS : ∀ (l : List Settlement),
      (l.map fun s => keySum (settlementPostings s) j).sum = settledOut l j - settledIn l j := by
    intro l
    induction l with
    | nil => simp [settledOut, settledIn]
    | cons s r ih =>
      have h : keySum (settlementPostings s) j
          = (if s.fromM = j then s.amount else 0) + (if s.toM = j then -s.amount else 0) := by
        simp [settlementPostings, keySum]
      simp only [List.map_cons, List.sum_cons, settledOut, settledIn] at *
      rw [h, ih]
      by_cases h1 : s.fromM = j <;> by_cases h2 : s.toM = j <;> simp [h1, h2] <;> omega
  rw [hE es hsum, hS ss]; omega

/-! ### Settlements (`POST /ledgers/:id/settlements` in `src/server/routes/settlements.ts`) -/

/-- The route's bound: `min(max(0, -net[from]), max(0, net[to]))`. -/
def settleBound (nf nt : Int) : Int := min (max 0 (-nf)) (max 0 nt)

/-- **Theorem 4 (a settlement can never overshoot).**  If the route accepts a settlement
(`0 < amount <= bound`) then the payer really owed money, the payee was really owed
money, and afterwards neither has flipped sides: the payer still owes >= 0 and the payee
is still owed >= 0. -/
theorem settlement_never_overshoots (nf nt a : Int) (hpos : 0 < a) (hb : a ≤ settleBound nf nt) :
    nf < 0 ∧ 0 < nt ∧ nf + a ≤ 0 ∧ 0 ≤ nt - a := by
  unfold settleBound at hb
  omega

/-- Recording a settlement moves exactly two members' numbers, by exactly its amount,
in opposite directions - nobody else is touched. -/
theorem settlement_effect (es : List Expense) (ss : List Settlement) (s : Settlement) (j : String) :
    keySum (netPositions es (ss ++ [s])) j
      = keySum (netPositions es ss) j + (if s.fromM = j then s.amount else 0)
        - (if s.toM = j then s.amount else 0) := by
  rw [netPositions_keySum, netPositions_keySum]
  unfold postings
  simp only [List.flatMap_append, List.flatMap_cons, List.flatMap_nil, List.append_nil]
  rw [← List.append_assoc, keySum_append, keySum_append]
  have h : keySum (settlementPostings s) j
      = (if s.fromM = j then s.amount else 0) + (if s.toM = j then -s.amount else 0) := by
    simp [settlementPostings, keySum]
  rw [h]
  by_cases h2 : s.toM = j <;> simp [h2] <;> omega

end Tally
