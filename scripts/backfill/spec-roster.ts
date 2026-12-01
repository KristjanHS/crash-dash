/** Spec index: the family spec lists `specs()` (scripts/backfill.ts) joins — list order, or a seat (`{ row, after }`, roster-seat.ts). */

import type { SpecFamily } from "./spec-context.js";
import { euroCurveSpecs, euroRateSpecs } from "./specs-euro.js";
import { fredConfirmerSpecs, fredCoreSpecs } from "./specs-fred.js";
import { globalSpecs } from "./specs-global.js";
import { priceSpecs } from "./specs-price.js";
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
