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
  config/extension/skill, **cài luôn binary `omp-web-server` + wrapper `omp-web`** (không
  cần cargo trên máy đích: dùng prebuilt release khi thiếu Rust, build source khi có),
  cài `omp-custom-update`, ghi version stamp. Một lệnh cài là có cả CLI và web.
- Cập nhật chỉ bằng **một lệnh hoặc một cú bấm**, cập nhật **toàn bộ** engine omp +
  omp-custom (config/extension/skill) + omp-web (binary, restart instance rảnh):
  - `omp-custom-update` — không tham số, cập nhật cả ba; không tách lệnh theo tầng.
  - `omp-custom-update --check` — chỉ báo trạng thái; `--quiet` cho web UI, `--no-restart`
    cho server tự restart.
  - Pill/modal cập nhật trong web có **một nút duy nhất**; `/update` trong omp chạy cùng
    lệnh đó.
  - Progress contract: `install.sh`/`install.ps1` + updater phát
    `OMP_PROGRESS\t<pct>\t<step>\t<detail>` trên stderr khi `OMP_UPDATE_PROGRESS=1`;
    bridge parse và gửi `update_progress`; modal **ở lại**, hiển thị % + bước + chi tiết
    đang chạy, đóng rồi bấm lại pill phải mở lại progress (không hiện lại form cũ).
    Sửa update UI bắt buộc thêm/cập nhật e2e live-progress + tests/install-update.sh.
  - Không reintroduce `omp-custom-update web|engine|custom` như đường cập nhật riêng;
    tham số cũ chỉ được map về cùng lệnh all để tương thích.
  - Windows: `bin/omp-custom-update.ps1` giữ cùng hành vi; `install.ps1` cài wrapper `.cmd`.
  - **Tương thích bản cũ / máy trắng:** máy chưa có `omp` hoặc chưa từng cài repo này phải cài được bằng một lệnh
    (installer tự cài `omp` khi thiếu); máy đang dùng bản `omp-custom` cũ phải nâng cấp được bằng đường
    `omp-custom-update`/installer một lần (giữ map `web|engine|custom|all` về all, env
    `OMP_UPDATE_PROGRESS`, không bắt flag mới). README phải có mục “Máy trắng hoặc đang dùng bản cũ”
    giải thích vì sao bản `<0.8.0` có thể fail ở Update all (`Thiếu cargo`/checkout) và cách nâng cấp.
    Test bắt buộc: `tests/install-update.sh` chạy fresh-no-omp pipe install + legacy custom path + legacy args;
    CI Windows chạy fresh-no-omp installer. Không được bỏ các test này.
- Một nguồn version duy nhất: `VERSION`. Mọi artifact/CLI/web đọc cùng số này.
  Mỗi lần phát hành: tăng `VERSION`, tag `vX.Y.Z`; CI `.github/workflows/release.yml`
  build prebuilt `omp-web-server` cho macOS/Linux/Windows lên Release `v*` + rolling
  `web-main`.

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
| `bin/omp-custom-update` | lệnh cập nhật all-in-one (Unix); `.ps1` cho Windows |
| `bin/omp-web`, `bin/omp-web.ps1` | quản lý instance web; `omp-web-server` do installer cài |
| `.github/workflows/release.yml` | build prebuilt `omp-web-server` cho các nền tảng |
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

1. Đọc `AGENTS.md` + `README.md` + `VERSIONS.md` + `STATE.md` trước khi sửa. `STATE.md`
   ghi các quyết định đã chốt và số đo; đừng đo lại hay đảo lại quyết định mà không có lý do mới.
2. Không commit `target/`, `dist/`, `.DS_Store`, `__pycache__/`.
3. Thay đổi CLI mà web cần hiển thị → cập nhật cả hai, giữ parity.
4. Đụng tới update/install phải sửa đồng thời: `VERSION`, `install.sh`, `install.ps1`,
   `bin/omp-custom-update*`, `.github/workflows/release.yml`, `update-check.ts`, logic
   update trong web, README/VERSIONS. Cài/update luôn là một lệnh cho cả omp + custom +
   web; không được tách riêng cài `omp-web` hoặc bắt người dùng cài cargo.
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
10. Muốn xem giao diện thật thì chạy **server riêng** (`--port` khác cái đang mở,
    `--cwd` riêng, `OMP_WEB_TOKEN` riêng) và tạo **phiên mới** trong đó. Không
    dùng chung server/phiên với người dùng: refresh hay kill nó sẽ cắt ngang
    phiên đang chạy của họ. Dọn phiên test bằng `--cwd` riêng để chúng nằm ngoài
    thư mục dự án.

11. Không debug bằng `pkill` theo tiền tố cổng (`--port 8`, `--port 87`): nó
    khớp cả server người dùng đang mở (8787) và cắt ngang phiên của họ. Kill
    theo **PID** hoặc **cổng chính xác** (`pkill -f "port 8961"`). Server test
    phải chạy cổng riêng, `--cwd` riêng, và dừng ngay sau khi xong.
