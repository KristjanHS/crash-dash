import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { DegradeEvent } from "../src/store.js";
import { degradedLines } from "./trace-fired.js";

// A `note` event is no fallback: neither reader of a run's `degraded` column may report it as one.
const NOTE: DegradeEvent = { scope: "[x] note", reason: "n", effect: "trace", kind: "note" };
const REAL: DegradeEvent[] = [
  { scope: "[x] trace", reason: "a", effect: "trace" },
  { scope: "[x] no source", reason: "b", effect: "notify", kind: "no-free-source" },
];

it("trace-fired.ts counts and lists every event but a note", () => {
  expect(degradedLines([NOTE, ...REAL])).toEqual([
    "  degraded   = 2 feed(s) fell back to a stored/proxy vintage:",
    "      - [x] trace :: a",
    "      - [x] no source :: b",
  ]);
  expect(degradedLines([NOTE])).toEqual(["  degraded   = [] — every feed was LIVE this run"]);
});

/** smoke-cron.sh's own `run_degrades`, with `curl` answering one row that holds `degraded`. */
function runDegrades(degraded: DegradeEvent[] | null): string {
  const fn = /^run_degrades\(\) \{[^]*?^\}$/m.exec(readFileSync(new URL("./smoke-cron.sh", import.meta.url), "utf8"))![0];
  const r = spawnSync("bash", ["-c", `curl() { printf '%s' "$ROW"; }\n${fn}\nrun_degrades 2026-03-05T22:55:00+00:00`], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ROW: JSON.stringify([{ degraded }]), SUPABASE_URL: "http://x.test", SUPABASE_SERVICE_KEY: "k" },
  });
  return r.stdout;
}

it("smoke-cron.sh warns on every event but a note", () => {
  expect(runDegrades([NOTE, ...REAL])).toBe("[x] trace\n[x] no source\n");
  expect(runDegrades([NOTE])).toBe("");
  expect(runDegrades(null)).toBe("");
});
