#!/usr/bin/env sh
# Build the macOS desktop app (arm64 or x64, matching this machine).
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
APP_DIR="$ROOT/apps/omp-fission"
DIST="$ROOT/dist"
VERSION=$(tr -d '[:space:]' < "$ROOT/VERSION")

cd "$APP_DIR"
cargo build --release --locked

TARGET_DIR="${CARGO_TARGET_DIR:-$APP_DIR/target}"
APP="$DIST/omp.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$DIST"
cp "$TARGET_DIR/release/omp-fission" "$APP/Contents/MacOS/"
cp Info.plist "$APP/Contents/"
mkdir -p "$APP/Contents/Resources"
cp Resources/AppIcon.icns "$APP/Contents/Resources/"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist" 2>/dev/null || true
codesign --force --sign - "$APP" >/dev/null 2>&1

case "$(uname -m)" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) ARCH=$(uname -m) ;;
esac
ZIP="$DIST/omp-fission-macos-$ARCH.zip"
ditto -c -k --keepParent "$APP" "$ZIP"
echo "built: $ZIP (v$VERSION)"
