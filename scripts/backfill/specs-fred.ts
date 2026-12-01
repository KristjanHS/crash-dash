/** FRED-fed specs: the core registry rows, the oil/gas shocks and R7 (`fredCoreSpecs`); the credit/valuation confirmers (`fredConfirmerSpecs`). */

import { readEnv } from "../../src/config.js";
import { r7LegLoopDeep } from "../../src/confirmers.js";
import type { R7_LEG_IDS } from "../../src/confirmers.js";
import type { Reading } from "../../src/domain-types.js";
import { fetchEbp } from "../../src/ebp.js";
import { GEO_HYBRID_DESCRIPTOR_OF, OIL_LEVEL_LOOKBACK_DAYS, SMOOTHED_LEVEL_OF } from "../../src/family-descriptor-rows.js";
import { realFeeds } from "../../src/feed-ports.js";
import { fetchNtfsSeries } from "../../src/gsw.js";
import { HICP_SERIES, hicpDelta6m } from "../../src/hicp.js";
import { CQS, R7, T10Y3M_RAW, VXNCLS, VXSMH } from "../../src/registry-composite.js";
import { CCC, EBP, ECY, HICP, INDICATORS } from "../../src/registry-fred.js";
import { BRENT, G1, NG } from "../../src/registry-geo.js";
import { bullSteepenerReadingSeries, creditBridgeReadingSeries, ecyRows } from "../../src/scorers-composite.js";
import { indicatorReadingSeries, oilReadingSeries, smoothedLevelReadingSeries } from "../../src/scorers-core.js";
import { deepArmSince } from "../../src/series-db-first.js";
import { sigmaWarmupDays, standardSpecs, type BackfillDeps, type Spec, type SpecContext, type Win } from "./spec-context.js";

/** Production feeds: keyless FRED, the EBP confirmer, the CAPE history and the GSW NTFS composite. */
export const fredFeeds: Pick<BackfillDeps, "fetchFred" | "fetchEbp" | "fetchCape" | "fetchNtfs"> = {
  fetchFred: (series, opts) => realFeeds.fetchSeries(series, { ...opts, now: new Date(), env: readEnv() }),
  fetchEbp,
  fetchCape: () => realFeeds.fetchCape(),
  fetchNtfs: () => fetchNtfsSeries(new Date(), readEnv()),
};

