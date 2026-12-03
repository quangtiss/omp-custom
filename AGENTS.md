# AGENTS.md — tinh thần dự án omp-custom

Đọc file này **trước khi sửa bất kỳ thứ gì** trong repo. Nếu một thay đổi vi phạm
các nguyên tắc dưới đây, sửa thiết kế trước, đừng vá tạm.

## Sản phẩm gồm hai phần, một engine

- **CLI** là omp (engine, agent runtime, config, extension, skill).
- **Web UI** là `apps/omp-web`: bridge Rust + HTML/CSS/JS chạy trong browser. Mọi suy luận,
  tool, session, model đều do omp bên dưới qua RPC.
- Web UI **không được** tự cài đặt lại logic của omp. Tính năng mới phải có ở CLI
  trước (config/extension/RPC), web chỉ hiển thị và điều khiển.
- CLI và web phải **cùng tính chất**: cùng config, cùng session, cùng model,
  cùng cách cập nhật, cùng thông báo. Đừng tạo hai đường cấu hình song song.

## Ba hệ điều hành, cùng một trải nghiệm

- Hỗ trợ **macOS, Windows, Linux**. Web UI là browser nên giao diện đồng nhất hơn app native;
  phần server vẫn phải build/chạy được trên cả ba nền tảng.
- Không hard-code font/đường dẫn macOS trong UI; font bundle nằm trong `apps/omp-web/web/fonts`.
- `/ws` chỉ bind loopback và phải yêu cầu token; không mở port ra LAN.
- Runtime tối thiểu: browser hiện đại + `omp` chạy được trên máy.

## Cài đặt và cập nhật: một thao tác

- Cài lần đầu hay đã có omp bản chuẩn đều dùng **cùng một lệnh**:
  - macOS/Linux/WSL: `curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh`
  - Windows: `irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex`
- `install.sh`/`install.ps1` phải idempotent: cài omp nếu thiếu, sao lưu file cũ, copy
  config/extension/skill, cài `omp-custom-update`, ghi version stamp. Installer **không**
  tải app desktop; web UI chạy từ source trong `apps/omp-web`.
- Cập nhật chỉ bằng **một lệnh hoặc một cú bấm**:
  - `omp-custom-update` (hoặc `--check`) trên CLI.
  - Pill cập nhật trong web UI.
  - `/update` trong omp.
- Một nguồn version duy nhất: `VERSION`. Mọi artifact/CLI/web đọc cùng số này.
  Mỗi lần phát hành: tăng `VERSION`, tag `vX.Y.Z`.

## Thông báo cập nhật là bắt buộc

- CLI: extension `extensions/update-check.ts` kiểm tra `VERSION` trên `main` tối đa
  12 giờ/lần, báo kèm hướng dẫn (`/update` / `omp-custom-update`).
- Web UI: kiểm tra lúc mở; hiện pill “Cập nhật vX” cho tới khi cập nhật.
- **Nhắc lại**: nếu người dùng bỏ qua, vẫn phải nhắc lại sau mỗi 24 giờ (CLI), pill
  web tiếp tục hiển thị. Không đánh dấu “đã báo” vĩnh viễn cho một version.
- Tôn trọng `OMP_CUSTOM_NO_UPDATE_CHECK=1`; lỗi mạng thì im lặng, fail-open.

## Cấu trúc repo

| Đường dẫn | Vai trò |
|---|---|
| `config/` | config omp dùng chung |
| `extensions/`, `skills/`, `themes/` | phần mở rộng cho CLI (web hưởng lợi qua omp) |
| `apps/omp-web/` | web UI: bridge Rust + HTML/CSS/JS, chạy trong browser |
| `bin/omp-custom-update` | lệnh cập nhật dùng chung |
| `VERSION` | version duy nhất của repo |

## Không bao giờ đưa dữ liệu nhạy cảm lên repo

- **Tuyệt đối không** commit/push: API key, token, mật khẩu, cookie, private key,
  certificate, `.env`, `auth.json`, credential export, session/log có chứa secret,
  hay screenshot/issue chứa thông tin riêng tư.
- Repo này chỉ chứa config/extension/skill/theme/source. Đăng nhập provider nằm ngoài
  repo (`omp auth export/import`, `~/.omp/agent/auth.json` — không copy vào đây).
- Trước khi commit, rà `git diff --staged`; nếu nghi ngờ, chạy
  `skillspector scan <path> --no-llm` hoặc `grep -rniE 'api[_-]?key|token|secret|password'`.
- Nếu lỡ lộ secret: xoá khỏi file, **thu hồi/rotate key ngay**, rồi mới sửa lịch sử
  git; không chỉ thêm commit xoá.
- Không đưa secret vào log, lỗi, tên file, URL, hay nội dung thông báo update.

## Quy tắc cho agent

1. Đọc `AGENTS.md` + `README.md` + `VERSIONS.md` trước khi sửa.
2. Không commit `target/`, `dist/`, `.DS_Store`, `__pycache__/`.
3. Thay đổi CLI mà web cần hiển thị → cập nhật cả hai, giữ parity.
4. Đụng tới update/install phải sửa đồng thời: `VERSION`, `install.sh`, `install.ps1`,
   `update-check.ts`, logic update trong web, README/VERSIONS.
5. Thêm API nền tảng mới phải có `#[cfg]` và đường build tương ứng trong CI.
6. Kiểm tra tối thiểu: `sh -n install.sh`, `cargo test` + `cargo build --release`
   trong `apps/omp-web`, và dry-run installer với `HOME` tạm.
7. Không sửa thay đổi chưa commit của người dùng; không push khi chưa được yêu cầu.
8. Web **không được gọi model trực tiếp** và không dùng model thật để test UI;
   dùng backend RPC giả. Chat mới kế thừa đúng model (`provider/id`) của chat hiện tại,
   không tự chọn model khác hay bật tính năng gọi model phụ.
