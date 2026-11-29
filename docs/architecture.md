# Architecture

One scoring run, end to end. A Vercel cron calls it after the US close on weekdays (22:00 UTC) and once
on Saturday morning (`vercel.json`). Terms: an *indicator* scores Green, Amber or Red; related indicators
form a *family*; the families roll up into the *dial*; the dial and a set of escalator floors give the
*band* (OK, WATCH, WARNING, CRITICAL) that is pushed. More in the [glossary](glossary.md).

```mermaid
flowchart LR
  cron["api/cron/run.ts"] --> cycle["run-cycle.ts<br/>IO shell"]
  subgraph feeds["Feeds"]
    fred["fred.ts<br/>FRED spreads, yields"]
    prices["prices.ts<br/>daily closes"]
    euro["ecb.ts · bundesbank.ts<br/>treasury.ts"]
  end
  cycle --> feeds
  feeds --> scoring["registry-*.ts → scorers-*.ts → domain-*.ts<br/>each indicator Green / Amber / Red"]
  scoring --> panel["families.ts<br/>computeFamilyPanel"]
  panel --> dial["t1dial.ts<br/>computeT1Dial"]
  panel --> danger["danger-engine.ts<br/>computeField: which leg to hold"]
  dial --> band["alert-band.ts<br/>band = max(lagged dial, escalator floors)"]
  scoring -->|"escalator floors"| band
  band --> core["run-core.ts<br/>assembleRun"]
  danger --> core
  core --> push["run-cycle-push.ts → ntfy.ts<br/>phone push"]
  core --> persist["run-cycle-persist.ts → store.ts<br/>Supabase"]
  persist --> api["api/status.ts + read API<br/>api/*.ts"]
  api --> pages["public/*.html<br/>overview, lab, exposure"]
```

`run-core.ts` is pure: it takes the scored readings and returns the band, the notification and the rows to
store. Everything that touches the network sits in the `run-cycle-*.ts` stages around it, so a test can
drive the whole decision without a feed or a database.

## Decisions

| Decision | Rejected alternative | Where it is pinned |
|---|---|---|
| The dial sets the band's floor. Escalators (confirmed credit stress, geopolitical flags, the cash signal) can lift it higher | Band equals the dial, so nothing outside the dial could lift a calm reading | `src/alert-band.floors.test.ts` |
| The band falls slowly: a lower dial reading must hold for two closes before the band drops | Drop the same day the dial drops | `DE_ESCALATION_DAYS`, `src/alert-band.ts` |
| The pushed band and the displayed regime use two cut sets, identical today | One shared cut set, so moving a push threshold would relabel the dial | `NOTIFY_REGIME_CUTS`, `src/families.ts` |
| Exactly eight API handlers. New views extend an existing response | One handler per view, which breaches the free plan's 12-function cap and fails the deploy while the build stays green | `api/deploy-budget.test.ts` |
| The repo holds placeholders for the prod host and keys. The deploy stamps a copy of the tree and refuses on any leftover | Real values in git, or a checkout deployed as-is | `scripts/stamp-deploy-config.ts` |

## What the diagram leaves out

- Intraday runs: a daytime pass that stores in-progress prices for the charts and pushes nothing (`src/intraday.ts`).
- The re-entry ladder legs (`eufin`, `value`, `semis`, `spit`, `sp500`), refreshed by an agent run per leg
  (`src/ladder-run.ts`, `public/<leg>.json`).
- Degraded inputs: a series with no free source falls back and logs the miss to the run's degrade trace
  (`src/no-free-source.ts`, [data-licensing.md](data-licensing.md)).
