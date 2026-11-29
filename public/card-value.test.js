// card-value.js — the Zone-C card's value-slot text (renderCard, app.js). Plain .js: vitest collects, tsc skips.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { REDACTED_VALUE_CLASS, cardValueHtml, cardValueText } from "./card-value.js";

const F1 = { id: "F1", unit: "%", family: "credit" };
const ETF = { id: "SPY", unit: "$", family: "pension-drawdown" };

describe("cardValueText", () => {
  it("a redacted row reads 'withheld', not the missing-reading dash", () => {
    expect(cardValueText(F1, { value: null, delta20: null, state: "AMBER", redacted: true })).toBe("withheld");
  });

  it("a redacted ETFs-card row reads the same, not the window-return dash", () => {
    expect(cardValueText(ETF, { value: null, delta20: null, return20d: null, state: "GREEN", redacted: true })).toBe("withheld");
  });

  it("a non-redacted null value keeps the missing-reading dash", () => {
    expect(cardValueText(F1, { value: null, delta20: null, state: "GREEN" })).toBe("-");
    expect(cardValueText(ETF, { value: null, return20d: null, state: "GREEN" })).toBe("-");
  });

  it("a live value formats as before", () => {
    expect(cardValueText(F1, { value: 3.456, delta20: 0.1, state: "GREEN" })).toBe("3.46%");
    expect(cardValueText(ETF, { value: 500, return20d: -0.0123, state: "GREEN" })).toBe("−1.2%");
  });
});

describe("cardValueHtml", () => {
  it("a redacted row wraps the word in the small-type class and carries its reason on the inline chip", () => {
    const html = cardValueHtml(F1, { value: null, delta20: null, state: "AMBER", redacted: true });
    expect(html).toMatch(new RegExp(`^<span class="${REDACTED_VALUE_CLASS}">withheld</span><span class="card-delta" title="[^"]+">\\(licence\\)</span>$`));
  });

  it("a non-redacted row is the plain text, unwrapped", () => {
    expect(cardValueHtml(F1, { value: 3.456, delta20: 0.1, state: "GREEN" })).toBe("3.46%");
  });
});

// renderCard must route its value slot through the seam AND keep the state dot on a redacted row: the dot's
// guard reads only `valueOnly`, never `redacted`. Source scan of app.js (it can't be imported — frontend.md).
describe("renderCard wiring (app.js)", () => {
  const SRC = readFileSync(fileURLToPath(new URL("./app.js", import.meta.url)), "utf8");
  const code = SRC.split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
  const body = code.slice(code.indexOf("function renderCard("), code.indexOf("return cardMarkup({", code.indexOf("function renderCard(")));

  it("the value slot is cardValueHtml(meta, reading), interpolated raw by cardMarkup", () => {
    expect(body).toMatch(/const valueHtml = cardValueHtml\(meta, reading\);/);
    expect(code).toContain('<div class="card-value">${spec.valueHtml}${delta}</div>');
  });

  it("the state dot is not suppressed for a redacted row", () => {
    const dotExpr = body.slice(body.indexOf("const dot ="), body.indexOf(": null;", body.indexOf("const dot =")));
    expect(dotExpr).toContain("reading && !reading.valueOnly");
    expect(dotExpr).not.toContain("redacted");
  });
});
