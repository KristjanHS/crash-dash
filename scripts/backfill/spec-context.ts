/** The backfill spec kit: the feed seam, the spec shape and the per-run context every family module (spec-roster.ts) builds off. */

import { bandCutsUsed, scoreWithCutsSeriesPerDay } from "../../src/confirmers.js";
import { SYNTH_PRIOR_IDS } from "../../src/domain-cuts.js";
import type { CalibrationCuts } from "../../src/domain-cuts.js";
import type { Indicator, Observation, Reading } from "../../src/domain-types.js";
import { isoDay } from "../../src/dates.js";
import type { EcbSeriesKey } from "../../src/ecb.js";
import { velocitySigmaLookbackDays } from "../../src/fred.js";
import { dropTargetHolidays } from "../../src/market-closures.js";
import { estimateDatesOf } from "../../src/estimated.js";
import { FEED_OF } from "../../src/registry-fred.js";
import type { RosterEntry } from "../../src/roster-seat.js";
import { indicatorReadingSeries } from "../../src/scorers-core.js";
import { backfillHistory, type Clock } from "../../src/run-seeds.js";
import type { CalibrationParam, Store } from "../../src/store.js";
import { backfillCutoffFor, isoDaysBefore, sovereignFeedSince } from "../restate-policy.js";
import type { FetchPlan } from "../restate-policy.js";
import { withFredArchive } from "./fred-archive.js";

/** Default scored-spec warmup (≥252 trading days); a deeper-window spec overrides via `warmupDays`. */
export const SCORED_WARMUP_DAYS = 420;

/** A non-skip fetch plan threaded into a spec's `build` — bounds each shrinkable feed's window. */
export type Win = Exclude<FetchPlan, { mode: "skip" }>;

/** Price feed opts for a non-skip plan: always deep; `since` bounds the window to `lookbackDays`. */
export function priceOpts(plan: Win): { deep: true; lookbackDays?: number } {
  return plan.mode === "since" ? { deep: true, lookbackDays: plan.lookbackDays } : { deep: true };
}

/** FRED feed opts for a non-skip plan — the one expression scored specs and BOTTOM legs share. */
export function fredOpts(plan: Win): { fullHistory?: boolean; since?: string } {
  return plan.mode === "since" ? { since: plan.sinceDate } : { fullHistory: true };
}

/** Keep rows on/after `cutoff`. `backfillAll` trims readings centrally; specs use it on feeds only. */
export const trim = <T extends { date: string }>(obs: T[], cutoff: string): T[] => obs.filter((o) => o.date >= cutoff);

/** Injectable feed seam: `liveDeps` in prod, stubs in tests. */
export interface BackfillDeps {
  fetchFred(series: string, opts: { fullHistory?: boolean; since?: string }): Promise<Observation[]>;
  fetchEbp(): Promise<Observation[]>;
  fetchEcb(series: EcbSeriesKey, opts?: { startPeriod?: string }): Promise<Observation[]>;
  fetchPrices(symbol: string, opts: { deep: boolean; lookbackDays?: number }): Promise<Observation[]>;
  /** Keyless sovereign-quote daily bars — FR/IT/ES/DE 10y + DE/FR 2y legs; [from, to] ISO. */
  fetchSovereignDaily(symbol: string, from: string, to: string): Promise<Observation[]>;
  /** Monthly CAPE history — ECY's valuation leg; specs() never trims it. */
  fetchCape(): Promise<Observation[]>;
  /** Keyless GSW NTFS composite (src/gsw.ts) — always full history; R8 via `FEED_OF` in `indObs`. */
  fetchNtfs(): Promise<Observation[]>;
}

/** Resolve cuts EXACTLY as the notify path (`scoreWithCuts`): `synthesizedCalib`, then `resolveCuts`. */
export type CutsFor = (ind: Indicator) => CalibrationCuts;

/** A spec builds UNTRIMMED readings — only `backfillAll` trims readings; a `trim(` in a build shapes a FEED. */
export interface Spec {
  id: string;
  // `estimateDates`: never FINAL (ECY).
  build: (win: Win) => Promise<Reading[] | { series: Reading[]; estimateDates: string[] }>;
  warmupDays?: number;
  // The cron's scoring-base start when deeper than the policy floors (CG: `CG_LEVEL_ANCHOR`): trim, re-shadow and prune floor.
  baseFloor?: string;
  /** Build and write this spec's rows for one job; resolves to the rows written. */
  run: (job: SpecJob) => Promise<number>;
}

