# omp-custom architecture and change map

This repository owns the local omp setup and the browser host around it. Keep
responsibilities separated: **omp owns agent behaviour; omp-custom owns the
configuration and the browser bridge/UI**. That boundary is also the migration
boundary if the underlying engine moves from omp to Pi later.

## Ownership map

| Area | Source of truth | Change here when… |
| --- | --- | --- |
| Agent runtime, tools, RPC, goal/subagent engine | upstream `omp` binary | never patch inside the binary |
| Shared CLI + web settings | `config/config.yml`, `config/models.yml`, `config/mcp.json`, `config/AGENTS.md` | a setting must apply to both TUI and web |
| CLI extensions / skills | `extensions/`, `skills/`, `themes/` | agent-side behaviour, commands, slash policies |
| Web server bridge | `apps/omp-web/src/main.rs` | transport, RPC forwarding, HTTP assets, local file security |
| Web UI shell | `apps/omp-web/web/index.html`, `app.css` | layout and visual states |
| Web behaviour | `apps/omp-web/web/app.js` | DOM wiring, chat lifecycle, panels, event rendering |
| Pure UI logic | `apps/omp-web/web/{commands,format,stream-md}.js` | testable helpers; no DOM/server dependencies |
| Installer / updater | `install.sh`, `install.ps1`, `bin/omp-custom-update` (+ `.ps1`), `bin/omp-web` (+ `.ps1`), `.github/workflows/release.yml` | one-command setup (including prebuilt `omp-web-server` without cargo) and one unified update (engine + custom + web) |
| Version | `VERSION` | one scalar for config + web; bump on release |

## Request and state flow

```
browser DOM (app.js + commands.js)
  └─ WebSocket /ws (token required, loopback only)
      └─ Rust bridge (src/main.rs)
          ├─ each ChatTab ↔ one `omp --mode rpc` child
          ├─ forwards engine events (messages/tools/goals/subagents/commands)
          └─ host-only features: uploads, local-image, panel files/diff/reveal, updater
```

- The web UI does **not** implement agent logic or model calls. If a feature needs
  engine state, add/extend the engine RPC (or an extension), then forward it here.
- Every chat maps to a session file; on reload the server parks a busy child and
  the new page adopts it (`reattached` + replayed buffer) so transcript, timer,
  plans, goals and background tasks survive F5.
- Uploads and tool images are cached outside the repo under
  `~/.cache/omp-web/{uploads,tool-images}`. `/local-image` is token-protected and
  reads only image files; `/tool-image` serves already-externalized tool images.
- Goal mode is engine RPC `goal` (`get/create/resume/pause/drop`) and is enabled
  for RPC continuation in `config/config.yml` (`goal.continuationModes` includes
  `rpc`). The web host exposes `/goal`, the goal bar and the goal modal.
- Background/parallel subagents use RPC `set_subagent_subscription` (`progress`),
  `get_subagents` and `cancel_subagent`; the Tasks panel renders the same state
  after reload. `/jobs` remains the engine command for shell background jobs.

## Command catalog rules

`web/commands.js` is the single catalog adapter (UMD, unit-tested):

1. Host-only slash commands missing from the RPC catalog are declared in
   `HOST_COMMANDS` (`/goal`, `/new`, `/clear`). They stay typeable via
   `parseLocal` but are not listed while a visible button covers them.
2. Commands duplicated by a visible control are hidden in `HIDDEN_COMMANDS`
   (`/switch`, `/model`, `/effort`, `/fast`, `/slow`, `/compact`, `/context`,
   `/usage`, `/retry`, `/export`, `/rename`, `/session`, `/pin`, `/unpin`,
   `/refresh-models`, `/update`, `/todo`); they still execute when typed.
3. Engine commands come from `get_available_commands` / `available_commands_update`.
4. Palette and Settings → Actions both use the same merge/search result, so they
   never drift. Pure parsing (`parseGoal`, `parseLocal`) lives here, not in DOM code.
5. Goal is a first-class control: header Goal pill → modal (attachments appended to
   objective as tool-readable paths), composer goal bar, `/goal` parser, and
   transcript `role: "goal"` lifecycle cards fed by `goal_updated` live and
   `mode_change`/`goal-completed` history. Engine `goal` tool calls are folded
   into those cards rather than shown as generic tool rows.

## Adding a feature

### CLI/config first
1. Put shared defaults in `config/*` (and copy to the installed agent dir via
   `install.sh`). Never create a web-only config path.
2. If it is new agent behaviour, implement it in an extension/skill or upstream RPC.

### Expose it in web
1. Bridge in `src/main.rs`: validate input, forward an RPC command, forward the
   response/event with a typed message, and request `get_state` if it changes state.
2. UI state/event handling in `web/app.js`; pure helpers in `web/commands.js`,
   `web/format.js` or `web/stream-md.js` (add a node unit test in `tests/unit.js`).
3. Markup in `index.html`, styles in `app.css`; keep F5/reload as a data-driven
   rebuild, never as a page-local side effect.
4. Browser checks: extend `tests/e2e.js` with `tests/fake-omp.js`; run
   `apps/omp-web/tests/run.sh`. Never point tests at the user's 8787 instance.

## Portability to Pi (future, not done now)

- Keep agent-specific names in `src/main.rs` RPC adapter and extension files — not
  spread through DOM code. `web/commands.js`, `format.js`, `stream-md.js` are
  engine-agnostic and can move unchanged.
- `config/*.yml` already document settings keys; settings that differ on Pi belong
  in an adapter/migration layer, not in duplicated web config.
- Session/transcript parsing is isolated in `history_messages`/`session_*` helpers
  in `main.rs`; that is the one file to swap when the runtime changes.
- Installer already treats `omp` as an external binary and copies shared
  config/extensions/skills/bin plus the `omp-web-server` binary — keep it that
  way. Prebuilt web binaries are built by `.github/workflows/release.yml`; a
  machine without cargo must still install/update with one command.

## Non-negotiables

See `AGENTS.md` and `apps/omp-web/WEB.md`. Highlights: loopback + token, no secrets
in repo, zero-build web assets embedded into the binary, no silent engine dialogs,
reload preserves in-flight state, and every user-visible control must perform an
action (no display-only UI). Install and update are each one command: install
brings `omp` + config/extensions/skills + `omp-web-server`; `omp-custom-update`
updates engine omp, omp-custom and omp-web together (the web UI exposes one
unified update action, never per-layer buttons).
