//! Local browser bridge for omp: serves the UI and proxies one omp RPC child
//! per websocket connection. Bind is loopback-only; every upgrade needs the
//! per-run token printed in the launch URL.

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use base64::Engine as _;
use axum::extract::{Path as AxPath, Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

fn state_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("OMP_WEB_STATE_DIR").filter(|s| !s.is_empty()) {
        return PathBuf::from(dir);
    }
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|s| !s.is_empty()) {
        return PathBuf::from(local).join("omp-web");
    }
    home().join(".local/share/omp-web")
}

// Open turns across every connection of this server, mirrored to a marker file
// so `omp-custom-update` can tell a running turn from an idle chat child
// (every open page holds an idle `omp --mode rpc` child, so `ps` counted them
// all and never restarted). The marker holds the server pid; a stale one from a
// killed server is removed at startup and ignored by the script when the pid is
// gone.
struct Turns {
    n: Mutex<usize>,
    marker: PathBuf,
}
impl Turns {
    fn open(&self) {
        let mut n = self.n.lock().unwrap();
        *n += 1;
        if *n == 1 {
            let _ = std::fs::write(&self.marker, std::process::id().to_string());
        }
    }
    fn close(&self) {
        let mut n = self.n.lock().unwrap();
        if *n == 0 {
            return;
        }
        *n -= 1;
        if *n == 0 {
            let _ = std::fs::remove_file(&self.marker);
        }
    }
    fn any(&self) -> bool {
        *self.n.lock().unwrap() > 0
    }
}

fn set_turn(guard: &Mutex<bool>, turns: &Turns, open: bool) {
    let mut g = guard.lock().unwrap();
    if *g == open {
        return;
    }
    *g = open;
    if open { turns.open() } else { turns.close() }
}

#[derive(Clone)]
struct App {
    token: Arc<String>,
    port: u16,
    cwd: Arc<String>,
    turns: Arc<Turns>,
    owners: Arc<Mutex<HashMap<String, u64>>>,
    // A running turn must survive a page reload: on socket close the session is
    // parked here (child still alive, events buffered) and reattached on resume.
    parked: Arc<Mutex<HashMap<String, Session>>>,
    // scan_sessions() re-reads every session file; three events ask for the list
    // per turn, so per-file metadata is memoised by (mtime, size).
    meta: Arc<Mutex<HashMap<PathBuf, (u64, u64, Value)>>>,
}

#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
}

#[derive(Deserialize)]
struct LocalImageQuery {
    token: Option<String>,
    path: Option<String>,
    cwd: Option<String>,
}

#[tokio::main]
async fn main() {
    let mut port = 8787u16;
    let mut no_open = false;
    let mut cwd = std::env::current_dir()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| home().display().to_string());
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--port" => {
                if let Some(p) = args.get(i + 1).and_then(|p| p.parse().ok()) {
                    port = p;
                }
                i += 1;
            }
            "--no-open" => no_open = true,
            "--cwd" => {
                if let Some(p) = args.get(i + 1) {
                    cwd = p.clone();
                }
                i += 1;
            }
            _ => {}
        }
        i += 1;
    }
    let token = resolve_token();
    let turns = Arc::new(Turns {
        n: Mutex::new(0),
        marker: state_dir().join(format!("{port}.busy")),
    });
    let _ = std::fs::remove_file(&turns.marker);
    let app = App {
        token: Arc::new(token.clone()),
        port,
        cwd: Arc::new(cwd),
        turns,
        owners: Arc::new(Mutex::new(HashMap::new())),
        parked: Arc::new(Mutex::new(HashMap::new())),
        meta: Arc::new(Mutex::new(HashMap::new())),
    };
    // A parked child outlives a reload, not the user's attention: the sweep in
    // handle_socket only runs when a browser reconnects, so reap here too.
    {
        let parked = app.parked.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
                parked.lock().unwrap().retain(|_, s| s.is_alive() && !s.abandoned());
            }
        });
    }
    let router = Router::new()
        .route("/", get(index))
        .route("/icon.svg", get(icon_svg))
        .route("/icon-180.png", get(icon_png))
        .route("/app.css", get(css))
        .route("/app.js", get(js))
        .route("/stream-md.js", get(stream_md))
        .route("/i18n.js", get(i18n))
        .route("/marked.min.js", get(marked))
        .route("/purify.min.js", get(purify))
        .route("/format.js", get(format_js))
        .route("/commands.js", get(commands_js))
        .route("/file-links.js", get(file_links_js))
        .route("/ps.js", get(ps_js))
        .route("/fonts/{name}", get(font))
        .route("/tool-image/{name}", get(tool_image))
        .route("/local-image", get(local_image))
        .route("/ws", get(ws_handler))
        .with_state(app);
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("bind 127.0.0.1:{port}: {e}");
            std::process::exit(1);
        }
    };
    let url = format!("http://127.0.0.1:{port}/?token={token}");
    println!("OMP_WEB_URL={url}");
    if !no_open {
        open_browser(&url);
    }
    watch_shutdown();
    // The model catalog shells out to sqlite3 once; warm it on a blocking thread
    // so the first model picker does not stall the socket loop.
    tokio::task::spawn_blocking(|| {
        let _ = model_catalog();
    });
    if let Err(e) = axum::serve(listener, router).await {
        eprintln!("server: {e}");
    }
}

// Assets are embedded in the binary, always. Serving them from disk let a
// half-written app.js reach an open tab mid-edit, which froze running chats with
// no error anywhere. Rebuild to change the UI: that is a deliberate step.
fn web_asset(mime: &'static str, embedded: &'static str) -> Response {
    ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "no-store")], embedded).into_response()
}

async fn index() -> Response {
    web_asset("text/html; charset=utf-8", include_str!("../web/index.html"))
}

async fn icon_svg() -> Response {
    (
        [
            (header::CONTENT_TYPE, "image/svg+xml"),
            (header::CACHE_CONTROL, "public, max-age=86400"),
        ],
        include_str!("../web/icon.svg"),
    )
        .into_response()
}

async fn icon_png() -> Response {
    (
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "public, max-age=86400"),
        ],
        &include_bytes!("../web/icon-180.png")[..],
    )
        .into_response()
}

async fn css() -> Response {
    web_asset("text/css; charset=utf-8", include_str!("../web/app.css"))
}

async fn js() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/app.js"))
}

async fn stream_md() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/stream-md.js"))
}

async fn i18n() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/i18n.js"))
}

async fn marked() -> Response {
    (
        [(header::CONTENT_TYPE, "application/javascript; charset=utf-8")],
        include_str!("../web/marked.min.js"),
    )
        .into_response()
}

async fn purify() -> Response {
    (
        [(header::CONTENT_TYPE, "application/javascript; charset=utf-8")],
        include_str!("../web/purify.min.js"),
    )
        .into_response()
}

async fn format_js() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/format.js"))
}

async fn commands_js() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/commands.js"))
}

async fn file_links_js() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/file-links.js"))
}

async fn ps_js() -> Response {
    web_asset("application/javascript; charset=utf-8", include_str!("../web/ps.js"))
}

async fn local_image(State(app): State<App>, Query(q): Query<LocalImageQuery>) -> Response {
    if q.token.as_deref() != Some(app.token.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let raw = q.path.as_deref().unwrap_or_default().trim();
    if raw.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let expanded = expand_home_path(raw);
    let candidate = if expanded.is_absolute() {
        expanded
    } else {
        let base = q
            .cwd
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(app.cwd.as_str()));
        base.join(expanded)
    };
    let Ok(want) = std::fs::canonicalize(&candidate) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = std::fs::metadata(&want) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !meta.is_file() || meta.len() > 12 * 1024 * 1024 {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Ok(bytes) = std::fs::read(&want) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let ext = want
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let Some(mime) = image_mime(&bytes, &ext) else {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    };
    (
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            ),
        ],
        bytes,
    )
        .into_response()
}

async fn tool_image(AxPath(name): AxPath<String>) -> Response {
    // Hashed names only; never let the URL walk outside the cache.
    if name.contains('/') || name.contains('\\') || name.starts_with('.') || name.len() > 80 {
        return StatusCode::NOT_FOUND.into_response();
    }
    let path = home().join(".cache/omp-web/tool-images").join(&name);
    let Ok(bytes) = std::fs::read(&path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime = match path.extension().and_then(|e| e.to_str()).unwrap_or_default() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => "image/png",
    };
    (
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            ),
        ],
        bytes,
    )
        .into_response()
}

async fn font(AxPath(name): AxPath<String>) -> Response {
    let data: &'static [u8] = match name.as_str() {
        "BeVietnamPro-Regular.ttf" => include_bytes!("../web/fonts/BeVietnamPro-Regular.ttf"),
        "BeVietnamPro-Medium.ttf" => include_bytes!("../web/fonts/BeVietnamPro-Medium.ttf"),
        "BeVietnamPro-SemiBold.ttf" => include_bytes!("../web/fonts/BeVietnamPro-SemiBold.ttf"),
        "BeVietnamPro-Bold.ttf" => include_bytes!("../web/fonts/BeVietnamPro-Bold.ttf"),
        "Sono-400.ttf" => include_bytes!("../web/fonts/Sono-400.ttf"),
        "Sono-500.ttf" => include_bytes!("../web/fonts/Sono-500.ttf"),
        "Sono-600.ttf" => include_bytes!("../web/fonts/Sono-600.ttf"),
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    (
        [
            (header::CONTENT_TYPE, "font/ttf"),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        ],
        data,
    )
        .into_response()
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(app): State<App>,
    Query(q): Query<WsQuery>,
) -> Response {
    if q.token.as_deref() != Some(app.token.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.on_upgrade(move |socket| handle_socket(socket, app))
}

async fn handle_socket(socket: WebSocket, app: App) {
    static NEXT_CONN: AtomicU64 = AtomicU64::new(1);
    let conn = NEXT_CONN.fetch_add(1, Ordering::Relaxed);
    let (mut sender, mut receiver) = socket.split();
    let (tx, mut rx) = unbounded_channel::<Value>();
    let mut session: Option<Session> = None;

    // Parked children outlive a reload, not the user's attention: drop the ones
    // whose child already exited so a dead chat cannot answer a later resume.
    // A parked child whose browser never came back would otherwise stream into
    // `buffer` forever, so anything abandoned for idleness is reaped too.
    {
        let mut parked = app.parked.lock().unwrap();
        parked.retain(|_, s| s.is_alive() && !s.abandoned());
    }
    send_sessions(&tx, &app.meta);
    let _ = tx.send(json!({"type": "hello", "cwd": app.cwd.as_str()}));

    loop {
        tokio::select! {
            event = rx.recv() => {
                let Some(mut v) = event else { break };
                if v["__session_event"] == true {
                    let sid = v["__sid"].as_u64();
                    if let Some(obj) = v.as_object_mut() {
                        obj.remove("__session_event");
                        obj.remove("__sid");
                    }
                    if let Some(s) = session.as_mut() {
                        if sid == Some(s.id) {
                            process_child_event(s, v, &tx, &app.turns);
                        }
                    }
                    continue;
                }
                if sender.send(Message::Text(v.to_string().into())).await.is_err() {
                    break;
                }
            }
            incoming = receiver.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        handle_command(text.as_str(), &app, conn, &mut session, &tx).await;
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
    if let Some(mut s) = session.take() {
        // A reload must not cancel the turn or pause an active goal. Busy or goal
        // sessions stay alive for the reconnect grace; ordinary idle chats drop.
        if (s.busy || *s.turn_open.lock().unwrap() || s.goal_active) && !s.ended {
            s.detach(conn);
            let key = s.park_key();
            let mut parked = app.parked.lock().unwrap();
            // Same chat reconnecting twice: keep the newest child only.
            parked.insert(key, s);
        }
    }
    let mut owners = app.owners.lock().unwrap();
    owners.retain(|_, owner| *owner != conn);
}

async fn handle_command(
    cmd: &str,
    app: &App,
    conn: u64,
    session: &mut Option<Session>,
    tx: &UnboundedSender<Value>,
) {
    let Ok(v) = serde_json::from_str::<Value>(cmd) else {
        let _ = tx.send(json!({"type": "error", "message": "bad json"}));
        return;
    };
    match v["type"].as_str().unwrap_or_default() {
        "new" => {
            // A reload of an unsaved chat re-sends "new"; if its turn is still
            // running, adopt the parked child instead of spawning a second agent.
            if let Some(mut s) = app.parked.lock().unwrap().remove(&format!("sid:{}", v["parkedId"].as_u64().unwrap_or(0))) {
                // A parked child can die while nobody watches. Adopting its husk
                // would hand the page a socket that never produces another event.
                if s.is_alive() {
                    // Announce the adoption before replaying the backlog so the
                    // page knows whether a turn is still running before it sees
                    // any buffered `ready`/`prompt_result` event.
                    let _ = tx.send(json!({"type": "session_started", "cwd": s.cwd, "sid": s.id, "adopted": true}));
                    let _ = tx.send(json!({"type": "reattached", "busy": s.busy, "startedAt": s.started_at_ms()}));
                    s.attach(tx.clone(), conn);
                    *session = Some(s);
                    return;
                }
                drop(s);
            }
            *session = None;
            let cwd = v["cwd"].as_str().filter(|c| !c.is_empty()).unwrap_or(&app.cwd);
            // Extra omp startup arguments from the web session-options dialog,
            // in order (a flag is followed by its value when it takes one).
            let extra: Vec<String> = v["args"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str())
                        .filter(|s| !s.is_empty() && s.len() < 512)
                        .take(64)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            match spawn_session(cwd, None, None, &extra, tx.clone(), app.owners.clone(), conn, app.turns.clone()) {
                Ok(s) => {
                    let _ = tx.send(json!({"type": "session_started", "cwd": s.cwd, "sid": s.id}));
                    *session = Some(s);
                }
                Err(e) => {
                    let _ = tx.send(json!({"type": "error", "message": e}));
                }
            }
        }
        "resume" => {
            let Some(path) = v["path"].as_str().filter(|p| !p.is_empty()) else {
                return;
            };
            // Validate before touching the file: the parked lookup reads a session
            // record from whatever path the client sent, so the store check has to
            // come first, not after it.
            if !inside_sessions(path) {
                let _ = tx.send(json!({"type": "error", "message": "session path outside store"}));
                return;
            }
            // A reload of a running chat: the child is parked, not dead. Attach to
            // it and replay the events the page missed, instead of resuming a copy.
            let key = format!("path:{}", session_owner_key(Path::new(path)));
            // Take it out before awaiting: a MutexGuard may not cross an await.
            let parked_s = app.parked.lock().unwrap().remove(&key);
            if let Some(mut s) = parked_s {
                if s.is_alive() {
                    // The page reloaded, so it has no DOM: rebuild from the transcript
                    // first, then replay the live turn's events on top.
                    // Rebuilding a long transcript parses megabytes; keep that off
                    // the socket loop or every other tab stalls while it opens.
                    let hp = PathBuf::from(path);
                    let hp_read = hp.clone();
                    let mut history = tokio::task::spawn_blocking(move || history_messages(&hp_read))
                        .await
                        .unwrap_or_default();
                    // omp writes the prompt at turn start and completed assistant/tool
                    // rows as the turn runs, so a reload mid-turn may have the current
                    // prompt many rows above the tail (or not on disk yet). Its early
                    // live events are gone with the closed socket and are not in the
                    // backlog, so restore the prompt from the parked session when needed.
                    if s.busy && !s.turn_prompt.trim().is_empty() {
                        let full = s.turn_prompt.trim().to_string();
                        let (body, _) = split_prompt_attachments(&full);
                        let text = body.trim().to_string();
                        let fresh = std::fs::metadata(&hp)
                            .and_then(|m| m.modified())
                            .ok()
                            .zip(s.turn_prompt_at)
                            .is_some_and(|(m, t)| m + Duration::from_secs(1) >= t);
                        if turn_prompt_missing(&history, &text, fresh) {
                            let mut row = json!({"role": "user", "text": text});
                            if !s.turn_attachments.is_empty() {
                                row["attachments"] = Value::Array(s.turn_attachments.clone());
                            }
                            history.push(row);
                        }
                    }
                    let _ = tx.send(json!({
                        "type": "history",
                        "adopted": true,
                        "messages": history,
                        "path": path,
                        "title": if s.title.is_empty() { "New chat".to_string() } else { s.title.clone() },
                    }));
                    let _ = tx.send(json!({
                        "type": "session",
                        "path": s.path,
                        "title": if s.title.is_empty() { "New chat".to_string() } else { s.title.clone() },
                        "cwd": s.cwd,
                    }));
                    let _ = tx.send(json!({"type": "reattached", "busy": s.busy, "startedAt": s.started_at_ms()}));
                    // Replay the buffered turn only after the page has the
                    // running/busy state, so a restored queue is not drained
                    // by a buffered `ready` before the turn's end arrives.
                    s.attach(tx.clone(), conn);
                    *session = Some(s);
                    return;
                }
                // A parked child can die while nobody watches; resume a fresh copy
                // instead of handing the page a socket that never speaks again.
                drop(s);
            }
            let normalized_path = display_path(Path::new(path));
            let path = normalized_path.as_str();
            let p = PathBuf::from(path);
            // Refuse what omp cannot resume, with the actual cause: a missing
            // file is an untouched chat, not a corrupt one.
            if let Some(block) = resume_block(&p) {
                let (code, message) = match block {
                    ResumeBlock::Missing => (
                        "missing",
                        format!("Chat này chưa lưu ra đĩa nên không resume được: {path}"),
                    ),
                    ResumeBlock::NoHeader => (
                        "corrupt",
                        format!(
                            "Session này bị hỏng phần header (thiếu record \"session\") nên không resume được: {path}"
                        ),
                    ),
                };
                let _ = tx.send(json!({
                    "type": "unresumable",
                    "path": path,
                    "code": code,
                    "message": message,
                }));
                return;
            }
            let owner_key = session_owner_key(&p);
            // Reserve the lease now: the awaits below give a second socket a
            // window to pass the same check and spawn a duplicate agent on this
            // file. Released again on every failure path.
            {
                let mut owners = app.owners.lock().unwrap();
                if let Some(owner) = owners.get(&owner_key).copied() {
                    let msg = if owner == conn {
                        "Session này đang mở trong một tab khác của cửa sổ omp-web. Chuyển sang tab đó rồi đóng nó nếu muốn mở lại."
                    } else {
                        "Session này đang mở trong một cửa sổ omp-web khác. Đóng tab đó rồi mở lại để tránh tạo bản sao."
                    };
                    let _ = tx.send(json!({"type": "error", "message": msg}));
                    return;
                }
                owners.insert(owner_key.clone(), conn);
            }
            let sid = session_id(&p);
            if !sid.is_empty() {
                let id = sid.clone();
                // `omp session lease` starts a process; never do that on the loop.
                let held = tokio::task::spawn_blocking(move || held_ids(std::slice::from_ref(&id)))
                    .await
                    .unwrap_or_default();
                if held.contains(&sid) {
                    let mut owners = app.owners.lock().unwrap();
                    if owners.get(&owner_key) == Some(&conn) {
                        owners.remove(&owner_key);
                    }
                    let _ = tx.send(json!({
                        "type": "error",
                        "message": "Session này đang mở trong một omp khác. Đóng nó ở đó rồi mở lại để tránh tạo bản sao.",
                    }));
                    return;
                }
            }
            let cwd = session_cwd(&p);
            let title = session_label(&p).trim().to_string();
            let title = if title.is_empty() { "Untitled".to_string() } else { title };
            let hp = p.clone();
            let history = tokio::task::spawn_blocking(move || history_messages(&hp))
                .await
                .unwrap_or_default();
            // omp's RPC thread resume pauses an active goal unless the caller asks
            // to preserve it; --resume has no such flag. Restore it here after the
            // child starts so F5/server restarts keep the goal running instead of
            // flipping the bar to paused (the engine persists the transient pause).
            let restore_goal = goal_active_in_history(&history);
            let _ = tx.send(json!({
                "type": "history",
                "messages": history,
                "path": path,
                "title": title,
            }));
            *session = None;
            match spawn_session(&cwd, Some(path), None, &[], tx.clone(), app.owners.clone(), conn, app.turns.clone()) {
                Ok(mut s) => {
                    s.path = Some(path.into());
                    s.title = title.clone();
                    s.goal_active = restore_goal;
                    s.restore_active_goal = restore_goal;
                    s.claim(&owner_key);
                    let _ = tx.send(json!({
                        "type": "session",
                        "path": path,
                        "title": title,
                        "cwd": cwd,
                        "thread": session_thread(&p),
                    }));
                    *session = Some(s);
                }
                Err(e) => {
                    let mut owners = app.owners.lock().unwrap();
                    if owners.get(&owner_key) == Some(&conn) {
                        owners.remove(&owner_key);
                    }
                    let _ = tx.send(json!({"type": "error", "message": e}));
                }
            }
        }
        "prompt" => {
            let mut text = v["text"].as_str().unwrap_or_default().trim().to_string();
            let images = v["images"].as_array().cloned().unwrap_or_default();
            let files = v["files"].as_array().cloned().unwrap_or_default();
            if text.is_empty() && images.is_empty() && files.is_empty() {
                return;
            }
            if !files.is_empty() {
                text.push_str("\n\nAttached files (local paths; inspect them with your tools):");
                for file in &files {
                    if let Some(path) = file["path"].as_str().filter(|p| !p.is_empty()) {
                        let name = file["name"].as_str().unwrap_or_default();
                        text.push_str(&format!("\n- {name}: {path}"));
                    }
                }
            }
            if text.trim().is_empty() {
                text = "Please inspect the attached content.".into();
            }
            let Some(s) = session.as_mut() else {
                let _ = tx.send(json!({"type": "error", "message": "no session"}));
                return;
            };
            let busy = s.busy;
            s.turn_prompt = text.clone();
            s.turn_prompt_at = Some(SystemTime::now());
            let mut turn_attachments = Vec::new();
            for im in &images {
                let Some(data) = im["data"].as_str() else { continue };
                let mime = im["mimeType"].as_str().unwrap_or("image/png");
                let Some(url) = store_tool_image(data, mime) else { continue };
                turn_attachments.push(json!({
                    "id": "",
                    "name": "image",
                    "mime": mime,
                    "size": 0,
                    "kind": "image",
                    "status": "ready",
                    "preview": url,
                }));
            }
            for file in &files {
                let Some(path) = file["path"].as_str().filter(|p| !p.is_empty()) else { continue };
                let name = file["name"].as_str().unwrap_or("file").to_string();
                let mime = image_name_mime(&name);
                turn_attachments.push(json!({
                    "id": "",
                    "name": name,
                    "mime": mime.unwrap_or("application/octet-stream"),
                    "size": 0,
                    "kind": if mime.is_some() { "image" } else { "file" },
                    "status": "ready",
                    "path": path,
                }));
            }
            s.turn_attachments = turn_attachments;
            let mut msg = json!({"type": "prompt", "message": text});
            if !images.is_empty() {
                msg["images"] = Value::Array(images);
            }
            if busy {
                msg["streamingBehavior"] = json!(match v["streamingBehavior"].as_str() {
                    Some("steer") => "steer",
                    _ => "followUp",
                });
            }
            // Open the turn before sending: a prompt that fails or runs locally
            // answers almost at once, and a reader that closes the turn first
            // would leave the count open forever.
            s.busy = true;
            set_turn(&s.turn_open, &app.turns, true);
            s.rpc(msg);
            let _ = tx.send(json!({"type": "prompt_sent"}));
        }
        "abort" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({"type": "abort"}));
            }
        }
        "ui_response" => {
            // omp asks the host to answer an extension dialog (including a tool
            // approval: --mode rpc sends a `select` and waits). Forward our answer.
            if let Some(s) = session.as_mut() {
                let mut reply = v["request"].clone();
                if reply["type"] != "extension_ui_response" {
                    reply["type"] = json!("extension_ui_response");
                }
                s.rpc(reply);
            }
        }
        "list" => send_sessions(tx, &app.meta),
        // Settings reads: what this machine has installed (MCP servers, skills).
        "settings" => {
            let op = v["op"].as_str().unwrap_or_default().to_string();
            let tx = tx.clone();
            tokio::task::spawn_blocking(move || {
                let _ = tx.send(settings_reply(&op));
            });
        }
        // Read-only workspace panel: file tree, file preview, git diff. Kept off the
        // agent's RPC on purpose — it is the host looking at the folder, not the model.
        // Daemon-supervised background processes (`omp ps`). Kept on spawn_blocking
        // so a slow CLI never stalls the socket; arguments are passed as argv (no
        // shell), validated, and scoped to the active chat folder or --all.
        "ps_list" => {
            let all = v["all"].as_bool().unwrap_or(false);
            let cwd = ps_target_cwd(&v, session.as_ref(), &app);
            let tx = tx.clone();
            tokio::task::spawn_blocking(move || {
                let _ = tx.send(ps_list_reply(&cwd, all));
            });
        }
        "ps_logs" => {
            let Some(name) = ps_unit_name(v["name"].as_str().unwrap_or_default()) else {
                let _ = tx.send(json!({"type": "ps_logs_result", "ok": false, "message": "invalid unit"}));
                return;
            };
            let lines = v["lines"].as_u64().unwrap_or(300).clamp(1, 1000) as u32;
            let cwd = ps_target_cwd(&v, session.as_ref(), &app);
            let tx = tx.clone();
            tokio::task::spawn_blocking(move || {
                let _ = tx.send(ps_logs_reply(&cwd, &name, lines));
            });
        }
        "ps_action" => {
            let action = v["action"].as_str().unwrap_or_default();
            let Some(name) = ps_unit_name(v["name"].as_str().unwrap_or_default()) else {
                let _ = tx.send(json!({"type": "ps_action_result", "ok": false, "action": action, "message": "invalid unit"}));
                return;
            };
            let mut value: Option<String> = None;
            match action {
                "stop" | "kill" | "restart" => {}
                "send" => match ps_input_value(v["value"].as_str().unwrap_or_default()) {
                    Some(s) => value = Some(s),
                    None => {
                        let _ = tx.send(json!({"type": "ps_action_result", "ok": false, "action": action, "name": name, "message": "invalid input"}));
                        return;
                    }
                },
                "mode" => match v["value"].as_str().unwrap_or_default() {
                    "persist" | "session" | "detached" => value = Some(v["value"].as_str().unwrap_or_default().to_string()),
                    _ => {
                        let _ = tx.send(json!({"type": "ps_action_result", "ok": false, "action": action, "name": name, "message": "invalid mode"}));
                        return;
                    }
                },
                _ => {
                    let _ = tx.send(json!({"type": "ps_action_result", "ok": false, "action": action, "name": name, "message": "unknown action"}));
                    return;
                }
            }
            let cwd = ps_target_cwd(&v, session.as_ref(), &app);
            let action = action.to_string();
            let tx = tx.clone();
            tokio::task::spawn_blocking(move || {
                let _ = tx.send(ps_action_reply(&cwd, &action, &name, value.as_deref()));
            });
        }
        "panel" => {
            let cwd = v["cwd"]
                .as_str()
                .filter(|c| !c.is_empty())
                .map(str::to_string)
                .or_else(|| session.as_ref().map(|s| s.cwd.clone()))
                .unwrap_or_else(|| app.cwd.as_str().to_string());
            let req = json!({
                "op": v["op"].as_str().unwrap_or_default(),
                "cwd": cwd,
                "path": v["path"].as_str().unwrap_or_default(),
                "max": v["max"].as_u64().unwrap_or(0),
            });
            let tx = tx.clone();
            tokio::task::spawn_blocking(move || {
                let _ = tx.send(panel_reply(&req));
            });
        }
        "state" => {
            if let Some(s) = session.as_mut() {
                s.request_state();
            }
        }
        "models" => {
            let Some(s) = session.as_mut() else { return };
            let query = v["query"].as_str().unwrap_or_default();
            s.rpc(json!({
                "id": "model-picker",
                "type": "get_model_picker",
                "query": query,
                "limit": 500,
            }));
        }
        "model" => {
            if let Some(s) = session.as_mut() {
                // Forget the old model's levels until get_state confirms the new
                // model's list; effort commands in between are rejected.
                s.efforts.clear();
                s.efforts_known = false;
                s.rpc(json!({
                    "type": "set_model",
                    "provider": v["provider"].as_str().unwrap_or_default(),
                    "modelId": v["modelId"].as_str().unwrap_or_default(),
                }));
                s.request_state();
            }
        }
        // RPC has no model-refresh command, so ask the in-process extension to
        // refresh its provider; the id comes back on prompt_result when it ends.
        "refresh_models" => {
            let Some(s) = session.as_mut() else { return };
            let provider = v["provider"].as_str().unwrap_or_default().trim();
            let id = v["id"].as_str().unwrap_or_default().trim();
            let valid = !provider.is_empty()
                && provider
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
            if id.is_empty() || !valid {
                let _ = tx.send(json!({
                    "type": "models_refresh_failed",
                    "id": id,
                    "message": "invalid provider",
                }));
                return;
            }
            s.rpc(json!({
                "id": id,
                "type": "prompt",
                "message": format!("/refresh-models {provider}"),
            }));
        }
        "effort" => {
            if let Some(s) = session.as_mut() {
                let level = v["level"].as_str().unwrap_or_default();
                if !effort_allowed(s.efforts_known, &s.efforts, level) {
                    let _ = tx.send(json!({
                        "type": "error",
                        "message": format!("effort '{level}' is not supported by this model"),
                    }));
                    return;
                }
                s.rpc(json!({
                    "type": "set_thinking_level",
                    "level": level,
                }));
                s.request_state();
            }
        }
        "commands" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({"id": "commands", "type": "get_available_commands"}));
            }
        }
        "subagents" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({"id": "subagents", "type": "get_subagents"}));
            }
        }
        "goal" => {
            let Some(s) = session.as_mut() else { return };
            let op = v["op"].as_str().unwrap_or_default();
            if !matches!(op, "get" | "create" | "resume" | "pause" | "drop") {
                let _ = tx.send(json!({
                    "type": "goal_result",
                    "ok": false,
                    "message": format!("unknown goal action: {op}"),
                }));
                return;
            }
            let mut msg = json!({"id": "goal", "type": "goal", "op": op});
            if let Some(objective) = v["objective"].as_str().filter(|s| !s.trim().is_empty()) {
                msg["objective"] = json!(objective.trim());
            }
            if let Some(budget) = v["token_budget"].as_u64().filter(|b| *b > 0) {
                msg["token_budget"] = json!(budget);
            }
            s.rpc(msg);
        }
        "cancel_subagent" => {
            let Some(s) = session.as_mut() else { return };
            let id = v["subagentId"].as_str().unwrap_or_default();
            if id.is_empty() {
                return;
            }
            s.rpc(json!({"id": "cancel-subagent", "type": "cancel_subagent", "subagentId": id}));
        }
        "agent_setting" => {
            let Some(s) = session.as_mut() else { return };
            let key = v["key"].as_str().unwrap_or_default();
            let bool_value = v["value"].as_bool().unwrap_or(false);
            let text_value = v["value"].as_str().unwrap_or_default();
            let msg = match key {
                "fast" => json!({"type": "set_fast_mode", "enabled": bool_value}),
                "slow" => json!({"type": "set_slow_mode", "enabled": bool_value}),
                "auto_compaction" => json!({"type": "set_auto_compaction", "enabled": bool_value}),
                "auto_retry" => json!({"type": "set_auto_retry", "enabled": bool_value}),
                "steering_mode" => json!({"type": "set_steering_mode", "mode": text_value}),
                "follow_up_mode" => json!({"type": "set_follow_up_mode", "mode": text_value}),
                "interrupt_mode" => json!({"type": "set_interrupt_mode", "mode": text_value}),
                _ => return,
            };
            s.rpc(msg);
            s.request_state();
        }
        "clear_context" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({"id": "clear", "type": "clear_context"}));
            }
        }
        "upload" => {
            let id = v["id"].as_str().unwrap_or_default().to_string();
            let name = v["name"].as_str().unwrap_or("file").to_string();
            let mime = v["mime"].as_str().unwrap_or("application/octet-stream").to_string();
            let Some(data) = v["data"].as_str() else {
                let _ = tx.send(json!({"type": "upload_failed", "id": id, "message": "no data"}));
                return;
            };
            if data.len() > 28_000_000 {
                let _ = tx.send(json!({"type": "upload_failed", "id": id, "message": "file is larger than 20 MB"}));
                return;
            }
            let owner = upload_owner(session.as_ref(), conn);
            match save_upload(&id, &name, &mime, data, &owner) {
                Ok(path) => {
                    let _ = tx.send(json!({
                        "type": "uploaded", "id": id, "path": path,
                        "name": name, "mime": mime,
                    }));
                }
                Err(e) => {
                    let _ = tx.send(json!({"type": "upload_failed", "id": id, "message": e}));
                }
            }
        }
        "delete_upload" => {
            let path = v["path"].as_str().unwrap_or_default();
            let _ = delete_upload_path(path);
        }
        "cleanup_uploads" => {
            let owner = upload_owner(session.as_ref(), conn);
            cleanup_upload_owner(&owner);
            let _ = tx.send(json!({"type": "uploads_cleaned"}));
        }
        "attach_path" => {
            let id = v["id"].as_str().unwrap_or_default().to_string();
            match describe_local_path(v["path"].as_str().unwrap_or_default()) {
                Ok(info) => {
                    let _ = tx.send(json!({
                        "type": "path_attached",
                        "id": id,
                        "path": info.path,
                        "name": info.name,
                        "size": info.size,
                        "isDir": info.is_dir,
                    }));
                }
                Err(err) => {
                    let _ = tx.send(json!({
                        "type": "path_attach_failed",
                        "id": id,
                        "code": err.code,
                        "message": err.message,
                    }));
                }
            }
        }
        "remove_queued" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({
                    "type": "remove_queued_message",
                    "message": v["message"].as_str().unwrap_or_default(),
                    "queue": if v["queue"].as_str() == Some("steering") { "steering" } else { "followUp" },
                }));
            }
        }
        "list_dirs" => list_dirs(v["path"].as_str().unwrap_or_default(), tx),
        "rename" => {
            let Some(raw_path) = v["path"].as_str().filter(|p| inside_sessions(p)) else { return };
            let path = display_path(Path::new(raw_path));
            let path = path.as_str();
            let title = v["title"].as_str().unwrap_or_default().trim().to_string();
            if title.is_empty() {
                return;
            }
            // Rewriting a long transcript is a full read+write; keep it off the loop.
            let file = PathBuf::from(path);
            let new_title = title.clone();
            let res = tokio::task::spawn_blocking(move || rename_session(&file, &new_title)).await;
            match res {
                Ok(Ok(())) => {
                    let _ = tx.send(json!({"type": "renamed", "path": path, "title": title}));
                    send_sessions(tx, &app.meta);
                }
                Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {
                    // A fresh chat has a sessionFile path before omp writes the
                    // file (the transcript is written at the end of the first
                    // turn). Hold the title and write it once the file exists.
                    if let Some(s) = session.as_mut() {
                        s.title = title.clone();
                        s.pending_title = Some(title.clone());
                        let _ = tx.send(json!({"type": "renamed", "path": path, "title": title}));
                    } else {
                        let _ = tx.send(json!({"type": "error", "message": format!("rename: {e}")}));
                    }
                }
                Ok(Err(e)) => {
                    let _ = tx.send(json!({"type": "error", "message": format!("rename: {e}")}));
                }
                Err(e) => {
                    let _ = tx.send(json!({"type": "error", "message": format!("rename: {e}")}));
                }
            }
        }
        "trash" => {
            let Some(raw_path) = v["path"].as_str().filter(|p| inside_sessions(p)) else {
                let owner = upload_owner(session.as_ref(), conn);
                cleanup_upload_owner(&owner);
                let _ = tx.send(json!({"type": "trashed", "path": v["path"].clone()}));
                return;
            };
            let path = display_path(Path::new(raw_path));
            match trash_session(Path::new(&path)) {
                Ok(target) => {
                    cleanup_session_uploads(&target, &path);
                    if let Some(s) = session.as_ref() {
                        // Only clean the connection's owner when that session is
                        // the one being deleted (its path is not yet known or
                        // matches); a saved row deleted from another chat's tab
                        // must not clear the tab's own uploads.
                        let same = s.path.as_deref() == Some(path.as_str()) || s.path.is_none();
                        if same && s.upload_owner != path {
                            cleanup_upload_owner(&s.upload_owner);
                        }
                    }
                    let _ = tx.send(json!({"type": "trashed", "path": path}));
                    send_sessions(tx, &app.meta);
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    // A synthetic/live chat can be deleted before omp has written
                    // its transcript; still clear the upload cache owned by its
                    // session path (not by whichever tab sent the command).
                    cleanup_upload_owner(&path);
                    if let Some(s) = session.as_ref() {
                        let same = s.path.as_deref() == Some(path.as_str()) || s.path.is_none();
                        if same && s.upload_owner != path {
                            cleanup_upload_owner(&s.upload_owner);
                        }
                    }
                    let _ = tx.send(json!({"type": "trashed", "path": path}));
                    send_sessions(tx, &app.meta);
                }
                Err(e) => {
                    let _ = tx.send(json!({"type": "error", "message": format!("trash: {e}")}));
                }
            }
        }
        "update_check" => check_update(tx),
        "update_run" => run_update(v["layer"].as_str().unwrap_or_default(), app.port, app.turns.clone(), tx),
        "restart_server" => {
            if app.turns.any() {
                let _ = tx.send(json!({
                    "type": "restart_result",
                    "ok": false,
                    "detail": "Có phiên omp đang chạy — đợi lượt xong rồi bấm Khởi động lại omp-web.",
                }));
            } else {
                let _ = tx.send(json!({"type": "restart_result", "ok": true}));
                spawn_restart(app.port);
            }
        }
        _ => {}
    }
}

