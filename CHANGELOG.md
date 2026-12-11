# Changelog

Notable changes to crash-dash, newest release first.

## v0.1.0

First tagged release. Everything below is in it.

### Scoring engine

- Scores each indicator in the registry (`ALL_INDICATORS`, `src/registry.ts`) GREEN, AMBER or RED from free
  public feeds: FRED, the US Treasury, the Fed and the ECB.
- Groups the indicators into seven danger families: credit, rates and curve, volatility, cross-asset, trend
  and breadth, valuation and inflation, geopolitics.
- Rolls the firing families into a danger dial that picks one rung of a nine-rung risk ladder, from
  aggressive equities down to defensive staples, with a cash breaker that steps off the ladder.
- Keeps the alert band and the held rung as two separate machines: escalator floors can raise the band,
  but the rung comes from the dial's own rung window and never reads those floors.
- A worse indicator state confirms on the same close; an improvement waits for clean closes
  (`CONFIRM_TIERS`).
- The decision core (`src/run-core.ts`) is pure, so a test drives the whole chain without a network or a
  database.

### Runs and alerts

- A Vercel cron (`vercel.json`) runs one cycle on weekdays after the US close, plus a Saturday run: fetch,
  score, roll up, read the dial, compose the band, then push and store the result in Supabase.
- Pushes the alert band (OK, WATCH, WARNING, CRITICAL) to a phone through ntfy, and by email, when the band
  rises, the held rung changes, or a WARNING or worse keeps standing.
- Geopolitical flags are set by hand in `config.json`; the oil-shock check on that channel is automatic.
- It only notifies. It never places a trade.

### Pages and read API

- Public pages under `public/`: the overview with the danger chain and the family cards, plus lab,
  exposure, journal, subscribe and sign-in pages.
- A read API under `api/` (health, status, history, indicators, families, danger model, config, series,
  lab, exposure, replay), with its contract in `openapi.yaml` and a test that fails when the two drift.
- Series whose owners bar redistribution are refused before any request (`REFUSED_SERIES`).
- Redacted answers in the public API: a value whose source bars republishing is null and its row or answer
  carries `redacted: true`. A redacted row still serves its state.

### Local development

- `npm run preview` serves the pages on mock data; `make preview-live` serves them over the live read API
  on a local Supabase stack.
- `npm start` runs a real scoring cycle against the local Supabase stack in Docker.
- Backfill scripts under `scripts/backfill/`, data backup and row restore under `scripts/backup/`, and
  `npm run new-indicator` to scaffold a registry entry and print the remaining touch points.
- Probe scripts under `scripts/` for feed lag, parity, prod smoke checks and other one-off questions.

### Checks and release

- `npm run check` runs typecheck, type-aware ESLint, the repo lints, the vitest suite and the notify-band
  oracle (`npm run sim:notify -- all`, a dry run that never pushes).
- CI (`.github/workflows/ci.yml`) gates on the same checks under the per-file coverage thresholds in
  `vitest.config.ts`. The database-backed integration suite runs on manual dispatch
  (`.github/workflows/integration.yml`), and `make act-integration` runs it locally.
- `make verify` runs the local checks without pushing. `make ship` is the release path: local checks,
  prod migration, calibration publish, deploy, push, and a cron run that re-derives the stored readings.
- `make scan-sec-full` adds a semgrep pass to the gitleaks, osv-scanner and zizmor scan that `make ship`
  already runs; `make scan-dast` runs a throttled nuclei scan against the live site.
- Mutation testing through Stryker (`npm run mutate`, `npm run mutate:changed`).
- `make setup-hooks` installs tracked git hooks: a ruling-ID lint on commit, a commit-message gate for
  loosened guards, and a pre-push integration gate for store and migration changes.

### Docs

- A README with a quick start, and `docs/README.md` as a map of the docs.
- `docs/architecture.md`, `docs/scoring.md`, `docs/indicators.md`, `docs/notifications.md`,
  `docs/running.md` and `docs/glossary.md` for how it works and how to run it.
- The design document (`docs/bigtech-crash-dashboard-design-v4.md`), `docs/reference.md` for invariants
  and the prod runbook, `docs/data-licensing.md`, and provenance records for indicator cuts and member
  weights.
- `docs/how-it-was-built.md`: worked trails of what the coding agent produced and the check that now
  guards each one.
- Research notes per ladder leg, and `docs/claim-verification.md` with its claim classes.
