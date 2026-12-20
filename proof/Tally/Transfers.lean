import Tally.Balances
/-!
# Part 3 - Who pays whom (`transferPlan` in `src/server/balances.ts`)

The TS `while (c < creditors.length && d < debtors.length)` loop takes the front
creditor and front debtor, moves `min` of the two, and advances whichever side hit 0.
`plan` below is that loop written as recursion on the two lists.
The proofs hold for ANY ordering of the two lists, so the `.sort(...)` in the TS can
change who pays whom, but never whether the result is correct.
-/
set_option linter.deprecated false
namespace Tally

structure Transfer where
  fromM : String
  toM : String
  amount : Int

def plan : List (String × Int) → List (String × Int) → List Transfer
  | [], _ => []
  | _ :: _, [] => []
  | (c, ca) :: cs, (d, da) :: ds =>
    let a := min ca da
    if ca - a = 0 then
      if da - a = 0 then ⟨d, c, a⟩ :: plan cs ds
      else ⟨d, c, a⟩ :: plan cs ((d, da - a) :: ds)
    else ⟨d, c, a⟩ :: plan ((c, ca - a) :: cs) ds
termination_by cs ds => cs.length + ds.length

def inflow (ts : List Transfer) (j : String) : Int :=
  (ts.map fun t => if t.toM = j then t.amount else 0).sum
def outflow (ts : List Transfer) (j : String) : Int :=
  (ts.map fun t => if t.fromM = j then t.amount else 0).sum

/-- Inputs the real code always provides: every entry strictly positive. -/
def AllPos (l : List (String × Int)) : Prop := ∀ p ∈ l, 0 < p.2

theorem sumVals_pos_nil {l : List (String × Int)} (hp : AllPos l) (h : sumVals l = 0) : l = [] := by
  cases l with
  | nil => rfl
  | cons p r =>
    have h1 := hp p (by simp)
    have h2 : sumVals r ≥ 0 := by
      have : ∀ (m : List (String × Int)), AllPos m → sumVals m ≥ 0 := by
        intro m hm
        induction m with
        | nil => simp [sumVals]
        | cons q t ih =>
          have := ih (fun x hx => hm x (by simp [hx]))
          have h3 := hm q (by simp)
          simp only [sumVals, List.map_cons, List.sum_cons] at *; omega
      exact this r (fun x hx => hp x (by simp [hx]))
    have : sumVals (p :: r) = p.2 + sumVals r := by simp [sumVals]
    omega

theorem keySum_nil (j : String) : keySum [] j = 0 := by simp [keySum]

theorem keySum_cons (p : String × Int) (r : List (String × Int)) (j : String) :
    keySum (p :: r) j = (if p.1 = j then p.2 else 0) + keySum r j := by simp [keySum]

theorem sumVals_cons (p : String × Int) (r : List (String × Int)) :
    sumVals (p :: r) = p.2 + sumVals r := by simp [sumVals]

theorem plan_cons_cons_both (c d : String) (ca da : Int) (cs ds)
    (h1 : ca - min ca da = 0) (h2 : da - min ca da = 0) :
    plan ((c, ca) :: cs) ((d, da) :: ds) = ⟨d, c, min ca da⟩ :: plan cs ds := by
  rw [plan]; simp [h1, h2]

theorem plan_cons_cons_c (c d : String) (ca da : Int) (cs ds)
    (h1 : ca - min ca da = 0) (h2 : ¬ da - min ca da = 0) :
    plan ((c, ca) :: cs) ((d, da) :: ds) = ⟨d, c, min ca da⟩ :: plan cs ((d, da - min ca da) :: ds) := by
  rw [plan]; simp [h1, h2]

theorem plan_cons_cons_d (c d : String) (ca da : Int) (cs ds)
    (h1 : ¬ ca - min ca da = 0) :
    plan ((c, ca) :: cs) ((d, da) :: ds) = ⟨d, c, min ca da⟩ :: plan ((c, ca - min ca da) :: cs) ds := by
  rw [plan]; simp [h1]