// One scan at a time: a turn fires this on start and on finish, and every open
// tab runs its own. Without the single-flight the same 70 MB of session files is
// re-read concurrently and the whole UI stutters.
static SCAN_LOCK: Mutex<()> = Mutex::new(());

fn send_sessions(tx: &UnboundedSender<Value>, cache: &Arc<Mutex<HashMap<PathBuf, (u64, u64, Value)>>>) {
    let tx = tx.clone();
    let cache = cache.clone();
    tokio::task::spawn_blocking(move || {
        let scanned = {
            let _guard = SCAN_LOCK.lock().unwrap();
            scan_sessions(&cache)
        };
        // `complete: false` means the store could not be read at all. The page must
        // not treat an unreadable directory as "every file is gone" and mark live
        // chats as unsaved; an empty-but-readable store is a real empty store.
        match scanned {
            Some(items) => {
                let _ = tx.send(json!({"type": "sessions", "items": items, "complete": true}));
            }
            None => {
                let _ = tx.send(json!({"type": "sessions", "items": [], "complete": false}));
            }
        }
    });
}

static NEXT_SESSION: AtomicU64 = AtomicU64::new(1);

// Every live child, so a stopped server can take them down with it. A SIGTERM
// skips destructors, and an orphaned `omp --mode rpc` keeps its session lease and
// keeps writing the transcript; `omp-web stop` must not leave those behind.
static CHILDREN: LazyLock<Mutex<HashMap<u64, u32>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn kill_children() {
    let pids: Vec<u32> = CHILDREN.lock().unwrap().drain().map(|(_, pid)| pid).collect();
    for pid in &pids {
        #[cfg(unix)]
        {
            let _ = Command::new("kill").arg("-TERM").arg(pid.to_string()).status();
        }
        #[cfg(windows)]
        {
            let _ = Command::new("taskkill").args(["/PID", &pid.to_string()]).status();
        }
        #[cfg(not(any(unix, windows)))]
        {
            let _ = pid;
        }
    }
    // A child that ignores SIGTERM would keep the session lease and the transcript
    // open after its server is gone. TERM first, then KILL whatever survives.
    if !pids.is_empty() {
        std::thread::sleep(Duration::from_millis(400));
        for pid in &pids {
            #[cfg(unix)]
            {
                let _ = Command::new("kill").arg("-KILL").arg(pid.to_string()).status();
            }
            #[cfg(windows)]
            {
                let _ = Command::new("taskkill")
                    .args(["/F", "/PID", &pid.to_string()])
                    .status();
            }
        }
    }
}

fn watch_shutdown() {
    tokio::spawn(async {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{signal, SignalKind};
            let mut term = match signal(SignalKind::terminate()) {
                Ok(s) => s,
                Err(_) => return,
            };
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = term.recv() => {}
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
        }
        kill_children();
        std::process::exit(0);
    });
}

struct Session {
    id: u64,
    child: Option<Child>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    // Child events land here first. While no browser is attached they pile up in
    // `buffer` (the reader keeps draining stdout, so the child never blocks); a
    // reattached socket flushes the backlog and streams live from `sink`.
    sink: Arc<Mutex<Option<UnboundedSender<Value>>>>,
    buffer: Arc<Mutex<VecDeque<Value>>>,
    // Last time a browser was attached; drives the abandoned-child reaper.
    last_attached: Arc<Mutex<Instant>>,
    cwd: String,
    path: Option<String>,
    // Cache uploads are grouped by this key. A fresh chat does not know its
    // sessionFile until omp answers get_state; until then the connection id is
    // used, with the old owner recorded as an alias once the path arrives.
    upload_owner: String,
    title: String,
    // A rename can arrive before omp writes the transcript file (it reports the
    // sessionFile path at startup, but writes the file at the end of the first
    // turn). Hold the title here and write it once the file exists.
    pending_title: Option<String>,
    // The text of the turn in flight. omp writes the prompt at turn start, but a
    // reload can arrive before that record or after many incremental rows; the
    // parked session keeps the text and when it was sent as a tiebreaker.
    turn_prompt: String,
    turn_prompt_at: Option<SystemTime>,
    // Attachments of the turn in flight, rebuilt into a reloaded history row when
    // omp has not written the prompt record yet.
    turn_attachments: Vec<Value>,
    // Supported reasoning levels from the last get_state: a model with no effort
    // support reports an empty list (efforts_known = true). Unsupported levels are
    // rejected here so a stale page cannot set one; the engine also clamps, but
    // wrong levels can still cost tokens or fail provider validation.
    efforts: Vec<String>,
    efforts_known: bool,
    busy: bool,
    // Last state reported by the engine: an active goal must keep a parked child
    // alive and be restored when `--resume` recycles it.
    goal_active: bool,
    restore_active_goal: bool,
    restore_goal_sent: bool,
    // The same answer from the reader thread, which keeps watching stdout while the
    // session is parked. `busy` cannot update then (the pump only runs with a socket),
    // so the reaper must read this or a parked turn that finished would look busy
    // forever and hold the session for the whole ceiling.
    turn_open: Arc<Mutex<bool>>,
    ended: bool,
    // Last stderr lines of the child, so a refused resume can say why.
    exit_reason: Arc<Mutex<String>>,
    owners: Arc<Mutex<HashMap<String, u64>>>,
    conn: u64,
    owner_key: Option<String>,
}

impl Session {
    fn rpc(&self, v: Value) {
        let mut g = self.stdin.lock().unwrap();
        if let Some(stdin) = g.as_mut() {
            let _ = writeln!(stdin, "{v}");
            let _ = stdin.flush();
        }
    }

    fn request_state(&self) {
        self.rpc(json!({"id": "state", "type": "get_state"}));
    }

    // A parked child nobody reattached keeps running (and buffering) forever. An
    // idle one has nothing to preserve, so it goes after a reload's grace. One
    // running the user's turn is kept: killing it stops work nobody asked to stop
    // (a closed tab, a sleeping laptop, a dropped socket). `busy` is frozen while
    // parked, so the decision reads `turn_open`, which the reader thread keeps
    // current: a turn that ends on its own drops to the idle grace at once.
    fn abandoned(&self) -> bool {
        let idle = self.last_attached.lock().unwrap().elapsed();
        if *self.turn_open.lock().unwrap() {
            idle > PARK_BUSY_CEILING
        } else {
            idle > PARK_GRACE
        }
    }

    fn is_alive(&mut self) -> bool {
        if self.ended {
            return false;
        }
        match self.child.as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(None)),
            None => false,
        }
    }

    // Wall-clock start of the turn in flight, so a reloaded page resumes the
    // timer from the real start instead of restarting at zero.
    fn started_at_ms(&self) -> u64 {
        self.turn_prompt_at
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn park_key(&self) -> String {
        match self.path.as_deref() {
            Some(p) => format!("path:{}", session_owner_key(Path::new(p))),
            None => format!("sid:{}", self.id),
        }
    }

    // Stop routing child events to the closed socket; the reader keeps draining
    // stdout into `buffer` so the agent never blocks on a full pipe.
    // Keep the owner claim: the chat is still live, just unattended, and a second
    // window must not resume a copy while the child is parked. Stamp the moment
    // the browser left: the abandonment clock starts here, not at the last
    // (possibly hours-old) attach, or a chat closed mid-turn is reaped at once.
    fn detach(&mut self, _conn: u64) {
        *self.sink.lock().unwrap() = None;
        *self.last_attached.lock().unwrap() = Instant::now();
    }

    // Hand the parked session to a new socket and replay what it missed.
    fn attach(&mut self, tx: UnboundedSender<Value>, conn: u64) {
        let backlog = std::mem::take(&mut *self.buffer.lock().unwrap());
        for v in backlog {
            let _ = tx.send(v);
        }
        *self.sink.lock().unwrap() = Some(tx);
        *self.last_attached.lock().unwrap() = Instant::now();
        self.conn = conn;
        // The closed socket dropped its claim; this chat is live again, so hold
        // the lease or a second window can spawn a duplicate agent on the same file.
        if let Some(key) = self.owner_key.clone() {
            self.owners.lock().unwrap().insert(key, conn);
        }
        // The page reloaded: it has history and the replayed backlog, but no
        // model, effort or context usage. Only `get_state` carries those, and
        // nothing else asks for it on an adopted child, so the header would sit
        // on "default model" with an empty context badge for the whole chat.
        self.request_state();
        self.rpc(json!({"id": "subagents", "type": "get_subagents"}));
    }

    fn claim(&mut self, key: &str) {
        if self.owner_key.as_deref() == Some(key) {
            return;
        }
        self.release();
        self.owners.lock().unwrap().insert(key.to_string(), self.conn);
        self.owner_key = Some(key.to_string());
    }

    fn release(&mut self) {
        if let Some(key) = self.owner_key.take() {
            let mut owners = self.owners.lock().unwrap();
            if owners.get(&key) == Some(&self.conn) {
                owners.remove(&key);
            }
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.release();
        CHILDREN.lock().unwrap().remove(&self.id);
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        self.stdin.lock().unwrap().take();
    }
}

fn spawn_session(
    cwd: &str,
    resume: Option<&str>,
    model: Option<&str>,
    extra: &[String],
    tx: UnboundedSender<Value>,
    owners: Arc<Mutex<HashMap<String, u64>>>,
    conn: u64,
    turns: Arc<Turns>,
) -> Result<Session, String> {
    let bin = omp_bin();
    let mut cmd = Command::new(&bin);
    cmd.arg("--mode").arg("rpc");
    // Title is derived instantly from the goal objective / first prompt in the
    // bridge and UI; waiting for the model-based title generator leaves chats
    // "Untitled" and later renames them behind the reader's back. Manual renames
    // still write the title record.
    cmd.arg("--no-title");
    if let Some(p) = resume {
        cmd.arg("--resume").arg(p);
    }
    if let Some(m) = model.filter(|m| !m.is_empty()) {
        cmd.arg("--model").arg(m);
    }
    for flag in extra {
        cmd.arg(flag);
    }
    cmd.env("PWD", if cwd.is_empty() { "/" } else { cwd })
        .current_dir(if cwd.is_empty() { "/" } else { cwd })
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        // A refused resume (a corrupt session header, a missing model) exits in
        // milliseconds and explains itself only on stderr. Swallowing that left the
        // page with a bare "omp exited"; keep the last lines to report.
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("spawn {bin} in {}: {e}", if cwd.is_empty() { "/" } else { cwd }))?;
    let Some(out) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("omp stdout unavailable".into());
    };
    let err = child.stderr.take();
    let reason: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
    if let Some(pipe) = err {
        let reason = reason.clone();
        thread::spawn(move || {
            let mut buf = String::new();
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                // Keep the tail only: a stack trace's useful line is near the end.
                buf.push_str(&line);
                buf.push('\n');
                if buf.len() > 4000 {
                    let cut = buf.len() - 4000;
                    buf.drain(..cut);
                }
            }
            *reason.lock().unwrap() = buf;
        });
    }
    let handle = child.stdin.take();
    let stdin = Arc::new(Mutex::new(handle));
    let id = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
    CHILDREN.lock().unwrap().insert(id, child.id());
    let sink = Arc::new(Mutex::new(Some(tx)));
    let buffer: Arc<Mutex<VecDeque<Value>>> = Arc::new(Mutex::new(VecDeque::new()));
    let sink2 = sink.clone();
    let buffer2 = buffer.clone();
    let turn_open: Arc<Mutex<bool>> = Arc::new(Mutex::new(false));
    let turn_open2 = turn_open.clone();
    thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let Ok(mut v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v["type"] == "prompt_result" {
                set_turn(&turn_open2, &turns, false);
            }
            if let Some(obj) = v.as_object_mut() {
                obj.insert("__session_event".into(), json!(true));
                obj.insert("__sid".into(), json!(id));
            }
            deliver(&sink2, &buffer2, v);
        }
        // Child exited on its own or was reaped while parked: its turn is over.
        set_turn(&turn_open2, &turns, false);
        let eof = json!({"type": "__eof", "__session_event": true, "__sid": id});
        deliver(&sink2, &buffer2, eof);
    });
    let session = Session {
        id,
        child: Some(child),
        stdin,
        sink,
        buffer,
        last_attached: Arc::new(Mutex::new(Instant::now())),
        exit_reason: reason,
        cwd: if cwd.is_empty() { "/".into() } else { cwd.to_string() },
        path: resume.map(str::to_string),
        upload_owner: resume.map(str::to_string).unwrap_or_else(|| conn_owner(conn)),
        title: String::new(),
        pending_title: None,
        turn_prompt: String::new(),
        turn_prompt_at: None,
        turn_attachments: Vec::new(),
        efforts: Vec::new(),
        efforts_known: false,
        busy: false,
        goal_active: false,
        restore_active_goal: false,
        restore_goal_sent: false,
        turn_open,
        ended: false,
        owners,
        conn,
        owner_key: None,
    };
    Ok(session)
}

