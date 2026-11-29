// Pure seam (frontend.md): the Zone-C card's value-slot text, DOM-free so it is unit-testable
// without importing app.js (module-level DOM side effects). `renderCard` (app.js) calls it.
import { esc, formatValue } from "./chart-primitives.js";
import { windowReturnPct } from "./format.js";

/** Value-slot copy for a row /api/status served `redacted: true` (its level withheld under the
 *  data licence, its `state` still the real scored one). */
export const REDACTED_VALUE_TEXT = "withheld";
/** Smaller-type modifier: the redacted word plus its reason must stay on the 22px value line (height parity). */
export const REDACTED_VALUE_CLASS = "card-value-redacted";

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

/** The value slot's PRE-ESCAPED markup (`cardMarkup` interpolates it raw): a redacted row reads the
 *  small-type word plus a "(licence)" qualifier on the inline `.card-delta` chip; every other row is the escaped text. */
export function cardValueHtml(meta, reading) {
  if (!reading?.redacted) return esc(cardValueText(meta, reading));
  const tip = "level withheld under the data licence; the state is still the real score";
  return `<span class="${REDACTED_VALUE_CLASS}">${esc(REDACTED_VALUE_TEXT)}</span><span class="card-delta" title="${esc(tip)}">(licence)</span>`;
}
