#!/usr/bin/env bash
#
# ladder-notify.sh <title> <priority> <tags> — one ntfy push, body on stdin (user-manager-{deadman,boot-check}.sh).
# Topic: NTFY_TOPIC, else the repo's .env.local.
# Unset topic → a warning and exit 0 (the journal is the record). A failed push → exit 1.
#
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
topic="${NTFY_TOPIC:-$(sed -n 's/^NTFY_TOPIC=//p' "$REPO/.env.local" 2>/dev/null | tail -n1 | tr -d "\"' \r")}"
[ -n "$topic" ] || { echo "::warning:: NTFY_TOPIC unset — ladder push '$1' not sent" >&2; exit 0; }
curl -fsS -m 15 -H "Title: $1" -H "Priority: $2" -H "Tags: $3" \
  --data-binary @- "https://ntfy.sh/$topic" >/dev/null || { echo "::warning:: ntfy push failed" >&2; exit 1; }
echo "ntfy push sent: $1"
