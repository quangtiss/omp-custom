# omp-web: hợp đồng phát triển

Ngắn gọn, chỉ ràng buộc. Mọi thứ khác đọc `README.md`.

## Ràng buộc kiến trúc (không thương lượng)

- **Zero-build**: không npm, không bundler, không framework, không `node_modules`.
  Asset là file tĩnh nhúng vào binary bằng `include_str!`/`include_bytes!`.
- Thêm một file asset = thêm 1 route trong `src/main.rs` + 1 `include_str!`
  (`web_asset` lo phần dev-mode đọc từ đĩa).
- `web/app.js` là một IIFE, không import. Hàm thuần nào cần test phải nằm ở file
  riêng export UMD (xem `web/stream-md.js`, `web/format.js`, `web/commands.js`,
  `web/file-links.js`), không nhét test hook vào `app.js`.
- Web không gọi model trực tiếp. Test UI dùng `tests/fake-omp.js` qua `OMP_BIN`.
- Không animate layout: chỉ `transform`/`opacity`, tôn trọng `prefers-reduced-motion`.

## Bất biến phải giữ (mỗi cái có test trong `tests/`)

1. **Stream markdown**: text đã commit phải render y hệt khi phần còn lại tới muộn.
   Hệ quả: list và reference-link/footnote luôn nằm ở tail, không commit sớm.
   Chỗ duy nhất `tests/unit.js` kiểm bằng "replay mọi tiền tố".
2. Lượt kết thúc (`prompt_result` | lỗi | `eof`) thì không còn row `.running`.
3. Follow-scroll: chỉ auto-xuống-đáy khi user đang gần đáy; cuộn lên tắt ngay.
4. Trạng thái thuộc phiên phải sống sót F5 (lấy từ session/RPC, không chỉ DOM).
5. Không tự cài lại logic của omp trong JS: thiếu gì thì thêm RPC/command ở engine.
6. Hoạt động của một lượt chia thành nhiều thẻ "Worked for …", mỗi cụm
   thinking/tool một thẻ. Thẻ mới nhất đang chạy thì mở; thẻ cũ và mọi thẻ khi lượt
   kết thúc đều gập. Đáp án (text) hoặc plan card kết thúc cụm hiện tại.
   Ngoại lệ: thẻ người dùng tự mở (`_pinned`) không bao giờ bị tự gập.
7. Không ghi lại text không đổi vào DOM, và gộp render rail theo animation frame:
   nội dung chạy liên tục không được làm giao diện nhấp nháy từng tick.
8. Một tool row = một dòng: glyph theo loại tool, nhãn compact (`Edited path`),
   status pip + `tool · state`. Output là body mở bằng cách bấm, không hiện sẵn.
   Plan card cũng gập mặc định. Đây là cách pi-gui đọc transcript (xem
   https://github.com/minghinmatthewlam/pi-gui, `features/conversation/timeline-item.tsx`).
9. Trạng thái ở rail phải khớp transcript: đang chạy thì có spinner + `running`,
   xong thì bỏ. Chat chưa có session file vẫn phải có row (row tổng hợp).
10. F5 không được giết lượt đang chạy: server giữ child omp của phiên đang bận
    lại (park) kèm buffer sự kiện, trang mới resume thì adopt lại child đó và
    replay phần đã lỡ. Chỉ phiên idle mới bị drop. Đây là lý do `drop(session)`
    trong `handle_socket` phải đi qua `park`, không được để nó giết child.
11. Follow của thẻ hoạt động là **per-card và theo cử chỉ**, không phải theo
    khoảng cách đo được lúc append: `body._follow` = true là bám row mới, false
    là người dùng đã cuộn lên trong thẻ đó. Cuộn lên → false ngay; cuộn về đáy
    (gap ≤ 8) → true lại. Cuộn thẻ này không được ảnh hưởng thẻ khác, và thao
    tác tự cuộn của code (`_selfScroll`) không được tính là cử chỉ người dùng.
12. **Dialog của omp phải được trả lời.** `extension_ui_request` (`select`,
    `confirm`, `input`, `editor`, `ask`, `form`) chặn lượt: engine không gửi gì
    tiếp cho tới khi host trả `extension_ui_response`. Đây là đường tool approval
    (`--approval-mode always-ask`) — bỏ qua là treo lượt. Request không hỗ trợ
    phải `cancelled`, không được im lặng. Đóng hộp thoại = huỷ, không treo.
    Esc, bấm scrim hay mở một modal khác đều phải trả `cancelled` *trước khi*
    gỡ node khỏi modal root; thay `innerHTML` mà không trả lời là treo engine.
13. Không đọc lại file session khi `(mtime, size)` không đổi, và chỉ một lần
    quét session chạy tại một thời điểm: mỗi lượt phát sinh nhiều `list` và
    mỗi tab có child riêng. Buffer của phiên park có trần và pop `O(1)`.
14. Nhãn phiên khớp CLI: `title` record, thiếu thì **user message đầu tiên** (một dòng,
   tối đa 80 ký tự). Đừng trả `Untitled` khi CLI vẫn đọc được tên.

## Vòng lặp phát triển (không cần build lại)

```sh
OMP_WEB_DEV_ASSETS=1 ./target/debug/omp-web --port 8788
# sửa web/*  →  F5. Chỉ sửa Rust mới cần cargo build.
```

`--cwd` là thư mục chat mới bắt đầu; `OMP_BIN=tests/fake-omp.js` để chạy không gọi model.

## Trước khi kết thúc một thay đổi

```sh
apps/omp-web/tests/run.sh          # unit + cargo test + sh -n + e2e (skip nếu thiếu playwright)
apps/omp-web/tests/run.sh --no-e2e # bỏ phần browser
```

- Đụng logic markdown/scroll: thêm case vào `tests/unit.js`.
- Đụng DOM/asset/route: chạy e2e. Playwright không phải dep của repo; thiếu thì skip
  (đặt `PLAYWRIGHT_PATH` nếu nó nằm ngoài `npm root -g`).

## Test thì dựng server riêng, đừng mượn server người dùng

`8787` là phiên thật của người dùng (token ở `~/.local/share/omp-web/token`). Mở
browser vào đó — kể cả Playwright headless — sẽ tạo tab mới, spawn child `omp`,
giữ session lease và làm lượt đang chạy của họ dừng giữa chừng.

```sh
# đúng: cổng riêng, token riêng, cwd riêng, engine giả
OMP_BIN=tests/fake-omp.js OMP_WEB_TOKEN=test-token \
  ./target/release/omp-web --port 8971 --no-open --cwd /tmp &
# xong: kill đúng PID vừa tạo
```

Chỉ được *đọc* trạng thái server thật (`omp-web status`, log, `*.state`), không
điều khiển và không kill theo tiền tố cổng.

## Giới hạn đã biết

- Hàng đợi sự kiện tới từng socket là unbounded. Tab bị treo/pause hoàn toàn có
  thể làm nó phình; bình thường browser rút nhanh nên chưa cần bounded channel.
  Nếu thấy RSS tăng theo thời gian, đây là chỗ đầu tiên phải xem.
- `history_messages` đọc trọn file `.jsonl` (một file từng 13 MB) khi resume; bộ
  nhớ đỉnh chỉ trong lúc dựng lịch sử, không giữ lại sau đó.

- Reply có reference-link/footnote, hoặc list dài, sẽ không commit phần lớn thân:
  mỗi tick parse lại phần đó. Đúng trước, chậm hơn sau. Chỉ tối ưu khi có số đo.
- Heading sát tail luôn bị re-parse tới hết stream. Không sai hiển thị.
