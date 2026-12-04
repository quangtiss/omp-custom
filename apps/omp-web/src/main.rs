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
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::SystemTime;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

#[derive(Clone)]
struct App {
    token: Arc<String>,
    cwd: Arc<String>,
    owners: Arc<Mutex<HashMap<String, u64>>>,
}

#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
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
    let app = App {
        token: Arc::new(token.clone()),
        cwd: Arc::new(cwd),
        owners: Arc::new(Mutex::new(HashMap::new())),
    };
    let router = Router::new()
        .route("/", get(index))
        .route("/app.css", get(css))
        .route("/app.js", get(js))
        .route("/stream-md.js", get(stream_md))
        .route("/i18n.js", get(i18n))
        .route("/marked.min.js", get(marked))
        .route("/purify.min.js", get(purify))
        .route("/format.js", get(format_js))
        .route("/fonts/{name}", get(font))
        .route("/tool-image/{name}", get(tool_image))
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
    if let Err(e) = axum::serve(listener, router).await {
        eprintln!("server: {e}");
    }
}

// Dev mode: serve web assets from disk so a browser refresh picks up UI edits
// without rebuilding or restarting the process. Production keeps include_str!.
fn dev_web_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("OMP_WEB_ASSETS_DIR") {
        return Some(PathBuf::from(dir));
    }
    match std::env::var("OMP_WEB_DEV_ASSETS") {
        Ok(v) if v != "0" && !v.eq_ignore_ascii_case("false") => {
            Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("web"))
        }
        _ => None,
    }
}

fn web_asset(name: &str, mime: &'static str, embedded: &'static str) -> Response {
    let body = match dev_web_dir() {
        Some(dir) => std::fs::read_to_string(dir.join(name)).unwrap_or_else(|e| {
            eprintln!("dev asset {name}: {e}");
            embedded.to_string()
        }),
        None => embedded.to_string(),
    };
    // Local UI: stale JS/CSS after a restart is worse than re-reading a few KB.
    ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "no-store")], body).into_response()
}

async fn index() -> Response {
    web_asset("index.html", "text/html; charset=utf-8", include_str!("../web/index.html"))
}

async fn css() -> Response {
    web_asset("app.css", "text/css; charset=utf-8", include_str!("../web/app.css"))
}

async fn js() -> Response {
    web_asset("app.js", "application/javascript; charset=utf-8", include_str!("../web/app.js"))
}

async fn stream_md() -> Response {
    web_asset("stream-md.js", "application/javascript; charset=utf-8", include_str!("../web/stream-md.js"))
}

async fn i18n() -> Response {
    web_asset("i18n.js", "application/javascript; charset=utf-8", include_str!("../web/i18n.js"))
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
    web_asset("format.js", "application/javascript; charset=utf-8", include_str!("../web/format.js"))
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
    ([(header::CONTENT_TYPE, "font/ttf")], data).into_response()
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

    send_sessions(&tx);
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
                            process_child_event(s, v, &tx);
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
                        handle_command(text.as_str(), &app, conn, &mut session, &tx);
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
    drop(session);
    let mut owners = app.owners.lock().unwrap();
    owners.retain(|_, owner| *owner != conn);
}

