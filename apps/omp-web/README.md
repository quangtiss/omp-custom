# omp-web

Browser front end for `omp --mode rpc`. One Rust process serves the UI and
bridges each browser tab to one `omp` child over WebSocket.

## Run

The repo installer installs the prebuilt `omp-web-server` binary (no cargo needed)
together with the manager:

```sh
omp-web                 # start if needed, then open
omp-web status          # port, pid, active chats, URL
omp-web start --cwd /path/to/project
omp-web new             # another instance on the next free port
omp-web open 8787
omp-web stop [PORT|all]
omp-web logs [PORT]
```

The token is stored once in the state dir (`OMP_WEB_STATE_DIR`; default
`~/.local/share/omp-web` on Unix and `%LOCALAPPDATA%\omp-web` on Windows), so a
bookmarked URL keeps working across restarts. Start the server from your terminal
as usual: `omp-web`.

Direct server options:

- `--no-open` — print the URL without launching a browser
- `--cwd <dir>` — folder new chats start in
- `OMP_BIN=/path/to/omp` — override the omp binary

Bind is loopback-only. `/ws` rejects upgrades without the token
(`OMP_WEB_TOKEN`, else `~/.local/share/omp-web/token`).

## Features

- one chat on screen at a time, per-chat draft: opening another chat closes the idle one
  (a chat that is still replying keeps streaming in the background and stays in the
  rail); the visible chat and any still-running one come back after a reload
- session rail grouped by project folder (collapsible), search, archive group, rename, delete, resume history; fork continuations are listed individually and marked "fork" like CLI resume
- refuses duplicate resumes: another omp-web window or external omp lease is reported, not forked
- streaming assistant text and thinking blocks
- one live turn line: elapsed time plus the current step and its latest detail
  (the current reasoning line, or the running command); after the turn a single
  Paseo-style footer follows the last reply (`Đã làm việc 2m 25s`; failed turns
  `Lỗi sau 9s`, stopped turns `Dừng sau 7s`), including text-only turns. Hovering
  or tapping the footer swaps the duration for the ending clock time. The bridge
  records milliseconds, `completedAt` and error/abort state on the user message
  and emits a `turn_footer` row, so live and reloaded transcripts show the same
  label; durations use Paseo's compact units (`3s`, `2m 12s`, `1h 5m`)
- live badges for background chats (rail counter, running dots, replying pill)
- fast transcript open: newest 220 messages render first, with an anchor-preserving “Load earlier” control
- a sent prompt pins to the top with a viewport of room for the reply; the view
  follows automatically once the reply fills that space
