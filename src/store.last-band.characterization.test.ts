import { describe, expect, test } from "vitest";
import { SupabaseStore, type LastBandField } from "./store.js";

// Characterization of `getLastBand` / `getLastBandBefore` (and the private `alert_log` newest-non-null reads
// they route to) over a DB-free recording client: the exact PostgREST chain each call builds, the row key the
// value is read from, and the empty / null-data / error outcomes. The DB-backed behaviour (degraded-row skip,
// same-day cutoff) stays in `store.contract.test.ts` / `store.run-history.test.ts`; this pins the query shape.

type Reply = { data: unknown; error: { message: string } | null };

/** A thenable query builder: every method call is logged as `[method, ...args]`; awaiting it yields `reply`. */
function recordingClient(reply: Reply): { client: unknown; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["from", "select", "not", "lt", "is", "order", "limit"]) {
    builder[m] = (...args: unknown[]) => {
      calls.push([m, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (r: Reply) => unknown) => resolve(reply);
  return { client: builder, calls };
}

// Every candidate key the value could be read from carries a distinct marker, so the snapshot shows WHICH key won.
const ROW = { val: "from-val", slow_band: "from-slow_band", bottom_state: "from-bottom_state", dial_band: "from-dial_band" };
const REPLIES: Record<string, Reply> = {
  row: { data: [ROW], error: null },
  empty: { data: [], error: null },
  nullData: { data: null, error: null },
  error: { data: null, error: { message: "boom" } },
};
const FIELDS: LastBandField[] = ["slowBand", "bottomState", "dialBand"];

async function run(reply: Reply, call: (s: SupabaseStore) => Promise<string | null>): Promise<{ calls: unknown[][]; out: unknown }> {
  const { client, calls } = recordingClient(reply);
  const store = new SupabaseStore("http://127.0.0.1:1", "unused-key");
  (store as unknown as { client: unknown }).client = client;
  let out: unknown;
  try {
    out = { value: await call(store) };
  } catch (e) {
    out = { threw: (e as Error).message };
  }
  return { calls, out };
}

describe("getLastBand / getLastBandBefore - characterization (query chain + outcome per field and reply)", () => {
  for (const field of FIELDS) {
    for (const [name, reply] of Object.entries(REPLIES)) {
      test(`getLastBand(${field}) / ${name}`, async () => {
        expect(await run(reply, (s) => s.getLastBand(field))).toMatchSnapshot();
      });
      test(`getLastBandBefore(${field}, 2026-07-16) / ${name}`, async () => {
        expect(await run(reply, (s) => s.getLastBandBefore(field, "2026-07-16"))).toMatchSnapshot();
      });
    }
  }
});
