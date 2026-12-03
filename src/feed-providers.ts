/** The feed ports a data provider serves, and their bindings; `realFeeds` (feed-ports.ts) spreads `providerFeeds` in.
 *  A `noFreeSource()` binding is an open slot: it throws `NoFreeSourceError` and the caller degrades. */

import type { Env } from "./config.js";
import type { Observation } from "./domain-types.js";
import type { FetchLike } from "./fetch-budget.js";
import type { VolIndexFetch } from "./fred.js";
import { noFreeSource } from "./no-free-source.js";
import type { Bar, PriceDeps } from "./price-cache.js";

// Source ports read inside a real binding (`fetchSeries`, `fetchOfficialLeg`) — never by the run cycle directly, so
// they are not port members (an injected run fakes the outer port instead).
/** Whole daily-close history of a volatility index (the vol-index-only ids of `fred.fetchSeries`). */
export const fetchVolIndexCloses: VolIndexFetch = async () => noFreeSource("vol-index closes");
/** End-of-day closes of an index instrument. */
const fetchIndexEod = async (_q: { instrumentId: string; label: string; range?: "M1" | "Y1" | "Y5"; startDate: string }): Promise<Observation[]> =>
  noFreeSource("index EOD");

export interface ProviderPorts {
  /** Daily bars for a sovereign-yield symbol. */
  fetchSovereignBars: (
    symbol: string,
    from: string,
    to: string,
    interval?: "1D" | "30M",
    deps?: { fetchImpl?: FetchLike; now?: () => number; sleep?: (ms: number) => Promise<unknown> },
  ) => Promise<Observation[]>;
  /** Official 10y yield leg history. */
  fetchOfficialLeg: (
    leg: "FR10Y" | "DE10Y" | "IT10Y",
    since: string,
    opts: { now: Date; env: Env; fetchIndexEod?: typeof fetchIndexEod },
  ) => Promise<{ source: string; obs: Observation[] }>;
  /** Latest DRAM spot session average for an item. */
  fetchDramSpot: (item: string) => Promise<Observation[]>;
  /** Live quote for a sovereign-yield symbol. */
  fetchSovereignQuote: (symbol: string, now: Date, deps?: { fetchImpl?: FetchLike }) => Promise<Observation | undefined>;
  /** Monthly Shiller-CAPE history (F7, ECY's valuation leg). */
  fetchCape: () => Promise<Observation[]>;
  /** Hourly bars for a ticker. */
  fetchHourlyBars: (symbol: string, range?: string, deps?: Pick<PriceDeps, "fetchImpl">) => Promise<{ bars: Bar[]; divDates: Set<string> }>;
}

export const providerFeeds: ProviderPorts = {
  fetchSovereignBars: async () => noFreeSource("sovereign bars"),
  fetchOfficialLeg: async () => noFreeSource("official leg"),
  fetchDramSpot: async () => noFreeSource("DRAM spot"),
  fetchSovereignQuote: async () => noFreeSource("sovereign quote"),
  fetchCape: async () => noFreeSource("CAPE"),
  fetchHourlyBars: async () => noFreeSource("hourly bars"),
};
