import { describe, expect, it } from "vitest";
import { buildFamilyChart, contextChart } from "./chart-rail.js";
import { CHART_PARAMS_OF } from "./family-descriptor-rows.js";
import type { FamilyChartParams } from "./family-descriptor-core.js";
import { ALL_INDICATORS } from "./registry.js";
import { CHART_ONLY_INDICATORS } from "./registry-composite.js";
import type { Indicator } from "./domain-types.js";

// Characterization pin (sweep 7.4) for the chart-rail builders that share a shape: the two velocity-z
// builders (BONOS `buildBtpChart`, R6 `buildMoveChart` — the secondary σ-bound pair) and the one-primary-axis
// shape (`slowLegChart`'s three SLOW legs, `contextChart`'s F7/ECY routes, the `contextOnlySpec` sentinel incl.
// its `window` arm). Exact spec outputs, so an extraction that moves a key, a label or a band drifts the snapshot.

const ALL = [...ALL_INDICATORS, ...CHART_ONLY_INDICATORS];
function byId(id: string): Indicator {
  const i = ALL.find((x) => x.id === id);
  if (!i) throw new Error(`${id} missing from the registry - roster moved under the test`);
  return i;
}

// Fixed roster, so a registry addition never rewrites the snapshot.
const BUILDER_ROSTER = ["BONOS", "R6", "price-accel", "complacency-vix", "complacency-high"];
const CONTEXT_ONLY_ROSTER = ["F7", "BBB", "complacency-duration", "SPY", "LEGP_EUFIN", "T10Y3M_RAW", "VIX"];

describe("chart rail characterization (sweep 7.4)", () => {
  it.each(BUILDER_ROSTER)("builder route %s", (id) => {
    const i = byId(id);
    expect(buildFamilyChart(i, i.derived)).toMatchSnapshot();
  });

  it.each(CONTEXT_ONLY_ROSTER)("context-only route %s", (id) => {
    const i = byId(id);
    const spec = buildFamilyChart(i, i.derived);
    expect(spec.bands, `premise: ${id} is a context-only id`).toBe("context-only");
    expect(spec).toMatchSnapshot();
  });

  it("context-only window arm (a lent `{ window }` params row on a fixture id)", () => {
    const fixture: Indicator = { ...byId("SPY"), id: "ZZ_SWEEP74_CTX", unit: undefined };
    const rows = CHART_PARAMS_OF as Record<string, FamilyChartParams>;
    if (rows[fixture.id]) throw new Error(`fixture id ${fixture.id} must carry no params row`);
    rows[fixture.id] = { window: 500 } as FamilyChartParams;
    try {
      const spec = buildFamilyChart(fixture, undefined);
      expect(spec).toMatchObject({ bands: "context-only", window: 500 });
      expect(spec).toMatchSnapshot();
    } finally {
      delete rows[fixture.id];
    }
  });

  const CAPE_CUTS = { both: { amber: 31.234, red: 38.9 }, amberOnly: { amber: 31.234 }, redOnly: { red: 38.9 }, none: {}, null: null };
  it.each(Object.keys(CAPE_CUTS))("F7 capePct cuts %s (buildFamilyChart + contextChart direct)", (k) => {
    const i = byId("F7");
    const cuts = CAPE_CUTS[k as keyof typeof CAPE_CUTS];
    expect({
      family: buildFamilyChart(i, i.derived, cuts),
      direct: contextChart(i, CHART_PARAMS_OF.F7!, cuts) ?? "undefined",
      directNoUnit: contextChart({ ...i, unit: undefined }, CHART_PARAMS_OF.F7!, cuts) ?? "undefined",
    }).toMatchSnapshot();
  });

  it("ECY perPoint displayBand route", () => {
    const i = byId("ECY");
    expect({ family: buildFamilyChart(i, i.derived), direct: contextChart(i, CHART_PARAMS_OF.ECY!, null) ?? "undefined" }).toMatchSnapshot();
  });
});
