/-!
# Part 1 - Splitting one expense (`resolveSplits` in `src/shared/money.ts`)

Every definition below mirrors a line of the TypeScript.  Money is `Int` (paise).
TS `BigInt` division truncates toward zero, which is Lean's `Int.tdiv`.
-/
namespace Tally

/-- `(a * b) / c` truncated toward zero - the TS `mulDiv`. -/
def mulDiv (a b c : Int) : Int := Int.tdiv (a * b) c

/-- Add `d` to the entry at index `i` (TS: `parts[i] = parts[i]! + remainder`). -/
def addAt : List Int → Nat → Int → List Int
  | [], _, _ => []
  | x :: xs, 0, d => (x + d) :: xs
  | x :: xs, i + 1, d => x :: addAt xs i d

theorem length_addAt (l : List Int) (i : Nat) (d : Int) : (addAt l i d).length = l.length := by
  induction l generalizing i with
  | nil => simp [addAt]
  | cons x xs ih => cases i <;> simp [addAt, ih]

theorem sum_addAt (l : List Int) (i : Nat) (d : Int) (h : i < l.length) :
    (addAt l i d).sum = l.sum + d := by
  induction l generalizing i with
  | nil => simp at h
  | cons x xs ih =>
    cases i with
    | zero => simp [addAt]; omega
    | succ i =>
      have := ih i (by simpa using h)
      simp [addAt, this]; omega

inductive Mode | equal | exact | shares | percent

/-- `MAX_PAISE = 1e13`. -/
def maxPaise : Int := 10000000000000

/-- The per-mode `switch` of `resolveSplits`; `none` is a thrown Error. -/
def rawParts (total : Int) (mode : Mode) (n : Nat) (vals : List Int) : Option (List Int) :=
  match mode with
  | .equal => some (List.replicate n (mulDiv total 1 n))
  | .exact =>
    if vals.any (fun v => v == 0) then none
    else if vals.sum != total then none
    else some vals
  | .shares =>
    if vals.any (fun w => decide (w ≤ 0)) then none
    else some (vals.map (fun w => mulDiv total w vals.sum))
  | .percent =>
    if vals.any (fun p => decide (p ≤ 0)) then none
    else if vals.sum != 100 then none
    else some (vals.map (fun p => mulDiv total p 100))

/-- Which per-participant `values` the mode needs (`equal` needs none). -/
def valuesFor (mode : Mode) (n : Nat) (vals : Option (List Int)) : Option (List Int) :=
  match mode with
  | .equal => some []
  | _ => match vals with
         | none => none
         | some v => if v.length = n then some v else none

/-- Hand the rounding remainder to the payer if they take part, else to participant 0. -/
def finish (total : Int) (payerIndex : Int) (parts : List Int) : List Int :=
  addAt parts (if payerIndex ≥ 0 then payerIndex.toNat else 0) (total - parts.sum)

/-- The whole of `resolveSplits`, validation included.  `none` is a thrown Error. -/
def resolveSplits (total : Int) (mode : Mode) (n : Nat) (payerIndex : Int)
    (vals : Option (List Int)) : Option (List Int) :=
  if total = 0 ∨ total > maxPaise ∨ total < -maxPaise ∨ n < 1 ∨ payerIndex < -1 ∨ payerIndex ≥ (n : Int)
  then none
  else (valuesFor mode n vals).bind fun values =>
    (rawParts total mode n values).map (finish total payerIndex)

theorem valuesFor_length {mode n vals v} (h : valuesFor mode n vals = some v) :
    mode = Mode.equal ∨ v.length = n := by
  cases mode with
  | equal => exact Or.inl rfl
  | _ =>
    right
    simp only [valuesFor] at h
    cases vals with
    | none => simp at h
    | some w =>
      simp only at h
      split at h
      · simp at h; subst h; assumption
      · simp at h

