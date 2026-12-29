# omp-custom ✨

Chào bạn 👋 Đây là bộ cấu hình [omp](https://github.com/can1357/oh-my-pi) (oh-my-pi) của mình: theme, status line, model, extension, skill — kèm **omp-web** để dùng trong browser. Mục tiêu rất đơn giản: **máy mới, hệ điều hành nào cũng chỉ cần một lệnh** là có lại môi trường quen dùng, kể cả khi chưa cài `omp` hay `cargo`. Dùng CLI hay web đều được, chung một bộ config 🎯

> 🤖 Agent/contributor: đọc [AGENTS.md](AGENTS.md) trước khi sửa repo này.
> 📌 Trạng thái đã chốt (skill nào bỏ, số đo context, sự cố đã xảy ra): [STATE.md](STATE.md).
> 🗺️ Bản đồ sửa nhanh theo tầng, luồng RPC/Web và biên giới port sang Pi: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 👀 Xem trước omp-web

Ảnh chụp giao diện thật (dùng dữ liệu demo, không có token/chat thật):

![omp-web chat UI](docs/screenshots/omp-web-chat.png)

Cập nhật toàn bộ từ Web UI — hộp thoại ở lại và cập nhật trực tiếp % + bước đang chạy:

![omp-web update progress](docs/screenshots/omp-web-update-progress.png)

## 🚀 Cài một lệnh

Máy mới chỉ cần **một lệnh** — không cần cài `omp` trước, không cần Rust/cargo, không cài `omp-web` riêng:

**macOS / Linux / WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh
```

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex
```

**Từ bản clone**

```sh
git clone https://github.com/quangtiss/omp-custom.git
cd omp-custom
./install.sh          # Windows: .\install.ps1
```

Chỉ một lệnh là xong, script tự làm hết:

1. 🧱 Cài `omp` từ nguồn chính thức (`https://omp.sh/install` hoặc `install.ps1`) nếu máy chưa có.
2. 🎨 Chép cấu hình, extension, skill, theme vào `${OMP_AGENT_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.omp/agent}}` (file cũ tự backup vào `<agent-dir>/backups/<timestamp>/`).
3. 🌐 Cài luôn **omp-web**: binary `omp-web-server` + lệnh `omp-web` (prebuilt nếu không có Rust/cargo, hoặc build source trên macOS/Linux khi có `cargo`).
4. 🔄 Cài `omp-custom-update` để lần sau cập nhật cả bộ bằng đúng một lệnh.

### Yêu cầu theo hệ điều hành

| Hệ điều hành | Script | Cần có sẵn |
|---|---|---|
| macOS | `install.sh` | `curl` hoặc `wget`, `tar` (có sẵn); không cần Rust/cargo |
| Linux | `install.sh` | `curl` hoặc `wget`, `tar`; Alpine: `apk add libstdc++ libgcc` (binary omp cần); không cần Rust/cargo |
| WSL | `install.sh` | như Linux |
| Windows | `install.ps1` (PowerShell 5.1+) | không cần Rust/cargo; dùng `winget` nếu có để cài `rtk` |

Về `omp-web` 📦:

- **macOS/Linux:** có `cargo` thì build `apps/omp-web` từ checkout; không có thì tải prebuilt `omp-web-server`.
- **Windows:** mặc định dùng prebuilt `omp-web-windows-x64.exe` — không cần `cargo`/`link.exe`, tránh luôn cảnh báo lỗi khi máy có GNU `link.exe` của Git/MSYS nhưng thiếu Visual Studio C++ Build Tools. Nếu muốn build source thì cài Visual Studio "Desktop development with C++" rồi đặt `OMP_CUSTOM_BUILD_SOURCE=1`.
- Prebuilt lấy từ GitHub Releases (`web-main` rolling hoặc release `v<VERSION>`) cho macOS (arm64/x64), Linux (x64/arm64, link tĩnh) và Windows (x64).

`install.sh` từ chối chạy trong Git Bash/MSYS2/Cygwin và chỉ sang `install.ps1`. Không có đường dẫn tuyệt đối hay `~` nào trong cấu hình, nên cùng một bộ file dùng được cho cả ba hệ.

## 🧓 Máy trắng hoặc đang dùng bản cũ

- **Máy chưa từng cài gì / chưa có `omp`:** chạy lệnh cài một lần ở trên. Installer tự cài `omp` từ nguồn chính thức nếu thiếu, rồi cài luôn `omp-web-server` — không cần `cargo`, không cần clone repo trước.
- **Máy đang dùng bản `omp-custom` cũ (trước `0.8.0`):** bản cũ đó khi bấm **Update all** có thể báo `Thiếu cargo — cài Rust...` hoặc `Không thấy .../apps/omp-web` vì bản cũ đòi `cargo`/checkout cho bước web. Không phải hỏng bản mới — bản cũ chưa có cơ chế prebuilt. Để lên bản mới chỉ cần **một lần**:
  - chạy lại lệnh cài một lệnh (macOS/Linux/WSL hoặc Windows) ở trên — nó thay cả updater, wrapper và `omp-web`; hoặc
  - nếu UI cũ có dòng cập nhật riêng cho `omp-custom` (config/extensions/skills), bấm dòng đó thay vì nút **Update all**; hoặc
  - chạy `omp-custom-update` trong terminal (không tham số).
  Sau lần nâng cấp đó, updater mới dùng một lệnh thống nhất và nút Cập nhật trong web chạy trơn tru cho các bản sau.
- Tương thích ngược: updater mới vẫn nhận tham số tầng cũ (`web|engine|custom|all`) và biến `OMP_UPDATE_PROGRESS`; server mới dùng biến môi trường thay vì flag mới để bản updater cũ vẫn cập nhật được.

## 🌐 Web UI — mở là dùng

Web UI nằm trong `apps/omp-web` và **được cài luôn trong một lệnh cài đặt** dưới dạng binary `omp-web-server` (không cần cargo trên máy đích):

```sh
omp-web                 # start instance mặc định nếu chưa chạy rồi mở browser
```

Lệnh quản lý `omp-web` được đặt vào `~/.local/bin` (Unix; đổi bằng `OMP_CUSTOM_BIN_DIR`) hoặc `%LOCALAPPDATA%\omp\omp-web.cmd` (Windows):

```sh
omp-web                 # mở instance mặc định (tự start nếu chưa chạy)
omp-web status          # port, pid, số chat đang mở, URL
omp-web start --cwd /path/to/project
omp-web new             # thêm một instance ở port kế tiếp
omp-web open 8787       # mở lại instance đang chạy
omp-web stop            # dừng instance mặc định
omp-web stop all        # dừng tất cả
omp-web logs            # xem log
```

Bind chỉ loopback; URL có token. Chi tiết tính năng và shortcut:
[apps/omp-web/README.md](apps/omp-web/README.md).

## 🔄 Cập nhật — một lệnh là xong

Một version chung cho cả repo (`VERSION`). Mỗi lần cài, `install.sh`/`install.ps1` ghi `~/.omp/agent/.omp-custom.json` để CLI và web biết bản đang dùng.

**Một lệnh cập nhật cả bộ** — không tách tầng: engine `omp`, repo này (config/extensions/skills) và binary `omp-web` (kèm restart instance đang chạy nếu rảnh):

```sh
omp-custom-update          # engine omp + omp-custom + omp-web, một lệnh
omp-custom-update --check  # kiểm tra bản hiện tại / bản mới; exit 10 nếu có bản mới
```

- **CLI**: extension `update-check.ts` kiểm tra `VERSION` tối đa 12 giờ/lần; `/update` chạy `omp-custom-update`.
- **Web UI**: chỉ một nút **Cập nhật**. Khi bắt đầu, hộp thoại **ở lại** và cập nhật trực tiếp % + bước đang chạy (chuẩn bị → cài omp-custom → tải/build omp-web → cập nhật engine → restart). Đóng hộp thoại vẫn cập nhật tiếp; bấm lại vào pill tiến trình ở sidebar để mở lại đúng màn hình tiến trình.
- Tự restart instance khi không có lượt đang chạy (macOS, Linux, WSL và Windows; Windows cài binary mới cạnh bản cũ rồi wrapper restart theo pointer). Nếu đang có phiên chạy, Web UI giữ nút **Khởi động lại omp-web** trên rail/topbar thay vì toast mờ; bấm lại sau khi lượt xong để nhận bản mới (hoặc chạy `omp-web restart`).
- Tải file cài/install bị chặn mạng sẽ có timeout/retry rõ ràng (macOS/Linux/Windows) và bridge tự dừng child nếu quá 150 giây không có tiến trình, báo lỗi thay vì đứng mãi ở 4%.
- Tắt kiểm tra: `OMP_CUSTOM_NO_UPDATE_CHECK=1`.

## ✅ Sau khi cài

1. Khôi phục đăng nhập provider (không nằm trong repo). Chọn một cách:
   - Máy cũ: `omp auth export > omp-credentials.json` (giữ file bí mật, đừng commit), máy mới: `omp auth import omp-credentials.json`.
   - Hoặc đăng nhập lại trong omp; riêng `cliproxy` sẽ hỏi API key khi login.
   - CLIProxyAPI: cài binary `cli-proxy-api`, tạo `~/.cliproxy/config.yaml` (xem `config.example.yaml` upstream), rồi đăng nhập provider bằng `cli-proxy-api -codex-login` / `-claude-login` / `-kimi-login` …
2. CLI phụ thuộc được cài tự động khi có sẵn trình quản lý gói: `rtk` qua `brew` (macOS/Linux) hoặc `winget` (Windows), `graphifyy` qua `uv`, `playwright-cli` và `rea` qua `npm`. Nếu máy thiếu `brew`/`winget`/`uv`/`npm`, script in hướng dẫn cài tay. Bỏ qua bước này bằng `OMP_CUSTOM_SKIP_DEPS=1`; riêng `rea` (~202 MB) bỏ qua bằng `OMP_CUSTOM_SKIP_REA=1`. Tùy chọn cài `skillspector` để quét bảo mật.
3. Trên macOS, nếu có Xcode CLT thì `install.sh` build `vn-type`/`ocr` vào `~/.local/bin`; lần đầu dùng `vn-type` phải cấp quyền Accessibility cho app chạy `omp`.
4. Tùy chọn: `omp tiny-models download lfm2.5-230m` (~214 MB) để `title.generator: tiny` sinh tiêu đề session bằng model local thay vì im lặng bỏ qua.
5. Chạy `omp`.

## 🧩 Extension, skill & công cụ

| Thành phần | Loại | Upstream | Tác dụng | Cần cài ngoài |
|---|---|---|---|---|
| `rtk.ts` | extension | [rtk-ai/rtk](https://github.com/rtk-ai/rtk) | Viết lại lệnh bash sang `rtk` để giảm token | `rtk` ≥ 0.23.0 trong PATH — script tự cài qua brew/winget |
| `cli-anything/` | extension | [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything) | Slash command `/cli-anything` xây CLI harness cho app GUI | — |
| `extensions/ponytail/` | extension + skill | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | Lazy senior dev mode, `/ponytail*` | — |
| `skills/graphify/` | skill | [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify) | `/graphify` dựng knowledge graph từ code/docs | CLI `graphifyy` — script tự cài qua uv |
| `skills/desktop-input/` | skill + CLI | nội bộ | `vn-type` gõ từng phím (tiếng Việt được), `ocr` đọc toạ độ chữ trên màn hình cho app canvas | macOS + Xcode CLT; `install.sh` tự build vào `~/.local/bin`, lần đầu cần cấp quyền Accessibility |
| `skills/caveman`, `ultracave`, `megacave`, `caveman-commit` | skill (4) | [JuliusBrussee/caveman](https://github.com/JuliusBrussee/caveman) | Trả lời ngắn kiểu caveman: `/skill:caveman`, `ultracave`, `megacave`, `caveman-commit` | — |
| `skills/{using-superpowers,brainstorming,systematic-debugging,requesting-code-review,receiving-code-review,verification-before-completion,dispatching-parallel-agents,using-git-worktrees,finishing-a-development-branch,writing-skills}` | skill (10) | [obra/superpowers](https://github.com/obra/superpowers) | Brainstorm → debug → review → verify. Đã bỏ plan/TDD vì trùng quy trình của omp và conflict với ponytail | — |
| `skills/apple-design/` | skill | [dickwu/apple-design-skill](https://github.com/dickwu/apple-design-skill) | Review UI theo 123 trang HIG của Apple; áp cho SwiftUI/UIKit, Flutter, RN, Tauri, Electron | — |
| `skills/playwright-cli/` | skill | [microsoft/playwright](https://github.com/microsoft/playwright) | Điều khiển browser qua CLI `playwright-cli` (snapshot, click, screenshot) thay vì đưa cây AX vào context | CLI `playwright-cli` (`@playwright/cli` 0.1.25, npm) — script tự cài |
| `skills/gsap-*` | skill (8) | [greensock/gsap-skills](https://github.com/greensock/gsap-skills) | GSAP đúng chuẩn: core, timeline, ScrollTrigger, plugin, React/Vue, performance | — |
| `extensions/superpowers/` | extension | [obra/superpowers](https://github.com/obra/superpowers) | Chèn bootstrap `using-superpowers` vào mỗi request (không ghi vào transcript) | — |
| `skills/design-taste-frontend/` | skill | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) | Dựng landing page công ty bằng trình duyệt thật + checker/finish gate | Node 22+, Chrome/Chromium; ffmpeg tùy chọn |
| `skills/reverse-engineer-anything/` | skill + MCP | [morluto/rea](https://github.com/morluto/rea) | Dịch ngược binary / app / JS bundle: decompile, trace, so sánh version, kèm bằng chứng | CLI `rea` (`rea-agents` 7.0.0, npm, ~202 MB) — script tự cài; Hopper/Ghidra/IDA tùy chọn |
| `skillspector` | CLI (ngoài repo) | [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) | Quét bảo mật skill/extension trước khi cài hoặc sau khi nâng cấp | `uv tool install git+https://github.com/NVIDIA/SkillSpector.git` |
| `cliproxy.ts` | extension | nội bộ | Provider model qua CLIProxyAPI local (`127.0.0.1:8317`) | CLIProxyAPI đang chạy + API key trong `~/.cliproxy/config.yaml` |
| `herdr-omp-agent-state.ts` | extension | herdr sinh tự động | Báo trạng thái agent cho herdr | herdr |

Phiên bản/commit đã pin: xem [VERSIONS.md](VERSIONS.md). Đây là bản vendor một phần asset cần thiết (không kèm test/example); muốn bản đầy đủ thì cài từ upstream.

## 📁 Repo chứa gì

| Đường dẫn trong repo | Đích trên máy | Nội dung |
|---|---|---|
| `config/config.yml` | `<agent-dir>/config.yml` | Theme, status line, model roles, computer use, approval mode, TUI; không có entry extension vì auto-discovery |
| `config/models.yml` | `<agent-dir>/models.yml` | Override tên model hiển thị thành `provider/id` |
| `config/mcp.json` | `<agent-dir>/mcp.json` | MCP servers: `rea` (stdio, `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold` để chỉ nạp 5 tool, còn lại qua `discover_tools`; cần CLI `rea` trong PATH) |
| `extensions/*.ts` | `<agent-dir>/extensions/` | `cliproxy`, `rtk`, `herdr`, `update-check`, `announce-continue`, `todo-progress` |
| `extensions/todo-progress.ts` | `<agent-dir>/extensions/` | Nudge model cập nhật `todo` (done/start/append, array/JSON task, resume) để Plan card omp-web theo đúng tiến độ; nhắc tạo plan khi chạy nhiều tool mà chưa có |
| `extensions/cli-anything/` | `<agent-dir>/extensions/cli-anything/` | CLI-Anything plugin + assets |
| `skills/graphify/` | `<agent-dir>/skills/graphify/` | Graphify skill |
| `skills/desktop-input/` | `<agent-dir>/skills/desktop-input/` | Skill gõ từng phím + OCR toạ độ (macOS) |
| `skills/caveman*`, `skills/playwright-cli`, `skills/gsap-*`, `skills/design-taste-frontend`, `skills/apple-design`, 10 skill superpowers | `<agent-dir>/skills/` | Skill vendor từ upstream (bảng trên) |
| `extensions/superpowers/` | `<agent-dir>/extensions/superpowers/` | Bootstrap superpowers chèn vào mỗi request |
| `tools/mac/*.swift` | `~/.local/bin/{vn-type,ocr}` | Nguồn 2 CLI, `install.sh` build bằng `swiftc` |
| `bin/omp-web` / `bin/omp-web.ps1` | `~/.local/bin/omp-web` / `%LOCALAPPDATA%\omp\omp-web.cmd` | Quản lý instance omp-web |
| `bin/omp-custom-update` / `bin/omp-custom-update.ps1` | `~/.local/bin/omp-custom-update` / `%LOCALAPPDATA%\omp\omp-custom-update.cmd` | Cập nhật all-in-one, phát `OMP_PROGRESS` cho web bridge |
| `.github/workflows/release.yml` | — | Build prebuilt `omp-web-server` cho macOS/Linux/Windows lên Release `v*` và `web-main` |
| `.github/workflows/ci.yml` | — | Smoke test cài/update/wrapper/server thật trên Linux + Windows |
| `tests/install-update.sh` | — | Test offline cài/update một lệnh không cần cargo + progress stream |
| `tests/spirit-check.sh` | — | Kiểm tra repo còn đúng tinh thần dự án (một lệnh, không hardcode OS, progress UI, README/ảnh) |
| `tests/todo-progress.test.mjs` | — | Test workflow plan/todo: array/JSON `done`, append fallback, resume từ session file, nudge khi chưa có plan |
| `docs/screenshots/` | — | Ảnh chụp omp-web dùng trong README |
| `extensions/ponytail/` | `<agent-dir>/extensions/ponytail/` | Ponytail plugin + skill (bản rút gọn) |
| `themes/dark-github-user-highlight-custom.json` | `<agent-dir>/themes/` | Theme tùy chỉnh |
| `VERSION` | — | Version chung của repo (config + web UI) |
| `apps/omp-web/` | — | Web UI: Rust bridge + HTML/CSS/JS, chạy trong browser |
| `docs/ARCHITECTURE.md` | — | Bản đồ tầng, luồng dữ liệu, cách thêm command/feature và biên giới chuyển sang Pi |
| `install.sh` / `install.ps1` | — | Cài omp + cấu hình trên macOS/Linux/Windows |

Không có trong repo: session, history, credential, database (`agent.db`, `models.db`, ...) và API key thật.

## 💰 Tiết kiệm token (đang bật)

| Cơ chế | Ở đâu | Ghi chú |
|---|---|---|
| Shell output minimizer | core omp (mặc định) | Nén output bash; dấu `Σ <bytes>` trong kết quả là dấu hiệu đang chạy |
| Rewrite lệnh sang `rtk` | `extensions/rtk.ts` | `git status`, `ls`, `grep`, `cat→read`, `find`, `diff`, `test`, `log`… |
| `read.summarize` | core (mặc định) | Gấp thân hàm/comment khi file ≥ 100 dòng |
| Prompt cache | provider | Giữ nguyên prefix system prompt giữa các lượt |
| Model rẻ cho việc phụ | `modelRoles.task` / `smol` | Subagent, tiêu đề, việc nhỏ chạy model flash |
| `title.generator: tiny` | `config.yml` | Chỉ chạy khi đã tải tiny model local |
| Status line có token/cost | `config.yml` | `token_total`, `cost`, `context_pct` để thấy chi phí ngay |

Đo lại bất cứ lúc nào:

```sh
rtk gain        # số lệnh đã rewrite + % token tiết kiệm
omp stats       # dashboard token/cache/cost theo model
```

Baseline đo trên máy này (2026-11-23, omp 19.1.1): rtk 267 lệnh, tiết kiệm 40.6K token (58.2%); `omp stats` 477 request, cache hit 94.2%, tổng cost $0.046. Số này chỉ để tham chiếu, không phải cam kết.

`bashInterceptor.enabled` để tắt: rtk đã rewrite lệnh, bật thêm sẽ chặn hẳn `cat`/`grep`/`find` thành tool native và làm mất các cờ lệnh người dùng gõ.

## 🔒 Bảo mật

- `config/models.yml` không chứa API key; chỉ chứa override tên model.
- Credential do omp quản lý trong agent dir/keychain, không nằm trong repo này.
- Trước khi push, kiểm tra `git diff` nếu vừa sửa file cấu hình.

### Quét skill/extension bằng SkillSpector

```sh
uv tool install git+https://github.com/NVIDIA/SkillSpector.git
skillspector scan extensions/cli-anything --no-llm
skillspector scan skills/graphify --no-llm
skillspector scan extensions/ponytail --no-llm
```

Mặc định là static scan (`--no-llm`). Finding có thể false positive với skill chứa instruction cho agent; đọc kỹ trước khi kết luận. Quét lại sau mỗi lần nâng cấp asset từ upstream.

## 🛠 Cập nhật cấu hình

- Sửa trong repo rồi chạy lại `./install.sh` (hoặc `.\install.ps1` trên Windows), hoặc
- Sửa trong agent dir, rồi copy ngược file tương ứng vào repo và commit.
- Nâng cấp extension/skill: chạy theo hướng dẫn upstream, copy lại asset vào repo, cập nhật `VERSIONS.md`.

## 📝 Ghi chú

- Không hard-code đường dẫn tuyệt đối hay home directory: mọi extension nằm trong `<agent-dir>/extensions` và tự được auto-discovery, nên `config.yml` không có entry đường dẫn nào (chạy được trên mọi OS).
- `config/models.yml` chỉ override tên của model đang có trong catalog; model mới thêm sau này sẽ hiện tên gốc cho tới khi bổ sung override.
- `extensions/herdr-omp-agent-state.ts` chỉ hoạt động khi chạy trong herdr; không dùng herdr thì bỏ qua được.
- `install.sh` chỉ dùng POSIX sh + lệnh chuẩn (không cần bash/zsh/brew); `models.yml` chỉ override tên hiển thị nên không phụ thuộc OS.
- `install.sh`/`install.ps1` không yêu cầu cargo: macOS/Linux build source nếu có Rust rồi mới fallback prebuilt; Windows mặc định dùng prebuilt `omp-web-server` từ GitHub Releases.
- Windows dùng `ZipFile.ExtractToDirectory` 2 tham số thay cho `Expand-Archive -Force` (tránh lỗi overload trên Windows PowerShell 5.1/.NET < 4.7.1) và ghi stamp UTF-8 không BOM; server/extension đọc được cả stamp cũ có BOM.
- Không hardcode đường dẫn máy dev: Unix dùng `$HOME/.local/bin` + `OMP_CUSTOM_BIN_DIR` / `OMP_WEB_STATE_DIR`; Windows dùng `%LOCALAPPDATA%\omp` + `%LOCALAPPDATA%\omp-web`; state/log của server suy ra theo biến môi trường chuẩn của từng OS (`HOME`/`USERPROFILE`/`LOCALAPPDATA`), không phụ thuộc `cargo`, `brew`, `open`, `xdg-open`, hay `pgrep`.

## 🧪 Kiểm tra trước khi commit

```sh
./tests/install-update.sh       # cài/update 1 lệnh không cargo + OMP_PROGRESS
sh tests/spirit-check.sh        # rà tinh thần dự án, docs, ảnh, ASCII PowerShell
cd apps/omp-web && sh tests/run.sh
```

`tests/spirit-check.sh` là chốt chặn để không vô tình thêm nút cập nhật tách tầng, hardcode đường dẫn một OS, làm mất progress khi update, hoặc cập nhật README thiếu ảnh/lệnh cài một lệnh.
