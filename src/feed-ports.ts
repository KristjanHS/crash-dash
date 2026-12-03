/** The run cycle's feed IO as injectable ports (`RunCycleOptions.feeds`); the defaults delegate lazily to each
 *  module namespace, so a `vi.spyOn(<namespace>, fn)` still intercepts. Every feed fetch reaches its source only through
 *  this file: consumers take the port off `feedsOf(ctx)`, or off `realFeeds` (resolved per call) where no ctx exists.
 *  The provider-served ports and their bindings are feed-providers.ts's; binding one there reaches every consumer. */

import * as ebp from "./ebp.js";
import * as ecb from "./ecb.js";
import { fetchVolIndexCloses, providerFeeds, type ProviderPorts } from "./feed-providers.js";
import * as fred from "./fred.js";
import * as gsw from "./gsw.js";
import * as prices from "./prices.js";
import * as quoteGraft from "./quote-graft.js";
import * as treasury from "./treasury.js";
import * as vixTerm from "./vix_term.js";

export interface FeedPorts extends ProviderPorts {
  fetchDailyCloses: typeof prices.fetchDailyCloses;
  drainProviderFallbacks: typeof prices.drainProviderFallbacks;
  fetchSeries: typeof fred.fetchSeries;
  fredOutage: typeof fred.fredOutage;
  drainKeyedFallbacks: typeof fred.drainKeyedFallbacks;
  startFredMemo: typeof fred.startFredMemo;
  fetchEbp: typeof ebp.fetchEbp;
  graftQuoteLevel: typeof quoteGraft.graftQuoteLevel;
  fetchVixSeries: typeof vixTerm.fetchVixSeries;
  fetchEcbSeries: typeof ecb.fetchEcbSeries;
  fetchNtfsSeries: typeof gsw.fetchNtfsSeries;
  fetchTreasuryColumn: typeof treasury.fetchTreasuryColumn;
}

export const realFeeds: FeedPorts = {
  fetchDailyCloses: (...a) => prices.fetchDailyCloses(...a),
  drainProviderFallbacks: () => prices.drainProviderFallbacks(),
  fetchSeries: (series, opts) => fred.fetchSeries(series, { ...opts, fetchVolIndexCloses: opts.fetchVolIndexCloses ?? fetchVolIndexCloses }),
  fredOutage: () => fred.fredOutage(),
  drainKeyedFallbacks: () => fred.drainKeyedFallbacks(),
  startFredMemo: (...a) => fred.startFredMemo(...a),
  fetchEbp: () => ebp.fetchEbp(),
  graftQuoteLevel: (...a) => quoteGraft.graftQuoteLevel(...a),
  fetchVixSeries: (...a) => vixTerm.fetchVixSeries(...a),
  fetchEcbSeries: (...a) => ecb.fetchEcbSeries(...a),
  fetchNtfsSeries: (...a) => gsw.fetchNtfsSeries(...a),
  fetchTreasuryColumn: (...a) => treasury.fetchTreasuryColumn(...a),
  ...providerFeeds,
};

export const resolveFeeds = (over: Partial<FeedPorts> = {}): FeedPorts => ({ ...realFeeds, ...over });

/** An optional-`feeds` ctx's ports (`DbFirstCtx`, `ConfirmerCtx`); `realFeeds` when built without them. `RunBase` reads `ctx.feeds`. */
export const feedsOf = (ctx: { readonly feeds?: FeedPorts } | undefined): FeedPorts => ctx?.feeds ?? realFeeds;
