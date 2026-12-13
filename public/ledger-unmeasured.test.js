// The danger ledger never draws calm where nothing was measured, and scales each leg's danger by its
// sensitivity. Drives the real resolveField + renderDangerField against a stub wrapper element.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { LEG_SENSITIVITY } from "../src/danger-ladder.ts";
import { loadDangerModel, renderDangerField, resolveField } from "./lab-board.js";

const LEGS = Object.keys(LEG_SENSITIVITY).reverse(); // calmest first, so an unsorted board fails
const FAMS = { cr: ["credit", "F3"], vl: ["volatility", "R5"], uT: ["trend", "GT"] };
const MODEL = {
  signalOf: Object.fromEntries(Object.entries(FAMS).map(([s, [k]]) => [k, s])),
  familyOfSignal: Object.fromEntries(Object.entries(FAMS).map(([s, [k]]) => [s, k])),
  superGroupOf: { cr: "EARLY-WARN", vl: "STRESS-NOW", uT: "CONFIRMING" },
  memberRelevance: { F3: LEGS, R5: LEGS, GT: LEGS },
  memberLabel: {},
  memberWeight: {},
  legRagCuts: { amber: 0.3362, red: 0.5435 },
  legSensitivity: LEG_SENSITIVITY,
};

const cell = (family, sev, observed) => ({
  family, M: 0, N: 1, held: null,
  cellState: sev === "lit" ? "lit" : "calm",
  wsev: sev === null ? null : sev === "lit" ? 1 : 0,
  observed: { fresh: 0, lag: 0, absent: 0, deepLag: 0, absentIds: [], ...observed },
});
/** `dark(sleeve)` decides whether a leg's vl + uT cells have data. */
function payload(kind, { dark = () => true, memberState } = {}) {
  const scn = kind === "scenario";
  const fill = (fam, id, isDark) =>
    !isDark ? cell(fam, "calm", { fresh: 1 })
      : scn ? cell(fam, "calm", { lag: 1, deepLag: 1 })
      : cell(fam, null, { absent: 1, absentIds: [id] });
  const legRows = LEGS.map((sleeve, i) => {
    const d = dark(sleeve);
    const empty = d && !scn;
    return {
      sleeve, risk: i + 1, region: "", rgn: "US", exposure: "", sector: "", sec: "", style: "", danger: sleeve === "Staples" ? 0.6 : 0.4, coverage: {},
      cells: [cell("cr", "lit", { fresh: 1 }), fill("vl", "R5", d), fill("uT", "GT", d)],
      subDangers: { earlyWarn: { kind: "scored", value: 0.4 }, stressNow: empty ? { kind: "uncomparable", reason: "not-live" } : { kind: "scored", value: 0 } },
      trend: { value: empty ? null : 0, counting: false },
      growth: empty ? null : 1, volAdjMom: null, familiesLit: { earlyWarn: { lit: 1, of: 1 }, stressNow: { lit: 0, of: empty ? 0 : 1 } },
    };
  });
  const noData = { sev: "calm", obs: "lag", lag: "NO-DATA" };
  return {
    mode: scn ? "scenario" : "live", ladder: LEGS,
    globalFamilies: Object.values(FAMS).map(([key, id]) => ({ key, label: `${key} label`, members: [{ id }] })),
    field: { band: null, held: null, legRows, memberState: memberState ?? (scn && dark(LEGS[0]) ? { F3: { sev: "lit", obs: "fresh" }, R5: noData, GT: noData } : { F3: { sev: "lit", obs: "fresh" } }) },
  };
}

const wrap = { innerHTML: "", clientWidth: 900, style: { setProperty() {} }, querySelectorAll: () => [], querySelector: () => null };
const saved = { document: globalThis.document, window: globalThis.window };
beforeAll(async () => {
  globalThis.document = { getElementById: (id) => (id === "dfGridWrap" ? wrap : null), querySelector: () => null, querySelectorAll: () => [] };
  globalThis.window = { addEventListener() {} };
  await loadDangerModel(async () => ({ ok: true, status: 200, json: async () => MODEL }));
});
afterAll(() => Object.assign(globalThis, saved));

const paint = (d) => {
  renderDangerField(resolveField(d), d);
  return wrap.innerHTML;
};
const heads = (html) => [...html.matchAll(/<th class="([^"]+)"[^>]*>([^<]*)/g)].map((m) => (m[1] === "sig-h" ? m[2] : m[1]));

