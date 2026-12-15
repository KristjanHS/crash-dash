# How it was built

The code is written by a coding agent (Claude Code), working from written plans (kept in the private
working repo, not published here) under the project rules in `.claude/rules/`. I set the goals, review the plans and make the rulings marked `[USER]` in
the code and docs. Five trails follow. Each one gives the problem, what the agent produced, what changed and why, the
quoted diff, and the check that guards it now.

The public history was squashed when the repository went public. Trails 1–4 quote diffs from the private
history, so they do not appear as separate commits here; trail 5's commits are public.

Terms used below: the *band* is the alert level pushed to a phone (OK, WATCH, WARNING, CRITICAL); the
*dial* is the graded danger reading the band is built from. Others are in the [glossary](glossary.md).

## 1. Coverage thresholds that never ran

The problem. `vitest.config.ts` carried per-file coverage thresholds, but CI ran `npm test`, which is not
instrumented. Vitest checks thresholds only on a `--coverage` run, so none of them gated anything.

What the agent did. It moved CI onto one instrumented run. Wiring alone would have turned CI red, because
two rows had rotted while nothing ran them: `src/run.ts` had become a short re-export file whose only
uncovered branch is unreachable under vitest, and `src/fred.ts` branches measured 76.38 against a bar of 85.
The `run.ts` row moved onto the three files its logic had moved to. Two coverage passes, one per vitest
project, were rejected: the second pass overwrites the first pass's map, so files only the first touches
would read 0%. Both reasons sit in a comment above the new step in `.github/workflows/ci.yml`.

```diff
-      - name: Test (unit — integration half self-skips without DB_TESTS=1 + creds)
-        run: npm test
+      - name: Test (unit + coverage gate — integration half self-skips without DB_TESTS=1 + creds)
+        run: npm run coverage -- --silent
```

What changed after review. The comment the agent wrote above the table said every number was "measured at
HEAD minus ~2pp". A review found that false for six cells: `fred.ts` statements measured 94.94 against a
floor of 55. The stable rows were tightened, and the loose ones now say they are loose:

```diff
-        // Each number below is measured-at-HEAD minus ~2pp of headroom — a dropped test
-        // trips it, a covered line added does not.
+        // Rows are measured-at-HEAD minus ~2pp of headroom […] EXCEPT for
+        // the four cells called out as loose floors below. […] When you re-measure, either
+        // move the number or move it into the loose-floor list — never widen the sentence.
-          "src/fred.ts": { statements: 55, branches: 74, functions: 50, lines: 55 },
+          "src/fred.ts": { statements: 92, branches: 74, functions: 98, lines: 95 },
```

What I decided. Every finished change is reviewed by a separate agent that did not write it. That review is
what caught the false comment.

The guard now. The `Test (unit + coverage gate …)` step in `.github/workflows/ci.yml`, and the same thresholds at `make ship`
(`$COV` in `scripts/ship.sh`). The rule for the next re-measure sits in `vitest.config.ts:112-121`.

## 2. The notify-band oracle

The problem. `npm run sim:notify` feeds synthetic indicator states through the production notify path
(family panel, dial, band, notification text) with one scenario per band. It lived outside the test suite,
and its expected bands had already gone stale once without anyone noticing.

What the agent did. It made every scenario check itself, then put the run in CI in dry mode, where it never
sends a push. Each scenario names the exact band it must produce, and a second check holds under any
recalibration: the band never sits below the dial.

```diff
+  // Exact-band oracle: the composed band must equal the scenario's traced value.
+  if (band !== s.expectBand) {
+    throw new Error(`${s.key}: band ${band} ≠ expected ${s.expectBand}`);
+  }
```

```diff
+      - name: Notify-band oracle (exact-band scenarios, dry run)
+        run: npm run sim:notify -- all
```

What I decided. Where the push cuts sit is my call; the repo marks it a `[USER DECISION]`
(`docs/reference.md:41`). The scenario file states the rule for a mismatch: fix the scenario, never the
production code (`scripts/simulate-notify.ts:212-214`).

The guard now. The `Notify-band oracle` step in `.github/workflows/ci.yml`, and `npm run check` runs it on
every local check (`scripts/check.sh`). Its limit is written down: the simulator sets indicator states directly, so it never
touches the cut layer, and a green run proves nothing about a cut change (`.claude/rules/research-probes.md:31`).

## 3. Placeholders the deploy refuses to leave behind

