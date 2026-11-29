# Running it

```bash
npm start          # fetch indicators, score, push one notification
npm run check      # typecheck + tests
```

`npm start` reads `.env.local`. It requires `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` (the store fails
loudly without a DB), and `NTFY_TOPIC` turns on real pushes. It runs against the local dev Supabase stack
through `scripts/db.sh with dev`, which needs Docker. For the pages alone, `npm run preview` serves them
on mock data with no database ([scripts/preview/README.md](../scripts/preview/README.md)).

To get alerts, install the ntfy app on your phone and subscribe to your `NTFY_TOPIC`. The
hard-coded `crash-dash-dev` is only a placeholder dev default (`src/config.ts`). Prod must set a
private `NTFY_TOPIC`; off-prod pushes are suppressed when it's unset.

## Data sources and extension points

Only free sources are wired in. Licences and attribution are in [data-licensing.md](data-licensing.md).
If you hold your own data licences, the code is built around ports you can bind:

- Feed ports, in `src/feed-ports.ts`. A series with no free source throws `NoFreeSourceError`
  (`src/no-free-source.ts`). Six `FeedPorts` members are `noFreeSource()` bindings, one slot each:
  `fetchHourlyBars` (hourly bars), `fetchSovereignBars` and `fetchSovereignQuote` (sovereign-yield bars and
  live quotes), `fetchOfficialLeg` (official 10y yield legs), `fetchCape` (monthly CAPE) and `fetchDramSpot`
  (DRAM spot). `fetchDailyCloses` (daily adjusted closes) is a member too, but it is not a `noFreeSource()`
  binding; `src/prices.ts` raises `NoFreeSourceError` itself, behind its close cache. Two more slots in the
  same file are source ports outside `FeedPorts`: `fetchIndexEod` (index end-of-day closes,
  injectable into `fetchOfficialLeg`) and the vol-index closes that the real `fetchSeries` binding reads; both are `noFreeSource()`
  bindings. The caller's `degrade()` serves its fallback and logs the miss to the run's degrade trace. The
  intraday, fallback and quote-graft code stays in, so a provider plugs into the same port.
- Provider fallback, in `src/prices.ts`. `ProviderFallback` records one provider-to-provider hop for one
  symbol, and `drainProviderFallbacks()` hands the run's hops to the persist step, which writes them to the
  degrade trace. With no daily-closes source there is no hop, so the drain is always empty. The backfill's
  `--require-primary-feed` flag (`scripts/backfill/run.ts`) is accepted but inert in this tree:
  `setRequirePrimaryFeed` does nothing, since there is no fallback to refuse. A bound provider would implement
  the refusal there. `--confirm-destructive` implies the flag unless `--allow-fallback-feed` is also passed.
- `REFUSED_SERIES` in `src/fred-series-policy.ts` lists FRED ids whose owners bar redistribution: the
  volatility indices (VIX, VIX3M, VXN), the ICE BofA option-adjusted spreads and Moody's corporate yields.
  They are refused before any request. Pass `fetchSeries` a `refusedSeries` option to change the set.
- Redaction, in `src/api/http.ts`. A read whose body can carry a licensed value builds the full body, then
  `serveRedactable` serves every request `redact(body)` as one shared edge copy; the full body is never sent.
  `isLicensedId` (`src/licensed.ts`) decides which ids count. Each handler has its own redact step: for example
  `redactIndicators` (`api/indicators.ts`) drops a licensed id's history-derived band cuts and any sensitivity
  report over a licensed series, and `redactSeries` (`api/series.ts`) serves a licensed id's points with
  `value` and `delta20` blanked, keeping dates and states. This is about licensing. The served state is
  derived; the raw value belongs to the data's owner.
- `retainable()` in `src/retention.ts` decides which ids the store may write to `readings`. Every id passes
  by default. Narrow it if a licence forbids storing a series. The `alert_log` writers ignore it, though,
  and their `run_inputs` blob still carries per-id values. The leg probes and backtests that read stored
  `LEGP_*` price rows (e.g. `scripts/probe-semis-tranches.ts`) find none here: no daily-closes source is bound.
