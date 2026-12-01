/** The sovereign-quote cards' feed rows: BUND (curve) and BONOS (spread) off the shared quote-grafted legs. */

import { BUND, BONOS } from "./registry-composite.js";
import { scoreCurve, scoreBonosSpread, curveReadingSeries, bonosSpreadReadingSeries } from "./scorers-composite.js";
import { alignByDates } from "./scorers-core.js";
import { estimateDatesOf } from "./estimated.js";
import { BUND_DESCRIPTOR } from "./family-descriptor-rows.js";
import type { FeedFamily } from "./global-feed.js";

export const sovereignFeeds: FeedFamily = ({ ctx, feedSeries }) => {
  // Quote-grafted sovereign-quote legs (one thunk per symbol per run, `sovereignLeg`): EOD, a card's head is stored `estimated`.
  const de10yP = ctx.graft.sovereignLeg("DE10Y-DE");
  const de2yP = ctx.graft.sovereignLeg("DE2Y-DE");
  const es10yP = ctx.graft.sovereignLeg("ES10Y-ES");
  return [
    // Rung 3: BUND (sovereign-quote Bund curve 10y−2y) — Rates family Bund leg, the policy-PATH sibling of EURC's
    // policy-LEVEL 10y−3m, off the shared `de10yP` + `de2yP`. Bespoke `scoreCurve`, knobs on BUND_DESCRIPTOR.
    {
      row: {
        id: "BUND",
        target: "global",
        degradeMsg: "[BUND] Bund 10Y/2Y yields unavailable - Rates family Bund leg non-live this run",
        fetch: async () => {
          const [de10y, de2y] = await Promise.all([de10yP(), de2yP()]);
          const dates = alignByDates([de10y, de2y]).dates;
          ctx.recordFeedDates("BUND", dates);
          ctx.markEstimateSourced("BUND", estimateDatesOf(de10y, de2y));
          // BUND persists both sovereign-quote legs; CMP_BUND_DE10Y is the sovereign-quote German vintage (BONOS's leg).
          return feedSeries("BUND", scoreCurve(BUND, BUND_DESCRIPTOR, de10y, de2y), () => curveReadingSeries(BUND, BUND_DESCRIPTOR, de10y, de2y), { DE10Y: de10y, DE2Y: de2y });
        },
      },
      after: "DISP",
    },
    // BONOS (Spanish−German 10y sovereign spread, bp) — off `es10yP` + the shared `de10yP`.
    {
      row: {
        id: "BONOS",
        target: "global",
        degradeMsg: "[BONOS] Bonos/Bund 10Y yields unavailable - Bonos−Bund sovereign-spread card non-live this run",
        fetch: async () => {
          const [es10y, de10y] = await Promise.all([es10yP(), de10yP()]);
          const dates = alignByDates([es10y, de10y]).dates;
          ctx.recordFeedDates("BONOS", dates);
          ctx.markEstimateSourced("BONOS", estimateDatesOf(es10y, de10y));
          return feedSeries("BONOS", scoreBonosSpread(BONOS, es10y, de10y), () => bonosSpreadReadingSeries(BONOS, es10y, de10y), {
            ES10Y: es10y,
          });
        },
      },
      after: "ECISS",
    },
  ];
};
