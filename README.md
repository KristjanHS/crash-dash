# crash-dash

A daily market-danger gauge that says which risk-ladder rung to hold.

[![CI](https://github.com/KristjanHS/crash-dash/actions/workflows/ci.yml/badge.svg)](https://github.com/KristjanHS/crash-dash/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/KristjanHS/crash-dash/badge)](https://scorecard.dev/viewer/?uri=github.com/KristjanHS/crash-dash)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

crash-dash scores how dangerous markets look right now, from free public data on credit, interest rates,
inflation and oil. It boils that down to three things: a danger score, an alert level from OK to CRITICAL, and
which rung to hold on a nine-step ladder from aggressive to defensive equities. A rung is one group of
stocks: rung 1 is semiconductors, rung 5 the S&P 500, rung 9 consumer staples. As danger rises, it says to
step down the ladder, for example from semiconductors to the S&P 500. It sends an alert to a phone
or by email when the level rises or the rung changes. It never trades; an alert means "look closer".

## ▶ [Open the live app](https://crash-dash-pearl.vercel.app/overview)

No account needed. It shows today's alert level, which of the seven danger families are firing, and what
lifted the level. Scored after each weekday's US close.

[![The families board cycling through illustrative states: the regime and danger score above the seven family cards, the fed cards fading between their bands as a rates scare and then credit stress come and go, the rest showing no feed](docs/img/families.gif)](https://crash-dash-pearl.vercel.app/overview)

[![The danger ledger further down the same page, cycling through illustrative states: one row per sleeve, re-sorting by its own danger score as the signal cells change, with the held position stepping from Semis to safer legs (Value, then Staples) and its reasoning expanded beneath it](docs/img/danger-ledger.gif)](https://crash-dash-pearl.vercel.app/overview)

[![Indicator detail for the S&P IT leg: its indicators stacked most important first, each with its alert thresholds and a band strip of past states](docs/img/indicator-detail.png)](https://crash-dash-pearl.vercel.app/overview)

## Quick start

Needs Node 24 (`.nvmrc`).

```bash
git clone https://github.com/KristjanHS/crash-dash.git && cd crash-dash
npm ci
npm run preview    # the pages on mock data: http://localhost:4321/overview (holds the terminal; Ctrl+C stops it)
npm run check      # in a second terminal: typecheck, lint, unit tests, notify-band oracle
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
- Serves the reading on a public page (`/overview`) and a read API (`openapi.yaml`).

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

## How it was built

**What agents wrote.** Claude Code writes the code from written plans under the rules in `.claude/rules/`.
When it got things wrong, it was mostly in prose about the code. Wiring the coverage thresholds into CI,
it wrote a comment saying every threshold sat about 2 points under the measured value; a review found six
cells where that was false, one of them a floor of 55 against a measured 94.94. The comment now names its
loose cells, and the rule for the next re-measure sits beside the table.

**What a human verified.** I set the goals, review the plans and make the calls marked `[USER]` in the
code and docs.

**How it is checked.** Every finished change is reviewed by [a separate agent](https://github.com/KristjanHS/claudeconf/blob/main/.claude/agents/code-reviewer.md)
that did not write it.
What worked best was asking the agent to turn a claim into a check that can fail: the notify-band
simulator asserts the exact band for every scenario in CI, and the deploy step decodes the database key
and refuses to publish anything but the public one. `npm run check` re-runs the local gates, [Tests](#tests)
lists what CI gates on, and a hook (`.claude/hooks/guard-ask.sh`) warns the agent before it edits a gate.

The worked trails, each with its diff and the check that guards it now, are in
[docs/how-it-was-built.md](docs/how-it-was-built.md). They follow the same plan, review and gate loop as
every other change.

**For engineering managers:** this repo is one worked example of the
[delivery process](https://github.com/KristjanHS/claudeconf/blob/main/docs/delivery-process.md) described in
claudeconf; its [measurements](https://github.com/KristjanHS/claudeconf/blob/main/docs/measurements/README.md) are there too.

Outcomes, as shares of the commits an agent co-authored since the repository went public, up to this
README's last edit. The earlier history is squashed into one commit, so the review fixes in trails 1 and 4
of [docs/how-it-was-built.md](docs/how-it-was-built.md) are not counted.
`node scripts/outcome-stats.mjs` computes them from the git history, and `scripts/outcome-stats.test.ts` checks
the table against it. That test runs only locally, because CI's shallow clone lacks the history.

| Outcome | Share | Definition |
|---|---|---|
| Agent commits later reverted | 1% | non-merge commits with a `Co-Authored-By: Claude` trailer that a later `Revert` commit undoes |
| Agent commits that fix a review finding | 1% | the same commits whose subject is a `fix:` that names a review, so it undercounts |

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
  only, so CI does not check a push to main against a database.
- The code has no credit-spread, volatility-index, CAPE or daily ETF/index-close source, so every indicator
  built on those (`REFUSED_SERIES`, `NoFreeSourceError`) degrades. Four of the seven families have no live
  indicator that counts toward the score: volatility, cross-asset, trend and breadth, valuation and inflation.
- One run per weekday at 22:00 UTC plus Saturday 05:00 UTC (`vercel.json`), so the band trails an
  intraday move by up to a trading day.
- A worse indicator state confirms on the same close (only an improvement waits 2 clean closes,
  `CONFIRM_TIERS`), so a one-day blip can raise WATCH.
- Only the indicators keyed in `CALIB_MAP` (`src/domain-cuts.ts`) carry a measured cut; every other
  cut-line is a hand-set prior.
- It cannot warn ahead of a crash that shows nothing first in credit, rates, volatility or trend.

## License

MIT, see [LICENSE](LICENSE).