export function fredCoreSpecs({ deps, now, cutsFor, fred, fredObs, indObs, shortLegFor }: SpecContext): Spec[] {
  return standardSpecs([
    // FRED core (F1,F2,R1–R5) — geo-hybrid and smoothed-level ids excluded, re-added below with their own builders.
    ...INDICATORS.filter((ind) => !GEO_HYBRID_DESCRIPTOR_OF[ind.id] && !SMOOTHED_LEVEL_OF[ind.id]).map((ind) => ({
      id: ind.id,
      build: fred(ind),
      ...(sigmaWarmupDays(ind) !== undefined && { warmupDays: sigmaWarmupDays(ind) }),
    })),
    // Smoothed-level ids (R8): `smoothedLevelReadingSeries`, never the generic `fred(ind)` builder.
    ...INDICATORS.filter((ind) => SMOOTHED_LEVEL_OF[ind.id]).map((ind) => ({
      id: ind.id,
      build: async (win: Win): Promise<Reading[]> =>
        smoothedLevelReadingSeries(ind, await indObs(ind, win), SMOOTHED_LEVEL_OF[ind.id]!.window, await shortLegFor(ind), SMOOTHED_LEVEL_OF[ind.id]!.redWindow),
    })),
    // Geo-hybrid ids (OVX): `oilReadingSeries` via `indObs` (FEED_OF dispatch), never bare `fredObs`.
    ...INDICATORS.filter((ind) => GEO_HYBRID_DESCRIPTOR_OF[ind.id]).map((ind) => ({
      id: ind.id,
      build: async (win: Win): Promise<Reading[]> => oilReadingSeries(ind, await indObs(ind, win)),
    })),
    // EBP confirmer (monthly, naturally deep; its own keyless feed).
    {
      id: EBP.id,
      build: async (): Promise<Reading[]> =>
        indicatorReadingSeries(EBP, await deps.fetchEbp(), cutsFor(EBP)),
    },
    // HICP Δ6m (monthly) — the cron's full-history `hicpDelta6m` + generic fold; default depth via the central trim.
    {
      id: HICP.id,
      build: async (): Promise<Reading[]> =>
        indicatorReadingSeries(HICP, hicpDelta6m(await deps.fetchFred(HICP_SERIES, { fullHistory: true })), cutsFor(HICP)),
    },
    // G1 oil shock — `oilReadingSeries`; `warmupDays` covers the trailing-peak gate (a shorter warmup degrades it).
    {
      id: G1.id,
      warmupDays: OIL_LEVEL_LOOKBACK_DAYS,
      build: async (win): Promise<Reading[]> => oilReadingSeries(G1, await fredObs(G1.id, G1.series, win, OIL_LEVEL_LOOKBACK_DAYS)),
    },
    // BRENT — the SAME merged `oilReadingSeries` the live scoreOil folds.
    {
      id: BRENT.id,
      warmupDays: OIL_LEVEL_LOOKBACK_DAYS,
      build: async (win): Promise<Reading[]> => oilReadingSeries(BRENT, await fredObs(BRENT.id, BRENT.series, win, OIL_LEVEL_LOOKBACK_DAYS)),
    },
    // NG Henry Hub (DHHNGSP) — `oilReadingSeries` + `warmupDays`, like G1/BRENT.
    {
      id: NG.id,
      warmupDays: OIL_LEVEL_LOOKBACK_DAYS,
      build: async (win): Promise<Reading[]> => oilReadingSeries(NG, await fredObs(NG.id, NG.series, win, OIL_LEVEL_LOOKBACK_DAYS)),
    },
    // R7 — WINDOW-IGNORING, seed↔cron parity: each leg takes the cron's own bound (`r7LegLoopDeep`/`deepArmSince`), never `win`.
    {
      id: R7.id,
      build: async (): Promise<Reading[]> => {
        const leg = (id: (typeof R7_LEG_IDS)[number], series: string) =>
          deps.fetchFred(series, r7LegLoopDeep(id) ? { fullHistory: true } : { since: deepArmSince(now) });
        return bullSteepenerReadingSeries(R7, await leg("R1", "T10Y3M"), await leg("R3", "DGS2"), await leg("R2", "DGS10"));
      },
    },
  ]);
}

export function fredConfirmerSpecs({ deps, fred, fredObs }: SpecContext): Spec[] {
  return standardSpecs([
    // CQS Baa−Aaa bridge — `creditBridgeReadingSeries` over BAA10Y + AAA10Y + EBP (unwindowed).
    {
      id: CQS.id,
      build: async (win: Win): Promise<Reading[]> =>
        creditBridgeReadingSeries(
          CQS,
          await fredObs(CQS.id, CQS.series, win),
          await fredObs(CQS.id, "AAA10Y", win),
          await deps.fetchEbp(),
        ),
    },
    // ECY — FULL plan-independent feeds (history-anchored rank); the DFII10 second fetch is pinned at 2
    // by backfill.jobs.test.ts.
    {
      id: ECY.id,
      build: async () => ecyRows(ECY, await deps.fetchCape(), await deps.fetchFred("DFII10", { fullHistory: true })),
    },
    { id: CCC.id, build: fred(CCC) },
    { id: VXNCLS.id, build: fred(VXNCLS) },
    { id: T10Y3M_RAW.id, build: fred(T10Y3M_RAW) },
    { id: VXSMH.id, build: fred(VXSMH) },
  ]);
}