// A parked session keeps producing events; buffer them so a reloading page can
// replay the turn it missed, but cap the history so a long turn cannot balloon.
const PARK_BUFFER_LIMIT: usize = 4000;
// How long a parked child may wait for its browser back. An idle one is dropped
// fast (nothing to lose); a busy one is running the user's turn, so it gets hours
// — closing a tab or a sleeping laptop must never end a turn.
const PARK_GRACE: Duration = Duration::from_secs(60);
const PARK_BUSY_CEILING: Duration = Duration::from_secs(12 * 3600);

fn deliver(sink: &Arc<Mutex<Option<UnboundedSender<Value>>>>, buffer: &Arc<Mutex<VecDeque<Value>>>, v: Value) {
    let mut guard = sink.lock().unwrap();
    if let Some(tx) = guard.as_ref() {
        if tx.send(v.clone()).is_ok() {
            return;
        }
        // Receiver gone: fall through and park.
        *guard = None;
    }
    drop(guard);
    let mut buf = buffer.lock().unwrap();
    while buf.len() >= PARK_BUFFER_LIMIT {
        buf.pop_front();
    }
    buf.push_back(v);
}

// ── event pump ────────────────────────────────────────────────────────
// Kept as a separate function so the socket loop only dispatches events.
fn process_child_event(session: &mut Session, v: Value, tx: &UnboundedSender<Value>, turns: &Turns) {
    if v["type"] == "__eof" {
        session.ended = true;
        session.busy = false;
        set_turn(&session.turn_open, turns, false);
        // Give the stderr reader a beat to drain before the page asks why.
        std::thread::sleep(Duration::from_millis(60));
        let raw = session.exit_reason.lock().unwrap().clone();
        let _ = tx.send(json!({"type": "eof", "reason": summarize_exit(&raw)}));
        return;
    }
    match v["type"].as_str().unwrap_or_default() {
        "ready" | "session_ready" => {
            let _ = tx.send(v.clone());
            session.request_state();
            session.rpc(json!({"type": "set_subagent_subscription", "level": "progress"}));
            session.rpc(json!({"id": "subagents", "type": "get_subagents"}));
        }
        "response" if v["command"] == "get_state" => {
            let d = &v["data"];
            session.efforts = d["thinkingLevels"]
                .as_array()
                .map(|levels| {
                    levels
                        .iter()
                        .filter_map(|level| level.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            session.efforts_known = d["thinkingLevels"].is_array();
            if let Some(p) = d["sessionFile"].as_str().filter(|p| !p.is_empty()) {
                let p_norm = display_path(Path::new(p));
                if session.upload_owner != p_norm {
                    // Files already written keep their original path (the page
                    // holds that path for prompts and the X button); record the
                    // old owner as an alias so deleting the chat clears both.
                    record_upload_alias(&session.upload_owner, &p_norm);
                    session.upload_owner = p_norm.clone();
                }
                session.path = Some(p_norm);
                session.claim(&session_owner_key(Path::new(p)));
                let t = session_label(Path::new(p));
                if !t.trim().is_empty() {
                    session.title = t;
                }
                // A title held from before the transcript was written lands here:
                // get_state is asked again right after the first turn finishes,
                // which is when omp has created the file.
                if let Some(title) = session.pending_title.clone() {
                    let pf = PathBuf::from(p);
                    if pf.exists() && rename_session(&pf, &title).is_ok() {
                        session.pending_title = None;
                        session.title = title.clone();
                        let _ = tx.send(json!({"type": "renamed", "path": p, "title": title}));
                    }
                }
            }
            let model = d["model"]["name"].as_str().unwrap_or_default();
            let model_id = match (
                d["model"]["provider"].as_str().filter(|s| !s.is_empty()),
                d["model"]["id"].as_str().filter(|s| !s.is_empty()),
            ) {
                (Some(p), Some(id)) => format!("{p}/{id}"),
                (None, Some(id)) => id.to_string(),
                _ => String::new(),
            };
            let goal_value = d.get("goal").cloned().unwrap_or(Value::Null);
            if session.restore_active_goal && goal_status_is(&goal_value, "paused") {
                if !session.restore_goal_sent {
                    session.restore_goal_sent = true;
                    session.rpc(json!({"id": "goal-restore", "type": "goal", "op": "resume"}));
                }
                return;
            }
            if session.restore_active_goal {
                // The restore succeeded (active) or the goal disappeared; only now
                // does the real state reach the page, without a false paused flash.
                session.restore_active_goal = false;
                session.restore_goal_sent = false;
            }
            session.goal_active = goal_is_active(&goal_value);
            let mut out = json!({
                "type": "session",
                "path": session.path,
                "title": if session.title.is_empty() { "New chat" } else { &session.title },
                "cwd": session.cwd,
                "thread": session.path.as_deref().map(|p| session_thread(Path::new(p))).unwrap_or_default(),
                "model": model,
                "modelId": model_id,
                "tokens": d["contextUsage"]["tokens"].as_i64().unwrap_or(0),
                "window": d["contextUsage"]["contextWindow"].as_i64().unwrap_or(0),
                "effort": d["thinkingLevel"].as_str().unwrap_or_default(),
                // Empty array for models without reasoning effort support; the UI
                // hides the effort control instead of offering unsupported levels.
                "efforts": d["thinkingLevels"].as_array().cloned().unwrap_or_default(),
                "fast": d["fastModeActive"].as_bool().unwrap_or(false),
                "fastEnabled": d["fastModeEnabled"].as_bool().unwrap_or(false),
                "slowSupported": d["slowModeSupported"].as_bool().unwrap_or(false),
                "slow": d["slowModeEnabled"].as_bool().unwrap_or(false),
                "autoCompaction": d["autoCompactionEnabled"].as_bool().unwrap_or(false),
                "autoRetry": d["autoRetryEnabled"].as_bool().unwrap_or(false),
                "steeringMode": d["steeringMode"].as_str().unwrap_or_default(),
                "followUpMode": d["followUpMode"].as_str().unwrap_or_default(),
                "interruptMode": d["interruptMode"].as_str().unwrap_or_default(),
                "goal": goal_value,
            });
            if let Some(todo) = d.get("todoPhases") {
                out["todo"] = todo.clone();
            }
            if let Some(q) = d.get("queuedMessages") {
                out["queue"] = q.clone();
            }
            let _ = tx.send(out);
        }
        "response" if v["command"] == "get_model_picker" => {
            let rows = v["data"]["rows"]
                .as_array()
                .map(|rows| rows.iter().map(enrich_model_row).collect::<Vec<_>>())
                .unwrap_or_default();
            let total = v["data"]["total"].clone();
            let _ = tx.send(json!({"type": "models", "rows": rows, "total": total}));
        }
        "response" if v["command"] == "get_available_commands" => {
            let commands = v["data"]["commands"].clone();
            let _ = tx.send(json!({"type": "commands", "commands": commands}));
        }
        "response" if v["command"] == "goal" => {
            if v["id"] == "goal-restore" {
                // Internal restore after `--resume` paused an active goal: no
                // goal_result for the page, just refresh the real state.
                if v["success"] != true {
                    session.restore_active_goal = false;
                    session.restore_goal_sent = false;
                    session.goal_active = false;
                }
                session.request_state();
            } else if v["success"] == true {
                let _ = tx.send(json!({"type": "goal_result", "ok": true, "data": v["data"].clone()}));
                session.request_state();
            } else {
                let _ = tx.send(json!({
                    "type": "goal_result",
                    "ok": false,
                    "message": v["error"].as_str().unwrap_or("goal command failed"),
                }));
            }
        }
        "response" if v["command"] == "get_subagents" => {
            if v["success"] == true {
                let _ = tx.send(json!({
                    "type": "subagents",
                    "subagents": v["data"]["subagents"].clone(),
                }));
            }
        }
        "response" if v["command"] == "clear_context" => {
            if v["success"] == true {
                let _ = tx.send(json!({"type": "context_cleared", "dropped": v["data"]["droppedCount"].clone()}));
                session.request_state();
            } else {
                let _ = tx.send(json!({"type": "error", "message": v["error"].as_str().unwrap_or("clear context failed")}));
            }
        }
        "response" if v["command"] == "prompt" => {
            if v["success"] != true {
                session.busy = false;
                set_turn(&session.turn_open, turns, false);
                let _ = tx.send(json!({
                    "type": "prompt_failed",
                    "message": v["error"].as_str().unwrap_or("prompt failed"),
                }));
                session.request_state();
            } else if v["data"]["agentInvoked"] == false {
                session.busy = false;
                set_turn(&session.turn_open, turns, false);
                let _ = tx.send(json!({"type": "prompt_local"}));
                session.request_state();
            }
        }
        "command_output" => {
            let _ = tx.send(v.clone());
        }
        "tool_execution_end" => {
            let mut v = v;
            externalize_tool_images(&mut v);
            let _ = tx.send(v);
            session.request_state();
        }
        "tool_execution_update" => {
            let mut v = v;
            externalize_tool_images(&mut v);
            let _ = tx.send(v);
        }
        // A steered continuation (an extension sending with `triggerTurn`) starts
        // a new run after `prompt_result`, so that event no longer means the chat
        // is idle: `session_settled` does. Ending on `prompt_result` alone left the
        // page on "replying" forever after an auto-continued turn.
        "prompt_result" => {
            if v["sessionSettled"] != false {
                session.busy = false;
                set_turn(&session.turn_open, turns, false);
            }
            let _ = tx.send(v.clone());
            session.request_state();
        }
        "session_settled" => {
            session.busy = false;
            set_turn(&session.turn_open, turns, false);
            let _ = tx.send(v.clone());
            session.request_state();
        }
        "response" => {}
        "goal_updated" => {
            let state = if v["state"].is_object() { &v["state"] } else { &v };
            session.goal_active = goal_is_active(state);
            if !session.restore_active_goal {
                let _ = tx.send(v);
            }
        }
        _ => {
            let _ = tx.send(v);
        }
    }
}

// A refused resume prints a stack trace whose last `error:` line is the useful
// one; a crash without context keeps its last non-empty stderr line instead.
fn summarize_exit(stderr: &str) -> String {
    let lines: Vec<&str> = stderr
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.trim().is_empty())
        .collect();
    let pick = lines
        .iter()
        .rev()
        .find(|l| l.contains("error:") || l.contains("Error:"))
        .or_else(|| lines.last());
    let Some(line) = pick else { return String::new() };
    let text = line.trim().trim_start_matches("error:").trim();
    let text = text.split("\n").next().unwrap_or(text);
    text.chars().take(300).collect()
}

// ── attachments by local path ─────────────────────────────────────────

#[derive(Debug)]
struct LocalPathInfo {
    path: String,
    name: String,
    size: u64,
    is_dir: bool,
}

/// A stable `code` lets the UI translate the failure; `message` carries the
/// server detail for logs and unrecognised errors.
#[derive(Debug)]
struct PathError {
    code: &'static str,
    message: String,
}

impl PathError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

// U+2028/U+2029 render as breaks in some model transcripts even though they
// are not `\n`, so they are as unsafe in the prompt block as a real newline.
fn has_line_break(text: &str) -> bool {
    text.chars()
        .any(|c| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}'))
}

fn expand_home_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" {
        home()
    } else if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        home().join(rest)
    } else {
        PathBuf::from(trimmed)
    }
}

/// Metadata only: the path is a reference for omp's own tools, so this endpoint
/// must never read or return file contents.
fn describe_local_path(raw: &str) -> Result<LocalPathInfo, PathError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(PathError::new("empty", "path is empty"));
    }
    // The path lands verbatim in the prompt's attachment block; a line break
    // there would start a fake bullet.
    if has_line_break(trimmed) {
        return Err(PathError::new("line_break", "path contains a line break"));
    }
    let expanded = expand_home_path(trimmed);
    let meta = std::fs::metadata(&expanded).map_err(|e| {
        let code = match e.kind() {
            std::io::ErrorKind::NotFound => "not_found",
            std::io::ErrorKind::PermissionDenied => "denied",
            _ => "unreadable",
        };
        PathError::new(code, format!("{trimmed}: {e}"))
    })?;
    // The omp child runs with the chat's cwd, which may differ from the server's;
    // a relative path would resolve somewhere else inside the agent.
    let resolved = if expanded.is_absolute() {
        expanded
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(&expanded))
            .unwrap_or(expanded)
    };
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| trimmed.to_string());
    if has_line_break(&name) {
        return Err(PathError::new("line_break", "file name contains a line break"));
    }
    Ok(LocalPathInfo {
        path: resolved.display().to_string(),
        name,
        size: meta.len(),
        is_dir: meta.is_dir(),
    })
}

// ── uploaded attachments ──────────────────────────────────────────────

static NEXT_UPLOAD: AtomicU64 = AtomicU64::new(1);

fn uploads_root() -> PathBuf {
    home().join(".cache/omp-web/uploads")
}

fn upload_owner_hash(owner: &str) -> String {
    let mut h = DefaultHasher::new();
    owner.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn upload_owner_dir(owner: &str) -> PathBuf {
    uploads_root().join(format!("s-{}", upload_owner_hash(owner)))
}

fn conn_owner(conn: u64) -> String {
    format!("conn-{}-{conn}", std::process::id())
}

fn upload_owner(session: Option<&Session>, conn: u64) -> String {
    session
        .map(|s| s.upload_owner.clone())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| conn_owner(conn))
}

fn upload_alias_file(owner: &str) -> PathBuf {
    uploads_root().join(".aliases").join(upload_owner_hash(owner))
}

fn record_upload_alias(old: &str, new: &str) {
    if old.is_empty() || old == new {
        return;
    }
    let file = upload_alias_file(new);
    let mut list = std::fs::read_to_string(&file)
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect::<Vec<_>>();
    if !list.iter().any(|x| x == old) {
        list.push(old.to_string());
    }
    if let Some(parent) = file.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(&file, format!("{}\n", list.join("\n")));
}

fn cleanup_upload_owner(owner: &str) {
    let alias = upload_alias_file(owner);
    if let Ok(text) = std::fs::read_to_string(&alias) {
        for old in text.lines().map(str::trim).filter(|x| !x.is_empty()) {
            if old != owner {
                let _ = std::fs::remove_dir_all(upload_owner_dir(old));
            }
        }
        let _ = std::fs::remove_file(&alias);
    }
    let _ = std::fs::remove_dir_all(upload_owner_dir(owner));
}

fn scan_remove_referenced_uploads(dir: &Path, root: &Path, text: &str) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.is_dir() {
            if entry.file_name() == ".aliases" {
                continue;
            }
            scan_remove_referenced_uploads(&path, root, text);
            let _ = std::fs::remove_dir(&path);
        } else if let Some(shown) = path.to_str() {
            if text.contains(shown) && path != root {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

// Deleting a chat removes all cache uploads: current layout groups files by
// owner directory; legacy flat files are removed when the transcript mentions
// their exact path (images sent inline are still owned by the owner directory).
fn cleanup_session_uploads(session_file: &Path, owner: &str) {
    cleanup_upload_owner(owner);
    let root = uploads_root();
    let Ok(text) = std::fs::read_to_string(session_file) else { return };
    scan_remove_referenced_uploads(&root, &root, &text);
}

fn delete_upload_path(raw: &str) -> bool {
    let root = uploads_root();
    let p = Path::new(raw);
    if raw.is_empty() || !p.starts_with(&root) || p.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return false;
    }
    let (Ok(canon), Ok(root_canon)) = (p.canonicalize(), root.canonicalize()) else {
        return false;
    };
    if !canon.starts_with(&root_canon) || !canon.is_file() {
        return false;
    }
    if std::fs::remove_file(&canon).is_err() {
        return false;
    }
    if let Some(parent) = canon.parent() {
        if parent != root_canon.as_path() {
            let _ = std::fs::remove_dir(parent);
        }
    }
    true
}

fn save_upload(_id: &str, name: &str, _mime: &str, data: &str, owner: &str) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "invalid base64 upload".to_string())?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("file is larger than 20 MB".into());
    }
    let safe: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("file")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    let safe = if safe.trim_matches('.').is_empty() { "file".to_string() } else { safe };
    let dir = upload_owner_dir(owner);
    std::fs::create_dir_all(&dir).map_err(|e| format!("upload dir: {e}"))?;
    let n = NEXT_UPLOAD.fetch_add(1, Ordering::Relaxed);
    let stamp = SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = dir.join(format!("{stamp}-{n}-{safe}"));
    std::fs::write(&path, bytes).map_err(|e| format!("write upload: {e}"))?;
    Ok(path.display().to_string())
}

// ── model catalog metadata ────────────────────────────────────────────
// omp's picker rows carry no price/context/vision fields. Its catalog cache
// already has them; read it once and attach the useful subset per row.

static MODEL_CATALOG: LazyLock<HashMap<String, Value>> = LazyLock::new(|| {
    let db = home().join(".omp/agent/models.db");
    if !db.is_file() {
        return HashMap::new();
    }
    let out = Command::new("sqlite3")
        .arg("-json")
        .arg(&db)
        .arg("select provider_id as provider, value as model from model_cache, json_each(models);")
        .output();
    let Ok(out) = out else { return HashMap::new() };
    if !out.status.success() {
        return HashMap::new();
    }
    let Ok(rows) = serde_json::from_slice::<Value>(&out.stdout) else {
        return HashMap::new();
    };
    let mut map = HashMap::new();
    let Some(rows) = rows.as_array() else { return map };
    for row in rows {
        let Some(provider) = row["provider"].as_str() else { continue };
        let parsed_storage;
        let model = if row["model"].is_object() {
            &row["model"]
        } else if let Some(text) = row["model"].as_str() {
            parsed_storage = serde_json::from_str::<Value>(text).unwrap_or(Value::Null);
            &parsed_storage
        } else {
            continue;
        };
        let Some(model) = model.as_object() else { continue };
        let Some(id) = model.get("id").and_then(Value::as_str) else { continue };
        let mut meta = serde_json::Map::new();
        for key in ["contextWindow", "maxTokens", "cost", "input", "reasoning", "supportsComputerUse"] {
            if let Some(v) = model.get(key) {
                meta.insert(key.into(), v.clone());
            }
        }
        if meta.is_empty() {
            continue;
        }
        let meta = Value::Object(meta);
        map.entry(format!("{provider}\0{id}")).or_insert_with(|| meta.clone());
        map.entry(id.to_string()).or_insert(meta);
    }
    map
});

fn model_catalog() -> &'static HashMap<String, Value> { &MODEL_CATALOG }

fn enrich_model_row(row: &Value) -> Value {
    let Some(provider) = row["provider"].as_str() else { return row.clone() };
    let Some(id) = row["id"].as_str() else { return row.clone() };
    let catalog = model_catalog();
    let Some(meta) = catalog
        .get(&format!("{provider}\0{id}"))
        .or_else(|| catalog.get(id))
    else {
        return row.clone();
    };
    let mut out = row.clone();
    if let Some(obj) = out.as_object_mut() {
        if let Some(meta) = meta.as_object() {
            for (k, v) in meta {
                obj.insert(k.clone(), v.clone());
            }
        }
    }
    out
}

// ── sessions on disk ──────────────────────────────────────────────────

fn home() -> PathBuf {
    #[cfg(windows)]
    {
        // A native Windows process cannot use an MSYS-style HOME such as
        // /c/Users/me from Git Bash; USERPROFILE is the real Windows path.
        if let Some(profile) = std::env::var_os("USERPROFILE").filter(|s| !s.is_empty()) {
            return PathBuf::from(profile);
        }
        if let (Some(drive), Some(path)) = (
            std::env::var_os("HOMEDRIVE").filter(|s| !s.is_empty()),
            std::env::var_os("HOMEPATH").filter(|s| !s.is_empty()),
        ) {
            let mut joined = std::ffi::OsString::from(drive);
            let lossy = path.to_string_lossy();
            if !lossy.starts_with('\\') && !lossy.starts_with('/') {
                joined.push("\\");
            }
            joined.push(path);
            return PathBuf::from(joined);
        }
    }
    if let Some(home) = std::env::var_os("HOME").filter(|s| !s.is_empty()) {
        return PathBuf::from(home);
    }
    PathBuf::from("/")
}

#[cfg(any(windows, test))]
fn normalize_windows_path(text: &str) -> String {
    let mut s = if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        text.to_string()
    };
    s = s.replace('/', "\\");
    let bytes = s.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_lowercase() && bytes[1] == b':' {
        let mut out = String::with_capacity(s.len());
        out.push((bytes[0] as char).to_ascii_uppercase());
        out.push_str(&s[1..]);
        s = out;
    }
    s
}

fn display_path(path: &Path) -> String {
    #[cfg(windows)]
    {
        // A chat that has not written its file yet still gets a stable path:
        // canonicalize the parent so drive/casing/8.3 differences match the row
        // the first store scan creates later.
        let canon = std::fs::canonicalize(path).ok().or_else(|| {
            let parent = path.parent()?;
            let file = path.file_name()?;
            Some(std::fs::canonicalize(parent).ok()?.join(file))
        });
        let chosen = canon.as_deref().unwrap_or(path);
        return normalize_windows_path(&chosen.to_string_lossy());
    }
    #[cfg(not(windows))]
    {
        // Unix already has one separator and case-sensitive paths.
        path.display().to_string()
    }
}