/** One spec's write job, resolved by `backfillAll`: the fetch plan, the floors and the store seams. */
export interface SpecJob {
  store: Store;
  plan: Win;
  now: Date;
  clock: Clock;
  probe: number;
  restate: boolean;
  idCutoff: string;
  trimFloor: string;
  // Undefined ⇒ insert-missing only.
  reshadowFloor: string | undefined;
  /** Every leg the spec has fetched in this job — read after the build. */
  fetched: () => Observation[][];
}

type SpecBuild = Omit<Spec, "run">;

/** The standard run: build, trim at `trimFloor` (THE one reading-trim), write through `backfillHistory`. */
async function runBuild(spec: SpecBuild, job: SpecJob): Promise<number> {
  const { store, restate, trimFloor } = job;
  const built = await spec.build(job.plan);
  const { series, estimateDates: ownEstimates } = Array.isArray(built) ? { series: built, estimateDates: [] } : built;
  const readings = trim(series, trimFloor);
  // Restate: a non-alert-run FINAL row on a spec's own estimate date is dropped, then rewritten `estimated`; estimates and alert-run
  // rows (`getReadingsForRun`'s snapshots) are kept, and a kept FINAL one HOLDS its date (`estHeld`; `backfillHistory` logs it).
  if (restate && ownEstimates.length > 0) await store.deleteNonEstimatesOnDates(spec.id, ownEstimates, true);
  const estimates = new Set([...estimateDatesOf(...job.fetched()), ...ownEstimates]);
  return backfillHistory(store, spec.id, readings, job.probe, job.clock, job.reshadowFloor, restate, job.idCutoff, isoDay(job.now), trimFloor, estimates);
}

/** `rows` as specs on the standard run. */
export const standardSpecs = (rows: readonly SpecBuild[]): Spec[] => rows.map((row) => ({ ...row, run: (job) => runBuild(row, job) }));

/** One run's kit: memoized feeds live here, so every family shares one pull per symbol/series. */
export interface SpecContext {
  deps: BackfillDeps;
  cutoff: string;
  now: Date;
  cutsFor: CutsFor;
  /** The deepest sovereign-quote consumer bound (`sovereignFeedSince`) — the one pull's start. */
  sovereignSince: string;
  /** FRED feed trimmed at `cutoff − warmupDays`; only a `full` plan lays archived closes (fred-archive.ts) beneath it. */
  fredObs: (id: string, series: string, win: Win, warmupDays?: number) => Promise<Observation[]>;
  /** An indicator's own feed, dispatched on `FEED_OF`. Falsifier: scripts/backfill.depth-parity.test.ts. */
  indObs: (ind: Indicator, win: Win) => Promise<Observation[]>;
  /** Short (3m) leg for the rung carriers — FULL history regardless of `win`; one fetch shared by all carriers. */
  shortLegFor: (ind: Indicator) => Promise<Observation[]> | undefined;
  /** The generic registry build: stamps `Reading.bandCuts` as the cron's `scoreWithCutsSeries`; a synth id stamps its per-day cut. */
  fred: (ind: Indicator) => (win: Win) => Promise<Reading[]>;
  /** UNTRIMMED price feed — `backfillAll`'s central reading-trim caps the output. */
  price: (symbol: string, win: Win) => Promise<Observation[]>;
  /** ONE sovereign-quote pull per symbol from `sovereignSince`, re-sliced per consumer; TARGET holidays dropped. */
  sovereign: (symbol: string, since: string) => Promise<Observation[]>;
}

/** A family's specs off the context: list order, or a seat (`{ row, after }`, roster-seat.ts). */
export type SpecFamily = (ctx: SpecContext) => readonly RosterEntry<Spec>[];

