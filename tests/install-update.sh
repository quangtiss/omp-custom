#!/usr/bin/env sh
# Offline check for the one-command installer/updater:
# - install with no cargo in PATH (uses OMP_WEB_BINARY_URL stand-in)
# - update in one command with no cargo in PATH, asserting omp update runs and web binary updates
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/omp-custom-install.XXXXXX")"
cleanup() {
  if [ -n "${BUSY_PID:-}" ]; then kill "$BUSY_PID" 2>/dev/null || true; fi
  rm -rf "$TMP"
}
on_exit() {
  rc=$?
  if [ "$rc" != 0 ]; then
    echo "install-update test failed (exit $rc)" >&2
    for f in "$TMP/install.err" "$TMP/install.out" "$TMP/update.err" "$TMP/update.out"; do
      [ -f "$f" ] && { echo "--- $f" >&2; tail -60 "$f" >&2; }
    done
  fi
  cleanup
  exit "$rc"
}
trap on_exit EXIT HUP INT TERM

FAKEBIN="$TMP/bin"
HOME_DIR="$TMP/home"
AGENT_DIR="$TMP/agent"
WEB_STATE="$TMP/web-state"
mkdir -p "$FAKEBIN" "$HOME_DIR" "$AGENT_DIR" "$WEB_STATE"

cat > "$FAKEBIN/omp" <<EOF
#!/bin/sh
printf 'omp %s\n' "\$*" >> "$TMP/omp.log"
if [ "\${1:-}" = "--version" ]; then
  printf 'omp/19.7.0\n'
fi
exit 0
EOF
chmod +x "$FAKEBIN/omp"

cat > "$TMP/omp-web-fake" <<'EOF'
#!/bin/sh
printf 'fake omp-web server\n'
EOF
chmod +x "$TMP/omp-web-fake"

cat > "$TMP/omp-install.sh" <<EOF
#!/bin/sh
mkdir -p "\$HOME/.local/bin"
cat > "\$HOME/.local/bin/omp" <<'OMP'
#!/bin/sh
if [ "\${1:-}" = "--version" ]; then printf 'omp/19.8.2\n'; fi
exit 0
OMP
chmod +x "\$HOME/.local/bin/omp"
EOF
chmod +x "$TMP/omp-install.sh"

cat > "$FAKEBIN/curl" <<EOF
#!/bin/sh
url=""
for a in "\$@"; do url="\$a"; done
case "\$url" in
  */install.sh) cat "$ROOT/install.sh" ;;
  */install) cat "$TMP/omp-install.sh" ;;
  */VERSION) cat "$ROOT/VERSION" ;;
  *) exit 22 ;;
esac
EOF
chmod +x "$FAKEBIN/curl"

# PATH deliberately has no cargo/rustc and no ~/.cargo.
NO_CARGO_PATH="$FAKEBIN:/usr/bin:/bin:/usr/sbin:/sbin"

if command -v cargo >/dev/null 2>&1; then
  # The test environment must not accidentally find the developer toolchain.
  :
fi

env -i HOME="$HOME_DIR" PATH="$NO_CARGO_PATH" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_DIR="$ROOT" \
  OMP_CUSTOM_SKIP_DEPS=1 OMP_CUSTOM_SKIP_TOOLS=1 \
  OMP_WEB_BINARY_URL="$TMP/omp-web-fake" \
  sh "$ROOT/install.sh" > "$TMP/install.out" 2> "$TMP/install.err"

test -x "$HOME_DIR/.local/bin/omp-web-server"
test -x "$HOME_DIR/.local/bin/omp-web"
test -x "$HOME_DIR/.local/bin/omp-custom-update"
cmp "$TMP/omp-web-fake" "$HOME_DIR/.local/bin/omp-web-server"
grep -q '"version":"'"$(tr -d '[:space:]' < "$ROOT/VERSION")"'"' "$AGENT_DIR/.omp-custom.json"
echo "ok install without cargo installs omp-web-server + wrappers"

cat > "$TMP/omp-web-fake2" <<'EOF'
#!/bin/sh
printf 'fake omp-web server v2\n'
EOF
chmod +x "$TMP/omp-web-fake2"
: > "$TMP/omp.log"

env -i HOME="$HOME_DIR" PATH="$FAKEBIN:$HOME_DIR/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_DIR="$ROOT" \
  OMP_CUSTOM_SKIP_DEPS=1 OMP_CUSTOM_SKIP_TOOLS=1 \
  OMP_WEB_BINARY_URL="$TMP/omp-web-fake2" OMP_WEB_STATE_DIR="$WEB_STATE" \
  "$HOME_DIR/.local/bin/omp-custom-update" --quiet --progress --no-restart > "$TMP/update.out" 2> "$TMP/update.err"

