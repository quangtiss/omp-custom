#!/usr/bin/env sh
# Minimal checks for the web app. Run: apps/omp-web/tests/run.sh [--no-e2e]
set -eu
cd "$(dirname "$0")/.."

echo "== unit (node, zero dep)"
node tests/unit.js

echo "== rust"
cargo test

echo "== installer/updater syntax"
sh -n ../../install.sh ../../bin/omp-custom-update ../../bin/omp-web ../../tests/install-update.sh ../../tests/spirit-check.sh
echo "== install/update one-command regression"
../../tests/install-update.sh
echo "== project spirit"
sh ../../tests/spirit-check.sh

if [ "${1:-}" = "--no-e2e" ]; then exit 0; fi
# web/ is embedded at build time: a browser test against a stale binary passes
# the old JS and hides real regressions. Always embed the current sources first.
echo "== build (release, embeds web/)"
cargo build --release --quiet
if [ ! -x target/release/omp-web ]; then
  echo "no target/release/omp-web; skipping e2e (build failed?)"
  exit 1
fi
echo "== e2e (skips when playwright is missing)"
node tests/e2e.js

echo "== live (reconnect, duplicate window, failed spawn, phone layout)"
node tests/live.js
