#!/usr/bin/env sh
# Cài omp-custom trên macOS/Linux (kể cả WSL) trong một lệnh: cài omp nếu chưa
# có, chép cấu hình/extension/skill và cài binary omp-web (không cần cargo).
# Dùng được cả khi clone repo lẫn khi chạy qua pipe:
#   curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh
set -eu

REPO_SLUG="quangtiss/omp-custom"
REF="main"
TARBALL="https://codeload.github.com/$REPO_SLUG/tar.gz/refs/heads/$REF"
BIN_DIR="${OMP_CUSTOM_BIN_DIR:-$HOME/.local/bin}"

# Machine-readable progress lines for the web bridge (stderr; human output stays
# on stdout). Enabled only when the updater sets OMP_UPDATE_PROGRESS=1.
progress() {
  [ "${OMP_UPDATE_PROGRESS:-}" = 1 ] || return 0
  printf 'OMP_PROGRESS\t%s\t%s\t%s\n' "$1" "$2" "${3:-}" >&2
}

case "$(uname -s 2>/dev/null || echo unknown)" in
  MINGW*|MSYS*|CYGWIN*)
    echo "Windows: dùng PowerShell thay vì sh:"
    echo "  irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex"
    exit 1
    ;;
esac

# curl hoặc wget; một số distro tối giản chỉ có một trong hai.
fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --connect-timeout 15 --max-time 120 --retry 2 --retry-delay 2 "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- --timeout=30 --tries=2 "$1"
  else
    echo "Cần curl hoặc wget để tải xuống." >&2
    return 1
  fi
}

download_to() {
  url="$1"
  dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 1 --connect-timeout 15 --max-time 300 -o "$dest" "$url" 2>/dev/null
  elif command -v wget >/dev/null 2>&1; then
    wget -q --timeout=30 --tries=2 -O "$dest" "$url" 2>/dev/null
  else
    echo "Cần curl hoặc wget để tải xuống." >&2
    return 1
  fi
}

web_platform() {
  case "$(uname -s 2>/dev/null || echo unknown):$(uname -m 2>/dev/null || echo unknown)" in
    Darwin:arm64) echo darwin-arm64 ;;
    Darwin:x86_64) echo darwin-x64 ;;
    Linux:x86_64|Linux:amd64) echo linux-x64 ;;
    Linux:aarch64|Linux:arm64) echo linux-arm64 ;;
    *) return 1 ;;
  esac
}

# Web UI is part of the install, never a separate cargo step for users. Prefer
# building the checkout when cargo exists; otherwise fetch the prebuilt server
# for this OS/arch from the release (falling back to the rolling web-main build).
install_web() {
  mkdir -p "$BIN_DIR"
  web_src="$REPO_DIR/apps/omp-web"
  candidate=""
  if [ -z "${OMP_CUSTOM_FORCE_PREBUILT:-}" ] && [ -d "$web_src" ] && [ -f "$web_src/Cargo.toml" ] && command -v cargo >/dev/null 2>&1; then
    echo "Đang build omp-web từ source…"
    progress 46 web_build "omp-web (source)"
    if ( cd "$web_src" && cargo build --release --quiet ); then
      if [ -x "$web_src/target/release/omp-web" ]; then
        candidate="$web_src/target/release/omp-web"
      fi
    fi
    if [ -z "$candidate" ]; then
      echo "Build omp-web thất bại — thử tải bản dựng sẵn cho hệ điều hành này…" >&2
    fi
  fi

  if [ -z "$candidate" ]; then
    platform="$(web_platform || true)"
    if [ -z "$platform" ]; then
      echo "Chưa có bản dựng sẵn omp-web cho hệ điều hành này. Cài cargo (https://rustup.rs) rồi chạy lại install.sh." >&2
      return 1
    fi
    asset="omp-web-$platform"
    progress 50 web_download "$asset"
    tmp="$BIN_DIR/.omp-web-server.download"
    rm -f "$tmp"
    ok=0
    if [ -n "${OMP_WEB_BINARY_URL:-}" ]; then
      url="$OMP_WEB_BINARY_URL"
      case "$url" in
        file://*) url="${url#file://}" ;;
      esac
      if [ -f "$url" ] && [ -s "$url" ]; then
        cp "$url" "$tmp" && ok=1
      elif download_to "$url" "$tmp" && [ -s "$tmp" ]; then
        ok=1
      fi
      [ "$ok" = 1 ] || echo "Không tải được OMP_WEB_BINARY_URL=$OMP_WEB_BINARY_URL" >&2
    else
      version="$(tr -d '[:space:]' < "$REPO_DIR/VERSION" 2>/dev/null || true)"
      [ -n "$version" ] || version="0.0.0"
      for url in \
        "https://github.com/$REPO_SLUG/releases/download/v$version/$asset" \
        "https://github.com/$REPO_SLUG/releases/download/web-main/$asset"; do
        rm -f "$tmp"
        if download_to "$url" "$tmp" && [ -s "$tmp" ]; then
          ok=1
          break
        fi
      done
    fi
    if [ "$ok" != 1 ]; then
      rm -f "$tmp"
      echo "Không tải được omp-web-server cho $platform ($asset) và không build được từ source." >&2
      echo "Kiểm tra mạng/GitHub Releases hoặc cài Rust (https://rustup.rs) rồi chạy lại." >&2
      return 1
    fi
    candidate="$tmp"
  fi

  progress 62 web_install "omp-web-server"
  cp "$candidate" "$BIN_DIR/.omp-web-server.tmp"
  chmod +x "$BIN_DIR/.omp-web-server.tmp"
  mv -f "$BIN_DIR/.omp-web-server.tmp" "$BIN_DIR/omp-web-server"
  rm -f "$BIN_DIR/.omp-web-server.download"
  echo "installed: omp-web-server"
  progress 68 web "omp-web-server"
}

