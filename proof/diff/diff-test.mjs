// Differential test: the REAL TypeScript (src/shared/money.ts, src/server/balances.ts, imported
// unmodified) versus the VERIFIED Lean model, on the same random inputs.
//   run:  node proof/diff/diff-test.mjs        (from the repo root, after `lake build difftest` in proof/)
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { resolveSplits } from "../../src/shared/money.ts";
import { netPositions, transferPlan, memberBreakdown } from "../../src/server/balances.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, "..", ".lake", "build", "bin", "difftest");
const N_RESOLVE = Number(process.env.N_RESOLVE ?? 30000);
const N_LEDGER = Number(process.env.N_LEDGER ?? 8000);

// seeded PRNG so a failure is reproducible
let seed = Number(process.env.SEED ?? 20260101);
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = (a) => a[ri(0, a.length - 1)];
const MODES = ["equal", "exact", "shares", "percent"];

function randTotal() {
  const r = rnd();
  let t;
  if (r < 0.5) t = ri(1, 100000);
  else if (r < 0.8) t = ri(1, 1e9);
  else if (r < 0.95) t = ri(1, 1e13);
  else t = pick([1e13, 1e13 + 1, 0, 1, 2, 3]);
  return rnd() < 0.15 ? -t : t;
}
function partition(total, n) { // n nonzero integers summing to total (best effort)
  if (n === 1) return [total];
  const out = []; let left = total;
  for (let i = 0; i < n - 1; i++) { const v = ri(-Math.abs(Math.trunc(total / 2)) , Math.abs(Math.trunc(total))) ; out.push(v); left -= v; }
  out.push(left); return out;
}
function percents(n) {
  if (n > 100) return null;
  const cuts = new Set(); while (cuts.size < n - 1) cuts.add(ri(1, 99));
  const s = [0, ...[...cuts].sort((a, b) => a - b), 100];
  return s.slice(1).map((v, i) => v - s[i]);
}
function genResolve() {
  const mode = pick(MODES);
  const total = randTotal();
  const n = rnd() < 0.03 ? 0 : ri(1, 9);
  const payer = rnd() < 0.05 ? pick([-2, n, n + 1]) : ri(-1, n - 1);
  let vals = null;
  if (mode !== "equal") {
    const r = rnd();
    if (r < 0.04) vals = null;
    else if (r < 0.1) vals = Array.from({ length: Math.max(0, n + pick([-1, 1])) }, () => ri(1, 5));
    else if (mode === "exact") vals = rnd() < 0.7 ? partition(total, n) : Array.from({ length: n }, () => ri(-50, 50));
    else if (mode === "percent") vals = (rnd() < 0.75 && percents(n)) || Array.from({ length: n }, () => ri(-3, 40));
    else vals = Array.from({ length: n }, () => (rnd() < 0.05 ? ri(-2, 0) : ri(1, 20)));
  }
  return { k: "resolve", total, mode, n, payer, vals };
}
function tsResolve(c) {
  try {
    return { ok: resolveSplits({ total: c.total, mode: c.mode, participantCount: c.n, payerIndex: c.payer, values: c.vals ?? undefined }) };
  } catch { return { err: 1 }; }
}

function genLedger() {
  const k = ri(2, 7);
  const ids = Array.from({ length: k }, (_, i) => `m${i}`);
  const exps = [];
  for (let i = ri(1, 8); i > 0; i--) {
    const payer = pick(ids);
    const parts = ids.filter(() => rnd() < 0.6); if (!parts.length) parts.push(pick(ids));
    const mode = pick(MODES);
    const n = parts.length;
    const total = randTotal() || 1000;
    let values;
    if (mode === "exact") values = partition(total, n);
    else if (mode === "percent") values = percents(n) ?? undefined;
    else if (mode === "shares") values = Array.from({ length: n }, () => ri(1, 9));
    let amounts;
    try {
      amounts = resolveSplits({ total, mode, participantCount: n, payerIndex: parts.indexOf(payer), values });
    } catch { continue; }
    exps.push({ payerMemberId: payer, total, splits: parts.map((m, j) => ({ memberId: m, amount: amounts[j] })) });
  }
  // settlements, accepted exactly as the route accepts them (0 < amount <= bound)
  const sets = [];
  for (let i = ri(0, 6); i > 0; i--) {
    const net = new Map(netPositions(exps, sets).map((p) => [p.memberId, p.net]));
    const from = pick(ids), to = pick(ids); if (from === to) continue;
    const bound = Math.min(Math.max(0, -(net.get(from) ?? 0)), Math.max(0, net.get(to) ?? 0));
    if (bound > 0) sets.push({ fromMemberId: from, toMemberId: to, amount: ri(1, bound) });
  }
  return { exps, sets };
}

