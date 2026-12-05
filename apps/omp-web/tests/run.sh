#!/usr/bin/env sh
# Minimal checks for the web app. Run: apps/omp-web/tests/run.sh [--no-e2e]
set -eu
cd "$(dirname "$0")/.."

echo "== unit (node, zero dep)"
node tests/unit.js

echo "== rust"
cargo test

echo "== install.sh syntax"
sh -n ../../install.sh

if [ "${1:-}" = "--no-e2e" ]; then exit 0; fi
if [ ! -x target/release/omp-web ]; then
  echo "no target/release/omp-web; skipping e2e (run cargo build --release first)"
  exit 0
fi
echo "== e2e (skips when playwright is missing)"
node tests/e2e.js

echo "== live (reconnect, duplicate window, failed spawn, phone layout)"
node tests/live.js
