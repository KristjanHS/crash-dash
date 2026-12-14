import { describe, expect, test } from "vitest";
import { withoutNoDataIds } from "./no-data-ids.js";

describe("withoutNoDataIds", () => {
  test("a late feed keeps its name; an empty one leaves every array, row and key, and stays counted", () => {
    const body = {
      feedLag: [{ id: "F1", label: "NO-DATA", age: null }, { id: "F3", label: "DEEP-LAG", age: 9 }, { id: "R1", label: "LAG", age: null }],
      globalFamilies: [{ key: "credit", members: [{ id: "F3" }], absent: 1, absentIds: ["F1"], band: { ids: ["F1", "F3"] } }],
      field: { memberState: { F1: { sev: "lit" }, F3: { sev: "calm" } } },
      coverage: [
        { family: "credit", members: [{ id: "F1", reason: "absent" }] },
        { family: "rates", members: [{ id: "F1", reason: "absent" }, { id: "R1", reason: "carried" }] },
      ],
      members: { F1: "RED" },
    };
    expect(withoutNoDataIds(body)).toEqual({
      feedLag: [{ id: "F3", label: "DEEP-LAG", age: 9 }, { id: "R1", label: "LAG", age: null }],
      globalFamilies: [{ key: "credit", members: [{ id: "F3" }], absent: 1, absentIds: [], band: { ids: ["F3"] } }],
      field: { memberState: { F3: { sev: "calm" } } },
      coverage: [{ family: "rates", members: [{ id: "R1", reason: "carried" }] }],
      members: { F1: "RED" }, // the request's own override, echoed
    });
  });

  test("a member a scenario set without data leaves the list and is not counted absent", () => {
    const out = withoutNoDataIds({
      feedLag: [{ id: "F1", label: "NO-DATA" }],
      families: [{ key: "credit", members: [{ id: "F1" }, { id: "F3" }], absent: 2 }],
    });
    expect(out.families).toEqual([{ key: "credit", members: [{ id: "F3" }], absent: 2 }]);
  });

  test("a note lists only the silent inputs that hold data, and loses the clause when none do", () => {
    const note = (list: string) => ({ note: `this family's AMBER verdict - computed without ${list} (not reporting)` });
    const out = withoutNoDataIds({ feedLag: [{ id: "F1", label: "NO-DATA" }, { id: "F2", label: "NO-DATA" }], rows: [note("F1, F2"), note("F1, R1"), { note: "AMBER - held by lagging R1; computed without F1 (not reporting)" }] });
    expect(out.rows).toEqual([{ note: "this family's AMBER verdict" }, note("R1"), { note: "AMBER - held by lagging R1" }]);
  });

  test("/api/status rows: no age and not unmeasured = empty; the counts stay", () => {
    const out = withoutNoDataIds({
      feedsLagging: 2, feedsTotal: 3, laggingFeedIds: ["F1", "F3"], unmeasuredFeedIds: ["R1"],
      feedLag: [{ id: "F1", age: null }, { id: "F3", age: 4 }, { id: "R1", age: null }],
    });
    expect(out).toEqual({
      feedsLagging: 2, feedsTotal: 3, laggingFeedIds: ["F3"], unmeasuredFeedIds: ["R1"],
      feedLag: [{ id: "F3", age: 4 }, { id: "R1", age: null }],
    });
  });

  test("without a freshness stamp the absent ids stand in; a body with no rows passes through", () => {
    expect(withoutNoDataIds({ freshnessMissing: true, feedLag: [], families: [{ absentIds: ["F1"] }], dangerRoster: { pillarIds: ["F1", "F3"] } }))
      .toMatchObject({ families: [{ absentIds: [] }], dangerRoster: { pillarIds: ["F3"] } });
    const series = { indicatorId: "F1", points: [] };
    expect(withoutNoDataIds(series)).toBe(series);
  });
});
