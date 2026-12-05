/**
 * Pure orchestration (`backfillAll`/`liveDeps`) for the `indicators` job; the CLI is `scripts/backfill/run.ts`.
 * Dev: `npm run backfill`. Prod: `npm run backfill:raw -- <job> --env=prod` — never plain `backfill` (boots a dev stack).
 */
import { fetchNtfsSeries } from "../src/gsw.js";
import { BOTTOM_INDICATORS, DOWNSIDE_DETECTORS, RS_LEGS, PENSION_INDICATORS } from "../src/registry-price.js";
import { COMPOSITE_COMPONENTS, componentBackfillSeries } from "../src/registry-composite.js";
import { downsideBreakReadingSeries, relStrengthBreakReadingSeries } from "../src/scorers-price.js";
import type { Observation, Reading } from "../src/domain-types.js";
import { realFeeds } from "../src/feed-ports.js";
import { fetchDailyCloses } from "../src/prices.js";
import { LOOKBACK_DAYS } from "../src/price-cache.js";
import { DEEP_LOOKBACK_DAYS } from "../src/lookback.js";
import { priceLegReadingSeries } from "../src/pension.js";
import { finalDates } from "../src/intraday.js";
import { INPUT_SERIES, inputDeepLookbackDays, type InputSeriesSpec } from "../src/input-series.js";
import { LADDER } from "../src/families.js";
import {
  LEG_TICKER,
  legCloseId,
  legCloseQuotes,
  legCloseReadingRows,
  legProxy,
  offLadderLegCloseReadingRows,
  offLadderLegCloseId,
  OFF_LADDER_LEG_TICKER,
  OFF_LADDER_LEG_KEYS,
} from "../src/scoreboard.js";
import { PRE_FIRST_PRUNE_MAX_SHARE, backfillHistory, capeOpenFloor, wallClock, type Clock } from "../src/run-seeds.js";
import { estimateDatesOf, stampEstimated } from "../src/estimated.js";
import { resolveCuts } from "../src/domain-cuts.js";
import { loadSynthHistories, synthesizedCalib } from "../src/synth-cuts.js";
import { BACKFILL_YEARS } from "../src/series-db-first.js";
import { LEG_BACKFILL_YEARS, LEG_PROXY_SEED_YEARS } from "../src/backfill-depth.js";
import type { CalibrationParam } from "../src/store.js";
import type { Store, StoredReading } from "../src/store.js";
import { seatRoster } from "../src/roster-seat.js";

// Star-re-exported for importers; one-way — restate-policy.ts must never import this file.
export * from "./restate-policy.js";
import {
  DEEP_PROBE,
  SKIP_SAFE_IDS,
  backfillFloorsFor,
  backfillSinceDate,
  probeFor,
  backfillTrimYears,
  isoCutoff,
  isoDaysBefore,
  latestStoredDate,
  minIso,
  planFetch,
  reshadowAllSet,
  reshadowDays,
  writeSet,
} from "./restate-policy.js";
import type { FetchPlan } from "./restate-policy.js";
import { SCORED_WARMUP_DAYS, createSpecContext, fredOpts, priceOpts, trim } from "./backfill/spec-context.js";
import type { BackfillDeps, CutsFor, Spec, SpecJob } from "./backfill/spec-context.js";
import { FRED_ARCHIVE } from "./backfill/fred-archive.js";
import { LIVE_FEEDS, SPEC_FAMILIES } from "./backfill/spec-roster.js";
import { isoDay } from "../src/dates.js";
import { readEnv } from "../src/config.js";
import { isNoFreeSource } from "../src/no-free-source.js";

export { SCORED_WARMUP_DAYS };
export type { BackfillDeps };
export { VXNT_WARMUP_DAYS } from "./backfill/specs-vol.js";
/** Raw-leg warmup (pension/bottom/legs). */
export const RAW_WARMUP_DAYS = 7;

/** Production feeds: every spec family's live feeds (`LIVE_FEEDS`, spec-roster.ts). */
export const liveDeps: BackfillDeps = LIVE_FEEDS;

export interface BackfillResult {
  /** Rows seeded per indicator id (0 = already complete). */
  seeded: Record<string, number>;
  /** Indicators whose feed/scoring threw — the run continues past each. */
  failures: { id: string; error: string }[];
  /** Total rows seeded across all indicators this run. */
  total: number;
}

// --- Pension legs (SPY/VEA/DEXUSEU/SP500IT): raw stored series, insert-missing — not backfillHistory ---

/** Injectable feed seam for the pension legs (the idempotency test injects stubs). */
export interface PensionBackfillDeps {
  fetchPrices(symbol: string, opts: { deep: boolean; lookbackDays?: number }): Promise<Observation[]>;
}

/** Deep price-feed closes for every pension leg; the FX leg is `EURUSD=X` stored as `DEXUSEU`.
 *  Never FRED DEXUSEU — its weekly lag trips the pension freshness gate. */
export const livePensionDeps: PensionBackfillDeps = {
  fetchPrices: (symbol, opts) => fetchDailyCloses(symbol, { ...opts, now: Date.now, env: readEnv() }),
};

/** Feed opts threaded from the leg's `planFetch` result (deep window, optionally shrunk). */
type LegFetchOpts = { deep: true; lookbackDays?: number };

/** PENSION legs, derived from `INPUT_SERIES`; `LEGP_EUFIN` is seeded by `seedLegClosesOnCron`, not here.
 *  Price feeds only: this job's one seam is `fetchPrices`, so a FRED-fed PENSION row would hand the price
 *  feed a FRED series id and abort the job — those rows are seeded by the `input-series` job instead. */
const PENSION_IDS = new Set(PENSION_INDICATORS.map((i) => i.id));
const PENSION_LEGS: { id: string; fetch: (deps: PensionBackfillDeps, opts: LegFetchOpts) => Promise<Observation[]> }[] =
  INPUT_SERIES.filter((s) => s.feed === "price" && PENSION_IDS.has(s.id)).map((s) => ({
    id: s.id,
    fetch: (d, o) => d.fetchPrices(s.symbol ?? s.id, o),
  }));

