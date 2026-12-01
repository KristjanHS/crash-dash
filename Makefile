.PHONY: help verify ship preview-live preview purge setup-hooks act-integration cidown devdown

# The default goal: `make` with no argument lists the targets. Set explicitly because make
# otherwise takes the FIRST target it reads (`verify`) as the default. The listing is
# generated from the `## ` doc comment on each target line, so a new target documents
# itself by carrying one.
.DEFAULT_GOAL := help
help: ## show this list of targets
	@printf 'Usage: make <target>\n\n'
	@grep -hE '^[a-zA-Z][a-zA-Z0-9_.-]*:.*## ' $(MAKEFILE_LIST) \
	  | sed -E 's/^([^:]+):.*## /\1\t/' \
	  | awk -F'\t' '{printf "  %-16s %s\n", $$1, $$2}'
	@printf '\nFrom the shared include ($(HOME)/.config/make/worktree.mk), run from anywhere:\n'
	@printf '  %-16s %s\n' \
	  syncwt   'rebase the linked worktree, run the gate, ff-merge it into the primary' \
	  commit   'make commit <message...>  — stage all + commit on the current branch' \
	  commitwt 'same, but in the linked worktree'
	@printf '\nMost targets carry a longer comment above them in the Makefile — read it before a\nprod-writing run (ship, purge).\n'

# ── Release chain (scripts/ship.sh) — vitest runs ONCE; heavy steps are path-conditional ──
# verify: local checks only, no push (mid-dev gate).
# ship:   local checks + migrate-prod(local) + publish-calibration(local) + deploy(local)
#         + push + a cron re-derive (scripts/smoke-cron.sh, ship.sh §7). The DEFAULT release
#         path — the whole prod release runs locally so it NEVER bills CI minutes; CI on the
#         resulting push runs only the unit clean-room `check`.
#         ⚠ The trailing cron run is part of the release, not a smoke test bolted on: the
#         read API recomputes the ASSEMBLY at request time but reads the facts under it
#         (dial blob, band, heldSleeve, tier_state, per-indicator state) out of the LAST
#         cron's rows, so a deploy alone serves new-code assembly over old-code numbers —
#         each cell itself mixed — until a cycle re-derives them. It is also a REAL scoring
#         run: it can fire an ntfy push. `SHIP_SKIP_CRON=1 make ship` opts out.
#         `SHIP_KEEP_CI=1 make ship` leaves the crash-dash-ci stack UP afterwards, so a second
#         release skips a 26 s start + 13 s stop (warm re-entry 2.7 s). Pass it PER INVOCATION:
#         an un-flagged `db.sh with` reclaims the stack, but exporting it in a shell profile
#         leaves no un-flagged consumer and `make cidown` becomes the only way down.
#         Needs in .env.local: SUPABASE_PROJECT_REF + SUPABASE_DB_PASSWORD, plus a one-time
#         `supabase login` and `vercel login` (or set SUPABASE_ACCESS_TOKEN / VERCEL_TOKEN
#         for non-interactive use); the calibration publish reads SUPABASE_URL +
#         SUPABASE_SERVICE_KEY from .env.prod and no-ops when the vintage is already live.
verify: ## local checks only, no push (mid-dev gate)
	bash scripts/ship.sh verify
ship: ## the DEFAULT release: local checks + migrate + publish + deploy + push + cron re-derive
	bash scripts/ship.sh ship

# Security scan, FULL — the fast trio `make ship` already runs (gitleaks-git / osv-scanner /
# zizmor, scripts/scan-sec.sh) PLUS the 9-pack semgrep pass over src api public .github (~40 s).
# Manual only: too slow for the release chain, and `ship` already blocks on the trio.
scan-sec-full: ## security scan incl. the ~40s semgrep 9-pack (manual; ship runs the fast trio)
	bash scripts/scan-sec.sh --full

# DAST against the LIVE prod surface — >10 min (the plan's "3-6 min" was measured wrong on
# 2026-08-20), and it fires real traffic at the production WAF,
# so it is manual only (never in ship, never in a hook). The throttle (-rl 1 -c 1) is what keeps
# the scanner from being challenged; the X-Vercel-Mitigated guard is what makes a challenge LOUD
# instead of silently green. Both live in scripts/probe-dast.sh.
scan-dast: ## DAST the live prod surface with nuclei, throttled + mitigation-guarded (manual, >10 min)
	bash scripts/probe-dast.sh

