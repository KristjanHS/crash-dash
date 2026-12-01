/**
 * Roster index: the family rosters `ALL_INDICATORS` (registry.ts) joins after its board rows, and the family
 * composite memberships registry-composite.ts merges — list order, or a seat (`{ row, after }`, roster-seat.ts).
 */

import { type Indicator } from "./domain-types.js";
import { type RosterEntry } from "./roster-seat.js";
import type { CompositeMembership } from "./registry-composite.js";
import { FRED_COMPOSITE_MEMBERSHIP } from "./registry-fred.js";
import { SLOW_INDICATORS, PENSION_INDICATORS, BOTTOM_INDICATORS } from "./registry-price.js";

export const ROSTER_FAMILIES: readonly (readonly RosterEntry<Indicator>[])[] = [
  SLOW_INDICATORS,
  PENSION_INDICATORS,
  BOTTOM_INDICATORS,
];

export const COMPOSITE_MEMBERSHIPS: readonly CompositeMembership[] = [FRED_COMPOSITE_MEMBERSHIP];
