import Tally.Transfers
/-!
# Part 4 - Gluing it together: from net positions to the suggested payments

`transferPlan` splits positions into creditors (net > 0) and debtors (net < 0, negated),
sorts each list biggest-first, and runs the loop.  Sorting only reorders a list, so we
prove the result for *every* reordering (`List.Perm`) - which includes the real sort.
-/
set_option linter.deprecated false
namespace Tally

def creditors (pos : List (String × Int)) : List (String × Int) :=
  pos.filter fun p => decide (0 < p.2)

def debtors (pos : List (String × Int)) : List (String × Int) :=
  (pos.filter fun p => decide (p.2 < 0)).map fun p => (p.1, -p.2)

theorem sum_perm {l₁ l₂ : List Int} (h : l₁.Perm l₂) : l₁.sum = l₂.sum := by
  induction h with
  | nil => rfl
  | cons x _ ih => simp [ih]
  | swap x y l => simp; omega
  | trans _ _ ih1 ih2 => omega

theorem sumVals_perm {l₁ l₂ : List (String × Int)} (h : l₁.Perm l₂) : sumVals l₁ = sumVals l₂ :=
  sum_perm (h.map _)

theorem keySum_perm {l₁ l₂ : List (String × Int)} (h : l₁.Perm l₂) (j : String) :
    keySum l₁ j = keySum l₂ j :=
  sum_perm (h.map _)

theorem allPos_perm {l₁ l₂ : List (String × Int)} (h : l₁.Perm l₂) (hp : AllPos l₁) : AllPos l₂ :=
  fun p hq => hp p (h.symm.mem_iff.mp hq)

theorem creditors_allPos (pos) : AllPos (creditors pos) := by
  intro p hp; simp [creditors] at hp; exact hp.2

theorem debtors_allPos (pos) : AllPos (debtors pos) := by
  intro p hp; simp [debtors] at hp
  obtain ⟨a, b, ⟨_, h2⟩, rfl⟩ := hp; simp; omega

theorem sumVals_split (pos : List (String × Int)) :
    sumVals pos = sumVals (creditors pos) - sumVals (debtors pos) := by
  induction pos with
  | nil => simp [creditors, debtors, sumVals]
  | cons p r ih =>
    obtain ⟨k, v⟩ := p
    by_cases h1 : 0 < v
    · have h2 : ¬ v < 0 := by omega
      simp [creditors, debtors, h1, h2, sumVals] at ih ⊢; omega
    · by_cases h2 : v < 0
      · simp [creditors, debtors, h1, h2, sumVals] at ih ⊢; omega
      · have : v = 0 := by omega
        subst this; simp [creditors, debtors, sumVals] at ih ⊢; omega

theorem keySum_split (pos : List (String × Int)) (j : String) :
    keySum pos j = keySum (creditors pos) j - keySum (debtors pos) j := by
  induction pos with
  | nil => simp [creditors, debtors, keySum]
  | cons p r ih =>
    obtain ⟨k, v⟩ := p
    by_cases hk : k = j <;> by_cases h1 : 0 < v
    all_goals first
      | (have h2 : ¬ v < 0 := by omega
         simp [creditors, debtors, h1, h2, hk, keySum] at ih ⊢; omega)
      | (by_cases h2 : v < 0
         · simp [creditors, debtors, h1, h2, hk, keySum] at ih ⊢; omega
         · have : v = 0 := by omega
           subst this; simp [creditors, debtors, hk, keySum] at ih ⊢; omega)

theorem split_length (pos : List (String × Int)) :
    (creditors pos).length + (debtors pos).length ≤ pos.length := by
  induction pos with
  | nil => simp [creditors, debtors]
  | cons p r ih =>
    obtain ⟨k, v⟩ := p
    by_cases h1 : 0 < v
    · have h2 : ¬ v < 0 := by omega
      simp [creditors, debtors, h1, h2] at ih ⊢; omega
    · by_cases h2 : v < 0
      · simp [creditors, debtors, h1, h2] at ih ⊢; omega
      · simp [creditors, debtors, h1, h2] at ih ⊢; omega

/-- **Theorem 7 (the real thing, end to end).**  Take ANY ledger's net positions (they sum to
zero by Theorem 2).  However the creditor and debtor lists are ordered, the suggested
transfers (a) leave every single member at exactly zero once paid, (b) each move a positive
amount, and (c) number at most (members - 1). -/
theorem transferPlan_correct (pos : List (String × Int)) (hz : sumVals pos = 0)
    (cs ds : List (String × Int)) (hc : cs.Perm (creditors pos)) (hd : ds.Perm (debtors pos)) :
    (∀ j, inflow (plan cs ds) j - outflow (plan cs ds) j = keySum pos j) ∧
    (∀ t ∈ plan cs ds, 0 < t.amount) ∧ (plan cs ds).length ≤ pos.length - 1 := by
  have hcp := allPos_perm hc.symm (creditors_allPos pos)
  have hdp := allPos_perm hd.symm (debtors_allPos pos)
  have hsum : sumVals cs = sumVals ds := by
    rw [sumVals_perm hc, sumVals_perm hd]
    have := sumVals_split pos; omega
  refine ⟨?_, (plan_small cs ds hcp hdp hsum).1, ?_⟩
  · intro j
    rw [plan_settles cs ds hcp hdp hsum j, keySum_perm hc, keySum_perm hd, keySum_split pos j]
  · have h1 := (plan_small cs ds hcp hdp hsum).2
    have h2 := split_length pos
    have h3 := hc.length_eq
    have h4 := hd.length_eq
    omega

end Tally
