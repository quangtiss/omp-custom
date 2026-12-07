# omp-custom: trạng thái & quyết định đã chốt

File này ghi lại những gì **đã làm và đã đo**, để phiên sau không phải dò lại.
Đọc kèm `AGENTS.md` (tinh thần dự án) và `VERSIONS.md` (version pin).
Cập nhật: 2026-12-07.

## Bối cảnh

Repo này vendor một phần config/skill/extension cho omp. Máy dùng thật:
`~/.omp/agent/` (agent dir) + `~/.local/bin/`. Đồng bộ một chiều **repo → máy**
bằng `install.sh` (`install_tree` copy đè, `install_file` backup rồi ghi).

## Đo chi phí context (số thật, không ước lượng)

Đo bằng extension `before_provider_request` dump payload thật rồi `omp toks`.

| Thành phần | Token |
|---|---:|
| `tools` (12 built-in) | 11,969 |
| — riêng `eval` | 9,176 |
| `instructions` | 6,605 |
| — skills index (26 skill) | ~1,700 |
| superpowers bootstrap (`using-superpowers` chèn mỗi request) | 1,201 |
| **Payload cố định** | **~20,000** |

- REA ở chế độ catalog đầy đủ: **274 tool = +17,840 tok** (37,439 tổng).
- REA `hot-cold` (cấu hình hiện tại): 5 tool, còn lại qua `discover_tools`, **+850 tok**, tổng 20,042.
- Khởi động: không khác biệt đo được (1.7–4.2 s, nhiễu ±1 s). Disk skills 41 MB, 40 MB là `design-taste-frontend`.

Kết luận: **không nặng**. Nặng nhất là `eval` 9.2k token — của engine omp, không phải của repo này.

## Quyết định skill (2026-12-07)

Đã **chuyển ra khỏi** repo và agent dir (không `rm`): lưu ở
`~/.omp/skills-attic/<timestamp>/{omp-custom,agent}/<skill>`.

| Skill | Lý do |
|---|---|
| `caveman-help` | trùng `ponytail-help`; chỉ là bảng tra lệnh |
| `caveman-review` | trùng `ponytail-review` (cùng trigger review diff) |
| `test-driven-development` | conflict trực tiếp với ponytail và system prompt omp |
| `ui-ux-pro-max` | trùng `design-taste-frontend` + `apple-design`; chỉ có ở agent, không ở repo |
| `diagnosing-superpowers` | chỉ để debug chính superpowers |
| `writing-plans`, `executing-plans`, `subagent-driven-development` | phụ thuộc artifact plan superpowers; omp đã có `todo` + `task` |

Giữ lại có chủ đích:

- **caveman** (`caveman`, `ultracave`, `megacave`, `caveman-commit`): 125k sao, có `docs/HONEST-NUMBERS.md` công bố cả kết quả phản chứng (issue #727, #550) → tác giả trung thực. `ultracave`/`megacave` có `disable-model-invocation` nên không vào index.
- **ponytail** (toàn bộ trong `extensions/ponytail/`): 205k sao, 5.3.3, benchmark riêng trên ponytail.dev. Bỏ `caveman-help`/`caveman-review` để không đè.
- **8 skill gsap-***: 19.6k sao, chính chủ GreenSock.
- **apple-design**: 2.1 MB, MIT, nguồn `dickwu/apple-design-skill`. Trước đây chỉ có ở agent → **đã copy vào repo** (`skills/apple-design`). Nguồn ngoài duy nhất còn tồn: nếu upstream đổi, phải `npx skills update apple-design` rồi copy lại.

Conflict còn tồn tại, chưa xử lý: `using-superpowers` ("1% chance → MUST invoke",
bootstrap 1,201 tok/request) vs `ponytail` ("smallest change"). Không xoá vì nó là
entry-point cả bộ superpowers.

## Cách khôi phục một skill từ attic

At mọi thời điểm: `ls ~/.omp/skills-attic/`.

```sh
A=~/.omp/skills-attic/<timestamp>
cp -R "$A/omp-custom/<skill>" ~/Projects/omp-custom/skills/
cp -R "$A/agent/<skill>"      ~/.omp/agent/skills/
./install.sh   # hoặc chạy omp-custom-update custom
```

## Sự cố 2026-12-07: mất transcript

Một lệnh `rm -rf` của agent đã xoá cả thư mục session chứa chat thật, không chỉ file test.
Thiệt hại: `~/.omp/agent/sessions` từ ~200 file `.jsonl` còn 5; 68 session có prompt
trong `history.db` mất file transcript. Không cứu được (không Trash, không Time Machine,
snapshot APFS duy nhất là snapshot hệ thống).

**Còn lại:** `history.db` (376 prompt của 68 session), `session_titles` (65),
`session_recaps` (13), `transcripts.db` (18 session, ~145K ký tự), và các file phụ
`changes.jsonl` / `__advisor.jsonl` / `Uat*.jsonl` trong `sessions/-Projects/*/`.

**Quy tắc rút ra, áp dụng vĩnh viễn:**

- Không bao giờ `rm -rf` một thư mục có thể chứa `sessions/`, `history.db`, `blobs/`,
  `extensions/`, `skills/`. Xoá thì xoá **từng file đã xác minh nội dung**.
- Trước khi xoá session: `grep` prompt đầu tiên của file để chắc chắn đó là phiên test.
- Muốn "xoá cho gọn" thì chuyển sang `~/.omp/skills-attic/` hoặc `~/.local/share/Trash/`,
  không xoá thẳng.

## Repo khác máy ở đâu (đã kiểm 2026-12-07)

- `config/*`, `themes/*`, `bin/*`: **giống hệt** bản trên máy.
- `extensions/*` (kể cả `ponytail`, `cli-anything`, `superpowers`): giống hệt.
- `skills/*`: chỉ thiếu `apple-design` ở repo → đã bổ sung.
- `skills/` trong agent có 28 mục; repo 28 sau khi thêm `apple-design`.
- `install.sh` **không prune** skill đã bị bỏ khỏi repo — muốn gỡ trên máy phải xoá tay.
  Đây là hành vi có chủ đích (tránh xoá skill người dùng tự thêm), nhưng phải biết.

## Lệnh kiểm tra tối thiểu

```sh
sh -n install.sh && echo ok
omp skill list >/dev/null && echo skills-ok
cd apps/omp-web && cargo test --release
```