fn sessions_root() -> PathBuf {
    // Tests and preview servers can point at their own store; two servers sharing
    // one store could otherwise park/resume the same chat at once.
    if let Ok(dir) = std::env::var("OMP_SESSIONS_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    home().join(".omp/agent/sessions")
}

fn inside_sessions(path: &str) -> bool {
    let p = Path::new(path);
    // `a/../../x` still starts with the sessions root component-wise, so the
    // rename/trash paths would escape the store; refuse any parent hop.
    if p.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return false;
    }
    p.starts_with(sessions_root())
}

fn read_record(path: &Path, kind: &str) -> Option<Value> {
    let file = std::fs::File::open(path).ok()?;
    for line in BufReader::new(file).lines().take(120).map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] == kind {
            return Some(v);
        }
    }
    None
}

fn has_messages(path: &Path) -> bool {
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    BufReader::new(file)
        .lines()
        .take(120)
        .map_while(Result::ok)
        .any(|l| l.contains("\"type\":\"message\""))
}

fn session_cwd(path: &Path) -> String {
    read_record(path, "session")
        .and_then(|v| v["cwd"].as_str().map(str::to_string))
        .unwrap_or_else(|| home().display().to_string())
}

fn session_title(path: &Path) -> Option<String> {
    read_record(path, "title").and_then(|v| v["title"].as_str().map(str::to_string))
}

// Same label the CLI shows for a session: its title record, else the first user
// message, collapsed to one line. Without the fallback web said "Untitled" for
// sessions the CLI could name.
fn title_from_text(text: &str) -> String {
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.is_empty() {
        return String::new();
    }
    let mut label: String = one_line.chars().take(80).collect();
    if one_line.chars().count() > 80 {
        label.push('…');
    }
    label
}

// Same fast fallback the UI uses for live tabs: a title record if the user named
// the chat, else the first substantive event in file order -- the goal objective
// for a goal-first chat, otherwise the first user message. Scanning only the first
// 400 lines missed goal chats whose first user message arrives after a long goal
// run, leaving the rail at "Untitled" until the chat was opened.
fn session_label(path: &Path) -> String {
    if let Some(t) = session_title(path).filter(|t| !t.trim().is_empty()) {
        return t;
    }
    let Ok(file) = std::fs::File::open(path) else {
        return String::new();
    };
    for line in BufReader::new(file).lines().take(400).map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] == "mode_change" && v["mode"] == "goal" {
            let label = title_from_text(v["data"]["goal"]["objective"].as_str().unwrap_or_default());
            if !label.is_empty() {
                return label;
            }
        }
        if v["type"] != "message" || v["message"]["role"] != "user" {
            continue;
        }
        let label = title_from_text(&text_of(&v["message"]["content"]));
        if !label.is_empty() {
            return label;
        }
    }
    String::new()
}

fn session_thread(path: &Path) -> String {
    read_record(path, "session")
        .and_then(|v| {
            v["providerPromptCacheKey"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| v["id"].as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| path.display().to_string())
}

// A row is ordered by when the chat was *started*, never by its mtime: opening a
// chat rewrites the file, and sorting on that made every click yank the row to the
// top of its folder. omp names the file after its creation instant, so that
// timestamp is stable for the life of the chat.
fn session_created(path: &Path) -> Option<SystemTime> {
    let name = path.file_name()?.to_str()?;
    let (stamp, _) = name.split_once('_')?;
    // 2026-12-07T02-03-05-351Z
    let mut it = stamp.split(['T', '-']);
    let y: i64 = it.next()?.parse().ok()?;
    let mo: i64 = it.next()?.parse().ok()?;
    let d: i64 = it.next()?.parse().ok()?;
    let h: i64 = it.next()?.parse().ok()?;
    let mi: i64 = it.next()?.parse().ok()?;
    let s_: i64 = it.next()?.parse().ok()?;
    let ms: i64 = it.next()?.trim_end_matches('Z').parse().ok()?;
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let (y, mo) = if mo <= 2 { (y - 1, mo + 12) } else { (y, mo) };
    // Days since the epoch, Howard Hinnant's civil-from-days inverse.
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (mo - 3) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days * 86400 + h * 3600 + mi * 60 + s_;
    if secs < 0 {
        return None;
    }
    Some(SystemTime::UNIX_EPOCH + Duration::from_millis((secs * 1000 + ms) as u64))
}

fn system_time_ms(t: SystemTime) -> i64 {
    t.duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

fn age_label_ms(ms: i64) -> String {
    let diff = (system_time_ms(SystemTime::now()) - ms).max(0) / 1000;
    let m = diff / 60;
    if m < 1 {
        "now".to_string()
    } else if m < 60 {
        format!("{m}m")
    } else if m < 1440 {
        format!("{}h", m / 60)
    } else if m < 10080 {
        format!("{}d", m / 1440)
    } else {
        format!("{}w", m / 10080)
    }
}

// The rail age means "when did the latest final response complete", not when the
// file was last touched: resuming/opening a session appends activation records and
// bumps mtime even though no answer happened. The final assistant record sits at
// the tail (or behind a few small activation records), so a bounded tail scan is
// enough; active turns without a final response yet fall back to mtime.
fn last_response_finished_ms(path: &Path) -> Option<i64> {
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(256 * 1024);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut data = Vec::with_capacity((len - start) as usize);
    file.read_to_end(&mut data).ok()?;
    let slice = if start > 0 {
        let nl = data.iter().position(|&b| b == b'\n')?;
        &data[nl + 1..]
    } else {
        &data[..]
    };
    for raw in slice.split(|&b| b == b'\n').rev() {
        let raw = raw.strip_suffix(b"\r").unwrap_or(raw);
        if raw.is_empty() {
            continue;
        }
        let Ok(line) = std::str::from_utf8(raw) else { continue };
        if !line.contains("\"assistant\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v["type"] != "message" || v["message"]["role"] != "assistant" {
            continue;
        }
        if v["message"]["stopReason"].as_str() == Some("toolUse") {
            continue;
        }
        let ms = v["message"]["completedAt"].as_i64()
            .or_else(|| v["message"]["timestamp"].as_i64())
            .or_else(|| v["message"]["timestamp"].as_str().and_then(iso_ms))
            .or_else(|| v["timestamp"].as_str().and_then(iso_ms));
        if let Some(ms) = ms.filter(|m| *m > 0) {
            return Some(ms);
        }
    }
    None
}

fn scan_sessions(cache: &Arc<Mutex<HashMap<PathBuf, (u64, u64, Value)>>>) -> Option<Vec<Value>> {
    // (created, modified, row): created orders the rail, finished labels the age.
    let mut rows: Vec<(SystemTime, SystemTime, Value)> = Vec::new();
    let mut memo = cache.lock().unwrap();
    let mut seen: HashSet<PathBuf> = HashSet::new();
    // A store that cannot be read is not an empty store: reporting `[]` would tell
    // the page every live chat lost its file. None says "unknown, keep what you have".
    let Ok(dirs) = std::fs::read_dir(sessions_root()) else {
        return None;
    };
    for dir in dirs.flatten() {
        let Ok(files) = std::fs::read_dir(dir.path()) else {
            continue;
        };
        for f in files.flatten() {
            let path = f.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl")
                || f.file_name().to_string_lossy().starts_with("__")
            {
                continue;
            }
            let Ok(meta) = std::fs::metadata(&path) else { continue };
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            let stamp = (
                modified.duration_since(SystemTime::UNIX_EPOCH)
                    .map(|d| d.as_nanos().min(u64::MAX as u128) as u64)
                    .unwrap_or(0),
                meta.len(),
            );
            seen.insert(path.clone());
            // Title, cwd and parent come from the file head; a session that is not
            // rewritten keeps its row, so only the age is recomputed per scan.
            let entry = match memo.get(&path) {
                Some((mtime, size, row)) if (*mtime, *size) == stamp => row.clone(),
                _ => {
                    if !has_messages(&path) {
                        continue;
                    }
                    let title = session_label(&path).trim().to_string();
                    let title = if title.is_empty() { "Untitled".to_string() } else { title };
                    let parent = session_parent(&path);
                    let row = json!({
                        "path": display_path(&path),
                        "title": title,
                        "cwd": session_cwd(&path),
                        "thread": session_thread(&path),
                        "parent": parent,
                        "fork": parent.is_some(),
                        "finished": last_response_finished_ms(&path)
                            .unwrap_or_else(|| system_time_ms(modified)),
                    });
                    memo.insert(path.clone(), (stamp.0, stamp.1, row.clone()));
                    row
                }
            };
            let mut row = entry;
            let finished_ms = row["finished"].as_i64().unwrap_or_else(|| system_time_ms(modified));
            row["finished"] = json!(finished_ms);
            row["age"] = json!(age_label_ms(finished_ms));
            row["started"] = json!(session_created(&path)
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0));
            rows.push((session_created(&path).unwrap_or(modified), modified, row));
        }
    }
    // Sessions deleted or trashed since the last scan must not keep a cached row.
    memo.retain(|path, _| seen.contains(path));
    // Keep every resumable file: CLI resume exposes each continuation branch.
    // Forks share a cache key but are distinct conversations with their own transcript.
    rows.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    Some(rows.into_iter().map(|(_, _, row)| row).collect())
}

// -- background processes (omp ps) ------------------------------------
fn ps_target_cwd(v: &Value, session: Option<&Session>, app: &App) -> String {
    v["cwd"]
        .as_str()
        .filter(|c| !c.is_empty() && Path::new(c).is_dir())
        .map(str::to_string)
        .or_else(|| session.map(|s| s.cwd.clone()).filter(|c| !c.is_empty() && Path::new(c).is_dir()))
        .unwrap_or_else(|| app.cwd.as_str().to_string())
}

fn ps_unit_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    if name.is_empty()
        || name.len() > 200
        || name.starts_with('-')
        || name.chars().any(|c| c.is_control())
    {
        return None;
    }
    Some(name.to_string())
}

fn ps_input_value(raw: &str) -> Option<String> {
    if raw.is_empty() || raw.chars().count() > 8000 || raw.contains('\0') {
        return None;
    }
    Some(raw.to_string())
}

fn ps_cli(args: &[String], cwd: &str) -> Result<String, String> {
    let mut cmd = Command::new(omp_bin());
    cmd.arg("ps");
    for arg in args {
        cmd.arg(arg);
    }
    if !cwd.is_empty() {
        cmd.arg("--dir").arg(cwd);
    }
    if Path::new(cwd).is_dir() {
        cmd.current_dir(cwd);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let out = cmd.output().map_err(|e| format!("omp ps: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let msg = if stderr.is_empty() { stdout.trim().to_string() } else { stderr };
        return Err(if msg.is_empty() {
            format!("omp ps exited with {}", out.status)
        } else {
            msg
        });
    }
    Ok(stdout)
}

fn ps_tail_text(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut cut = text.len() - max;
    while cut < text.len() && !text.is_char_boundary(cut) {
        cut += 1;
    }
    format!("…{}", &text[cut..])
}

fn ps_list_reply(cwd: &str, all: bool) -> Value {
    let mut args = vec!["-j".to_string()];
    if all {
        args.push("--all".to_string());
    }
    match ps_cli(&args, cwd).and_then(|raw| {
        serde_json::from_str::<Value>(&raw).map_err(|e| format!("bad omp ps JSON: {e}"))
    }) {
        Ok(data) => json!({"type": "ps_list_result", "ok": true, "data": data}),
        Err(message) => json!({"type": "ps_list_result", "ok": false, "message": message}),
    }
}

fn ps_logs_reply(cwd: &str, name: &str, lines: u32) -> Value {
    let args = vec![
        "logs".to_string(),
        name.to_string(),
        "-n".to_string(),
        lines.to_string(),
    ];
    match ps_cli(&args, cwd) {
        Ok(raw) => json!({
            "type": "ps_logs_result", "ok": true, "name": name,
            "text": ps_tail_text(&raw, 500_000),
        }),
        Err(message) => json!({"type": "ps_logs_result", "ok": false, "name": name, "message": message}),
    }
}

fn ps_action_reply(cwd: &str, action: &str, name: &str, value: Option<&str>) -> Value {
    let mut args = vec![action.to_string(), name.to_string()];
    if let Some(v) = value {
        args.push(v.to_string());
    }
    match ps_cli(&args, cwd) {
        Ok(out) => {
            let msg: String = out.trim().chars().take(500).collect();
            json!({
                "type": "ps_action_result", "ok": true, "action": action,
                "name": name, "message": msg,
            })
        }
        Err(message) => json!({
            "type": "ps_action_result", "ok": false, "action": action,
            "name": name, "message": message,
        }),
    }
}

// -- workspace panel ---------------------------------------------------
fn panel_reply(req: &Value) -> Value {
    let op = req["op"].as_str().unwrap_or_default();
    let cwd = PathBuf::from(req["cwd"].as_str().unwrap_or_default());
    if !cwd.is_dir() {
        return json!({"type": "panel", "op": op, "ok": false, "error": "folder not found"});
    }
    match op {
        "files" => match panel_files(&cwd) {
            Ok(files) => json!({"type": "panel", "op": op, "ok": true, "files": files}),
            Err(e) => json!({"type": "panel", "op": op, "ok": false, "error": e}),
        },
        "file" => match panel_file(&cwd, req["path"].as_str().unwrap_or_default()) {
            Ok(mut out) => {
                out["type"] = json!("panel");
                out["op"] = json!(op);
                out["ok"] = json!(true);
                out
            }
            Err(e) => json!({"type": "panel", "op": op, "ok": false, "error": e}),
        },
        "reveal" => match panel_reveal(&cwd, req["path"].as_str().unwrap_or_default()) {
            Ok(()) => json!({"type": "panel", "op": op, "ok": true}),
            Err(e) => json!({"type": "panel", "op": op, "ok": false, "error": e}),
        },
        "diff" => match panel_diff(&cwd) {
            Ok((files, stat, patch)) => json!({
                "type": "panel", "op": op, "ok": true,
                "files": files, "stat": stat, "patch": patch,
            }),
            Err(e) => json!({"type": "panel", "op": op, "ok": false, "error": e}),
        },
        _ => json!({"type": "panel", "op": op, "ok": false, "error": "unknown op"}),
    }
}

fn git_out(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

// git first (respects ignores, includes untracked), then a bounded walk so a plain
// folder still works. Caps keep a giant repo from freezing the socket.
fn panel_files(cwd: &Path) -> Result<Vec<String>, String> {
    if let Ok(list) = git_out(cwd, &["ls-files", "-co", "--exclude-standard", "-z"]) {
        let mut files: Vec<String> = list
            .split('\0')
            .filter(|s| !s.is_empty())
            .take(4000)
            .map(str::to_string)
            .collect();
        files.sort();
        return Ok(files);
    }
    let skip = [".git", "node_modules", "target", "dist", ".next", "vendor", ".venv"];
    let mut files = Vec::new();
    let mut stack = vec![cwd.to_path_buf()];
    let mut dirs = 0;
    while let Some(dir) = stack.pop() {
        dirs += 1;
        if dirs > 400 || files.len() > 3000 {
            break;
        }
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for entry in rd.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') && name != ".env.example" {
                continue;
            }
            if path.is_dir() {
                if skip.contains(&name.as_str()) {
                    continue;
                }
                stack.push(path);
            } else if let Ok(rel) = path.strip_prefix(cwd) {
                files.push(rel.to_string_lossy().to_string());
            }
        }
    }
    files.sort();
    Ok(files)
}

fn effort_allowed(known: bool, efforts: &[String], level: &str) -> bool {
    known && !level.is_empty() && efforts.iter().any(|supported| supported == level)
}

fn image_name_mime(name: &str) -> Option<&'static str> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    image_ext_mime(&ext)
}

fn image_ext_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "avif" => Some("image/avif"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn image_mime(bytes: &[u8], ext: &str) -> Option<&'static str> {
    // Magic first: a converted upload keeps its original name/extension, and a
    // PNG renamed to .jpg must still be served with its real Content-Type.
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif");
    }
    if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() > 2 && &bytes[0..2] == b"BM" {
        return Some("image/bmp");
    }
    image_ext_mime(ext)
}

fn panel_file(cwd: &Path, rel: &str) -> Result<Value, String> {
    let base = cwd.canonicalize().map_err(|e| e.to_string())?;
    let want = base.join(rel).canonicalize().map_err(|_| "file not found".to_string())?;
    if !want.starts_with(&base) {
        return Err("path outside the project".into());
    }
    let meta = std::fs::metadata(&want).map_err(|e| e.to_string())?;
    if meta.len() > 12 * 1024 * 1024 {
        return Err("file is larger than 12 MB".into());
    }
    let ext = want
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let bytes = std::fs::read(&want).map_err(|e| e.to_string())?;
    if let Some(mime) = image_mime(&bytes, &ext) {
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
        return Ok(json!({
            "kind": "image",
            "dataUrl": format!("data:{mime};base64,{encoded}"),
            "size": meta.len(),
        }));
    }
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return Err("binary file — cannot preview".into());
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let (text, truncated) = if text.len() > 256 * 1024 {
        let mut t = text;
        t.truncate(256 * 1024);
        (t, true)
    } else {
        (text, false)
    };
    Ok(json!({"kind": "text", "text": text, "truncated": truncated}))
}

fn reveal_target(cwd: &Path, rel: &str) -> Result<PathBuf, String> {
    let expanded = expand_home_path(rel);
    let (base, candidate) = if expanded.is_absolute() {
        (None, expanded)
    } else {
        let base = cwd.canonicalize().map_err(|e| e.to_string())?;
        (Some(base.clone()), base.join(expanded))
    };
    let want = candidate.canonicalize().map_err(|_| "file not found".to_string())?;
    if let Some(base) = base {
        if !want.starts_with(&base) {
            return Err("path outside the project".into());
        }
    }
    Ok(want)
}

fn panel_reveal(cwd: &Path, rel: &str) -> Result<(), String> {
    let want = reveal_target(cwd, rel)?;
    #[cfg(target_os = "macos")]
    let spawned = Command::new("open").arg("-R").arg(&want).spawn();
    #[cfg(target_os = "windows")]
    let spawned = Command::new("explorer")
        .arg(format!("/select,\"{}\"", want.display()))
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = Command::new("xdg-open")
        .arg(want.parent().unwrap_or(&want))
        .spawn();
    spawned.map(|_| ()).map_err(|e| e.to_string())
}

fn panel_diff(cwd: &Path) -> Result<(Vec<String>, String, String), String> {
    let files: Vec<String> = git_out(cwd, &["status", "--porcelain"])?
        .lines()
        .filter(|l| !l.trim().is_empty())
        .take(400)
        .map(str::to_string)
        .collect();
    let stat = git_out(cwd, &["diff", "HEAD", "--stat"]).unwrap_or_default();
    let mut patch = git_out(cwd, &["diff", "HEAD"]).unwrap_or_default();
    if patch.len() > 512 * 1024 {
        patch.truncate(512 * 1024);
        patch.push_str("\n… diff truncated\n");
    }
    Ok((files, stat, patch))
}


// -- settings reads ----------------------------------------------------
fn agent_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("OMP_AGENT_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    sessions_root()
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn front_fields(text: &str) -> Vec<(String, String)> {
    let Some(body) = text.strip_prefix("---") else {
        return Vec::new();
    };
    let body = body.strip_prefix('\n').unwrap_or(body);
    let Some(end) = body.find("\n---") else {
        return Vec::new();
    };
    let mut out: Vec<(String, String)> = Vec::new();
    let mut mode: Option<char> = None;
    for line in body[..end].lines() {
        if line.starts_with(' ') || line.starts_with('\t') {
            let Some((_, value)) = out.last_mut() else { continue };
            let piece = line.trim();
            if piece.is_empty() {
                continue;
            }
            if mode == Some('\n') {
                if !value.is_empty() {
                    value.push('\n');
                }
                value.push_str(piece);
            } else {
                if !value.is_empty() {
                    value.push(' ');
                }
                value.push_str(piece);
            }
            continue;
        }
        mode = None;
        let Some((key, raw)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        if key.is_empty() {
            continue;
        }
        let mut value = raw.trim().to_string();
        if matches!(value.as_str(), ">" | ">-" | ">+" | "|" | "|-" | "|+") {
            mode = Some(if value.starts_with('>') { ' ' } else { '\n' });
            value.clear();
        } else if value.len() >= 2
            && ((value.starts_with('"') && value.ends_with('"'))
                || (value.starts_with('\'') && value.ends_with('\'')))
        {
            value = value[1..value.len() - 1].to_string();
        }
        out.push((key.to_string(), value));
    }
    out
}

fn front_field_in(fields: &[(String, String)], key: &str) -> Option<String> {
    fields
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.trim().to_string())
}

fn skill_description(text: &str, fields: &[(String, String)]) -> String {
    if let Some(desc) = front_field_in(fields, "description").filter(|s| !s.is_empty()) {
        return desc;
    }
    let body = match text.strip_prefix("---") {
        Some(rest) => rest.find("\n---").map(|i| &rest[i + 4..]).unwrap_or(text),
        None => text,
    };
    for line in body.lines().map(str::trim) {
        if !line.is_empty() && !line.starts_with('#') {
            return line.chars().take(240).collect();
        }
    }
    String::new()
}

fn settings_reply(op: &str) -> Value {
    let dir = agent_dir();
    match op {
        "mcp" => {
            let path = dir.join("mcp.json");
            let parsed: Value = std::fs::read_to_string(&path)
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_else(|| json!({}));
            let mut servers = Vec::new();
            if let Some(map) = parsed["mcpServers"].as_object() {
                for (name, cfg) in map {
                    let disabled = cfg["disabled"].as_bool().unwrap_or_else(|| {
                        cfg["enabled"].as_bool().map(|e| !e).unwrap_or(false)
                    });
                    servers.push(json!({
                        "name": name,
                        "type": cfg["type"].as_str().unwrap_or("stdio"),
                        "command": cfg["command"].as_str().unwrap_or_default(),
                        "args": cfg["args"].clone(),
                        "url": cfg["url"].as_str().unwrap_or_default(),
                        "disabled": disabled,
                        "env": cfg["env"].as_object().map(|e| e.len()).unwrap_or(0),
                    }));
                }
            }
            json!({"type": "settings", "op": "mcp", "ok": true, "servers": servers, "path": path.to_string_lossy()})
        }
        "skills" => {
            let path = dir.join("skills");
            let mut skills = Vec::new();
            if let Ok(rd) = std::fs::read_dir(&path) {
                for entry in rd.flatten() {
                    let doc = entry.path().join("SKILL.md");
                    let Ok(text) = std::fs::read_to_string(&doc) else {
                        continue;
                    };
                    let Ok(meta) = std::fs::metadata(&doc) else {
                        continue;
                    };
                    let fields = front_fields(&text);
                    let dirname = entry.file_name().to_string_lossy().to_string();
                    let flag = |key: &str| match front_field_in(&fields, key)?.to_ascii_lowercase().as_str() {
                        "true" | "yes" | "1" => Some(true),
                        "false" | "no" | "0" => Some(false),
                        _ => None,
                    };
                    skills.push(json!({
                        "name": front_field_in(&fields, "name").unwrap_or_else(|| dirname.clone()),
                        "description": skill_description(&text, &fields),
                        "dir": dirname,
                        "path": doc.to_string_lossy(),
                        "root": entry.path().to_string_lossy(),
                        "license": front_field_in(&fields, "license").unwrap_or_default(),
                        "compatibility": front_field_in(&fields, "compatibility").unwrap_or_default(),
                        "allowedTools": front_field_in(&fields, "allowed-tools").unwrap_or_default(),
                        "modelInvocable": !flag("disable-model-invocation").unwrap_or(false),
                        "userInvocable": flag("user-invocable").unwrap_or(true),
                        "bytes": meta.len(),
                        "modified": meta.modified().ok()
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs())
                            .unwrap_or(0),
                    }));
                }
            }
            skills.sort_by(|a, b| a["name"].as_str().unwrap_or("").cmp(b["name"].as_str().unwrap_or("")));
            json!({"type": "settings", "op": "skills", "ok": true, "skills": skills, "path": path.to_string_lossy()})
        }
        _ => json!({"type": "settings", "op": op, "ok": false, "error": "unknown op"}),
    }
}

