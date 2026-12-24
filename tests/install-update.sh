#!/usr/bin/env sh
# Offline check for the one-command installer/updater:
# - install with no cargo in PATH (uses OMP_WEB_BINARY_URL stand-in)
# - update in one command with no cargo in PATH, asserting omp update runs and web binary updates
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/omp-custom-install.XXXXXX")"
cleanup() { rm -rf "$TMP"; }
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

# Real no-cargo machine check: PATH used by install.sh was empty of cargo.
env -i PATH="$NO_CARGO_PATH" sh -c '! command -v cargo >/dev/null 2>&1' || {
  echo "test environment unexpectedly has cargo in PATH" >&2
  exit 1
}
echo "ok test environment had no cargo"
