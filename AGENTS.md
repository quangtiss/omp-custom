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
6. Kiểm tra tối thiểu: `apps/omp-web/tests/run.sh` (unit + `cargo test` + `sh -n
   install.sh` + e2e), và dry-run installer với `HOME` tạm. Đọc
   `apps/omp-web/WEB.md` trước khi sửa web.
7. Đụng logic markdown/scroll hoặc DOM/asset/route trong `apps/omp-web`: thêm case
   vào `apps/omp-web/tests/unit.js` và giữ bất biến "text đã commit render y hệt
   khi phần còn lại tới muộn".
8. Không sửa thay đổi chưa commit của người dùng; không push khi chưa được yêu cầu.
9. Web **không được gọi model trực tiếp** và không dùng model thật để test UI;
   dùng backend RPC giả (`apps/omp-web/tests/fake-omp.js` qua `OMP_BIN`). Chat mới
   kế thừa đúng model (`provider/id`) của chat hiện tại, không tự chọn model khác
   hay bật tính năng gọi model phụ.

## Web và CLI phải cùng một năng lực

- Người dùng không được nghe “tính năng này chỉ có trên CLI”. Mọi thứ chat/session
  làm được trên CLI phải có đường trên web:
  - **Runtime**: tab Actions chạy mọi command omp (`/tools`, `/mcp`, `/computer`,
    `/skill:*`, `/update`, …); thiếu command thì bổ sung ở omp/RPC trước.
  - **Tool**: theo dõi tool song song bằng `toolCallId`; khi lượt kết thúc
    (`prompt_result`, lỗi, `eof`) phải đóng mọi row còn “running”.
  - **Plan**: mỗi lượt có card kế hoạch inline; cập nhật tiến độ thì sửa card hiện tại,
    plan bị thay thế thì mở card mới và collapse card cũ. Rail chỉ hiện plan khi
    transcript chưa có snapshot (resume).
  - **Ảnh tool**: ghi một lần vào `~/.cache/omp-web/tool-images` theo content hash,
    gửi URL `/tool-image/...`; không nhét base64 vào history WebSocket.
  - **Startup**: "New chat options" truyền mọi flag khởi động omp (`--thinking`,
    `--approval-mode`, `--tools`, `--add-dir`, `--profile`, `--max-cost`, …).
  - **Session**: new/resume/fork-list/rename/archive/delete/search, model, effort,
    queue/steer, attachments, export/share.
- Không tự cài lại logic của omp trong JS. Thêm một tính năng mới = thêm RPC/command
  ở engine, web chỉ hiển thị/điều khiển.
- Trước khi kết thúc thay đổi web, rà lại danh sách command omp đang trả về và các
  flag khởi động; ghi rõ nếu còn khoảng trống thật sự (ví dụ TUI tương tác thuần
  terminal) thay vì im lặng bỏ qua.

## Trạng thái UI phải sống sót reload

- Thông tin thuộc về phiên (thời lượng lượt, kết quả tool, tên, model, queue) phải
  lấy từ session/RPC hoặc được server ghi vào transcript — **không** chỉ giữ trong DOM.
- Tab đang mở và tab active phải sống sót F5 (lưu path vào localStorage, resume khi
  boot); draft theo path cũng khôi phục. Plan hiện tại khôi phục từ `todoPhases`;
  các bản plan cũ chỉ là snapshot live, không ghi vào session.
- Đã có bug “Worked for Ns” mất sau F5; đừng lặp lại. Khi thêm badge/status mới, tự hỏi:
  reload trang này thì nó còn không? Nếu không, lưu vào message/session hoặc bỏ.
- Thứ được phép ephemeral: trạng thái mở/đóng activity, vị trí scroll, draft chưa gửi
  (draft đã lưu localStorage), animation.

## Chuyển động và phản hồi

- Mọi control bấm được phải có hover + active/focus feedback bằng transition
  (background/border/color/transform/opacity), không animate layout.
- Composer khi omp đang chạy có viền gradient nhiều màu uốn lượn (SVG displacement +
  glow); chỉ chạy khi `.busy`, tắt theo `prefers-reduced-motion`.
- Activity: chỉ row mới nhất mở nội dung; row trước tự đóng; row có chevron `›` để
  biết bấm mở/đóng. Lượt xong giữ row cuối mở để đọc kết quả. Mở/đóng — cả tự động
  lẫn bấm tay — dùng height animation ~220–240 ms, không snap.
- Plan card mới grow-in bằng height; plan rail ẩn/hiện cũng transition, không giật.
- Markdown của reply phải render ngay khi stream. Block đã hoàn tất được parse một
  lần và giữ nguyên DOM; chỉ parse lại phần tail (block cuối) để tránh gọi
  `marked.parse`/`DOMPurify.sanitize` trên toàn bộ text mỗi frame.
- Follow-scroll: chỉ auto xuống đáy khi user đang ở gần đáy (`stick`); cuộn lên tắt
  follow ngay, cuộn xuống gần đáy bật lại. Pin prompt không được kéo user trở lại
  đầu lượt sau khi họ đã tự cuộn.
- Không thêm animation chạy vĩnh viễn trên diện rộng; ưu tiên transform/opacity và
  giữ 60 fps trên máy yếu.
