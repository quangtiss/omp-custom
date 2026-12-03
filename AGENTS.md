# AGENTS.md — tinh thần dự án omp-custom

Đọc file này **trước khi sửa bất kỳ thứ gì** trong repo. Nếu một thay đổi vi phạm
các nguyên tắc dưới đây, sửa thiết kế trước, đừng vá tạm.

## Sản phẩm gồm hai phần, một engine

- **CLI** là omp (engine, agent runtime, config, extension, skill).
- **Desktop** là `apps/omp-fission`: chỉ là UI native (Rust + Fission), mọi suy luận,
  tool, session, model đều do omp bên dưới qua RPC.
- Desktop **không được** tự cài đặt lại logic của omp. Tính năng mới phải có ở CLI
  trước (config/extension/RPC), desktop chỉ hiển thị và điều khiển.
- CLI và desktop phải **cùng tính chất**: cùng config, cùng session, cùng model,
  cùng cách cập nhật, cùng thông báo. Đừng tạo hai đường cấu hình song song.

## Ba hệ điều hành, cùng một trải nghiệm

- Hỗ trợ **macOS, Windows, Linux**. Mọi API đặc thù nền tảng phải nằm sau
  `#[cfg(target_os = ...)]` (âm thanh, thông báo, đường dẫn `omp`, relaunch).
- Không hard-code font/đường dẫn macOS trong UI; dùng helper nền tảng.
- Artifact desktop theo nền tảng được build bởi `.github/workflows/desktop.yml`:
  `omp-fission-macos-arm64`, `-macos-x64`, `-linux-x64`, `-windows-x64`.
- Runtime tối thiểu: macOS 13+, Windows 10+, Linux x64 có Vulkan/OpenGL + fontconfig.

## Cài đặt và cập nhật: một thao tác

- Cài lần đầu hay đã có omp bản chuẩn đều dùng **cùng một lệnh**:
  - macOS/Linux/WSL: `curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh`
  - Windows: `irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex`
- `install.sh`/`install.ps1` phải idempotent: cài omp nếu thiếu, sao lưu file cũ, copy
  config/extension/skill, cài `omp-custom-update`, ghi version stamp, và tải desktop
  nếu có artifact cho nền tảng. `OMP_CUSTOM_DESKTOP=0` để bỏ qua app.
- Cập nhật chỉ bằng **một lệnh hoặc một cú bấm**:
  - `omp-custom-update` (hoặc `--check`) trên CLI.
  - Nút “Cập nhật ngay” trong pill top bar của desktop.
  - `/update` trong omp.
- Một nguồn version duy nhất: `VERSION`. Mọi artifact/CLI/desktop đọc cùng số này.
  Mỗi lần phát hành: tăng `VERSION`, tag `vX.Y.Z`.

## Thông báo cập nhật là bắt buộc

- CLI: extension `extensions/update-check.ts` kiểm tra `VERSION` trên `main` tối đa
  12 giờ/lần, báo kèm hướng dẫn (`/update` / `omp-custom-update`).
- Desktop: kiểm tra lúc mở và mỗi 6 giờ; hiện pill “Cập nhật vX” cho tới khi cập nhật.
- **Nhắc lại**: nếu người dùng bỏ qua, vẫn phải nhắc lại sau mỗi 24 giờ (CLI), pill
  desktop tiếp tục hiển thị. Không đánh dấu “đã báo” vĩnh viễn cho một version.
- Tôn trọng `OMP_CUSTOM_NO_UPDATE_CHECK=1`; lỗi mạng thì im lặng, fail-open.

## Cấu trúc repo

| Đường dẫn | Vai trò |
|---|---|
| `config/` | config omp dùng chung |
| `extensions/`, `skills/`, `themes/` | phần mở rộng cho CLI (desktop hưởng lợi qua omp) |
| `apps/omp-fission/` | source desktop (Rust + Fission) |
| `scripts/build-fission.sh` | đóng gói `.app` macOS |
| `bin/omp-custom-update` | lệnh cập nhật dùng chung |
| `VERSION` | version duy nhất của repo |
| `.github/workflows/desktop.yml` | build artifact 4 target |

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
2. Không commit `target/`, `dist/`, `*.app`, `.DS_Store`, `__pycache__/`.
3. Thay đổi CLI mà desktop cần hiển thị → cập nhật cả hai, giữ parity.
4. Đụng tới update/install phải sửa đồng thời: `VERSION`, `install.sh`, `install.ps1`,
   `update-check.ts`, logic update trong desktop, README/VERSIONS.
5. Thêm API nền tảng mới phải có `#[cfg]` và đường build tương ứng trong CI.
6. Kiểm tra tối thiểu: `sh -n install.sh`, `cargo test` trong `apps/omp-fission`,
   `./scripts/build-fission.sh` (macOS) và dry-run installer với `HOME` tạm.
7. Không sửa thay đổi chưa commit của người dùng; không push khi chưa được yêu cầu.
8. Desktop **không được gọi model trực tiếp** và không dùng model thật để test UI;
   dùng backend RPC giả. Chat mới kế thừa đúng model (`provider/id`) của chat hiện tại,
   không tự chọn model khác hay bật tính năng gọi model phụ (job widget/caption).
