# omp-custom: trạng thái & quyết định đã chốt

File này ghi lại những gì **đã làm và đã đo**, để phiên sau không phải dò lại.
 Đọc kèm `AGENTS.md` (tinh thần dự án) và `VERSIONS.md` (version pin).
  Cập nhật: 2027-01-02.

## Paseo OMP custom-message/runtime protocol parity (2027-01-02, v0.8.35)

- **Soi tiếp Paseo source (`/tmp/paseo-reference` v0.23.2):**
  `custom-message.ts`, `message-history.ts`, `agent.ts`, `rpc-types.ts`,
  `system-notice.ts`, `event-mapper.ts` + tests. Phát hiện các lỗi thật trong
  omp-web (không chỉ nhiễu event):
  1. **Live custom message dùng sai protocol:** OMP thật gửi `message_end` với
     `message.role === "custom"` (không có event `custom_message`); fake-omp
     trước đây gửi `custom_message` nên che lỗi — live thật sẽ mất/không hiện
     custom message, system notice, advisor, skill prompt cho đến khi reload.
  2. **Visibility sai:** omp-web drop nếu `display !== true`; Paseo chỉ drop
     `display === false` → legacy custom row thiếu `display` bị mất.
  3. **Skill prompt:** `/skill:<name> args` được OMP lưu thành
     `custom_message` (`customType:"skill-prompt"`, `attribution:"user"`,
     `details.name/args`), không phải user row → history cũ hiện tool row chứa
     toàn bộ skill body thay vì bubble `/skill:...`; live cần giữ bubble lạc
     quan và không echo trùng.
  4. **Advisor:** Paseo map thành tool row icon brain
     `Advisor · N note(s) · B blocker(s)`, detail notes `[severity] [advisor]
     ...`; omp-web cũ chỉ hiện first line chung.
  5. **System notice:** label Paseo lấy từ `<task-result id status>` (chấp nhận
     cả curly quotes) → `Background job <id> <status|completed>`, nếu không có
     id thì dòng đầu không phải tag bên trong `<system-notice>` (fallback
     `System notice`); level chỉ theo status của task-result. Code cũ đoán
     riêng async-result, bỏ sót failed-no-id (bug JS trả info), dính text
     ngoài wrapper.
  6. **Runtime events bị drop:** `notice` (banner info/warning/error),
     `auto_retry_start/end` (status row running → recovered/failed),
     `retry_fallback_applied/succeeded` (status row completed); compaction
     start/end nên hiện bước `Đang nén ngữ cảnh…` khi đang chạy.
  7. **History roles bị bỏ:** `bashExecution` → bash tool row; `developer`
     không phải system-reminder → `[developer] ...` tool row (reminder ẩn);
     `message.role:"custom"` map như `custom_message`.
- **Đã sửa:**
  - Rust `history_messages`: `display !== false`; classifier `Hidden/SkillUser/
    Tool/Advisor/Notification`; skill-prompt user đóng turn trước (`mark_turn`),
    tạo user row `/skill:<name> args` và bắt đầu timing turn mới; advisor
    notes label/detail; `system_notice_info` Paseo parser (task-result attrs
    straight/curly quotes, id/status, first non-tag line trong wrapper, fallback
    System notice); message role `custom` dùng classifier; `bashExecution`
    tool row; `developer` reminder ẩn / còn lại `[developer]` tool row.
  - JS live: bỏ event giả `custom_message`; `message_end` role `custom` →
    `handleCustomMessage` (visibility `!== false`, skill-prompt user suppress vì
    bubble lạc quan đã có, advisor brain row, system-notice banner, generic tool
    row); `notice` banner; `auto_retry_start/end` + `retry_fallback_*` status
    rows qua `curTools` (row retry chuyển running→failed/completed không nhân
    đôi); compaction step; `toolGlyph('advisor')` → brain; i18n keys mới.
  - Fixtures/e2e/audit: fake-omp gửi `message_end` role custom thật cho
    `/events`, `/interleaved`, `/skill`, thêm `/retry` (retry fail→success,
    fallback applied/succeeded, notice warning); visible custom thiếu display;
    advisor 2 notes/1 blocker; task-result info + failed-no-id; e2e kiểm live/
    reload skill bubble, retry rows biến mất sau reload, banner info/warning/
    error, advisor glyph/detail. Audit timeline tĩnh thêm advisor + task-result
    notice + legacy no-display (13/13).
- **Kiểm tra sau edit cuối:** `node --check` app/i18n/fake/e2e pass;
  `node tests/unit.js` pass; `cargo test` **42 passed**; release build pass;
  e2e **320 ok, 0 fail** (`all e2e passed`); live **40 ok**; audit timeline
  **13/13** (ảnh mới trong `/tmp/omp-chat-timeline-audit-2027-01-02/`); audit
  Settings+chat **70/70**, PS **30/30**, edge **65/65**; spirit check,
  todo-progress, install-update pass.
- **Khác biệt có chủ ý:** runtime retry/fallback/notice rows chỉ live (engine
  không ghi vào history; Paseo cũng không replay chúng); skill prompt live dựa
  vào bubble lạc quan của composer, reload dựng lại từ `custom_message`; vẫn
  không map unknown top-level history record thành fallback row (giữ chủ trương
  giảm nhiễu; các role/entry thật của OMP 19.7 đã xử lý).

## Chat timeline & đo thời gian work theo Paseo (2027-01-02, v0.8.34)

- **Người dùng báo:** hiển thị sai, ví dụ đo thời gian work; và một đoạn chat
  hiện quá nhiều event — cần soi lại chức năng + học Paseo cách xử lý timeline.
- **Bằng chứng lỗi cũ trong omp-web:**
  - Reload chỉ gắn `elapsedMs` lên row user; live tính `Date.now() - turnStart`
    ở từng card, card bị fold giữa turn lấy `_start` riêng; turn chỉ có text
    không có footer khi live nhưng reload lại chèn `.turn-status.done` dưới mỗi
    user; turn lỗi/abort reload mất state đỏ; `Format.duration` làm tròn 1 đơn
    vị (`90s → 1m`, `90m → 1h`, `86400s → 1d`); các card hiện lại giờ khác
    nhau; không có timestamp kết thúc.
  - Bridge đẩy `model_change`, `thinking_level_change`, `service_tier_change`,
    `ttsr_injection`, `custom`, record lạ thành `.msg.event`; live JS cũng
    `queueEvent` các event đó + model/effort diff từ `session` + unknown event
    JSON; `custom_message` (kể cả `<system-notice>`) thành event bar. Fixture
    `/events` tạo 10 event rows. Lazy history đếm cả row footer làm giảm số turn
    nạp ban đầu (220 rows) nếu cộng thêm footer.
- **Paseo v0.23.2 học được (`/tmp/paseo-reference`):**
  - `packages/server/src/server/agent/providers/omp/{history.ts,event-mapper.ts}`:
    bỏ control/unknown khỏi timeline; chỉ giữ `compaction` marker; `notice` →
    notification; retry/fallback → status-line tool rows.
  - `message-history.ts` / `system-notice.ts` / `custom-message.ts`: hidden
    custom message bị bỏ; visible thường → synthetic tool_call row;
    `<system-notice>` → notification `info|warning|error`, `<task-result
    id status>` → `Background job <id> <status>`; compaction vẫn xem được.
  - `utils/time.ts`, `turn-time.ts`, `turn-footer.tsx`, `message.tsx`: duration
    user trigger → last item; footer `Worked for {duration}` dưới câu trả lời;
    hover/press đổi sang end timestamp; `formatDuration`: `<60s` `Xs`, `<1h`
    `Xm Ys` (bỏ `Ys=0`), còn lại `Xh Ym` (bỏ `Ym=0`).
- **Đã sửa:**
  - Rust `history_messages`: bỏ control/unknown; `custom_message` system-notice
    → `role:"notification"` level info/warning/error + title parse
    `<task-result>`; visible thường → `role:"tool"` done; hidden drop;
    compaction giữ event marker. `mark_turn` ghi `elapsedMs/completedAt/state`
    (stopReason `error`/`aborted`) lên user + chèn một `role:"turn_footer"` sau
    row nội dung cuối của turn (trước goal/notice trailing); userless turn lấy
    mốc đầu tiên. `plans_per_turn` giữ plan trước footer/goal trailing.
  - JS: một `.turn-footer` mỗi turn (kể cả text-only), label `Đã làm việc`/
    `Lỗi sau`/`Dừng sau`, dấu check/x, hover/focus/click/tap đổi sang
    `Kết thúc lúc HH:MM`; card header chỉ còn work summary (không lặp clock);
    xoá `.turn-status.done` standalone dưới user; `Format.duration` nhiều đơn
    vị; lazy history bỏ footer khỏi đếm 220 rows để không giảm số turn nạp;
    live bỏ queueEvent control/unknown, map `custom_message` cùng quy tắc,
    `notification` banner nền nhạt có glyph; `session` không diff model/effort
    thành event row; event label chỉ còn compaction + fallback.
  - Docs/spec: `apps/omp-web/README.md`, design
    `docs/superpowers/specs/2027-01-02-chat-timeline-timing-design.md`;
    `fake-omp` thêm `/timing` (text-only 1.25s), `/errorload`, `/abortload` để
    e2e kiểm live+reload; `tests/unit.js` format Paseo; `tests/live.js` đo cột
    text của card bằng `.ts-summary` (clock đã về footer).
- **Kiểm tra (sau edit cuối):** `node --check` app/format/i18n/e2e/fake/live
  pass; `node tests/unit.js` pass; `cargo test` **40 passed**; release build
  pass; `tests/e2e.js` **all e2e passed** (event reduced, notification, custom
  tool rows, footer live/reload/error/abort/hover/tap, lazy history giữ 110
  user ban đầu / load earlier 130); audit mới
  `/tmp/omp-chat-timeline-audit-2027-01-02/audit.js` **13/13** (static 4 turn:
  2m 25s text-only, 1m 5s tool/compaction/notice/custom, 9s error, 7s abort;
  ảnh `after-*`, before chép từ audit v0.8.33 `c03/c04/c08`); audit Settings+chat
  **70/70**, PS **30/30**, edge **65/65**; `tests/live.js` pass; spirit check
  pass; todo-progress pass; install-update pass. Ghi chú: chỉ audit
  Settings+chat phải sửa selector cũ `.turn-status.done.failed` →
  `.turn-footer.done.failed` vì clock chuyển sang footer (không nới tiêu chí);
  PS/edge giữ nguyên tiêu chí.
- **Còn lại/khác biệt có chủ ý:** Paseo hiển thị footer running riêng; omp-web
  giữ live clock trên card mới nhất + footer khi xong. Lỗi chi tiết notice
  (`stream closed`) chỉ live (engine không lưu); reload có state đỏ `Lỗi sau`/
  `Dừng sau`. Goal lifecycle cards/plan cards giữ nguyên (tính năng riêng).
  Các capability ngoài omp RPC/CLI (terminal, worktree, forge, schedules,
  plugins, relay, voice, profiles, rewind) vẫn không khả thi — xem mục v0.8.33.

## Background Processes page (`omp ps`) + Paseo parity còn lại (2027-01-01, v0.8.33)

- **Quyết định page HTML:** người dùng hỏi có nên làm page HTML riêng để kiểm
  soát "phiên không nhủ" (daemon-supervised services/jobs) vì phải vào terminal
  gõ `omp ps ...`. Không làm server/page rời (trùng port/token/config, vi phạm
  một bề mặt web + engine-first). Thay vào đó thêm **full page `#processesPage`
  ngay trong omp-web**, dùng chung auth/URL/chrome Settings, gọi đúng CLI
  `omp ps` qua bridge WS (không viết lại logic engine bằng JS). Design ngắn:
  `docs/superpowers/specs/2027-01-01-background-processes-page-design.md`.
- **Kiến trúc bridge:** `ps_list` (`omp ps -j`, `--all` khi scope All),
  `ps_logs` (`omp ps logs <id> -n 300`, cap 1..1000/500KB tail), `ps_action`
  (`stop|kill|restart|send|mode`), chạy trong `spawn_blocking`, argv không qua
  shell; validate unit name (không rỗng/flag/control/≤200), input ≤8000 ký tự,
  mode whitelist; `--dir` là cwd chat hiện tại (fallback server cwd).
- **UI:** mở từ rail button `#railPsBtn` (badge đếm active), More menu, Command
  palette; scope "Dự án này / Mọi phạm vi"; group Global/Project/Session/Other;
  row state dot + PID/uptime/exit/restarts/leases/policy/command; chi tiết inline
  gồm logs (copy/refresh), stdin (Enter gửi, `\n` cho newline), mode chỉ cho
  `proc`; Stop/Restart/Kill chỉ cho `proc` (active mới có Stop/Kill; agents/
  session-leases/MCP chỉ xem logs để tránh phá daemon); Kill có confirm modal;
  auto-refresh 4s khi page mở & tab visible nhưng không rebuild DOM khi đang gõ
  input/select; Escape/Back trả focus; mobile 320/390 không overflow.
- **Paseo parity đợt cuối (feasible, không cần engine mới):**
  - Paseo BackgroundWork (list + Stop) → Background Processes page, mở rộng hơn
    Paseo (logs/stdin/restart/mode/scope); khác biệt có chủ ý: Paseo là per-agent
    shell/monitor, omp `ps` là daemon units theo scope nên không nhét pill vào
    composer toàn cục.
  - Paseo queue track **Send now** → nút `.queue-send` trên chip queued khi
    busy: steer ngay vào lượt đang chạy, không xoá draft/attachments composer;
    replay reload vẫn giữ queue cũ; e2e thêm check draft giữ nguyên.
  - Paseo design §11 loading inline: spinner dẫn đầu ở Settings Models/
    Integrations và page Processes; hide capability fields thay vì disable (send
    ẩn khi inactive, mode chỉ `proc`); destructive chỉ trong confirm (Kill);
    control disabled chỉ giảm opacity.
- **Paseo lessons còn lại — không adopt vì thiếu capability ngoài omp RPC/CLI:**
  terminal/PTY worker, browser pane, worktree/workspace isolation, forge
  PR/checks/merge/review, schedules/heartbeats/cron, plugins runtime, relay/
  hosts/pairing/devices/native mobile/voice, agent profiles, rewind/fork-at-
  cursor/import provider khác. Phần UI/RPC khả dụng đã adopt hết; không còn
  điểm UI nào học thêm được từ Paseo mà không cần engine/daemon mới.
- **Kiểm tra:** `web/ps.js` pure helpers + unit pass; Rust `cargo test` **39
  passed** (thêm validator `ps_unit_name`/`ps_input_value`/`ps_tail_text`),
  release build pass; audit riêng `/tmp/omp-ps-audit-2027-01-01/audit.js`
  **30/30 pass** (ảnh `p01`…`p08`: desktop dark/light/logs/kill-confirm/all-
  scopes, EN, 1024, mobile 390/320, focus restore, 0 page errors); e2e đầy đủ
  (thêm ps page + Send now); edge 65/65; live/spirit/todo-progress/
  install-update pass; CI release+smoke xác nhận sau push. `fake-omp` thêm
  state `omp ps` theo parent pid (fixture global/project/session/other).

## Rà soát sâu Settings & giao diện chat (2027-01-01, v0.8.32)

- **Phạm vi:** script `/tmp/omp-settings-chat-audit-2027-01-01/audit.js`
  **70/70 pass**, ảnh cùng thư mục, ma trận ở
  `SETTINGS-CHAT-MATRIX.md`: 7 tab Settings desktop/light/EN/mobile 390/320,
  toggle/slider/search/reset/error/permission; chat rich fixture markdown/table/
  code/image/fold/summary replay; live error/many tools/queue+attachment/reload;
  light desktop; mobile 390/320; find bar.
