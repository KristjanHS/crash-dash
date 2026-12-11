# crash-dash

A daily market-danger gauge that says which risk-ladder rung to hold.

[![CI](https://github.com/KristjanHS/crash-dash/actions/workflows/ci.yml/badge.svg)](https://github.com/KristjanHS/crash-dash/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/KristjanHS/crash-dash/badge)](https://scorecard.dev/viewer/?uri=github.com/KristjanHS/crash-dash)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![The live overview page: the danger chain from score to band, above the seven family cards](docs/img/overview.png)

## Quick start

Needs Node 24 (`.nvmrc`).

```bash
git clone https://github.com/KristjanHS/crash-dash.git && cd crash-dash
npm ci
npm run preview    # the pages on mock data: http://localhost:4321/overview
npm run check      # typecheck, lint, unit tests, notify-band oracle
```

A real scoring run (`npm start`) also needs Docker for the local Supabase stack: [docs/running.md](docs/running.md).

## What it does

- Scores each indicator in the registry (`ALL_INDICATORS`, `src/registry.ts`) GREEN, AMBER or RED once
  per weekday after the US close, from free public feeds: FRED, the US Treasury, the Fed and the ECB.
- Groups the indicators into seven danger families: credit, rates and curve, volatility, cross-asset,
  trend and breadth, valuation and inflation, geopolitics.
- Rolls the firing families into a danger dial that picks one rung of a nine-rung risk ladder, from
  aggressive equities (rung 1, semiconductors) down to defensive staples (rung 9), with a cash breaker
  that steps off the ladder entirely.
- Pushes an alert band (OK, WATCH, WARNING, CRITICAL) to a phone through ntfy, and by email, when the band
  rises, the held rung changes, or a WARNING or worse has stood for 7 days.
- Serves the reading on a public page (`/overview`) and a read API (`openapi.yaml`). It never trades;
  an alert means "look closer".

## How it works

A Vercel cron (`vercel.json`) runs one cycle: fetch the feeds, score each indicator, roll the scores up
into families, read the dial, compose the band, then push and store the result in Supabase. The decision
core (`src/run-core.ts`) is pure, so a test drives the whole chain without a network or a database.
The diagram and the decisions behind it are in [docs/architecture.md](docs/architecture.md).

The least obvious decision is that the alert band and the position are two separate machines. The band is
`max(lagged dial band, escalator floors)`, so confirmed credit stress, a geopolitical flag or the cash
breaker can make the phone louder. The rung you hold comes from the dial's own rung window and never reads
those floors. A loud band does not move the position by itself.

More detail: [running it](docs/running.md), [decoding a notification](docs/notifications.md),
[indicators tracked](docs/indicators.md), [how the score works](docs/scoring.md), [glossary](docs/glossary.md).

## Live deployment

The live deployment at [crash-dash-pearl.vercel.app](https://crash-dash-pearl.vercel.app) reads
licence-restricted data feeds that this tree refuses (`REFUSED_SERIES`).

The live dashboard reads credit spreads (HY, IG, CCC and EM option-adjusted spreads) and volatility indices from data owners who do not allow redistribution, so the public API leaves their numbers out: `value` and `delta20` are null and the row carries `redacted: true`. Each row's GREEN/AMBER/RED state is still the real score computed from the real number, and those states feed the alert band, so a CRITICAL band with null credit values is a genuine reading, not a missing feed. This public tree refuses those series (`REFUSED_SERIES`), so a local run degrades them instead.

The screenshot is the live `/overview` at a 1280×800 viewport, captured by `npm run shot:readme`.

## How it was built

**What agents wrote.** Claude Code writes the code from written plans under the rules in `.claude/rules/`.
When it got things wrong, it was mostly in prose about the code. Wiring the coverage thresholds into CI,
it wrote a comment saying every threshold sat about 2 points under the measured value; a review found six
cells where that was false, one of them a floor of 55 against a measured 94.94. The comment now names its
loose cells, and the rule for the next re-measure sits beside the table.

**What a human verified.** I set the goals, review the plans and make the calls marked `[USER]` in the
code and docs.

**How it is checked.** Every finished change is reviewed by a separate agent that did not write it
(the [reviewer definition](https://github.com/KristjanHS/claudeconf/blob/main/.claude/agents/code-reviewer.md) is in claudeconf).
What worked best was asking the agent to turn a claim into a check that can fail: the notify-band
simulator asserts the exact band for every scenario in CI, and the deploy step decodes the database key
and refuses to publish anything but the public one. `npm run check` re-runs the local gates, [Tests](#tests)
lists what CI gates on, and a hook (`.claude/hooks/guard-ask.sh`) warns the agent before it edits a gate.

The worked trails, each with its diff and the check that guards it now, are in
[docs/how-it-was-built.md](docs/how-it-was-built.md). The method behind the agent setup lives in [claudeconf](https://github.com/KristjanHS/claudeconf).

For engineering managers: this repo is one worked example of the
[delivery process](https://github.com/KristjanHS/claudeconf/blob/main/docs/delivery-process.md) I describe in
claudeconf; the [measurements](https://github.com/KristjanHS/claudeconf/blob/main/docs/measurements/README.md) are there too.

Outcomes, as shares of the commits an agent co-authored, from this repo's git history up to this
README's last edit (`node scripts/outcome-stats.mjs`; `scripts/outcome-stats.test.ts` checks each figure against that history, locally: CI's shallow clone skips it):

| Outcome | Share | Definition |
|---|---|---|
| Agent commits later reverted | 1% | non-merge commits with a `Co-Authored-By: Claude` trailer that a later `Revert` commit undoes |
| Agent commits that fix a review finding | 1% | the same commits whose subject is a `fix:` that names a review |

## Tests

```bash
npm run check
```

CI (`.github/workflows/ci.yml`) runs on code pushes to main, every pull request and once a week. It gates
on `tsc --noEmit`, type-aware ESLint, a repo lint (`lint:backfill-years`), the vitest suite under the per-file coverage thresholds in `vitest.config.ts`,
and the notify-band oracle (`npm run sim:notify -- all`, a dry run that never pushes). The database-backed
integration suite runs separately (`.github/workflows/integration.yml`, manual dispatch).

<!-- agentic-stats:start -->
| CI gate | Workflow | Runs on |
|---|---|---|
| CI | [`ci.yml`](.github/workflows/ci.yml) | pull_request, push |
| gitleaks | [`gitleaks.yml`](.github/workflows/gitleaks.yml) | pull_request, push |
| Scorecard supply-chain security | [`scorecard.yml`](.github/workflows/scorecard.yml) | push |

CI gates: workflows triggered on push / pull_request / merge_group; schedule- or dispatch-only ops jobs excluded; one that runs only on push checks a change after it is pushed and cannot block it.
<!-- agentic-stats:end -->

## Limitations

- It only notifies. It never places a trade, and an alert means "look closer", not "sell".
- The geopolitical flags are set by hand in `config.json` and change only on a redeploy; only the oil-shock
  check on that channel is automatic.
- The database-backed integration suite is not a CI gate: `integration.yml` runs on manual dispatch
  only, so a push to main is checked by the unit suite and the notify-band oracle alone.
- A local run has no credit-spread, volatility-index or daily ETF/index-close source, so every indicator
  built on those (`REFUSED_SERIES`, `NoFreeSourceError`) degrades.
- One run per weekday at 22:00 UTC plus Saturday 05:00 UTC (`vercel.json`), so the band trails an
  intraday move by up to a trading day.
- A worse indicator state confirms on the same close (only an improvement waits 2 clean closes,
  `CONFIRM_TIERS`), so a one-day blip can raise WATCH.
- Only the indicators keyed in `CALIB_MAP` (`src/domain-cuts.ts`) carry a measured cut; every other
  cut-line is a hand-set prior.
- It cannot warn ahead of a crash that shows nothing first in credit, rates, volatility or trend.

## License

MIT, see [LICENSE](LICENSE).
