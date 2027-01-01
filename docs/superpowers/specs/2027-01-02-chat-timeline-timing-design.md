# Chat timeline + work timing (Paseo OMP adapter) — 2027-01-02

## Evidence from Paseo v0.23.2 (`/tmp/paseo-reference`)

- `packages/server/src/server/agent/providers/omp/history.ts`: history drops control
  entries (`model_change`, `thinking_level_change`, `ttsr_injection`, `custom`,
  `credential_pin`, `session`, `title_change`, `system_prompt`, tool-execution
  control); keeps `compaction` as a timeline marker. Runtime
  `event-mapper.ts` keeps `notice` → notification, retry/fallback events →
  status-line tool rows, `auto_compaction_*` → compaction item, unknown → drop.
- `message-history.ts`, `system-notice.ts`, `custom-message.ts`:
  - hidden custom messages (`display !== true`) are dropped;
  - visible non-notice custom messages become synthetic completed `tool_call`
    rows (type name + plain text);
  - `<system-notice>` becomes a notification (`info`/`warning`/`error`), e.g.
    `<task-result id=... status=...>` → `Background job <id> <status>`;
  - compaction marker stays separate and visible; payload isn't duplicated in
    the marker.
- `packages/app/src/utils/time.ts` (`formatDuration`): `<60s` → `Xs`; `<1h` →
  `Xm Ys` (omit `Ys` when 0); otherwise `Xh Ym` (omit `Ym` when 0).
- `turn-time.ts` + `turn-footer.tsx` + `message.tsx`: completed turn duration is
  user trigger timestamp → last item timestamp (`completedAt`); one footer
  below the reply reads `Worked for {duration}`, hover/press reveals the end
  timestamp (`TIMESTAMP_REVEAL_MS`), running footer uses isolated 1s elapsed.
  History stamps every timeline item so turn timing survives reload.

## omp-web changes

- Bridge (`src/main.rs`, `history_messages`):
  - skips `model_change`, `thinking_level_change`, `service_tier_change`,
    `ttsr_injection`, `custom`, unknown top-level records;
  - maps visible `custom_message`: `<system-notice>` →
    `{role:"notification", level, text}` (level from status failed/error vs
    canceled/stopped; title parses `<task-result id/status>` or async-result
    summary), other visible → `{role:"tool", name, hint, detail, done:true}`,
    hidden → dropped; `compaction` stays `{role:"event", kind:"compaction"}`;
  - `mark_turn` records `elapsedMs`/`completedAt`/`state` (`error`/`aborted`
    from assistant `stopReason`) on the user row and emits one
    `role:"turn_footer"` after the turn's last content row (inserted before
    trailing standalone goal/notice rows); userless turns derive start from the
    first content timestamp;
  - `plans_per_turn` keeps plans before trailing footers/goal rows; footer starts
    new state cleared on the next user row.
- UI (`web/app.js`, `web/app.css`, `web/format.js`, `web/i18n.js`):
  - one `.turn-footer` per turn from `turn_footer`/live finish; text-only turns
    get it too; `done`/`failed`/`aborted` classes, check/x mark,
    `Đã làm việc` / `Lỗi sau` / `Dừng sau` labels; button swaps `ts-time` for
    `.tf-ended` (`Kết thúc lúc HH:MM`) on hover/focus/click/tap;
  - card headers keep only `activitySummary` (no per-card wall clock); live
    running card keeps the single live clock; removes standalone user-row
    `.turn-status.done`;
  - `Format.duration` now Paseo multi-unit (`3s`, `2m 12s`, `1h 5m`, `24h`);
  - lazy history (`INITIAL_HISTORY=220`) counts chat rows, ignoring footer
    metadata so footer rows don't shorten initial/more turns;
  - live event handling drops the same control/unknown events, maps
    `custom_message` with the same notice/tool/drop rules, removes
    model/effort event diff rows from `session`; compaction is the only event
    row; `notification` renders a plain tinted banner with glyph;
  - debounce/cleanup: removed old live model/effort/TTSR/custom/unknown
    queueing helpers and dead event label branches.
- Tests/fixtures:
  - Rust unit tests updated for reduced timeline + new tests for notification
    levels/task-result titles/aborted footer; 40 tests pass.
  - `tests/unit.js` covers Paseo duration format; `tests/fake-omp.js` adds
    `/timing`, `/errorload`, `/abortload`; `tests/e2e.js` covers reduced event
    set, notification banner, custom tool rows, compaction toggle, footer live/
    reload/error/abort/hover/tap, lazy history; full e2e.
  - New visual audit `/tmp/omp-chat-timeline-audit-2027-01-02/audit.js` uses a
    static 4-turn fixture (2m 25s text-only, 1m 5s tool/compaction/notice/custom,
    9s error, 7s aborted), 13 checks, desktop dark/light + mobile 390/320.

## Deliberate differences / limits

- Paseo maps visible custom messages to synthetic tool calls; omp-web likewise
  uses tool rows, but keeps its richer goal lifecycle cards and inline plan cards
  (existing features/tests).
- omp-web keeps the running live clock on the newest activity card (existing
  layout) and adds the completed footer; Paseo uses a footer while running too.
- Error/abort persists state via assistant `stopReason`; the human-readable
  error detail notice (`stream closed`) is live-only (not stored by engine
  history). Reload shows the red `Lỗi sau`/`Dừng sau` footer state.
- Lazy history window counts non-footer rows; footer metadata never reduces how
  many turns load initially or per earlier-history click.
- Engine/daemon capabilities outside omp RPC/CLI (terminal, worktree, forge,
  schedules, plugins, relay, voice, profiles, rewind) are unchanged and out of
  scope.