- **Settings sửa:**
  - Agent hero `.grow` thiếu flex desktop làm nút "Đổi mô hình…" lệch trái →
    `flex:1; min-width:0`.
  - Appearance: preview label dùng theme đã resolve (system theo OS, cập nhật live
    khi OS đổi); preview rail/activity `min-width:0; overflow:hidden` để 320px
    main column đọc được (trước bị nén còn ~57px).
  - Notifications: nút Enable chỉ hiện khi permission `default`, ẩn khi
    granted/denied/unsupported (không để nút chết).
  - Settings tab active trên nav mobile được scroll vào giữa khi mở bằng
    keyboard/palette.
  - Integrations global path truncate 1 dòng ellipsis (title full); skill card
    stretch; 320/390 không overflow.
  - Toggle settings đổi sang switch pill custom theme-aware (track accent-dim,
    knob accent-bright, focus-visible, disabled opacity); thay checkbox native.
  - Settings Shortcuts bổ sung `Find in chat ⌘/Ctrl F` + `Command palette ⌘/Ctrl K`;
    note effort đổi "Áp dụng cho các lượt tiếp theo." (tránh nhắc Auto không có).
- **Chat sửa:**
  - Markdown table: thêm `.md-table-scroll` wrapper + copy unwrap; cells
    `overflow-wrap:break-word; word-break:normal; vertical-align:top; min-width:72px`;
    bảng ≥4 cột `min-width:540px` để swipe ngang trong card thay vì bóp cột/bẻ
    header; desktop header 1 dòng, 390/320 scroll được (`scrollLeft` đổi).
  - Failed/aborted turn: `_turnError` từ `prompt_result`, `.ts-mark` x đỏ, label
    `Lỗi sau {0}`/`Dừng sau {0}`, class `.failed/.aborted` màu error thay vì check
    xanh "Đã xong".
  - Composer ≤380px: ẩn `#pathBtn`, giảm padding 10px, ẩn `.hint`, textarea
    `min-width:0`; Attach by path vẫn trong nút `+` (menu fit 320 viewport).
    Textarea 57→105px, composer height 132→69px, placeholder 2 dòng gọn.
  - Summary live/replay/reload vẫn pass (dùng turn thường có 3 tool persisted);
    live 13-command summary khác replay fixture do fake-omp không ghi các tool
    live-only vào file history — harness limitation, không phải app.
- **Kiểm tra:** audit 70/70; edge 65/65; e2e **all passed** (bổ sung system
  preview label, 320 composer usable, shortcut Find/Command palette); unit pass;
  cargo 38 pass; release build pass; live/spirit/todo-progress/install-update
  pass; CI release+smoke xác nhận sau push.

## So sánh trung lập Paseo vs omp-web + tiếp nhận có chọn lọc (2027-01-01, v0.8.31)

- **Nguồn so sánh:** Paseo `/tmp/paseo-reference` v0.23.2 (`docs/design.md`,
  `docs/chat-timeline.md`, readme `desktop.png`/`desktop-terminal.png`/`iphone.png`),
  DMG `/tmp/paseo-app`; omp-web ảnh audit + edge + e2e. Bảng đầy đủ ở
  `/tmp/omp-edge-2026-12-31/PASEO-COMPARE.md`.
- **Kết luận trung lập:** Paseo là desktop/native multi-agent workspace rộng hơn
  hẳn (multi-pane, editor/terminal/browser, PR/checks, worktrees, schedules,
  plugins, relay, native mobile, 44pt touch, design-system chặt). omp-web là web
  remote-control một phiên omp: ít chrome, thoáng, dễ thở hơn cho chat đơn lẻ,
  responsive web không cần cài; Paseo nhỉnh về độ tinh xảo visual/touch và chiều
  sâu workflow; omp-web nhỉnh về focus/đơn giản/không cần engine desktop.
- **Đã adopt từ Paseo (v0.8.31):**
  - **Turn summary khi card thu gọn:** `.ts-summary` trong `.turn-status.done`
    đếm từ rows DOM (edited distinct files, commands, read distinct files,
    searches, other tools; fallback `Thought`/`Suy nghĩ`), nối bằng `and`/`và`,
    viết hoa đầu câu; `doneStatus`/`foldBox`/replay rows đều cập nhật nên live và
    F5 giống nhau; ẩn khi live (giữ `.ts-step`).
  - **Typography đọc:** `.md` 13.6→14.2px, user bubble 13.4→14px, composer
    textarea 13.5→14.2px (giữ meta nhỏ; Paseo dùng 14/15px).
  - **Settings rhythm:** cột settings chi tiết 1080→900px, Appearance về 1 cột
    `≤1150px` với preview không sticky ở 1 cột (tránh nén ở 1024–1100; hợp lý
    theo Paseo §7 density/rhythm).
  - **Test/ảnh:** e2e thêm kiểm tra `.ts-summary` = "Chạy 1 lệnh, đọc 1 tệp và
    tìm 1 lần" (fake rich tools) + chờ idle; edge script thêm check summary,
    ảnh `cmp-summary-chat.png`, `cmp-settings-900.png` (trong
    `/tmp/omp-edge-2026-12-31/`).
- **Không adopt:** multi-pane IDE/terminal/browser/PR/schedules/worktrees/plugins/
  relay/native mobile (engine/desktop); fork/rewind/stats chi tiết (cần RPC);
  rich selection copy + HTML paste parser (không vendor thêm); theme/font rebind
  (giữ visual identity/keybinding); 44pt touch toàn bộ (cần redesign toolbar
  mobile, sẽ ép composer 320px).
- **Kiểm tra:** edge script **65/65 pass**; e2e **all passed** (gồm summary,
  model/effort, tasks, goal, XSS, 320); unit pass; cargo 38 pass; release build
  pass; live/spirit-check/todo-progress/install-update pass; CI release+smoke
  xác nhận sau push.

## Rà soát edge-case UI/UX đợt sâu (2026-12-31, v0.8.30)

- **Phạm vi test/ảnh:** script Playwright riêng `/tmp/omp-edge-2026-12-31/edge.js`
  (55 checks: popover, menu, modal, folder nav, tasks `/parallel`, EN/VI, XSS,
  viewport 1101/1100/761/760/390/320/844×390, light theme các panel, settings
  all-tab 320) + ảnh trong `/tmp/omp-edge-2026-12-31/`. `tests/fake-omp.js` bổ sung
  `set_model`, `set_thinking_level`, `clear_context` và filter query cho
  `get_model_picker` để test UI đúng trạng thái engine.
- **Lỗi/lệch tìm và sửa:**
  - **Tasks panel:** status raw English (`running/completed/aborted/background`)
    và dòng mô tả bị lặp ở `.task-meta` khi progress trùng desc → dịch bằng
    `T(...)`, bỏ meta trùng; test `/parallel` live/completed/abort và light theme.
  - **Model picker:** `height: min(82vh,780px)` làm popover cao trống khi ít
    model → `height:auto; max-height:min(82vh,720px)`, shrink-wrap; test height
    và ảnh.
  - **Tablet/landscape topbar (761–1000px):** rail + context + effort chiếm hết
    chỗ, title bị ép còn ~50px → ẩn context ≤1000px, ẩn effort pill ≤900px
    (vẫn có trong Settings Agent/palette); test 761 title ≥110px và 844×390.
  - **Diff panel:** hiển thị chuỗi git tiếng Anh (`2 changed`, `files changed`)
    → tổng hợp localized `{0} tệp thay đổi · +N −M` từ section diff, bỏ raw stat.
  - **320px Settings:** Appearance overflow do grid track min 280/340 +
    integrations skill card `align-items:flex-start` với path nowrap → thêm
    `minmax(0,1fr)`, `min-width:0` cho card/grid children, `align-items:stretch`
    cho `.skill-card`, `.integration-path code` co giãn; test mọi tab 320 không
    overflow ngang.
  - **Markdown lỗi:** link `javascript:` sau sanitize còn `<a>` trông như link
    thường; ảnh lỗi không alt còn icon vỡ → `.md a:not([href])` style text và bắt
    sự kiện `error` ẩn `img.img-broken`; test XSS `<script>/onerror/javascript:`.
  - **Goal hoàn tất:** status engine `complete` không có trong map dịch nên goal
    card hiện `complete` giữa UI VI → alias `complete` → `T('Completed')`
    (`Hoàn tất`); e2e thêm luồng tạo goal + `/goalcomplete` kiểm tra meta không
    còn raw `complete`.
  - **E2E bổ sung:** effort picker chọn level/current, chọn model non-reasoning
    ẩn effort và đổi lại, model search empty state, shortcuts modal dịch đủ,
    palette Tasks/Appearance action, Commit args dialog, Settings Actions search,
    Tasks panel trạng thái VI + không lặp meta + cancel, EN/VI switch, XSS sanitize,
    320 overflow + settings panes Appearance/Integrations, model popover shrink.
- **Kiểm tra:** edge script 64/64 pass (gồm goal pause/resume/complete, Clear
  context confirm, Export HTML start/stop, folder nav, light panels, 320/tablet/
  landscape); unit pass, cargo 38 test pass, release build pass; e2e **all passed**
  (bổ sung model/effort/shortcuts/palette/Tasks goal/EN/XSS/320); live,
  spirit-check, todo-progress, install-update pass; CI release+smoke xác nhận
  sau khi push.

## CI release: gộp build macOS một job (2026-12-31, v0.8.29)

- **Nguyên nhân fail GitHub:** run `release omp-web` cho `v0.8.28` (main
  `52805070051`, tag `52805081773`) có 4/5 job build xong (windows/linux x64+arm64/
  macOS x64) nhưng job `aarch64-apple-darwin` trên `macos-15-intel` bị cancel sau
  ~15 phút với lỗi `The job was not acquired by Runner of type hosted even after
  multiple attempts` — runner macOS chỉ phục vụ được một job tại thời điểm đó.
  `concurrency` giữ hai run main/tag tuần tự không đủ vì bản thân một run có 2
  job macOS tranh nhau.
- **Sửa:** bỏ 2 mac entry khỏi matrix; thêm job duy nhất `build-macos`
  (`runs-on: macos-15-intel`) build cả `aarch64-apple-darwin` +
  `x86_64-apple-darwin`, upload 2 artifact `omp-web-darwin-arm64` và
  `omp-web-darwin-x64`; `publish-main`/`publish-tag` `needs: [build, build-macos]`.
  Giữ `concurrency: release-omp-web` để main/tag không chạy song song.
- **Kiểm tra:** YAML parse pass; run v0.8.29 (main + tag) dùng workflow này; xác
  nhận 2 release + `cross-platform smoke` xanh và đủ 5 asset.

## Audit UI/UX toàn bộ + sửa cân đối mobile/desktop (2026-12-31, v0.8.28)

- **Nguồn rà & ảnh audit:** chụp 40 frame trong `/tmp/omp-ui-audit-2026-12-31/`
  (không commit): empty dark, chat rich 2 turn + outline hover/find, lightbox,
  find, Settings 7 tab dark + Appearance light, chat light, command palette,
  plus/more menu, model/effort popover, shortcuts modal, goal compose/active/manage,
  Files tree/source/Markdown preview, Diffs, Tasks, Session, new-chat options,
  folder/path modal, tool approval prompt, mobile empty/rail/chat/panel/more/settings.
  Metrics tự động: 0 overflow ngang ở mọi màn; title dài chỉ ellipsis đúng chủ ý.
- **Lỗi/lệch tìm và sửa:**
  - `<1100px` ẩn `.activity` hoàn toàn nên Files/Diffs/Tasks không với tới được:
    thêm nút topbar `#mobilePanel` + drawer phải 86vw có scrim, nút X
    `#sidePanelClose`, đóng bằng Escape; `setSideTab(..., true)` từ palette/file
    link mở panel trên mobile; mobile rail cũng đóng bằng Escape; ẩn panel/rail
    khi mở cái kia.
  - Settings mobile: tab nav ngang bị `width:100%` làm mỗi tab chiếm hết hàng;
    bỏ width → tab gọn, cuộn ngang được; subtitle sidebar wrap 2 dòng thay vì
    ellipsis cụt.
  - Notifications: nút `Enable` bị full-width dưới trạng thái; thêm
    `.settings-field-row` inline gọn.
  - i18n VI: bổ sung 20 key thiếu (`Command palette`, Models description,
    `Auto`, `Quote`, `Table`, `Drop files to attach`, các action/tab dropdown,
    thông báo Folder drop…), sửa câu shortcuts và starter "Review…"; CSS
    drop-target dùng `attr(data-drop-label)` để dịch theo ngôn ngữ.
  - GitHub `release omp-web` run đầu của v0.8.27 fail vì runner `macos-15-intel`
    không cấp job arm64 (cancel sau 15 phút) khi main + tag chạy song song;
    rerun thành công. Thêm `concurrency: release-omp-web` (không cancel) vào
    workflow để hai run main/tag xếp hàng tuần tự, tránh tái diễn.
- **Kiểm tra:** unit pass, cargo 38 test pass, release build pass; e2e **all
  passed** (bổ sung mobile side-panel drawer nút X/Escape/tabs 4, mobile rail
  Escape, mobile settings tabs gọn, Settings notifications inline + Models
  tiếng Việt); live pass, spirit-check pass, todo-progress pass,
  install-update pass; ảnh audit xác nhận mobile files drawer có nút X,
  settings tabs gọn; GitHub CI release+smoke xác nhận sau khi push.

## Audit Paseo + chống lệch tinh thần (2026-12-30, v0.8.27)

- **Sửa 2 điểm v0.8.26 chưa hợp tinh thần:**
  - In-chat find không còn tự đặt `msgStart=0` + render toàn bộ history khi
    Ctrl/Cmd+F; giờ giữ cửa sổ lazy 220 message, thêm nút rõ ràng
    `Search earlier messages · N hidden` (VI: `Tìm thêm tin nhắn cũ · N ẩn`) gọi
    `loadEarlierMessages()` rồi chạy lại find và nhảy tới match; đóng find ẩn
    nút; refresh debounce vẫn dùng CSS highlights, không thêm DOM.
  - Pure parser cho file links tách khỏi `app.js` thành UMD
    `web/file-links.js` (`window.OmpFileLinks`: `parseLineSuffix`, `parseInline`,
    `parseMarkdownHref` nhận `{cwd, knownFile}`), route `/file-links.js` +
    `include_str!`; `app.js` chỉ còn wrapper lấy `activeTab().cwd` và
    `knownProjectFile`; unit test riêng cho line suffix, inline chip, markdown
    href, absolute/relative/`file://`, reject URL/outside/api/#.
- **Feature/UX Paseo đưa vào:**
  - **System theme:** Settings → Appearance có `Dark / Light / System`; `theme=system`
    theo `prefers-color-scheme` và đổi live khi OS đổi scheme; preload script
    (trước app boot) resolve đúng để không nháy nền; persist localStorage; e2e
    kiểm tra colorScheme light → `data-theme="light"` và sống qua F5.
  - **Files panel Markdown preview + Copy path:** file `.md/.markdown` mở source
    như cũ, có nút `Preview/Source` render qua `marked` + `DOMPurify`; nút
    `Copy path` copy path đang chọn; response image/error/khác vẫn giữ hành vi cũ;
    unit/e2e kiểm tra preview bold/link, toggle về source, copy path; ảnh audit
    `/tmp/omp-paseo-audit/v27-*.png` (không commit).
  - **Command palette:** thêm agent actions `Switch model` (`Alt K`),
    `Thinking effort`, panel actions `Tasks tab`, `Appearance` (mở Settings →
    Appearance); giữ tìm kiếm action/chat/file như cũ.
