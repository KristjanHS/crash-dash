import { describe, expect, it } from "vitest";

import { at, logReturnStdev } from "./series-math.js";

// `at()` is the pure core's index accessor — in range returns the
// element, anything else throws a RangeError naming the index and the length (so `degrade()` drops the feed).
describe("at", () => {
  const xs = [10, 20, 30];

  it("returns the element at 0, a middle index and length − 1", () => {
    expect(at(xs, 0)).toBe(10);
    expect(at(xs, 1)).toBe(20);
    expect(at(xs, 2)).toBe(30);
  });

  it("types a readonly `as const` tuple through to its element type", () => {
    const tuple = ["a", "b"] as const;
    const v: "a" | "b" = at(tuple, 1);
    expect(v).toBe("b");
  });

  it("reads a typed array (Float64Array prefix sums)", () => {
    expect(at(new Float64Array([1.5, 2.5]), 1)).toBe(2.5);
  });

  it.each([
    ["-1", -1],
    ["length", 3],
    ["a non-integer", 1.5],
    ["NaN", Number.NaN],
  ])("throws a RangeError naming index and length for %s", (_label, i) => {
    expect(() => at(xs, i)).toThrow(RangeError);
    expect(() => at(xs, i)).toThrow(`index ${i} out of range [0, 3)`);
  });

  it("throws on any index into an empty series", () => {
    expect(() => at([], 0)).toThrow("index 0 out of range [0, 0)");
  });
});

// `logReturnStdev()` is the daily log-return SAMPLE stdev `r5.ts` (annualized) and `y1.ts` (raw) read realized
// vol off — null wherever a stdev is undefined, never a fabricated number.
describe("logReturnStdev", () => {
  it("uses the n − 1 divisor and does not annualize: ±a returns ⇒ a·√2", () => {
    const a = Math.log(1.1);
    expect(logReturnStdev([100, 110, 100])).toBeCloseTo(a * Math.SQRT2, 14);
  });

  it("a flat series is zero vol, not null", () => {
    expect(logReturnStdev([100, 100, 100, 100])).toBe(0);
  });

  it.each([
    ["empty", []],
    ["one close", [100]],
    ["two closes (one return)", [100, 110]],
  ])("null below two returns: %s", (_label, closes) => {
    expect(logReturnStdev(closes)).toBeNull();
  });

  it("null for an all-negative series (finite log returns, but no defensible price)", () => {
    expect(logReturnStdev([-100, -110, -100])).toBeNull();
  });

  it.each([
    ["a zero close", [100, 0, 100]],
    ["a NaN close", [100, Number.NaN, 100, 110]],
    ["a +Infinity close", [100, 110, Number.POSITIVE_INFINITY]],
    ["a -Infinity close", [Number.NEGATIVE_INFINITY, 100, 110]],
  ])("null for %s", (_label, closes) => {
    expect(logReturnStdev(closes)).toBeNull();
  });
});
