/**
 * Doc-link integrity — every RELATIVE markdown link in `README.md` and the top-level `docs/*.md` pages
 * resolves. A renamed or deleted file (or a renamed heading) leaves every inbound link dangling with no
 * signal: the page still renders, the click 404s on GitHub.
 *
 * Scope: files git knows about (`--cached --others --exclude-standard`), so gitignored local renders
 * (the per-leg md) are never scanned and never count as a link TARGET either — a link into an ignored
 * file is dead on every fresh clone even though it opens locally. `docs/` subdirectories are out of scope.
 *
 * Checked: `[x](path)`, `![x](path)`, `[x](path#anchor)`, `[x](#anchor)` and `[x]: path` definitions;
 * skipped: any `scheme:` target (http, https, mailto, …). Links inside fenced code blocks and inline code
 * spans are not links and are ignored. An anchor must match a heading slug (GitHub's rule: lowercase,
 * punctuation and emoji dropped, spaces → `-`, `-N` for repeats) or an explicit `<a id|name>` in the
 * target `.md`; anchors into non-markdown targets are not checked.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Repo files: `git ls-files`, or a walk minus node_modules in ship.sh's `git archive` check tree (no .git). */
const repoFiles = (): string[] =>
  existsSync(join(REPO_ROOT, ".git"))
    ? execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: REPO_ROOT, encoding: "utf8" }).split("\0")
    : readdirSync(REPO_ROOT, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile() && !/(^|\/)node_modules(\/|$)/.test(d.parentPath))
        .map((d) => posix.relative(REPO_ROOT, join(d.parentPath, d.name)));

export interface Link {
  line: number;
  target: string;
}

/** `[1-based line, text]` for every line OUTSIDE a fenced code block (fence lines themselves dropped). */
function proseLines(md: string): [number, string][] {
  const out: [number, string][] = [];
  let fence: string | null = null;
  md.split("\n").forEach((raw, i) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)?.[1]?.charAt(0);
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker === fence) fence = null;
    } else if (fence === null) out.push([i + 1, raw]);
  });
  return out;
}

/** Relative link targets in one markdown body, with 1-based line numbers. */
export function extractLinks(md: string): Link[] {
  const out: Link[] = [];
  for (const [lineNo, raw] of proseLines(md)) {
    const line = raw.replace(/(`+)[\s\S]*?\1/g, (m) => " ".repeat(m.length));
    const push = (t: string | undefined) => {
      if (t === undefined) return;
      const target = t.startsWith("<") && t.endsWith(">") ? t.slice(1, -1) : t;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(target)) out.push({ line: lineNo, target });
    };
    for (const m of line.matchAll(/\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) push(m[1]);
    // A definition is the destination plus an optional title and NOTHING else (`[USER]: MU + …` is prose).
    push(/^\s{0,3}\[[^\]]+\]:\s*(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/.exec(line)?.[1]);
  }
  return out;
}

// U+FE0F (emoji variation selector) + U+200D (ZWJ), built from code points so the source stays visible.
const INVISIBLE_JOINERS = new RegExp(`[${String.fromCharCode(0xfe0f, 0x200d)}]`, "g");

/** GitHub heading slug: lowercase, drop everything but letters/marks/digits/`_`/space/`-`, spaces → `-`. */
export function slug(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // link / image → its text
    .replace(/<[^>]+>/g, "") // inline HTML
    .replace(/[`*~]/g, "") // code / emphasis markers (`_` survives: GitHub keeps it)
    .replace(INVISIBLE_JOINERS, "") // emoji variation selector / ZWJ (a mark, but GitHub drops it)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "")
    .replace(/ /g, "-");
}

/** Every anchor a markdown body exposes: heading slugs (with `-N` repeat suffixes) + explicit `<a id|name>`. */
export function anchorsOf(md: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const [, raw] of proseLines(md)) {
    for (const m of raw.matchAll(/<a\s[^>]*\b(?:id|name)=["']([^"']+)["']/gi)) if (m[1] !== undefined) out.add(m[1]);
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(raw)?.[1];
    if (heading === undefined) continue;
    const base = slug(heading);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n === 0 ? base : `${base}-${n}`);
  }
  return out;
}

