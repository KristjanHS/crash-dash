// Characterization (ai-debt-sweep 7.5): pins the `s.window`-guarded `SERIES_HOOKS` (trailingReturn,
// delta, offHigh, median, lowRise) — throws included — over a matrix of point arrays × series specs,
// so they keep their exact outputs for EVERY window value, valid or not (absent / null spec, 0,
// negative, string, NaN, fractional, Infinity).
//
// Plain `.js` (like detail-chart.test.js) so vitest collects it while tsc skips it.
import { describe, it, expect } from "vitest";
import { SERIES_HOOKS } from "./detail-chart.js";

const VALUES = {
  mixed: [10, 8, 12, null, 9, 7, 0, -3, 5, 5, 11, 4, 6],
  rising: [1, 2, 3, 4, 5, 6, 7],
  edgy: [0, 2, -1, 4, Infinity, NaN, 3, 0.5],
  empty: [],
};
const POINTS = Object.fromEntries(Object.entries(VALUES).map(([k, vs]) => [k, vs.map((value) => ({ value }))]));
// Entries a hook may meet in a hand-built array: a missing `value` key and a bare `undefined` row.
POINTS.ragged = [{ value: 4 }, {}, { value: 6 }, undefined, { value: 2 }, { value: 9 }];

const SPECS = {
  "no spec": undefined,
  "null spec": null,
  "no window": {},
  "window 0": { window: 0 },
  "window -1": { window: -1 },
  'window "3"': { window: "3" },
  "window NaN": { window: NaN },
  "window 0.5": { window: 0.5 },
  "window 1": { window: 1 },
  "window 2": { window: 2 },
  "window 3": { window: 3 },
  "window 4": { window: 4 },
  "window 2.5": { window: 2.5 },
  "window Infinity": { window: Infinity },
};

// One line per cell: `-0`, NaN, Infinity and array holes stay distinct; a throw is pinned by its message.
const cell = (v) => (Object.is(v, -0) ? "-0" : String(v));
const run = (hook, pts, spec) => {
  try {
    const out = hook(pts, spec);
    return `[${Array.from({ length: out.length }, (_, i) => (i in out ? cell(out[i]) : "<hole>")).join(", ")}]`;
  } catch (e) {
    return `threw ${e?.name}: ${e?.message}`;
  }
};

// The hooks that read the SERIES' `s.window`. The fixed-window ones (ma50/ma200/high60: 50–200 obs) would be
// all-gap over these short arrays — pinned by their own tests in (generic-)detail-chart.test.js instead.
const WINDOW_HOOKS = ["delta", "lowRise", "median", "offHigh", "trailingReturn"];

describe("SERIES_HOOKS s.window hooks characterization (sweep 7.5)", () => {
  for (const name of WINDOW_HOOKS) {
    it(`${name} over every points × spec cell`, () => {
      const out = {};
      for (const [pk, pts] of Object.entries(POINTS)) {
        for (const [sk, spec] of Object.entries(SPECS)) out[`${pk} / ${sk}`] = run(SERIES_HOOKS[name], pts, spec);
      }
      expect(out).toMatchSnapshot();
    });
  }
});