export interface PensionBackfillResult {
  /** Total rows inserted across the leg(s) this run (0 = already complete). */
  inserted: number;
  /** Rows inserted per leg id. */
  perLeg: Record<string, number>;
}

/** Seed the PENSION legs as raw series: trim to `BACKFILL_YEARS`, insert only dates a `DEEP_PROBE` read lacks. */
export async function backfillPension(
  store: Store,
  deps: PensionBackfillDeps,
  opts: { years?: number; probe?: number; now?: Date; reshadowAll?: readonly string[] } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? DEEP_PROBE;
  const cutoff = isoCutoff(now, opts.years ?? BACKFILL_YEARS);
  const runAt = now.toISOString();
  const reshadowAll = reshadowAllSet(opts.reshadowAll, PENSION_LEGS.map((l) => l.id), "pension leg");
  const perLeg: Record<string, number> = {};
  let inserted = 0;
  for (const leg of PENSION_LEGS) {
    // A reshadow-all id forces the FULL fetch — a skip/since plan strands the old rows.
    const full = reshadowAll.has(leg.id);
    const plan: FetchPlan = full
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, [leg.id]), RAW_WARMUP_DAYS, now, !SKIP_SAFE_IDS.has(leg.id));
    if (plan.mode === "skip") {
      perLeg[leg.id] = 0;
      continue;
    }
    const rows = priceLegReadingSeries(leg.id, trim(await leg.fetch(deps, priceOpts(plan)), cutoff));
    const existing = finalDates(await store.getSeries(leg.id, probe), leg.id);
    const missing = writeSet(rows, existing, now, reshadowDays(plan), full);
    if (missing.length > 0) await store.recordReadings(missing, runAt);
    perLeg[leg.id] = missing.length;
    inserted += missing.length;
  }
  return { inserted, perLeg };
}

// --- FXH haven-leg components (CMP_FXH_*) ------------------------------------

/** Injectable feed seam for the FXH component legs (the idempotency test injects stubs). */
export interface FxhCmpBackfillDeps {
  fetchPrices(symbol: string, opts: { deep: boolean; lookbackDays?: number }): Promise<Observation[]>;
}

/** Production feed: the same `fetchDailyCloses` the live FXH scorer fetches its `=X` legs through. */
export const liveFxhCmpDeps: FxhCmpBackfillDeps = {
  fetchPrices: (symbol, opts) => fetchDailyCloses(symbol, { ...opts, now: Date.now, env: readEnv() }),
};

/** HARD fetch cap, full plans included (free-tier price feed) — never route this job through `priceOpts`. */
export const FXH_CMP_LOOKBACK_DAYS = 1100;

/** Derived from `COMPOSITE_COMPONENTS` — never hand-type an id or ticker here. */
const FXH_CMP_LEGS: { id: string; symbol: string }[] = (COMPOSITE_COMPONENTS["FXH"] ?? []).map((c) => ({
  id: c.id,
  symbol: c.symbol,
}));

/** Seed CMP_FXH_* as raw series (insert-missing); every fetch capped at `FXH_CMP_LOOKBACK_DAYS`. */
export async function backfillFxhCmp(
  store: Store,
  deps: FxhCmpBackfillDeps,
  opts: { probe?: number; now?: Date; reshadowAll?: readonly string[] } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? DEEP_PROBE;
  const runAt = now.toISOString();
  const reshadowAll = reshadowAllSet(opts.reshadowAll, FXH_CMP_LEGS.map((l) => l.id), "FXH component");
  const perLeg: Record<string, number> = {};
  let inserted = 0;
  for (const leg of FXH_CMP_LEGS) {
    const full = reshadowAll.has(leg.id);
    const plan: FetchPlan = full
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, [leg.id]), RAW_WARMUP_DAYS, now, true);
    if (plan.mode === "skip") {
      perLeg[leg.id] = 0;
      continue;
    }
    const lookbackDays = Math.min(
      plan.mode === "since" ? plan.lookbackDays : FXH_CMP_LOOKBACK_DAYS,
      FXH_CMP_LOOKBACK_DAYS,
    );
    const rows = priceLegReadingSeries(leg.id, await deps.fetchPrices(leg.symbol, { deep: true, lookbackDays }));
    const existing = finalDates(await store.getSeries(leg.id, probe), leg.id);
    const missing = writeSet(rows, existing, now, reshadowDays(plan), full);
    if (missing.length > 0) await store.recordReadings(missing, runAt);
    perLeg[leg.id] = missing.length;
    inserted += missing.length;
  }
  return { inserted, perLeg };
}

/** DEEP seed of CMP_FXH_* via backfillHistory; by-name only (BY_NAME_ONLY_JOBS — free-tier price feed).
 *  Trim to `BACKFILL_YEARS` before seeding — untrimmed it overflows `DEEP_PROBE`. */
export async function backfillFxhCmpDeep(
  store: Store,
  deps: FxhCmpBackfillDeps,
  opts: { probe?: number; now?: Date } = {},
): Promise<PensionBackfillResult> {
  const probe = opts.probe ?? DEEP_PROBE;
  const cutoff = isoCutoff(opts.now ?? new Date(), BACKFILL_YEARS);
  const bySymbol: Record<string, Observation[]> = {};
  for (const leg of FXH_CMP_LEGS) {
    bySymbol[leg.symbol] = trim(await deps.fetchPrices(leg.symbol, { deep: true, lookbackDays: DEEP_LOOKBACK_DAYS }), cutoff);
  }
  const perLeg: Record<string, number> = {};
  let inserted = 0;
  for (const b of componentBackfillSeries("FXH", bySymbol)) {
    const n = await backfillHistory(store, b.id, b.series, probe, wallClock, undefined, false, undefined, undefined, undefined, new Set(estimateDatesOf(bySymbol[b.symbol])));
    perLeg[b.id] = n;
    inserted += n;
  }
  return { inserted, perLeg };
}