cmp "$TMP/omp-web-fake2" "$HOME_DIR/.local/bin/omp-web-server"
grep -q '^omp update$' "$TMP/omp.log"
test ! -s "$TMP/update.out"
# The web bridge parses structured progress lines; they must be monotonic,
# bounded and cover the real stages (custom/web download/engine).
awk -F '\t' '
  $1 == "OMP_PROGRESS" {
    count++
    pct = $2 + 0
    if (pct < 0 || pct > 100 || (seen && pct < prev)) bad = 1
    prev = pct; seen = 1
    if ($3 != "") keys[$3] = 1
  }
  END {
    if (count < 8 || bad || !keys["prepare"] || !keys["web_download"] || !keys["engine"]) exit 1
  }
' "$TMP/update.err"
echo "ok one-command update runs omp update + custom installer + web binary and streams progress"

# Legacy layer names still map to the same all-in-one update.
: > "$TMP/omp.log"
env -i HOME="$HOME_DIR" PATH="$FAKEBIN:$HOME_DIR/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_DIR="$ROOT" \
  OMP_CUSTOM_SKIP_DEPS=1 OMP_CUSTOM_SKIP_TOOLS=1 \
  OMP_WEB_BINARY_URL="$TMP/omp-web-fake2" OMP_WEB_STATE_DIR="$WEB_STATE" \
  "$HOME_DIR/.local/bin/omp-custom-update" web --quiet >/dev/null 2>&1
grep -q '^omp update$' "$TMP/omp.log"
echo "ok legacy layer argument still updates engine + custom + web"

# Fresh machine: no omp, no omp-custom, no cargo. Pipe install (the exact path
# used by old omp-custom < 0.8 "custom" updater too) must bootstrap omp + web.
FRESH_HOME="$TMP/fresh-home"
FRESH_AGENT="$TMP/fresh-agent"
FRESH_BIN="$TMP/fresh-bin"
mkdir -p "$FRESH_HOME" "$FRESH_AGENT" "$FRESH_BIN"
cp "$FAKEBIN/curl" "$FRESH_BIN/curl"
chmod +x "$FRESH_BIN/curl"
env -i HOME="$FRESH_HOME" PATH="$FRESH_BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$FRESH_AGENT" OMP_CUSTOM_DIR="$ROOT" \
  OMP_CUSTOM_SKIP_DEPS=1 OMP_CUSTOM_SKIP_TOOLS=1 \
  OMP_WEB_BINARY_URL="$TMP/omp-web-fake" \
  sh -c 'curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh' \
  > "$TMP/fresh.out" 2> "$TMP/fresh.err"
test -x "$FRESH_HOME/.local/bin/omp"
test -x "$FRESH_HOME/.local/bin/omp-web-server"
test -x "$FRESH_HOME/.local/bin/omp-web"
test -x "$FRESH_HOME/.local/bin/omp-custom-update"
grep -q '"version":"'"$(tr -d '[:space:]' < "$ROOT/VERSION")"'"' "$FRESH_AGENT/.omp-custom.json"
echo "ok fresh machine without omp (and legacy custom update path) bootstraps omp + omp-web + runner"

# Failure path: a failed install.sh download must make the update exit nonzero
# instead of piping empty input into sh (which would look like success).
FAIL_BIN="$TMP/fail-bin"
mkdir -p "$FAIL_BIN"
cat > "$FAIL_BIN/curl" <<'EOF'
#!/bin/sh
exit 22
EOF
cat > "$FAIL_BIN/omp" <<EOF
#!/bin/sh
printf 'omp %s\n' "\$*" >> "$TMP/fail-omp.log"
exit 0
EOF
chmod +x "$FAIL_BIN/curl" "$FAIL_BIN/omp"
if env -i HOME="$HOME_DIR" PATH="$FAIL_BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_BIN_DIR="$TMP/fail-store" \
  OMP_WEB_STATE_DIR="$WEB_STATE" \
  sh "$ROOT/bin/omp-custom-update" --quiet --progress --no-restart \
  > "$TMP/fail.out" 2> "$TMP/fail.err"; then
  echo "update unexpectedly succeeded when install.sh could not be fetched" >&2
  exit 1
fi
grep -q 'Không tải được install.sh' "$TMP/fail.err"
if grep -q "OMP_PROGRESS	84	custom" "$TMP/fail.err"; then
  echo "failed install still emitted custom-success progress" >&2
  exit 1
fi
echo "ok failed install.sh download exits nonzero without fake custom success"