describe("unmeasured is not calm", () => {
  for (const kind of ["live", "scenario"]) {
    it(`${kind}: a family with no data on any leg loses its column and is named under the table`, () => {
      const html = paint(payload(kind));
      expect(html).not.toContain("○");
      expect(heads(html)).toContain("cr");
      for (const gone of ["vl", "uT", "col-sn", "col-trend", "col-mode"]) expect(heads(html)).not.toContain(gone);
      expect(html).toContain("Not measured for these legs: volatility label, trend label.");
    });

    it(`${kind}: one measured leg keeps the column; the dark legs draw ∅`, () => {
      const d = payload(kind, { dark: (s) => s !== "Semis", memberState: { F3: { sev: "lit", obs: "fresh" } } });
      // The scenario fill is per member, so a half-dark family arrives as absent cells there too.
      for (const l of d.field.legRows)
        if (l.sleeve !== "Semis") for (const c of l.cells.slice(1)) Object.assign(c, { observed: { fresh: 0, lag: 0, absent: 1, deepLag: 0, absentIds: [] } });
      const html = paint(d);
      for (const kept of ["vl", "uT", "col-sn", "col-trend", "col-mode"]) expect(heads(html)).toContain(kept);
      expect(html.match(/○/g)).toHaveLength(2);
      expect(html.match(/sig sg-absent/g)).toHaveLength(2 * (LEGS.length - 1));
      expect(html).not.toContain("Not measured for these legs");
    });
  }

  it("a member the scenario itself sets keeps its column", () => {
    const d = payload("scenario", { memberState: { F3: { sev: "lit" }, R5: { sev: "lit", obs: "lag", lag: "NO-DATA" }, GT: { sev: "calm", lag: "NO-DATA" } } });
    expect(heads(paint(d))).toContain("vl");
  });

  it("full data keeps every column, the calm glyphs and the served growth", () => {
    const d = payload("live", { dark: () => false });
    const html = paint(d);
    for (const kept of ["cr", "vl", "uT", "col-sn", "col-trend", "col-mode"]) expect(heads(html)).toContain(kept);
    expect(html.match(/○/g)).toHaveLength(2 * LEGS.length);
    expect(resolveField(d).legRows.every((l) => l.growth === 1)).toBe(true);
  });

  it("every row has as many cells as the header", () => {
    for (const d of [payload("live"), payload("live", { dark: () => false })]) {
      const html = paint(d);
      const rows = html.split('<tr class="df-row').slice(1);
      expect(rows).toHaveLength(LEGS.length);
      for (const r of rows) expect(r.match(/<td/g)).toHaveLength(heads(html).length);
    }
  });

  it("the held row's reveal spans exactly the columns on screen", () => {
    for (const d of [payload("live"), payload("live", { dark: () => false })]) {
      d.field.held = d.field.legRows[0];
      d.field.band = { lo: 1, hi: 9 };
      d.t1dial = { band: { lo: 1, hi: 9 }, leading: [], coincident: [], coincidentFiring: 0, leadingFiring: 0, positionP: 0, techConfirmerP: 0, targetRung: 1 };
      const html = paint(d);
      expect(Number(html.match(/df-attrib"><td colspan="(\d+)"/)?.[1])).toBe(heads(html).length);
    }
  });

  it("growth with a real input survives a dark trend", () => {
    const d = payload("scenario");
    d.field.legRows[0].growth = 0.7;
    Object.assign(d.field.legRows[1], { growth: 1, volAdjMom: 3 });
    expect(resolveField(d).legRows.slice(0, 3).map((l) => l.growth)).toEqual([0.7, 1, null]);
  });

  it("an unmeasured cell's panel lists its members as absent, never calm", () => {
    for (const kind of ["live", "scenario"]) {
      const tip = resolveField(payload(kind), MODEL).legRows[0].cells.find((c) => c.family === "vl").tip;
      expect(tip).toContain("absent");
      expect(tip).not.toContain("calm");
    }
  });

  it("a cell with no census (older payload) is not called unmeasured", () => {
    const d = payload("live", { dark: () => false });
    for (const l of d.field.legRows) for (const c of l.cells) delete c.observed;
    expect(heads(paint(d))).toContain("vl");
  });

  it("the oil tip's floor is on the Danger column's scale", () => {
    const d = payload("live");
    d.globalFamilies.push({ key: "geopolitics", label: "Geo", members: [{ id: "G1", state: "RED" }] });
    for (const l of d.field.legRows) l.subDangers.gp = 0.2;
    expect(paint(d)).toContain(`at least ${Math.round(20 * LEG_SENSITIVITY.Staples)}"`);
  });

  it("a held severity carries the h mark", () => {
    const d = payload("live");
    d.field.legRows[0].cells[0].held = { member: "F3", closes: 3, ageCloses: 1 };
    expect(paint(d).match(/sig-held-h/g)).toHaveLength(1);
  });
});

describe("danger is scaled by the leg's sensitivity", () => {
  it("separates legs whose lit share is equal, and sorts by the scaled number", () => {
    const d = payload("live");
    const rows = resolveField(d).legRows;
    for (const l of rows) expect(l.danger).toBeCloseTo(l.plainDanger * LEG_SENSITIVITY[l.sleeve], 12);
    const order = [...paint(d).matchAll(/class="sleeve-name"[^>]*>([^<]+)/g)].map((m) => m[1].replace("&amp;", "&"));
    const scaled = order.map((s) => (s === "Staples" ? 0.6 : 0.4) * LEG_SENSITIVITY[s]);
    expect(scaled).toHaveLength(LEGS.length);
    expect(scaled).toEqual([...scaled].sort((a, b) => b - a));
  });

  it("the bar beside the numeral has the numeral's length, and there is no S track without a reading", () => {
    const html = paint(payload("live"));
    expect(html).not.toContain(">S<");
    const health = html.split('<tr class="df-row').find((r) => r.includes(">Health<"));
    const danger = health.slice(health.indexOf("col-danger"), health.indexOf("col-ew"));
    const width = (danger.match(/lg-bar-fill[^>]*data-css-width="([\d.]+)/) ?? [])[1];
    expect(Number(width)).toBe(Math.round(40 * LEG_SENSITIVITY.Health));
    // Width is scaled, words are not: 40 is amber on its own scale, as the EW column beside it says.
    expect(danger).toContain("EARLY-WARN 40 (×100) - amber");
    expect(danger).toContain("× 0.32 sensitivity = 13");
  });

  it("keeps the served share when the model did not load", () => {
    const rows = resolveField(payload("live"), null).legRows;
    expect(rows.every((l) => l.danger === l.plainDanger && l.sensitivity === null)).toBe(true);
  });
});
