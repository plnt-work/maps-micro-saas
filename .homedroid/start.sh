#!/bin/sh
# Homedroid start command:  sh .homedroid/start.sh
#
# The whole service on the phone: the Temporal server, the worker, and the
# API on $PORT, which also serves the web app.
#
# Data (every business, and Temporal's own, which holds the reminders) is kept
# in PLNT_CLOUD_HOME, ~/.plnt-cloud unless it is set: outside the code folder,
# so a redeploy keeps it. When one of the three stops, the others are stopped
# and this exits, and Homedroid starts it all again.
set -eu

export PLNT_CLOUD_HOME="${PLNT_CLOUD_HOME:-$HOME/.plnt-cloud}"
export PLNT_CLOUD_WEB_DIST="$PWD/web/dist"
export TEMPORAL_ADDRESS=127.0.0.1:7233
mkdir -p "$PLNT_CLOUD_HOME"

# The businesses a new phone starts with (seed.py); ones already here are left
# as they are. A failure here is reported, and the service starts anyway.
python .homedroid/seed.py || echo "Adding the starting businesses failed; see above" >&2

pids=""
trap 'kill $pids 2>/dev/null' EXIT
trap 'exit 143' INT TERM

temporal server start-dev --headless --ip 127.0.0.1 --port 7233 \
  --db-filename "$PLNT_CLOUD_HOME/temporal.db" --log-level warn &
pids="$!"
until temporal operator cluster health --address 127.0.0.1:7233 >/dev/null 2>&1; do
  kill -0 $pids 2>/dev/null || { echo "The Temporal server did not start" >&2; exit 1; }
  sleep 1
done

python -m workflows.worker &
pids="$pids $!"

# The Cloudflare tunnel reaches the API from this phone, so the visitor's own
# address (X-Forwarded-For) is believed only from 127.0.0.1.
uvicorn surface.app:app --host "${HOST:-127.0.0.1}" --port "$PORT" \
  --proxy-headers --forwarded-allow-ips 127.0.0.1 &
pids="$pids $!"

while :; do
  for p in $pids; do
    kill -0 "$p" 2>/dev/null || { echo "One part of the service stopped; stopping the rest" >&2; exit 1; }
  done
  sleep 5
done