- Deploys are explicit. `scripts/deploy-prod-local.sh` ships the local tree using the config in
  `$PROD_CONFIG_DIR` (`.env.prod` plus the Vercel link; defaults to the checkout's main worktree root), and
  `vercel.json` sets `git.deploymentEnabled: false` so a push never deploys. DR snapshots of `readings` and
  `alert_log` are an optional operator-side job (`scripts/backup/`).
- Deploy config is stamped, not committed. The repo copy of every value that names the deploy target (the
  Supabase host and anon key in `public/supabase-host.js`, the CSP `connect-src` in `vercel.json`, page
  preconnects, the `openapi.yaml` server URL) holds a placeholder such as `configrefplaceholder`. After bundling,
  `scripts/stamp-deploy-config.ts` replaces each placeholder in the upload tree from the prod config. It
  refuses, writing nothing, on a missing or malformed value, an anon key that is not this project's, or a
  placeholder left over.

## Scheduled jobs and leg runs

This repo's workflows are `ci.yml` (the check gate on push and pull request, a weekly scheduled run, plus a
deploy job that runs only with `CI_DEPLOY=true`) and `integration.yml` (dispatch only). The DR backup
(`scripts/backup/`), a dead-man ping and a migration-drift check are optional operator-side schedules; a
break-glass migrate job is an optional operator-side manual dispatch.
`probe:prod-full`'s c9 check reads the latest `backup-prod-data` and `dead-man-ping` runs with `gh run list`
in the repo `gh` resolves (`GH_REPO`, else the checkout's git remote), and fails where they do not run.
It expects each to complete at least every 3 days (e.g. weekdays) and fails a run older than 4.

A *leg run* refreshes one re-entry ladder leg (`eufin`, `value`, `semis`, `spit`, `sp500`). An agent CLI
(`claude -p`) follows the leg's skill file, `.claude/skills/<leg>/SKILL.md`: `npm run <leg>:state` prints
the run's plan (`planRun`, `src/ladder-run.ts`), and `npm run <leg>:apply` (`applyRun`) writes every
per-run field of `public/<leg>.json`; the leg's `probe:<leg>-tranches -- --into=` writes only its `verdict`.
`scripts/eufin-run-local.sh` runs the legs headless, one after another. It calls two make targets through
`LADDER_RELEASE_MAKE` (default `make`): `prodcron` before the first leg and `ship` for any commit. The operator
sets it to a make invocation whose Makefile defines both; this repo's Makefile defines `ship` only, so with the
default the run stops at `prodcron`, before any leg.
Its API key comes from the operator's environment (the unit's `EnvironmentFile=`), never from the repo.
Scheduling is optional: `scripts/systemd/crash-dash-eufin.timer` is a user-level systemd timer (weekdays
07:40) that the operator links in by hand.

## Agent tooling

The repo is developed with Claude Code; `.claude/` holds its project rules, skills and hooks. Some rules and
docs defer to the developer's per-user Claude Code config under `~/.claude/` (global rules and references,
auto-memory such as `project_state.md`, an optional session driver that sets `IMPAG_STAGE`), which is not part
of the repo. Without it the hooks keep their default mode: `guard-ask.mjs` allows a guarded write with a
warning, and prompts instead only under `GUARD_ASK=1`.
Plan docs under `docs/plans/` are working notes, mostly not kept in the tree; the commit log carries provenance.

## Signing in

The overview page (`/overview`) is open to everyone. Signing in (`public/signin.html`) is by an emailed
link, and the first link you confirm on the email-alerts page (`/subscribe`) creates the account. A signed-in
browser can open:

- the dashboard (`/`), the lab (`/lab`) and the exposure page (`/exposure`), which send a signed-out visitor
  to `/overview`;
- the holdings journal (`/journal`), a private log of which ladder leg you hold and how much cash sits beside
  it, with a snapshot of what the dial said at the time. Row-level security limits each row to its owner.

Email alerts come from subscribing on `/subscribe`, not from signing in: each band push also goes by email,
through Brevo, to every subscribed address (`src/email.ts`). Nothing is sent unless both `BREVO_API_KEY` and
`EMAIL_FROM` are set; without them `sendBandEmail` logs a warning and skips the send.

The `/api` reads serve the same redacted body whether or not you are signed in.