- **Ledger rà toàn bộ Paseo (nguồn: source `/tmp/paseo-reference` v0.23.2, DMG
  `/tmp/paseo-app` v0.23.1, toàn bộ `packages/app/src/i18n/resources/en.ts`,
  `docs/*.md`, `public-docs/*.md`, readme screenshots; REA
  `inspect_electron_fuses` + `inspect_desktop_application`; live Electron
  capture/asar analyze lỗi/không khả dụng nên không claim hành vi runtime):**
  - **Đã có sẵn / tương đương (không làm lại):** rail session theo project,
    pin/archive/search/rename/delete/resume/fork list; một chat active + chat
    chạy nền sống qua F5; streaming markdown/thinking/tool/plan/timeline
    events/activity cards gập theo turn; composer queue/steer/slash/`@`/file &
    image attachments; command palette actions/chats/files; shortcuts modal;
    conversation outline; in-chat find; assistant file links; Files tree/filter;
    Diff panel; Tasks/subagents panel; goal mode + reload; model/effort pickers;
    dark/light theme; VI/EN; notifications/chime; update flow.
  - **Đưa vào trong đợt rà (v0.8.25→27):** outline, PaneFind, assistant file
    links, Files tree/filter + Markdown preview + Copy path, palette file search +
    model/effort/Tasks/Appearance actions, composer recall, lazy find + explicit
    older-history row, file-links UMD, System theme.
  - **Bỏ qua vì lệch kiến trúc/engine (browser-only, omp RPC, không tự cài lại
    logic engine bằng JS):** terminal/ghostty, browser automation/computer-use,
    worktrees/workspaces isolation + setup scripts/services/tunnels/ports,
    git commit/push/PR/checks/merge/review/forge, schedules/heartbeats/cron,
    agent profiles, plugins runtime, provider accounts/usage plan meters,
    relay/hosts/pairing/devices/native mobile/macOS/Expo/two-way-audio, voice
    dictation overlay, per-turn rewind/fork tại cursor (cần RPC omp), import
    session provider khác, file explorer write ops (server Files cố tình read-only),
    external editor open.
  - **Bỏ qua vì không đáng/không cần cho bản web:** bộ dark theme Paseo
    (zinc/midnight/claude/ghostty/nikus/pureBlack) và custom content width —
    omp-web giữ hệ visual riêng; font family/size tách interface/content/code;
    rebindable shortcuts + collision (shortcut hiện cố định, không muốn nhân đôi
    keybinding); copy partial selection thành Markdown + paste HTML→Markdown
    (textarea, không vendor thêm parser); folded turn summary counts/turn stats/
    Copy turn (per-message copy đã có, stats đầy đủ cần RPC token); diff split
    view/hide whitespace/commit list; file explorer sort/hidden/context menu;
    composer fullscreen/pasted-text HTML conversion; Paseo message
    heartbeats/question/todo cards đã có tương đương ở omp-web hoặc không có
    RPC tương ứng.
- **Kiểm tra v0.8.27:** unit pass (thêm file-links), cargo test/build, e2e (thêm
  Markdown preview/copy path, System theme, lazy find 130-turn), live,
  install-update, todo-progress, spirit-check; ảnh audit find lazy/loaded,
  Markdown preview, Settings System trong `/tmp/omp-paseo-audit/` (không commit).

## Audit Paseo + parity đợt 2 (2026-12-30, v0.8.26)

- **Audit Paseo:** đọc source `packages/app/src` (screens, composer, command-center,
  chat-rail, agent-stream, assistant-file-links, rewind, usage, explorer), docs
  (`design.md`, `chat-timeline.md`, `keyboard-shortcuts.md`, `product.md`),
  ảnh readme, REA `inspect_electron_fuses` + `inspect_desktop_application`.
  omp-web đã có sẵn phần lớn pattern Paseo: rail session/pin/archive/search,
  composer queue/steer, slash palette, `@` file mentions, command palette
  (`Cmd/Ctrl+K`) với actions/chats, settings, shortcuts (`?`), goal/plan/tools,
  activity cards gập theo turn, Files/Diffs/Tasks panel, markdown copy/table/code
  chips, mobile rail. Bỏ qua (không hợp kiến trúc/engine): terminal/browser split
  panes, forge/PR review, relay/multi-host, native mobile, background schedules,
  voice overlay, plugin runtime.
- **In-chat find (clone PaneFind):** `Ctrl/Cmd+F` mở thanh tìm nổi 340px góc
  phải transcript, focus input, đếm `Kết quả x/N`, highlight toàn bộ match
  bằng CSS Custom Highlight API (`omp-chat-find` vàng, active cam), Enter /
  Shift+Enter và nút ↑/↓ xoay vòng, Escape/nút X đóng và trả focus; tự mở toàn
  bộ history đang ẩn (giữ anchor) để tìm khắp chat [v0.8.27 đổi sang nút tải
  lịch sử cũ rõ ràng, giữ lazy], tự bung user/goal message
  đang gập khi nhảy tới match; refresh debounced khi transcript stream/render;
  thêm action `Find in chat` vào Command palette, bảng shortcut và i18n VI.
- **Assistant file links + Files explorer:** link markdown local (`src/app.js:42`,
  `#L42`) mở file trong Files panel và cuộn tới dòng; inline code / path chip
  dạng file có underline chấm xanh, click vẫn copy như cũ, Alt-click mở file;
  Files panel thành cây thư mục gập được (chevron/folder icon), ô lọc file giữ
  `.file-entry`/`data-path`; preview file cuộn tới dòng đích.
- **Command palette tìm file:** mở palette tự nạp danh sách file của chat hiện
  tại; gõ query khớp path hiện section `Files` (tối đa 12), Enter mở preview;
  danh sách cập nhật khi panel `files` trả về sau.
- **Composer recall kiểu Paseo:** ArrowUp khi composer trống nhớ prompt mới nhất;
  Up/Down duyệt các prompt cũ/mới khi text chưa sửa và caret ở dòng đầu/cuối;
  ArrowDown quá prompt mới nhất xoá input; gõ sửa là nhả history; nhớ tab hiện
  tại để không lẫn prompt chat khác.
- **UI audit:** ảnh desktop dark/light cho find + Files tree/filter + palette,
  ảnh mobile 390px find trải kín 12px hai bên không overflow; `/tmp/omp-paseo-audit`
  (không commit). CSS `::highlight` cho màu vàng/cam đọc rõ cả hai theme.
- **Kiểm tra:** unit pass, cargo 38 test pass, live pass, install-update pass,
  todo-progress pass, spirit-check pass; e2e bổ sung fixture chat 3 turn + 130
  turn kiểm tra recall, Ctrl+F count/highlight/nav/escape, file link markdown +
  Alt-click inline, Files tree/filter, palette file search, tự nạp 130 user và
  nhảy match đầu history, không lỗi console.

## Conversation outline kiểu Paseo (2026-12-30, v0.8.25)

- **Feature:** dải vạch mỏng ở mép trái vùng chat, mỗi user prompt một tick
  (slot 8px, pill resting 10×2, active 18×2); hover/focus sau 150ms intent mở
  card 320px ở bên phải gồm prompt 2 dòng + trích reply assistant `↳` 2 dòng
  (placeholder `Đang trả lời…`/`Chưa có trả lời` khi chưa có, tự cập nhật 400ms
  khi stream); click tick nhảy thẳng tới prompt và tắt overlay; focus bàn phím
  hiện preview, mũi tên di chuyển tick, Escape đóng. Tick active bám vị trí đọc
  (prompt cuối có top ≤ transcript top + 48), pill hover phóng to theo hàm
  raised-cosine bán kính 3 (26×4) và tắt transition khi reduced-motion.
- **Chat dài (>24 prompt):** rail cố định 24 tick tỉ lệ `[floor(k*n/24),
  floor((k+1)*n/24))`, cao 192px; hover/focus tick mở popover list 340×~324
  bên phải, ảo hoá 7 hàng 44px (overscan 4), tự cuộn giữa range đang hover và
  tô nền `in-range`; wheel trên rail/list cuộn list, pointer vào list thì dừng
  follow, rời list đóng sau 160ms; click hàng nhảy + đóng; click mouse/keyboard
  tick nhảy prompt đại diện (đầu/cuối/giữa range) rồi đóng; touch tap tick chỉ
  mở list (không nhảy), tap hàng mới nhảy, tap ngoài/Escape/blur/pointerout/
  visibility/pane switch đều đóng. Giữ pointer đứng yên sau jump sang history
  chưa render sẽ không tự mở lại list nhờ `hoverSuppressed` theo toạ độ pointer.
- **Dữ liệu & UI:** không đổi server; turn dựng từ `t.msgs` (user mở turn, reply
  lấy assistant/notice cuối, clamp 120/160 ký tự, clean markdown nhẹ). Panel
  rộng ≥700px + viewport >640px mới hiện như affordance desktop của Paseo; gutter
  trái 64px và composer padding đối xứng 64px để cột chat thẳng hàng; màn hẹp/
  mobile ẩn hoàn toàn và trả padding 32px. Thêm preference `outline` (mặc định
  bật), toggle `Conversation outline` trong Settings → Appearance, reset
  appearance bật lại; i18n VI cho nhãn/tooltip/aria.
- **Sửa kèm:** `drawDragon` nhận entries array từ ResizeObserver khi composer đổi
  width (outline bật padding) làm path SVG `NaN`; chỉ nhận phase dạng number hữu
  hạn, mặc định 0.
- **Test:** E2E fixture 12 turn (short) + 60 turn (long) kiểm tra tick/gutter,
  active theo scroll, hover-intent preview prompt+reply, rời rail/Escape/blur đóng,
  click nhảy, focus bàn phím, toggle Appearance, ẩn/trả lại theo viewport, rail
  24 tick cao 192, list ảo hoá giữa range/in-range/wheel/freeze/grace, click đại
  diện, outside pointerdown, touch tap mở list/ngoài/hàng nhảy, không page/console
  error; smoke riêng xác nhận jump turn đầu chưa nạp (fixture 150 turn) và ảnh
  audit `/tmp/omp-outline-shots` (không commit). Unit, cargo 38 test, live,
  install-update, todo-progress, spirit-check giữ xanh.

## Scroll xuống cuối không kẹt, nút Latest đáng tin (2026-12-30, v0.8.24)

- **Case:** chat dài đang stream, cuộn xuống bằng wheel/touch đôi khi không tới
  đáy; phải bấm Latest liên tục. Tái hiện bằng Playwright: (1) wheel-down làm
  `t.stick=false` nếu chưa trong 90px cuối, nên nội dung mới kéo xuống liên tục
  mất follow; (2) `.turn-activity .ta-body` có `overscroll-behavior: contain` và
  tự append row, wheel rơi hết vào card khiến transcript đứng yên; (3) ResizeObserver
  chỉ theo stream, không theo `.transcript` nên composer/textarea cao lên cắt mất
  đáy; (4) `follow(true)` (Latest/End) không gỡ `turnSpacer` khi `_pinTurn` còn.
- **Fix:** wheel-down không bao giờ tắt stick, chỉ giữ/bật stick khi near; scroll
  handler bỏ nhánh tắt stick khi scroll xuống; wheel/touch bên trong nested scroller
  giữ nguyên cho tới biên, tới đáy card streaming thì `preventDefault` điều khiển
  transcript (dung sai 120px cho `.ta-body` đang follow) và đổi `.ta-body`
  `overscroll-behavior: auto`; touchstart không drop stick, thêm cửa sổ inertia
  1200ms, pointerdown drag scrollbar chỉ mouse; `transcriptRO` observe cả
  `.transcript` + gọi updateJump; `follow(force)` gọi `releasePin` xoá spacer.
- **Test:** E2E thêm wheel-down trên live activity card đang stream phải về đáy
  (jump ẩn), composer cao 10 dòng phải giữ đáy; Rust 38, unit/live/spirit/
  install-update/todo-progress giữ xanh; ảnh desktop/mobile audit
  (`/tmp/omp-scroll-shots`, không commit).

## Goal sống qua F5, thẻ goal thu gọn + đứng sau plan (2026-12-30, v0.8.23)

- **Reload goal không bị pause giả:** đọc source `omp` 19.8.16 thấy RPC
  `goalRuntime.reconcile()` gọi `onThreadResumed({preserveActiveGoal:
  undefined})` nên khi `--resume` engine pause goal active và ghi
  `mode_change goal_paused`; session thật cho thấy cặp pause→active lặp lại sau
  reload. Bridge sửa 3 lớp:
  - session đang có goal active được park khi tab rời (giống turn đang chạy),
    nên F5 thường attach lại đúng child, không pause;
  - khi buộc phải `--resume` (server restart/cờ hết grace), bridge đọc history
    biết goal active, suppress `session/goal_updated` paused tạm và gửi nội bộ
    `goal resume`, chỉ phát state active thật; lỗi resume mới hiện paused;
  - history bỏ cặp `goal_paused` + `mode_change goal active` cách nhau dưới 1s
    cùng objective (flicker do resume), còn pause/resume thật vẫn giữ.
- **Thứ tự goal/plan:** live `addMsg` coi `user` và lifecycle goal (set/resumed/
  updated hoặc row rảnh) là ranh giới; goal/event/notice/command khi rảnh nối
  sau plan trước và clear `turnPlan`, `showPlan` không ghi đè plan lượt trước.
  History `plans_per_turn` cắt turn ở `user`+`goal`, đặt plan sau content cuối
  (assistant/thinking/tool/goal) nhưng trước trailing event/goal; replay không
  chèn standalone row lên trên plan. Rust test + E2E kiểm tra plan → goal.
- **Thẻ goal có fold như tin nhắn:** `.goal-msg-text` clamp 104px + mask, nút
  Mở rộng/Thu gọn đo `scrollHeight`, aria-expanded, không auto-follow khi toggle;
  modal goal objective `max-height:42vh` scroll; `.notice` wrap; goal bar mobile
  dùng grid 3 dòng (label+actions / objective ellipsis / meta) để objective không
  bị bóp còn 0px; goal bar objective có `title` tooltip.
- **Test:** Rust 38 test (thêm goal/plan order, resume flicker collapse,
  `goal_active_in_history`); E2E thêm goal sau plan, synthetic goal resume
  (fake mô phỏng engine pause), fold/modal/F5/mobile bar; fake-omp `--resume`
  pause active goal giống engine thật. Audit ảnh desktop/mobile/light/dark tại
  `/tmp/omp-goal-shots` (không commit).

## Ổn định update/plan/event + audit UI (2026-12-30, v0.8.22)

- **Update dừng 4%:** updater PS1 emit `4 prepare` rồi mới tải `install.ps1`
  bằng `Invoke-WebRequest` không timeout; mac/Linux fetcher và tarball cũng không
  có giới hạn thời gian, server chờ stderr vô hạn. Đã thêm timeout/retry cho HTTP
  ở `bin/omp-custom-update`, `bin/omp-custom-update.ps1`, `install.sh`, `install.ps1`;
  server thêm watchdog `OMP_UPDATE_STALL_SECS` (mặc định 150s, test override) +
  hard limit 900s, kill child và trả `update_result ok:false` với thông báo rõ
  thay vì treo mãi. `tests/install-update.sh` guard các timeout/watchdog.
