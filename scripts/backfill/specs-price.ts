/** Price-fed equity and credit specs (F4 … F13), MOVE (R6) and copper/gold (CG). */

import { readEnv } from "../../src/config.js";
import type { Reading } from "../../src/domain-types.js";
import { CG } from "../../src/registry-composite.js";
import { fetchDailyCloses } from "../../src/prices.js";
import { R6 } from "../../src/registry-fred.js";
import { AT1, BREADTH_LOOKBACK_DAYS, EXSH_GATE, F13, F4, F5, F6, F8, INS_RS, JPT, KBE_RS, MU_RS, NVDA, SPCONC } from "../../src/registry-price.js";
import { CG_LEVEL_ANCHOR, cgLookbackDays, cgPoints, cgRows, moveReadingSeries } from "../../src/scorers-composite.js";
import {
  breadthReadingSeries,
  creditAppetiteReadingSeries,
  exshGateReadingSeries,
  globalTrendReadingSeries,
  memGateReadingSeries,
  nvdaGateReadingSeries,
  relStrengthBreakReadingSeries,
  semisReadingSeries,
} from "../../src/scorers-price.js";
import { standardSpecs, type BackfillDeps, type Spec, type SpecContext } from "./spec-context.js";

/** Production feed: the daily-close price feed. */
export const priceFeeds: Pick<BackfillDeps, "fetchPrices"> = {
  fetchPrices: (symbol, opts) => fetchDailyCloses(symbol, { ...opts, now: Date.now, env: readEnv() }),
};

export function priceSpecs({ deps, now, price }: SpecContext): Spec[] {
  return standardSpecs([
    // Price indicators — SMH+NVDA (semis), QQQ+QQQE (breadth), NVDA gate (CONTEXT).
    { id: F4.id, build: async (win): Promise<Reading[]> => semisReadingSeries(F4, await price("SMH", win), await price("NVDA", win)) },
    // `warmupDays` = the live deep depth: the shared 420 sits below `BREADTH_MIN_CLOSES`, so an incremental plan emits no ranked day.
    { id: F5.id, warmupDays: BREADTH_LOOKBACK_DAYS, build: async (win): Promise<Reading[]> => breadthReadingSeries(F5, await price("QQQ", win), await price("QQQE", win)) },
    // SPCONC SPY/RSP — same builder + symbols as the live scorer.
    { id: SPCONC.id, warmupDays: BREADTH_LOOKBACK_DAYS, build: async (win): Promise<Reading[]> => breadthReadingSeries(SPCONC, await price("SPY", win), await price("RSP", win)) },
    { id: NVDA.id, build: async (win): Promise<Reading[]> => nvdaGateReadingSeries(NVDA, await price("NVDA", win)) },
    // F6 semis rel-strength + F8 memory-cycle — same builders + symbols as the daily scorers.
    { id: F6.id, build: async (win): Promise<Reading[]> => relStrengthBreakReadingSeries(F6, await price("SMH", win), await price("SPY", win)) },
    // KBE_RS bank-equity rel-strength — same builder + symbols as its PRICE_SCORERS row.
    { id: KBE_RS.id, build: async (win): Promise<Reading[]> => relStrengthBreakReadingSeries(KBE_RS, await price("KBE", win), await price("SPY", win)) },
    // INS_RS European-insurer rel-strength — same builder + deep symbols as its PRICE_SCORERS row (EXH5.DE ÷ EXSA.DE).
    { id: INS_RS.id, build: async (win): Promise<Reading[]> => relStrengthBreakReadingSeries(INS_RS, await price("EXH5.DE", win), await price("EXSA.DE", win)) },
    // EXSH_GATE EU-Fin 3-check re-entry gate — same builder + deep symbols as its PRICE_SCORERS row (EXSH.DE ÷ EXSA.DE).
    { id: EXSH_GATE.id, build: async (win): Promise<Reading[]> => exshGateReadingSeries(EXSH_GATE, await price("EXSH.DE", win), await price("EXSA.DE", win)) },
    // AT1 bank sub-credit proxy — same builder + deep symbols as its PRICE_SCORERS row (XAT1.DE ÷ EXHA.DE).
    { id: AT1.id, build: async (win): Promise<Reading[]> => relStrengthBreakReadingSeries(AT1, await price("XAT1.DE", win), await price("EXHA.DE", win)) },
    // MU_RS Micron rel-strength — same builder + deep symbols as its PRICE_SCORERS row (MU ÷ SMH).
    { id: MU_RS.id, build: async (win): Promise<Reading[]> => relStrengthBreakReadingSeries(MU_RS, await price("MU", win), await price("SMH", win)) },
    // JPT Japan trend — same builder + symbol as its PRICE_SCORERS row (1306.T).
    { id: JPT.id, build: async (win): Promise<Reading[]> => globalTrendReadingSeries(JPT, await price("1306.T", win)) },
    { id: F8.id, build: async (win): Promise<Reading[]> => memGateReadingSeries(F8, await price("MU", win)) },
    // F13 HYG/LQD credit appetite — same builder + symbols as the live scoreCreditAppetite.
    { id: F13.id, build: async (win): Promise<Reading[]> => creditAppetiteReadingSeries(F13, await price("HYG", win), await price("LQD", win)) },
    // R6 MOVE — `moveReadingSeries`, never `indicatorReadingSeries`. Feeds `{ deep: true }` UNCONDITIONALLY:
    // a `since` plan falls short of `moveLegBase()` and scores nothing.
    {
      id: R6.id,
      build: async (): Promise<Reading[]> => moveReadingSeries(R6, await deps.fetchPrices("^MOVE", { deep: true })),
    },
    // CG copper/gold — the cron's `cgPoints`/`cgRows` over a deep fetch to `CG_LEVEL_ANCHOR`, which `baseFloor` keeps stored.
    {
      id: CG.id,
      baseFloor: CG_LEVEL_ANCHOR,
      build: async (): Promise<Reading[]> =>
        cgRows(
          CG,
          cgPoints(
            await deps.fetchPrices("HG=F", { deep: true, lookbackDays: cgLookbackDays(now) }),
            await deps.fetchPrices("GC=F", { deep: true, lookbackDays: cgLookbackDays(now) }),
          ),
        ),
    },
  ]);
}
