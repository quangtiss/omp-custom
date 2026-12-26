#!/usr/bin/env sh
# Kiểm tra nhanh repo còn đúng "tinh thần dự án" trước khi commit:
# cài/update một lệnh cho cả omp + omp-web, không hardcode OS/dev path, update
# web có progress thật và README có ảnh/hướng dẫn khớp sản phẩm.
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
failed=0

ok() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1" >&2; failed=1; }

need_file() {
  if [ -s "$1" ]; then ok "có $1"; else fail "thiếu/rỗng $1"; fi
}

need_grep() {
  pattern=$1
  file=$2
  label=$3
  if grep -q -- "$pattern" "$file"; then ok "$label"; else fail "$label (không thấy '$pattern' trong $file)"; fi
}

# 1. README: cài và cập nhật đều một lệnh, có ảnh chụp omp-web thật.
need_grep 'install.sh | sh' README.md 'README có lệnh cài một lệnh (Unix/WSL)'
need_grep 'install.ps1 | iex' README.md 'README có lệnh cài một lệnh (Windows)'
need_grep 'omp-custom-update' README.md 'README có lệnh cập nhật all-in-one'
need_grep 'docs/screenshots/omp-web-chat.png' README.md 'README nhúng ảnh chat omp-web'
need_grep 'docs/screenshots/omp-web-update-progress.png' README.md 'README nhúng ảnh progress update'
need_file docs/screenshots/omp-web-chat.png
need_file docs/screenshots/omp-web-update-progress.png
if ! grep -q 'Ba tầng cập nhật, ba chủ sở hữu khác nhau' README.md; then
  ok 'README không còn mô tả cập nhật tách 3 tầng'
else
  fail 'README còn mô tả cập nhật tách 3 tầng'
fi
if ! grep -q 'ba dòng, mỗi dòng một nút' README.md; then
  ok 'README không còn mô tả modal 3 nút'
else
  fail 'README còn mô tả modal 3 nút'
fi

# 1b. Máy trắng / bản cũ phải có đường nâng cấp rõ ràng và được test.
need_grep 'Máy trắng hoặc đang dùng bản cũ' README.md 'README có mục máy trắng / bản cũ'
need_grep 'chưa có `omp`' README.md 'README nói máy chưa có omp vẫn cài một lệnh'
need_grep 'Thiếu cargo' README.md 'README giải thích lỗi Update all của bản cũ'
need_grep 'OMP_CUSTOM_OMP_INSTALL_URL' install.sh 'install.sh cài omp khi máy trắng (có URL override)'
need_grep 'OMP_CUSTOM_OMP_INSTALL_URL' install.ps1 'install.ps1 cài omp khi máy trắng (có URL override)'
if grep -Eq '^[[:space:]]*Expand-Archive([[:space:]]|$)' install.ps1; then
  fail 'install.ps1 dùng Expand-Archive -Force (lỗi overload ExtractToDirectory trên Windows PowerShell 5.1/.NET cũ)'
else
  ok 'install.ps1 không dùng Expand-Archive -Force'
fi
need_grep 'ZipFile]::ExtractToDirectory' install.ps1 'install.ps1 giải nén bằng ZipFile.ExtractToDirectory 2 tham số'
need_grep 'UTF8Encoding($false)' install.ps1 'install.ps1 ghi stamp UTF-8 không BOM'
need_grep 'custom_version_from_stamp' apps/omp-web/src/main.rs 'server đọc stamp chịu được BOM cũ'
need_grep 'uFEFF' extensions/update-check.ts 'extension bỏ BOM khi đọc stamp cũ'
need_grep 'fresh machine without omp' tests/install-update.sh 'test cài máy trắng/không omp'
need_grep 'Fresh Windows machine without omp' .github/workflows/ci.yml 'CI test cài Windows máy trắng'
need_grep 'bản cũ' AGENTS.md 'AGENTS quy định tương thích bản cũ/máy trắng'
need_grep 'chưa có `omp`' AGENTS.md 'AGENTS quy định máy chưa có omp'