fn handle_command(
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
            match spawn_session(cwd, None, None, &extra, tx.clone(), app.owners.clone(), conn) {
                Ok(s) => {
                    let _ = tx.send(json!({"type": "session_started", "cwd": s.cwd}));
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
            if !inside_sessions(path) {
                let _ = tx.send(json!({"type": "error", "message": "session path outside store"}));
                return;
            }
            let p = PathBuf::from(path);
            let owner_key = session_owner_key(&p);
            if let Some(owner) = app.owners.lock().unwrap().get(&owner_key).copied() {
                let msg = if owner == conn {
                    "Session này đang mở trong một tab khác của cửa sổ omp-web. Chuyển sang tab đó rồi đóng nó nếu muốn mở lại."
                } else {
                    "Session này đang mở trong một cửa sổ omp-web khác. Đóng tab đó rồi mở lại để tránh tạo bản sao."
                };
                let _ = tx.send(json!({"type": "error", "message": msg}));
                return;
            }
            let sid = session_id(&p);
            if !sid.is_empty() && held_ids(std::slice::from_ref(&sid)).contains(&sid) {
                let _ = tx.send(json!({
                    "type": "error",
                    "message": "Session này đang mở trong một omp khác. Đóng nó ở đó rồi mở lại để tránh tạo bản sao.",
                }));
                return;
            }
            let cwd = session_cwd(&p);
            let title = session_label(&p).trim().to_string();
            let title = if title.is_empty() { "Untitled".to_string() } else { title };
            let history = history_messages(&p);
            let _ = tx.send(json!({
                "type": "history",
                "messages": history,
                "path": path,
                "title": title,
            }));
            *session = None;
            match spawn_session(&cwd, Some(path), None, &[], tx.clone(), app.owners.clone(), conn) {
                Ok(mut s) => {
                    s.path = Some(path.into());
                    s.title = title.clone();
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
                for file in files {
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
            s.rpc(msg);
            s.busy = true;
            let _ = tx.send(json!({"type": "prompt_sent"}));
        }
        "abort" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({"type": "abort"}));
            }
        }
        "list" => send_sessions(tx),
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
                s.rpc(json!({
                    "type": "set_model",
                    "provider": v["provider"].as_str().unwrap_or_default(),
                    "modelId": v["modelId"].as_str().unwrap_or_default(),
                }));
                s.request_state();
            }
        }
        "effort" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({
                    "type": "set_thinking_level",
                    "level": v["level"].as_str().unwrap_or_default(),
                }));
                s.request_state();
            }
        }
        "commands" => {
            if let Some(s) = session.as_mut() {
                s.rpc(json!({"id": "commands", "type": "get_available_commands"}));
            }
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
            match save_upload(&id, &name, &mime, data) {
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
            let Some(path) = v["path"].as_str().filter(|p| inside_sessions(p)) else { return };
            let title = v["title"].as_str().unwrap_or_default().trim();
            if title.is_empty() {
                return;
            }
            match rename_session(Path::new(path), title) {
                Ok(()) => {
                    let _ = tx.send(json!({"type": "renamed", "path": path, "title": title}));
                    send_sessions(tx);
                }
                Err(e) => {
                    let _ = tx.send(json!({"type": "error", "message": format!("rename: {e}")}));
                }
            }
        }
        "trash" => {
            let Some(path) = v["path"].as_str().filter(|p| inside_sessions(p)) else { return };
            match trash_session(Path::new(path)) {
                Ok(()) => {
                    let _ = tx.send(json!({"type": "trashed", "path": path}));
                    send_sessions(tx);
                }
                Err(e) => {
                    let _ = tx.send(json!({"type": "error", "message": format!("trash: {e}")}));
                }
            }
        }
        "update_check" => check_update(tx),
        "update_run" => run_update(tx),
        _ => {}
    }
}

fn send_sessions(tx: &UnboundedSender<Value>) {
    let tx = tx.clone();
    tokio::task::spawn_blocking(move || {
        let items = scan_sessions();
        let _ = tx.send(json!({"type": "sessions", "items": items}));
    });
}

static NEXT_SESSION: AtomicU64 = AtomicU64::new(1);

struct Session {
    id: u64,
    child: Option<Child>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    cwd: String,
    path: Option<String>,
    title: String,
    busy: bool,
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
) -> Result<Session, String> {
    let bin = omp_bin();
    let mut cmd = Command::new(&bin);
    cmd.arg("--mode").arg("rpc");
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
        .stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| format!("spawn {bin}: {e}"))?;
    let Some(out) = child.stdout.take() else {
        return Err("omp stdout unavailable".into());
    };
    let handle = child.stdin.take();
    let stdin = Arc::new(Mutex::new(handle));
    let tx2 = tx.clone();
    let id = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
    thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let Ok(mut v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Some(obj) = v.as_object_mut() {
                obj.insert("__session_event".into(), json!(true));
                obj.insert("__sid".into(), json!(id));
            }
            if tx2.send(v).is_err() {
                break;
            }
        }
        let _ = tx2.send(json!({"type": "__eof", "__session_event": true, "__sid": id}));
    });
    let session = Session {
        id,
        child: Some(child),
        stdin,
        cwd: if cwd.is_empty() { "/".into() } else { cwd.to_string() },
        path: resume.map(str::to_string),
        title: String::new(),
        busy: false,
        owners,
        conn,
        owner_key: None,
    };
    Ok(session)
}

