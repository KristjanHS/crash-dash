import { describe, expect, test } from "vitest";
import { seatRoster } from "./roster-seat.js";

const row = (id: string) => ({ id });
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

describe("seatRoster", () => {
  test("unseated rows keep declaration order", () => {
    expect(ids(seatRoster([row("A"), row("B"), row("C")]))).toEqual(["A", "B", "C"]);
  });

  test("a seated row lands right after its anchor, ahead of the anchor's unseated successor", () => {
    expect(ids(seatRoster([{ row: row("S"), after: "A" }, row("A"), row("B")]))).toEqual(["A", "S", "B"]);
  });

  test("a seat may anchor on a seated row; rows sharing an anchor keep declaration order", () => {
    const roster = seatRoster([row("A"), row("B"), { row: row("T"), after: "S" }, { row: row("S"), after: "A" }, { row: row("U"), after: "A" }]);
    expect(ids(roster)).toEqual(["A", "S", "T", "U", "B"]);
  });

  test("an unknown anchor throws", () => {
    expect(() => seatRoster([row("A"), { row: row("S"), after: "Z" }])).toThrow(/S after "Z"/);
  });
});
