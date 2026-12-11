/**
 * README.md's outcome rows equal `scripts/outcome-stats.mjs` over the history before README.md's last edit
 * (HEAD while README.md has uncommitted edits), so unrelated commits never stale them; editing README.md
 * refreshes them. Skipped on a shallow clone (CI): the shares need the full history.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// @ts-expect-error — ESM script without a .d.ts; the surface is one function
import { rows } from "./outcome-stats.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args: string[]): string => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
const fullHistory = existsSync(join(REPO_ROOT, ".git")) && git("rev-parse", "--is-shallow-repository").trim() === "false";

function statsRev(): string {
  if (git("status", "--porcelain", "--", "README.md")) return "HEAD";
  return `${git("log", "-1", "--format=%H", "--", "README.md").trim()}^`;
}

describe.skipIf(!fullHistory)("README outcome table", () => {
  it("each row equals scripts/outcome-stats.mjs over the history before README.md's last edit", () => {
    const rev = statsRev();
    const want = rows(rev) as Record<string, string>;
    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    expect(Object.keys(want).length, "scripts/outcome-stats.mjs printed no rows").toBeGreaterThan(0);
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const got = Object.fromEntries(
      Object.keys(want).map((label) => [label, new RegExp(`^\\| ${escape(label)} \\| ([^|]+?) \\|`, "m").exec(readme)?.[1]]),
    );
    expect(got, `README.md rows vs \`node scripts/outcome-stats.mjs ${rev}\``).toEqual(want);
  });
});
