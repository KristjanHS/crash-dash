// Pure seam (frontend.md): the Zone-C card's value-slot text, DOM-free so it is unit-testable
// without importing app.js (module-level DOM side effects). `renderCard` (app.js) calls it.
import { formatValue } from "./chart-primitives.js";
import { windowReturnPct } from "./format.js";

/** Value-slot copy for a row /api/status served `redacted: true` (its level withheld under the
 *  data licence, its `state` still the real scored one). */
export const REDACTED_VALUE_TEXT = "withheld (licence)";

/**
 * The card's value-slot text. A `redacted` row reads REDACTED_VALUE_TEXT — its null `value` means
 * WITHHELD, not missing. Every other null (a missing reading, a null ETFs window return) keeps the
 * formatter's "-"; no reading at all reads "-". ETFs cards (`pension-drawdown`) paint the 20d
 * window return, never the level.
 */
export function cardValueText(meta, reading) {
  if (reading?.redacted) return REDACTED_VALUE_TEXT;
  if (meta.family === "pension-drawdown") return windowReturnPct(reading?.return20d ?? null);
  return reading ? formatValue(reading.value, meta.unit) : "-";
}
