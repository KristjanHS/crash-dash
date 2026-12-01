/** Euro-area specs: the ECB rate/stress/FX series (`euroRateSpecs`) and the yield curves and spreads (`euroCurveSpecs`). */

import type { Reading } from "../../src/domain-types.js";
import { fetchEcbSeries } from "../../src/ecb.js";
import { BUND_DESCRIPTOR, EPATH_DESCRIPTOR, EURC_DESCRIPTOR } from "../../src/family-descriptor-rows.js";
import { realFeeds } from "../../src/feed-ports.js";
import { BONOS, BUND, ECISS, EPATH, ESTR, EURC, EURGBP } from "../../src/registry-composite.js";
import { bonosSpreadReadingSeries, curveReadingSeries, ratioSpreadReadingSeries } from "../../src/scorers-composite.js";
import { derivedReadingSeries, indicatorReadingSeries } from "../../src/scorers-core.js";
import { returnOrMaSpreadReadingSeries } from "../../src/scorers-price.js";
import { backfillCutoffFor, backfillSinceDate, curveFeedSince, specCutoff } from "../restate-policy.js";
import { standardSpecs, trim, type BackfillDeps, type Spec, type SpecContext } from "./spec-context.js";

// Explicit-start feeds resolve through `backfillSinceDate` — never a locally re-derived window.
/** Production feeds: the ECB data portal and the keyless sovereign-quote daily bars. */
export const euroFeeds: Pick<BackfillDeps, "fetchEcb" | "fetchSovereignDaily"> = {
  fetchEcb: (series, opts) => fetchEcbSeries(series, opts),
  fetchSovereignDaily: (symbol, from, to) => realFeeds.fetchSovereignBars(symbol, from, to),
};

export function euroRateSpecs({ deps, cutoff, now, cutsFor }: SpecContext): Spec[] {
  const estrSince = backfillSinceDate(ESTR.id, now);
  const ecissSince = backfillSinceDate(ECISS.id, now);
  const eurgbpSince = backfillSinceDate(EURGBP.id, now);
  return standardSpecs([
    // ESTR (ECB overnight rate) — the SAME `derivedReadingSeries` the cron's `scoreDerived` folds; ⛔ never
    // `indicatorReadingSeries` (`thresholds: {}` ⇒ GREEN forever). Untrimmed: the central trim caps it.
    {
      id: ESTR.id,
      build: async (): Promise<Reading[]> =>
        derivedReadingSeries(ESTR, await deps.fetchEcb("ESTR", { startPeriod: estrSince })),
    },
    // ECISS — same ecb.ts feed + indicatorReadingSeries as the cron.
    {
      id: ECISS.id,
      build: async (): Promise<Reading[]> =>
        indicatorReadingSeries(
          ECISS,
          trim(await deps.fetchEcb("ECISS", { startPeriod: ecissSince }), backfillCutoffFor(ECISS.id, cutoff, now)),
          cutsFor(ECISS),
        ),
    },
    // EURGBP — same ecb.ts feed + returnOrMaSpreadReadingSeries as the cron.
    {
      id: EURGBP.id,
      build: async (): Promise<Reading[]> =>
        returnOrMaSpreadReadingSeries(
          EURGBP,
          trim(await deps.fetchEcb("EURGBP", { startPeriod: eurgbpSince }), backfillCutoffFor(EURGBP.id, cutoff, now)),
        ),
    },
  ]);
}

export function euroCurveSpecs({ deps, now, sovereign }: SpecContext): Spec[] {
  const euCurveSince = backfillSinceDate(EURC.id, now);
  const epathSince = backfillSinceDate(EPATH.id, now);
  const bundFeedFloor = curveFeedSince("BUND", now); // led in by `bundLegHead`, so leg (c) scores the first stored row
  const bonosFeedSince = specCutoff(BONOS.id, backfillSinceDate(BONOS.id, now), now);
  return standardSpecs([
    {
      id: EURC.id,
      build: async (): Promise<Reading[]> =>
        ratioSpreadReadingSeries(
          EURC,
          EURC_DESCRIPTOR,
          await deps.fetchEcb("SR_10Y", { startPeriod: euCurveSince }),
          await deps.fetchEcb("SR_3M", { startPeriod: euCurveSince }),
        ),
    },
    // EPATH (SR_1Y − ESTR, meaned) — the SAME ratioSpreadReadingSeries the cron folds (EURC template).
    {
      id: EPATH.id,
      build: async (): Promise<Reading[]> =>
        ratioSpreadReadingSeries(
          EPATH,
          EPATH_DESCRIPTOR,
          await deps.fetchEcb("SR_1Y", { startPeriod: epathSince }),
          await deps.fetchEcb("ESTR", { startPeriod: epathSince }),
        ),
    },
    // BUND (Bund 10y−2y) — the live `curveReadingSeries` off the shared sovereign-quote pulls.
    {
      id: BUND.id,
      build: async (): Promise<Reading[]> =>
        curveReadingSeries(
          BUND,
          BUND_DESCRIPTOR,
          // Slice at the FEED floor, never the shared `cutoff`; readings trim centrally.
          await sovereign("DE10Y-DE", bundFeedFloor),
          await sovereign("DE2Y-DE", bundFeedFloor),
        ),
    },
    // BONOS (ES−DE 10y, bp) — off the shared sovereign-quote pulls.
    {
      id: BONOS.id,
      build: async (): Promise<Reading[]> =>
        bonosSpreadReadingSeries(BONOS, await sovereign("ES10Y-ES", bonosFeedSince), await sovereign("DE10Y-DE", bonosFeedSince)),
    },
  ]);
}