fn goal_status_is(goal: &Value, want: &str) -> bool {
    let inner = goal.get("goal").filter(|g| g.is_object()).unwrap_or(goal);
    inner.get("status").and_then(Value::as_str) == Some(want)
}

fn goal_is_active(goal: &Value) -> bool {
    if !goal.is_object() {
        return false;
    }
    let inner = goal.get("goal").filter(|g| g.is_object()).unwrap_or(goal);
    let status = inner.get("status").and_then(Value::as_str).unwrap_or_default();
    let enabled = goal
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(matches!(status, "active" | "budget-limited"));
    enabled && matches!(status, "active" | "budget-limited")
}

fn goal_active_in_history(history: &[Value]) -> bool {
    history
        .iter()
        .rev()
        .find(|m| m["role"] == "goal")
        .is_some_and(|m| {
            matches!(m["event"].as_str(), Some("set" | "resumed"))
                && matches!(m["status"].as_str(), Some("active" | "budget-limited"))
        })
}

// omp's RPC thread resume pauses an active goal and persists that pause before
// the bridge can send `goal resume`; both rows land milliseconds apart with no
// activity between them. Hide that synthetic pause in the reloaded transcript;
// a real pause/resume lifecycle has its own timestamps or activity.
fn goal_resume_flicker(records: &[Value], idx: usize, goal: &Value, ts: Option<i64>) -> bool {
    let (Some(prev_ts), Some(next)) = (ts, records.get(idx + 1)) else {
        return false;
    };
    if next["type"] != "mode_change" || next["mode"] != "goal" {
        return false;
    }
    let next_goal = &next["data"]["goal"];
    if next_goal["objective"] != goal["objective"] || !goal_status_is(next_goal, "active") {
        return false;
    }
    let Some(next_ts) = next["timestamp"].as_str().and_then(iso_ms) else {
        return false;
    };
    next_ts >= prev_ts && next_ts - prev_ts < 1_000
}

fn push_goal_row(out: &mut Vec<Value>, event: &str, goal: &Value, ts: Option<i64>) {
    let text = goal["objective"].as_str().unwrap_or_default();
    let mut row = json!({
        "role": "goal",
        "event": event,
        "text": text,
        "status": goal["status"].as_str().unwrap_or(event),
    });
    for key in ["tokensUsed", "tokenBudget", "timeUsedSeconds"] {
        if let Some(n) = goal[key].as_u64() {
            row[key] = json!(n);
        }
    }
    if let Some(t) = ts {
        row["ts"] = json!(t);
    }
    out.push(row);
}

fn push_event_row_detail(
    out: &mut Vec<Value>,
    kind: &str,
    name: &str,
    from: &str,
    to: &str,
    text: &str,
    detail: &str,
) {
    let mut row = serde_json::Map::new();
    row.insert("role".into(), json!("event"));
    row.insert("kind".into(), json!(kind));
    if !name.is_empty() {
        row.insert("name".into(), json!(name));
    }
    if !from.is_empty() {
        row.insert("from".into(), json!(from));
    }
    if !to.is_empty() {
        row.insert("to".into(), json!(to));
    }
    if !text.is_empty() {
        row.insert("text".into(), json!(text));
    }
    if !detail.is_empty() {
        row.insert("detail".into(), json!(detail));
    }
    out.push(Value::Object(row));
}

fn clip_detail(text: &str) -> String {
    let clean = text.trim();
    let mut out: String = clean.chars().take(12000).collect();
    if clean.chars().count() > 12000 {
        out.push('…');
    }
    out
}

fn line_summary(text: &str) -> String {
    let Some(line) = text.lines().map(str::trim).find(|line| !line.is_empty()) else {
        return String::new();
    };
    let one = line.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out: String = one.chars().take(120).collect();
    if one.chars().count() > 120 {
        out.push('…');
    }
    out
}

fn is_system_notice(raw: &str) -> bool {
    raw.trim_start().starts_with("<system-notice")
}

fn tag_attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=");
    let mut from = 0usize;
    while let Some(rel) = tag[from..].find(&needle) {
        let idx = from + rel;
        let boundary = tag[..idx]
            .chars()
            .next_back()
            .map_or(true, |c| c.is_whitespace() || c == '<');
        if boundary {
            let rest = tag[idx + needle.len()..].trim_start();
            let open = rest.chars().next()?;
            if !matches!(open, '"' | '\'' | '“' | '”' | '‘' | '’') {
                return None;
            }
            let tail = &rest[open.len_utf8()..];
            let end = tail.find(|c| matches!(c, '"' | '\'' | '“' | '”' | '‘' | '’'))?;
            return Some(tail[..end].to_string());
        }
        from = idx + needle.len();
    }
    None
}

fn notice_level(status: Option<&str>) -> &'static str {
    match status.map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("failed" | "error") => "error",
        Some("canceled" | "cancelled" | "stopped") => "warning",
        _ => "info",
    }
}

// Mirrors Paseo's OMP adapter (system-notice.ts): level comes from
// <task-result status>, label is `Background job <id> <status>` when that tag has
// an id, else the first non-tag line inside <system-notice> (fallback System notice).
fn system_notice_info(raw: &str) -> (&'static str, String) {
    let trimmed = raw.trim_start();
    let lower = trimmed.to_ascii_lowercase();
    let mut status: Option<String> = None;
    if let Some(pos) = lower.find("<task-result") {
        let tag = &trimmed[pos..];
        let tag = &tag[..tag.find('>').unwrap_or(tag.len())];
        let id = tag_attr(tag, "id").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let st = tag_attr(tag, "status").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        status = st.clone();
        if let Some(id) = id {
            return (
                notice_level(st.as_deref()),
                format!("Background job {id} {}", st.unwrap_or_else(|| "completed".into())),
            );
        }
    }
    let body_start = trimmed.find('>').map(|i| i + 1).unwrap_or(trimmed.len());
    let rest = &trimmed[body_start..];
    let close = rest.to_ascii_lowercase().find("</system-notice>").unwrap_or(rest.len());
    let body = &rest[..close];
    let label = body
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('<'))
        .unwrap_or("System notice")
        .to_string();
    (notice_level(status.as_deref()), label)
}

fn skill_prompt_user_text(v: &Value) -> Option<String> {
    if v["customType"].as_str() != Some("skill-prompt") || v["attribution"].as_str() != Some("user") {
        return None;
    }
    let name = v["details"]["name"].as_str()?.trim();
    if name.is_empty() {
        return None;
    }
    let args = v["details"]["args"].as_str().unwrap_or_default().trim();
    Some(if args.is_empty() {
        format!("/skill:{name}")
    } else {
        format!("/skill:{name} {args}")
    })
}

fn advisor_fields(v: &Value, raw: &str) -> Option<(String, String)> {
    if v["customType"].as_str() != Some("advisor") {
        return None;
    }
    let mut lines: Vec<String> = Vec::new();
    let mut blockers = 0usize;
    if let Some(notes) = v["details"]["notes"].as_array() {
        for note in notes {
            let text = note["note"].as_str().map(str::trim).filter(|s| !s.is_empty());
            let Some(text) = text else { continue };
            let severity = note["severity"]
                .as_str()
                .filter(|s| matches!(*s, "nit" | "concern" | "blocker"));
            if severity == Some("blocker") {
                blockers += 1;
            }
            let advisor = note["advisor"].as_str().map(str::trim).filter(|s| !s.is_empty());
            let prefix = [
                severity.map(|s| format!("[{s}]")),
                advisor.map(|s| format!("[{s}]")),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" ");
            lines.push(if prefix.is_empty() {
                text.to_string()
            } else {
                format!("{prefix} {text}")
            });
        }
    }
    let count = lines.len();
    let title = if count == 0 {
        "Advisor".to_string()
    } else {
        let mut label = format!("Advisor · {count} {}", if count == 1 { "note" } else { "notes" });
        if blockers > 0 {
            label.push_str(&format!(
                " · {blockers} {}",
                if blockers == 1 { "blocker" } else { "blockers" }
            ));
        }
        label
    };
    let detail = if lines.is_empty() {
        clip_detail(raw)
    } else {
        clip_detail(&lines.join("\n\n"))
    };
    Some((title, detail))
}

fn custom_message_fields(name: &str, raw: &str) -> (String, String) {
    let clean = raw.trim();
    let title = line_summary(clean);
    let title = if title.is_empty() {
        if name.is_empty() { "custom-message".to_string() } else { name.to_string() }
    } else {
        title
    };
    let detail = if !clean.is_empty() && clean != title {
        clip_detail(clean)
    } else {
        String::new()
    };
    (title, detail)
}

enum CustomMapped {
    Hidden,
    SkillUser(String),
    Tool { name: String, hint: String, detail: String },
    Notification { level: &'static str, text: String },
}

fn classify_custom_message(v: &Value) -> CustomMapped {
    if v["display"].as_bool() == Some(false) {
        return CustomMapped::Hidden;
    }
    let raw = text_of(&v["content"]);
    if raw.trim().is_empty() {
        return CustomMapped::Hidden;
    }
    if let Some(text) = skill_prompt_user_text(v) {
        return CustomMapped::SkillUser(text);
    }
    if let Some((title, detail)) = advisor_fields(v, &raw) {
        return CustomMapped::Tool { name: "advisor".into(), hint: title, detail };
    }
    if is_system_notice(&raw) {
        let (level, text) = system_notice_info(&raw);
        return CustomMapped::Notification { level, text };
    }
    let custom_type = v["customType"].as_str().unwrap_or_default().trim();
    let name = if custom_type.is_empty() { "custom-message".to_string() } else { custom_type.to_string() };
    let (hint, detail) = custom_message_fields(&name, &raw);
    CustomMapped::Tool { name, hint, detail }
}

fn push_custom_message(
    out: &mut Vec<Value>,
    v: &Value,
    ts: Option<i64>,
    turn_user: &mut Option<usize>,
    turn_start: &mut i64,
    turn_last: &mut i64,
    turn_state: &mut String,
) {
    match classify_custom_message(v) {
        CustomMapped::Hidden => {}
        CustomMapped::SkillUser(text) => {
            mark_turn(out, turn_user.take(), *turn_start, *turn_last, turn_state);
            turn_state.clear();
            out.push(json!({"role": "user", "text": text}));
            *turn_user = Some(out.len() - 1);
            *turn_start = ts.unwrap_or(0);
            *turn_last = *turn_start;
        }
        CustomMapped::Tool { name, hint, detail } => {
            out.push(json!({
                "role": "tool",
                "name": name,
                "hint": hint,
                "detail": detail,
                "done": true,
                "failed": false,
            }));
        }
        CustomMapped::Notification { level, text } => {
            out.push(json!({"role": "notification", "level": level, "text": text}));
        }
    }
}

fn history_messages(path: &Path) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut tools: HashMap<String, usize> = HashMap::new();
    let mut goal_tool_ids: HashSet<String> = HashSet::new();
    let mut goal_mode: Option<String> = None;
    let mut last_goal: Option<Value> = None;
    let mut turn_user: Option<usize> = None;
    let mut turn_start = 0i64;
    let mut turn_last = 0i64;
    let mut turn_state = String::new();
    let Ok(file) = std::fs::File::open(path) else {
        return out;
    };
    let records: Vec<Value> = BufReader::new(file)
        .lines()
        .map_while(Result::ok)
        .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
        .collect();
    for (idx, v) in records.iter().enumerate() {
        let typ = v["type"].as_str().unwrap_or_default();
        let ts = v["timestamp"].as_str().and_then(iso_ms);
        if typ == "mode_change" {
            match v["mode"].as_str().unwrap_or_default() {
                "goal" => {
                    if let Some(goal) = v["data"]["goal"].as_object().map(|_| v["data"]["goal"].clone()) {
                        let objective = goal["objective"].as_str().unwrap_or_default();
                        let prev_obj = last_goal.as_ref().and_then(|g| g["objective"].as_str()).unwrap_or_default();
                        let event = if goal_mode.as_deref() == Some("goal_paused") && prev_obj == objective {
                            Some("resumed")
                        } else if goal_mode.as_deref() == Some("goal") && prev_obj == objective {
                            None
                        } else if matches!(goal_mode.as_deref(), Some("goal" | "goal_paused")) && prev_obj == objective {
                            Some("resumed")
                        } else {
                            Some("set")
                        };
                        if let Some(event) = event {
                            push_goal_row(&mut out, event, &goal, ts);
                        }
                        last_goal = Some(goal);
                    }
                    goal_mode = Some("goal".into());
                }
                "goal_paused" => {
                    if let Some(goal) = v["data"]["goal"].as_object().map(|_| v["data"]["goal"].clone()) {
                        if goal_resume_flicker(&records, idx, &goal, ts) {
                            continue;
                        }
                        push_goal_row(&mut out, "paused", &goal, ts);
                        last_goal = Some(goal);
                    }
                    goal_mode = Some("goal_paused".into());
                }
                "none" => {
                    let completed_next = records.get(idx + 1).is_some_and(|next| {
                        next["type"] == "custom" && next["customType"] == "goal-completed"
                    });
                    if !completed_next {
                        if matches!(goal_mode.as_deref(), Some("goal" | "goal_paused")) {
                            if let Some(goal) = last_goal.as_ref() {
                                push_goal_row(&mut out, "dropped", goal, ts);
                            }
                        }
                    }
                    goal_mode = Some("none".into());
                    last_goal = None;
                }
                _ => {}
            }
            continue;
        }
        if typ == "custom" && v["customType"] == "goal-completed" {
            let data = &v["data"];
            let goal = json!({
                "objective": data["objective"].as_str().unwrap_or_default(),
                "status": "complete",
                "tokensUsed": data["tokensUsed"],
                "tokenBudget": data["tokenBudget"],
                "timeUsedSeconds": data["timeUsedSeconds"],
            });
            push_goal_row(&mut out, "completed", &goal, ts);
            last_goal = None;
            goal_mode = Some("none".into());
            continue;
        }
        // These are engine control state, not conversation. Paseo's OMP adapter
        // keeps them out of the transcript (the header/settings already show the
        // current model, effort and tier). Showing each one as a colored row was
        // the main source of timeline-event noise.
        if matches!(
            typ,
            "model_change"
                | "thinking_level_change"
                | "service_tier_change"
                | "ttsr_injection"
                | "custom"
        ) {
            continue;
        }
        if typ == "compaction" {
            let detail = clip_detail(v["summary"].as_str().unwrap_or_default());
            push_event_row_detail(&mut out, "compaction", "", "", "", "", &detail);
            continue;
        }
        if typ == "custom_message" {
            push_custom_message(
                &mut out,
                v,
                ts,
                &mut turn_user,
                &mut turn_start,
                &mut turn_last,
                &mut turn_state,
            );
            continue;
        }
        if matches!(typ, "session" | "title" | "model_usage") {
            continue;
        }
        if typ != "message" {
            // Unknown top-level records are engine/control metadata, not chat rows.
            continue;
        }
        let m = &v["message"];
        let ts = v["timestamp"].as_str().and_then(iso_ms);
        let role = m["role"].as_str().unwrap_or_default();
        if role == "user" {
            let imgs = images_of(&m["content"], 8);
            let mut text = text_of(&m["content"]);
            // A screenshot pasted without text has no text to show, but dropping
            // the prompt would leave the turn hanging under someone else's reply.
            if text.trim().is_empty() {
                if imgs.is_empty() {
                    continue;
                }
                text = "[image]".into();
            }
            let (body, files) = split_prompt_attachments(&text);
            mark_turn(&mut out, turn_user.take(), turn_start, turn_last, &turn_state);
            turn_state.clear();
            let mut attachments: Vec<Value> = imgs
                .into_iter()
                .map(|im| {
                    json!({
                        "id": "",
                        "name": "image",
                        "mime": im["mimeType"],
                        "size": 0,
                        "kind": "image",
                        "status": "ready",
                        "preview": im["url"],
                    })
                })
                .collect();
            for (name, path) in files {
                let mime = image_name_mime(&name);
                attachments.push(json!({
                    "id": "",
                    "name": name,
                    "mime": mime.unwrap_or("application/octet-stream"),
                    "size": 0,
                    "kind": if mime.is_some() { "image" } else { "file" },
                    "status": "ready",
                    "path": path,
                }));
            }
            let mut row = json!({"role": "user", "text": body});
            if !attachments.is_empty() {
                row["attachments"] = Value::Array(attachments);
            }
            out.push(row);
            turn_user = Some(out.len() - 1);
            turn_start = ts.unwrap_or(0);
            turn_last = turn_start;
            continue;
        }
        if role == "custom" {
            push_custom_message(
                &mut out,
                m,
                ts,
                &mut turn_user,
                &mut turn_start,
                &mut turn_last,
                &mut turn_state,
            );
            continue;
        }
        if let Some(t) = ts {
            if turn_start == 0 {
                turn_start = t;
            }
            if t > turn_last {
                turn_last = t;
            }
        }
        match role {
            "user" => {}
            "assistant" => {
                if let Some(stop) = m["stopReason"].as_str() {
                    if matches!(stop, "aborted" | "error") {
                        turn_state = stop.to_string();
                    }
                }
                let mut text = String::new();
                let flush = |out: &mut Vec<Value>, text: &mut String| {
                    if !text.trim().is_empty() {
                        out.push(json!({"role": "assistant", "text": std::mem::take(text)}));
                    } else {
                        text.clear();
                    }
                };
                match &m["content"] {
                    Value::String(s) => out.push(json!({"role": "assistant", "text": s})),
                    Value::Array(parts) => {
                        for part in parts {
                            match part["type"].as_str().unwrap_or_default() {
                                "text" => {
                                    if !text.is_empty() {
                                        text.push('\n');
                                    }
                                    text.push_str(part["text"].as_str().unwrap_or_default());
                                }
                                "thinking" | "reasoning" => {
                                    flush(&mut out, &mut text);
                                    let t = part["thinking"]
                                        .as_str()
                                        .or_else(|| part["text"].as_str())
                                        .unwrap_or_default();
                                    if !t.trim().is_empty() {
                                        out.push(json!({"role": "thinking", "text": t}));
                                    }
                                }
                                "toolCall" => {
                                    flush(&mut out, &mut text);
                                    if part["name"].as_str() == Some("goal") {
                                        if let Some(id) = part["id"].as_str() {
                                            goal_tool_ids.insert(id.to_string());
                                        }
                                        continue;
                                    }
                                    let a = &part["arguments"];
                                    let hint = ["command", "path", "pattern", "query", "description"]
                                        .iter()
                                        .find_map(|k| a[*k].as_str())
                                        .unwrap_or_default();
                                    if let Some(id) = part["id"].as_str() {
                                        tools.insert(id.to_string(), out.len());
                                    }
                                    out.push(json!({
                                        "role": "tool",
                                        "name": part["name"].as_str().unwrap_or("tool"),
                                        "hint": hint,
                                        "done": true,
                                    }));
                                }
                                _ => {}
                            }
                        }
                    }
                    _ => {}
                }
                flush(&mut out, &mut text);
            }
            "toolResult" => {
                let is_goal = m["toolName"].as_str() == Some("goal")
                    || m["toolCallId"].as_str().is_some_and(|id| goal_tool_ids.contains(id));
                if is_goal {
                    continue;
                }
                let text = text_of(&m["content"]);
                let idx = m["toolCallId"]
                    .as_str()
                    .and_then(|id| tools.get(id).copied())
                    .or_else(|| {
                        out.iter()
                            .rposition(|r| r["role"] == "tool" && r["done"] != true)
                    });
                if let Some(i) = idx {
                    out[i]["done"] = json!(true);
                    out[i]["failed"] = json!(m["isError"].as_bool().unwrap_or(false));
                    if !text.is_empty() {
                        out[i]["detail"] = json!(truncate(&text, 20_000));
                    }
                    let images = images_of(&m["content"], 4);
                    if !images.is_empty() {
                        out[i]["images"] = json!(images);
                    }
                }
            }
            "bashExecution" => {
                let command = m["command"].as_str().unwrap_or_default();
                let output = m["output"].as_str().unwrap_or_default().trim();
                let exit = m["exitCode"].as_i64();
                let detail = if !output.is_empty() {
                    output.to_string()
                } else if let Some(code) = exit {
                    format!("exit code {code}")
                } else {
                    String::new()
                };
                out.push(json!({
                    "role": "tool",
                    "name": "bash",
                    "hint": command,
                    "detail": clip_detail(&detail),
                    "done": true,
                    "failed": m["cancelled"].as_bool().unwrap_or(false),
                }));
            }
            "developer" => {
                // Paseo's OMP adapter hides rule-violation/system reminders but keeps
                // other developer messages as an expandable custom tool row.
                let content = text_of(&m["content"]);
                let trimmed = content.trim();
                let reminder = trimmed.strip_prefix("<system-reminder").is_some_and(|rest| {
                    (rest.starts_with('>') || rest.starts_with(char::is_whitespace))
                        && trimmed.ends_with("</system-reminder>")
                });
                if reminder {
                    continue;
                }
                let fallback = format!("[developer] {content}");
                let hint = line_summary(&fallback);
                out.push(json!({
                    "role": "tool",
                    "name": "custom-message",
                    "hint": if hint.is_empty() { "developer".to_string() } else { hint },
                    "detail": clip_detail(&fallback),
                    "done": true,
                    "failed": false,
                }));
            }
            _ => {}
        }
    }
    mark_turn(&mut out, turn_user.take(), turn_start, turn_last, &turn_state);
    plans_per_turn(&mut out);
    out
}

// The `todo` tool prints the whole plan on every call, so history can rebuild the
// plan card each turn showed. Two shapes exist across engine versions; the
// per-phase listing is exact and preferred, the "Remaining items" list is a
// lossy fallback (it omits completed tasks).
fn todo_phases(text: &str) -> Vec<Value> {
    let mut phases: Vec<(String, Vec<Value>)> = Vec::new();
    let mut current: Option<usize> = None;
    for raw in text.lines() {
        let line = raw.trim_end();
        let body = line.trim_start();
        let indent = line.len() - body.len();
        if let Some(name) = body.strip_suffix(':') {
            if indent == 2 {
                let name = name.trim();
                if !name.is_empty() {
                    phases.push((name.to_string(), Vec::new()));
                    current = Some(phases.len() - 1);
                    continue;
                }
            }
        }
        if indent >= 4 {
            if let Some(rest) = body.strip_prefix("- [") {
                let Some((mark, tail)) = rest.split_once(']') else { continue };
                let mut content = tail.trim().to_string();
                if content.is_empty() {
                    continue;
                }
                let done = mark.trim().eq_ignore_ascii_case("x");
                let running = content.ends_with("(in progress)");
                if running {
                    content.truncate(content.len() - "(in progress)".len());
                    content = content.trim().to_string();
                }
                let status = if done {
                    "completed"
                } else if running {
                    "in_progress"
                } else {
                    "pending"
                };
                if let Some(i) = current {
                    phases[i].1.push(json!({"content": content, "status": status}));
                }
            }
        }
    }
    if phases.iter().any(|(_, tasks)| !tasks.is_empty()) {
        return phases
            .into_iter()
            .map(|(name, tasks)| json!({"name": name, "tasks": tasks}))
            .collect();
    }
    // Fallback: "  - Task [in_progress] (Phase)".
    let mut out: Vec<(String, Vec<Value>)> = Vec::new();
    for raw in text.lines() {
        let body = raw.trim();
        let Some(rest) = body.strip_prefix("- ") else { continue };
        let Some((content, tail)) = rest.rsplit_once(" [") else { continue };
        let Some((status, tail)) = tail.split_once(']') else { continue };
        let status = status.trim();
        if !matches!(status, "pending" | "in_progress" | "completed" | "abandoned") {
            continue;
        }
        let phase = tail.trim().trim_start_matches('(').trim_end_matches(')').trim().to_string();
        match out.iter_mut().find(|(name, _)| *name == phase) {
            Some((_, tasks)) => tasks.push(json!({"content": content.trim(), "status": status})),
            None => out.push((phase, vec![json!({"content": content.trim(), "status": status})])),
        }
    }
    out.into_iter()
        .map(|(name, tasks)| json!({"name": name, "tasks": tasks}))
        .collect()
}

