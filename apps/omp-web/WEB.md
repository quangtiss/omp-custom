# omp-web: hợp đồng phát triển

Ngắn gọn, chỉ ràng buộc. Mọi thứ khác đọc `README.md`.

## Ràng buộc kiến trúc (không thương lượng)

- **Zero-build**: không npm, không bundler, không framework, không `node_modules`.
  Asset là file tĩnh nhúng vào binary bằng `include_str!`/`include_bytes!`.
- Thêm một file asset = thêm 1 route trong `src/main.rs` + 1 `include_str!`
  (`web_asset` lo phần dev-mode đọc từ đĩa).
- `web/app.js` là một IIFE, không import. Hàm thuần nào cần test phải nằm ở file
  riêng export UMD (xem `web/stream-md.js`, `web/format.js`), không nhét test hook
  vào `app.js`.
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
6. Nhãn phiên khớp CLI: `title` record, thiếu thì **user message đầu tiên** (một dòng,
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

## Giới hạn đã biết

- Reply có reference-link/footnote, hoặc list dài, sẽ không commit phần lớn thân:
  mỗi tick parse lại phần đó. Đúng trước, chậm hơn sau. Chỉ tối ưu khi có số đo.
- Heading sát tail luôn bị re-parse tới hết stream. Không sai hiển thị.
