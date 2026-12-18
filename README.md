# omp-custom

Cấu hình [omp](https://github.com/can1357/oh-my-pi) (oh-my-pi) của tôi: theme, status line, model, extension, skill — và web UI chạy trong browser. Mục đích: máy mới, hệ điều hành nào cũng chỉ cần một lệnh là có lại môi trường quen dùng — kể cả khi chưa cài omp. Dùng CLI hay web đều được; config dùng chung.

> Agent/contributor: đọc [AGENTS.md](AGENTS.md) trước khi sửa repo này.
> Trạng thái đã chốt (skill nào bỏ, số đo context, sự cố đã xảy ra): [STATE.md](STATE.md).
> Bản đồ sửa nhanh theo tầng, luồng RPC/Web và biên giới port sang Pi: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Cài một lệnh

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

Script tự cài omp từ nguồn chính thức (`https://omp.sh/install` hoặc `install.ps1`) nếu máy chưa có, rồi chép cấu hình, extension, skill vào `${OMP_AGENT_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.omp/agent}}`. File cũ được sao lưu vào `<agent-dir>/backups/<timestamp>/` trước khi ghi đè.

### Yêu cầu theo hệ điều hành

| Hệ điều hành | Script | Cần có sẵn |
|---|---|---|
| macOS | `install.sh` | `curl` hoặc `wget`, `tar` (có sẵn) |
| Linux | `install.sh` | `curl` hoặc `wget`, `tar`; Alpine: `apk add libstdc++ libgcc` (binary omp cần) |
| WSL | `install.sh` | như Linux |
| Windows | `install.ps1` (PowerShell 5.1+) | không cần gì thêm; dùng `winget` nếu có để cài `rtk` |

`install.sh` từ chối chạy trong Git Bash/MSYS2/Cygwin và chỉ sang `install.ps1`. Không có đường dẫn tuyệt đối hay `~` nào trong cấu hình, nên cùng một bộ file dùng được cho cả ba hệ.

## Web UI

Web UI là source trong `apps/omp-web`; installer không tự tải. Chạy:

```sh
cd apps/omp-web
cargo run --release -- --port 8787 --cwd /Users/trustwowweb/Projects
```

`install.sh` đặt lệnh quản lý `omp-web` vào `~/.local/bin`:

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

## Cập nhật

Một version chung cho cả repo (`VERSION`). Mỗi lần cài, `install.sh`/`install.ps1` ghi `~/.omp/agent/.omp-custom.json` để CLI và web biết bản đang dùng.

Ba tầng cập nhật, ba chủ sở hữu khác nhau — không tầng nào tự đè tầng kia:

| Tầng | Là gì | Lệnh |
| --- | --- | --- |
| `custom` | repo này: config, extensions, skills, source web | `omp-custom-update` |
| `web` | binary server `omp-web` build từ checkout | `omp-custom-update web` (build lại rồi restart instance đang chạy) |
| `engine` | omp thượng nguồn | `omp update` (hoặc `omp-custom-update engine`) |

```sh
omp-custom-update --check   # báo cả ba tầng; exit 10 nếu có bản mới
omp-custom-update web       # build lại omp-web, restart các instance
omp-custom-update all       # web -> engine -> custom
```

- **CLI**: extension `update-check.ts` kiểm tra `VERSION` tối đa 12 giờ/lần; `/update` chạy updater custom.
- **Web UI**: pill khi mở; modal liệt kê đúng ba dòng, mỗi dòng một nút.
- Tắt kiểm tra: `OMP_CUSTOM_NO_UPDATE_CHECK=1`.

`omp-custom-update web` coi binary là cũ khi có file trong `apps/omp-web/src` hoặc `web/` mới hơn binary; `--check` dựa vào đó.

## Sau khi cài

1. Khôi phục đăng nhập provider (không nằm trong repo). Chọn một cách:
   - Máy cũ: `omp auth export > omp-credentials.json` (giữ file bí mật, đừng commit), máy mới: `omp auth import omp-credentials.json`.
   - Hoặc đăng nhập lại trong omp; riêng `cliproxy` sẽ hỏi API key khi login.
   - CLIProxyAPI: cài binary `cli-proxy-api`, tạo `~/.cliproxy/config.yaml` (xem `config.example.yaml` upstream), rồi đăng nhập provider bằng `cli-proxy-api -codex-login` / `-claude-login` / `-kimi-login` …
2. CLI phụ thuộc được cài tự động khi có sẵn trình quản lý gói: `rtk` qua `brew` (macOS/Linux) hoặc `winget` (Windows), `graphifyy` qua `uv`, `playwright-cli` và `rea` qua `npm`. Nếu máy thiếu `brew`/`winget`/`uv`/`npm`, script in hướng dẫn cài tay. Bỏ qua bước này bằng `OMP_CUSTOM_SKIP_DEPS=1`; riêng `rea` (~202 MB) bỏ qua bằng `OMP_CUSTOM_SKIP_REA=1`. Tùy chọn cài `skillspector` để quét bảo mật.
3. Trên macOS, nếu có Xcode CLT thì `install.sh` build `vn-type`/`ocr` vào `~/.local/bin`; lần đầu dùng `vn-type` phải cấp quyền Accessibility cho app chạy `omp`.
4. Tùy chọn: `omp tiny-models download lfm2.5-230m` (~214 MB) để `title.generator: tiny` sinh tiêu đề session bằng model local thay vì im lặng bỏ qua.
5. Chạy `omp`.

## Extension, skill & công cụ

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

## Repo chứa gì

| Đường dẫn trong repo | Đích trên máy | Nội dung |
|---|---|---|
| `config/config.yml` | `<agent-dir>/config.yml` | Theme, status line, model roles, computer use, approval mode, TUI; không có entry extension vì auto-discovery |
| `config/models.yml` | `<agent-dir>/models.yml` | Override tên model hiển thị thành `provider/id` |
| `config/mcp.json` | `<agent-dir>/mcp.json` | MCP servers: `rea` (stdio, `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold` để chỉ nạp 5 tool, còn lại qua `discover_tools`; cần CLI `rea` trong PATH) |
| `extensions/*.ts` | `<agent-dir>/extensions/` | `cliproxy`, `rtk`, `herdr` |
| `extensions/cli-anything/` | `<agent-dir>/extensions/cli-anything/` | CLI-Anything plugin + assets |
| `skills/graphify/` | `<agent-dir>/skills/graphify/` | Graphify skill |
| `skills/desktop-input/` | `<agent-dir>/skills/desktop-input/` | Skill gõ từng phím + OCR toạ độ (macOS) |
| `skills/caveman*`, `skills/playwright-cli`, `skills/gsap-*`, `skills/design-taste-frontend`, `skills/apple-design`, 10 skill superpowers | `<agent-dir>/skills/` | Skill vendor từ upstream (bảng trên) |
| `extensions/superpowers/` | `<agent-dir>/extensions/superpowers/` | Bootstrap superpowers chèn vào mỗi request |
| `tools/mac/*.swift` | `~/.local/bin/{vn-type,ocr}` | Nguồn 2 CLI, `install.sh` build bằng `swiftc` |
| `extensions/ponytail/` | `<agent-dir>/extensions/ponytail/` | Ponytail plugin + skill (bản rút gọn) |
| `themes/dark-github-user-highlight-custom.json` | `<agent-dir>/themes/` | Theme tùy chỉnh |
| `VERSION` | — | Version chung của repo (config + web UI) |
| `bin/omp-custom-update` | `~/.local/bin/omp-custom-update` | Lệnh cập nhật (macOS/Linux) |
| `apps/omp-web/` | — | Web UI: Rust bridge + HTML/CSS/JS, chạy trong browser |
| `docs/ARCHITECTURE.md` | — | Bản đồ tầng, luồng dữ liệu, cách thêm command/feature và biên giới chuyển sang Pi |
| `install.sh` / `install.ps1` | — | Cài omp + cấu hình trên macOS/Linux/Windows |

Không có trong repo: session, history, credential, database (`agent.db`, `models.db`, ...) và API key thật.

## Tiết kiệm token (đang bật)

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

## Bảo mật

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

## Cập nhật cấu hình

- Sửa trong repo rồi chạy lại `./install.sh` (hoặc `.\install.ps1` trên Windows), hoặc
- Sửa trong agent dir, rồi copy ngược file tương ứng vào repo và commit.
- Nâng cấp extension/skill: chạy theo hướng dẫn upstream, copy lại asset vào repo, cập nhật `VERSIONS.md`.

## Ghi chú

- Không hard-code đường dẫn tuyệt đối hay home directory: mọi extension nằm trong `<agent-dir>/extensions` và tự được auto-discovery, nên `config.yml` không có entry đường dẫn nào (chạy được trên mọi OS).
- `config/models.yml` chỉ override tên của model đang có trong catalog; model mới thêm sau này sẽ hiện tên gốc cho tới khi bổ sung override.
- `extensions/herdr-omp-agent-state.ts` chỉ hoạt động khi chạy trong herdr; không dùng herdr thì bỏ qua được.
- `install.sh` chỉ dùng POSIX sh + lệnh chuẩn (không cần bash/zsh/brew); `models.yml` chỉ override tên hiển thị nên không phụ thuộc OS.
