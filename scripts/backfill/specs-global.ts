/** Cross-market price specs: FX haven, global trend/breadth, dispersion and the HCX/FDX baskets. */

import type { Observation, Reading } from "../../src/domain-types.js";
import { GB_SYMBOLS, HCX_SYMBOLS } from "../../src/family-descriptor-rows.js";
import { DISP, FDX, FXH, GB, GT, HCX, HCX_FETCH_OPTS } from "../../src/registry-composite.js";
import { dispersionReadingSeries, fxHavenReadingSeries, globalBreadthReadingSeries } from "../../src/scorers-composite.js";
import { breadthReadingSeries, globalTrendReadingSeries, hcxBasketSeries, ratioVsMaReadingSeries } from "../../src/scorers-price.js";
import { standardSpecs, type Spec, type SpecContext } from "./spec-context.js";

export function globalSpecs({ deps, price }: SpecContext): Spec[] {
  // HCX ONLY: plan-independent closes (`HCX_FETCH_OPTS`) — its basket index anchors at the feed's left edge on every plan.
  const hcxPrice = (symbol: string): Promise<Observation[]> => deps.fetchPrices(symbol, HCX_FETCH_OPTS);
  return standardSpecs([
    // FXH — worst-of-3 FX haven via `fxHavenReadingSeries`, same pairs as the live scoreFxHaven.
    {
      id: FXH.id,
      build: async (win): Promise<Reading[]> =>
        fxHavenReadingSeries(
          FXH,
          await price("EURUSD=X", win),
          await price("CHF=X", win),
          await price("JPY=X", win),
        ),
    },
    // GT global trend (ACWI MA200 spread) — price-fed like F4/F5 via the memoized price() helper.
    { id: GT.id, build: async (win): Promise<Reading[]> => globalTrendReadingSeries(GT, await price("ACWI", win)) },
    // GB global breadth over GB_SYMBOLS; short-history legs self-drop.
    {
      id: GB.id,
      build: async (win): Promise<Reading[]> => {
        const bySymbol: Record<string, Observation[]> = {};
        for (const s of GB_SYMBOLS) bySymbol[s] = await price(s, win);
        return globalBreadthReadingSeries(GB, bySymbol);
      },
    },
    // DISP — SPY/FEZ/EEM via `dispersionReadingSeries`, same symbols as the live scoreDispersion.
    {
      id: DISP.id,
      build: async (win): Promise<Reading[]> =>
        dispersionReadingSeries(DISP, await price("SPY", win), await price("FEZ", win), await price("EEM", win)),
    },
    // HCX — equal-weight basket of HCX_SYMBOLS ÷ SPY via `hcxPrice` (ignores `win`).
    {
      id: HCX.id,
      build: async (): Promise<Reading[]> => {
        const bySymbol: Record<string, Observation[]> = {};
        for (const sym of HCX_SYMBOLS) bySymbol[sym] = await hcxPrice(sym);
        return breadthReadingSeries(HCX, hcxBasketSeries(bySymbol), await hcxPrice("SPY"));
      },
    },
    // FDX TSM/SMH — the live `ratioVsMaReadingSeries`.
    {
      id: FDX.id,
      build: async (win): Promise<Reading[]> =>
        ratioVsMaReadingSeries(FDX, await price("TSM", win), await price("SMH", win)),
    },
  ]);
}