theorem inflow_cons (t : Transfer) (ts : List Transfer) (j : String) :
    inflow (t :: ts) j = (if t.toM = j then t.amount else 0) + inflow ts j := by simp [inflow]
theorem outflow_cons (t : Transfer) (ts : List Transfer) (j : String) :
    outflow (t :: ts) j = (if t.fromM = j then t.amount else 0) + outflow ts j := by simp [outflow]

theorem allPos_tail {p : String × Int} {r : List (String × Int)} (h : AllPos (p :: r)) : AllPos r :=
  fun q hq => h q (List.mem_cons_of_mem _ hq)
theorem allPos_head {p : String × Int} {r : List (String × Int)} (h : AllPos (p :: r)) : 0 < p.2 :=
  h p (List.mem_cons_self)
theorem allPos_cons {p : String × Int} {r : List (String × Int)} (h : 0 < p.2) (hr : AllPos r) :
    AllPos (p :: r) := by
  intro q hq
  rcases List.mem_cons.mp hq with rfl | hq
  · exact h
  · exact hr q hq

/-- **Theorem 5 (the plan clears every debt exactly).**  Take creditors (owed money) and
debtors (owing money) whose totals match, as they always do (Theorem 2).  After carrying out
every suggested transfer, each member has received exactly what they were owed and paid
exactly what they owed: money in - money out = what they were owed (or minus what they owed). -/
theorem plan_settles : ∀ (cs ds : List (String × Int)), AllPos cs → AllPos ds →
    sumVals cs = sumVals ds → ∀ j,
    inflow (plan cs ds) j - outflow (plan cs ds) j = keySum cs j - keySum ds j := by
  intro cs ds
  induction cs, ds using plan.induct with
  | case1 ds =>
    intro _ hd hs j
    have : sumVals ds = 0 := by simp [sumVals] at hs ⊢; omega
    have := sumVals_pos_nil hd this
    subst this; simp [plan, inflow, outflow, keySum_nil]
  | case2 hd tl =>
    intro hc _ hs j
    have : sumVals (hd :: tl) = 0 := by simp [sumVals] at hs ⊢; omega
    have := sumVals_pos_nil hc this
    simp at this
  | case3 c ca cs d da ds a h1 h2 ih =>
    intro hc hd hs j
    have ha : a = min ca da := rfl
    clear_value a
    subst ha
    rw [plan_cons_cons_both c d ca da cs ds h1 h2]
    have hca := allPos_head hc
    have hda := allPos_head hd
    simp only at hca hda
    have hsum : sumVals cs = sumVals ds := by
      rw [sumVals_cons, sumVals_cons] at hs; simp only at hs; omega
    have := ih (allPos_tail hc) (allPos_tail hd) hsum j
    rw [inflow_cons, outflow_cons, keySum_cons, keySum_cons]
    dsimp only
    (by_cases hcj : c = j <;> by_cases hdj : d = j <;> simp [hcj, hdj] <;> omega)
  | case4 c ca cs d da ds a h1 h2 ih =>
    intro hc hd hs j
    have ha : a = min ca da := rfl
    clear_value a
    subst ha
    rw [plan_cons_cons_c c d ca da cs ds h1 h2]
    have hca := allPos_head hc
    have hda := allPos_head hd
    simp at hca hda
    have hd' : AllPos ((d, da - min ca da) :: ds) :=
      allPos_cons (by simp; omega) (allPos_tail hd)
    have hsum : sumVals cs = sumVals ((d, da - min ca da) :: ds) := by
      rw [sumVals_cons] at hs; rw [sumVals_cons] at hs ⊢; simp at hs ⊢; omega
    have := ih (allPos_tail hc) hd' hsum j
    rw [inflow_cons, outflow_cons, keySum_cons, keySum_cons]
    rw [keySum_cons] at this
    dsimp only at this ⊢
    generalize inflow (plan cs ((d, da - min ca da) :: ds)) j = I at this ⊢
    generalize outflow (plan cs ((d, da - min ca da) :: ds)) j = O at this ⊢
    (by_cases hcj : c = j <;> by_cases hdj : d = j <;> simp [hcj, hdj] at this ⊢ <;> omega)
  | case5 c ca cs d da ds a h1 ih =>
    intro hc hd hs j
    have ha : a = min ca da := rfl
    clear_value a
    subst ha
    rw [plan_cons_cons_d c d ca da cs ds h1]
    have hca := allPos_head hc
    have hda := allPos_head hd
    simp at hca hda
    have hc' : AllPos ((c, ca - min ca da) :: cs) :=
      allPos_cons (by simp; omega) (allPos_tail hc)
    have hsum : sumVals ((c, ca - min ca da) :: cs) = sumVals ds := by
      rw [sumVals_cons] at hs ⊢; rw [sumVals_cons] at hs; simp at hs ⊢; omega
    have := ih hc' (allPos_tail hd) hsum j
    rw [inflow_cons, outflow_cons, keySum_cons, keySum_cons]
    rw [keySum_cons] at this
    dsimp only at this ⊢
    generalize inflow (plan ((c, ca - min ca da) :: cs) ds) j = I at this ⊢
    generalize outflow (plan ((c, ca - min ca da) :: cs) ds) j = O at this ⊢
    (by_cases hcj : c = j <;> by_cases hdj : d = j <;> simp [hcj, hdj] at this ⊢ <;> omega)