// ---- build inputs, run TS, run Lean, compare -------------------------------------------------
const lines = [], expect = [], props = { fail: 0, checked: 0 };
const fail = (msg, c) => { props.fail++; if (props.fail < 6) console.error("PROPERTY FAIL:", msg, JSON.stringify(c).slice(0, 300)); };

for (let i = 0; i < N_RESOLVE; i++) {
  const c = genResolve(); const r = tsResolve(c);
  lines.push(JSON.stringify(c)); expect.push(JSON.stringify(r));
  if (r.ok) { // Theorem 1 conclusion, checked on the real TS output too
    props.checked++;
    if (r.ok.reduce((a, b) => a + b, 0) !== c.total || r.ok.length !== c.n) fail("splits do not sum to total", c);
  }
}
for (let i = 0; i < N_LEDGER; i++) {
  const { exps, sets } = genLedger();
  const net = netPositions(exps, sets);
  const plan = transferPlan(net);
  lines.push(JSON.stringify({ k: "ledger",
    exp: exps.map((e) => ({ payer: e.payerMemberId, splits: e.splits.map((s) => [s.memberId, s.amount]) })),
    set: sets.map((s) => [s.fromMemberId, s.toMemberId, s.amount]) }));
  expect.push(JSON.stringify({ net: net.map((p) => [p.memberId, p.net]), plan: plan.map((t) => [t.fromMemberId, t.toMemberId, t.amount]) }));
  // Theorems 2,3,5,6,7 conclusions on the real TS output
  props.checked++;
  if (net.reduce((a, p) => a + p.net, 0) !== 0) fail("net positions do not sum to 0", { exps, sets });
  const after = new Map(net.map((p) => [p.memberId, p.net]));
  for (const t of plan) {
    if (!(t.amount > 0)) fail("non-positive transfer", t);
    after.set(t.fromMemberId, after.get(t.fromMemberId) + t.amount);
    after.set(t.toMemberId, after.get(t.toMemberId) - t.amount);
  }
  for (const [m, v] of after) if (v !== 0) fail(`member ${m} not zero after plan`, { net, plan });
  if (plan.length > Math.max(net.length - 1, 0)) fail("more than n-1 transfers", { net, plan });
  for (const b of memberBreakdown(exps, sets)) {
    const n = net.find((p) => p.memberId === b.memberId)?.net ?? 0;
    if (b.paid - b.share + b.settledOut - b.settledIn !== n) fail("breakdown != net", b);
  }
}

const res = spawnSync(exe, [], { input: lines.join("\n") + "\n", maxBuffer: 1 << 30, encoding: "utf8" });
if (res.status !== 0) { console.error("lean exe failed", res.stderr); process.exit(2); }
const got = res.stdout.trim().split("\n");
let mismatch = 0, okCount = 0, errCount = 0;
for (let i = 0; i < expect.length; i++) {
  if (got[i] !== expect[i]) { mismatch++; if (mismatch < 6) console.error("MISMATCH\n input:", lines[i].slice(0, 300), "\n   TS:", expect[i].slice(0, 300), "\n Lean:", got[i]?.slice(0, 300)); }
  else if (expect[i].startsWith('{"err"')) errCount++; else okCount++;
}
console.log(`cases: ${expect.length} (${N_RESOLVE} single expenses, ${N_LEDGER} whole ledgers) seed=${process.env.SEED ?? 20260101}`);
console.log(`TS == Lean on ${okCount} accepted + ${errCount} rejected cases; mismatches: ${mismatch}`);
console.log(`theorem conclusions re-checked on real TS output: ${props.checked} checks, failures: ${props.fail}`);
process.exit(mismatch || props.fail ? 1 : 0);
