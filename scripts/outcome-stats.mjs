#!/usr/bin/env node
// README outcome-table figures from git history: node scripts/outcome-stats.mjs [REV]
// An agent commit is a non-merge commit with a `Co-Authored-By: Claude` trailer. Figures are ratios only:
// no commit counts, sizes or dates leave this script. scripts/outcome-stats.test.ts pins README.md's rows to it.
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT = /^co-authored-by:\s*claude\b/im;
const REVERTS_SHA = /This reverts commit ([0-9a-f]{7,40})/g;
const REVERT_SUBJECT = /^Revert "(.*)"$/;
const FIX = /^fix(\([^)]*\))?!?:/i;
const REVIEW = /\breview\b/i;

export function pct(n, d) {
  const p = (100 * n) / d;
  if (n === 0 || n === d) return `${n === 0 ? 0 : 100}%`;
  return p < 0.5 ? "under 1%" : p >= 99.5 ? "over 99%" : `${Math.floor(p + 0.5)}%`;
}

/** @returns {Record<string, string>} label -> share; empty when the history has no agent commit */
export function rows(rev = "HEAD") {
  const log = execFileSync("git", ["-C", REPO, "log", "--format=%H%x1f%P%x1f%s%x1f%B%x1e", rev], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const commits = log
    .split("\x1e")
    .filter((c) => c.trim())
    .map((c) => c.replace(/^\n+|\n+$/g, "").split("\x1f"));
  const shas = new Set(commits.flatMap(([, , , body]) => [...body.matchAll(REVERTS_SHA)].map((m) => m[1])));
  const subjects = new Set(commits.map(([, , subj]) => REVERT_SUBJECT.exec(subj)?.[1]).filter(Boolean));
  const agent = commits.filter(([, parents, , body]) => !parents.includes(" ") && AGENT.test(body));
  if (agent.length === 0) return {};
  const reverted = agent.filter(([h, , s]) => subjects.has(s) || [...shas].some((x) => h.startsWith(x)));
  const reviewFixes = agent.filter(([, , s]) => FIX.test(s) && REVIEW.test(s));
  return {
    "Agent commits later reverted": pct(reverted.length, agent.length),
    "Agent commits that fix a review finding": pct(reviewFixes.length, agent.length),
  };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  for (const [label, value] of Object.entries(rows(process.argv[2]))) console.log(`${label}: ${value}`);
}
