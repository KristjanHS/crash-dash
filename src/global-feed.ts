/** A GLOBAL/CONTEXT feed-table row and the per-run kit a feed family's rows close over (run-cycle-feeds.ts runs the table). */

import type { ConfirmerCtx } from "./confirmers.js";
import type { Observation, Reading } from "./domain-types.js";
import type { RosterEntry } from "./roster-seat.js";
import type { RunCtx } from "./run-cycle-ctx.js";

export type GlobalFeed = {
  id: string;
  /** which readings array this feed's result spreads into: `main` after the price readings, `global` in the persisted global spread. */
  target: "global" | "main";
  degradeMsg: string;
  /** fetch + score body, run inside `degrade(degradeMsg, new Map(), …)` — throws here degrade to an empty map. */
  fetch: () => Promise<Map<string, Reading[]>>;
};

/** The closure every table row shares: the run, its calib, the clocks and the per-id series builder. */
export type FeedKit = {
  ctx: RunCtx;
  calib: ConfirmerCtx["calib"];
  runNow: Date;
  priceClock: () => number;
  /** Per-id series: parent `withNewest(twin, scalar)` (scalar evaluated first), then its CMP_ ids in COMPOSITE_COMPONENTS
   *  order. `bySymbol` = EVERY fetched leg: a leg's `estimated` obs marks the parent and its CMP_ row estimate-sourced. */
  feedSeries: (id: string, newest: Reading | null, twin: () => readonly Reading[], bySymbol?: Record<string, Observation[]>) => Map<string, Reading[]>;
};

/** A family's rows off the kit. The table appends them after the inline rows in list order; a seat (`{ row, after }`,
 *  roster-seat.ts) places the row in the persisted global spread, an unseated row goes after the spread's last. */
export type FeedFamily = (kit: FeedKit) => readonly RosterEntry<GlobalFeed>[];
