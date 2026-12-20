import Lean.Data.Json
import Tally
/-!
Differential-test driver.  Reads JSON lines on stdin, runs the *verified Lean model*, prints
JSON lines.  `diff/diff-test.mjs` feeds the same lines to the real TypeScript and compares.
-/
open Lean Tally

def sortDesc (l : List (String × Int)) : List (String × Int) :=
  l.mergeSort (fun a b => decide (a.2 ≥ b.2))

def transferPlan (pos : List (String × Int)) : List Transfer :=
  plan (sortDesc (creditors pos)) (sortDesc (debtors pos))

def parseMode : String → Except String Mode
  | "equal" => pure .equal | "exact" => pure .exact
  | "shares" => pure .shares | "percent" => pure .percent
  | m => throw s!"mode {m}"

def run (line : String) : Except String Json := do
  let j ← Json.parse line
  let k ← (← j.getObjVal? "k").getStr?
  if k == "resolve" then
    let total ← (← j.getObjVal? "total").getInt?
    let mode ← parseMode (← (← j.getObjVal? "mode").getStr?)
    let n ← (← j.getObjVal? "n").getNat?
    let payer ← (← j.getObjVal? "payer").getInt?
    let vals ← match (← j.getObjVal? "vals") with
      | Json.null => pure none
      | v => do pure (some (← (← v.getArr?).toList.mapM (·.getInt?)))
    match resolveSplits total mode n payer vals with
    | some out => pure (Json.mkObj [("ok", toJson out)])
    | none => pure (Json.mkObj [("err", toJson (1 : Nat))])
  else
    let exps ← (← j.getObjVal? "exp").getArr?
    let es ← exps.toList.mapM fun e => do
      let payer ← (← e.getObjVal? "payer").getStr?
      let sp ← (← e.getObjVal? "splits").getArr?
      let splits ← sp.toList.mapM fun s => do
        let a ← s.getArr?
        pure ({ memberId := ← a[0]!.getStr?, amount := ← a[1]!.getInt? } : Split)
      pure ({ payer, total := 0, splits } : Expense)
    let sts ← (← j.getObjVal? "set").getArr?
    let ss ← sts.toList.mapM fun s => do
      let a ← s.getArr?
      pure ({ fromM := ← a[0]!.getStr?, toM := ← a[1]!.getStr?, amount := ← a[2]!.getInt? } : Settlement)
    let net := netPositions es ss
    let tr := transferPlan net
    pure (Json.mkObj [
      ("net", Json.arr (net.toArray.map fun (m, v) => Json.arr #[toJson m, toJson v])),
      ("plan", Json.arr (tr.toArray.map fun t => Json.arr #[toJson t.fromM, toJson t.toM, toJson t.amount]))])

partial def loop (h : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  let l := line.trimAscii.toString
  if l.isEmpty then loop h else
  match run l with
  | .ok j => IO.println j.compress
  | .error e => IO.println (Json.mkObj [("fail", toJson e)]).compress
  loop h

def main : IO Unit := do
  loop (← IO.getStdin)