// ── event pump ────────────────────────────────────────────────────────
// Kept as a separate function so the socket loop only dispatches events.
fn process_child_event(session: &mut Session, v: Value, tx: &UnboundedSender<Value>) {
    if v["type"] == "__eof" {
        let _ = tx.send(json!({"type": "eof"}));
        return;
    }
    match v["type"].as_str().unwrap_or_default() {
        "ready" | "session_ready" => {
            let _ = tx.send(v.clone());
            session.request_state();
        }
        "response" if v["command"] == "get_state" => {
            let d = &v["data"];
            if let Some(p) = d["sessionFile"].as_str().filter(|p| !p.is_empty()) {
                session.path = Some(p.to_string());
                session.claim(&session_owner_key(Path::new(p)));
                let t = session_label(Path::new(p));
                if !t.trim().is_empty() {
                    session.title = t;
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
                "fast": d["fastModeActive"].as_bool().unwrap_or(false),
                "fastEnabled": d["fastModeEnabled"].as_bool().unwrap_or(false),
                "slowSupported": d["slowModeSupported"].as_bool().unwrap_or(false),
                "slow": d["slowModeEnabled"].as_bool().unwrap_or(false),
                "autoCompaction": d["autoCompactionEnabled"].as_bool().unwrap_or(false),
                "autoRetry": d["autoRetryEnabled"].as_bool().unwrap_or(false),
                "steeringMode": d["steeringMode"].as_str().unwrap_or_default(),
                "followUpMode": d["followUpMode"].as_str().unwrap_or_default(),
                "interruptMode": d["interruptMode"].as_str().unwrap_or_default(),
                "goal": d.get("goal").cloned().unwrap_or(Value::Null),
            });
            if let Some(levels) = d["thinkingLevels"].as_array() {
                out["efforts"] = json!(levels);
            }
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
                let _ = tx.send(json!({
                    "type": "prompt_failed",
                    "message": v["error"].as_str().unwrap_or("prompt failed"),
                }));
                session.request_state();
            } else if v["data"]["agentInvoked"] == false {
                session.busy = false;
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
        "prompt_result" => {
            session.busy = false;
            let _ = tx.send(v.clone());
            session.request_state();
        }
        "response" => {}
        _ => {
            let _ = tx.send(v);
        }
    }
}

// ── uploaded attachments ──────────────────────────────────────────────

static NEXT_UPLOAD: AtomicU64 = AtomicU64::new(1);

fn save_upload(id: &str, name: &str, _mime: &str, data: &str) -> Result<String, String> {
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
    let dir = home().join(".cache/omp-web/uploads");
    std::fs::create_dir_all(&dir).map_err(|e| format!("upload dir: {e}"))?;
    let n = NEXT_UPLOAD.fetch_add(1, Ordering::Relaxed);
    let stamp = SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = dir.join(format!("{stamp}-{n}-{safe}"));
    std::fs::write(&path, bytes).map_err(|e| format!("write upload: {e}"))?;
    if id.is_empty() {
        return Ok(path.display().to_string());
    }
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
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

fn sessions_root() -> PathBuf {
    home().join(".omp/agent/sessions")
}

fn inside_sessions(path: &str) -> bool {
    let root = sessions_root();
    Path::new(path).starts_with(&root)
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
        if v["type"] != "message" || v["message"]["role"] != "user" {
            continue;
        }
        let text = text_of(&v["message"]["content"]);
        let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if one_line.is_empty() {
            continue;
        }
        let mut label: String = one_line.chars().take(80).collect();
        if one_line.chars().count() > 80 {
            label.push('…');
        }
        return label;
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

fn scan_sessions() -> Vec<Value> {
    let mut rows: Vec<(SystemTime, Value)> = Vec::new();
    let Ok(dirs) = std::fs::read_dir(sessions_root()) else {
        return Vec::new();
    };
    for dir in dirs.flatten() {
        let Ok(files) = std::fs::read_dir(dir.path()) else {
            continue;
        };
        for f in files.flatten() {
            let path = f.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl")
                || f.file_name().to_string_lossy().starts_with("__")
                || !has_messages(&path)
            {
                continue;
            }
            let modified = std::fs::metadata(&path)
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            let age = SystemTime::now()
                .duration_since(modified)
                .ok()
                .map(|d| {
                    let m = d.as_secs() / 60;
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
                })
                .unwrap_or_default();
            let title = session_label(&path).trim().to_string();
            let title = if title.is_empty() { "Untitled".to_string() } else { title };
            let parent = session_parent(&path);
            rows.push((
                modified,
                json!({
                    "path": path.display().to_string(),
                    "title": title,
                    "cwd": session_cwd(&path),
                    "thread": session_thread(&path),
                    "parent": parent,
                    "fork": parent.is_some(),
                    "age": age,
                }),
            ));
        }
    }
    // Keep every resumable file: CLI resume exposes each continuation branch.
    // Forks share a cache key but are distinct conversations with their own transcript.
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    let out: Vec<Value> = rows.into_iter().map(|(_, row)| row).collect();

    out
}

fn history_messages(path: &Path) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut tools: HashMap<String, usize> = HashMap::new();
    let mut turn_user: Option<usize> = None;
    let mut turn_start = 0i64;
    let mut turn_last = 0i64;
    let Ok(file) = std::fs::File::open(path) else {
        return out;
    };
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] != "message" {
            continue;
        }
        let m = &v["message"];
        let ts = v["timestamp"].as_str().and_then(iso_ms);
        let role = m["role"].as_str().unwrap_or_default();
        if role == "user" {
            let text = text_of(&m["content"]);
            if text.trim().is_empty() {
                continue;
            }
            mark_turn(&mut out, turn_user.take(), turn_start, turn_last);
            out.push(json!({"role": "user", "text": text}));
            turn_user = Some(out.len() - 1);
            turn_start = ts.unwrap_or(0);
            turn_last = turn_start;
            continue;
        }
        if let Some(t) = ts {
            if t > turn_last {
                turn_last = t;
            }
        }
        match role {
            "user" => {}
            "assistant" => {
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
                    let images = images_of(&m["content"]);
                    if !images.is_empty() {
                        out[i]["images"] = json!(images);
                    }
                }
            }
            _ => {}
        }
    }
    mark_turn(&mut out, turn_user.take(), turn_start, turn_last);
    out
}

