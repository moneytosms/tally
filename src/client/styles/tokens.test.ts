// Contrast of the balance and danger colours, computed from tokens.css itself.
import { describe, expect, it } from "vitest";
// @ts-expect-error node:fs is untyped here - @types/node is not a dependency. (`?raw` on a CSS file is empty under vitest.)
import { readFileSync } from "node:fs";

const css: string = readFileSync("src/client/styles/tokens.css", "utf8");

type Vars = Record<string, string>;

/** Declarations of the block whose opening line is exactly `selector {`. */
function block(selector: string): Vars {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]));
}

const root = block(":root");
const themes: Record<string, Vars> = {
  "system light": root,
  "system dark": { ...root, ...block("  :root:not([data-theme])") },
  ...Object.fromEntries(
    ["paper", "dark", "sakura", "ocean", "midnight", "ember"].map((n) => [
      n,
      { ...root, ...block(`[data-theme="${n}"]`) },
    ]),
  ),
  print: { ...root, ...block("  .paper-ground") },
};

const value = (v: Vars, name: string): string => {
  const raw = v[name]!;
  const ref = /^var\((--[\w-]+)\)$/.exec(raw);
  return ref ? value(v, ref[1]!) : raw;
};

function luminance(hex: string) {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

const hue = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const d = Math.max(r!, g!, b!) - Math.min(r!, g!, b!);
  const h =
    Math.max(r!, g!, b!) === r ? (g! - b!) / d : Math.max(r!, g!, b!) === g ? (b! - r!) / d + 2 : (r! - g!) / d + 4;
  return (h * 60 + 360) % 360;
};

describe.each(Object.entries(themes))("%s", (_name, v) => {
  it("keeps owed, owe and clay readable on every paper", () => {
    for (const token of ["--owed", "--owe", "--clay"]) {
      for (const bg of ["--paper", "--paper-2", "--paper-sunk"]) {
        expect(contrast(value(v, token), value(v, bg)), `${token} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(value(v, "--clay"), value(v, "--clay-wash"))).toBeGreaterThanOrEqual(4.5);
  });

  it("reads green for owed and red for owe, apart in lightness too", () => {
    const owed = value(v, "--owed");
    const owe = value(v, "--owe");
    expect(hue(owed)).toBeGreaterThan(80);
    expect(hue(owed)).toBeLessThan(160);
    for (const red of [owe, value(v, "--clay")]) expect((hue(red) + 40) % 360).toBeLessThan(80);
    expect(contrast(owed, owe)).toBeGreaterThanOrEqual(1.15);
  });
});