// --- VIX-bottom legs (VIXCLS/VXVCLS): raw insert-missing; series id from BOTTOM_INDICATORS, never a literal ---

/** Injectable FRED seam for the BOTTOM legs (the idempotency test injects a stub). */
export interface BottomBackfillDeps {
  fetchFred(series: string, opts: { fullHistory?: boolean; since?: string }): Promise<Observation[]>;
}

/** Production feed: the same source `vix_term.ts` reads for the live bottom track. */
export const liveBottomDeps: BottomBackfillDeps = {
  fetchFred: (series, opts) => realFeeds.fetchSeries(series, { ...opts, now: new Date(), env: readEnv() }),
};

/** `fetch()`, or null (logged) when it has no free source (a refused FRED id, an unfed port): a raw-series pass skips
 *  that id and continues. Any other error propagates — and under `strict` (`--strict-sources`) so does this one. */
async function skipNoFreeSource(id: string, fetch: () => Promise<Observation[]>, strict = false): Promise<Observation[] | null> {
  try {
    return await fetch();
  } catch (err) {
    if (strict || !isNoFreeSource(err)) throw err;
    console.log(`[backfill] ${id}: skipped (no free source) - ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Feed opts threaded from the leg's `planFetch` result (full history, or a `since` lower bound). */
type FredFetchOpts = { fullHistory?: boolean; since?: string };

/** The two BOTTOM legs, derived from the registry — never hand-type a series id. */
const BOTTOM_LEGS: { id: string; fetch: (deps: BottomBackfillDeps, opts: FredFetchOpts) => Promise<Observation[]> }[] =
  BOTTOM_INDICATORS.map((ind) => ({ id: ind.id, fetch: (d, o) => d.fetchFred(ind.series, o) }));

/** Seed the two VIX-bottom legs as raw series, each only on dates the other leg printed (fetched or stored) — the cron's `alignTermStructure` join. */
export async function backfillBottom(
  store: Store,
  deps: BottomBackfillDeps,
  opts: { years?: number; probe?: number; now?: Date; reshadowAll?: readonly string[]; strictSources?: boolean } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? DEEP_PROBE;
  const cutoff = isoCutoff(now, opts.years ?? BACKFILL_YEARS);
  const runAt = now.toISOString();
  const reshadowAll = reshadowAllSet(opts.reshadowAll, BOTTOM_LEGS.map((l) => l.id), "bottom leg");
  const perLeg: Record<string, number> = {};
  let inserted = 0;
  const legs: { id: string; full: boolean; plan: Exclude<FetchPlan, { mode: "skip" }> | null; fetched: Observation[] | null; stored: Awaited<ReturnType<Store["getSeries"]>>; dates: Set<string> }[] = [];
  for (const leg of BOTTOM_LEGS) {
    const full = reshadowAll.has(leg.id);
    const fp: FetchPlan = full
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, [leg.id]), RAW_WARMUP_DAYS, now, !SKIP_SAFE_IDS.has(leg.id));
    const plan = fp.mode === "skip" ? null : fp;
    const fetched = plan === null ? null : await skipNoFreeSource(leg.id, () => leg.fetch(deps, fredOpts(plan)), opts.strictSources);
    const stored = await store.getSeries(leg.id, probe);
    const dates = new Set([...(fetched ?? []).map((o) => o.date), ...finalDates(stored, leg.id)]);
    legs.push({ id: leg.id, full, plan, fetched, stored, dates });
  }
  for (const { id, full, plan, fetched, stored } of legs) {
    if (plan === null || fetched === null) {
      perLeg[id] = 0;
      continue;
    }
    const paired = fetched.filter((o) => legs.every((other) => other.id === id || other.dates.has(o.date)));
    const rows = priceLegReadingSeries(id, trim(paired, cutoff));
    const existing = finalDates(stored, id);
    const missing = writeSet(rows, existing, now, reshadowDays(plan), full);
    if (missing.length > 0) await store.recordReadings(missing, runAt);
    perLeg[id] = missing.length;
    inserted += missing.length;
  }
  return { inserted, perLeg };
}

// --- P1 input series (read-handler upstream inputs) --------------------------

/** Injectable feed seam for the input-series legs (the idempotency test injects stubs). */
export interface InputSeriesBackfillDeps {
  fetchFred(series: string, opts: { fullHistory?: boolean; since?: string }): Promise<Observation[]>;
  fetchPrices(symbol: string, opts: { deep: boolean; lookbackDays?: number }): Promise<Observation[]>;
  /** R8's own series (FEED_OF.R8 = "ntfs"): always full history by construction (gsw.ts). */
  fetchNtfs(): Promise<Observation[]>;
}

/** Production feeds: the same keyless FRED + price + GSW stack the cron seed fetches through. */
export const liveInputSeriesDeps: InputSeriesBackfillDeps = {
  fetchFred: (series, opts) => realFeeds.fetchSeries(series, { ...opts, now: new Date(), env: readEnv() }),
  fetchPrices: (symbol, opts) => fetchDailyCloses(symbol, { ...opts, now: Date.now, env: readEnv() }),
  fetchNtfs: () => fetchNtfsSeries(new Date(), readEnv()),
};

/** Input-series date-diff probe: MUST exceed the deepest full history (DGS10 ≈ 16k rows) — too small
 *  re-inserts the oldest dates every run. Keep equal to api/series.ts `INPUT_SERIES_LIMIT`. */
export const INPUT_SERIES_DEEP_PROBE = 20_000;

/** Seed `INPUT_SERIES` as raw series (insert-missing). Never add a `BACKFILL_YEARS` trim — the replay
 *  stitch reads this full depth; a full plan honours each spec's `deepLookbackDays`. */
export async function backfillInputSeries(
  store: Store,
  deps: InputSeriesBackfillDeps,
  opts: {
    probe?: number;
    now?: Date;
    reshadowAll?: readonly string[];
    strictSources?: boolean;
    series?: readonly InputSeriesSpec[];
    archive?: Readonly<Record<string, readonly Observation[]>>;
  } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? INPUT_SERIES_DEEP_PROBE;
  const runAt = now.toISOString();
  const series = opts.series ?? INPUT_SERIES;
  const archive = opts.archive ?? FRED_ARCHIVE;
  const reshadowAll = reshadowAllSet(opts.reshadowAll, series.map((s) => s.id), "input series");
  const perLeg: Record<string, number> = {};
  let inserted = 0;
  for (const spec of series) {
    // A snapshot-only feed serves no history: the cron seed writes it forward and its archive (fred-archive.ts), if any, is
    // the rest — insert-missing, cut at the run clock (a later-dated row would store provisional and re-insert every run).
    if (spec.feed === "snapshot") {
      const today = isoDay(now);
      const rows = priceLegReadingSeries(spec.id, (archive[spec.id] ?? []).filter((o) => o.date < today));
      const existing = finalDates(await store.getSeries(spec.id, probe), spec.id);
      const missing = writeSet(rows, existing, now, undefined, reshadowAll.has(spec.id));
      if (missing.length > 0) await store.recordReadings(missing, runAt);
      perLeg[spec.id] = missing.length;
      inserted += missing.length;
      continue;
    }
    const full = reshadowAll.has(spec.id);
    const plan: FetchPlan = full
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, [spec.id]), RAW_WARMUP_DAYS, now, true);
    if (plan.mode === "skip") {
      perLeg[spec.id] = 0;
      continue;
    }
    const deepDays = inputDeepLookbackDays(spec, now);
    const obs = await skipNoFreeSource(spec.id, () =>
      spec.feed === "fred"
        ? deps.fetchFred(spec.symbol ?? spec.id, fredOpts(plan))
        : spec.feed === "ntfs"
        ? deps.fetchNtfs()
        : deps.fetchPrices(
            spec.symbol ?? spec.id,
            plan.mode === "full" && deepDays !== undefined
              ? { deep: true, lookbackDays: deepDays }
              : priceOpts(plan),
          ),
      opts.strictSources,
    );
    if (obs === null) {
      perLeg[spec.id] = 0;
      continue;
    }
    const rows = priceLegReadingSeries(spec.id, obs);
    const existing = finalDates(await store.getSeries(spec.id, probe), spec.id);
    const missing = writeSet(rows, existing, now, reshadowDays(plan), full);
    if (missing.length > 0) await store.recordReadings(missing, runAt);
    perLeg[spec.id] = missing.length;
    inserted += missing.length;
  }
  return { inserted, perLeg };
}

// --- CAPE valuation leg (F7): raw insert-missing via priceLegReadingSeries; only `value` is read ---

/** Injectable feed seam for the CAPE leg (the idempotency test injects a stub). */
export interface CapeBackfillDeps {
  fetchCape(): Promise<Observation[]>;
}

/** Production feed: the `fetchCape` port — the monthly Shiller-CAPE history has no free source, so it throws `NoFreeSourceError`. */
export const liveCapeDeps: CapeBackfillDeps = {
  fetchCape: () => realFeeds.fetchCape(),
};

/** Seed the CAPE leg (`F7`) as a raw series, trimmed to F7's registry `backfill` depth (stored depth is
 *  display-only; the z-score scores off the live full feed). */
export async function backfillCape(
  store: Store,
  deps: CapeBackfillDeps,
  opts: { probe?: number; now?: Date; reshadowAll?: readonly string[] } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? DEEP_PROBE;
  const runAt = now.toISOString();
  const full = reshadowAllSet(opts.reshadowAll, ["F7"], "cape leg").has("F7");
  // The CAPE source has no window API: planFetch decides only skip vs fetch; F7 is revision-prone, so it never skips.
  const plan: FetchPlan = full
    ? { mode: "full" }
    : planFetch(await latestStoredDate(store, ["F7"]), 0, now, !SKIP_SAFE_IDS.has("F7"));
  if (plan.mode === "skip") return { inserted: 0, perLeg: { F7: 0 } };
  const raw = priceLegReadingSeries("F7", trim(await deps.fetchCape(), backfillSinceDate("F7", now)));
  // The open month is `estimated`, as `backfillCapeOnCron` stores it — never FINAL until the month closes.
  const rows = stampEstimated(raw, new Set(raw.filter((r) => r.date >= capeOpenFloor(runAt)).map((r) => r.date)));
  const existing = finalDates(await store.getSeries("F7", probe), "F7");
  const missing = writeSet(rows, existing, now, reshadowDays(plan), full);
  if (missing.length > 0) await store.recordReadings(missing, runAt);
  return { inserted: missing.length, perLeg: { F7: missing.length } };
}

// --- Downside-break detectors (DOWNSIDE_DETECTORS + RS_LEGS): SCORED via backfillHistory, never the raw-leg
// path — EARLY-WARN consumes the stored state, so it must match the cron scorer's ---

/** Seed every DOWNSIDE_DETECTORS/RS_LEGS leg via backfillHistory; `restate` (id-scoped) is the only heal for a cut retune.
 *  Owed on prod: `--restate=DB_SMH`. */
export async function backfillDownsideBreaks(
  store: Store,
  deps: PensionBackfillDeps,
  opts: { years?: number; probe?: number; now?: Date; restate?: readonly string[]; only?: readonly string[] } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? DEEP_PROBE;
  const cutoff = isoCutoff(now, opts.years ?? BACKFILL_YEARS);
  const known = new Set([...DOWNSIDE_DETECTORS.map((d) => d.indicator.id), ...RS_LEGS.map((l) => l.indicator.id)]);
  // Fail LOUD on a typo'd id — a no-op restate reporting success is the expensive failure.
  const unknown = (opts.restate ?? []).filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(`restate: unknown detector id(s) ${unknown.join(", ")} — known: ${[...known].join(", ")}`);
  }
  const restate = new Set(opts.restate ?? []);
  // Narrow the PASS only after validation; fail loud on a set matching no leg.
  const onlySet = opts.only === undefined ? null : new Set(opts.only);
  const inPass = (id: string): boolean => onlySet === null || onlySet.has(id);
  if (onlySet !== null && ![...known].some((id) => onlySet.has(id))) {
    throw new Error(`only: no detector leg matched ${[...onlySet].join(", ")} — known: ${[...known].join(", ")}`);
  }
  const perLeg: Record<string, number> = {};
  let total = 0;

  // TWO PHASES: every fetch completes before the first write, so a feed throw leaves the DB untouched.
  const planned: { id: string; readings: Reading[]; reshadowFloor: string | undefined; est: string[] }[] = [];
  for (const d of DOWNSIDE_DETECTORS) {
    const id = d.indicator.id;
    if (!inPass(id)) continue;
    // SCORED leg ⇒ SCORED_WARMUP_DAYS; a restated id fetches FULL (a skip/since plan strands old rows).
    const plan: FetchPlan = restate.has(id)
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, [id]), SCORED_WARMUP_DAYS, now, !SKIP_SAFE_IDS.has(id));
    if (plan.mode === "skip") {
      perLeg[id] = 0;
      continue;
    }
    const closes = trim(await deps.fetchPrices(d.symbol, priceOpts(plan)), cutoff);
    const readings = downsideBreakReadingSeries(d.indicator, closes);
    const rtd = reshadowDays(plan);
    // Restate floors the re-shadow at the trim cutoff, so the whole history re-writes.
    const reshadowFloor = restate.has(id) ? cutoff : rtd === undefined ? undefined : isoDaysBefore(now, rtd);
    planned.push({ id, readings, reshadowFloor, est: estimateDatesOf(closes) });
  }
  // EW rel-strength legs (RS_SMH/RS_XLK): same planner + restate semantics as the DB loop.
  for (const l of RS_LEGS) {
    const id = l.indicator.id;
    if (!inPass(id)) continue;
    const plan: FetchPlan = restate.has(id)
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, [id]), SCORED_WARMUP_DAYS, now, !SKIP_SAFE_IDS.has(id));
    if (plan.mode === "skip") {
      perLeg[id] = 0;
      continue;
    }
    const [num, spy] = await Promise.all(l.symbols.map((sym) => deps.fetchPrices(sym, priceOpts(plan))));
    const readings = relStrengthBreakReadingSeries(l.indicator, trim(num!, cutoff), trim(spy!, cutoff));
    const rtd = reshadowDays(plan);
    const reshadowFloor = restate.has(id) ? cutoff : rtd === undefined ? undefined : isoDaysBefore(now, rtd);
    planned.push({ id, readings, reshadowFloor, est: estimateDatesOf(num, spy) });
  }
  // A per-id restate refusal must not strand the ids after it half-restated: write every id, rethrow at the end.
  const refused: string[] = [];
  for (const p of planned) {
    try {
      const inserted = await backfillHistory(store, p.id, p.readings, probe, wallClock, p.reshadowFloor, restate.has(p.id), cutoff, isoDay(now), undefined, new Set(p.est));
      perLeg[p.id] = inserted;
      total += inserted;
    } catch (err) {
      refused.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (refused.length > 0) throw new Error(refused.join("\n"));
  return { inserted: total, perLeg };
}

// --- Per-leg EUR closes (LEGP_*): fold through the SHARED `legCloseReadingRows` — never a second EUR conversion here ---

/** Grace past the legs cutoff before a leg counts as shallow (first stored date = first trading day ≥ cutoff);
 *  also the reshadow delete's reached-depth slack. */
export const LEG_DEPTH_SLACK_DAYS = 30;

/** Injectable feed seam for the LEGP_* legs: deep prices — the `EURUSD=X` FX leg rides it too. */
export interface LegsBackfillDeps {
  fetchPrices(symbol: string, opts: { deep: boolean; lookbackDays?: number }): Promise<Observation[]>;
}

/** Production feed: the same `fetchDailyCloses` `seedLegClosesOnCron` uses, `EURUSD=X` included. */
export const liveLegsDeps: LegsBackfillDeps = {
  fetchPrices: (symbol, opts) => fetchDailyCloses(symbol, { ...opts, now: Date.now, env: readEnv() }),
};

/** Seed `LEGP_*` EUR-level history (insert-missing). An FX-outage date is dropped for ALL legs, never per-leg.
 *  Deepening a seeded leg (new `LEG_BACKFILL_YEARS` row) owes `--reshadow-all=<id>`, which also deletes stored dates the new chain lacks
 *  — refused (throws, that leg unwritten) when the fetch looks truncated, as `backfillHistory`'s restate prune. */
export async function backfillLegs(
  store: Store,
  deps: LegsBackfillDeps,
  opts: { years?: number; probe?: number; now?: Date; reshadowAll?: readonly string[] } = {},
): Promise<PensionBackfillResult> {
  const now = opts.now ?? new Date();
  const probe = opts.probe ?? DEEP_PROBE;
  const runAt = now.toISOString();
  // Per-leg depth: the shared default, deepened by a `LEG_BACKFILL_YEARS` row (LEGP_EUFIN) or by a proxy's join.
  const legYears = (id: string): number => Math.max(opts.years ?? BACKFILL_YEARS, LEG_BACKFILL_YEARS[id] ?? 0);
  const legCutoff = (id: string): string => {
    const proxy = legProxy(id);
    const byYears = isoCutoff(now, legYears(id));
    return proxy === undefined ? byYears : minIso(byYears, isoCutoff(new Date(`${proxy.until}T00:00:00Z`), LEG_PROXY_SEED_YEARS));
  };
  const plusSlack = (iso: string): string => isoDay(new Date(Date.parse(`${iso}T00:00:00Z`) + LEG_DEPTH_SLACK_DAYS * 86_400_000));

  // ONE plan across all LEGP_* ids (off-ladder included): any unseeded or shallow leg forces the full fetch.
  const legIds = [...LADDER.map((sleeve) => legCloseId(sleeve)), ...OFF_LADDER_LEG_KEYS.map(offLadderLegCloseId)];
  const reshadowAll = reshadowAllSet(opts.reshadowAll, legIds, "leg");
  // Any reshadow-all id forces FULL for the whole pass — the chain builder needs the entire history.
  const anyReshadow = legIds.some((id) => reshadowAll.has(id));
  const revises = legIds.some((id) => !SKIP_SAFE_IDS.has(id));
  // DEPTH, not just recency: a leg with no row at/before `cutoff + LEG_DEPTH_SLACK_DAYS` is shallow ⇒ full.
  // One probe per distinct cutoff — a shallower floor says nothing about a deeper leg.
  const byCutoff = new Map<string, string[]>();
  for (const id of legIds) byCutoff.set(legCutoff(id), [...(byCutoff.get(legCutoff(id)) ?? []), id]);
  const probes = await Promise.all(
    [...byCutoff].map(async ([cutoff, ids]) => {
      const deep = await store.getSeriesBulk(ids, { limit: 1, range: { to: plusSlack(cutoff) } });
      return ids.filter((id) => (deep.get(id) ?? []).length === 0);
    }),
  );
  const shallow = legIds.filter((id) => probes.some((s) => s.includes(id)));
  const plan: FetchPlan =
    anyReshadow || shallow.length > 0
      ? { mode: "full" }
      : planFetch(await latestStoredDate(store, legIds), RAW_WARMUP_DAYS, now, revises);
  if (plan.mode === "skip") return { inserted: 0, perLeg: Object.fromEntries(legIds.map((id) => [id, 0])) };
  const reshadowTailDays = reshadowDays(plan);

  // Announce the tier (incremental vs FULL) — the row-count summary alone can't tell them apart.
  console.log(
    plan.mode === "since"
      ? `[backfill] legs: incremental fetch — tail since ${plan.sinceDate}, not a full history pull`
      : // NOT "nothing stored yet": ANY unseeded or shallow id lands here, so eight fully-stored
        // legs plus one newly-added sleeve does too.
        `[backfill] legs: FULL history fetch (${anyReshadow ? "--reshadow-all" : `shallow: ${shallow.join(",")}`}) — deep pull, expected once`,
  );

  const ladderTickers = [...new Set(Object.values(LEG_TICKER).map((l) => l.ticker))];
  // Each ticker trims at the DEEPEST cutoff of the legs it prices (EXSH.DE → LEGP_EUFIN's deeper row).
  const tickerLegs: [string, string][] = [
    ...LADDER.map((sleeve): [string, string] => [LEG_TICKER[sleeve].ticker, legCloseId(sleeve)]),
    ...OFF_LADDER_LEG_KEYS.map((leg): [string, string] => [OFF_LADDER_LEG_TICKER[leg].ticker, offLadderLegCloseId(leg)]),
  ];
  const tickerCutoff = (t: string): string =>
    tickerLegs.filter(([tk]) => tk === t).map(([, id]) => legCutoff(id)).reduce(minIso);
  // Off-ladder tickers fetch in an ISOLATED arm — a rejected feed must not abort the ladder legs' seed.
  const offLadderTickers = [...new Set(Object.values(OFF_LADDER_LEG_TICKER).map((l) => l.ticker))].filter(
    (t) => !ladderTickers.includes(t),
  );
  // A leg's pre-join proxy (`LegQuote.proxy`) fetches only when its window reaches before `until`; trimmed to [cutoff, until].
  const proxies = legCloseQuotes().flatMap(([id, q]) =>
    q.proxy !== undefined && legCutoff(id) < q.proxy.until && (plan.mode === "full" || plan.sinceDate < q.proxy.until)
      ? [{ ticker: q.proxy.ticker, cutoff: legCutoff(id), until: q.proxy.until }]
      : [],
  );
  const [fx, ...ladderCloses] = await Promise.all([
    // FX leg sized by the SAME plan-driven window as the leg tickers.
    deps.fetchPrices("EURUSD=X", priceOpts(plan)),
    ...ladderTickers.map((t) => deps.fetchPrices(t, priceOpts(plan)).then((o) => trim(o, tickerCutoff(t)))),
    ...proxies.map((p) => deps.fetchPrices(p.ticker, priceOpts(plan)).then((o) => trim(o, p.cutoff).filter((x) => x.date <= p.until))),
  ]);
  // A rejected off-ladder fetch yields [] for that ticker (one warn line) — no LEGP_COMMOD row this run.
  const offLadderCloses = await Promise.all(
    offLadderTickers.map(async (t) => {
      try {
        return trim(await deps.fetchPrices(t, priceOpts(plan)), tickerCutoff(t));
      } catch (err) {
        console.warn(`[backfill] legs: off-ladder ${t} feed non-live this run: ${err instanceof Error ? err.message : String(err)}`);
        return [] as Observation[];
      }
    }),
  );
  const byTicker: Record<string, Observation[]> = Object.fromEntries([
    ...ladderTickers.map((t, i) => [t, ladderCloses[i] ?? []]),
    ...proxies.map((p, i) => [p.ticker, ladderCloses[ladderTickers.length + i] ?? []]),
    ...offLadderTickers.map((t, i) => [t, offLadderCloses[i] ?? []]),
  ]);

  // Every date any leg traded, oldest→newest — the replay axis.
  const dates = [...new Set(Object.values(byTicker).flatMap((obs) => obs.map((o) => o.date)))].sort();
  // ALL-OR-NOTHING FX skip: a date with no usable EURUSD rate is dropped for every leg, never per-leg.
  const fxUsableAt = (d: string): boolean => (fx ?? []).some((o) => o.date <= d && o.value > 0);
  const usableDates = dates.filter(fxUsableAt);
  const skipped = dates.length - usableDates.length;
  if (skipped > 0) console.log(`[backfill] legs: skipped ${skipped} date(s) with no usable EURUSD rate`);
  // Fold through the SHARED chain builder from a seed base (empty `prior`) — ONE EUR-conversion path.
  const allRows = [
    ...legCloseReadingRows(byTicker, fx ?? [], usableDates, new Map()),
    ...offLadderLegCloseReadingRows(byTicker, fx ?? [], usableDates, new Map()),
  ];
  const rowsById = new Map<string, StoredReading[]>();
  for (const r of allRows) {
    const bucket = rowsById.get(r.indicatorId);
    if (bucket) bucket.push(r);
    else rowsById.set(r.indicatorId, [r]);
  }

  const perLeg: Record<string, number> = {};
  let inserted = 0;
  const refused: string[] = [];
  for (const id of legIds) {
    // A leg never stores deeper than its OWN cutoff, even where the shared date axis reaches further.
    const rows = (rowsById.get(id) ?? []).filter((r) => r.date >= legCutoff(id));
    const stored = await store.getSeries(id, probe);
    const last = rows.at(-1)?.date;
    if (reshadowAll.has(id) && last !== undefined) {
      // A reshadow owns the full history: drop stored dates the new chain does not produce (old calendar, old prefix).
      const keep = new Set(rows.map((r) => r.date));
      const stale = stored.map((p) => p.date).filter((d) => d <= last && !keep.has(d));
      // Truncation guard (`backfillHistory`'s): a chain starting past its cutoff may not delete a large share.
      const first = rows[0]!.date;
      if (first > plusSlack(legCutoff(id)) && stale.length > stored.length * PRE_FIRST_PRUNE_MAX_SHARE) {
        refused.push(
          `[backfill] legs: ${id}: refusing reshadow delete — ${stale.length} of ${stored.length} stored rows absent from a chain starting ${first} (cutoff ${legCutoff(id)}, > ${PRE_FIRST_PRUNE_MAX_SHARE * 100}%); the fetch looks truncated`,
        );
        perLeg[id] = 0;
        continue;
      }
      if (stale.length > 0) console.log(`[backfill] legs: ${id}: deleted ${await store.deleteReadingsOnDates(id, stale)} stale row(s) on ${stale.length} date(s)`);
    }
    const existing = finalDates(stored, id);
    const missing = writeSet(rows, existing, now, reshadowTailDays, reshadowAll.has(id));
    if (missing.length > 0) await store.recordReadings(missing, runAt);
    perLeg[id] = missing.length;
    inserted += missing.length;
  }
  if (refused.length > 0) throw new Error(refused.join("\n"));
  return { inserted, perLeg };
}

/** Coverage is THIS roster (spec-roster.ts), not ALL_INDICATORS: a scored indicator in no family gets cron-only history. */
function specs(
  deps: BackfillDeps,
  cutoff: string,
  now: Date,
  cutsFor: CutsFor,
  // The stored vintage — the per-day synth scorer re-resolves cuts per date.
  vintage: ReadonlyArray<CalibrationParam> = [],
): Spec[] {
  const ctx = createSpecContext(deps, cutoff, now, cutsFor, vintage);
  return seatRoster(SPEC_FAMILIES.flatMap((family) => family(ctx)));
}

/** `--restate` roster: `specs()` ids ∪ detector legs — derived by import, never a hand list (the pin test
 *  asserts the union). Consumed by scripts/probe-vintage-drift.ts. */
export function restatableIds(): string[] {
  const specIds = specRoster().map((s) => s.id);
  const detectorIds = [...DOWNSIDE_DETECTORS.map((d) => d.indicator.id), ...RS_LEGS.map((l) => l.indicator.id)];
  return [...new Set([...specIds, ...detectorIds])];
}

/** The `specs()` roster (id + `warmupDays`), enumerated IO-free under thrower deps — detector legs excluded. */
export function specRoster(): { id: string; warmupDays?: number }[] {
  const boom = (name: string) => (): never => {
    throw new Error(`specRoster: specs() invoked ${name} at construction time — the id roster is no longer IO-free`);
  };
  const deps = Object.fromEntries(Object.keys(liveDeps).map((name) => [name, boom(name)])) as unknown as BackfillDeps;
  return specs(deps, "1970-01-01", new Date(0), boom("cutsFor"), []).map(({ id, warmupDays }) =>
    warmupDays === undefined ? { id } : { id, warmupDays },
  );
}

/** Seed every spec; per-indicator try/catch — the CLI must exit non-zero when `failures` is non-empty. */
export async function backfillAll(
  store: Store,
  deps: BackfillDeps,
  opts: {
    years?: number;
    probe?: number;
    now?: Date;
    restate?: readonly string[];
    only?: readonly string[];
    // `--deepen`: force `full` for these ids (or "all") — insert-missing only; the sole re-deepen path.
    deepen?: readonly string[] | "all";
    // `--strict-sources`: an id with no free source is a failure, not a skip.
    strictSources?: boolean;
    // `backfillHistory`'s run_at seam (default: wall clock). Within one estimated/FINAL class a re-shadow beats the stored row
    // only at run_at ≥ its own (`pickRecent`), so a test
    // re-running over one store injects a strictly-increasing clock — a wall clock stepping back under load reds it.
    clock?: Clock;
  } = {},
): Promise<BackfillResult> {
  const years = opts.years ?? backfillTrimYears();
  const now = opts.now ?? new Date();
  const cutoff = isoCutoff(now, years);

  // Fetch each price symbol once per run, keeping the DEEPEST window — a shallower request reuses it.
  const priceCache = new Map<string, { lookback: number; p: Promise<Observation[]> }>();
  const memo: BackfillDeps = {
    ...deps,
    fetchPrices: (symbol, o) => {
      const want = o.deep ? (o.lookbackDays ?? DEEP_LOOKBACK_DAYS) : LOOKBACK_DAYS;
      const hit = priceCache.get(symbol);
      if (hit && hit.lookback >= want) return hit.p;
      const p = deps.fetchPrices(symbol, o);
      priceCache.set(symbol, { lookback: want, p });
      return p;
    },
  };
  // Every leg a spec's build fetched, reset per spec — its `estimateDatesOf` is the cron's `markEstimateSourced`.
  let fetched: Observation[][] = [];
  const tap = <A extends unknown[]>(f: (...a: A) => Promise<Observation[]>) => (...a: A) => f(...a).then((o) => (fetched.push(o), o));
  const seen = Object.fromEntries(
    Object.entries(memo).map(([name, f]) => [name, tap(f as (...a: unknown[]) => Promise<Observation[]>)]),
  ) as unknown as BackfillDeps;

  // LIVE-PARITY CUTS: `resolveCuts` over `synthesizedCalib`, exactly as `scoreWithCuts`; a store
  // failure degrades to an empty vintage rather than aborting.
  const vintage = await store.getCalibration().catch(() => []);
  const synthHistories = await loadSynthHistories(store);
  const cutsFor: CutsFor = (ind) =>
    resolveCuts(ind.id, synthesizedCalib(ind, vintage, synthHistories), ind.direction ?? "HIGH");

  const allSpecs = specs(seen, cutoff, now, cutsFor, vintage);
  // Fail LOUD on a typo'd `--restate` id — a no-op reporting success is the expensive failure.
  const knownIds = new Set(allSpecs.map((s) => s.id));
  const unknown = (opts.restate ?? []).filter((id) => !knownIds.has(id));
  if (unknown.length > 0) {
    throw new Error(`restate: unknown indicator id(s) ${unknown.join(", ")} — known: ${[...knownIds].join(", ")}`);
  }
  // Same fail-loud rule for `--deepen`.
  const deepenAll = opts.deepen === "all";
  const deepenSet = deepenAll || opts.deepen === undefined ? null : new Set(opts.deepen);
  const unknownDeepen = deepenSet ? [...deepenSet].filter((id) => !knownIds.has(id)) : [];
  if (unknownDeepen.length > 0) {
    throw new Error(`deepen: unknown indicator id(s) ${unknownDeepen.join(", ")} — known: ${[...knownIds].join(", ")}`);
  }
  // `only` narrows the PASS, never the validation above; empty ⇒ fail loud.
  const onlySet = opts.only === undefined ? null : new Set(opts.only);
  const specList = onlySet === null ? allSpecs : allSpecs.filter((s) => onlySet.has(s.id));
  if (specList.length === 0) {
    throw new Error(`only: no indicator spec matched ${[...(onlySet ?? [])].join(", ")} — known: ${[...knownIds].join(", ")}`);
  }
  const restate = new Set(opts.restate ?? []);
  // ONE bulk round-trip for every spec's newest stored date (each spec plans from its own edge).
  const newest = await store.getSeriesBulk(
    specList.map((s) => s.id),
    { limit: 1 },
  );

  const seeded: Record<string, number> = {};
  const failures: { id: string; error: string }[] = [];
  for (const spec of specList) {
    try {
      const maxDate = newest.get(spec.id)?.at(-1)?.date ?? null;
      // A restated or deepened id fetches `full` — the planner reads only the newest date, never the left edge.
      const deepen = deepenAll || (deepenSet?.has(spec.id) ?? false);
      const plan: FetchPlan = restate.has(spec.id) || deepen
        ? { mode: "full" }
        : // A spec whose deepest window outruns SCORED_WARMUP_DAYS declares its own (G1/BRENT's
          // trailing-peak level gate); everything else plans on the shared 420.
          planFetch(maxDate, spec.warmupDays ?? SCORED_WARMUP_DAYS, now, !SKIP_SAFE_IDS.has(spec.id));
      if (plan.mode === "skip") {
        seeded[spec.id] = 0;
        console.log(`[backfill] ${spec.id}: skipped (current)`);
        continue;
      }
      const rtd = reshadowDays(plan);
      // Per-id cutoff: an override depth (F3/CG/F7/…) trims at its own resolved bound; `trimFloor` is THE one reading-trim.
      const policy = backfillFloorsFor(spec.id, cutoff, now);
      const deeper = (f: string): string => (spec.baseFloor !== undefined && spec.baseFloor < f ? spec.baseFloor : f);
      const [idCutoff, trimFloor] = [deeper(policy.idCutoff), deeper(policy.trimFloor)];
      const idProbe = opts.probe ?? probeFor(trimFloor, now);
      // Restate floors the re-shadow at the trim cutoff.
      const reshadowFloor = restate.has(spec.id) ? idCutoff : rtd === undefined ? undefined : isoDaysBefore(now, rtd);
      fetched = [];
      const job: SpecJob = { store, plan, now, clock: opts.clock ?? wallClock, probe: idProbe, restate: restate.has(spec.id), idCutoff, trimFloor, reshadowFloor, fetched: () => fetched };
      const n = await spec.run(job);
      seeded[spec.id] = n;
      console.log(`[backfill] ${spec.id}: ${n > 0 ? `seeded ${n} row(s)` : "already complete (0)"}`);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // No free source (a refused FRED id, an unfed port): skipped and logged — a failure only under `strictSources`.
      if (!opts.strictSources && isNoFreeSource(err)) {
        seeded[spec.id] = 0;
        console.log(`[backfill] ${spec.id}: skipped (no free source) - ${error}`);
        continue;
      }
      failures.push({ id: spec.id, error });
      console.error(`[backfill] ${spec.id}: FAILED — ${error}`);
    }
  }
  const total = Object.values(seeded).reduce((a, b) => a + b, 0);
  return { seeded, failures, total };
}
