/**
 * Characterization of `pushTail`'s send sites (track loop + exposure dial): the exact pushNtfy
 * arguments, the awaited ordering against the success/failure logs, and the per-site log copy
 * across sent / suppressed / thrown outcomes. Pins the notify path byte-for-byte for refactors.
 * Console lines are read off the shared run hooks' silencer (`vi.mocked(console.*)`), interleaved
 * with the notify fakes by vitest's global `invocationCallOrder`.
 */
import { describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { pushTail } from "./run-cycle-push.js";
import type { RunBase } from "./run-cycle-ctx.js";
import type { NtfyMessage } from "./ntfy.js";
import type { ScoredTrack } from "./tracks.js";
import type { ExposurePrior, ExposureResult } from "./exposure.js";
import { installRunTestHooks } from "./run.test-helpers.js";

installRunTestHooks(() => {});

type Ev = readonly unknown[];

const track = (baselineField: "slowBand" | "bottomState") => ({ baselineField }) as unknown as ScoredTrack;
const slowMsg: NtfyMessage = { title: "crash-dash bubble HIGH", body: "slow body", tags: "chart" };
const bottomMsg: NtfyMessage = { title: "crash-dash bottom LOW", body: "bottom body", priority: 4 };
const exposureSeries = { f1: [], gt: [] };
const exposurePush = {
  curr: { posture: "Core", summary: "exp summary", arm: { approaching: false }, fire: { approaching: false } } as unknown as ExposureResult,
  prev: { posture: "Full", arm: { armed: false, approaching: false }, fire: { fired: false, approaching: false } } as ExposurePrior,
};
const exposureMsg = { title: "Exposure: Full -> Core", body: "exp summary" };

/** Notify fakes on `ctx`; `merged` interleaves their calls with the console lines in call order. */
function run(enabled: boolean, throwOn?: ReadonlySet<string>) {
  const env = { NTFY_TOPIC: "char-topic" };
  const resolved = vi.fn((_title: string) => {});
  const pushNtfy = vi.fn(async (msg: NtfyMessage, _deps: { env: unknown }) => {
    await Promise.resolve();
    if (throwOn?.has(msg.title)) {
      // A non-Error rejection on one site so `errMsg`'s String() arm stays pinned too.
      throw msg.title.startsWith("Exposure") ? "raw-string-reject" : new Error(`boom ${msg.title}`);
    }
    resolved(msg.title);
  });
  const ntfyPushEnabled = vi.fn((_e: unknown) => enabled);
  const ctx = { env, notify: { pushNtfy, ntfyPushEnabled } } as unknown as RunBase;
  const rows: [number, Ev][] = [];
  const add = <A extends unknown[]>(fn: Mock<(...a: A) => unknown> | MockInstance<(...a: A) => unknown>, ev: (a: A) => Ev) =>
    fn.mock.calls.forEach((a, i) => rows.push([fn.mock.invocationCallOrder[i]!, ev(a)]));
  return {
    ctx,
    get merged(): Ev[] {
      rows.length = 0;
      add(pushNtfy, ([m, d]) => ["push", m, d === undefined ? "no-deps" : Object.keys(d), d?.env === env]);
      add(resolved, ([t]) => ["resolved", t]);
      add(ntfyPushEnabled, ([e]) => ["enabled?", e === env]);
      for (const k of ["log", "error", "warn"] as const) add(vi.mocked(console[k]), (a) => [k, ...a]);
      return rows.sort((x, y) => x[0] - y[0]).map(([, e]) => e);
    },
  };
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