theorem rawParts_length {total mode n vals parts}
    (hl : mode = Mode.equal ∨ vals.length = n)
    (h : rawParts total mode n vals = some parts) : parts.length = n := by
  cases mode with
  | equal => simp [rawParts] at h; subst h; simp
  | exact =>
    simp only [rawParts] at h
    split at h
    · simp at h
    · simp at h; obtain ⟨_, rfl⟩ := h; simpa using hl
  | shares =>
    simp only [rawParts] at h
    split at h
    · simp at h
    · simp at h; subst h; simpa using hl
  | percent =>
    simp only [rawParts] at h
    split at h
    · simp at h
    · simp at h; obtain ⟨_, rfl⟩ := h; simpa using hl

theorem finish_sum {total payerIndex : Int} {n : Nat} {parts : List Int}
    (hlen : parts.length = n) (hn : 1 ≤ n) (hp : payerIndex < (n : Int)) :
    (finish total payerIndex parts).sum = total ∧ (finish total payerIndex parts).length = n := by
  unfold finish
  have hidx : (if payerIndex ≥ 0 then payerIndex.toNat else 0) < parts.length := by
    split <;> omega
  refine ⟨?_, by rw [length_addAt]; exact hlen⟩
  rw [sum_addAt _ _ _ hidx]; omega

/-- **Theorem 1 (every expense is split completely).**  Whenever the app accepts an
expense, the resolved splits add up to *exactly* the total, and there is one split
per participant - in every split mode, for refunds too. -/
theorem resolveSplits_sum {total mode n payerIndex vals out}
    (h : resolveSplits total mode n payerIndex vals = some out) :
    out.sum = total ∧ out.length = n := by
  unfold resolveSplits at h
  split at h
  · simp at h
  · rename_i hv
    simp only [Option.bind_eq_some_iff, Option.map_eq_some_iff] at h
    obtain ⟨values, hvals, parts, hparts, rfl⟩ := h
    have hlen := rawParts_length (valuesFor_length hvals) hparts
    unfold maxPaise at hv
    exact finish_sum hlen (by omega) (by omega)

/-! ### Rounding is fair: the leftover is under one paisa per person -/

theorem mulDiv_neg (t w S : Int) : mulDiv (-t) w S = -mulDiv t w S := by
  unfold mulDiv; rw [Int.neg_mul, Int.neg_tdiv]

theorem part_floor {t w S : Int} (ht : 0 ≤ t) (hw : 0 ≤ w) (hS : 0 < S) :
    mulDiv t w S * S ≤ t * w ∧ t * w < (mulDiv t w S + 1) * S := by
  unfold mulDiv
  have h0 : 0 ≤ t * w := Int.mul_nonneg ht hw
  refine ⟨?_, Int.lt_tdiv_add_one_mul_self _ hS⟩
  have := Int.mul_tdiv_self_le (k := S) h0
  rw [Int.mul_comm]; exact this

theorem sum_floor (t S : Int) (ht : 0 ≤ t) (hS : 0 < S) : ∀ (ws : List Int),
    (∀ w ∈ ws, 0 ≤ w) →
    (ws.map fun w => mulDiv t w S).sum * S ≤ t * ws.sum ∧
    (ws ≠ [] → t * ws.sum < ((ws.map fun w => mulDiv t w S).sum + ws.length) * S) := by
  intro ws
  induction ws with
  | nil => intro _; simp
  | cons w r ih =>
    intro h
    obtain ⟨i1, i2⟩ := ih (fun x hx => h x (by simp [hx]))
    obtain ⟨p1, p2⟩ := part_floor (S := S) ht (h w (by simp)) hS
    simp only [List.map_cons, List.sum_cons, List.length_cons]
    refine ⟨?_, fun _ => ?_⟩
    · rw [Int.add_mul, Int.mul_add]; omega
    · have hr : t * r.sum < ((r.map fun w => mulDiv t w S).sum + r.length) * S ∨ r = [] := by
        by_cases hr : r = []
        · exact Or.inr hr
        · exact Or.inl (i2 hr)
      have e : ((mulDiv t w S + (r.map fun w => mulDiv t w S).sum) + (((r.length : Int)) + 1)) * S
           = (mulDiv t w S + 1) * S + ((r.map fun w => mulDiv t w S).sum + r.length) * S := by
        rw [← Int.add_mul]; congr 1; omega
      rw [Int.mul_add]
      push_cast
      rcases hr with hr | hr
      · omega
      · subst hr; simp at *; omega

