# Security policy

crash-dash is a deployed web app: a scheduled job scores public market data, stores the result in
Supabase, sends alerts, and serves the reading on a public page (`/overview`) and a public read API
(`openapi.yaml`). It never trades.

## Supported version

Only the latest `main` and the live deployment
([crash-dash-pearl.vercel.app](https://crash-dash-pearl.vercel.app)) are supported. There are no
maintained release branches, so a fix lands on `main` and ships from there.

## Reporting a vulnerability

Report privately through GitHub: on this repository, open **Security → Report a vulnerability**.
Please do not open a public issue or pull request for a security problem.

A useful report says what is affected (a URL, an API route, a file or a workflow), how to reproduce it,
and what an attacker gains. You will get a reply in the advisory thread, and the advisory is published
once a fix is live.

## In scope

- The live deployment: the pages, the read API under `/api/`, and its response and security headers
  (`vercel.json`).
- The code in this repository (`src/`, `api/`, `public/`, `scripts/`, `supabase/`), including database
  access rules such as row-level security in `supabase/migrations/`.
- The CI workflows under `.github/workflows/`.
- A secret committed anywhere in the git history, even if it was later removed.

## Out of scope

- The upstream data sources (FRED, the US Treasury, the Fed, the ECB) and the hosting platforms
  themselves (Vercel, Supabase, ntfy). Report those to their owners.
- The Supabase publishable (anon) key that the browser receives. It is public by design; row-level
  security is what guards the data.
- Answers and rows marked `redacted: true` in the public API, such as `/api/replay`. Leaving out those
  values is intended: their sources do not allow republishing them.
- The quality of the market signal. A wrong band or rung is a bug, not a vulnerability; open a normal
  issue.
- Load, flood or denial-of-service testing against the live deployment, and automated scanner output
  with no demonstrated impact.

## Checks this repository runs

- `scripts/scan-sec.sh` (`npm run scan:sec`), run by `scripts/ship.sh` before any production change:
  gitleaks over the git history with `.gitleaks.toml` and `.gitleaksignore`, osv-scanner over
  `package-lock.json` with accepted advisories listed in `osv-scanner.toml`, and zizmor over
  `.github/workflows/`. `make scan-sec-full` adds a semgrep pass.
- `make scan-dast` runs a throttled nuclei scan against the live deployment (`scripts/probe-dast.sh`).
- `.github/workflows/gitleaks.yml` scans for secrets on every push and pull request.
- `.github/workflows/scorecard.yml` runs OpenSSF Scorecard, and `.github/dependabot.yml` keeps npm
  packages and GitHub Actions up to date.