/-- **Theorem 6 (the plan is small and sensible).**  Every suggested transfer moves a
strictly positive amount, and there are at most (members - 1) of them. -/
theorem plan_small : ∀ (cs ds : List (String × Int)), AllPos cs → AllPos ds →
    sumVals cs = sumVals ds →
    (∀ t ∈ plan cs ds, 0 < t.amount) ∧ (plan cs ds).length ≤ cs.length + ds.length - 1 := by
  intro cs ds
  induction cs, ds using plan.induct with
  | case1 ds => intro _ _ _; simp [plan]
  | case2 hd tl => intro _ _ _; simp [plan]
  | case3 c ca cs d da ds a h1 h2 ih =>
    intro hc hd hs
    have ha : a = min ca da := rfl
    clear_value a
    subst ha
    rw [plan_cons_cons_both c d ca da cs ds h1 h2]
    have hca := allPos_head hc
    have hda := allPos_head hd
    simp only at hca hda
    have hsum : sumVals cs = sumVals ds := by
      rw [sumVals_cons, sumVals_cons] at hs; simp only at hs; omega
    obtain ⟨i1, i2⟩ := ih (allPos_tail hc) (allPos_tail hd) hsum
    refine ⟨?_, ?_⟩
    · intro t ht
      rcases List.mem_cons.mp ht with rfl | ht
      · simp only; omega
      · exact i1 t ht
    · simp only [List.length_cons]; omega
  | case4 c ca cs d da ds a h1 h2 ih =>
    intro hc hd hs
    have ha : a = min ca da := rfl
    clear_value a
    subst ha
    rw [plan_cons_cons_c c d ca da cs ds h1 h2]
    have hca := allPos_head hc
    have hda := allPos_head hd
    simp only at hca hda
    have hd' : AllPos ((d, da - min ca da) :: ds) :=
      allPos_cons (by simp; omega) (allPos_tail hd)
    have hsum : sumVals cs = sumVals ((d, da - min ca da) :: ds) := by
      rw [sumVals_cons] at hs; rw [sumVals_cons] at hs ⊢; simp at hs ⊢; omega
    obtain ⟨i1, i2⟩ := ih (allPos_tail hc) hd' hsum
    refine ⟨?_, ?_⟩
    · intro t ht
      rcases List.mem_cons.mp ht with rfl | ht
      · simp only; omega
      · exact i1 t ht
    · simp only [List.length_cons] at *; omega
  | case5 c ca cs d da ds a h1 ih =>
    intro hc hd hs
    have ha : a = min ca da := rfl
    clear_value a
    subst ha
    rw [plan_cons_cons_d c d ca da cs ds h1]
    have hca := allPos_head hc
    have hda := allPos_head hd
    simp only at hca hda
    have hc' : AllPos ((c, ca - min ca da) :: cs) :=
      allPos_cons (by simp; omega) (allPos_tail hc)
    have hsum : sumVals ((c, ca - min ca da) :: cs) = sumVals ds := by
      rw [sumVals_cons] at hs ⊢; rw [sumVals_cons] at hs; simp at hs ⊢; omega
    obtain ⟨i1, i2⟩ := ih hc' (allPos_tail hd) hsum
    refine ⟨?_, ?_⟩
    · intro t ht
      rcases List.mem_cons.mp ht with rfl | ht
      · simp only; omega
      · exact i1 t ht
    · simp only [List.length_cons] at *; omega

