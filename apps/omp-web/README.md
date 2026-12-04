# omp-web

Browser front end for `omp --mode rpc`. One Rust process serves the UI and
bridges each browser tab to one `omp` child over WebSocket.

## Run

```sh
cd apps/omp-web
cargo run --release -- --port 8787 --cwd /Users/trustwowweb/Projects
```

Or use the installed manager (also copied by the repo installer):

```sh
omp-web                 # start if needed, then open
omp-web status          # port, pid, active chats, URL
omp-web start --cwd /path/to/project
omp-web new             # another instance on the next free port
omp-web open 8787
omp-web stop [PORT|all]
omp-web logs [PORT]
```

Direct server options:

- `--no-open` — print the URL without launching a browser
- `--cwd <dir>` — folder new chats start in
- `OMP_BIN=/path/to/omp` — override the omp binary

Bind is loopback-only. `/ws` rejects upgrades without the per-run token.

## Features

- multi-tab chats, tab strip, per-tab draft
- session rail grouped by project folder (collapsible), search, archive group, rename, delete, resume history; fork continuations are listed individually and marked "fork" like CLI resume
- refuses duplicate resumes: another omp-web tab/window or external omp lease is reported, not forked
- streaming assistant text and thinking blocks, with a visible typing indicator
- live badges for parallel chats (tab dots, rail counter, replying pill)
- fast transcript open: newest 220 messages render first, with an anchor-preserving “Load earlier” control
- scroll lock while replying plus a jump-to-latest button
- tool cards with collapsible output, activity rail, plan/todo card
- Markdown, GFM tables, code blocks with copy buttons
- follow/steer queue with typed chips, remove, abort turn
- provider-grouped model picker with context, price, text/vision and reasoning metadata
- project folder browser (server-side directory listing)
- settings action center plus composer buttons; no slash-command syntax to memorise
- settings control center: runtime toggles, queue behavior, clear context, quick commands, appearance, notifications, shortcuts
- image paste/drop sent as real omp image content; file attachments uploaded and referenced by path
- update check (and update runner) against omp-custom's VERSION
- browser notifications when a reply finishes in a hidden/inactive tab
- completion chime with volume control and a test button in Settings
- native Be Vietnam Pro / Sono fonts

## Shortcuts

`Alt N` new chat · `Alt W` close tab · `Alt K` models · `Alt O` folder ·
`Alt R` refresh sessions · `Alt ,` settings ·
`Esc` close overlay.

Browser-reserved shortcuts such as Cmd+T cannot be captured by a page, so the
web build uses Alt.

## Limits

- Browser tabs each keep their own omp child; closing the tab kills it.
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