# Live read-API + public/ (incl. /lab) at http://localhost:4321.
# One `db.sh with dev` around BOTH steps: the dev stack comes up once, the cron run seeds
# alert_log, the server serves off it, and the stack goes down on Ctrl-C — instead of each
# npm script paying its own start/stop cycle.
preview-live: ## live read-API + public/ (incl. /lab) on the dev stack at localhost:4321
	bash scripts/db.sh with dev -- sh -c 'npm run start:raw && npm run preview:live:raw'

# Stop the disposable crash-dash-ci stack (volumes kept). The fix for a `make ship` that dies
# with "supabase start is already running." + "supabase_db_crash-dash-ci container is not
# running: exited": an unclean Docker/WSL shutdown leaves the CI containers behind as `exited`,
# which `docker ps` (and so db.sh's own probe) reads as down while the supabase CLI sees them and
# refuses to start. Only `supabase stop` REMOVES them — run this, then re-run `make ship`.
# Never touches the dev stack's irreplaceable DB (that one is `make devdown`).
cidown: ## stop the disposable crash-dash-ci stack (fixes "supabase start is already running")
	bash scripts/ci-stack.sh down

# Stop the dev stack (crash-dash). Containers are REMOVED, the docker volume is KEPT — db.sh's
# dev_down never passes --no-backup, so the irreplaceable dev history survives. No-ops when the
# stack is already down. Does not touch crash-dash-ci (that one is `make cidown`).
devdown: ## stop the dev stack, keeping its irreplaceable DB volume
	bash scripts/db.sh down dev

# Static-only preview (no live API)
preview: ## static-only preview, no live API
	npm start
	npm run preview

# Purge the prod Vercel edge cache, so the read API serves fresh responses instead of
# waiting out s-maxage (a `Cache-Control: no-cache` request header does NOT bust it).
purge: ## purge the prod Vercel edge cache (fresh reads without waiting out s-maxage)
	@bash -c '. scripts/lib/prod-writes.sh && require_prod_writes "the edge-cache purge"'
	@# The project comes from the checkout's prod config: VERCEL_ORG_ID / VERCEL_PROJECT_ID (they win over any .vercel/ in the cwd).
	bash -c '. scripts/lib/prod-config.sh && load_prod_config --only VERCEL_ORG_ID,VERCEL_PROJECT_ID && exec npx vercel cache purge --yes'

# Install the tracked git hooks (.git/hooks is untracked, so this survives a reclone).
# Idempotent — safe to re-run. The pre-push hook BLOCKS a store/migration push whose
# integration suite isn't green (see scripts/git-hooks/pre-push for the escape hatches).
setup-hooks: ## install the tracked git hooks (pre-commit ruling-ID lint + commit-msg guard-loosening gate + pre-push integration gate)
	@hooks="$$(git rev-parse --git-common-dir)/hooks"; for h in pre-commit commit-msg pre-push; do cp scripts/git-hooks/$$h "$$hooks/$$h" && chmod +x "$$hooks/$$h" || exit 1; done
	@echo "installed pre-commit (BLOCKING ruling-ID lint on the staged diff) + commit-msg (BLOCKING: a guard loosened vs HEAD needs a Guard-loosened trailer) + pre-push (BLOCKING integration gate on store/migration pushes; SKIP_TESTS=1 to bypass)"

# Run integration.yml's `integration` job locally via act (host-exec) — validates the
# GitHub Actions workflow definition against the crash-dash-ci stack before a self-hosted
# runner is registered. See scripts/act-integration.sh.
act-integration: ## run integration.yml's job locally via act (host-exec)
	bash scripts/act-integration.sh

# Worktree/commit targets (syncwt, commit, commitwt) + the %-swallow come from an optional per-user
# include (`-include` below: absent ⇒ skipped, and those targets do not exist).
# GATE auto-detects package.json's "check" script → `npm run check` stays the gate here.
-include $(HOME)/.config/make/worktree.mk
