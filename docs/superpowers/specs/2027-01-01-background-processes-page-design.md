# Background Processes page (omp ps) — short design

Date: 2027-01-01. Status: approved by ongoing autonomous goal; built in v0.8.33.

## Intent

Users run long-lived daemon-supervised services (`omp ps`: dev servers, relay,
MCP helpers, session shells) that stay alive outside a chat turn. Controlling
them currently means typing `omp ps stop|restart|kill|logs|send|mode` in a
terminal. The question was whether to make a separate HTML page for them.

## Goals

- List daemon units from the active chat folder (global + project) and, on
  demand, every scope (`omp ps --all`).
- Inspect logs, send stdin (including `\n` for Enter), change a `proc` unit's
  mode, and stop/restart/kill a process from the browser.
- Keep the terminal `omp ps` as the single engine surface: the bridge runs the
  same CLI with argv (no shell), validates names/actions/inputs, and forwards
  JSON/text; no engine logic is reimplemented in JS.
- Survive reload/mobile/light/dark, accessible labels, inline loading/error
  states, focus return, no horizontal overflow at 320px.

## Non-goals

- Starting arbitrary new services from the browser (use the chat/tools or CLI).
- Managing daemon internals (`agents`, `session-leases`) beyond reading their
  logs/state; destructive actions are limited to `proc` units.
- A separate server, port, token, or page with duplicated session/config state.

## Approaches

1. **Separate HTML page/server** — extra port/auth, duplicate config, violates
   omp-custom's one web surface and the engine-first rule. Rejected.
2. **Terminal emulator in the browser** — requires PTY/terminal transport not
   owned by the omp RPC bridge; heavy for a handful of actions. Rejected.
3. **Integrated full-page view in omp-web** using existing WS token + a new
   `ps_*` bridge protocol that shells out to `omp ps` — chosen. It keeps one
   login/URL, matches Settings' page chrome, works on mobile, and is testable
   with `fake-omp` fixtures.

## Built

- `src/main.rs`: WS host ops `ps_list`, `ps_logs`, `ps_action`; `spawn_blocking`
  CLI calls; allowlisted actions (`stop/kill/restart/send/mode`), validated unit
  names/inputs/modes, `logs -n` capped 1..1000 with tail byte cap.
- `web/ps.js` (UMD pure helpers): scope grouping, active state/tone/labels,
  duration/bytes/meta formatting, capability checks; unit-tested.
- `web/app.js` + `web/app.css` + `index.html`: `#processesPage` (reuses Settings
  page chrome), rail entry with active count, More menu + Command palette
  actions, project/all scope segment, grouped rows, inline detail (facts, stdin,
  mode only for `proc`, logs with Copy/Refresh), confirm dialog for Kill,
  4s auto-refresh while visible (pauses rebuild while typing), Escape/Back focus
  restore, mobile layout.
- `tests/fake-omp.js`: stateful `omp ps` fixture keyed by parent server pid.
- Verification: bridge unit tests in Rust, unit tests for `ps.js`, dedicated
  Playwright audit (`/tmp/omp-ps-audit-2027-01-01/audit.js`, 30/30) with
  desktop/light/EN/1024/390/320 screenshots, and permanent e2e coverage.