- **Event/background job parity:** `async-result` dạng số nhiều
  (`N background jobs have completed…`) được title hoá thành
  `N background jobs completed` ở server + client; text assistant giữa các tool
  run vẫn là text thường. E2E `/interleaved` kiểm tra 3 đoạn text + đúng 1 event
  background job, live == reload; `/events` dùng fixture số nhiều.
- **Plan card:** extension `todo-progress` thêm một lần nhắc `agent_end` (steer,
  triggerTurn) khi kết thúc lượt mà plan còn open và có tool work chưa cập nhật,
  không loop và reset sau khi plan xong/plan mới. E2E `/plancomplete` xác nhận
  plan 4/4 done/0 active cả live lẫn reload.
- **Audit UI desktop/mobile/light/dark:** sửa track range slider theo theme;
  nút disabled (Kiểm tra lại) mờ đúng trạng thái; bỏ lặp label/detail trong modal
  update; dịch trạng thái goal (`Đang chạy`/`Tạm dừng`…) ở transcript, goal bar,
  modal; nút refresh header rail đủ 24px; nút xoá queue/model refresh/goal chip
  close/path copy đủ target; meta MCP dạng pill; hint mobile truncate ellipsis;
  mobile drawer/overflow test trong E2E. 34 ảnh chụp audit desktop/mobile đã soi
  (không commit; dữ liệu fake-omp, session root tạm).
- Test cuối: unit, cargo test/build, e2e, live, seed/install-update,
  todo-progress, spirit-check.

## Màu riêng cho từng loại event + vạch sáng glow (2026-12-29)

- Event row dùng CSS var `--ev-rgb` theo `data-kind`/`data-name`:
  background job `async-result` tím `168,85,247`; launch-completion indigo
  `129,140,248`; custom_message khác hồng `236,72,153`; compaction vàng
  `245,190,66`; đổi effort xanh dương `86,156,255`; đổi model teal
  `45,212,191`; service tier cam `251,146,60`; TTSR rose `251,113,133`; mode
  xanh lá `132,204,22`; custom fuchsia `217,70,239`; unknown mặc định slate
  `148,163,184`.
- Pill badge dùng color-mix nền/viền/chữ theo màu event + box-shadow glow; hai
  đoạn vạch ngang dùng gradient màu event + `box-shadow: 0 0 10px`; detail panel
  mở ra cũng viền trái + nền tint nhẹ theo màu event để dễ nhận biết.
- E2E `/events` kiểm tra 10 event có 10 màu khác nhau, line có glow, async-result
  đúng tím, compaction đúng vàng, effort đúng xanh, pill color đa dạng và vẫn
  parity trước/sau reload. `VERSION` bump `0.8.21`.

## Fix chevron SVG bị render thành text trong event pill (2026-12-29)

- `pill.append(icon(...))` truyền chuỗi `<svg...>` cho `Element.append` nên DOM tạo
  text node và UI hiện literal `<svg class="event-chevron">...`; đổi sang
  `pill.insertAdjacentHTML('beforeend', icon(...))` để tạo SVG thật.
- Rà toàn bộ `icon(` / `.append` markup trong `apps/omp-web/web` + `extensions`:
  các chỗ khác đều dùng `innerHTML` hoặc `insertAdjacentHTML`; không còn chỗ nào
  append markup dạng text.
- E2E thêm check event toggle phải có `svg.event-chevron` thật và pill text không
  chứa `<svg`/`event-chevron`. `VERSION` bump `0.8.20`.

## Event notice sạch + detail collapsible (async-result/launch/compaction/unknown) (2026-12-29)

- Bug từ v0.8.18: `custom_message` display:true (`async-result`, `launch-completion`)
  bị nhét nguyên `<system-notice>...` vào pill `Event: ... · ...`, mất dạng text
  thường trước đây và rất rối khi async job result dài.
- Chuẩn hoá ở cả server history và client live:
  - Strip wrapper `<system-notice>...</system-notice>` (`clean_notice_text` /
    `cleanNoticeText`), collapse/truncate label, giữ detail gốc đã làm sạch.
  - `async-result`: label `Background job <id> completed`; detail giữ body sau khi
    bỏ tag (gồm exit status + output), truncate 12k ký tự.
  - `launch-completion`: label đúng câu thoại `Supervised process ... exited...`
    (không prefix `Event:`), không cần detail nếu chỉ một dòng.
  - `custom_message` khác display:true: label `Sự kiện: <customType> · <dòng đầu>`;
    detail only khi body dài/nhiều dòng.
  - `compaction`: detail = summary (trước đó summary bị bỏ).
  - `custom` lạ: detail = pretty JSON data (key sort ổn định để live==reload).
  - unknown top-level event: detail = pretty JSON payload đã lọc metadata
    (`type,id,parentId,timestamp,runtime,customType,display`).
  - Model/effort/service tier/TTSR/mode vẫn 1 dòng như cũ (TTSR chỉ có rule names
    trong record nên không bịa detail).
- Event row mới có `.event-head` + `.event-pill`; event có detail là `<button
  aria-expanded>` kèm chevron, detail `.event-detail` mặc định hidden, mở ra panel
  max-height min(50vh,420px) scroll riêng nên nút collapse luôn ở đầu row; reload
  quay lại trạng thái collapsed. E2E kiểm tra async-result mở/đóng, compaction
  detail, label sạch không còn `<system-notice>`, và live vs reload identical.
- Test: Rust unit history timeline mở rộng async/launch/detail/JSON; e2e `/events`
  thêm async-result + launch-completion, so khớp label + detail trước/sau reload.
  `VERSION` bump `0.8.19`.

## Title nhanh/thống nhất + generic timeline event + refresh parity (2026-12-29)

- Bug goal chat "Untitled" ↔ click đổi theo message sau goal: session goal không có
  user message cho tới sau khi goal xong; `session_label` chỉ quét 400 dòng nên bỏ
  lỡ user message (goal session thật dòng 728), trả rỗng → rail "Untitled"; client
  `titleFromPrompt` chỉ tìm `role:user` nên khi mở lại chọn message post-goal.
  Đã sửa:
  - `title_from_text` server = `titleFromText` client (collapse whitespace, 80 chars
    + `…`); fallback server/client cùng thứ tự: title record nếu có, else goal
    objective (`mode_change goal`) nếu xuất hiện trước, else user message đầu tiên.
  - Client `titleFromPrompt` lấy cả `role:'goal'` (objective) và user; placeholder
    `New chat`/`Untitled` được normalize, không ghi đè title đã derive; goal_updated
    cập nhật title ngay; rail/tab/click/reload cùng một tên.
  - `spawn_session` truyền `--no-title` để omp không chờ/đổi title bằng model;
    title record do người dùng rename vẫn được ưu tiên.
- Event chưa có renderer riêng trước đây bị history bỏ qua hoặc live default ignore.
  Thêm row `role:'event'` hiển thị dạng vạch ngang + pill giữa:
  - Live: `model_changed` (chờ get_state rồi phát từ→đến, queue event sau để đúng
    thứ tự), `thinking_level_changed`, `auto/manual_compaction_end` (chỉ khi commit),
    `service_tier_change`, `ttsr_triggered`, `mode_change` lạ, `custom` lạ,
    `custom_message` có `display:true`, và **default catch-all** mọi event type lạ
    (trừ danh sách protocol/status nội bộ đã có UI riêng).
  - History: `model_change`/`thinking_level_change` bỏ bản initial đầu session, các
    lần đổi sau emit from→to; `compaction`, `service_tier_change`, `ttsr_injection`,
    custom/custom_message display true, unknown top-level type; bỏ bookkeeping nội
    bộ (`tool_execution_start`, `session_activation`, `session_exit`, `job_result`,
    `shake-delta`, reminders...) và message chatty để không nhiễu transcript.
  - Live đổi model/effort diff từ `session` event (old→new) chống slot miss; fake
    `/events` phát live `model_changed`, `thinking_level_changed`, tier, TTSR,
    compaction, custom, custom_message, unknown rồi cập nhật state; e2e so **label
    live == label sau reload** (refresh parity).
- Test: Rust unit `history_rebuilds_timeline_events_and_skips_internal_bookkeeping`,
  `session_label_prefers_the_goal_objective_before_a_late_first_prompt`; e2e thêm
  timeline event live/reload parity và goal session 450 dòng (rail/click/reload
  cùng title); `VERSION` bump `0.8.18`.

## Workflow plan/todo: đọc kết quả todo làm chuẩn + nudge init + test (2026-12-26)

- Bằng chứng từ session thật (`~/.omp/agent/sessions`): `todo done` nhận `task`
  dạng **array** (6 lần) hoặc **JSON-string array** (1 lần), và có `todo append`
  phase mới. Extension cũ `norm(input.task)` biến array thành chuỗi nối nên không
  match/chỉ match 1 task, và bỏ qua `append`, dẫn tới bộ đếm/nhắc sai; resume
  session cũ reset tasks nên không nhắc tiếp; session không gọi `todo init` thì
  extension không nhắc gì (Plan trống).
- `extensions/todo-progress.ts` viết lại:
  - Đọc kết quả `todo` (`tool_execution_end.result` hoặc toolResult trong session
    file) làm chuẩn: parse `Overall: X/Y done, Z open`, phase listing
    `- [X]/[ ]` và "Next open task"; nhờ đó array/JSON done, append, rm, drop,
    resume đều đúng.
  - Input parser fallback vẫn xử lý array/JSON array `task`, `append` phase/items,
    `rm` array, giữ nguyên case gốc để hiển thị next task.
  - `session_start`/`session_switch` đọc session JSONL tìm toolResult `todo` cuối
    cùng; `agent_start` khôi phục nếu extension reload giữa chừng.
  - Có plan đang mở: nhắc sau 3 tool call không cập nhật todo (như cũ, kèm
    `Next open task`). Chưa từng có plan trong turn: nhắc `todo init` sau 6 tool
    call; plan đã xong/drop trong turn thì không nhắc nữa.
- Test mới `tests/todo-progress.test.mjs` (load đúng source extension dưới Node
  thuần): array/JSON done, append fallback, resume từ session file, no-plan nudge,
  send lỗi không nuốt mất window nhắc. CI Linux + Windows chạy test; spirit-check
  chặn thiếu test/parse Overall/NO_PLAN_AFTER. `VERSION` bump `0.8.17`.

## Chuẩn hoá fold tin nhắn cũ/mới + collapse không nhảy scroll (2026-12-26)

- Bỏ heuristic tạo toggle theo độ dài ký tự; mọi tin nhắn user (lịch sử lẫn mới)
  luôn tạo toggle và được đo lại bằng `applyUserFold` (kể cả khi đổi `fontScale`
  trong `applyPrefs` hoặc window resize). Rule gập: rendered text >160px, hoặc
  >120px và >500 ký tự / >7 dòng; CSS collapsed đổi còn max-height 112px + fade
  28px. Tin nhắn cũ trong history/reload và tin nhắn mới gửi dùng cùng rule, tránh
  cảnh hai đoạn dài gần nhau một cái gập một cái không.
- Bỏ `scrollIntoView({block:'start'})` khi collapse (trước đây kéo màn hình về đầu
  tin nhắn); expand/collapse chỉ dừng auto-follow và giữ nguyên `scrollTop` hiện
  tại. E2E kiểm tra scroll không đổi sau collapse, và prompt dài trong history sau
  reload vẫn gập đúng.
- Cập nhật test e2e cũ (prompt cao hơn viewport giờ tự gập), thêm check reload
  history fold. `VERSION` bump `0.8.16`.

## Tin nhắn dài thu gọn + Latest không đè composer (2026-12-26)

- `#jump` (Latest) chuyển vào `.transcript-wrap` (`position: relative; flex: 1 1 auto;
  min-height: 0; display: flex; flex-direction: column`) và dùng `position: absolute;
  bottom: 12px`. Khi composer phình lên, wrapper co lại nên pill luôn nằm trên
  `composer-wrap`, không còn fixed `bottom: 118px` đè lên thanh chat.
- Tin nhắn user dài (>260 ký tự hoặc >5 dòng, đo `.bubble-text.scrollHeight > 260px`)
  mặc định gập `.bubble-text` max-height 208px + mask fade; nút `Mở rộng` phía trên
  bubble. Expand đổi thành `Thu gọn`; nút `position: sticky; top: 8px` trong
  `.user-col` nên bám đầu transcript khi lướt qua tin nhắn dài. Collapse set
  `t.stick=false`, `t._pinTurn=false` và `scrollIntoView({block:'start'})` để trả
  người đọc về tin nhắn gọn; expand/collapse đều dừng auto-follow tránh bị kéo xuống
  đáy. `m.userExpanded` giữ trạng thái khi re-render DOM, mặc định gập khi reload.
- Test cũ về prompt cao hơn viewport chuyển sang kỳ vọng prompt dài tự gập; e2e mới
  kiểm tra gập/mở, nút sticky khi lướt, collapse đưa về đầu tin nhắn, và Latest
  không đè composer khi composer cao >200px. `VERSION` bump `0.8.15`.

## Update tự restart cả Windows + nút Restart khi có lượt chạy (2026-12-25)

- Trước đây `run_update` chỉ tự restart trên macOS/Linux (`#[cfg(not(windows))]`);
  Windows luôn trả `restart:false` rồi kết thúc, nên phải `omp-web restart` tay dù
  idle. Giờ idle là tự restart trên mọi OS: Windows dùng helper
  `cmd /C start "" /B powershell -EncodedCommand`, sống ngoài cây process của
  server, chờ 1.2s rồi gọi `omp-web.ps1 restart <port>`; wrapper đọc
  `omp-web-server.path` (install.ps1 cài bản mới cạnh exe đang bị lock) để chạy
  binary mới. Unix giữ `spawn_restart` wrapper như cũ.
- Khi có lượt đang chạy: server vẫn không kill lượt; client giữ trạng thái
  `S.updateRestart` và hiện nút **Khởi động lại omp-web** ở rail + topbar, modal
  update cũng có nút. Bấm gửi RPC `restart_server`; server kiểm tra `turns.any()`
  và từ chối nếu còn lượt, idle thì trả `restart_result ok` rồi spawn restart;
  client nhận `ok` bật `pendingReload` và tự reload khi reconnect.
- Test: Rust unit kiểm tra script helper Windows quote path + port; e2e thêm case
  update khi có turn đang chạy: nút xuất hiện, click khi còn busy bị từ chối,
  approve xong click thì nút ẩn; `VERSION` bump `0.8.14`.

## Chat code thay path cho URL + định danh chat bằng UUID (2026-12-25)

- Highlight rail vẫn mất trên Windows sau 0.8.12 vì Node/RPC và scan đĩa có
  thể trả cùng một session qua hai cách viết đường dẫn khác nhau (junction,
  casing thư mục, prefix). `Format.chatId` lấy UUID trong tên file
  `<stamp>_<uuid>.jsonl`; `samePath` coi hai path cùng UUID là cùng chat. Active
  row, lọc synthetic, lost-scan và tab lookup dùng định danh này nên không còn
  phụ thuộc cách viết path.
- URL fragment không còn chứa đường dẫn dài: `syncHash` ghi
  `#chat=<uuid>` (file không có UUID dùng hash ngắn `p<8hex>`); link cũ
  `#chat=<encoded path>` vẫn mở và được rút gọn khi mở. Reload/bookmark/pasted
  link tìm path theo UUID trong tab/scan/known; link code chưa có trong local
  state sẽ chờ scan đầu tiên (probe tab không spawn `new`) rồi resume.
