import { describe, expect, it } from "vitest";
import { LADDER } from "./families.js";
import { R5_MIN_OBS, computeR5 } from "./r5.js";
import type { SeriesPoint } from "./store.js";
import { computeLegRs, computeVolAdjMom, VAM_MIN_OBS, Y1_MIN_OBS, type Sleeve } from "./y1.js";

// Characterization pin for the daily log-return sample stdev that `r5.ts` (annualized) and `y1.ts`
// (raw) both read realized vol off: the exact outputs of every public caller over a fixed input battery,
// edge cases included (short, flat, NaN / ±Infinity / zero / negative closes), so a refactor of the
// stdev core that shifts a single ulp fails the snapshot.

const MS_PER_DAY = 86_400_000;
const BASE = Date.UTC(2025, 0, 1);
const isoDay = (n: number): string => new Date(BASE + n * MS_PER_DAY).toISOString().slice(0, 10);

/** Deterministic LCG in [0, 1) — the battery must not move between runs. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** `n` closes of a seeded random walk with daily log-return magnitude up to `scale`. */
function walk(n: number, seed: number, scale: number, drift = 0): number[] {
  const r = rng(seed);
  const out: number[] = [];
  let close = 100;
  for (let i = 0; i < n; i++) {
    if (i > 0) close *= Math.exp(drift + (r() * 2 - 1) * scale);
    out.push(close);
  }
  return out;
}

function points(closes: number[]): SeriesPoint[] {
  return closes.map((value, i) => ({
    date: isoDay(i),
    value,
    delta20: 0,
    rawState: "GREEN" as const,
    state: "GREEN" as const,
  }));
}

function withAt(closes: number[], idx: number, v: number): number[] {
  const out = [...closes];
  out[idx < 0 ? out.length + idx : idx] = v;
  return out;
}

describe("computeR5 - realized-vol characterization", () => {
  const base = walk(R5_MIN_OBS + 15, 7, 0.02);
  const cases: [string, number[]][] = [
    ["short (one under R5_MIN_OBS)", walk(R5_MIN_OBS - 1, 1, 0.02)],
    ["exactly R5_MIN_OBS, low vol", walk(R5_MIN_OBS, 2, 0.002)],
    ["exactly R5_MIN_OBS, mid vol", walk(R5_MIN_OBS, 3, 0.012)],
    ["exactly R5_MIN_OBS, high vol", walk(R5_MIN_OBS, 4, 0.05)],
    ["extra history", base],
    ["flat", Array.from({ length: R5_MIN_OBS }, () => 100)],
    ["NaN in the short window", withAt(base, -3, Number.NaN)],
    ["NaN only in the long window", withAt(base, -40, Number.NaN)],
    ["NaN in ignored older history", withAt(base, 2, Number.NaN)],
    ["zero close", withAt(base, -5, 0)],
    ["negative close", withAt(base, -50, -1)],
    ["+Infinity close", withAt(base, -1, Number.POSITIVE_INFINITY)],
    ["-Infinity close", withAt(base, -10, Number.NEGATIVE_INFINITY)],
    ["tiny closes", walk(R5_MIN_OBS, 5, 0.03).map((c) => c * 1e-300)],
    ["huge closes", walk(R5_MIN_OBS, 6, 0.03).map((c) => c * 1e300)],
  ];
  it.each(cases)("%s", (_label, closes) => {
    expect(computeR5(points(closes))).toMatchSnapshot();
  });
});

describe("y1 - daily-vol characterization", () => {
  function legs(n: number, mutate?: (sleeve: Sleeve, closes: number[]) => number[]): Map<Sleeve, SeriesPoint[]> {
    const m = new Map<Sleeve, SeriesPoint[]>();
    LADDER.forEach((sleeve, i) => {
      const closes = walk(n, 100 + i, 0.01 + i * 0.002, (i - 4) * 0.0003);
      m.set(sleeve, points(mutate ? mutate(sleeve, closes) : closes));
    });
    return m;
  }
  const s0 = LADDER[0] as Sleeve;
  const s1 = LADDER[1] as Sleeve;
  const s2 = LADDER[2] as Sleeve;
  const cases: [string, Map<Sleeve, SeriesPoint[]>][] = [
    ["full history", legs(Y1_MIN_OBS + 5)],
    ["VAM floor only", legs(VAM_MIN_OBS)],
    ["one flat leg", legs(Y1_MIN_OBS, (s, c) => (s === s0 ? c.map(() => 100) : c))],
    [
      "NaN / zero / negative closes on three legs",
      legs(Y1_MIN_OBS, (s, c) =>
        s === s0 ? withAt(c, -30, Number.NaN) : s === s1 ? withAt(c, -20, 0) : s === s2 ? withAt(c, -10, -5) : c,
      ),
    ],
    ["Infinity close", legs(Y1_MIN_OBS, (s, c) => (s === s1 ? withAt(c, -15, Number.POSITIVE_INFINITY) : c))],
  ];
  it.each(cases)("computeVolAdjMom: %s", (_label, m) => {
    expect(computeVolAdjMom(m)).toMatchSnapshot();
  });
  it.each(cases)("computeLegRs: %s", (_label, m) => {
    expect(computeLegRs(m)).toMatchSnapshot();
  });
});
