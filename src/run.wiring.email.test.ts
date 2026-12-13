/** The subscribers' band mail: when it goes out and to whom. */
import { describe, expect, test } from "vitest";
import type { InMemoryStore } from "./store-memory.js";
import type { DegradeEvent } from "./store.js";
import { REASSERT_AFTER_DAYS } from "./ladder.js";
import { SEED_TAIL_SCOPE } from "./run-seeds.js";
import { f1RedBothLegs, fakeFeeds, fakeNotify, fredMock, installRunTestHooks, runCycleWith } from "./run.test-helpers.js";
import { makeAlert } from "./test-helpers.js";

let store: InMemoryStore;
installRunTestHooks((s) => {
  store = s;
});

/** The calm ports with F1 stepped to a confirmed RED (one close ⇒ CRITICAL). */
const criticalFeeds = () => fakeFeeds({ fetchSeries: async (series) => (series === "BAMLH0A0HYM2" ? f1RedBothLegs(7) : fredMock(series)) });

describe("email fan-out", () => {
  test("delivered push ⇒ sendBandEmail gets the push's title with the short mail body + every subscriber row, even when the seam THROWS; forceEmail re-mails without a push", async () => {
    const feeds = criticalFeeds();
    // Non-null carry: only then can "the provisional block never ran" be told apart from "reset to null".
    const carried = new Date(Date.now() - (REASSERT_AFTER_DAYS + 1) * 86_400_000).toISOString();
    // Last night's late seed failure rides this band push; the run log is the owner's, so the mail leaves it out.
    const degraded: DegradeEvent[] = [{ scope: SEED_TAIL_SCOPE, reason: "NTFS aborted", effect: "trace", late: "notify" }];
    await store.recordAlert(makeAlert({ level: "OK", provisionalPushedAt: carried, degraded }));
    store.subscribers.push("a@x.test", "b@x.test");
    // The fan-out is driven through a REJECTING seam: `sendBandEmail` never throws in prod (it
    // swallows), so this is the belt — a thrown seam leaves the alert row and push_error untouched.
    const notify = fakeNotify();
    notify.sendBandEmail.mockRejectedValue(new Error("brevo down"));
    const alert = await runCycleWith(feeds, store, undefined, { notify });
    // A one-close credit RED confirms same-day (instant-up): the BAND pushes once, the provisional path stays inert.
    expect(alert.level).toBe("CRITICAL");
    expect(notify.pushNtfy).toHaveBeenCalledOnce();
    expect(notify.pushNtfy.mock.calls[0]![0].title).toContain("CRITICAL");
    expect(alert.provisionalPushedAt).toBe(carried);
    expect(alert.pushedAt).toBe(alert.firedAt);
    expect(alert.pushError).toBeNull();
    const row = await store.getLastAlert();
    expect(row?.provisionalPushedAt).toBe(carried);
    expect(row?.pushError).toBeNull();
    expect(row?.pushedAt).toEqual(alert.pushedAt);
    expect(notify.sendBandEmail).toHaveBeenCalledOnce();
    const [msg, recipients] = notify.sendBandEmail.mock.calls[0]!;
    const pushed = notify.pushNtfy.mock.calls[0]![0];
    expect(msg).toEqual({ ...pushed, body: expect.stringContaining("\nOpen the dashboard for details.\n") });
    expect(pushed.body).not.toContain("Open the dashboard");
    expect([pushed.body.includes("NTFS"), msg.body.includes("NTFS")]).toEqual([true, false]);
    expect(recipients).toEqual(["a@x.test", "b@x.test"]);

    // forceEmail (Stage 5 verify switch): a same-band re-run with the flag mails the current band, pushes nothing.
    notify.sendBandEmail.mockClear();
    notify.pushNtfy.mockClear();
    const forced = await runCycleWith(feeds, store, undefined, { forceEmail: true, notify });
    expect(forced.pushedAt).toBeNull();
    expect(notify.pushNtfy).not.toHaveBeenCalled();
    expect(notify.sendBandEmail).toHaveBeenCalledOnce();
    const [forcedMsg, forcedTo] = notify.sendBandEmail.mock.calls[0]!;
    expect(forcedMsg.title).toBeTruthy();
    expect(forcedTo).toEqual(["a@x.test", "b@x.test"]);
  });

  test("a SUPPRESSED band push (blank NTFY_TOPIC) persists pushed_at null and mails nobody", async () => {
    const notify = fakeNotify({ ntfyPushEnabled: () => false });
    store.subscribers.push("a@x.test");
    const alert = await runCycleWith(criticalFeeds(), store, undefined, { notify });
    expect([alert.level, (await store.getLastAlert())?.pushedAt]).toEqual(["CRITICAL", null]);
    expect(notify.sendBandEmail).not.toHaveBeenCalled();
  });

  test("an INTRADAY cycle with forceEmail (the weekend `?email=force` cron) mails nobody and writes no alert_log row", async () => {
    const notify = fakeNotify();
    store.subscribers.push("a@x.test");
    await runCycleWith(criticalFeeds(), store, undefined, { intraday: true, forceEmail: true, notify });
    expect([store.alerts.length, store.intradayVerdict?.level]).toEqual([0, "CRITICAL"]); // the slot proves the cycle ran
    expect(notify.sendBandEmail).not.toHaveBeenCalled();
  });

  test("a push that only quotes last night's run log mails nobody", async () => {
    store.subscribers.push("a@x.test");
    await runCycleWith(fakeFeeds(), store);
    store.alerts.at(-1)!.degraded = [{ scope: SEED_TAIL_SCOPE, reason: "NTFS aborted", effect: "trace", late: "notify" }];
    const notify = fakeNotify();
    const alert = await runCycleWith(fakeFeeds(), store, undefined, { notify });
    expect(notify.pushNtfy.mock.calls.map(([m]) => m.body.includes("last run's seed tail"))).toEqual([true]);
    expect(alert.pushedAt).toBe(alert.firedAt);
    expect(notify.sendBandEmail).not.toHaveBeenCalled();
  });
});
