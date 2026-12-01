/**
 * Feed index: the family feed rows `scoreGlobalFeeds` (run-cycle-feeds.ts) appends after its inline table rows —
 * list order in the fetch table; a seated row (`{ row, after }`, roster-seat.ts) takes that place in the persisted global spread.
 */

import type { FeedFamily } from "./global-feed.js";
import { sovereignFeeds } from "./feeds-sovereign.js";

export const FEED_FAMILIES: readonly FeedFamily[] = [sovereignFeeds];