- scroll lock while replying plus a jump-to-latest button: wheel/touch down never drops follow, a live card's inner scroll hands off to the transcript at its bottom, the transcript stays at the bottom when the composer grows, and Latest clears the pinned spacer to reach real content
- conversation outline on the chat's left edge: one thin tick per user turn, hover/focus previews the prompt + assistant reply, click jumps; past 24 turns the rail caps at 24 proportional ticks and hovering opens a scrubbable, virtualized outline list (touch tap opens the list); active tick follows the reading position, keyboard arrows/focus/Escape work, Appearance has a toggle, and narrow screens hide it
- in-chat find (Paseo PaneFind): `Ctrl/Cmd+F` opens a floating find bar over the transcript with live match count, CSS highlight ranges, Enter/Shift+Enter and buttons for next/previous, Escape/close, folded prompt/goal expansion, and a Command palette action; search stays within the lazy history window and offers an explicit `Search earlier messages · N hidden` row that loads older history and jumps to the match
- folded activity cards show a Paseo-style one-line work summary (`Chạy 1 lệnh, đọc 1 tệp và tìm 1 lần`; EN uses Edited/Ran/Read/Searched/Used) without duplicating the turn clock; derived from the rendered tool rows so live and reloaded transcripts match. The turn footer carries the single duration and failed/aborted state
- Markdown tables stay scrollable inside their card on narrow screens (wide tables get a readable horizontal scroll, headers never break mid-word); 320px composer keeps 44px touch targets with the path button moved into the plus menu and the keyboard hint hidden
- assistant file links + Files explorer: local markdown file links open the file in the Files panel (with `:line` / `#Lline` scroll); `Alt`-click inline-code/path chips opens known files while click still copies; the Files panel is a collapsible folder tree with a filter box, Copy path, and Preview/Source for Markdown files (sanitized through DOMPurify)
- Command palette searches workspace files too (`Ctrl/Cmd+K`): the Files section opens the file preview, alongside actions, chats, model/effort pickers, Tasks tab and Appearance
- prompt recall matches Paseo ComposerRecall: ArrowUp on an empty composer recalls the newest prompt, Up/Down walk older/newer prompts while unedited and the caret is on the matching edge line, and editing releases history
- tool cards with collapsible output, activity rail, plan/todo card
- image tool results (computer-use screenshots, image reads) are cached under `~/.cache/omp-web/tool-images` and served as `/tool-image/...` URLs, so history carries no base64; click opens full size
- parallel tool calls are tracked by call id; once a turn ends every unfinished row is settled, so nothing stays “running” after the reply
- each turn shows inline plan snapshots: progress updates that plan card, a genuinely new plan opens another card and collapses the previous one
- fast deterministic chat titles from the goal objective or first prompt (no waiting on model title generation), identical in rail, header and after click/reload
- timeline follows Paseo's OMP adapter instead of printing one row per control record: model/effort/tier/TTSR/custom and unknown records stay out of the transcript (their state is in the header/settings), and only compaction remains as an expandable amber event marker with its summary. Visible custom messages (`display !== false`; legacy rows without a display flag stay visible) become completed tool rows inside the activity card; user-attributed `skill-prompt` rows rebuild as the `/skill:<name> args` user bubble instead of exposing the skill body (live keeps the optimistic bubble, reload synthesizes the same one), and `advisor` rows become a brain-icon tool row `Advisor · N notes · B blockers`. `<system-notice>` rows become plain tinted notification banners (`info`/`warning`/`error`) labelled from `<task-result id status>` (`Background job <id> <status>`) or the first non-tag line; hidden rows and unknown runtime events are dropped. Runtime `notice` events are banners, while `auto_retry_start/end` and `retry_fallback_*` become status rows inside the live activity card (retry running/recovered/failed, fallback applied/succeeded); auto-compaction shows `Đang nén ngữ cảnh…` while running. Rebuilt history also maps `bashExecution` to a bash tool row, keeps non-reminder `developer` rows as `[developer]` tool rows, hides system reminders, and maps `role:"custom"` rows like `custom_message`; live and rebuilt history agree
- Markdown, GFM tables, code blocks with copy buttons; markdown renders progressively while the reply streams
- follow/steer queue with typed chips, remove, abort turn; `Enter` queues and
  `Alt+Enter` steers the running turn
- New chat options: approval mode plus any extra `omp` startup arguments
  (`--thinking`, `--approval-mode`, `--add-dir`, `--tools`, `--config`, …)
- the newest thinking/tool row opens with its live content while it runs, the
  previous one collapses; every expandable row shows a chevron
- provider-grouped model picker with context, price, text/vision and reasoning metadata, opening on the current model and refreshing each provider's catalog on demand
- project folder browser (server-side directory listing)
- settings action center plus composer buttons; typing `/` opens a grouped command
  palette for engine capabilities without a dedicated control, with descriptions
  and argument hints; commands covered by visible controls (`/switch`,
  `/model`, `/effort`, `/fast`, `/slow`, `/compact`, `/context`, `/usage`, `/retry`,
  `/export`, `/rename`, `/update`, etc.) hidden from the list but still typeable,
  Tab/Enter completes, command output names the command and has Copy
- goal mode: RPC `goal` bridge + header Goal button + `/goal` parser + composer goal
  bar/modal with pause/resume/drop; `config.yml` enables
  `goal.continuationModes: [interactive, rpc]`; attachments on `/goal <objective>`
  or create-from-modal are appended to the objective as file paths (the goal RPC
  accepts text only); lifecycle cards (`set/paused/resumed/completed/dropped`) are
  rendered in the transcript live and rebuilt from session mode-change/goal-completed
  records on reload; long objectives fold like user messages, the card sits after
  the previous turn's plan, and an active goal survives F5/server resume without
  flashing paused (bridge restores it or keeps the child parked); engine `goal` tool
  calls (model-controlled) update the same cards
- Tasks side panel: live background/parallel subagents from RPC
  `subagent_lifecycle`/`subagent_progress`, restored via `get_subagents` after
  reload, with Cancel per task
- Background processes page (`omp ps`): lists daemon-supervised units by scope
  (this project or all scopes), shows state/PID/uptime/command, tails logs,
  sends stdin, changes a process mode, and stops/restarts/kills `proc` units
  (Kill asks for confirmation; daemon internals stay read-only). Open from the
  rail button with active count, More menu, or Command palette; auto-refreshes
  while visible, respects drafts, fits 320px, and follows the same read-only
  engine-first rule as the rest of the bridge
- update modal has one unified Update action that updates omp engine, omp-custom
  and omp-web together, with a single progress entry in the rail