// One plan card per turn, at the bottom of that turn (after its working/output):
// the last snapshot the turn wrote, so a reload draws exactly what the live page
// drew. A turn that wrote no plan gets none — plan cards stay with their turn
// instead of one plan being inherited across the whole chat.
fn plans_per_turn(out: &mut Vec<Value>) {
    for row in out.iter_mut() {
        if row["role"] == "tool" && row["name"] == "todo" {
            let phases = todo_phases(row["detail"].as_str().unwrap_or_default());
            if !phases.is_empty() {
                *row = json!({"role": "plan", "phases": phases, "open": false});
            }
        }
    }
    let rows = std::mem::take(out);
    let mut kept: Vec<Value> = Vec::with_capacity(rows.len());
    let mut turn: Vec<Value> = Vec::new();
    let flush = |kept: &mut Vec<Value>, turn: &mut Vec<Value>| {
        if turn.is_empty() {
            return;
        }
        let mut own: Option<Value> = None;
        let mut rest: Vec<Value> = Vec::with_capacity(turn.len());
        for r in turn.drain(..) {
            if r["role"] == "plan" {
                own = Some(r);
            } else {
                rest.push(r);
            }
        }
        let user = if rest.first().map(|r| r["role"] == "user").unwrap_or(false) {
            Some(rest.remove(0))
        } else {
            None
        };
        // The plan sits after the turn's content, but before trailing standalone
        // rows (goal lifecycle, model/effort events) that happened after the
        // answer, so a goal set never appears above the prior plan.
        let insert_at = rest
            .iter()
            .rposition(|r| {
                matches!(
                    r["role"].as_str(),
                    Some("assistant" | "thinking" | "tool" | "goal")
                )
            })
            .map(|i| i + 1)
            .unwrap_or(0);
        let tail = rest.split_off(insert_at.min(rest.len()));
        if let Some(u) = user {
            kept.push(u);
        }
        kept.extend(rest);
        if let Some(p) = own {
            kept.push(p);
        }
        kept.extend(tail);
    };
    for row in rows {
        if row["role"] == "user" || row["role"] == "goal" {
            flush(&mut kept, &mut turn);
        }
        turn.push(row);
    }
    flush(&mut kept, &mut turn);
    kept.retain(|r| r["role"] != "plan" || !r["phases"].as_array().map_or(true, |p| p.is_empty()));
    *out = kept;
}

// A matching user row counts as the live prompt when it is the tail, or when the
// transcript was touched at/after the prompt was sent (its work rows follow it).
// Otherwise it is an identical prompt from an earlier turn and must not mask the
// new prompt that omp has not written yet.
fn turn_prompt_missing(history: &[Value], text: &str, file_fresh: bool) -> bool {
    let text = text.trim();
    if text.is_empty() {
        return false;
    }
    let Some(i) = history.iter().rposition(|m| {
        m["role"] == "user" && m["text"].as_str().map(str::trim) == Some(text)
    }) else {
        return true;
    };
    i + 1 < history.len() && !file_fresh
}

fn mark_turn(out: &mut Vec<Value>, idx: Option<usize>, start: i64, last: i64, state: &str) {
    if start <= 0 || last < start {
        return;
    }
    let ms = last - start;
    if let Some(i) = idx {
        out[i]["elapsedMs"] = json!(ms);
        out[i]["completedAt"] = json!(last);
        if !state.is_empty() {
            out[i]["state"] = json!(state);
        }
    }
    let mut footer = json!({
        "role": "turn_footer",
        "elapsedMs": ms,
        "completedAt": last,
    });
    if !state.is_empty() {
        footer["state"] = json!(state);
    }
    // Footer follows the last answer/work row of its turn, not later standalone
    // goal/notification rows that arrived after the turn ended.
    let insert_at = out
        .iter()
        .rposition(|r| matches!(r["role"].as_str(), Some("assistant" | "thinking" | "tool" | "plan")))
        .map(|i| i + 1)
        .unwrap_or(out.len());
    out.insert(insert_at, footer);
}

// Top-level session records carry RFC3339 UTC timestamps; no chrono needed.
fn iso_ms(s: &str) -> Option<i64> {
    let s = s.trim().trim_end_matches('Z');
    let (date, time) = s.split_once('T')?;
    let mut dp = date.split('-');
    let y: i64 = dp.next()?.parse().ok()?;
    let mo: i64 = dp.next()?.parse().ok()?;
    let d: i64 = dp.next()?.parse().ok()?;
    let mut tp = time.split(':');
    let h: i64 = tp.next()?.parse().ok()?;
    let mi: i64 = tp.next()?.parse().ok()?;
    let sec = tp.next()?;
    let (sec, frac) = sec.split_once('.').unwrap_or((sec, ""));
    let se: i64 = sec.parse().ok()?;
    let mut f = frac.to_string();
    f.truncate(3);
    while f.len() < 3 {
        f.push('0');
    }
    let ms: i64 = f.parse().ok()?;
    let days = days_from_civil(y, mo, d);
    Some(((days * 24 + h) * 60 + mi) * 60_000 + se * 1000 + ms)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

const ATTACH_HEADER: &str = "\n\nAttached files (local paths; inspect them with your tools):";

// Attach-by-path prompts carry a server-appended bullet list. Keep it out of the
// bubble text and rebuild the attachments so a reload has the same previews/paths.
fn split_prompt_attachments(text: &str) -> (String, Vec<(String, String)>) {
    let Some(idx) = text.rfind(ATTACH_HEADER) else {
        return (text.to_string(), Vec::new());
    };
    let rest = &text[idx + ATTACH_HEADER.len()..];
    let mut files = Vec::new();
    for raw in rest.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let Some(item) = line.strip_prefix("- ") else {
            return (text.to_string(), Vec::new());
        };
        let Some((name, path)) = item.split_once(": ") else {
            return (text.to_string(), Vec::new());
        };
        if path.trim().is_empty() {
            return (text.to_string(), Vec::new());
        }
        files.push((name.trim().to_string(), path.trim().to_string()));
    }
    if files.is_empty() {
        return (text.to_string(), Vec::new());
    }
    (text[..idx].to_string(), files)
}

fn text_of(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter(|p| p["type"] == "text")
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

// Tool results can carry screenshots (computer use, image reads). Store them
// once under ~/.cache/omp-web/tool-images and send a URL, not base64.
fn images_of(content: &Value, limit: usize) -> Vec<Value> {
    let Value::Array(parts) = content else {
        return Vec::new();
    };
    parts
        .iter()
        .filter(|p| p["type"] == "image")
        .filter_map(|p| {
            let data = p["data"].as_str().or_else(|| p["source"]["data"].as_str())?;
            let mime = p["mimeType"]
                .as_str()
                .or_else(|| p["source"]["media_type"].as_str())
                .unwrap_or("image/png");
            let url = store_tool_image(data, mime)?;
            Some(json!({"mimeType": mime, "url": url}))
        })
        .take(limit)
        .collect()
}

// Never put base64 screenshots in the WebSocket history: write once under a
// content hash and send the browser a cached URL.
fn store_tool_image(data: &str, mime: &str) -> Option<String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).ok()?;
    if bytes.is_empty() || bytes.len() > 12 * 1024 * 1024 {
        return None;
    }
    let ext = match mime {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/svg+xml" => "svg",
        _ => "png",
    };
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    let name = format!("{:016x}.{ext}", h.finish());
    let dir = home().join(".cache/omp-web/tool-images");
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join(&name);
    if !path.exists() {
        std::fs::write(&path, &bytes).ok()?;
    }
    Some(format!("/tool-image/{name}"))
}

fn externalize_tool_images(v: &mut Value) {
    for key in ["result", "partialResult"] {
        let Some(parts) = v.get_mut(key).and_then(|x| x.get_mut("content")).and_then(Value::as_array_mut)
        else {
            continue;
        };
        for p in parts {
            if p.get("type").and_then(Value::as_str) != Some("image") {
                continue;
            }
            let data = p.get("data").and_then(Value::as_str).map(str::to_string);
            let mime = p
                .get("mimeType")
                .and_then(Value::as_str)
                .or_else(|| p.get("source").and_then(|s| s.get("media_type")).and_then(Value::as_str))
                .unwrap_or("image/png")
                .to_string();
            let Some(url) = data.and_then(|data| store_tool_image(&data, &mime)) else {
                continue;
            };
            if let Some(obj) = p.as_object_mut() {
                obj.remove("data");
                obj.insert("url".into(), json!(url));
            }
        }
    }
}

fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        s.to_string()
    } else {
        let mut end = max.min(s.len());
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        format!("{}…", &s[..end])
    }
}

fn list_dirs(path: &str, tx: &UnboundedSender<Value>) {
    let base = if path.trim().is_empty() {
        home()
    } else if let Some(rest) = path.trim().strip_prefix("~/") {
        home().join(rest)
    } else {
        PathBuf::from(path)
    };
    let tx = tx.clone();
    tokio::task::spawn_blocking(move || {
        let base = if base.is_dir() { base } else { home() };
        let mut entries = Vec::new();
        if let Ok(rd) = std::fs::read_dir(&base) {
            for e in rd.flatten() {
                let p = e.path();
                if !p.is_dir() {
                    continue;
                }
                let name = e.file_name().to_string_lossy().to_string();
                entries.push(json!({
                    "name": name,
                    "path": p.display().to_string(),
                    "hidden": name.starts_with('.'),
                }));
                if entries.len() >= 500 {
                    break;
                }
            }
        }
        entries.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        let parent = base.parent().map(|p| p.display().to_string());
        let _ = tx.send(json!({
            "type": "dirs",
            "path": base.display().to_string(),
            "parent": parent,
            "entries": entries,
        }));
    });
}

fn rename_session(path: &Path, title: &str) -> std::io::Result<()> {
    let text = std::fs::read_to_string(path)?;
    let mut out = String::new();
    let mut wrote = false;
    for line in text.lines() {
        let Ok(mut v) = serde_json::from_str::<Value>(line) else {
            out.push_str(line);
            out.push('\n');
            continue;
        };
        if v["type"] == "title" {
            v["title"] = json!(title);
            wrote = true;
        }
        out.push_str(&v.to_string());
        out.push('\n');
    }
    if !wrote {
        out.insert_str(0, &format!("{}\n", json!({"type": "title", "title": title})));
    }
    // Write beside the file and rename: a crash mid-write must never truncate a
    // transcript the CLI can still resume.
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    std::fs::write(&tmp, out)?;
    std::fs::rename(&tmp, path)
}

fn trash_session(path: &Path) -> std::io::Result<PathBuf> {
    let trash = home().join(".Trash");
    let _ = std::fs::create_dir_all(&trash);
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("session.jsonl");
    let mut target = trash.join(name);
    let mut n = 1;
    while target.exists() {
        target = trash.join(format!("{n}-{name}"));
        n += 1;
    }
    std::fs::rename(path, &target)?;
    Ok(target)
}

// A session file is resumable only when its head carries a `session` record;
// omp refuses the rest with a stack trace. Check here so the page can explain
// it before spawning a process that exits in milliseconds.
fn has_session_header(path: &Path) -> bool {
    read_record(path, "session").is_some()
}

/// Why a resume cannot work, as a stable code the page can translate.
/// `missing` is normal: a fresh chat learns its `sessionFile` before it writes
/// the file, so a reload of an untouched chat must not look corrupt.
enum ResumeBlock {
    Missing,
    NoHeader,
}

fn resume_block(path: &Path) -> Option<ResumeBlock> {
    if !path.exists() {
        return Some(ResumeBlock::Missing);
    }
    if !has_session_header(path) {
        return Some(ResumeBlock::NoHeader);
    }
    None
}

fn session_id(path: &Path) -> String {
    read_record(path, "session")
        .and_then(|v| v["id"].as_str().map(str::to_string))
        .unwrap_or_default()
}

fn session_owner_key(path: &Path) -> String {
    let id = session_id(path);
    if id.is_empty() { path.display().to_string() } else { id }
}

fn session_parent(path: &Path) -> Option<String> {
    read_record(path, "session").and_then(|v| {
        v["parentSession"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| v["continuationOf"].as_str().filter(|s| !s.is_empty()))
            .map(str::to_string)
    })
}

fn held_ids(ids: &[String]) -> Vec<String> {
    if ids.is_empty() {
        return Vec::new();
    }
    let mut cmd = Command::new(omp_bin());
    cmd.arg("session").arg("lease").arg("--json").arg("--");
    for id in ids {
        cmd.arg(id);
    }
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    let Ok(v) = serde_json::from_slice::<Value>(&out.stdout) else {
        return Vec::new();
    };
    v["held"]
        .as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

const CUSTOM_VERSION_URL: &str =
    "https://raw.githubusercontent.com/quangtiss/omp-custom/main/VERSION";

// The repo VERSION is the one version source (AGENTS.md). A source build has no
// install stamp; falling back to CARGO_PKG_VERSION would report 0.1.0 and nag an
// update on every page open.
const REPO_VERSION: &str = include_str!("../../../VERSION");

fn custom_version_from_stamp(text: &str) -> Option<String> {
    // Older Windows PowerShell `Set-Content -Encoding utf8` wrote a BOM.
    let text = text.trim_start_matches('\u{feff}');
    let v: Value = serde_json::from_str(text).ok()?;
    v["version"].as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

fn installed_custom_version() -> String {
    let p = home().join(".omp/agent/.omp-custom.json");
    if let Ok(text) = std::fs::read_to_string(p) {
        if let Some(ver) = custom_version_from_stamp(&text) {
            return ver;
        }
    }
    let repo = REPO_VERSION.trim();
    if !repo.is_empty() {
        return repo.to_string();
    }
    env!("CARGO_PKG_VERSION").to_string()
}

fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches('v').split(['-', '+']).next()?;
    let mut it = core.split('.');
    Some((it.next()?.parse().ok()?, it.next()?.parse().ok()?, it.next()?.parse().ok()?))
}

fn check_update(tx: &UnboundedSender<Value>) {
    let tx = tx.clone();
    tokio::task::spawn_blocking(move || {
        let current = installed_custom_version();
        let latest = Command::new("curl")
            .args(["-fsSL", "--max-time", "8", CUSTOM_VERSION_URL])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let available = latest
            .as_deref()
            .and_then(|l| Some(parse_version(l)? > parse_version(&current)?))
            .unwrap_or(false);
        // The engine ships on its own train; report it rather than pretend one
        // VERSION covers both.
        let engine = Command::new("omp")
            .arg("--version")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().trim_start_matches("omp/").to_string())
            .filter(|s| !s.is_empty());
        let _ = tx.send(json!({
            "type": "update",
            "current": current,
            "latest": latest,
            "available": available,
            "engine": engine,
        }));
    });
}

// One update covers everything: core omp, omp-custom config/extensions/skills
// and the omp-web binary all come from the single updater command. The bridge
// only owns the final decision to restart itself after the child exits.
fn unified_update_command() -> Command {
    #[cfg(not(windows))]
    {
        // --no-restart: this child must not stop its parent server mid-update;
        // the bridge restarts itself after answering the page. Prefer the
        // installed absolute path so a server launched without ~/.local/bin in
        // PATH can still update.
        let bin_dir = std::env::var_os("OMP_CUSTOM_BIN_DIR")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home().join(".local/bin"));
        let local = bin_dir.join("omp-custom-update");
        let mut c = if local.is_file() {
            Command::new(local)
        } else {
            Command::new("omp-custom-update")
        };
        c.args(["--quiet", "--no-restart"]);
        c
    }
    #[cfg(windows)]
    {
        let mut c = Command::new("powershell");
        c.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "$ErrorActionPreference='Stop'; try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}; $base = if ($env:OMP_INSTALL_DIR) { $env:OMP_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'omp' }; $u = Join-Path $base 'omp-custom-update.ps1'; if (Test-Path $u) { & $u --quiet --no-restart; exit $LASTEXITCODE }; & omp update; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex",
        ]);
        c
    }
}

fn parse_update_progress(line: &str) -> Option<(u8, String, String)> {
    let rest = line.strip_prefix("OMP_PROGRESS\t")?;
    let mut parts = rest.splitn(3, '\t');
    let raw = parts.next()?.trim().parse::<u8>().ok()?;
    if raw > 100 {
        return None;
    }
    let pct = raw.min(99);
    let key = parts.next().unwrap_or("update").trim().chars().take(40).collect();
    let text = parts.next().unwrap_or("").trim().chars().take(400).collect();
    Some((pct, key, text))
}

fn run_update(_layer: &str, port: u16, turns: Arc<Turns>, tx: &UnboundedSender<Value>) {
    let tx = tx.clone();
    tokio::task::spawn_blocking(move || {
        let mut step = "prepare".to_string();
        let mut pct: u8 = 2;
        let _ = tx.send(json!({"type": "update_progress", "pct": pct, "step": step}));
        let mut cmd = unified_update_command();
        // stdout is the install log; stderr carries structured OMP_PROGRESS
        // lines plus warnings and the truthful refusal to restart.
        cmd.stdout(Stdio::null()).stderr(Stdio::piped());
        // Env var instead of a new flag: older installed updaters that do not
        // know --progress still run, while the freshly fetched install script
        // inherits it and emits OMP_PROGRESS lines.
        cmd.env("OMP_UPDATE_PROGRESS", "1");
        let mut ok = true;
        let mut detail = String::new();
        let mut last_line = String::new();
        match cmd.spawn() {
            Ok(mut child) => {
                let (line_tx, line_rx) = std::sync::mpsc::channel::<String>();
                let reader = child.stderr.take().map(|err| {
                    thread::spawn(move || {
                        for line in BufReader::new(err).lines().map_while(Result::ok) {
                            let _ = line_tx.send(line);
                        }
                    })
                });
                // A blocked GitHub/raw download must not leave the modal at 4%
                // forever. Scripts also carry HTTP timeouts; this is the last guard
                // for an older installed updater or a stuck child process.
                let stall_secs = std::env::var("OMP_UPDATE_STALL_SECS")
                    .ok()
                    .and_then(|s| s.parse::<u64>().ok())
                    .filter(|s| *s >= 1)
                    .unwrap_or(150);
                let started = Instant::now();
                let hard_limit = Duration::from_secs(900);
                let mut timed_out = false;
                if let Some(reader) = reader {
                    loop {
                        match line_rx.recv_timeout(Duration::from_secs(stall_secs)) {
                            Ok(raw) => {
                                let line = raw.trim().to_string();
                                if line.is_empty() {
                                    continue;
                                }
                                if let Some((p, key, text)) = parse_update_progress(&line) {
                                    pct = p;
                                    if !key.is_empty() {
                                        step = key;
                                    }
                                    let _ = tx.send(json!({
                                        "type": "update_progress", "pct": pct, "step": step, "line": text
                                    }));
                                } else {
                                    last_line = line.chars().take(400).collect();
                                    let _ = tx.send(json!({
                                        "type": "update_progress", "pct": pct, "step": step,
                                        "line": last_line.clone()
                                    }));
                                }
                            }
                            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                                timed_out = true;
                                let _ = child.kill();
                                break;
                            }
                            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                        }
                        if started.elapsed() > hard_limit {
                            timed_out = true;
                            let _ = child.kill();
                            break;
                        }
                    }
                    let _ = reader.join();
                }
                let wait = child.wait();
                if timed_out {
                    ok = false;
                    detail = format!(
                        "cập nhật bị treo quá {stall_secs} giây không có phản hồi — kiểm tra mạng/GitHub rồi thử lại"
                    );
                } else {
                    match wait {
                        Ok(s) if s.success() => {}
                        Ok(s) => {
                            ok = false;
                            detail = if last_line.is_empty() {
                                format!("cập nhật thất bại (exit {})", s.code().unwrap_or(-1))
                            } else {
                                last_line.trim().to_string()
                            };
                        }
                        Err(e) => {
                            ok = false;
                            detail = e.to_string();
                        }
                    }
                }
            }
            Err(e) => {
                ok = false;
                detail = e.to_string();
            }
        }
        let mut restart = false;
        if ok {
            if turns.any() {
                detail = "Có phiên omp đang chạy — không khởi động lại để không dừng lượt đang chạy. Bản mới có hiệu lực sau khi bấm Khởi động lại omp-web hoặc chạy: omp-web restart".into();
            } else {
                restart = true;
                let _ = tx.send(json!({"type": "update_progress", "pct": 97, "step": "restart"}));
            }
            let _ = tx.send(json!({"type": "update_progress", "pct": 100, "step": "done"}));
        }
        let _ = tx.send(json!({
            "type": "update_result", "layer": "all", "ok": ok, "detail": detail, "restart": restart
        }));
        // Answer first, then swap the process: stop/start runs after a beat so
        // the page receives update_result and knows to reload on reconnect.
        if restart {
            spawn_restart(port);
        }
    });
}

// Detached so `omp-web stop` (which kills every child of this server) cannot
// take the restarter down with the process it is replacing.
#[cfg(windows)]
fn spawn_restart(port: u16) {
    // The running .exe is locked on Windows; install.ps1 installs the new build
    // beside it and updates omp-web-server.path, so a fresh wrapper start picks
    // it up. `start /B` launches the helper from cmd that exits immediately, so
    // the wrapper's taskkill /T of this server does not take the helper down.
    let candidates = [
        std::env::var_os("OMP_CUSTOM_BIN_DIR")
            .filter(|s| !s.is_empty())
            .map(|s| PathBuf::from(s).join("omp-web.ps1")),
        std::env::var_os("OMP_INSTALL_DIR")
            .filter(|s| !s.is_empty())
            .map(|s| PathBuf::from(s).join("omp-web.ps1")),
        std::env::var_os("LOCALAPPDATA")
            .filter(|s| !s.is_empty())
            .map(|s| PathBuf::from(s).join("omp").join("omp-web.ps1")),
    ];
    let wrapper = candidates.into_iter().flatten().find(|p| p.is_file());
    let script = windows_restart_script(port, wrapper.as_deref());
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    let _ = Command::new("cmd")
        .arg("/C")
        .arg("start")
        .arg("")
        .arg("/B")
        .arg("powershell")
        .arg("-NoProfile")
        .arg("-ExecutionPolicy")
        .arg("Bypass")
        .arg("-WindowStyle")
        .arg("Hidden")
        .arg("-EncodedCommand")
        .arg(&encoded)
        .spawn();
}

#[cfg(any(windows, test))]
fn windows_restart_script(port: u16, wrapper: Option<&Path>) -> String {
    if let Some(wrapper) = wrapper {
        let p = wrapper.to_string_lossy().replace('\'', "''");
        format!(
            "Start-Sleep -Milliseconds 1200; & powershell -NoProfile -ExecutionPolicy Bypass -File '{p}' restart {port}"
        )
    } else {
        format!("Start-Sleep -Milliseconds 1200; & omp-web restart {port}")
    }
}