/** Dead links across `files` (repo-relative), resolved against the `known` repo-relative path set. */
export function deadLinks(files: string[], read: (p: string) => string, known: Set<string>): string[] {
  const dirs = new Set<string>();
  for (const p of known) for (let d = posix.dirname(p); d !== "."; d = posix.dirname(d)) dirs.add(d);
  const anchorCache = new Map<string, Set<string>>();
  const anchors = (p: string): Set<string> => {
    const hit = anchorCache.get(p);
    if (hit) return hit;
    const fresh = anchorsOf(read(p));
    anchorCache.set(p, fresh);
    return fresh;
  };
  const dead: string[] = [];
  for (const file of files) {
    for (const { line, target } of extractLinks(read(file))) {
      const hashAt = target.indexOf("#");
      const pathPart = (hashAt < 0 ? target : target.slice(0, hashAt)).replace(/\?.*$/, "");
      const anchor = hashAt < 0 ? "" : decodeURIComponent(target.slice(hashAt + 1));
      let resolved = file;
      if (pathPart !== "") {
        resolved = posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(pathPart))).replace(/\/$/, "");
        if (resolved.startsWith("..") || !(known.has(resolved) || dirs.has(resolved) || resolved === ".")) {
          dead.push(`${file}:${line} → ${target}`);
          continue;
        }
      }
      if (anchor !== "" && resolved.endsWith(".md") && known.has(resolved) && !anchors(resolved).has(anchor)) {
        dead.push(`${file}:${line} → ${target} (no such heading)`);
      }
    }
  }
  return dead;
}

describe("doc links: every relative link in README.md + docs/*.md resolves", () => {
  it("the extractor and anchor rule fire on dead targets and spare live / external / code-span ones", () => {
    const known = new Set(["README.md", "docs/a.md", "docs/b.md", "src/x.ts"]);
    const body: Record<string, string> = {
      "docs/a.md": [
        "# Top",
        "## 🎯 What it is (and isn't)",
        "## Repeat",
        "## Repeat",
        "## \u{1F5FA}\u{FE0F} Map", // emoji + variation selector, as GitHub renders `🗺️`
        "[ok](b.md) [ok](../src/x.ts) [ok](../src) [ok](#-what-it-is-and-isnt) [ok](#repeat-1) [ok](#-map)",
        "[ok](https://example.com/nope.md) [ok](mailto:a@b.c) `[skip](gone.md)` [ok](<b.md> \"t\")",
        "```",
        "[skip](gone.md)",
        "```",
        "[dead](gone.md) ![dead](img/x.png) [dead](b.md#nope) [dead](#missing) [dead](../../out.md)",
        "[ref]: missing-ref.md",
        "[USER]: prose + more.md words",
      ].join("\n"),
      "docs/b.md": "# B",
    };
    const dead = deadLinks(["docs/a.md"], (p) => body[p] ?? "", known);
    expect(dead).toEqual([
      "docs/a.md:11 → gone.md",
      "docs/a.md:11 → img/x.png",
      "docs/a.md:11 → b.md#nope (no such heading)",
      "docs/a.md:11 → #missing (no such heading)",
      "docs/a.md:11 → ../../out.md",
      "docs/a.md:12 → missing-ref.md",
    ]);
  });

  it("no dead links in the repo's reader docs", () => {
    const known = new Set(
      repoFiles().filter((p) => p !== "" && existsSync(join(REPO_ROOT, p))),
    );
    const files = [...known].filter((p) => p === "README.md" || /^docs\/[^/]+\.md$/.test(p)).sort();
    // Vacuity anchor: the scan must reach the entry pages, and they must carry links.
    expect(files).toEqual(expect.arrayContaining(["README.md", "docs/README.md"]));
    const read = (p: string) => readFileSync(join(REPO_ROOT, p), "utf8");
    expect(extractLinks(read("docs/README.md")).length).toBeGreaterThan(0);
    expect(deadLinks(files, read, known)).toEqual([]);
  });
});