- assistant answers get a hover Copy action (whole reply) next to code-block copy
- dark, light and system themes, remembered across reloads (system follows OS colour scheme live); light mode keeps WCAG AA contrast
- narrow screens: the session rail and the Files/Diffs/Tasks side panel open as drawers from topbar buttons (scrim, X button or Escape closes them), and settings tabs scroll horizontally instead of overflowing
- settings control center: runtime toggles, queue behavior, clear context, quick commands, appearance, notifications, shortcuts
- interface language (Tiếng Việt / English) remembered across reloads
- image paste/drop sent as real omp image content; small images keep their bytes, larger ones are resized for the model
- other files upload (≤20 MB) and are referenced by path; any file, folder or ZIP can also be attached by its path with no copy
- update check (and update runner) against omp-custom's VERSION
- browser notifications when a reply finishes in a hidden/inactive tab
- completion chime with volume control and a test button in Settings
- native Be Vietnam Pro / Sono fonts
- browser-tab identity: the omp hex favicon (SVG + apple-touch icon), and unread
  replies in background chats number the tab title `(2) Chat · omp` until read

## Languages

`web/i18n.js` is the only catalog: English strings are the source keys, `vi` is a
translation map, and `LOCALES` lists the choices shown in Settings. Add one locale
object there; no UI code changes are needed.

## Shortcuts

`Alt N` new chat · `Alt W` close chat · `Alt K` models · `Alt O` folder ·
`Alt R` refresh sessions · `Alt ,` settings ·
`Esc` close overlay.

On macOS, `Cmd` works as the modifier too (`Cmd N`, `Cmd W`, …). The handler
matches the physical key (`e.code`), because `Option` composes `e.key` into a
dead character and comparing letters silently fails there. Browser-reserved
combinations such as `Cmd T` still belong to the browser.


## Updates

One command updates everything: upstream omp, omp-custom config/extensions/skills,
and the omp-web binary (prebuilt release download when cargo is missing, source
build when cargo exists). Running instances are restarted when no turn is active:

```sh
omp-custom-update          # engine + omp-custom + omp-web
omp-custom-update --check  # report installed/latest; exit 10 when an update exists
```

The web update pill/modal uses the same run: one button. The dialog stays open
with live percent, current step and detail (`OMP_PROGRESS` lines from the
updater/installer); closing it keeps the update running, and clicking the rail
progress pill reopens the live progress view. An idle instance restarts itself on
all platforms (Windows installs the new exe beside the locked one and the wrapper
restarts through its pointer). If a chat is still replying, automatic restart is
skipped instead of killing the turn, and a visible **Restart omp-web** button stays
in the rail/topbar until you click it (it refuses while a turn is still running).

## Limits

- One chat is open at a time; closing it kills its omp child. A chat that is
  still replying survives in the background and is reachable from the rail.
- Native integrations (global shortcuts, tray, menu bar, always-on notifications)
  are not available in a browser. Everything project-related still runs through
  omp with the user's filesystem permissions.
- Session archive and drafts live in `localStorage`; omp session files remain the
  source of truth for transcripts.

## Measure

```sh
ps -o rss,command -p $(pgrep -f 'omp-web --port')
pgrep -P $(pgrep -f 'omp-web --port') | xargs -n1 ps -o rss,command -p
```

The server is a few MB; the omp child per open chat dominates memory. Chrome's
tab itself was ~62 MB in the migration test.

## UI development

`web/` is embedded into the binary at build time. A browser reload only reloads
the already-running bytes, so changing JS/CSS/HTML takes:

```sh
cargo build --release
OMP_WEB_BIN="$PWD/target/release/omp-web" omp-web restart 8788
```

Or rebuild the installed binary from the checkout with `./install.sh` (it builds
source when cargo exists) and restart `omp-web`.

There is deliberately no disk-serving mode. It existed and cost real time:
a half-written `app.js` was served to an open tab mid-edit and silently froze
running chats. One rebuild per UI change is the cheaper contract.

## Tests

```sh
apps/omp-web/tests/run.sh           # unit + cargo test + sh -n + build + e2e + live
apps/omp-web/tests/run.sh --no-e2e  # skip the browser checks
```

- `tests/unit.js` — node only, no dependencies. Guards the streaming-markdown
  invariant: text already committed must render exactly like the final reply.
- `tests/e2e.js` — boots the server against `tests/fake-omp.js` and checks the
  rendered DOM in Chromium. Playwright is not a dependency; without it the check
  prints a skip and exits 0. Point `PLAYWRIGHT_PATH` at an install outside
  `npm root -g`.
- `tests/live.js` — the transport regressions: a dropped WebSocket mid-turn,
  a second window on an open session, a child that cannot start, and the phone
  layout. Same fake backend, same skip rule.

Development rules and known limits: `WEB.md`. Repository ownership map and the
future engine-port boundary: [`../../docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).