/-- **Theorem 1b (rounding is fair).**  For `shares`, `percent` and `equal` (all of which are
"total x weight / sum-of-weights", rounded toward zero), the paise left over after rounding
is always smaller than the number of participants: never more than one paisa each.
For a normal expense it is in `[0, n)`; for a refund it is in `(-n, 0]`.  Whoever absorbs the
remainder (the payer, else the first participant) takes the whole of it, and nobody else's
share is touched. -/
theorem remainder_bound (total : Int) (ws : List Int) (hpos : ∀ w ∈ ws, 0 < w) (hne : ws ≠ []) :
    let parts := ws.map fun w => mulDiv total w ws.sum
    (0 ≤ total → 0 ≤ total - parts.sum ∧ total - parts.sum < ws.length) ∧
    (total < 0 → -(ws.length : Int) < total - parts.sum ∧ total - parts.sum ≤ 0) := by
  intro parts
  have hS : 0 < ws.sum := by
    cases ws with
    | nil => exact absurd rfl hne
    | cons w r =>
      have : ∀ (m : List Int), (∀ x ∈ m, 0 < x) → 0 ≤ m.sum := by
        intro m hm
        induction m with
        | nil => simp
        | cons x t ih =>
          simp only [List.sum_cons]
          have := hm x (by simp); have := ih (fun y hy => hm y (by simp [hy])); omega
      have := this r (fun x hx => hpos x (by simp [hx]))
      have := hpos w (by simp); simp only [List.sum_cons]; omega
  have hnn : ∀ w ∈ ws, 0 ≤ w := fun w hw => Int.le_of_lt (hpos w hw)
  constructor
  · intro ht
    obtain ⟨i1, i2⟩ := sum_floor total ws.sum ht hS ws hnn
    have a1 : parts.sum ≤ total := Int.le_of_mul_le_mul_right i1 hS
    have a2 : total < parts.sum + ws.length :=
      Int.lt_of_mul_lt_mul_right (i2 hne) (Int.le_of_lt hS)
    omega
  · intro ht
    have ht' : 0 ≤ -total := by omega
    obtain ⟨i1, i2⟩ := sum_floor (-total) ws.sum ht' hS ws hnn
    have hneg : (ws.map fun w => mulDiv (-total) w ws.sum) = parts.map (fun x => -x) := by
      simp only [parts, List.map_map, Function.comp_def, mulDiv_neg]
    have hsum : ((ws.map fun w => mulDiv (-total) w ws.sum)).sum = -parts.sum := by
      rw [hneg]
      have : ∀ (m : List Int), (m.map fun x => -x).sum = -m.sum := by
        intro m; induction m with
        | nil => simp
        | cons x t ih => simp only [List.map_cons, List.sum_cons, ih]; omega
      exact this parts
    rw [hsum] at i1 i2
    have a1 : -parts.sum ≤ -total :=
      Int.le_of_mul_le_mul_right i1 hS
    have a2 : -total < -parts.sum + ws.length :=
      Int.lt_of_mul_lt_mul_right (i2 hne) (Int.le_of_lt hS)
    omega

theorem sum_replicate_one (n : Nat) : (List.replicate n (1 : Int)).sum = n := by
  induction n with
  | zero => simp
  | succ k ih => simp [List.replicate_succ, ih]; omega

/-- Same fairness bound for `equal`: n people, leftover under n paise. -/
theorem equal_remainder_bound (total : Int) (n : Nat) (hn : 0 < n) :
    let parts := List.replicate n (mulDiv total 1 n)
    (0 ≤ total → 0 ≤ total - parts.sum ∧ total - parts.sum < n) ∧
    (total < 0 → -(n : Int) < total - parts.sum ∧ total - parts.sum ≤ 0) := by
  intro parts
  have key := remainder_bound total (List.replicate n 1)
    (by intro w hw; simp at hw; omega) (by simp; omega)
  have hp : parts = (List.replicate n (1 : Int)).map fun w => mulDiv total w (List.replicate n (1 : Int)).sum := by
    simp only [parts, List.map_replicate, sum_replicate_one]
  simp only [List.length_replicate] at key
  rw [hp]; exact key

end Tally
