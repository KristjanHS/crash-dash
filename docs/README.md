# Docs map

One line per page or group. New to the terms? Read the [glossary](glossary.md) first. Three words recur
everywhere: a *leg* is one step of the nine-step risk ladder (aggressive equities down to cash), the *dial*
is the graded danger reading that the indicator families roll up into, and the *band* is the alert level
pushed to a phone (OK, WATCH, WARNING, CRITICAL).

## Start here

- [architecture.md](architecture.md): the daily run as one diagram, plus the decisions behind it.
- [how-it-was-built.md](how-it-was-built.md): worked trails. What the coding agent produced, what changed, and the check that now guards it.
- [glossary.md](glossary.md): plain-English terms, from credit spreads to Green/Amber/Red and the ladder.
- [running.md](running.md): running it locally, the ports your own data feed plugs into, scheduled jobs and signing in.
- [notifications.md](notifications.md): one phone push, decoded line by line.
- [indicators.md](indicators.md): how a raw number becomes a traffic light, and the founding indicator set.
- [scoring.md](scoring.md): from traffic lights to the alert band, the escalator floors, and when a push fires.

## Design and reference

- [bigtech-crash-dashboard-design-v4.md](bigtech-crash-dashboard-design-v4.md): the design document. The code cites its numbered sections as `v4 §X.Y`; its header marks which sections are retired.
- [dial-logic-explainer.md](dial-logic-explainer.md): the dial's four core calculations, one diagram each.
- [reference.md](reference.md): cross-file invariants, live constraints and the prod runbook. Index it with `grep -n '^## '`.
- [data-licensing.md](data-licensing.md): where each feed comes from, what the code stores, and how to credit each provider.
- [indicator-cut-provenance.md](indicator-cut-provenance.md): why each indicator's Green/Amber/Red cut sits where it does. The values live in `src/registry.ts`.
- [member-weight-provenance.md](member-weight-provenance.md): the same record for the hand-set weight and timing tables in `src/danger-ladder.ts`.

## Verification

- [claim-verification.md](claim-verification.md): an index of claim classes, each naming the move that would prove such a claim false. The bodies live in [claim-verification/](claim-verification/), and `scripts/check-claim-index.test.ts` fails when an index line stops resolving.

## Research notes

- [2026-07-21-leading-vs-confirming-indicator-research.md](2026-07-21-leading-vs-confirming-indicator-research.md): handling an early-reacting member inside a confirming family.
- [2026-08-29-sp500-and-sp-it-top5-timing-research.md](2026-08-29-sp500-and-sp-it-top5-timing-research.md): retuning the top indicators for the S&P 500 and S&P IT legs.
- [2026-09-22-lytr-commodity-top-indicators-research.md](2026-09-22-lytr-commodity-top-indicators-research.md) and [2026-10-01-commodities-bear-triggers-research.md](2026-10-01-commodities-bear-triggers-research.md): the commodities leg.
- [2026-09-29-xdev-value-top-indicators-research.md](2026-09-29-xdev-value-top-indicators-research.md): the world value leg.
- [2026-10-01-staples-bear-triggers-research.md](2026-10-01-staples-bear-triggers-research.md): the staples leg.
- [bubble-historical-cases.md](bubble-historical-cases.md): dated timelines of past bubbles, kept to sanity-check hand-set priors.
- [iran-crisis-playbook.md](iran-crisis-playbook.md): the asset map and stage ladder behind the manual geopolitical flags in `config.json`.

## Plans and open work

- [plans/](plans/): open plans, one per piece of work. Closed plans move to [plans/archive/](plans/archive/).
- [backlog.md](backlog.md): open follow-ups, each with the command that shows it is fixed.
- [adding-an-indicator.md](adding-an-indicator.md): a stub. Its content moved into `reference.md`.

## Outside docs/

- `src/`: the engine. The source map table in [`CLAUDE.md`](../CLAUDE.md) names each file's role.
- `api/`: the Vercel handlers, one cron and the read API. The contract is [`openapi.yaml`](../openapi.yaml).
- `public/`: the served pages. `scripts/`: probes, backfills, deploy and CI helpers.
- `supabase/migrations/`: the database schema, one forward-only migration per change.
- `.claude/rules/`: the project rules the coding agent loads by file path.
