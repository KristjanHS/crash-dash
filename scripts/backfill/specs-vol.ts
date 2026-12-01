/** VIX term-structure specs (VT, VTP, VXNT); the raw legs seed in `backfillBottom`. */

import type { Reading } from "../../src/domain-types.js";
import { VT_DESCRIPTOR, VXNT_DESCRIPTOR, VXNT_K_WINDOW } from "../../src/family-descriptor-rows.js";
import { VT, VTP, VXNCLS, VXNT } from "../../src/registry-composite.js";
import { ratioSpreadMinLen, ratioSpreadReadingSeries, vixTermPersistenceReadingSeries, vxnTermReadingSeries } from "../../src/scorers-composite.js";
import { VIX3M_SYMBOL, VIX_SYMBOL } from "../../src/vix_term.js";
import { standardSpecs, type Spec, type SpecContext } from "./spec-context.js";

/** VXNT warmup: the k window + the ratio scorer's floor, in calendar days (+30 margin) — derived, so a k-window retune moves it; SCORED_WARMUP_DAYS covers today's need by slack only, tied to neither. */
export const VXNT_WARMUP_DAYS = Math.ceil(((VXNT_K_WINDOW + ratioSpreadMinLen(VXNT_DESCRIPTOR)) * 365) / 252) + 30;

export function volSpecs({ fredObs }: SpecContext): Spec[] {
  return standardSpecs([
    // VT VIX÷VIX3M — ids from `vix_term.ts`'s `VIX_SYMBOL`/`VIX3M_SYMBOL`, never literals; raw legs seed in `backfillBottom`.
    {
      id: VT.id,
      build: async (win): Promise<Reading[]> =>
        ratioSpreadReadingSeries(VT, VT_DESCRIPTOR, await fredObs(VT.id, VIX_SYMBOL, win), await fredObs(VT.id, VIX3M_SYMBOL, win)),
    },
    // VTP backwardation streak — `vixTermPersistenceReadingSeries`; warmup must exceed VT_STREAK_RED or a
    // `since` plan truncates the running count.
    {
      id: VTP.id,
      build: async (win): Promise<Reading[]> =>
        vixTermPersistenceReadingSeries(VTP, await fredObs(VTP.id, VIX_SYMBOL, win), await fredObs(VTP.id, VIX3M_SYMBOL, win)),
    },
    // VXNT VXNCLS ÷ (VXVCLS × k) — same leg ids as VT plus VXNCLS; deeper warmup for the k window.
    {
      id: VXNT.id,
      build: async (win): Promise<Reading[]> =>
        vxnTermReadingSeries(
          VXNT,
          await fredObs(VXNT.id, VXNCLS.series, win, VXNT_WARMUP_DAYS),
          await fredObs(VXNT.id, VIX_SYMBOL, win, VXNT_WARMUP_DAYS),
          await fredObs(VXNT.id, VIX3M_SYMBOL, win, VXNT_WARMUP_DAYS),
        ),
    },
  ]);
}
