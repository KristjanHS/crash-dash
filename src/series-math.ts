/**
 * Series math leaf — bounds-checked index access and the daily log-return stdev for the pure core.
 *
 * ZERO imports: the sink of the scorers-* / domain-* stack, below `domain-types.ts`.
 *
 * Why: a bad index throws, so `degrade()` drops the
 * feed with a recorded event instead of `xs[i]!` letting `undefined` → NaN score a silent GREEN.
 */

/**
 * `xs[i]`, or a `RangeError` naming the index and length when `i` is not an integer in
 * `[0, xs.length)`. `ArrayLike` so typed arrays (`Float64Array` prefix sums) pass too.
 */
export function at<T>(xs: ArrayLike<T>, i: number): T {
  if (!Number.isInteger(i) || i < 0 || i >= xs.length) {
    throw new RangeError(`index ${i} out of range [0, ${xs.length})`);
  }
  return xs[i] as T;
}

/**
 * Sample stdev (n − 1 divisor) of the daily log returns implied by `closes` — NOT annualized; a
 * caller that wants an annual figure scales by √(trading days) itself (`r5.ts`).
 *
 * Returns null when the input cannot support a stdev: fewer than two returns, or any non-finite /
 * non-positive close (a log return is undefined there, and dropping such a point would splice two
 * non-adjacent dates into one bogus return).
 */
export function logReturnStdev(closes: number[]): number | null {
  if (closes.length < 3) return null; // need ≥2 returns for a sample stdev
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1] as number;
    const curr = closes[i] as number;
    if (!(prev > 0) || !(curr > 0) || !Number.isFinite(prev) || !Number.isFinite(curr)) return null;
    returns.push(Math.log(curr / prev));
  }
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance =
    returns.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / (returns.length - 1);
  if (!Number.isFinite(variance) || variance < 0) return null;
  return Math.sqrt(variance);
}