CLEANUP_DIR=""
cleanup() {
  if [ -n "$CLEANUP_DIR" ]; then
    rm -rf "$CLEANUP_DIR"
  fi
}
trap cleanup EXIT HUP INT TERM

# 1. Xác định thư mục repo (checkout hoặc tải tarball khi chạy qua pipe).
REPO_DIR=""
if [ -n "${OMP_CUSTOM_DIR:-}" ] && [ -f "$OMP_CUSTOM_DIR/config/config.yml" ]; then
  REPO_DIR="$OMP_CUSTOM_DIR"
else
  case "${0:-}" in
    */*) HERE="$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)" ;;
    *) HERE="" ;;
  esac
  if [ -n "$HERE" ] && [ -f "$HERE/config/config.yml" ]; then
    REPO_DIR="$HERE"
  fi
fi

# `sh install.sh` reports $0 as the bare name, so the branch above finds nothing
# and the run silently installs the published tarball -- a local edit then looks
# applied while the machine keeps the old file. Fall back to the script's own
# directory when the shell exposes it.
if [ -z "$REPO_DIR" ] && [ -n "${BASH_SOURCE:-}" ]; then
  HERE="$(cd "$(dirname "$BASH_SOURCE")" 2>/dev/null && pwd || true)"
  if [ -n "$HERE" ] && [ -f "$HERE/config/config.yml" ]; then
    REPO_DIR="$HERE"
  fi
fi

if [ -z "$REPO_DIR" ]; then
  echo "Đang tải omp-custom ($REF)..."
  progress 6 prepare "omp-custom ($REF)"
  CLEANUP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/omp-custom.XXXXXX")"
  if ! fetch "$TARBALL" > "$CLEANUP_DIR/repo.tar.gz"; then
    echo "Không tải được omp-custom ($TARBALL)." >&2
    exit 1
  fi
  if ! tar -xz -f "$CLEANUP_DIR/repo.tar.gz" -C "$CLEANUP_DIR"; then
    echo "Giải nén omp-custom thất bại." >&2
    exit 1
  fi
  # GitHub tarball bọc trong một thư mục; tìm nó thay vì dựa vào --strip-components (busybox tar không có).
  REPO_DIR="$(find "$CLEANUP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  if [ -z "$REPO_DIR" ]; then
    echo "Giải nén thất bại." >&2
    exit 1
  fi
fi

# 2. Cài omp nếu máy chưa có.
progress 8 prepare "repository ready"
if ! command -v omp >/dev/null 2>&1; then
  omp_install_url="${OMP_CUSTOM_OMP_INSTALL_URL:-https://omp.sh/install}"
  echo "Chưa có omp, đang cài từ $omp_install_url ..."
  progress 14 engine "installing omp"
  if ! omp_installer="$(fetch "$omp_install_url")"; then
    echo "Không tải được trình cài omp ($omp_install_url)." >&2
    exit 1
  fi
  if [ -z "$omp_installer" ]; then
    echo "Trình cài omp tải về rỗng." >&2
    exit 1
  fi
  if ! printf '%s\n' "$omp_installer" | sh; then
    echo "Cài omp thất bại." >&2
    exit 1
  fi
  PATH="$BIN_DIR:$HOME/.local/bin:$HOME/bin:$HOME/.omp/bin:/usr/local/bin:$PATH"
  export PATH
fi

if ! command -v omp >/dev/null 2>&1; then
  echo "Cài omp xong nhưng không thấy lệnh 'omp' trong PATH."
  echo "Mở terminal mới rồi chạy lại script này."
  exit 1
fi

# 3. Chép cấu hình vào agent dir.
AGENT_DIR="${OMP_AGENT_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.omp/agent}}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$AGENT_DIR/backups/$STAMP"

mkdir -p "$AGENT_DIR/extensions" "$AGENT_DIR/themes"

install_file() {
  SRC="$1"
  DEST="$2"
  REL="$3"
  if [ -e "$DEST" ] && ! cmp -s "$SRC" "$DEST"; then
    mkdir -p "$BACKUP_DIR/$(dirname "$REL")"
    cp -p "$DEST" "$BACKUP_DIR/$REL"
    echo "backup:    $REL"
  fi
  mkdir -p "$(dirname "$DEST")"
  cp "$SRC" "$DEST"
  echo "installed: $REL"
}

install_tree() {
  SRC_ROOT="$1"
  DEST_ROOT="$2"
  PREFIX="$3"
  find "$SRC_ROOT" -type f | while IFS= read -r f; do
    rel="${f#"$SRC_ROOT"/}"
    install_file "$f" "$DEST_ROOT/$rel" "$PREFIX/$rel"
  done
}

progress 24 custom "config, extensions, skills"
install_file "$REPO_DIR/config/config.yml" "$AGENT_DIR/config.yml" config.yml
install_file "$REPO_DIR/config/models.yml" "$AGENT_DIR/models.yml" models.yml
install_file "$REPO_DIR/config/mcp.json" "$AGENT_DIR/mcp.json" mcp.json
# Global agent rules (model-usage policy). install_file backs up an existing copy.
install_file "$REPO_DIR/config/AGENTS.md" "$AGENT_DIR/AGENTS.md" AGENTS.md

for f in "$REPO_DIR"/extensions/*; do
  [ -e "$f" ] || continue
  name="$(basename "$f")"
  if [ -d "$f" ]; then
    install_tree "$f" "$AGENT_DIR/extensions/$name" "extensions/$name"
  else
    install_file "$f" "$AGENT_DIR/extensions/$name" "extensions/$name"
  fi
done

if [ -d "$REPO_DIR/skills" ]; then
  install_tree "$REPO_DIR/skills" "$AGENT_DIR/skills" skills
fi


for f in "$REPO_DIR"/themes/*.json; do
  [ -e "$f" ] && install_file "$f" "$AGENT_DIR/themes/$(basename "$f")" "themes/$(basename "$f")"
done

chmod 600 "$AGENT_DIR/config.yml" "$AGENT_DIR/models.yml" 2>/dev/null || true
progress 38 custom ""

# 4. CLI updater, omp-web server binary + install stamp.
mkdir -p "$BIN_DIR"
progress 42 web ""
install_web
if [ -d "$REPO_DIR/bin" ]; then
  for f in "$REPO_DIR"/bin/*; do
    [ -f "$f" ] || continue
    name="$(basename "$f")"
    case "$name" in *.ps1) continue ;; esac
    # Atomic replace: this script itself may be the running copy (the web UI
    # launches the installed omp-custom-update), and truncating a script a shell
    # is still reading makes it execute garbage. Rename keeps the old inode.
    cp "$f" "$BIN_DIR/.$name.tmp"
    chmod +x "$BIN_DIR/.$name.tmp"
    mv -f "$BIN_DIR/.$name.tmp" "$BIN_DIR/$name"
    echo "installed: $BIN_DIR/$name"
  done
fi
progress 72 custom "CLI wrappers"

VERSION="$(tr -d '[:space:]' < "$REPO_DIR/VERSION" 2>/dev/null || true)"
VERSION="${VERSION:-unknown}"
COMMIT="$(git -C "$REPO_DIR" rev-parse --short HEAD 2>/dev/null || true)"
cat > "$AGENT_DIR/.omp-custom.json" <<EOF
{"version":"$VERSION","commit":"$COMMIT","installed_at":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
echo "installed: .omp-custom.json (v$VERSION)"
progress 76 stamp "v$VERSION"

if [ -d "$BACKUP_DIR" ]; then
  echo "Bản cũ đã sao lưu tại: $BACKUP_DIR"
fi

# 5. CLI phụ thuộc. Bỏ qua bằng OMP_CUSTOM_SKIP_DEPS=1.
if [ -z "${OMP_CUSTOM_SKIP_DEPS:-}" ]; then
  progress 78 deps ""
  if command -v rtk >/dev/null 2>&1; then
    echo "rtk: đã có ($(rtk --version 2>/dev/null | head -1))"
  elif command -v brew >/dev/null 2>&1; then
    echo "Đang cài rtk (rewrite lệnh để tiết kiệm token)..."
    if brew install rtk; then
      command -v rtk >/dev/null 2>&1 || \
        echo "Đã cài rtk nhưng lệnh chưa có trong PATH — thêm '$(brew --prefix)/bin' vào PATH rồi mở terminal mới."
    else
      echo "Cài rtk thất bại — cài tay: https://github.com/rtk-ai/rtk"
    fi
  else
    echo "Thiếu rtk: cài theo https://github.com/rtk-ai/rtk (macOS: brew install rtk; Linux/WSL: theo hướng dẫn trong repo rtk)"
  fi

  if command -v graphify >/dev/null 2>&1; then
    echo "graphifyy: đã có"
  elif command -v uv >/dev/null 2>&1; then
    echo "Đang cài graphifyy (skill /graphify)..."
    if uv tool install graphifyy; then
      command -v graphify >/dev/null 2>&1 || \
        echo "Đã cài nhưng '$BIN_DIR' chưa có trong PATH — thêm vào rồi mở terminal mới."
    else
      echo "Cài graphifyy thất bại — chạy tay: uv tool install graphifyy"
    fi
  else
    echo "Thiếu graphifyy: cài bằng 'uv tool install graphifyy' (https://docs.astral.sh/uv/)"
  fi

  if command -v playwright-cli >/dev/null 2>&1; then
    echo "playwright-cli: đã có ($(playwright-cli --version 2>/dev/null | tail -n 1))"
  elif command -v npm >/dev/null 2>&1; then
    echo "Đang cài @playwright/cli (skill /skill:playwright-cli)..."
    npm install -g @playwright/cli@0.1.25 >/dev/null 2>&1 \
      || echo "Cài playwright-cli thất bại — chạy tay: npm install -g @playwright/cli@0.1.25"
  else
    echo "Thiếu playwright-cli: cài npm rồi 'npm install -g @playwright/cli@0.1.25'"
  fi

  # REA (MCP server) — 202 MB, chậm; bỏ qua bằng OMP_CUSTOM_SKIP_REA=1.
  if [ -z "${OMP_CUSTOM_SKIP_REA:-}" ]; then
    if command -v rea >/dev/null 2>&1; then
      echo "rea: đã có ($(rea --version 2>/dev/null | tail -n 1))"
    elif command -v npm >/dev/null 2>&1; then
      echo "Đang cài rea-agents (MCP server /skill:reverse-engineer-anything)..."
      npm install -g rea-agents@7.0.0 >/dev/null 2>&1 \
        || echo "Cài rea-agents thất bại — chạy tay: npm install -g rea-agents@7.0.0"
    else
      echo "Thiếu rea: cài npm rồi 'npm install -g rea-agents@7.0.0'"
    fi
  fi
fi

# 6. desktop-input: build từ repo, không phải dependency ngoài, nên không nằm trong cổng SKIP_DEPS.
# Chỉ macOS, vì CGEvent và Vision không có trên Linux/Windows.
if [ -z "${OMP_CUSTOM_SKIP_TOOLS:-}" ] && [ "$(uname -s 2>/dev/null)" = "Darwin" ] && [ -d "$REPO_DIR/tools/mac" ]; then
  progress 82 tools ""
  if command -v swiftc >/dev/null 2>&1; then
    mkdir -p "$BIN_DIR"
    for tool in vn-type ocr; do
      if [ ! -x "$BIN_DIR/$tool" ] || [ "$REPO_DIR/tools/mac/$tool.swift" -nt "$BIN_DIR/$tool" ]; then
        if swiftc -O "$REPO_DIR/tools/mac/$tool.swift" -o "$BIN_DIR/$tool" 2>/dev/null; then
          echo "built:     $tool"
        else
          echo "Build $tool thất bại — cần Xcode Command Line Tools: xcode-select --install"
        fi
      else
        echo "$tool: đã có"
      fi
    done
  else
    echo "Thiếu swiftc (Xcode Command Line Tools) — bỏ qua vn-type và ocr."
  fi
fi

progress 84 custom ""
echo "Xong. Chạy 'omp' để kiểm tra."