#[cfg(not(windows))]
fn spawn_restart(port: u16) {
    let state_file = state_dir().join(format!("{port}.state"));
    let bin_dir = std::env::var_os("OMP_CUSTOM_BIN_DIR")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/bin"));
    let web_fallback = bin_dir.join("omp-web");
    let cmd = format!(
        "(sleep 1; W=$(command -v omp-web || echo \"{}\"); \
         cwd=$(sed -n 's/^cwd=//p' '{}' 2>/dev/null | head -n 1); \
         \"$W\" stop {port} >/dev/null 2>&1; \
         \"$W\" start --port {port} --cwd \"${{cwd:-$HOME}}\" --no-open >/dev/null 2>&1) >/dev/null 2>&1 &",
        web_fallback.display(),
        state_file.display()
    );
    let _ = Command::new("sh").arg("-c").arg(cmd).spawn();
}

fn omp_bin() -> String {
    if let Ok(bin) = std::env::var("OMP_BIN") {
        if !bin.is_empty() && Path::new(&bin).is_file() {
            return bin;
        }
    }
    #[cfg(windows)]
    let exe = "omp.exe";
    #[cfg(not(windows))]
    let exe = "omp";
    if let Some(path) = std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join(exe))
            .find(|candidate| candidate.is_file())
    }) {
        return path.display().to_string();
    }
    let mut candidates = Vec::new();
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|s| !s.is_empty()) {
            candidates.push(PathBuf::from(local).join("omp").join("omp.exe"));
        }
        candidates.push(home().join(".local/bin/omp.exe"));
        candidates.push(home().join("bin/omp.exe"));
    }
    #[cfg(not(windows))]
    {
        candidates.push(home().join(".local/bin/omp"));
        candidates.push(home().join("bin/omp"));
        candidates.push(PathBuf::from("/usr/local/bin/omp"));
        candidates.push(PathBuf::from("/usr/bin/omp"));
        #[cfg(target_os = "macos")]
        candidates.push(PathBuf::from("/opt/homebrew/bin/omp"));
    }
    for path in candidates {
        if path.is_file() {
            return path.display().to_string();
        }
    }
    if cfg!(windows) { "omp.exe".into() } else { "omp".into() }
}

// Keep one token across restarts so a bookmarked URL keeps working.
fn resolve_token() -> String {
    if let Ok(t) = std::env::var("OMP_WEB_TOKEN") {
        if !t.is_empty() {
            return t;
        }
    }
    let path = state_dir().join("token");
    if let Ok(saved) = std::fs::read_to_string(&path) {
        let saved = saved.trim();
        if saved.len() >= 16 {
            return saved.to_string();
        }
    }
    let token = make_token();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let data = format!("{token}\n");
    // The token is the only thing guarding the socket; keep it owner-only.
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&path)
        {
            use std::io::Write as _;
            let _ = f.write_all(data.as_bytes());
        }
    }
    #[cfg(not(unix))]
    let _ = std::fs::write(&path, data);
    token
}