/** A velocitySigma id's warmup (`velocitySigmaLookbackDays`, floored at `SCORED_WARMUP_DAYS`); undefined for every other id. */
export function sigmaWarmupDays(ind: Indicator): number | undefined {
  const d = velocitySigmaLookbackDays(ind);
  return d === undefined ? undefined : Math.max(d, SCORED_WARMUP_DAYS);
}

export function createSpecContext(
  deps: BackfillDeps,
  cutoff: string,
  now: Date,
  cutsFor: CutsFor,
  // The stored vintage — the per-day synth scorer re-resolves cuts per date.
  vintage: ReadonlyArray<CalibrationParam> = [],
): SpecContext {
  // Feed trim at `cutoff − warmupDays`, NEVER the bare cutoff — a bare trim burns the scorer's warmup
  // inside the served span (reference.md §[arch] 9).
  const feedCutoff = (id: string, warmupDays: number): string =>
    isoDaysBefore(new Date(`${backfillCutoffFor(id, cutoff, now)}T00:00:00Z`), warmupDays);
  const fredObs = (id: string, series: string, win: Win, warmupDays = SCORED_WARMUP_DAYS): Promise<Observation[]> =>
    deps
      .fetchFred(series, fredOpts(win))
      .then((o) => trim(win.mode === "full" ? withFredArchive(series, o) : o, feedCutoff(id, warmupDays)));
  const price = (symbol: string, win: Win): Promise<Observation[]> => deps.fetchPrices(symbol, priceOpts(win));
  // ⛔ Dispatch on `FEED_OF`, never `fetchFred` alone; cooldown carriers fetch deep and UNTRIMMED; velocitySigma
  // ids warm up at `velocitySigmaLookbackDays`. Falsifier: scripts/backfill.depth-parity.test.ts.
  const indObs = (ind: Indicator, win: Win): Promise<Observation[]> =>
    FEED_OF[ind.id] === "ntfs"
      ? deps.fetchNtfs() // full history by construction (gsw.ts) — a restated R8 pulls NTFS, never the FRED arm
      : FEED_OF[ind.id] === "prices"
        ? price(ind.series, win)
        : ind.postInversionCooldown !== undefined
          ? deps.fetchFred(ind.series, { fullHistory: true })
          : fredObs(ind.id, ind.series, win, sigmaWarmupDays(ind));
  const shortLegCache = new Map<string, Promise<Observation[]>>();
  const shortLegFor = (ind: Indicator): Promise<Observation[]> | undefined => {
    const cfg = ind.postInversionCooldown;
    if (cfg === undefined) return undefined;
    let p = shortLegCache.get(cfg.shortLegSeries);
    if (p === undefined) {
      p = deps.fetchFred(cfg.shortLegSeries, { fullHistory: true });
      shortLegCache.set(cfg.shortLegSeries, p);
    }
    return p;
  };
  const fred = (ind: Indicator) => async (win: Win): Promise<Reading[]> => {
    // ⛔ A synth id (F3) reads the FULL-plan feed on every plan: its expanding pool floors at the first
    // EMITTED date, so a `since` feed shifts every cut. Falsifier: scripts/backfill.depth-parity.test.ts.
    const synth = SYNTH_PRIOR_IDS.includes(ind.id);
    const [obs, shortLeg] = await Promise.all([indObs(ind, synth ? { mode: "full" } : win), shortLegFor(ind)]);
    if (synth) return scoreWithCutsSeriesPerDay(ind, obs, vintage, shortLeg);
    const cuts = cutsFor(ind);
    const bandCuts = bandCutsUsed(cuts);
    return indicatorReadingSeries(ind, obs, cuts, undefined, shortLeg).map((r) => ({ ...r, bandCuts }));
  };
  const isoToday = isoDay(now);
  const sovereignSince = sovereignFeedSince(now);
  const sovereignP = new Map<string, Promise<Observation[]>>();
  const sovereign = async (symbol: string, since: string): Promise<Observation[]> => {
    if (!sovereignP.has(symbol)) sovereignP.set(symbol, deps.fetchSovereignDaily(symbol, sovereignSince, isoToday).then(dropTargetHolidays));
    return trim(await sovereignP.get(symbol)!, since);
  };
  return { deps, cutoff, now, cutsFor, sovereignSince, fredObs, indObs, shortLegFor, fred, price, sovereign };
}