# 2. Bộ cài/update giữ một lệnh và luôn có omp-web prebuilt.
need_grep 'releases/download/web-main' install.sh 'install.sh hiểu prebuilt web-main'
need_grep 'releases/download/web-main' install.ps1 'install.ps1 hiểu prebuilt web-main'
if grep -q 'data-update-run="${layer}"' apps/omp-web/web/app.js; then
  fail 'web UI còn nút update theo tầng'
else
  ok 'web UI chỉ có một action update'
fi
need_grep 'data-update-run="all"' apps/omp-web/web/app.js 'web UI có nút update all duy nhất'

# 3. Progress khi update phải đi xuyên suốt updater -> bridge -> modal.
for f in install.sh bin/omp-custom-update apps/omp-web/src/main.rs; do
  need_grep 'OMP_PROGRESS' "$f" "protocol OMP_PROGRESS trong $f"
done
for f in install.ps1 bin/omp-custom-update.ps1; do
  need_grep 'OMP_PROGRESS' "$f" "protocol OMP_PROGRESS trong $f"
done
need_grep 'renderUpdateRunning' apps/omp-web/web/app.js 'modal có màn hình progress khi update'
need_grep 'data-updating="1"' apps/omp-web/web/app.js 'modal progress có trạng thái đang chạy'
need_grep 'updatePct' apps/omp-web/web/app.js 'modal hiển thị % update'
need_grep 'updateStep' apps/omp-web/web/app.js 'modal hiển thị bước update'
need_grep 'updateDetail' apps/omp-web/web/app.js 'modal hiển thị chi tiết đang chạy'
need_grep 'refreshUpdateModalProgress' apps/omp-web/web/app.js 'progress cập nhật trực tiếp vào modal'
need_grep '--progress' tests/install-update.sh 'test cài/update kiểm tra progress stream'
need_grep 'shows live percent, step and detail' apps/omp-web/tests/e2e.js 'e2e kiểm tra modal progress live'
need_grep 'reopens the live progress dialog' apps/omp-web/tests/e2e.js 'e2e kiểm tra bấm lại pill khi đang update'

# 4. Không hardcode đường dẫn máy dev.
# Ghép pattern lúc chạy để chính file test không tự khớp với nó.
DEV_USER="$(printf '%s' 'trust' 'wowweb')"
DEV_ROOT="omp-$(printf '%s' 'custom')"
if grep -RInI --binary-files=without-match --exclude-dir=.git --exclude-dir=target --exclude-dir=node_modules \
  -E "/Users/${DEV_USER}|Projects/${DEV_ROOT}" . >/tmp/omp-spirit-devs.txt; then
  fail "còn đường dẫn máy dev: $(head -1 /tmp/omp-spirit-devs.txt)"
else
  ok 'không có đường dẫn máy dev'
fi
rm -f /tmp/omp-spirit-devs.txt

# 5. PowerShell 5.1 đọc script không BOM là ANSI: script phải ASCII-only.
for f in install.ps1 bin/omp-custom-update.ps1 bin/omp-web.ps1; do
  if LC_ALL=C grep -n '[^ -~]' "$f" >/tmp/omp-spirit-nonascii.txt; then
    fail "PowerShell script chứa ký tự non-ASCII ($f: $(head -1 /tmp/omp-spirit-nonascii.txt))"
  else
    ok "$f là ASCII-only"
  fi
done
rm -f /tmp/omp-spirit-nonascii.txt

# 6. CI phải chạy các chốt này để không phụ thuộc người dùng báo lỗi.
need_grep 'tests/install-update.sh' .github/workflows/ci.yml 'CI chạy test cài/update một lệnh'
need_grep 'todo-progress.test.mjs' .github/workflows/ci.yml 'CI chạy test workflow plan/todo'
need_grep 'Overall:' extensions/todo-progress.ts 'extension lấy kết quả todo làm chuẩn'
need_grep 'NO_PLAN_AFTER' extensions/todo-progress.ts 'extension nhắc tạo plan khi chưa có'
need_grep 'tests/spirit-check.sh' .github/workflows/ci.yml 'CI chạy spirit check'
need_grep 'OMP_PROGRESS' AGENTS.md 'AGENTS quy định protocol progress update'

if [ "$failed" != 0 ]; then
  printf 'spirit-check: FAILED\n' >&2
  exit 1
fi
printf 'spirit-check: all passed\n'