11b. **Không bao giờ mở browser (Playwright, `open`, tab thủ công) vào server
    người dùng đang chạy** — mặc định 8787 và token `~/.local/share/omp-web/token`.
    Trang đó là phiên thật của họ: mở tab mới sẽ spawn thêm child `omp`, lấy
    session lease, và làm lượt đang chạy của họ dừng giữa chừng. Kiểm UI phải
    dựng **server riêng** trên cổng riêng (≠8787), `OMP_WEB_TOKEN` riêng,
    `--cwd` riêng (ngoài dự án), `OMP_BIN=tests/fake-omp.js`; xong thì kill
    đúng PID. Muốn xem tình trạng server thật thì chỉ đọc: `omp-web status`,
    log, và file state — không điều khiển nó.
12. Dừng server phải thu hồi **mọi** child `omp --mode rpc`: SIGTERM không chạy
    destructor, nên child mồ côi sẽ giữ session lease và tiếp tục ghi transcript
    (đúng lý do "session đang mở ở omp khác"). `CHILDREN` + `watch_shutdown()`
    trong `main.rs` lo việc này; thêm đường spawn mới thì phải đăng ký pid.
13. Đừng kết luận "người dùng refresh làm mất lượt" khi chưa kiểm code: đóng
    socket mà `drop(Session)` sẽ `child.kill()` — đó là bug kiến trúc, không
    phải thao tác người dùng. Kiểm `Drop` trước khi đổ lỗi cho môi trường.
14. Không có chế độ serve asset từ đĩa. Ghi `web/app.js` giữa lúc tab đang mở
    khiến tab nạp file dở dang và phiên "tự dừng" mà không có lỗi nào — đã bỏ
    hẳn `OMP_WEB_DEV_ASSETS`. Sửa UI thì `cargo build --release` rồi restart.
    Kill server test phải theo PID/port chính xác, xem #11.
15. Kiểm UI/UX phải chạy end-to-end trên **cả kịch bản gián đoạn**: F5 giữa
    lượt, cuộn lên rồi cuộn xuống, đóng/mở thẻ khi đang chạy, gửi tiếp khi busy.
    Một ảnh chụp không chứng minh được hành vi auto-scroll.

## Nhẹ và mượt là tính năng, không phải trang trí

Web UI phải chạy được trên máy yếu và mượt tuyệt đối: **không giật, không lag,
không nhảy, không nhấp nháy**. Một thao tác phải cho cảm giác tức thì. Cụ thể:

- **RAM**: server giữ mức vài MB (`~6 MB` là mốc đo). Không cache transcript,
  ảnh base64, hay danh sách session trong bộ nhớ dài hạn; ảnh tool ghi ra
  `~/.cache/omp-web/tool-images`, history đi qua URL. Buffer sự kiện của phiên
  park phải có trần (`PARK_BUFFER_LIMIT`) và pop `O(1)`; child bị bỏ rơi quá
  thời hạn phải bị thu hồi, không được chạy nền mãi.
- **Đọc đĩa**: không quét lại `.jsonl` khi file không đổi. `scan_sessions()` đi
  qua cache `(mtime, size)` và chỉ một lần quét chạy tại một thời điểm
  (`SCAN_LOCK`) vì mỗi lượt phát sinh nhiều lần yêu cầu `list`.
- **DOM**: không ghi lại text không đổi; gộp paint theo `requestAnimationFrame`
  (rail, stream markdown, activity cards). Không animate layout — chỉ
  `transform`/`opacity`/`height` có đo trước, và tôn trọng
  `prefers-reduced-motion`.
- **Gõ phím**: không ghi `localStorage` mỗi phím; draft gộp theo nhịp (250 ms).
- **Đo trước khi tối ưu**: một thay đổi hiệu năng phải kèm số đo (frame pacing
  p50/p95 qua `requestAnimationFrame`, RSS của server). Filter/ảnh hưởng trang
  trí chỉ bị bỏ khi số đo chứng minh nó là nguồn lag — đo trên trang thật, không
  suy đoán. Mốc hiện tại: p50 16.7 ms, p95 ~18 ms cả khi idle và khi stream.
- Vòng lặp giật (jank) hay nhấp nháy thấy được bằng mắt là **bug**, không phải
  "cảm giác"; sửa gốc thay vì thêm transition che lỗi.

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
- Chỉ một chat hiện trên màn hình tại một thời điểm (không còn tab strip). Chat
  đang hiện và chat **đang replying** ở nền phải sống sót F5 (lưu path vào
  localStorage, resume khi boot); draft theo path cũng khôi phục. Mở chat khác thì
  chat idle bị đóng (giết child, tránh tiến trình ngầm vô chủ), chat busy thì ở lại
  nền và vẫn vào rail. Plan hiện tại khôi phục từ `todoPhases`; các bản plan cũ chỉ
  là snapshot live, không ghi vào session.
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
