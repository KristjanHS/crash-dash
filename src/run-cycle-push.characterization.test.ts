/**
 * Characterization of `pushTail`'s send sites (track loop + exposure dial): the exact pushNtfy
 * arguments, the awaited ordering against the success/failure logs, and the per-site log copy
 * across sent / suppressed / thrown outcomes. Pins the notify path byte-for-byte for refactors.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pushTail } from "./run-cycle-push.js";
import type { RunBase } from "./run-cycle-ctx.js";
import type { NtfyMessage } from "./ntfy.js";
import type { ScoredTrack } from "./tracks.js";
import type { ExposurePrior, ExposureResult } from "./exposure.js";

type Ev = readonly unknown[];

function harness(opts: { enabled: boolean; throwOn?: ReadonlySet<string> }) {
  const events: Ev[] = [];
  const env = { NTFY_TOPIC: "char-topic" };
  const ctx = {
    env,
    notify: {
      pushNtfy: async (msg: NtfyMessage, deps: { env: unknown }) => {
        events.push(["push", msg, deps === undefined ? "no-deps" : Object.keys(deps), deps.env === env]);
        await Promise.resolve();
        if (opts.throwOn?.has(msg.title)) {
          // A non-Error rejection on one site so `errMsg`'s String() arm stays pinned too.
          throw msg.title.startsWith("Exposure") ? "raw-string-reject" : new Error(`boom ${msg.title}`);
        }
        events.push(["resolved", msg.title]);
      },
      ntfyPushEnabled: (e: unknown) => {
        events.push(["enabled?", e === env]);
        return opts.enabled;
      },
    },
  } as unknown as RunBase;
  return { ctx, events };
}

const track = (baselineField: "slowBand" | "bottomState") => ({ baselineField }) as unknown as ScoredTrack;
const slowMsg: NtfyMessage = { title: "crash-dash bubble HIGH", body: "slow body", tags: "chart" };
const bottomMsg: NtfyMessage = { title: "crash-dash bottom LOW", body: "bottom body", priority: 4 };
const exposureSeries = { f1: [], gt: [] };
const exposurePush = {
  curr: { posture: "Core", summary: "exp summary", arm: { approaching: false }, fire: { approaching: false } } as unknown as ExposureResult,
  prev: { posture: "Full", arm: { armed: false, approaching: false }, fire: { fired: false, approaching: false } } as ExposurePrior,
};
const exposureMsg = { title: "Exposure: Full -> Core", body: "exp summary" };

let logs: Ev[];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(["log", ...a]));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logs.push(["error", ...a]));
  vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void logs.push(["warn", ...a]));
});
afterEach(() => vi.restoreAllMocks());

/** Interleave push events and console lines in call order. */
function run(enabled: boolean, throwOn?: ReadonlySet<string>) {
  const h = harness({ enabled, throwOn });
  const merged: Ev[] = [];
  const origPush = h.events.push.bind(h.events);
  h.events.push = (...e: Ev[]) => (merged.push(...e), origPush(...e));
  const origLog = logs.push.bind(logs);
  logs.push = (...e: Ev[]) => (merged.push(...e), origLog(...e));
  return { ...h, merged };
}

describe("pushTail send sites (characterization)", () => {
  it("sent: pushes in scored order, skips push:false / null message, logs each send after it resolves", async () => {
    const r = run(true);
    await pushTail(
      r.ctx,
      [track("bottomState"), track("slowBand")],
      { push: true, message: slowMsg },
      { push: true, message: bottomMsg },
      exposureSeries,
      exposurePush,
    );
    expect(r.merged).toEqual([
      ["push", bottomMsg, ["env"], true],
      ["resolved", bottomMsg.title],
      ["enabled?", true],
      ["log", 'Pushed bottom alert to ntfy topic "char-topic": crash-dash bottom LOW'],
      ["push", slowMsg, ["env"], true],
      ["resolved", slowMsg.title],
      ["enabled?", true],
      ["log", 'Pushed bubble alert to ntfy topic "char-topic": crash-dash bubble HIGH'],
      ["log", "Exposure: Core - exp summary"],
      ["push", exposureMsg, ["env"], true],
      ["resolved", exposureMsg.title],
      ["enabled?", true],
      ["log", 'Pushed exposure alert to ntfy topic "char-topic": Exposure: Full -> Core'],
    ]);
  });

  it("skips: push:false, push:true with a null message, and no exposure pair", async () => {
    const r = run(true);
    await pushTail(r.ctx, [track("slowBand"), track("bottomState")], { push: false, message: slowMsg }, { push: true, message: null }, null, exposurePush);
    expect(r.merged).toEqual([]);
  });

  it("suppressed: pushes still go out, no 'Pushed' claim is logged", async () => {
    const r = run(false);
    await pushTail(r.ctx, [track("slowBand")], { push: true, message: slowMsg }, { push: false, message: null }, exposureSeries, exposurePush);
    expect(r.merged).toEqual([
      ["push", slowMsg, ["env"], true],
      ["resolved", slowMsg.title],
      ["enabled?", true],
      ["log", "Exposure: Core - exp summary"],
      ["push", exposureMsg, ["env"], true],
      ["resolved", exposureMsg.title],
      ["enabled?", true],
    ]);
  });

  it("thrown: each failure is logged per site and never aborts a sibling or the exposure push", async () => {
    const r = run(true, new Set([bottomMsg.title, exposureMsg.title]));
    await pushTail(
      r.ctx,
      [track("bottomState"), track("slowBand")],
      { push: true, message: slowMsg },
      { push: true, message: bottomMsg },
      exposureSeries,
      exposurePush,
    );
    expect(r.merged).toEqual([
      ["push", bottomMsg, ["env"], true],
      ["error", "[ntfy] bottom push failed: boom crash-dash bottom LOW"],
      ["push", slowMsg, ["env"], true],
      ["resolved", slowMsg.title],
      ["enabled?", true],
      ["log", 'Pushed bubble alert to ntfy topic "char-topic": crash-dash bubble HIGH'],
      ["log", "Exposure: Core - exp summary"],
      ["push", exposureMsg, ["env"], true],
      ["error", "[ntfy] exposure push failed: raw-string-reject"],
    ]);
  });
});