# Restart edge cases with a fast fake updater flow: busy pid is skipped, stale
# busy file is cleared and restarted, and a failed wrapper start is reported.
FAST_BIN="$TMP/fast-bin"
FAST_STATE="$TMP/fast-state"
mkdir -p "$FAST_BIN" "$FAST_STATE"
cat > "$FAST_BIN/curl" <<'EOF'
#!/bin/sh
url=""
for a in "$@"; do url="$a"; done
case "$url" in
  */install.sh) printf '#!/bin/sh\nexit 0\n' ;;
  */VERSION) printf '0.0.1\n' ;;
  *) exit 22 ;;
esac
EOF
cat > "$FAST_BIN/omp" <<EOF
#!/bin/sh
printf 'omp %s\n' "\$*" >> "$TMP/fast-omp.log"
exit 0
EOF
cat > "$FAST_BIN/omp-web" <<EOF
#!/bin/sh
printf '%s\n' "\$*" >> "$TMP/fast-web.log"
if [ "\${OMP_FAKE_WEB_FAIL_START:-}" = 1 ] && [ "\${1:-}" = start ]; then
  exit 1
fi
exit 0
EOF
chmod +x "$FAST_BIN/curl" "$FAST_BIN/omp" "$FAST_BIN/omp-web"
printf 'cwd=%s\n' "$TMP" > "$FAST_STATE/18990.state"

sleep 30 & BUSY_PID=$!
printf '%s\n' "$BUSY_PID" > "$FAST_STATE/18990.busy"
env -i HOME="$HOME_DIR" PATH="$FAST_BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_BIN_DIR="$TMP/fast-store" \
  OMP_WEB_STATE_DIR="$FAST_STATE" \
  sh "$ROOT/bin/omp-custom-update" --quiet --progress \
  > "$TMP/busy.out" 2> "$TMP/busy.err"
if [ -s "$TMP/fast-web.log" ]; then
  echo "busy instance was restarted while a turn was marked busy" >&2
  exit 1
fi
grep -q 'phiên omp đang chạy' "$TMP/busy.err"
kill "$BUSY_PID" 2>/dev/null || true
wait "$BUSY_PID" 2>/dev/null || true

# Same .busy file now points at a dead pid: updater should remove it and restart.
env -i HOME="$HOME_DIR" PATH="$FAST_BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_BIN_DIR="$TMP/fast-store" \
  OMP_WEB_STATE_DIR="$FAST_STATE" \
  sh "$ROOT/bin/omp-custom-update" --quiet --progress \
  > "$TMP/restart.out" 2> "$TMP/restart.err"
grep -q '^stop 18990$' "$TMP/fast-web.log"
grep -q '^start --port 18990 --cwd ' "$TMP/fast-web.log"
test ! -f "$FAST_STATE/18990.busy"
grep -q 'restart' "$TMP/restart.err"
echo "ok busy restart is skipped, stale busy file is cleaned and restarted"

printf 'cwd=%s\n' "$TMP" > "$FAST_STATE/18991.state"
: > "$TMP/fast-web.log"
if env -i HOME="$HOME_DIR" PATH="$FAST_BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
  OMP_AGENT_DIR="$AGENT_DIR" OMP_CUSTOM_BIN_DIR="$TMP/fast-store" \
  OMP_WEB_STATE_DIR="$FAST_STATE" OMP_FAKE_WEB_FAIL_START=1 \
  sh "$ROOT/bin/omp-custom-update" --quiet > "$TMP/restartfail.out" 2> "$TMP/restartfail.err"; then
  echo "update unexpectedly succeeded when omp-web restart failed" >&2
  exit 1
fi
grep -q 'Không khởi động lại được omp-web' "$TMP/restartfail.err"
echo "ok failed omp-web restart makes the updater exit nonzero"

# Bounded network calls + bridge stall guard: a blocked GitHub/raw download
# must never leave the progress dialog stuck at prepare/4% forever.
grep -q -- '--connect-timeout 15' "$ROOT/bin/omp-custom-update"
grep -q -- '--max-time 120' "$ROOT/bin/omp-custom-update"
grep -q -- '--max-time 300' "$ROOT/install.sh"
grep -q 'TimeoutSec 45' "$ROOT/bin/omp-custom-update.ps1"
grep -q 'TimeoutSec 90' "$ROOT/install.ps1"
grep -q 'OMP_UPDATE_STALL_SECS' "$ROOT/apps/omp-web/src/main.rs"
echo "ok updater/installer HTTP calls are bounded and the bridge has a stall guard"

# Real no-cargo machine check: PATH used by install.sh was empty of cargo.
env -i PATH="$NO_CARGO_PATH" sh -c '! command -v cargo >/dev/null 2>&1' || {
  echo "test environment unexpectedly has cargo in PATH" >&2
  exit 1
}
echo "ok test environment had no cargo"