fn make_token() -> String {
    let mut bytes = [0u8; 16];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let _ = f.read_exact(&mut bytes);
    } else {
        let t = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        bytes[..16].copy_from_slice(&t.to_le_bytes()[..16]);
        bytes[0..4].copy_from_slice(&std::process::id().to_le_bytes());
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn open_browser(url: &str) {
    let url = url.to_string();
    thread::spawn(move || {
        #[cfg(target_os = "macos")]
        let _ = Command::new("open").arg(&url).spawn();
        #[cfg(target_os = "windows")]
        let _ = Command::new("cmd").args(["/C", "start", "", &url]).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let _ = Command::new("xdg-open").arg(&url).spawn();
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn effort_levels_must_be_supported_by_the_model() {
        let levels = vec!["off".to_string(), "auto".to_string(), "low".to_string(), "medium".to_string(), "high".to_string()];
        assert!(effort_allowed(true, &levels, "high"));
        assert!(effort_allowed(true, &levels, "off"));
        assert!(!effort_allowed(true, &levels, "max"));
        assert!(!effort_allowed(true, &levels, "xhigh"));
        assert!(!effort_allowed(true, &levels, ""));
        // A model with no effort support reports an empty list.
        assert!(!effort_allowed(true, &[], "low"));
        // Levels are not trusted until get_state confirms the model.
        assert!(!effort_allowed(false, &levels, "low"));
    }

    #[test]
    fn turns_marker_follows_open_turns() {
        let marker = std::env::temp_dir().join(format!("omp-web-turns-{}.busy", std::process::id()));
        let turns = Turns { n: Mutex::new(0), marker: marker.clone() };
        let flag = Mutex::new(false);
        assert!(!turns.any());
        set_turn(&flag, &turns, true);
        set_turn(&flag, &turns, true); // idempotent: one turn, one count
        assert!(turns.any());
        assert!(marker.exists());
        set_turn(&flag, &turns, false);
        set_turn(&flag, &turns, false);
        assert!(!turns.any());
        assert!(!marker.exists());
        let _ = std::fs::remove_file(&marker);
    }

    #[test]
    fn history_rebuilds_text_thinking_and_tool_results() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-history-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"pondering"},{"type":"toolCall","id":"c1","name":"bash","arguments":{"command":"ls -la"}}]}}"#,
            r#"{"type":"message","message":{"role":"toolResult","toolCallId":"c1","isError":false,"content":[{"type":"text","text":"total 0"},{"type":"image","data":"aGk=","mimeType":"image/png"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(msgs.len(), 4);
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[1]["role"], "thinking");
        assert_eq!(msgs[1]["text"], "pondering");
        assert_eq!(msgs[2]["role"], "tool");
        assert_eq!(msgs[2]["hint"], "ls -la");
        assert_eq!(msgs[2]["detail"], "total 0");
        assert_eq!(msgs[2]["images"][0]["mimeType"], "image/png");
        assert!(msgs[2]["images"][0]["url"]
            .as_str()
            .unwrap_or_default()
            .starts_with("/tool-image/"));
        assert!(msgs[2]["images"][0]["data"].is_null());
        assert_eq!(msgs[3]["text"], "done");
    }

    #[test]
    fn history_keeps_compaction_and_maps_custom_messages_without_event_noise() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-events-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"title","title":""}"#,
            r#"{"type":"model_change","model":"fake/fake-1"}"#,
            r#"{"type":"thinking_level_change","thinkingLevel":"high"}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:01Z","message":{"role":"user","content":[{"type":"text","text":"events"}]}}"#,
            r#"{"type":"model_change","timestamp":"2026-01-01T00:00:02Z","model":"fake/fake-2"}"#,
            r#"{"type":"thinking_level_change","timestamp":"2026-01-01T00:00:03Z","thinkingLevel":"low"}"#,
            r#"{"type":"service_tier_change","timestamp":"2026-01-01T00:00:04Z","serviceTier":"priority"}"#,
            r#"{"type":"ttsr_injection","timestamp":"2026-01-01T00:00:05Z","injectedRules":["rule-a","rule-b"]}"#,
            r#"{"type":"compaction","timestamp":"2026-01-01T00:00:06Z","summary":"Archived earlier turns"}"#,
            r#"{"type":"custom","customType":"demo-event","timestamp":"2026-01-01T00:00:07Z","data":{"note":"hello"}}"#,
            r#"{"type":"custom","customType":"session_activation","timestamp":"2026-01-01T00:00:08Z"}"#,
            r#"{"type":"custom","customType":"tool_execution_start","timestamp":"2026-01-01T00:00:08Z","data":{}}"#,
            r#"{"type":"custom_message","customType":"demo-note","content":"Demo note for user","timestamp":"2026-01-01T00:00:09Z"}"#,
            r#"{"type":"custom_message","customType":"async-result","display":true,"content":"<system-notice>\nBackground job job-1 (echo hi) has completed.\n<task-result id=\"job-1\" status=\"completed\">\n<output>hi</output>\n</task-result>\n</system-notice>","timestamp":"2026-01-01T00:00:09Z"}"#,
            r#"{"type":"custom_message","customType":"launch-completion","display":true,"content":"Supervised process proc-1 exited with exit code 0.","timestamp":"2026-01-01T00:00:09Z"}"#,
            r#"{"type":"custom_message","customType":"hidden-note","display":false,"content":"Should not show","timestamp":"2026-01-01T00:00:10Z"}"#,
            r#"{"type":"demo_unknown_event","timestamp":"2026-01-01T00:00:11Z","detail":"x"}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:12Z","message":{"role":"assistant","content":[{"type":"text","text":"ok"}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let events: Vec<&Value> = msgs.iter().filter(|m| m["role"] == "event").collect();
        assert_eq!(events.len(), 1, "{events:?}");
        assert_eq!(events[0]["kind"], "compaction");
        assert_eq!(events[0]["detail"], "Archived earlier turns");

        let tools: Vec<&Value> = msgs.iter().filter(|m| m["role"] == "tool").collect();
        assert_eq!(tools.len(), 2, "{tools:?}");
        assert_eq!(tools[0]["name"], "demo-note");
        assert_eq!(tools[0]["hint"], "Demo note for user");
        assert_eq!(tools[0]["detail"], "");
        assert_eq!(tools[0]["done"], true);
        assert_eq!(tools[1]["name"], "launch-completion");
        assert_eq!(tools[1]["hint"], "Supervised process proc-1 exited with exit code 0.");
        assert_eq!(tools[1]["detail"], "");

        let notifications: Vec<&Value> = msgs.iter().filter(|m| m["role"] == "notification").collect();
        assert_eq!(notifications.len(), 1, "{notifications:?}");
        assert_eq!(notifications[0]["level"], "info");
        assert_eq!(notifications[0]["text"], "Background job job-1 completed");
        assert!(notifications[0].get("detail").is_none());

        let assistant = msgs.iter().find(|m| m["role"] == "assistant").unwrap();
        assert_eq!(assistant["text"], "ok");
        let user = &msgs[0];
        assert_eq!(user["elapsedMs"], 11000);
        assert_eq!(user["completedAt"], iso_ms("2026-01-01T00:00:12Z").unwrap());
        let footer = msgs.last().unwrap();
        assert_eq!(footer["role"], "turn_footer");
        assert_eq!(footer["elapsedMs"], 11000);
        assert_eq!(footer["completedAt"], iso_ms("2026-01-01T00:00:12Z").unwrap());
        assert!(footer.get("state").is_none());
        assert!(!msgs.iter().any(|m| m["role"] == "event" && m["kind"] != "compaction"));
        assert!(!msgs.iter().any(|m| m.get("detail").and_then(Value::as_str).is_some_and(|d| d.contains("Should not show") || d.contains("demo_unknown_event"))));
    }

    #[test]
    fn history_maps_task_result_notice_levels_and_aborted_footer_state() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-notice-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"message","timestamp":"2026-01-01T00:00:01Z","message":{"role":"user","content":[{"type":"text","text":"run job"}]}}"#,
            r#"{"type":"custom_message","customType":"async-result","display":true,"content":"<system-notice>\n<task-result id=\"job-2\" status=\"failed\">boom</task-result>\n</system-notice>","timestamp":"2026-01-01T00:00:02Z"}"#,
            r#"{"type":"custom_message","customType":"async-result","display":true,"content":"<system-notice>\n<task-result id='job-3' status='canceled'>stopped</task-result>\n</system-notice>","timestamp":"2026-01-01T00:00:02Z"}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:03Z","message":{"role":"assistant","stopReason":"aborted","content":[{"type":"text","text":"partial"}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let notifications: Vec<&Value> = msgs.iter().filter(|m| m["role"] == "notification").collect();
        assert_eq!(notifications.len(), 2, "{notifications:?}");
        assert_eq!(notifications[0]["level"], "error");
        assert_eq!(notifications[0]["text"], "Background job job-2 failed");
        assert_eq!(notifications[1]["level"], "warning");
        assert_eq!(notifications[1]["text"], "Background job job-3 canceled");
        let footer = msgs.last().unwrap();
        assert_eq!(footer["role"], "turn_footer");
        assert_eq!(footer["state"], "aborted");
        assert_eq!(footer["elapsedMs"], 2000);
    }

    #[test]
    fn history_maps_custom_message_variants_like_paseo() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-custom-variants-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"message","timestamp":"2026-01-01T00:00:01Z","message":{"role":"user","content":[{"type":"text","text":"check"}]}}"#,
            r#"{"type":"custom_message","customType":"advisor","display":true,"content":"<advisory>review</advisory>","details":{"notes":[{"note":"Add an authorization check.","severity":"blocker","advisor":"security"},{"note":"Exercise the failure path.","severity":"concern"}]},"timestamp":"2026-01-01T00:00:02Z"}"#,
            r#"{"type":"custom_message","customType":"async-result","display":true,"content":"<system-notice>\nBackground job Docs has failed.\n<task-result id=“Docs” agent=“explore” status=“failed”>\n<output>boom</output>\n</task-result>\n</system-notice>","timestamp":"2026-01-01T00:00:03Z"}"#,
            r#"{"type":"custom_message","customType":"note","display":true,"content":"<system-notice>\nThe daemon rotated its logs.\n</system-notice>\nTrailing line outside","timestamp":"2026-01-01T00:00:04Z"}"#,
            r#"{"type":"custom_message","customType":"skill-prompt","display":true,"attribution":"agent","content":"[IMPORTANT: Agent invoked improve.]","details":{"name":"improve"},"timestamp":"2026-01-01T00:00:05Z"}"#,
            r#"{"type":"custom_message","customType":"hidden-note","display":false,"content":"must stay hidden","timestamp":"2026-01-01T00:00:06Z"}"#,
            r#"{"type":"custom_message","customType":"legacy-note","content":"visible legacy custom","timestamp":"2026-01-01T00:00:07Z"}"#,
            r#"{"type":"custom_message","customType":"skill-prompt","display":true,"attribution":"user","content":"[IMPORTANT] full skill body","details":{"name":"commit","args":" tests "},"timestamp":"2026-01-01T00:00:08Z"}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:10Z","message":{"role":"assistant","content":[{"type":"text","text":"Skill done."}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let roles: Vec<&str> = msgs.iter().map(|m| m["role"].as_str().unwrap_or("")).collect();
        assert_eq!(
            roles,
            vec!["user", "tool", "notification", "notification", "tool", "tool", "turn_footer", "user", "assistant", "turn_footer"],
            "{msgs:?}"
        );
        assert_eq!(msgs[1]["name"], "advisor");
        assert_eq!(msgs[1]["hint"], "Advisor · 2 notes · 1 blocker");
        assert_eq!(msgs[1]["detail"], "[blocker] [security] Add an authorization check.\n\n[concern] Exercise the failure path.");
        assert_eq!(msgs[2]["level"], "error");
        assert_eq!(msgs[2]["text"], "Background job Docs failed");
        assert_eq!(msgs[3]["level"], "info");
        assert_eq!(msgs[3]["text"], "The daemon rotated its logs.");
        assert_eq!(msgs[4]["name"], "skill-prompt");
        assert_eq!(msgs[4]["hint"], "[IMPORTANT: Agent invoked improve.]");
        assert_eq!(msgs[5]["name"], "legacy-note");
        assert_eq!(msgs[5]["hint"], "visible legacy custom");
        assert_eq!(msgs[7]["text"], "/skill:commit tests");
        assert_eq!(msgs[8]["text"], "Skill done.");
        assert_eq!(msgs[9]["elapsedMs"], 2000);
        assert!(!msgs.iter().any(|m| format!("{m}").contains("must stay hidden")));
        assert!(!msgs.iter().any(|m| format!("{m}").contains("Trailing line outside")));
    }

    #[test]
    fn history_maps_developer_bash_execution_and_custom_message_roles() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-role-variants-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"message","timestamp":"2026-01-01T00:00:01Z","message":{"role":"user","content":[{"type":"text","text":"run"}]}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:02Z","message":{"role":"bashExecution","command":"echo hi","output":"hi\n","exitCode":0}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:02.500Z","message":{"role":"developer","content":[{"type":"text","text":"<system-reminder>\nsecret reminder\n</system-reminder>"}]}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:02.600Z","message":{"role":"developer","content":"External instruction"}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:02.700Z","message":{"role":"custom","display":false,"content":"hidden custom"}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:02.800Z","message":{"role":"custom","content":"visible custom role"}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:03Z","message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let roles: Vec<&str> = msgs.iter().map(|m| m["role"].as_str().unwrap_or("")).collect();
        assert_eq!(
            roles,
            vec!["user", "tool", "tool", "tool", "assistant", "turn_footer"],
            "{msgs:?}"
        );
        assert_eq!(msgs[1]["name"], "bash");
        assert_eq!(msgs[1]["hint"], "echo hi");
        assert_eq!(msgs[1]["detail"], "hi");
        assert_eq!(msgs[1]["failed"], false);
        assert_eq!(msgs[2]["name"], "custom-message");
        assert_eq!(msgs[2]["hint"], "[developer] External instruction");
        assert_eq!(msgs[2]["detail"], "[developer] External instruction");
        assert_eq!(msgs[3]["name"], "custom-message");
        assert_eq!(msgs[3]["hint"], "visible custom role");
        let raw = format!("{msgs:?}");
        assert!(!raw.contains("secret reminder"));
        assert!(!raw.contains("hidden custom"));
    }

    #[test]
    fn history_plan_sits_at_turn_end_and_is_not_carried() {
        let plan = "Remaining items (2):\n  - A [completed] (P1)\n  - B [pending] (P1)\n";
        let path = std::env::temp_dir().join(format!(
            "omp-web-plan-end-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#.to_string(),
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"one"}]}}"#.to_string(),
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":"t1","name":"todo","arguments":{"op":"init"}}]}}"#.to_string(),
            format!(
                r#"{{"type":"message","message":{{"role":"toolResult","toolCallId":"t1","content":[{{"type":"text","text":{:?}}}]}}}}"#,
                plan
            ),
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"working answer"}]}}"#.to_string(),
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"two"}]}}"#.to_string(),
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"no plan this turn"}]}}"#.to_string(),
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let roles: Vec<&str> = msgs.iter().map(|m| m["role"].as_str().unwrap_or("")).collect();
        assert_eq!(roles, vec!["user", "assistant", "plan", "user", "assistant"]);
        assert_eq!(msgs[2]["phases"][0]["tasks"][1]["content"], "B");
    }

    #[test]
    fn history_keeps_one_plan_per_turn() {
        let plan = |a: &str, b: &str| {
            format!(
                "Remaining items (2):\n  - {a} [completed] (P1)\n  - {b} [pending] (P1)\nOverall: 1/2 done.\nActive phase 1/1 \"P1\" (1/2).\n  P1:\n    - [X] {a}\n    - [ ] {b}\n"
            )
        };
        let path = std::env::temp_dir().join(format!(
            "omp-web-plan-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#.to_string(),
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"one"}]}}"#.to_string(),
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":"t1","name":"todo","arguments":{"op":"init"}}]}}"#.to_string(),
            format!(
                r#"{{"type":"message","message":{{"role":"toolResult","toolCallId":"t1","content":[{{"type":"text","text":{:?}}}]}}}}"#,
                plan("A", "B")
            ),
            // second snapshot in the same turn: only the last one must survive
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":"t2","name":"todo","arguments":{"op":"done"}}]}}"#.to_string(),
            format!(
                r#"{{"type":"message","message":{{"role":"toolResult","toolCallId":"t2","content":[{{"type":"text","text":{:?}}}]}}}}"#,
                plan("A", "B2")
            ),
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"two"}]}}"#.to_string(),
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":"t3","name":"todo","arguments":{"op":"init"}}]}}"#.to_string(),
            format!(
                r#"{{"type":"message","message":{{"role":"toolResult","toolCallId":"t3","content":[{{"type":"text","text":{:?}}}]}}}}"#,
                plan("C", "D")
            ),
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let roles: Vec<&str> = msgs.iter().map(|m| m["role"].as_str().unwrap_or("")).collect();
        assert_eq!(roles, vec!["user", "plan", "user", "plan"]);
        assert_eq!(msgs[1]["phases"][0]["tasks"][1]["content"], "B2");
        assert_eq!(msgs[1]["phases"][0]["tasks"][0]["status"], "completed");
        assert_eq!(msgs[3]["phases"][0]["tasks"][0]["content"], "C");
    }

    #[test]
    fn settings_lists_mcp_and_skills() {
        let dir = std::env::temp_dir().join(format!(
            "omp-web-agent-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(dir.join("skills/demo")).unwrap();
        std::fs::write(
            dir.join("mcp.json"),
            r#"{"mcpServers":{"demo":{"type":"stdio","command":"demo-mcp","args":["--x"]}}}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("skills/demo/SKILL.md"),
            "---\nname: demo-skill\ndescription: >\n  A demo.\n  Folded line.\nlicense: MIT\n---\n# demo\n",
        )
        .unwrap();
        std::env::set_var("OMP_AGENT_DIR", &dir);
        let mcp = settings_reply("mcp");
        let skills = settings_reply("skills");
        std::env::remove_var("OMP_AGENT_DIR");
        assert_eq!(mcp["servers"][0]["name"], "demo");
        assert_eq!(mcp["servers"][0]["command"], "demo-mcp");
        assert_eq!(skills["skills"][0]["name"], "demo-skill");
        assert_eq!(skills["skills"][0]["description"], "A demo. Folded line.");
        assert_eq!(skills["skills"][0]["license"], "MIT");
        assert!(skills["skills"][0]["path"].as_str().unwrap().ends_with("SKILL.md"));
        assert_eq!(skills["skills"][0]["modelInvocable"], true);
        assert_eq!(skills["skills"][0]["userInvocable"], true);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn panel_reads_the_working_folder() {
        let dir = std::env::temp_dir().join(format!(
            "omp-web-panel-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(dir.join("README.md"), "# hi\n").unwrap();
        let _ = std::process::Command::new("git").arg("-C").arg(&dir).args(["init", "-q"]).output();

        let files = panel_files(&dir).unwrap();
        assert!(files.iter().any(|f| f == "README.md"), "{files:?}");
        assert!(files.iter().any(|f| f == "src/main.rs"), "{files:?}");

        let out = panel_file(&dir, "src/main.rs").unwrap();
        assert_eq!(out["kind"], "text");
        assert!(out["text"].as_str().unwrap().contains("fn main"));
        assert_eq!(out["truncated"], false);

        std::fs::write(dir.join("dot.png"), [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]).unwrap();
        let img = panel_file(&dir, "dot.png").unwrap();
        assert_eq!(img["kind"], "image");
        assert!(img["dataUrl"].as_str().unwrap().starts_with("data:image/png;base64,"));

        // Traversal must not escape the folder.
        assert!(panel_file(&dir, "../etc/passwd").is_err());
        assert!(panel_reveal(&dir, "../etc/passwd").is_err());
        // Diff works on a repo; on a folder without git it reports the reason.
        assert!(panel_diff(&dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn live_tool_images_become_urls() {
        let mut event = json!({
            "type": "tool_execution_end",
            "result": {
                "content": [
                    {"type": "text", "text": "shot"},
                    {"type": "image", "data": "aGk=", "mimeType": "image/png"}
                ]
            }
        });
        externalize_tool_images(&mut event);
        let image = &event["result"]["content"][1];
        assert!(image["data"].is_null());
        assert!(image["url"]
            .as_str()
            .unwrap_or_default()
            .starts_with("/tool-image/"));
    }

    #[test]
    fn session_label_falls_back_to_the_first_user_message() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-label-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"list markdown\nplease"}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        assert_eq!(session_label(&path), "list markdown please");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn session_label_prefers_the_goal_objective_before_a_late_first_prompt() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-label-goal-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        writeln!(f, r#"{{"type":"title","title":""}}"#).unwrap();
        writeln!(
            f,
            r#"{{"type":"mode_change","mode":"goal","data":{{"goal":{{"objective":"Build the 3D dish game"}}}}}}"#
        )
        .unwrap();
        for i in 0..450 {
            writeln!(
                f,
                r#"{{"type":"custom","customType":"session_activation","n":{i}}}"#
            )
            .unwrap();
        }
        writeln!(
            f,
            r#"{{"type":"message","message":{{"role":"user","content":[{{"type":"text","text":"continue after goal"}}]}}}}"#
        )
        .unwrap();
        drop(f);
        assert_eq!(session_label(&path), "Build the 3D dish game");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn session_label_prefers_the_title_record() {
        let path = std::env::temp_dir().join(format!(
            "omp-web-label2-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"title","title":"Real title"}"#,
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"hello"}]}}"#,
        ] {
            writeln!(f, "{line}").unwrap();
        }
        drop(f);
        assert_eq!(session_label(&path), "Real title");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn parked_child_is_not_reaped_inside_its_grace_window() {
        // `detach` stamps the clock; a reload must have those 60 s to come back.
        let mut session = Session {
            id: 1,
            child: None,
            stdin: Arc::new(Mutex::new(None)),
            sink: Arc::new(Mutex::new(None)),
            buffer: Arc::new(Mutex::new(VecDeque::new())),
            last_attached: Arc::new(Mutex::new(Instant::now())),
            exit_reason: Arc::new(Mutex::new(String::new())),
            cwd: "/".into(),
            path: None,
            upload_owner: "conn-1".into(),
            title: String::new(),
            pending_title: None,
            turn_prompt: String::new(),
            turn_prompt_at: None,
            turn_attachments: Vec::new(),
            efforts: Vec::new(),
            efforts_known: false,
            busy: true,
            goal_active: false,
            restore_active_goal: false,
            restore_goal_sent: false,
            turn_open: Arc::new(Mutex::new(true)),
            ended: false,
            owners: Arc::new(Mutex::new(HashMap::new())),
            conn: 1,
            owner_key: None,
        };
        assert!(!session.abandoned());
        // An idle child is dropped after the grace: it has no work to lose.
        // `turn_open` is what the parked reader thread writes; `busy` is stale then.
        session.busy = false;
        *session.turn_open.lock().unwrap() = false;
        *session.last_attached.lock().unwrap() = Instant::now() - PARK_GRACE - Duration::from_secs(1);
        assert!(session.abandoned());
    }

    #[test]
    fn a_parked_turn_survives_the_idle_grace() {
        // Closing the tab or sleeping the laptop must not end the user's turn:
        // a busy child cannot observe its own prompt_result while parked, so the
        // idle grace would otherwise reap it mid-turn.
        let session = Session {
            id: 2,
            child: None,
            stdin: Arc::new(Mutex::new(None)),
            sink: Arc::new(Mutex::new(None)),
            buffer: Arc::new(Mutex::new(VecDeque::new())),
            last_attached: Arc::new(Mutex::new(Instant::now())),
            exit_reason: Arc::new(Mutex::new(String::new())),
            cwd: "/".into(),
            path: None,
            upload_owner: "conn-1".into(),
            title: String::new(),
            pending_title: None,
            turn_prompt: String::new(),
            turn_prompt_at: None,
            turn_attachments: Vec::new(),
            efforts: Vec::new(),
            efforts_known: false,
            busy: true,
            goal_active: false,
            restore_active_goal: false,
            restore_goal_sent: false,
            turn_open: Arc::new(Mutex::new(true)),
            ended: false,
            owners: Arc::new(Mutex::new(HashMap::new())),
            conn: 1,
            owner_key: None,
        };
        *session.last_attached.lock().unwrap() = Instant::now() - Duration::from_secs(3600);
        assert!(!session.abandoned());
        // The turn finished while parked (the reader thread cleared it): the session
        // must fall back to the idle grace instead of holding the chat for 12 h.
        *session.turn_open.lock().unwrap() = false;
        assert!(session.abandoned());
        // A turn that never ends still gives up at the ceiling.
        *session.last_attached.lock().unwrap() = Instant::now() - PARK_BUSY_CEILING - Duration::from_secs(1);
        *session.turn_open.lock().unwrap() = true;
        assert!(session.abandoned());
    }

    fn write_jsonl(tag: &str, lines: &[&str]) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "omp-web-{tag}-{}-{}.jsonl",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
        path
    }

    #[test]
    fn session_paths_cannot_hop_out_of_the_store() {
        let root = sessions_root();
        assert!(inside_sessions(root.join("abc.jsonl").to_str().unwrap()));
        assert!(!inside_sessions(&format!("{}/../../etc/passwd", root.display())));
        assert!(!inside_sessions("/etc/passwd"));
    }

    #[test]
    fn a_prompt_that_is_only_an_image_survives_a_reload() {
        // Without a text part the old reader skipped the prompt and the reply that
        // followed hung under someone else's turn.
        let path = write_jsonl("imgonly", &[
            r#"{"type":"message","message":{"role":"user","content":[{"type":"image","data":"aGk=","mimeType":"image/png"}]}}"#,
        ]);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[0]["text"], "[image]");
        assert_eq!(msgs[0]["attachments"][0]["kind"], "image");
        assert!(msgs[0]["attachments"][0]["preview"].as_str().unwrap().starts_with("/tool-image/"));
    }

    #[test]
    fn user_history_rebuilds_path_attachments_without_their_text_suffix() {
        let path = write_jsonl("pathatt", &[
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"draw this\n\nAttached files (local paths; inspect them with your tools):\n- shot.png: /Users/a/Downloads/shot.png\n- notes.txt: /tmp/notes.txt"}]}}"#,
        ]);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0]["text"], "draw this");
        let att = msgs[0]["attachments"].as_array().unwrap();
        assert_eq!(att.len(), 2);
        assert_eq!(att[0]["kind"], "image");
        assert_eq!(att[0]["path"], "/Users/a/Downloads/shot.png");
        assert_eq!(att[1]["kind"], "file");
        assert_eq!(att[1]["path"], "/tmp/notes.txt");
    }

    #[test]
    fn history_renders_goal_lifecycle_as_special_messages() {
        let path = write_jsonl("goallife", &[
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:00.000Z","mode":"goal","data":{"goal":{"objective":"ship parity","status":"active","tokensUsed":10,"tokenBudget":500}}}"#,
            r#"{"type":"message","timestamp":"2026-12-19T00:00:01.000Z","message":{"role":"user","content":[{"type":"text","text":"continue"}]}}"#,
            r#"{"type":"message","timestamp":"2026-12-19T00:00:02.000Z","message":{"role":"assistant","content":[{"type":"text","text":"working"}]}}"#,
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:03.000Z","mode":"goal_paused","data":{"goal":{"objective":"ship parity","status":"paused","tokensUsed":20,"tokenBudget":500}}}"#,
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:04.000Z","mode":"goal","data":{"goal":{"objective":"ship parity","status":"active","tokensUsed":20,"tokenBudget":500}}}"#,
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:05.000Z","mode":"none"}"#,
            r#"{"type":"custom","customType":"goal-completed","timestamp":"2026-12-19T00:00:05.001Z","data":{"objective":"ship parity","tokensUsed":30,"tokenBudget":500,"timeUsedSeconds":12}}"#,
        ]);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let goals: Vec<(String, String)> = msgs
            .iter()
            .filter(|m| m["role"] == "goal")
            .map(|m| (m["event"].as_str().unwrap_or_default().to_string(), m["text"].as_str().unwrap_or_default().to_string()))
            .collect();
        assert_eq!(
            goals,
            vec![
                ("set".to_string(), "ship parity".to_string()),
                ("paused".to_string(), "ship parity".to_string()),
                ("resumed".to_string(), "ship parity".to_string()),
                ("completed".to_string(), "ship parity".to_string()),
            ]
        );
        assert!(!msgs.iter().any(|m| m["role"] == "tool" && m["name"] == "goal"));
    }

    #[test]
    fn history_goal_set_sits_after_previous_plan_and_keeps_its_own_plan() {
        let plan_a = "Overall: 1/2 done.\nActive phase 1/1 \"P1\" (1/2).\n  P1:\n    - [X] A\n    - [ ] B\n";
        let plan_b = "Overall: 1/2 done.\nActive phase 1/1 \"P2\" (1/2).\n  P2:\n    - [X] C\n    - [ ] D\n";
        let path = write_jsonl("goalplanorder", &[
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"message","timestamp":"2026-12-19T00:00:01.000Z","message":{"role":"user","content":[{"type":"text","text":"first turn"}]}}"#,
            r#"{"type":"message","timestamp":"2026-12-19T00:00:02.000Z","message":{"role":"assistant","content":[{"type":"toolCall","id":"t1","name":"todo","arguments":{"op":"init"}}]}}"#,
            &format!(
                r#"{{"type":"message","timestamp":"2026-12-19T00:00:03.000Z","message":{{"role":"toolResult","toolCallId":"t1","content":[{{"type":"text","text":{:?}}}]}}}}"#,
                plan_a
            ),
            r#"{"type":"message","timestamp":"2026-12-19T00:00:04.000Z","message":{"role":"assistant","content":[{"type":"text","text":"First turn done."}]}}"#,
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:05.000Z","mode":"goal","data":{"goal":{"objective":"continue the goal","status":"active"}}}"#,
            r#"{"type":"message","timestamp":"2026-12-19T00:00:06.000Z","message":{"role":"assistant","content":[{"type":"toolCall","id":"t2","name":"todo","arguments":{"op":"init"}}]}}"#,
            &format!(
                r#"{{"type":"message","timestamp":"2026-12-19T00:00:07.000Z","message":{{"role":"toolResult","toolCallId":"t2","content":[{{"type":"text","text":{:?}}}]}}}}"#,
                plan_b
            ),
            r#"{"type":"message","timestamp":"2026-12-19T00:00:08.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Goal turn done."}]}}"#,
        ]);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let roles: Vec<&str> = msgs.iter().map(|m| m["role"].as_str().unwrap_or("")).collect();
        assert_eq!(roles, vec!["user", "assistant", "plan", "goal", "assistant", "plan", "turn_footer"]);
        assert_eq!(msgs[2]["phases"][0]["tasks"][1]["content"], "B");
        assert_eq!(msgs[5]["phases"][0]["tasks"][1]["content"], "D");
        assert!(goal_active_in_history(&msgs));
    }

    #[test]
    fn history_collapses_the_subsecond_resume_pause_flicker() {
        let path = write_jsonl("goalresumeflicker", &[
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:00.000Z","mode":"goal","data":{"goal":{"objective":"stay active","status":"active"}}}"#,
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:00.200Z","mode":"goal_paused","data":{"goal":{"objective":"stay active","status":"paused"}}}"#,
            r#"{"type":"mode_change","timestamp":"2026-12-19T00:00:00.240Z","mode":"goal","data":{"goal":{"objective":"stay active","status":"active"}}}"#,
        ]);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let goals: Vec<&str> = msgs
            .iter()
            .filter(|m| m["role"] == "goal")
            .filter_map(|m| m["event"].as_str())
            .collect();
        assert_eq!(goals, vec!["set"]);
        assert!(goal_active_in_history(&msgs));
    }

    #[test]
    fn history_renders_dropped_goal_without_a_completed_entry() {
        let path = write_jsonl("goaldrop", &[
            r#"{"type":"mode_change","mode":"goal","data":{"goal":{"objective":"temp","status":"active"}}}"#,
            r#"{"type":"mode_change","mode":"none"}"#,
        ]);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        let events: Vec<&str> = msgs.iter().filter(|m| m["role"] == "goal").filter_map(|m| m["event"].as_str()).collect();
        assert_eq!(events, vec!["set", "dropped"]);
    }

    #[test]
    fn local_image_mime_prefers_magic_bytes_and_supports_svg() {
        assert_eq!(image_mime(&[0xFF, 0xD8, 0xFF, 0x00], "png"), Some("image/jpeg"));
        assert_eq!(image_mime(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>", "svg"), Some("image/svg+xml"));
        assert_eq!(image_mime(b"plain text", ""), None);
    }

    #[test]
    fn reveal_allows_absolute_files_but_keeps_relative_paths_inside_the_project() {
        let dir = std::env::temp_dir().join(format!(
            "omp-web-reveal-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let inside = dir.join("shot.png");
        std::fs::write(&inside, b"x").unwrap();
        let outside = dir.with_extension("outside.png");
        std::fs::write(&outside, b"x").unwrap();
        assert!(reveal_target(&dir, "shot.png").is_ok());
        assert!(reveal_target(&dir, "../outside.png").is_err());
        assert_eq!(reveal_target(&dir, outside.to_str().unwrap()).unwrap(), outside.canonicalize().unwrap());
        let _ = std::fs::remove_file(outside);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rename_rewrites_the_title_and_keeps_every_other_line() {
        let path = write_jsonl("rename", &[
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"title","title":"Old"}"#,
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"keep me"}]}}"#,
        ]);
        rename_session(&path, "New").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let _ = std::fs::remove_file(&path);
        assert!(text.contains(r#""title":"New""#));
        assert!(!text.contains(r#""title":"Old""#));
        assert!(text.contains("keep me"));
        assert_eq!(text.lines().count(), 3);
    }

    #[cfg(unix)]
    #[test]
    fn a_child_that_already_exited_is_not_adoptable() {
        // The parked lookup must not hand a page a corpse: resume then waits for
        // events that never come.
        let child = Command::new("sh").args(["-c", "exit 3"]).spawn().unwrap();
        let mut session = Session {
            id: 1,
            child: Some(child),
            stdin: Arc::new(Mutex::new(None)),
            sink: Arc::new(Mutex::new(None)),
            buffer: Arc::new(Mutex::new(VecDeque::new())),
            last_attached: Arc::new(Mutex::new(Instant::now())),
            exit_reason: Arc::new(Mutex::new(String::new())),
            cwd: "/".into(),
            path: None,
            upload_owner: "conn-1".into(),
            title: String::new(),
            pending_title: None,
            turn_prompt: String::new(),
            turn_prompt_at: None,
            turn_attachments: Vec::new(),
            efforts: Vec::new(),
            efforts_known: false,
            busy: true,
            goal_active: false,
            restore_active_goal: false,
            restore_goal_sent: false,
            turn_open: Arc::new(Mutex::new(false)),
            ended: false,
            owners: Arc::new(Mutex::new(HashMap::new())),
            conn: 1,
            owner_key: None,
        };
        std::thread::sleep(Duration::from_millis(150));
        assert!(!session.is_alive());
    }

    #[test]
    fn a_long_running_turn_keeps_its_prompt_above_the_incremental_rows() {
        // omp appends completed assistant/tool rows during a turn. After more than
        // four of them a reload still must not inject a second user bubble at the
        // tail (which looked like a new working turn).
        let history: Vec<Value> = vec![
            json!({"role": "user", "text": "first turn"}),
            json!({"role": "assistant", "text": "done"}),
            json!({"role": "user", "text": "running turn"}),
            json!({"role": "thinking", "text": "..."}),
            json!({"role": "tool", "name": "bash", "hint": "ls", "done": true}),
            json!({"role": "assistant", "text": "checking"}),
            json!({"role": "tool", "name": "read", "hint": "a", "done": true}),
            json!({"role": "assistant", "text": "still"}),
        ];
        assert!(!turn_prompt_missing(&history, "running turn", true));
        // An identical prompt from the previous turn is stale until omp touches the
        // file for the new turn; the new prompt must still be injected.
        let old: Vec<Value> = vec![
            json!({"role": "user", "text": "same"}),
            json!({"role": "assistant", "text": "old answer"}),
        ];
        assert!(turn_prompt_missing(&old, "same", false));
        assert!(!turn_prompt_missing(&old, "same", true));
        // A prompt already written at the tail is present even before more writes.
        let tail = vec![json!({"role": "user", "text": "same"})];
        assert!(!turn_prompt_missing(&tail, "same", false));
        // Nothing on disk yet.
        assert!(turn_prompt_missing(&old, "fresh prompt", true));
        assert!(turn_prompt_missing(&[], "fresh prompt", false));
    }

    #[test]
    fn version_comparison_accepts_prefixes() {
        assert!(parse_version("v1.2.3") > parse_version("1.2.2"));
        assert_eq!(parse_version("1.2.3-beta"), parse_version("1.2.3"));
    }

    #[test]
    fn describe_local_path_reads_file_and_folder_metadata() {
        let dir = std::env::temp_dir().join(format!(
            "omp-web-path-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(dir.join("folder")).unwrap();
        std::fs::write(dir.join("note.txt"), b"hi").unwrap();

        let file = describe_local_path(&format!("  {}/note.txt  ", dir.display())).unwrap();
        assert_eq!(file.name, "note.txt");
        assert_eq!(file.size, 2);
        assert!(!file.is_dir);

        let folder = describe_local_path(&dir.join("folder").display().to_string()).unwrap();
        assert_eq!(folder.name, "folder");
        assert!(folder.is_dir);

        // `~/` resolves against HOME; the home directory itself is enough to
        // prove the expansion without touching the user's files.
        let tilde = describe_local_path("~/").unwrap();
        assert_eq!(Path::new(&tilde.path), home().as_path());
        assert!(tilde.is_dir);

        // The omp child runs in the chat's cwd, so a relative path must leave
        // this endpoint absolute or the agent would resolve it elsewhere.
        let relative = describe_local_path("Cargo.toml").unwrap();
        assert_eq!(relative.name, "Cargo.toml");
        assert!(Path::new(&relative.path).is_absolute());
        assert!(relative.path.ends_with("Cargo.toml"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_a_session_with_its_header_record_is_resumable() {
        let dir = std::env::temp_dir().join(format!(
            "omp-web-header-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let good = dir.join("good.jsonl");
        let bad = dir.join("bad.jsonl");
        std::fs::write(&good, "{\"type\":\"title\",\"title\":\"t\"}\n{\"type\":\"session\",\"id\":\"s1\",\"cwd\":\"/tmp\"}\n").unwrap();
        // What a killed writer leaves behind: only the exit record.
        std::fs::write(&bad, "{\"type\":\"custom\",\"customType\":\"session_exit\"}\n").unwrap();
        assert!(has_session_header(&good));
        assert!(!has_session_header(&bad));
        assert!(!has_session_header(&dir.join("missing.jsonl")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_session_is_not_reported_as_corrupt() {
        let dir = std::env::temp_dir().join(format!(
            "omp-web-block-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let good = dir.join("good.jsonl");
        let bad = dir.join("bad.jsonl");
        std::fs::write(&good, "{\"type\":\"session\",\"id\":\"s1\",\"cwd\":\"/tmp\"}\n").unwrap();
        std::fs::write(&bad, "{\"type\":\"custom\"}\n").unwrap();
        assert!(resume_block(&good).is_none());
        // A fresh chat knows its file before the first write; F5 must not call it corrupt.
        assert!(matches!(resume_block(&dir.join("new.jsonl")), Some(ResumeBlock::Missing)));
        assert!(matches!(resume_block(&bad), Some(ResumeBlock::NoHeader)));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn summarize_exit_keeps_the_last_error_line() {
        let refused = "1909 |     this.#V = undefined;\n\
             at open (cli.js:3320:16)\n\
             error: Cannot resume session \"/x.jsonl\": the session header is missing or malformed. The file was not modified.\n\
             at #st (cli.js:1914:22)\n\
             at open (cli.js:3320:16)";
        let out = summarize_exit(refused);
        assert!(out.starts_with("Cannot resume session"));
        assert!(!out.contains('\n'));
        assert!(out.len() <= 300);
        assert_eq!(summarize_exit(""), "");
        // A crash with no `error:` prefix still reports its last line.
        assert_eq!(summarize_exit("segfault\nbye"), "bye");
    }

    // The rail order must not depend on when a chat was last touched: resuming
    // one rewrites its mtime, and sorting on that moved rows under the cursor.
    #[test]
    fn session_created_reads_the_stable_file_stamp() {
        let p = Path::new("/s/2026-12-07T02-03-05-351Z_01a24e3d.jsonl");
        let t = session_created(p).expect("stamp parses");
        let secs = t.duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs();
        // 2026-12-07T02:03:05Z
        assert_eq!(secs, 1_796_608_985);
        assert!(session_created(Path::new("/s/no-stamp.jsonl")).is_none());
        assert!(session_created(Path::new("/s/9999-99-99T00-00-00-000Z_x.jsonl")).is_none());
    }

    #[test]
    fn custom_version_stamp_parses_with_and_without_bom() {
        assert_eq!(custom_version_from_stamp(r#"{"version":"0.8.10"}"#).as_deref(), Some("0.8.10"));
        assert_eq!(custom_version_from_stamp("\u{feff}{\"version\":\"0.8.8\"}").as_deref(), Some("0.8.8"));
        assert_eq!(custom_version_from_stamp("not json"), None);
    }

    #[test]
    fn windows_session_paths_are_normalized_for_matching() {
        assert_eq!(
            normalize_windows_path(r"\\?\C:\Users\Me\sessions\s.jsonl"),
            r"C:\Users\Me\sessions\s.jsonl"
        );
        assert_eq!(
            normalize_windows_path("c:/Users/Me/sessions/s.jsonl"),
            r"C:\Users\Me\sessions\s.jsonl"
        );
        assert_eq!(
            normalize_windows_path(r"\\?\UNC\server\share\s.jsonl"),
            r"\\server\share\s.jsonl"
        );
    }

    #[test]
    fn windows_restart_helper_quotes_wrapper_and_keeps_port() {
        let script = windows_restart_script(8787, Some(Path::new("C:\\Users\\O'Brien\\omp-web.ps1")));
        assert!(script.contains("'C:\\Users\\O''Brien\\omp-web.ps1' restart 8787"));
        assert_eq!(windows_restart_script(9000, None), "Start-Sleep -Milliseconds 1200; & omp-web restart 9000");
    }

    #[test]
    fn last_response_time_uses_final_completed_assistant_record() {
        let path = std::env::temp_dir().join(format!("omp-web-last-response-{}.jsonl", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let lines = [
            r#"{"type":"message","timestamp":"2026-01-01T00:00:01.000Z","message":{"role":"assistant","stopReason":"toolUse","completedAt":1000,"content":[]}}"#,
            r#"{"type":"message","timestamp":"2026-01-01T00:00:02.000Z","message":{"role":"assistant","stopReason":"stop","completedAt":5000,"content":[]}}"#,
            r#"{"type":"custom","customType":"session_activation","timestamp":"2026-01-01T00:01:00.000Z"}"#,
        ];
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        assert_eq!(last_response_finished_ms(&path), Some(5000));
        std::fs::write(&path, format!("{}\n", lines[0])).unwrap();
        assert_eq!(last_response_finished_ms(&path), None);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn update_progress_lines_parse_and_reject_garbage() {
        assert_eq!(
            parse_update_progress("OMP_PROGRESS\t50\tweb_download\tomp-web-darwin-arm64"),
            Some((50, "web_download".into(), "omp-web-darwin-arm64".into()))
        );
        assert_eq!(
            parse_update_progress("OMP_PROGRESS\t200\tbad\tx"),
            None
        );
        assert_eq!(parse_update_progress("warning: something"), None);
    }

    #[test]
    fn ps_validators_reject_flags_controls_and_empty() {
        assert_eq!(ps_unit_name("   "), None);
        assert_eq!(ps_unit_name("-x"), None);
        assert_eq!(ps_unit_name("a\nb"), None);
        assert_eq!(ps_unit_name("  dish dev "), Some("dish dev".into()));
        assert_eq!(ps_input_value(""), None);
        assert_eq!(ps_input_value("a\0b"), None);
        assert_eq!(ps_input_value("rs\\n"), Some("rs\\n".into()));
        assert_eq!(ps_tail_text("abcdef", 4), "…cdef");
        assert_eq!(ps_tail_text("abc", 10), "abc");
    }

    #[test]
    fn describe_local_path_rejects_missing_empty_and_newline_paths() {
        assert_eq!(describe_local_path("   ").unwrap_err().code, "empty");
        assert_eq!(
            describe_local_path("/tmp/fake\npath").unwrap_err().code,
            "line_break"
        );
        assert_eq!(
            describe_local_path("/tmp/fake\u{2028}path").unwrap_err().code,
            "line_break"
        );
        assert_eq!(
            describe_local_path("/definitely/not/here/omp-web.txt")
                .unwrap_err()
                .code,
            "not_found"
        );
    }
}
