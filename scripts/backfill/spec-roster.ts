/** Spec index: the family spec lists `specs()` (scripts/backfill.ts) joins — list order, or a seat (`{ row, after }`, roster-seat.ts) — and their live feeds. */

import type { BackfillDeps, SpecFamily } from "./spec-context.js";
import { euroCurveSpecs, euroFeeds, euroRateSpecs } from "./specs-euro.js";
import { fredConfirmerSpecs, fredCoreSpecs, fredFeeds } from "./specs-fred.js";
import { globalSpecs } from "./specs-global.js";
import { priceFeeds, priceSpecs } from "./specs-price.js";
import { volSpecs } from "./specs-vol.js";

export const SPEC_FAMILIES: readonly SpecFamily[] = [
  fredCoreSpecs,
  priceSpecs,
  volSpecs,
  euroRateSpecs,
  fredConfirmerSpecs,
  euroCurveSpecs,
  globalSpecs,
];

/** `liveDeps`: each family's production feeds, one object. */
export const LIVE_FEEDS: BackfillDeps = { ...fredFeeds, ...priceFeeds, ...euroFeeds };