The problem. The browser code, the content-security policy in `vercel.json` and `openapi.yaml` all name the
production database host, its public key and the site's domain. In a public repo those values cannot sit in
git, and a checkout deployed as-is must not ship placeholders to users.

What the agent did. The repo copy holds placeholder tokens. `scripts/stamp-deploy-config.ts` replaces them in
a separate deploy tree after bundling and minifying, and refuses, writing nothing, on a missing key, a declared
file with zero substitutions, any placeholder left over, or a target that is the checkout itself. Two details
are easy to get wrong. The key's placeholder is a token string, not `""`: a string literal survives
minification byte for byte while the variable holding it is renamed. And a shape check on the key is not
enough, because the service-role key is also a JWT starting `eyJ`. So the stamp decodes it:

```diff
+export function assertAnonKeyForHost(anonKey: string, host: string, serviceKey: string | undefined): void {
+  if (serviceKey?.trim() && anonKey === serviceKey.trim())
+    throw new StampRefusal("SUPABASE_ANON_KEY equals SUPABASE_SERVICE_KEY — refusing to publish the service key");
+  if (!anonKey.startsWith("eyJ")) return;
+  const claims = jwtPayload(anonKey);
+  if (!claims) throw new StampRefusal("SUPABASE_ANON_KEY is eyJ… but not a decodable JWT");
+  if (claims.role !== "anon")
+    throw new StampRefusal(`SUPABASE_ANON_KEY is a JWT with role ${JSON.stringify(claims.role)}, not "anon" — refusing to publish it`);
```

What I decided. The repo is public, so no production value goes into git: `.env.example` holds placeholders
only (`docs/reference.md:896`).

The guard now. `scripts/stamp-deploy-config.test.ts` covers each refusal, including a service-role key, another
project's key and a placeholder spelling that no token covers. After a deploy, `scripts/probe-prod-smoke.ts:10` checks that the served
`/supabase-host.js` holds none of the placeholders.

## 4. An index that cannot rot quietly

The problem. `docs/claim-verification.md` lists classes of claim, each with the move that would prove such a
claim false. It was cut down to an index, one `## N` line per class, over topic files in
`docs/claim-verification/`. Other files cite it as `claim-verification.md §N`. If a topic file loses an
ordinal, or two files hold the same one, the cite stops resolving and the index still reads fine.

What the agent did. A review of the cut found that nothing pinned this contract, so the agent wrote
`scripts/check-claim-index.test.ts`. Each index line must route to a file that holds that ordinal or be an
inline tombstone, and no ordinal may appear twice. Index and heading titles are deliberately not compared,
because the cut shortened the index titles on purpose. A floor keeps a broken parse from passing empty:

```diff
+    expect(entries.length, "claim-verification index ordinal census collapsed — is the index still `## N` lines?").toBeGreaterThan(
+      60,
+    );
```

What I decided. A new class goes into the taxonomy only when I ask for one (`docs/claim-verification.md:9`,
`.claude/rules/doc-writing.md:39`). Lessons the agent was not asked to file go into the commit message.

The guard now. The test fails on a changed route ("§56 routes to measurements.md, which has no `## 56`
heading"), a deleted tombstone and a duplicated ordinal.

## 5. A failed publish that printed nothing

The problem. `scripts/publish-calibration-prod.sh` captured the publish step's output and then printed it.
Under `set -euo pipefail`, a failing command substitution inside an assignment exits on the spot, so the
print never ran. A publish that died left only a generic "publish failed" line in the ship log.

What the agent did. The script had just been edited for start-up speed (`5a9d0c957`). The capture bug was
fixed in a separate commit, `fdcff1546`:

```diff
-out="$("${TSX[@]}" scripts/backtest/publish-calibration.ts "$@" 2>&1)"; rc=$?
+# `|| rc=$?`, never `; rc=$?`: under `set -e` a failing substitution in an assignment exits on the spot, so the
+# printf below — the failure's only route into the ship log — would never run.
+rc=0
+out="$("${TSX[@]}" scripts/backtest/publish-calibration.ts "$@" 2>&1)" || rc=$?
```

What I decided. A defect found along the way gets fixed in its own commit in the same session, never closed
out as "pre-existing" (`CLAUDE.md:49`).

The guard now. `scripts/prod-writes-wiring.test.ts` makes its stub tools fail loudly and asserts that a
failed publish exits 1 with the stub's error in its output. Restoring `; rc=$?` turns it red.