- Test: unit `chatId`/UUID `samePath`; e2e kiểm tra hash ngắn dạng
  `#chat=<uuid|p8hex>`, reload, pasted link, và mở link code trong browser
  context mới không có localStorage. `VERSION` bump `0.8.13`.

## Sidebar active focus + thời gian response xong (2026-12-25)

- Lỗi sidebar mất highlight trên Windows khi lướt chat: đường dẫn session từ RPC
  (Node) và scan store (Rust) có thể khác `/` vs `\\` hoặc hoa/thường drive.
  Server chuẩn hoá bằng `display_path` (Windows canonicalize + unify separator +
  uppercase drive, strip `\\?\`); client thêm `Format.pathKey/samePath`
  (Windows drive path so sánh không phân biệt hoa thường, Unix giữ phân biệt),
  dùng cho active row, knownPaths/lost scan, rename/trash/createTab/hash.
- Sidebar age trước đây lấy mtime session file, nên mở/resume (session_activation)
  reset về "now" dù không có response mới. Giờ server đọc record assistant cuối
  cùng có `stopReason != toolUse`, lấy `completedAt` (hoặc timestamp fallback);
  gửi `finished` epoch ms và `age` tính từ đó. Client tự tick `relativeAge` mỗi
  30s tại chỗ (không rebuild rail) và i18n `now` -> "vừa xong".
- Test: unit `Format.pathKey/samePath/relativeAge`, Rust test normalize Windows
  path + `last_response_finished_ms` (bỏ qua toolUse/session_activation), e2e kiểm
  tra active row trước/sau scroll và `data-finished` lấy từ response hoàn tất.
- `VERSION` bump `0.8.11`.
- Củng cố thêm cho báo trùng 2 chat trên Windows: `Format.pathKey` strip prefix
  `\\?\` / `\\?\UNC\` và so sánh UNC không phân biệt hoa thường; server
  `display_path` canonicalize parent khi file session chưa kịp ghi để path lúc
  tạo chat khớp row quét đĩa sau đó. `VERSION` bump `0.8.12`.

## Fix update Windows 0.8.8 (Expand-Archive/.NET cũ + BOM) (2026-12-24)

- Nguyên nhân lỗi `Cannot find an overload for "ExtractToDirectory" and the
  argument count: "3"`: `install.ps1` dùng `Expand-Archive -Force`; Windows
  PowerShell 5.1 gọi overload 3 tham số chỉ có từ .NET 4.7.1, máy .NET cũ hơn
  fail khi update (gặp trên máy 0.8.8).
- Bỏ hẳn `Expand-Archive`; giải nén bằng
  `[System.IO.Compression.ZipFile]::ExtractToDirectory(zip, freshDir)` (overload
  2 tham số, có từ .NET 4.5) vào thư mục `extract` mới; thêm `OMP_CUSTOM_ZIP_PATH`
  cho test offline và test CI Windows chạy đúng đường tải/giải nén zip.
- Stamp `.omp-custom.json` ghi UTF-8 **không BOM** bằng .NET
  `UTF8Encoding($false)`; extension và server đọc được cả stamp cũ có BOM.
- `spirit-check.sh` cấm `Expand-Archive` trong `install.ps1`, bắt buộc dùng
  `ZipFile::ExtractToDirectory`, stamp no-BOM, test BOM cả 2 phía.
- Web UI bỏ tiền tố "Update failed:" trùng lặp khi detail từ PowerShell đã có.
- `VERSION` bump `0.8.10`.

## Rà edge case cài/update 3 OS (2026-12-24)

- `omp-custom-update` kiểm tra kết quả tải `install.sh`/installer omp trước khi
  chạy (không còn `fetch | sh` rỗng trả 0 giả); tải tarball kiểm tra lỗi trước khi
  giải nén; báo lỗi rõ khi các bước này fail.
- Restart omp-web khi update: bỏ `.busy` stale, bỏ qua instance đang có lượt, báo
  lỗi và trả exit != 0 nếu `omp-web stop/start` fail (không báo “đã restart” giả).
- Windows: server tìm updater theo `OMP_INSTALL_DIR` (không chỉ `%LOCALAPPDATA%`),
  PowerShell bật TLS 1.2; CI chạy thêm test wrapper `omp-web.cmd start/status/stop`,
  test binary prebuilt release Windows/Linux thật, và test máy trắng không `omp`.
- Test `tests/install-update.sh` thêm case tải `install.sh` lỗi phải exit != 0,
  `.busy` live được skip, `.busy` chết được dọn + restart, restart fail trả exit != 0.
- `VERSION` bump `0.8.9`.

## Tương thích máy trắng & bản omp-custom cũ (2026-12-24)

- Installer Unix/Windows tự cài `omp` khi máy chưa có (kiểm tra lại PATH sau khi
  cài, gồm cả `~/.local/bin` khi `OMP_CUSTOM_BIN_DIR` khác mặc định); hỗ trợ
  `OMP_CUSTOM_OMP_INSTALL_URL` để test offline.
- Máy đang dùng bản cũ (<0.8.0) có thể fail **Update all** vì bản cũ đòi `cargo`
  hoặc checkout ở bước web (`Thiếu cargo`, `Không thấy .../apps/omp-web`). README có
  mục “Máy trắng hoặc đang dùng bản cũ”: chạy lại lệnh cài một lần / updater custom
  / `omp-custom-update` để thay cả bộ; updater mới giữ map tham số tầng cũ và env
  `OMP_UPDATE_PROGRESS`, server mới dùng env thay vì flag mới.
- Test: `tests/install-update.sh` thêm case máy trắng không `omp`/không cargo chạy
  pipe install (đúng đường custom của updater cũ) tạo `omp` + `omp-web-server` +
  wrapper; CI Windows thêm bước fresh-no-omp bootstrap; `tests/spirit-check.sh`
  bắt buộc README/AGENTS/test có đường nâng cấp này.
- `VERSION` bump `0.8.8`.

## Update progress sống + chốt tinh thần dự án (2026-12-24)

- Updater + `install.sh`/`install.ps1` phát `OMP_PROGRESS\t<pct>\t<step>\t<detail>`
  trên stderr khi `OMP_UPDATE_PROGRESS=1`; bridge parse và gửi `update_progress`.
  Không còn đứng ở 4%: UI hiện % + bước + chi tiết (tải prebuilt, build source,
  cài config, cập nhật engine, restart).
- Web modal cập nhật **ở lại** khi bấm Cập nhật, cập nhật %/bước/dòng chi tiết trực
  tiếp; đóng hộp thoại vẫn chạy nền, bấm lại pill tiến trình ở sidebar mở lại màn
  hình progress (không quay lại form yêu cầu cập nhật cũ). Nút rail không bị disable
  khi đang chạy.
- Thêm `tests/spirit-check.sh` (docs một lệnh, ảnh README, protocol progress, modal
  live, ASCII PowerShell, không dev path, CI chạy chốt) và chạy trong CI; e2e kiểm
  tra chi tiết modal live + đóng/mở lại; install-update test kiểm tra stream
  `OMP_PROGRESS`; server có unit test parse dòng progress.
- README viết lại thân thiện hơn (emoji, ảnh chụp `docs/screenshots/omp-web-chat.png`
  và `omp-web-update-progress.png`, mục kiểm tra trước commit).
- `VERSION` bump `0.8.7`; Windows updater keeps caller PATH (fake/custom tools)
  when prepending persistent PATH entries, so it does not lose `omp` and fall
  into an unintended official installer download.

## Cross-platform hardening (2026-12-24)

- Server `home()` trên Windows dùng `USERPROFILE` (rồi `HOMEDRIVE`+`HOMEPATH`),
  Unix dùng `HOME`; tránh biến `HOME` kiểu MSYS (`/c/Users/...`) làm hỏng đường dẫn.
- `state_dir()` mặc định Windows `%LOCALAPPDATA%\omp-web`, Unix `.local/share/omp-web`;
  wrapper PowerShell export `OMP_WEB_STATE_DIR` cho server và token lưu theo state dir.
- `omp_bin()` tìm `omp.exe` trên Windows (`PATH`, `%LOCALAPPDATA%\omp`, `~/.local/bin`),
  Unix giữ các fallback chuẩn; bỏ hardcode đường dẫn checkout cá nhân khỏi wrapper.
- `bin/omp-web` (Unix): fallback `ps` nếu thiếu `pgrep`, tự in URL nếu thiếu `xdg-open`,
  hỗ trợ `OMP_CUSTOM_BIN_DIR`/`OMP_WEB_STATE_DIR`; `install.sh` cũng dùng
  `OMP_CUSTOM_BIN_DIR` và không khuyên `brew` trên Linux.
- `/update` fallback dùng `curl` hoặc `wget`; Windows ưu tiên `%LOCALAPPDATA%\omp\
  omp-custom-update.ps1`; file test fixture bỏ đường dẫn máy dev.
- `VERSION` bump `0.8.5`; release prebuilt build lại cho mọi nền tảng; Linux x64
  (musl static) và Linux arm64 static để không phụ thuộc glibc/loader của distro.
- Windows installer mặc định đi prebuilt, không thử cargo chỉ vì `Get-Command cargo`
  thấy toolchain; source build chỉ bật bằng `OMP_CUSTOM_BUILD_SOURCE=1` (cần
  Visual Studio C++ Build Tools). Tránh lỗi `link.exe` của GNU coreutils trong PATH
  (Git/MSYS) làm Rust build fail rồi mới fallback.
- CI `cross-platform smoke` chạy thật trên Linux và Windows: cài không cargo, chạy
  `install.sh`/`install.ps1`, wrapper `omp-web`, updater `--check` và khởi động server
  trả về UI HTML. PowerShell scripts giữ ASCII để Windows PowerShell 5.1 đọc được
  không cần BOM.

## Cài đặt & cập nhật một lệnh (2026-12-24)

- `install.sh`/`install.ps1` cài trọn bộ: omp (nếu thiếu) + config/extensions/skills +
  `omp-web-server` + wrapper `omp-web`/`omp-custom-update`. Không yêu cầu cargo trên
  máy đích: có cargo thì build `apps/omp-web`, không có thì tải prebuilt từ GitHub
  Releases (`web-main` rolling hoặc `v$VERSION`) cho macOS/Linux/Windows.
- `.github/workflows/release.yml` build prebuilt matrix `darwin-arm64`, `darwin-x64`,
  `linux-x64` (musl), `linux-arm64`, `windows-x64` lên release `v*` và rolling `web-main`.
- `omp-custom-update` (không tham số) cập nhật **engine omp + omp-custom + omp-web**
  trong một lệnh rồi restart instance omp-web rảnh; web UI chỉ còn một nút cập nhật;
  `/update` chạy cùng lệnh. Không còn đường cập nhật tách tầng.
- `VERSION` bump `0.8.1`; web bridge prefers the installed updater path so a server
  launched without `~/.local/bin` in PATH can still update.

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
cp -R "$A/omp-custom/<skill>" <repo-checkout>/skills/
cp -R "$A/agent/<skill>"      ~/.omp/agent/skills/
./install.sh   # hoặc chạy omp-custom-update (cập nhật all-in-one)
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

## Sự cố 2026-12-07 (b): "chat cứ bị đứt liên tục"

Triệu chứng: agent trả lời xong một câu dẫn ("Giờ thêm i18n keys:") rồi lượt
kết thúc, không gọi tool. Người dùng phải gõ "tiếp tục" 6 lần.

Bằng chứng (đo, không suy đoán):

- `~/.omp/logs/omp.2026-12-07.49996.log`: 12 lượt, **11 lượt `stopReason:stop`
  có text**, 1 lượt `aborted`. Không có `error`, không có stream stall.
- Transcript `.jsonl` của phiên: các lượt "đứt" có `usage.output` = **11, 12,
  27, 42 token** — đúng một câu dẫn, không phải cắt ngang.
- Nguyên nhân do đó nằm ở **phía model**: nó phát text rồi dừng (`stop`), không
  phải web/WS/compaction. `compaction.shouldCompact` chỉ bật 1 lần (lúc 10:34,
  692k/690k) và đã chạy xong.
- omp có cơ chế chữa đúng ca này: `features.unexpectedStopDetection`
  (mặc định `mechanical` = chỉ retry lượt **rỗng**, nên lượt "có một câu dẫn"
  lọt qua). `smart` phân loại thêm lượt text-only bằng model nhỏ.

Đã sửa: `features.unexpectedStopDetection: smart` trong `config/config.yml`
(repo) và `~/.omp/agent/config.yml` (máy). Cần restart omp để có hiệu lực.

Hai lỗi phụ phát hiện khi kiểm chứng, cùng nằm trong commit đó:

- `modelRoles.task` / `.smol` trỏ `omniroute/qwen-cld/deepseek-v4.1-flash-1017`,
  model không còn trong registry → log kêu `Fallback chain for role 'judge'
  does not resolve to a compatible model`. Đổi sang
  `commandcode/deepseek/deepseek-v4.1-flash-fast` (đã thử `omp -p` sống).
- `judgmentProvider: llm`: judge mặc định gọi `openrouter/typesafe/jev-1.14`,
  key openrouter trên máy trả **401 User not found**, nên mọi judge
  (unexpected-stop, ttsr, auto-thinking) đều fail. `omp -p` sau khi sửa:
  không còn dòng `judgment candidate failed`.

Nếu vẫn đứt: kiểm tra `features.unexpectedStopDetection` còn `smart` không, và
xem log có dòng `"message":"agent_end maintenance routing"` với
`"route":"unexpected-stop-handled"` hay không.

**Đã chứng minh end-to-end (2026-12-07, sau khi sửa):** chạy
`omp -p --system-prompt "…reply with ONE sentence announcing what you are about
to do, then stop"` trong `/tmp/udtest` → model chỉ nói một câu dẫn, rồi log ghi
`agent.continue scheduled {"source":"unexpected-stop-retry"}` và
`"route":"unexpected-stop-handled"`; lượt tự chạy tiếp và hoàn thành file.
Trước khi sửa, cùng tình huống này kết thúc bằng `route: bottom-checkCompaction`
và đứng im.

**Còn phải làm:** phiên omp đang chạy (pid 49996, do omp-web 8787 giữ) vẫn nạp
config cũ trong RAM; chỉ sau khi restart omp-web thì `smart` mới áp cho phiên đó.

## Sự cố 2026-12-08 (c): dừng đột ngột KHÔNG phải chuyện của web

Người dùng: "web detect kết thúc dựa vào text của response hay sao?". Không.
Việc "lượt đã xong chưa" do **omp** (engine) quyết định; omp-web chỉ stream lại.

Hai lớp, nguyên nhân khác nhau, cả hai đều đã đo:

**Lớp 1 — model dừng sau một câu dẫn.** `stopReason: stop`, content chỉ có text,
không toolCall. Xảy ra 61 lần trên toàn bộ session trên máy này. `smart`
(classifier) đã bắt được 22/61 = 36%. Đây là lý do "fix mãi vẫn bị": judge không
sai hoàn toàn, nó chỉ **bỏ sót** những câu ngắn kiểu "Xong. Verify:" (13 ký tự,
output 7 token) — classifier coi đó là "đã xong việc".

Đo lại 61 lượt đó: 22 `true`, 39 `false`. Trong 39 `false` có 6 lượt là
"announce rồi stop" thật (kết thúc bằng "… nói, tôi viết script.",
"… nói là làm.", "Sửa camera rồi chụp."). Các `false` còn lại là kết thúc thật
(đã bỏ qua / rủi ro / skipped) — đúng.

**Lớp 2 — vòng chờ async.** Phiên Discord (01a25377) dừng ở 09:09 vì
`wait` trên job nền; log có `Async job completion delivery superseded:
Yield queue entry became stale: async-result` (14:28). Đây là đường khác, không
phải text-stop.

### Đã sửa (cả hai lớp)

- `features.unexpectedStopDetection: smart` + `judgment.attemptTimeoutMs: 5000`
  (mục trên) — bắt lớp 1 khi judge quyết đúng.
- **TTSR rule `no-announce-stop`** (`rules/no-announce-stop.md` trong repo,
  `install.sh` cài vào `$AGENT_DIR/rules/`) — regex thuần, **không gọi model**,
  khớp giữa stream và `agent.continue scheduled source=ttsr-interrupt`.
  Đo: `omp ttsr test` HIT "Xong. Verify:", "Now I will add the i18n keys:",
  "Let me run the tests next."; miss đúng các câu kết thúc thật
  ("The fix is done and tests pass."). Chạy thật:
  `16:11:24 TTSR condition matched {"source":"text"}` →
  `agent.continue scheduled {"source":"ttsr-interrupt"}` → request kế tiếp chạy
  ngay 16:11:24, phiên sống tiếp đến 16:14:31 (hết timeout của lệnh test) —
  tức interrupt không làm đứt lượt, chỉ nối thêm lượt.
  Rule format: `condition:` phải là **một dòng** (block `condition:` với list
  bị từ chối: "has no usable TTSR condition").

Còn hở: câu announce không khớp regex (kiểu "Sửa camera rồi chụp.") vẫn lọt —
regex chỉ phủ được mẫu đã thấy. Muốn phủ rộng thì phải thêm mẫu, không phải
thêm model.

## Bản đồ cơ chế có thể kết thúc lượt (đo trên omp 19.4.9)

Đọc `agent_end maintenance routing` trong log = chỗ duy nhất engine quyết định lượt
xong. Các route thật, kèm điều kiện trong binary:

| route / source | điều kiện | có cứu được "announce rồi dừng"? |
|---|---|---|
| `unexpected-stop-handled` | `smart` + judge trả `true`, tối đa **3 lần/lượt** (`var fe = 3`) | có, nhưng judge bỏ sót câu ngắn (đo: 22/61) |
| `ttsr-interrupt` | regex rule khớp stream, **không gọi model** | có, tất định |
| `empty-stop-handled` | lượt rỗng (không text, không toolCall), tối đa **3 lần** (`var ee = 3`) | không (đây là lượt rỗng) |
| `malformed-function-call-handled` | lỗi `MalformedFunctionCall` | không |
| `committed-text-stream-stall-continued` | stream đứt sau khi đã có text | không |
| `bottom-checkCompaction` | không route nào ở trên khớp → **kết thúc lượt** | — |

Ngoài phần text, các đường làm lượt đứng hẳn:
- `reason: sigterm` — child bị kill. Đo 12-08: **9 lần**, đều do restart/thay binary,
  1 lần có `pendingToolCalls: 1`. omp-web chỉ kill theo `abandoned()` (60s rảnh,
  12h khi `turn_open`), nên đây không phải nguồn tự phát.
- `Async job completion delivery superseded … Yield queue entry became stale`
  (`session/yield-queue.ts`, `isStale: K => K.epoch !== this.#Pt || isDeliverySuppressed`)
  — kết quả job nền bị bỏ khi epoch đổi (model/mode/compaction). Không phải lỗi,
  nhưng với mission dài thì đó là một lần "mất" thông báo hoàn tất.
- `goal.continuationModes` mặc định `["interactive"]` — **omp-web chạy `--mode rpc`**,
  nên goal mode KHÔNG auto-continue trong chat web (code: `includes(Dbn)` với
  `Dbn = "rpc"`). Đây là lý do một số phiên dừng mà không có route nào trong bảng.
- `AgentStorage schema version mismatch current:6 expected:8` — xảy ra đúng lúc
  binary tự nâng 19.4.4 → 19.4.9 (16:19). Tự khỏi sau khi DB migrate.

### Kết luận cho "fix mãi vẫn bị"

Không có một cơ chế duy nhất. Đo trên log 12-08: 58 `entered`, 43
`bottom-checkCompaction`, 4 `unexpected-stop-handled`, 1 `ttsr-interrupt`.
`bottom-checkCompaction` là "không ai cứu" — và đó là đa số.

#### TTSR regex: đã thử, đã bỏ (2026-12-08)

Rule `no-announce-stop` bắt 1/11 lượt dừng thật của chính phiên này, và bắt nhầm
1 ca hoàn thành thật. Hai lý do, đều đo được:

- TTSR chỉ thấy **stream**, nên câu dẫn ở **dòng cuối của message nhiều đoạn**
  phải khớp bằng `(?m)`; đo được biểu thức `^...$` + `\s*` sau `^` không khớp
  trên bản 19.4.9.
- Nó interrupt **giữa câu**: đo được `excerpt: "I'll start"` → lượt đầu
  `stopReason: aborted`, rồi model chạy lại. Không mất việc nhưng tốn 1 request,
  và với câu dài thì cắt mất phần sau.
- Frontmatter `(?i)` ở đầu `condition` làm rule bị **từ chối** ("has no usable
  TTSR condition"); flag phải đặt trong nhóm.

#### Hook `agent_end` của extension: cách đúng (đã cài)

`extensions/announce-continue.ts` → `$AGENT_DIR/extensions/`, cài bằng `install.sh`.
Không gọi model, không cắt giữa stream: đọc **message đã xong** rồi `steer`.

API thật (không có trong docs, tìm trong binary qua `initialize({sendMessage})`):

```ts
pi.on("agent_end", async (event) => { /* event.messages */ })
await pi.sendMessage({ customType, display: false, content: [{type:"text", text}] },
                     { deliverAs: "steer", triggerTurn: true })
```

`ctx` trong handler chỉ có `{ui}` — gửi message phải qua `pi.sendMessage`.
`event` chỉ có `{type, messages}`; `stopReason` nằm trên message cuối.

Điều kiện "announce": dòng cuối kết thúc bằng `:` (hoặc `：`), hoặc kết bằng
`I'll/I will/Let me/Giờ … .` với không có việc gì sau đó. Bỏ qua message kết thúc
bằng code fence. Tối đa 2 lần nối; một lượt kết thúc thật reset bộ đếm.

Hai lỗi tự gây ra, đã sửa và đã kiểm lại:

- `ttsr.repeatMode` mặc định `once` — rule cũ chỉ cứu 1 lần/phiên. Không còn áp
  dụng (đã bỏ TTSR), nhưng đây là bẫy khi viết rule khác.
- Regex `ASKS` bị ghi thành **backspace 0x08** thay vì `\b` (escape qua Python),
  nên guard "hỏi phép" không bao giờ khớp: `"…say the word and I'll commit."` bị
  coi là announce → extension tự đi commit. Đã sửa; kiểm `raw.count(b"\x08")==0`.

Kiểm chứng cuối (sau lần sửa cuối):

```
raw bytes 0x08 trong file đã cài: 0
unit 9/9 PASS (gồm "say the word…" → false, "Want me to run it?" → false)
11 lượt dừng thật của phiên này: 4 CONTINUE / 7 leave
  CONTINUE = 08,09,10,11 (announce thật)
  leave    = 01,02,03,04,05,06,07 (đã xong, hoặc hỏi phép)
E2E rpc (đúng mode omp-web dùng, KHÔNG truyền --extension):
  model requests = 2, /tmp/e3/b.txt = "ok"   → lượt được nối và làm xong việc
```

## Sự cố 2026-12-09: xong việc nhưng vẫn "working / replying"

Nguyên nhân: kể từ khi extension `announce-continue` steer lượt, engine chạy một
lượt **nối tiếp sau** `prompt_result`, và `prompt_result` đi kèm
`sessionSettled:false`. Engine chỉ báo rảnh bằng event `session_settled`.
omp-web không xử lý `session_settled`, còn client lấy `prompt_result` làm mốc
kết thúc → tab kẹt "replying" sau khi việc đã xong.

Đo được (`--mode rpc`, có extension):
```
agent_start → turn_end → agent_end → agent_start(steer)
→ prompt_result {settled:false} → turn_end … → agent_end → session_settled
```

Đã sửa (`4addf94`):
- `web/app.js`: bỏ qua `prompt_result` khi `sessionSettled === false`; kết thúc
  lượt ở `session_settled`.
- `src/main.rs`: cùng quy tắc cho `session.busy` / `turn_open` — nếu không,
  reaper giữ child đã xong tới 12h.
- Hồi quy: `fake-omp.js` thêm lệnh `/steer` phát đúng chuỗi thật; `e2e.js` kiểm
  "still replying" lúc 200ms (prompt_result đến ở 120ms → không có fix thì fail)
  và "idle sau settle".

Kiểm chứng: `node tests/unit.js` all pass; `./tests/run.sh` all live checks pass;
`node tests/e2e.js` → 2 check mới pass, `all e2e passed`.

## Sự cố 2026-12-09 (2): plan đứng ở bước 1

Triệu chứng: plan card hiện bước 1 `in_progress` suốt lượt dù agent đã sang bước khác.

Đo trên session `ORIGIN` (`/tmp/ord`): cả phiên chỉ có **1** lệnh `todo` (`op:init`),
không có `start`/`done`. `get_state.todoPhases` vì thế không đổi, và plan card chỉ
vẽ đúng dữ liệu đó.

Kết luận: UI không sai — đã chứng minh bằng `fake-omp` `/plan` (planStep đổi giữa
các lần `get_state`, card tô `done`/`active` tại chỗ, vẫn 1 card). Nguyên nhân là
agent không báo tiến độ.

Đã làm:
- `config/AGENTS.md` + `~/.omp/agent/AGENTS.md`: mục "Giữ plan (`todo`) luôn khớp
  tiến độ" — bắt buộc `todo start` trước mỗi bước và `todo done` sau khi xong.
- e2e: thêm `/plan` (card tiến bộ tại chỗ) và scope 2 check rail vào session của
  test (store sessions là toàn cục; chat user đang chạy ở cửa sổ khác vẫn hiện
  "running" một cách hợp lệ).
- fake-omp: `todoPhases` phải là property thường — đổi thành getter làm
  `answerPrompt()` gán vào nó ném lỗi và lượt giả không bao giờ kết thúc.

## Sự cố 2026-12-09 (3): bấm thẻ activity sau F5 không xổ ra

Triệu chứng: sau reload, bấm header thẻ "Đang làm việc / Worked" lúc được lúc không.

Nguyên nhân: header tự đóng/mở có animation 200ms. Handler cũ tính
`open = !box.open` — đọc DOM **trong lúc đang đóng**, DOM vẫn `open=true`, nên
một cú bấm thứ hai bị hiểu là "đóng lần nữa" và `setDetailsOpen` early-return theo
`_wantOpen` → cú bấm mất. Đo bằng Playwright: click lúc 0ms rồi 40ms → thẻ đóng
hẳn; trước khi sửa `_wantOpen` không đổi.

Đã sửa:
- handler đọc ý định người dùng `box._wantOpen ?? box.open` thay vì DOM.
- `updatePending` khi tự mở thẻ live đặt luôn `box._wantOpen = true`, nếu không
  thẻ tự mở sẽ không tắt được bằng click.
- e2e: "a replayed card opens when its header is clicked" và "a click during the
  fold animation still re-opens the card" (click 40ms sau khi đóng).

Kiểm chứng: `node tests/e2e.js` → all e2e passed; `node tests/unit.js` pass; chạy
thật với engine (model free) xác nhận thẻ live tự mở vẫn đóng/mở đúng.

## Sự cố 2026-12-09 (4): plan của lượt trước "ăn" lượt sau, và reload khác live

Nguyên nhân: `turnPlan` không được reset ở đầu lượt mới, nên event `session` (mang
`todoPhases`) của lượt sau repaint đúng thẻ plan của lượt trước — plan lượt 1 nằm
dưới prompt lượt 1 nhưng nội dung lại là của lượt 2.

Đồng thời plan không có row trong history, nên sau reload nó chỉ được dựng lại ở
một vị trí khác (dưới prompt cuối) → live khác reload.

Đã sửa (một thẻ plan duy nhất = trạng thái hiện tại):
- `showPlan(phases)`: dùng/tạo đúng một msg `plan`, chuyển nó vào ngay sau prompt
  mới nhất (cả `msgs` lẫn DOM), không tạo bản mới mỗi lượt.
- `resetTurnCards()` reset `turnPlan` ở đầu lượt.
- `case 'history'`: nếu `this.todo` đã về trước history (get_state nhanh hơn), vẽ
  plan ngay sau khi history render → reload = live.
- e2e: "a new turn takes the plan card over instead of repainting the old one" và
  "a reload puts the plan card in the same place" (so khớp vị trí + text).
- fake-omp: persist `planStep` qua file `.plan` để process resume trả cùng plan;
  và chuyển khối `planStep` lên trước `const state` — đặt sau làm resume ném
  `ReferenceError: Cannot access 'planStep' before initialization` (TDZ), khiến
  child chết sau reload và composer khoá.

## Sự cố 2026-12-09 (5): sau F5 thanh "Đang làm việc" xổ ra rỗng

Triệu chứng: chat đang chạy, F5 rồi bấm thanh working — không thấy dòng công việc nào.

Nguyên nhân: `appendMsgEl` coi `plan` là "lượt đã kết thúc" và đặt
`tab._activityBox = null`. `showPlan` chèn plan qua đúng hàm đó, nên sau khi
history render (hoặc khi plan tới giữa lượt), `updatePending` tạo một thẻ activity
MỚI RỖNG ở cuối; đồng hồ "Đang làm việc" nằm trên thẻ rỗng đó, còn các dòng
thinking/tool nằm ở thẻ phía trên. Bấm thẻ cuối ⇒ xổ ra không có gì.

Đã sửa (1 dòng + giữ tham chiếu):
- `showPlan`: giữ `tab._activityBox` trước `appendMsgEl(plan)` rồi trả lại sau.
- fake-omp `/planturn`: lượt đang chạy có row + plan, kết thúc sau 8s.
- e2e "the live clock stays on the card that holds the rows": reload giữa lượt,
  thẻ cuối (mang đồng hồ) phải có row. Đã chứng minh check này FAIL khi bỏ fix.

## Sự cố 2026-12-09 (6): báo có bản update nhưng bấm không thấy gì

Badge là đúng: stamp `~/.omp/agent/.omp-custom.json` = 0.2.12, VERSION trên main
= 0.2.14. Nhưng phản hồi trong UI kém:

- `update_run` trả cả stdout khi stderr rỗng → toast bị nhồi 400 ký tự log
  "installed: …" (install.sh in hàng trăm dòng) → không đọc được kết quả.
- Sau khi update xong web không kiểm tra lại → badge "có bản mới" vẫn nằm đó.
- Update custom mất ~40–90s mà chỉ có toast biến mất sau vài giây → như không phản ứng.

Đã sửa:
- `src/main.rs`: `detail` chỉ lấy stderr (cảnh báo/từ chối), bỏ stdout.
- `web/app.js`: sau `update_result` ok → gửi `update_check` sau 500ms (badge + modal
  phản ánh đúng); badge hiện "Đang cập nhật…" và giữ hiển thị suốt thời gian chạy
  (`S.updating`), xoá khi có kết quả.

Kiểm chứng (server riêng, stamp hạ về 0.2.13):
```
BADGE-before  {"hidden":false,"text":"v0.2.14"}
MODAL         3 dòng: omp-custom 0.2.13 → 0.2.14 | Web UI | engine 19.4.9
BADGE-during  {"hidden":false,"text":"Đang cập nhật…"}
BADGE-after   {"hidden":true}
GHOST2        "Đã cập nhật — khởi động lại omp để dùng bản mới"
stamp         0.2.14
```

## Sự cố 2026-12-09 (7): plan của lượt trước dính sang lượt sau

Nguyên tắc: mỗi lượt nhắn có plan riêng; plan đã xong **ở lại** lượt đó, plan
chưa xong mới được lượt sau tiếp quản. Trước đó web gộp tất cả vào một thẻ và
chuyển nó xuống prompt mới → lượt cũ trông như bị lượt mới sửa.

Đã làm:
- `history_messages` + `todo_phases` + `plans_per_turn` (Rust): dựng lại plan của
  từng lượt từ chính các toolResult của `todo` trong file session; mỗi lượt giữ
  snapshot cuối, đặt ngay dưới prompt của lượt. Lượt không gọi `todo` chỉ được
  thừa kế plan khi plan trước còn task chưa xong. Nhờ vậy reload = live.
- Web: `showPlan` tạo/cập nhật thẻ của **lượt hiện tại**, không còn di chuyển thẻ
  cũ; `resetTurnCards` ghi nhớ plan chưa xong để lượt mới vẽ tiếp; thẻ plan mở
  đồng nhất khi replay lẫn live.
- e2e: "each turn keeps its own plan card", "an unfinished plan continues into
  the next turn", "a reload keeps the carried plan in the same turn", "a reload
  rebuilds one plan card per turn in the same place".
- Rust test `history_keeps_one_plan_per_turn` (2 snapshot trong 1 lượt chỉ giữ
  cái cuối; lượt 2 có thẻ riêng).

## 2026-12-12: engine lên 19.5.1

`omp update` 19.4.10 → 19.5.1 (sha256 verify). Kiểm tra lại hợp đồng với omp-web
(không đổi): `ready` vẫn protocol 1/[1,2]; `get_state` đủ `model`,
`contextUsage{tokens,contextWindow,percent}`, `todoPhases`, `isSettled`,
`hasPendingAsyncWork`; một lượt thật (model free) vẫn phát
`prompt_result{sessionSettled:true}` rồi `session_settled` — đúng hai tín hiệu
omp-web dựa vào. Phiên rpc đang chạy vẫn sống sau update.
`./tests/run.sh` xanh toàn bộ.

## 2026-12-10: engine lên 19.4.10

`omp update` 19.4.9 → 19.4.10 (patch 45MB, sha256 verify). Kiểm tra tương thích
omp-web: handshake `ready` vẫn `protocolVersion 1, supported [1,2]`; `get_state`
giữ nguyên `model`/`contextUsage`/`todoPhases` và **thêm** `isSettled`,
`hasPendingAsyncWork`, `isCompacting`. Chưa cần dùng, nhưng `isSettled` là cách
gọn hơn để biết lượt đã xong thay vì ghép `sessionSettled` + `session_settled`.

Phiên `omp --mode rpc` đang chạy vẫn sống sau update (process giữ binary cũ tới
lần restart kế tiếp).

## Sự cố 2026-12-11: gửi xong, bấm thanh "working" không xổ ra nội dung

Đo bằng Playwright với engine thật: ngay sau khi gửi, thẻ "Đang làm việc" đã tồn
tại nhưng **body rỗng** (chưa có row nào), vài giây đầu chỉ có đồng hồ. Bấm vào thẻ
rỗng chỉ mở/đóng hộp trống; nội dung thinking chỉ hiện khi row đầu tiên tới, nên
người dùng đọc là "bấm không mở, đợi tới lúc chạy tool mới mở".

Ba lỗi nhỏ cộng lại:
- bấm vào thẻ rỗng vẫn toggle `details` → hộp trống mở/đóng, trông như nút chết;
- `_wantOpen` có thể lệch DOM (một chỗ ghi thẳng `box.open`), khi lệch thì
  `setDetailsOpen` early-return và **mọi cú bấm sau bị nuốt**;
- timer đóng/mở không reset id, nên không phân biệt được "đang animation" với
  "đã settle"; một lượt nối tiếp (steer) không có nhịp idle nên thẻ lượt trước
  còn treo header "Đang làm việc" và vẫn mở.

Đã sửa (`web/app.js`):
- click vào thẻ chưa có row → no-op;
- khi không có animation, `_wantOpen` đồng bộ lại từ DOM (hết trạng thái chết);
- timer set `_openTimer = 0` khi chạy xong; `updatePending` huỷ timer đóng trước
  khi mở lại thẻ live và stick đáy;
- `resetTurnCards` gọi `foldTurn` để chốt thẻ của lượt trước (kể cả khi lượt đó
  kết thúc trong lúc tab vẫn busy vì steer).

e2e: `/gap` (mô phỏng độ trễ model) — "the working card is on screen before the
first row", "clicking an empty working card does not hide the live turn",
"the first row opens the working card". Kiểm thật với engine: bấm lúc thẻ rỗng
là no-op, nội dung hiện ngay khi thinking bắt đầu, đóng/mở bình thường sau đó.

## Sự cố 2026-12-11 (2): rail chậm có tên, rename sớm không ăn, menu không tắt

- Chat mới chỉ hiện "New chat" cho tới khi omp ghi file và scan đọc lại. Nguyên
  nhân: bridge gửi `title: "New chat"` cho session chưa có tên, client lưu nguyên
  chuỗi đó nên bước đặt tên theo prompt bị chặn. Sửa: coi `New chat`/`Untitled`
  của bridge là rỗng; `titleFromPrompt()` đặt tên từ prompt ở cả đường live lẫn
  history; rail ưu tiên tiêu đề của tab đang mở.
- Rename ngay sau khi gửi: chat chưa có `path` nên lệnh `rename` bị server bỏ.
  Sửa: lưu `tab.pendingTitle`, gửi `rename` ngay khi `session` báo path; tiêu đề
  người dùng đặt được khoá (`_titleLock`) để scan không ghi đè.
- Menu phiên: nhánh menu đã gọi `closeMenu()` trước action và `openModal` cũng
  gọi `closeMenu()`/`closePopover()`; e2e xác nhận menu = 0 khi modal mở.

e2e mới: "a new chat is listed at once under its prompt", "the session menu closes
for the rename dialog", "a chat can be renamed before its file exists".

## Sự cố 2026-12-12: âm thanh/thông báo kêu cả khi đang xem lượt

`playDoneSound()` được gọi vô điều kiện ở `prompt_result`/`session_settled`, nên
tiếng kêu cả khi người dùng đang nhìn đúng chat đó. Và điều kiện thông báo chỉ xét
`document.hidden`, bỏ sót trường hợp đang ở app khác (tab vẫn "visible" nhưng không
có focus).

Luật (chốt 2026-12-12): **tiếng luôn kêu** khi lượt xong, mọi trường hợp — nó là
tín hiệu hoàn thành, không phải "bạn đã bỏ lỡ". Chỉ banner/unread phụ thuộc focus.

- tab hiện tại + đúng chat + `!hidden` + `hasFocus()` → không banner, không unread
  (vẫn có tiếng);
- đúng chat đó nhưng tab bị ẩn / mất focus (sang app khác) → banner + unread;
- tab khác / chat khác → như bảng dưới;
- trang đang xem nhưng ở chat khác → ghost «… replied» + unread (không banner OS);
- tab khác / app khác (`hidden` hoặc mất focus) → Notification + unread.

e2e: "a watched turn chimes but raises no banner" và "a turn finishing off-screen
rings and raises a banner" (page riêng để tab nền không lẫn vào bộ đếm). Trường
hợp "đang mở đúng chat đó nhưng ở app khác" chính là test thứ hai: chat active của
page vẫn nhận banner vì mất focus.

## 2026-12-12: mỗi đoạn chat một đường link riêng

URL giữ nguyên query `?token=…`; phần `#chat=<encodeURIComponent(path)>` là của
từng chat. Hash không gửi lên server nên không cần sửa Rust.

- `syncHash()` (gọi từ createTab/activateTab/closeTab/openSession và khi `session`
  báo path) cập nhật bằng `history.replaceState` — chuyển chat không nhồi lịch sử
  back, và mỗi link là một bookmark mở đúng chat.
- Boot: nếu hash có `chat=` thì chat đó được mở **cuối** (thành tab hiện tại),
  các tab đang chạy nền vẫn được khôi phục.
- `hashchange`: dán link/đổi hash sẽ mở chat tương ứng.
- Chat mới: omp báo `sessionFile` ngay nên chat trống cũng có link riêng, khác
  link trước đó.

e2e: "a chat is linked in the url", "a reload opens the chat named in the link",
"a new chat gets its own link", "a pasted link opens that chat".

Lưu ý: link chứa cả token trong query, dán cho người khác là chia sẻ luôn quyền
truy cập server local đó.

## 2026-12-13: chạm vào chat là đã đọc

Trước: `unread` chỉ được xoá khi `activateTab` (bấm row trong rail) hoặc khi
`visibilitychange` về visible. Trường hợp sang app khác (tab vẫn visible, mất
focus) không phát `visibilitychange`, nên tiêu đề "(1) …" cứ nằm đó tới khi
người dùng bấm qua chat khác rồi quay lại.

Sửa: `markActiveRead()` gọi từ `pointerdown` (bất kỳ cú bấm trong app),
`window.focus`, `input.focus`, và `visibilitychange`. Bấm vào composer/khung chat
là đủ.

e2e: "an off-screen finish marks the chat unread" và "touching the chat clears
its unread mark".

## 2026-12-14: panel workspace (Session / Files / Diffs)

Lấy ý tưởng từ t3code nhưng giữ chất omp-web. Server (Rust) thêm lệnh WS `panel`
chỉ đọc, không đi qua RPC của agent:
- `files`: `git ls-files -co --exclude-standard -z` (fallback walk, cap 3000 file /
  400 thư mục, bỏ `.git/node_modules/target/...`);
- `file`: đọc text ≤ 2 MB, cắt 256 KB, từ chối binary, canonicalize + `starts_with`
  để không thoát khỏi project;
- `diff`: `git status --porcelain` + `git diff HEAD --stat` + patch (cap 512 KB).

Client: rail phải thành 3 tab (Session/Files/Diffs, nhớ lựa chọn trong prefs);
Files có preview file, Diffs tô màu +/-/@@. Refresh khi đổi tab/nút refresh.

Test: rust `panel_reads_the_working_folder` (files, đọc file, chặn `../`, diff);
e2e "the files tab lists the workspace", "the diff tab reports the folder state".

## 2026-12-14 (2): command palette (⌘K)

Lấy từ t3code: một ô lệnh gõ là ra. `⌘K`/`Ctrl+K` mở/đóng; mũi tên di chuyển,
Enter chạy, Esc đóng, click nền đóng. Nội dung: New chat, Settings, Shortcuts,
Choose folder, Refresh, tab Files/Diffs, ẩn/hiện sidebar/panel, và 40 session gần
nhất (lọc theo `match` tiếng Anh nên gõ "files" vẫn khớp khi UI đang tiếng Việt).

e2e: "the command palette opens", "a palette command runs and closes it".

## 2026-12-14 (3): da giao dien theo t3code

Thay class/ID giu nguyen (e2e phu thuoc), chi doi skin:
- Token: nen den tuyet doi (`#000`), surface `#0a0a0a`, vien `white/8%`, text
  `#f4f4f5`, dim `#8b8b93`, accent indigo `#6366f1`, radius 8px. Ban sang:
  `zinc-25` + card trang + vien `#e4e4e7` (t3code dung zinc-25/zinc-900).
- Typography: bo Be Vietnam Pro/Sono, dung system stack
  (`-apple-system …`) + `ui-monospace`; co chu 14, line-height 1.65.
- Topbar 48px nen dac (khong con chu xuyen qua), rail 264px, panel 300px,
  transcript 820px.
- Composer: card 12px, shadow mem, focus ring indigo; send indigo.
- Nut moi/chat row: bo tim, dung surface trung tinh; rail row radius 6.
- Palette/overlay/menu dung cung token.

Kiem: screenshot Playwright (dark/light/palette) + `node tests/e2e.js` xanh.

## 2026-12-14 (5): OMP_SESSIONS_DIR cho server phụ

`sessions_root()` đọc `OMP_SESSIONS_DIR` nếu có. Nhờ vậy có thể dựng server
preview với store riêng (an toàn, không đụng phiên thật) và e2e cô lập hơn.
Preview: `OMP_SESSIONS_DIR=/tmp/omp-web-preview OMP_WEB_TOKEN=preview omp-web
--port 8792` → http://127.0.0.1:8792/?token=preview

## 2026-12-14 (4): Settings → Integrations (MCP + Skills)

Lệnh WS `settings` (chỉ đọc), thư mục agent lấy từ `OMP_AGENT_DIR` hoặc
`~/.omp/agent`:
- `mcp`: đọc `mcp.json`, trả name/type/command/args/url/env count/disabled;
- `skills`: quét `skills/*/SKILL.md`, parse front matter `name`/`description`.

UI: tab **Integrations** trong Settings, hiển thị danh sách + đường dẫn file cấu
hình. Chỉ xem (chưa ghi) để không làm hỏng config của engine.

Test: rust `settings_lists_mcp_and_skills` (dùng `OMP_AGENT_DIR` tạm);
e2e "settings lists MCP servers and skills" (fixture mcp.json + skill demo).

## 2026-12-14 (6): upload file + chat surface

- Kéo-thả file ở **bất kỳ đâu** trong trang: overlay toàn màn hình (`dragenter`
  đếm depth, `drop` nhận cả folder → gợi ý dùng Attach by path). Bỏ listener chỉ
  ở composer để không nhận 2 lần.
- Dán file ảnh ở bất kỳ đâu (window paste), không cần focus composer.
- Thumbnail ảnh 44px trong composer, 38px trong bubble; click → **lightbox**
  (Esc/click nền đóng).
- Markdown + primary button về đúng palette trung tính (bỏ gradient tím,
  `pre` dùng `--bg2`, `code` dùng `--bg3`).

e2e: "dragging files shows the drop overlay", "a dropped file becomes an
attachment", "an image attachment opens a preview", "the image preview closes on
Escape".

## 2026-12-14 (7): composer + rail theo t3code

Composer:
- **ArrowUp** khi ô soạn trống = lịch sử prompt của chính chat đó (đi ngược).
- Nút **Quote** trên message assistant chèn blockquote (6 dòng đầu) vào composer.
- Gõ **@** mở picker file của thư mục làm việc (dùng lại `panel files`), lọc theo
  query, Enter/Tab chèn `@path `, Esc đóng. Cache `S.files` theo cwd.

Rail:
- **Pin/Unpin** (prefs.pinned) — ghim nổi lên đầu, có mark `pin-mark`.
- **Snooze 1 hour / Unsnooze** (prefs.snoozed) — ẩn vào nhóm `Snoozed · N`;
  bấm toggle để xem lại; hết hạn tự trở lại.
- Menu phiên thêm hai mục trên; i18n vi.

e2e: "ArrowUp recalls the last prompt", "the quote action inserts a blockquote",
"@ opens the file picker", "a pinned chat moves to the top", "snoozing a chat
parks it in its own group", "opening the snoozed group shows the chat again".

## 2026-12-14 (8): diff review theo file + Settings/Models

- Diffs tách theo từng file (`diff --git` → `<details>` với tên + `+N −M`, hunk
  trong `<pre>` riêng, cap 600 dòng/file) — đọc dễ hơn một khối patch dài.
- Settings thêm tab **Models**: gom model theo provider (id trước `/` hoặc
  `provider`), đếm số model, nút "Reload models". Dùng lại lệnh `models` của
  model picker.
- e2e: fixture là một **git project thật** (`a.txt` sửa) + `OMP_FAKE_CWD` để fake
  báo đúng cwd; nhờ đó kiểm được "the diff is split per file" và Files tab thật.

## 2026-12-14 (9): animation + approval keys

- Message mới (do addMsg, không phải replay) trượt nhẹ vào (`msg-in .18s`);
  history reload không animate.
- Attachment đang upload có sheen chạy ngang.
- Dialog duyệt lệnh: **1..9** chọn option, **Esc** cancel; số hiện bằng CSS
  `attr(data-key)` nên text nút giữ nguyên "Approve"/"Deny" (không phá e2e cũ).

e2e: các check approval cũ xanh lại sau khi đổi badge sang CSS.

## 2026-12-14 (10): mọi thứ không phải prose đều là surface copy được

Trong message assistant (`decorate`):
- **Table** → card `.md-card` có header "Table" + nút Copy (copy dạng `a | b`).
- **Code fence** → `.code-wrap` có header: tên ngôn ngữ (`language-*`) + Copy;
  nút nằm trong header nên không trôi khi `pre` cuộn ngang.
- **Inline code** → chip nền `--bg3`, click copy, flash xanh khi xong.
- **Đường dẫn trong prose** → `.path-chip` (nền `--bg3`, click copy). Regex chỉ
  nhận dạng chắc chắn: bắt đầu `~`/`/`/`./`, hoặc `a/b.ext`, hoặc `a/b/c`;
  bỏ dấu câu cuối; không đụng URL/`a`/`code`.
- **Link** → giữ là link, xanh (`--info`), underline, `target=_blank rel=noopener`;
  không bao giờ bị chip.
- **Tool row** có nút copy output (hiện khi hover).

Giới hạn đã biết: tên thư mục trần (`src`) không tự nhận trong prose (quá nhiều
false positive); nếu model viết trong backtick thì thành chip.

e2e: "tables, code and paths are copyable surfaces", "links stay links and open a
new tab", "a path chip copies on click", "the code copy button sits in the block
header"; fake `/rich` sinh bảng + code + path + link.

## 2026-12-14 (11): chữ rõ hơn + "rồng lượn" khi đang trả lời

- Độ tương phản: `--dim` #8b8b93 → #a2a2ab, `--muted` → #b8b8c0 (light:
  #4b4b55 / #3a3a42); `.md`/`.msg .body` dùng `--text`, list/td `--text2`.
- Bỏ vòng conic-gradient xoay quanh composer (nhìn như khung chữ nhật bị đứt ở
  góc). Thay bằng SVG sóng nằm ở cạnh trên composer: một nét nền liên tục mờ +
  một "đầu rồng" sáng chạy dọc theo cùng path (`stroke-dasharray: 64 236`,
  `stroke-dashoffset` chạy), gradient 5 màu, bob nhẹ; chỉ hiện khi `.busy`.
  `width:100%` + `preserveAspectRatio=none` để sóng phủ hết chiều ngang.
- e2e: chọn cổng bằng `net.listen(0)` thay vì random 8790–8849 (đã đụng cổng
  của editor helper trên máy, làm server test không boot).

## Quy tắc model (2026-12-07) — đã áp và đã cài

Người dùng yêu cầu: không tự gọi model tốn tiền để test.

- `config/AGENTS.md` (mới) = quy tắc model toàn máy, `install.sh` cài vào
  `$AGENT_DIR/AGENTS.md` bằng `install_file` (tự backup bản cũ). Thứ tự: fake/stub →
  model free (`commandcode/recursive/flint-v1.1:free`) → đúng model mặc định; cấm
  pro/claude/ultrafast cho test.
- `features.unexpectedStopDetection` **giữ `smart`** (đảo quyết định 2026-12-08).
  Lý do đảo: đọc code trong binary (`session/unexpected-stop-classifier`, hàm
  `#ue`) thấy `mechanical` `return false` **ngay** khi lượt có chữ — nó chỉ cứu
  lượt rỗng. Ngày 12-08 phiên 01a25185 có 10 lượt text-only-stop, tất cả đi
  `route: bottom-checkCompaction` rồi hết; 4 lượt "tiếp tục" của người dùng
  (04:29, 04:30, 04:32, 04:42) là để nối lại sau đúng kiểu dừng đó.
  `smart` chỉ gọi judge **một lần/lượt dừng-có-chữ**, chạy `@smol`
  (`flash-fast`) vì `@tiny` chưa cài local model; đo $0.0004–0.001 và 1.6s.
  `judgment.attemptTimeoutMs: 3000 → 5000`: 3s làm judge chậm bị abort
  ("classification failed" = im lặng, vẫn dừng).
  Chứng minh: replay 10 lượt dừng thật của phiên đó qua judge → 4 lượt `true`
  (đúng 4 lượt cần cứu), 6 lượt còn lại `false` (đã xong việc thật).
- `retry.fallbackOn: any → usage-limit`. `any` cho phép retry đổi model sau **bất kỳ**
  lỗi provider (im lặng đổi model); `usage-limit` chỉ đổi khi provider báo hết hạn mức.

Kiểm chứng bằng số, không đoán:

```sh
sqlite3 ~/.omp/stats.db "select substr(datetime(timestamp/1000,'unixepoch','localtime'),1,10) d,
  model, agent_type, purpose, count(*) from messages group by d,model,agent_type,purpose order by d desc"
```

Ngày 2026-12-07 chỉ có `deepseek-v4.1-flash` (410) và `flash-fast` (21, unexpected-stop);
không có pro/claude. 336 request `qwen-cld/deepseek-v4-pro` là ngày 2026-12-02, vai
`advisor` — advisor nay đã tắt (`advisor.enabled: false`, `tier.advisor: none`).

## Reload phải giống hệt màn hình đang xem (2026-12-07) — đã sửa + có test

Ba nguyên nhân, cả ba đều đã sửa trong `apps/omp-web/web/app.js`:

1. **Thẻ hoạt động sau reload không bấm mở được** — `summary.ta-head:empty{display:none}`;
   header chỉ có con khi `updatePending` chạy, mà replay không chạy nó cho thẻ cũ. Nay
   mọi thẻ tạo ra đều có sẵn `statusNode()`, và thẻ replay được gắn nhãn ngay.
2. **Nhãn thời gian khác nhau** — live tính `Date.now() - box._start`, replay tính từ
   lúc dựng DOM (luôn ~1s). Nay nhãn lấy **thời lượng của lượt** (`_turnElapsed`, lấy từ
   `elapsedMs` của tin nhắn user trong history, và từ `prompt_result` khi live).
3. **Tin nhắn đang chờ biến mất** — `t.pending` chỉ nằm trong RAM. Nay lưu vào
   `sessionStorage` (`omp-web-queue-v1`) theo path phiên, khôi phục lúc tạo tab; chỉ
   drain khi lượt replay đã xong (tránh gửi hai lần). Chat chưa có path thì không lưu
   (`shortcut:` trong code) vì nhiều chat chưa đặt tên sẽ tranh cùng một key.

Test mới trong `apps/omp-web/tests/e2e.js`: header bấm được, nhãn = thời lượng lượt
(không phải 1s), nhãn live == nhãn sau reload, queue 2 tin còn đủ sau reload.

## Các đường "dừng giữa lượt" không do người dùng (2026-12-08) — đã sửa

Rà toàn bộ đường chết của một lượt. Chỉ có hai chỗ app tự kết thúc lượt; cả hai đã sửa.

1. **Reaper giết child đang chạy** (`apps/omp-web/src/main.rs`). `abandoned()` cũ dùng
   một ngưỡng 60 s cho mọi child park. `busy` **không thể** chuyển false khi child đang
   park (event pump chỉ chạy khi có socket attach), nên child đang chạy lượt mà browser
   đóng tab / mất mạng / máy ngủ 60 s → bị kill giữa lượt. Nay:
   - `turn_open` là `Arc<Mutex<bool>>` **dùng chung với reader thread** — thread này vẫn
     đọc stdout khi park, nên nó là nguồn duy nhất biết lượt còn chạy hay không; nó xoá
     cờ khi thấy `prompt_result` (hoặc `__eof`).
   - `abandoned()`: `turn_open` true → sống tới `PARK_BUSY_CEILING` (12 h, chặn stream
     treo); false → chết sau `PARK_GRACE` (60 s). Không còn kẹt `busy` cũ.
   - Vào park khi `busy || turn_open` (trước chỉ `busy`).
   Test: `parked_child_is_not_reaped_inside_its_grace_window`,
   `a_parked_turn_survives_the_idle_grace` (gồm cả nhánh lượt đã xong lúc đang park).
2. **Kết thúc lượt kiểu lỗi bị hiển thị như bình thường** (`apps/omp-web/web/app.js`).
   `prompt_result` có `status: 'error' | 'aborted'` (provider timeout, omp tự abort) đi
   vào cùng nhánh với `completed`, nên trang chỉ hiện "xong" — đúng cảm giác "tự dừng".
   Nay in một `notice` nêu `error.message`/`code`, hoặc "bị ngắt" khi `aborted`.
   Test: `an error turn says why it ended`, `a stopped turn says it was interrupted`.

Ba đường còn lại thì **không** tự phát sinh, chỉ cần biết là có:

- `omp-web stop|restart` SIGTERM child (theo thiết kế). Nút **Update** trong app và
  `omp-custom-update` (all-in-one) **không restart** khi còn phiên omp nào mở: chúng cập
  nhật rồi báo "bản mới có hiệu lực ở lần khởi động lại kế tiếp". Muốn ép thì `omp-web restart`.
- `omp update` / nâng cấp binary: process đang chạy giữ code cũ trong bộ nhớ, nên phải
  restart → cùng đường trên.
- Máy ngủ: `power.sleepPrevention` nay = `idle` (engine tự `caffeinate -i` trong lượt).
  Trước đó `pmset` không ghi nhận sleep nào trong ngày 2026-12-07 nên đây là phòng ngừa.

Thứ **không** sửa được từ app: model tự kết thúc lượt bằng một câu thông báo. Đó là
hành vi model; `features.unexpectedStopDetection: mechanical` không bắt, `smart` thì bắt
nhưng tốn một request `flash-fast` **mỗi lượt** (đo được 21 request/ngày). Cách rẻ là
luật trong `config/AGENTS.md` (mục "Không dừng lượt bằng một câu thông báo").

## Lệnh kiểm tra tối thiểu

```sh
sh -n install.sh && echo ok
omp skill list >/dev/null && echo skills-ok
cd apps/omp-web && sh tests/run.sh     # unit + cargo + build + e2e + live
```

`tests/e2e.js` và `tests/live.js` tự tìm playwright theo thứ tự: `PLAYWRIGHT_PATH`
→ `playwright` cấp phát hiện được → `playwright` lồng trong một CLI global (ví dụ
`@playwright/cli`, `omniroute`). Trước 2026-12-07 bước thứ ba không có nên cả hai
bộ test **SKIP im lặng** trên máy này dù playwright có sẵn. Nếu chromium thiếu
bản khớp: `npx playwright@<version khớp> install chromium`.

## Nhập pstack (2026-12-17)

Nguồn `cursor/plugins` @ `21fd23b`, MIT (poteto). Đã fork `quangtiss/plugins`;
clone sparse để tham chiếu rồi xoá sau khi port. Muốn xem lại: `git clone --filter=blob:none --sparse git@github.com:quangtiss/plugins.git && git -C plugins sparse-checkout set pstack`. Nhặt 16 skill vào `skills/`
(10 standalone + 6 `principle-*`), mỗi thư mục kèm `LICENSE`. 4 playbook
(`hillclimb`, `perf-issue`, `shipping`, `trace-forensics`) tách thành skill riêng
có frontmatter; `bug-fix` trùng `systematic-debugging` nên không thêm.

Bỏ: router `poteto-mode` (gọi skill không mang sang + tool Cursor-only),
`automations/benny`, `setup-pstack`, `swarm`/`arena`/`worktree cleanup` (trùng
skill đã có). **Lưu ý `tdd`:** superpowers TDD từng bị gỡ vì conflict ponytail;
bản pstack này chỉ chạy khi được yêu cầu rõ hoặc có test path rẻ, nên giữ, nhưng
nếu thấy nó kéo thêm test không cần thì gỡ trước.

16 skill mới làm skill index tăng ~0.8–1k token/lượt (chưa đo lại). Muốn đo:
dump payload `before_provider_request` rồi `omp toks` như bảng phía trên.

## 2026-12-18 — command parity, goal mode, background tasks, image pipeline

- Web command catalog now has a pure adapter: `apps/omp-web/web/commands.js`
  (unit-tested). It merges engine `get_available_commands` with host controls
  `/goal`, `/new`, `/clear`, hides UI duplicates such as `/switch` (model picker
  already covers it), groups entries by source, and shows argument hints.
- `/goal <objective>` accepts composer attachments (images/files): the web
  composer appends their saved/local paths to the objective text (the engine's
  goal RPC schema is `op`/`objective`/`token_budget` only), so the model reads
  them with its own tools on the first and every auto-continuation turn.
  The header Goal pill opens the same modal for people who never type commands;
  selected composer attachments are appended the same way on create.
- Goal lifecycle is visible in the transcript as special `role: "goal"` cards
  (set/paused/resumed/updated/completed/dropped; accent colors and icon). Live
  transitions come from `goal_updated`; after F5 they are rebuilt from engine
  `mode_change` and `goal-completed` records (`history_messages`), while the
  generic `goal` tool row is hidden. While active, the engine's own `goal` tool
  lets the model inspect/pause/resume/drop/complete the goal; those updates land
  in the same card stream (`goal-completed` arrives as a real message).
- Command audit: `/` palette and Settings → Actions now hide commands that have
  direct UI controls (model/effort/switch/fast/slow/compact/context/usage/retry/
  export/rename/pin/session/update/refresh-models; host `/goal` `/new` `/clear`
  stay typeable but are not listed) and keep advanced engine-only commands/skills.
  Hidden commands still work when typed, so no capability is lost.
- Goal mode: shared config (`config/config.yml` + installed agent config) enables
  `goal.enabled` and `goal.continuationModes: [interactive, rpc]` so active goals
  auto-continue in omp-web's `--mode rpc` sessions. The bridge exposes RPC `goal`
  (get/create/resume/pause/drop); UI has a goal bar, modal, and `/goal` parser.
  Budget can be set at creation; the RPC surface has no in-place budget update.
- Parallel/background work: the bridge subscribes `set_subagent_subscription`
  level `progress`, requests `get_subagents` on ready/reattach, forwards
  `subagent_lifecycle`/`subagent_progress`, and forwards `cancel_subagent`. Web
  Tasks side panel shows running/done subagents with cancel and survives reload
  through the engine's agent list.
- Preview pipeline (earlier same day): local markdown images through protected
  `/local-image` (including spaced paths and `file://`), uploads cached for
  bubble/history/reveal, lightbox zoom/reveal, mid-turn timer and attachment
  rebuild after F5. Full details in commits 1748607 + 9cd8b0d.
- Updater modal now has one unified update action (engine omp + omp-custom + omp-web),
  one progress entry in the rail, and clears availability only after a successful run.
- Repo map and future-Pi boundary documented in `docs/ARCHITECTURE.md`.
- VERSION bumped to 0.7.0 so the update pill notices this release.