/-- Direction: every transfer goes FROM a member who owes TO a member who is owed. -/
theorem plan_direction : ∀ (cs ds : List (String × Int)), ∀ t ∈ plan cs ds,
    (∃ p ∈ ds, p.1 = t.fromM) ∧ (∃ p ∈ cs, p.1 = t.toM) := by
  intro cs ds
  induction cs, ds using plan.induct with
  | case1 ds => intro t ht; simp [plan] at ht
  | case2 hd tl => intro t ht; simp [plan] at ht
  | case3 c ca cs d da ds a h1 h2 ih =>
    intro t ht
    have ha : a = min ca da := rfl
    clear_value a; subst ha
    rw [plan_cons_cons_both c d ca da cs ds h1 h2] at ht
    rcases List.mem_cons.mp ht with rfl | ht
    · exact ⟨⟨(d, da), by simp, rfl⟩, ⟨(c, ca), by simp, rfl⟩⟩
    · obtain ⟨⟨p, hp, hp1⟩, ⟨q, hq, hq1⟩⟩ := ih t ht
      exact ⟨⟨p, List.mem_cons_of_mem _ hp, hp1⟩, ⟨q, List.mem_cons_of_mem _ hq, hq1⟩⟩
  | case4 c ca cs d da ds a h1 h2 ih =>
    intro t ht
    have ha : a = min ca da := rfl
    clear_value a; subst ha
    rw [plan_cons_cons_c c d ca da cs ds h1 h2] at ht
    rcases List.mem_cons.mp ht with rfl | ht
    · exact ⟨⟨(d, da), by simp, rfl⟩, ⟨(c, ca), by simp, rfl⟩⟩
    · obtain ⟨⟨p, hp, hp1⟩, ⟨q, hq, hq1⟩⟩ := ih t ht
      refine ⟨?_, ⟨q, List.mem_cons_of_mem _ hq, hq1⟩⟩
      rcases List.mem_cons.mp hp with rfl | hp
      · exact ⟨(d, da), by simp, hp1⟩
      · exact ⟨p, List.mem_cons_of_mem _ hp, hp1⟩
  | case5 c ca cs d da ds a h1 ih =>
    intro t ht
    have ha : a = min ca da := rfl
    clear_value a; subst ha
    rw [plan_cons_cons_d c d ca da cs ds h1] at ht
    rcases List.mem_cons.mp ht with rfl | ht
    · exact ⟨⟨(d, da), by simp, rfl⟩, ⟨(c, ca), by simp, rfl⟩⟩
    · obtain ⟨⟨p, hp, hp1⟩, ⟨q, hq, hq1⟩⟩ := ih t ht
      refine ⟨⟨p, List.mem_cons_of_mem _ hp, hp1⟩, ?_⟩
      rcases List.mem_cons.mp hq with rfl | hq
      · exact ⟨(c, ca), by simp, hq1⟩
      · exact ⟨q, List.mem_cons_of_mem _ hq, hq1⟩

end Tally