fn mark_turn(out: &mut Vec<Value>, idx: Option<usize>, start: i64, last: i64) {
    if let Some(i) = idx {
        let ms = last - start;
        if ms > 0 {
            out[i]["elapsedMs"] = json!(ms);
        }
    }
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
fn images_of(content: &Value) -> Vec<Value> {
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
        .take(4)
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
    std::fs::write(path, out)
}

fn trash_session(path: &Path) -> std::io::Result<()> {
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
    std::fs::rename(path, target)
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

fn installed_custom_version() -> String {
    let p = home().join(".omp/agent/.omp-custom.json");
    if let Ok(text) = std::fs::read_to_string(p) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if let Some(ver) = v["version"].as_str().filter(|s| !s.is_empty()) {
                return ver.to_string();
            }
        }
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
        let _ = tx.send(json!({
            "type": "update",
            "current": current,
            "latest": latest,
            "available": available,
        }));
    });
}

fn run_update(tx: &UnboundedSender<Value>) {
    let tx = tx.clone();
    tokio::task::spawn_blocking(move || {
        let ok = Command::new("omp-custom-update")
            .arg("--quiet")
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
            || Command::new("sh")
                .args(["-c", "curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh"])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        let _ = tx.send(json!({"type": "update_result", "ok": ok}));
    });
}

fn omp_bin() -> String {
    if let Ok(bin) = std::env::var("OMP_BIN") {
        if !bin.is_empty() && Path::new(&bin).is_file() {
            return bin;
        }
    }
    if let Some(path) = std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join("omp"))
            .find(|candidate| candidate.is_file())
    }) {
        return path.display().to_string();
    }
    for path in [
        home().join(".local/bin/omp"),
        PathBuf::from("/opt/homebrew/bin/omp"),
        PathBuf::from("/usr/local/bin/omp"),
        PathBuf::from("/usr/bin/omp"),
    ] {
        if path.is_file() {
            return path.display().to_string();
        }
    }
    "omp".into()
}

// Keep one token across restarts so a bookmarked URL keeps working.
fn resolve_token() -> String {
    if let Ok(t) = std::env::var("OMP_WEB_TOKEN") {
        if !t.is_empty() {
            return t;
        }
    }
    let path = home().join(".local/share/omp-web/token");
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
    if std::fs::write(&path, format!("{token}\n")).is_ok() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
    }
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
    fn version_comparison_accepts_prefixes() {
        assert!(parse_version("v1.2.3") > parse_version("1.2.2"));
        assert_eq!(parse_version("1.2.3-beta"), parse_version("1.2.3"));
    }
}
