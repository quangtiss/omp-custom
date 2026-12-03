mod ui;

use fission::core::{
    ReducerContext, ScrollAlignment, ScrollAxis, ScrollBehavior, ScrollIntoViewRequest,
    TimerResource, ResourceKey, WidgetId,
};
use fission::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

// ── omp child bridge ───────────────────────────────────────────────────

struct Shared {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    events: Mutex<Vec<String>>,
    alive: AtomicBool,
}

impl std::fmt::Debug for Shared {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Shared")
    }
}

impl Shared {
    fn empty() -> Arc<Self> {
        Arc::new(Self {
            stdin: Mutex::new(None),
            child: Mutex::new(None),
            events: Mutex::new(Vec::new()),
            alive: AtomicBool::new(false),
        })
    }

    fn rpc(&self, v: Value) {
        let mut g = self.stdin.lock().unwrap();
        if let Some(stdin) = g.as_mut() {
            let _ = writeln!(stdin, "{v}");
            let _ = stdin.flush();
        }
    }

    fn drain(&self) -> Vec<String> {
        let mut q = self.events.lock().unwrap();
        std::mem::take(&mut *q)
    }

    fn kill(&self) {
        if let Some(mut c) = self.child.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        self.stdin.lock().unwrap().take();
    }
}

fn omp_bin() -> String {
    // Test harnesses point this at a deterministic JSONL speaker.
    if let Ok(p) = std::env::var("OMP_BIN") {
        if Path::new(&p).exists() {
            return p;
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    let mut candidates = vec![
        format!("{home}/.local/bin/omp"),
        "/opt/homebrew/bin/omp".into(),
        "/usr/local/bin/omp".into(),
    ];
    if cfg!(windows) {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            candidates.push(format!("{local}/omp/omp.exe"));
            candidates.push(format!("{local}/Programs/omp/omp.exe"));
        }
        candidates.push(format!("{home}/.local/bin/omp.exe"));
    }
    for c in candidates {
        if Path::new(&c).exists() {
            return c;
        }
    }
    "omp".into()
}

const CUSTOM_VERSION_URL: &str =
    "https://raw.githubusercontent.com/quangtiss/omp-custom/main/VERSION";

/// Version recorded by omp-custom's installer; the app build is the fallback.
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
    let a = it.next()?.parse().ok()?;
    let b = it.next()?.parse().ok()?;
    let c = it.next()?.parse().ok()?;
    Some((a, b, c))
}

fn version_newer(remote: &str, local: &str) -> bool {
    match (parse_version(remote), parse_version(local)) {
        (Some(r), Some(l)) => r > l,
        _ => false,
    }
}

/// Fetch the repo's `VERSION` off the UI thread (curl ships on macOS/Linux and
/// Windows 10+). Used for both the launch check and the 6-hour re-check.
fn check_custom_update(slot: Arc<Mutex<Option<String>>>) {
    std::thread::spawn(move || {
        let fetched = Command::new("curl")
            .args(["-fsSL", "--max-time", "8", CUSTOM_VERSION_URL])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        *slot.lock().unwrap() = fetched;
    });
}

/// Run the shared updater. Falls back to the one-line installer when the
/// helper is not on PATH yet.
fn run_custom_update() -> bool {
    if Command::new("omp-custom-update")
        .arg("--quiet")
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
    {
        return true;
    }
    let (shell, flag, script) = if cfg!(windows) {
        ("powershell", "-NoProfile", "irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex")
    } else {
        ("sh", "-c", "curl -fsSL https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh | sh")
    };
    Command::new(shell)
        .arg(flag)
        .arg(script)
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Restart the app after its bundle/binary was replaced.
fn relaunch_self() {
    let exe = std::env::current_exe().unwrap_or_default();
    let cmd = if cfg!(target_os = "macos") {
        let app = exe
            .parent()
            .and_then(|p| p.parent())
            .map(|p| p.display().to_string())
            .unwrap_or_default();
        format!("sleep 1; open \"{app}\"")
    } else if cfg!(windows) {
        format!("timeout /t 2 >nul & start \"\" \"{}\"", exe.display())
    } else {
        format!("sleep 1; \"{}\"", exe.display())
    };
    let (shell, flag) = if cfg!(windows) { ("cmd", "/C") } else { ("sh", "-c") };
    let _ = Command::new(shell).arg(flag).arg(cmd).spawn();
    std::process::exit(0);
}

/// Load the model catalog (optionally refreshing it first) off the UI thread.
/// `omp models ls --json` carries the context window and max-output size the
/// RPC picker omits, so rows can show them next to each model.
fn load_model_meta(slot: Arc<Mutex<Option<BTreeMap<String, (u64, u64)>>>>, refresh: bool) {
    std::thread::spawn(move || {
        let bin = omp_bin();
        if refresh {
            let _ = Command::new(&bin).args(["models", "refresh"]).output();
        }
        let mut map = BTreeMap::new();
        if let Ok(out) = Command::new(&bin)
            .args(["models", "ls", "--kind=chat", "--json"])
            .output()
        {
            if let Ok(v) = serde_json::from_slice::<Value>(&out.stdout) {
                if let Some(rows) = v["models"].as_array() {
                    for r in rows {
                        let provider = r["provider"].as_str().unwrap_or_default();
                        let id = r["id"].as_str().unwrap_or_default();
                        if provider.is_empty() || id.is_empty() {
                            continue;
                        }
                        let ctx = r["contextWindow"].as_u64().unwrap_or(0);
                        let max_out = r["maxTokens"].as_u64().unwrap_or(0);
                        let key = r["selector"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("{provider}/{id}"));
                        map.insert(key, (ctx, max_out));
                        map.entry(format!("{provider}/{id}")).or_insert((ctx, max_out));
                    }
                }
            }
        }
        *slot.lock().unwrap() = Some(map);
    });
}

fn spawn_omp(cwd: &str, resume: Option<&str>, model: Option<&str>) -> Arc<Shared> {
    let sh = Shared::empty();
    let mut cmd = Command::new(omp_bin());
    cmd.arg("--mode").arg("rpc");
    if let Some(p) = resume {
        cmd.arg("--resume").arg(p);
    }
    if let Some(m) = model.filter(|m| !m.is_empty()) {
        cmd.arg("--model").arg(m);
    }
    // Keep the child's PWD in sync with its real cwd: omp records the session
    // cwd from the environment it inherits.
    cmd.env("PWD", if cwd.is_empty() { "/" } else { cwd })
        .current_dir(if cwd.is_empty() { "/" } else { cwd })
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let Ok(mut child) = cmd.spawn() else {
        sh.events.lock().unwrap().push("{\"__eof\":true}".into());
        return sh;
    };
    if let Some(out) = child.stdout.take() {
        let sh2 = sh.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                sh2.events.lock().unwrap().push(line);
            }
            sh2.alive.store(false, Ordering::SeqCst);
            sh2.events.lock().unwrap().push("{\"__eof\":true}".into());
        });
    }
    *sh.stdin.lock().unwrap() = child.stdin.take();
    *sh.child.lock().unwrap() = Some(child);
    sh.alive.store(true, Ordering::SeqCst);
    sh
}

// ── sessions on disk ───────────────────────────────────────────────────

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

fn sessions_root() -> PathBuf {
    home().join(".omp/agent/sessions")
}

fn settings_path() -> PathBuf {
    home().join(".local/share/omp-fission/settings.json")
}

/// Rail pseudo-group for parked sessions; never a real folder path.
const ARCHIVED: &str = "__archived__";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    /// Linear text multiplier applied through Env.text_scaler.
    font_scale: f32,
    /// Reading column width for transcript and composer.
    transcript_width: f32,
    /// Left session rail width.
    rail_width: f32,
    /// Right activity rail width.
    activity_width: f32,
    /// Session files parked in the collapsed Archived rail group.
    archived: Vec<String>,
    /// Unsent composer text for sessions whose tab was closed.
    drafts: BTreeMap<String, String>,
    /// Last folder a chat was started or opened in (new chats inherit it).
    last_folder: String,
    /// Last model omp reported; used to revive a chat whose model vanished.
    last_model: String,
    /// Exact provider/id selector for the same model.
    last_model_id: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            font_scale: 1.0,
            transcript_width: 845.0,
            rail_width: 272.0,
            activity_width: 240.0,
            archived: Vec::new(),
            drafts: BTreeMap::new(),
            last_folder: String::new(),
            last_model: String::new(),
            last_model_id: String::new(),
        }
    }
}

impl Settings {
    fn load() -> Self {
        std::fs::read_to_string(settings_path())
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }
}

fn read_line_record(path: &Path, kind: &str) -> Option<Value> {
    let file = std::fs::File::open(path).ok()?;
    for line in BufReader::new(file).lines().take(80).map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] == kind {
            return Some(v);
        }
    }
    None
}

fn session_title(path: &Path) -> Option<String> {
    read_line_record(path, "title").and_then(|v| v["title"].as_str().map(str::to_string))
}

fn session_cwd(path: &Path) -> String {
    read_line_record(path, "session")
        .and_then(|v| v["cwd"].as_str().map(str::to_string))
        .unwrap_or_else(|| home().display().to_string())
}

fn session_id(path: &Path) -> String {
    read_line_record(path, "session")
        .and_then(|v| v["id"].as_str().map(str::to_string))
        .unwrap_or_default()
}

/// The conversation a session file belongs to. omp forks a continuation file
/// when a held session is resumed; every fork keeps the root id in
/// `providerPromptCacheKey`, so the whole chain shares one thread id.
fn session_thread(path: &Path) -> String {
    read_line_record(path, "session")
        .and_then(|v| {
            v["providerPromptCacheKey"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| v["id"].as_str())
                .map(str::to_string)
        })
        .unwrap_or_default()
}

/// `omp session lease` reports sessions another live omp process owns. Resuming
/// one makes omp fork a continuation file, so the UI must not resume them.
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
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Sess {
    title: String,
    cwd: String,
    path: String,
    stamp: String,
    age: String,
    /// Another omp process holds this session's lease (open in a terminal or
    /// another app). `open_session` refuses to resume one.
    held: bool,
    /// Root conversation id shared by every continuation fork.
    thread: String,
    /// omp wrote this file as a continuation fork of an earlier session.
    continuation: bool,
}

fn display_title(path: &Path) -> String {
    if let Some(t) = session_title(path).filter(|t| !t.trim().is_empty()) {
        return t;
    }
    // Before omp writes a title record, use the first user line like the web UI.
    if let Ok(file) = std::fs::File::open(path) {
        for line in BufReader::new(file).lines().take(200).map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v["type"] != "message" || v["message"]["role"] != "user" {
                continue;
            }
            let text = v["message"]["content"]
                .as_str()
                .map(str::to_string)
                .or_else(|| {
                    v["message"]["content"].as_array().map(|parts| {
                        parts
                            .iter()
                            .filter_map(|p| p["text"].as_str())
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                })
                .unwrap_or_default();
            let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
            if !text.is_empty() {
                return clip(&text, 60);
            }
        }
    }
    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("session")
        .to_string()
}

fn has_messages(path: &Path) -> bool {
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    BufReader::new(file)
        .lines()
        .take(200)
        .map_while(Result::ok)
        .filter_map(|l| serde_json::from_str::<Value>(&l).ok())
        .any(|v| v["type"] == "message")
}

fn scan_sessions() -> Vec<Sess> {
    let mut rows: Vec<Sess> = Vec::new();
    let Ok(dirs) = std::fs::read_dir(sessions_root()) else {
        return rows;
    };
    for dir in dirs.flatten() {
        let Ok(files) = std::fs::read_dir(dir.path()) else {
            continue;
        };
        for f in files.flatten() {
            let path = f.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            if !has_messages(&path) {
                continue;
            }
            let stamp = f
                .file_name()
                .to_string_lossy()
                .split('_')
                .next()
                .unwrap_or_default()
                .to_string();
            let age = std::fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| std::time::SystemTime::now().duration_since(t).ok())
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
            let rec = read_line_record(&path, "session");
            let thread = rec
                .as_ref()
                .and_then(|v| {
                    v["providerPromptCacheKey"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .or_else(|| v["id"].as_str())
                        .map(str::to_string)
                })
                .unwrap_or_default();
            let continuation = rec
                .as_ref()
                .map(|v| {
                    ["parentSession", "continuationOf"]
                        .iter()
                        .any(|k| v[*k].as_str().is_some_and(|s| !s.is_empty()))
                })
                .unwrap_or(false);
            rows.push(Sess {
                title: display_title(&path),
                cwd: session_cwd(&path),
                path: path.display().to_string(),
                stamp,
                age,
                held: false,
                thread,
                continuation,
            });
        }
    }
    rows.sort_by(|a, b| b.stamp.cmp(&a.stamp));
    // Keep leased sessions listed but mark them; `open_session` refuses to
    // resume one, because omp would fork a duplicate file.
    let ids: Vec<String> = rows
        .iter()
        .map(|r| session_id(Path::new(&r.path)))
        .collect();
    let held = held_ids(&ids);
    for r in &mut rows {
        r.held = held.contains(&session_id(Path::new(&r.path)));
    }
    rows
}

/// Rebuild the transcript from a session file, including thinking blocks and
/// tool cards, so reopening a chat looks like it did while it was live.
/// Tool results live in separate `toolResult` messages linked by `toolCallId`.
fn history_messages(path: &Path) -> Vec<Msg> {
    let mut out: Vec<Msg> = Vec::new();
    let Ok(file) = std::fs::File::open(path) else {
        return out;
    };
    // toolCallId -> index of its Tool msg, patched when the result lands.
    let mut tools: BTreeMap<String, usize> = BTreeMap::new();
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] != "message" {
            continue;
        }
        let m = &v["message"];
        match m["role"].as_str().unwrap_or_default() {
            "user" => {
                let text = match &m["content"] {
                    Value::String(s) => s.clone(),
                    Value::Array(parts) => parts
                        .iter()
                        .filter(|p| p["type"] == "text")
                        .filter_map(|p| p["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("\n"),
                    _ => String::new(),
                };
                if !text.trim().is_empty() {
                    out.push(Msg::line(Kind::User, text));
                }
            }
            "assistant" => {
                let mut text = String::new();
                let push_text = |out: &mut Vec<Msg>, text: &mut String| {
                    let t = std::mem::take(text);
                    if !t.trim().is_empty() {
                        out.push(Msg::line(Kind::Assistant, t));
                    }
                };
                match &m["content"] {
                    Value::String(s) => out.push(Msg::line(Kind::Assistant, s.clone())),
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
                                    push_text(&mut out, &mut text);
                                    let t = part["thinking"]
                                        .as_str()
                                        .or_else(|| part["text"].as_str())
                                        .unwrap_or_default();
                                    if !t.trim().is_empty() {
                                        out.push(Msg::line(Kind::Thinking, t));
                                    }
                                }
                                "toolCall" => {
                                    push_text(&mut out, &mut text);
                                    let a = &part["arguments"];
                                    let hint = ["command", "path", "pattern", "query", "description"]
                                        .iter()
                                        .find_map(|k| a[*k].as_str())
                                        .unwrap_or_default()
                                        .to_string();
                                    let mut msg = Msg::line(Kind::Tool, String::new());
                                    msg.name = part["name"]
                                        .as_str()
                                        .unwrap_or("tool")
                                        .to_string();
                                    msg.hint = hint;
                                    if let Some(id) = part["id"].as_str() {
                                        tools.insert(id.to_string(), out.len());
                                    }
                                    out.push(msg);
                                }
                                _ => {}
                            }
                        }
                    }
                    _ => {}
                }
                push_text(&mut out, &mut text);
            }
            "toolResult" => {
                let result = match &m["content"] {
                    Value::String(s) => s.clone(),
                    Value::Array(parts) => parts
                        .iter()
                        .filter(|p| p["type"] == "text")
                        .filter_map(|p| p["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("\n"),
                    _ => String::new(),
                };
                let idx = m["toolCallId"]
                    .as_str()
                    .and_then(|id| tools.get(id).copied())
                    .or_else(|| out.iter().rposition(|r| r.kind == Kind::Tool && !r.done));
                if let Some(i) = idx {
                    let msg = &mut out[i];
                    msg.done = !m["isError"].as_bool().unwrap_or(false);
                    msg.failed = m["isError"].as_bool().unwrap_or(false);
                    if !result.is_empty() {
                        msg.detail = clip(&strip_ansi(&result), 20_000);
                    }
                }
            }
            _ => {}
        }
    }
    out
}

fn rename_session(path: &Path, title: &str) -> std::io::Result<()> {
    let text = std::fs::read_to_string(path)?;
    let mut out = String::new();
    let mut wrote = false;
    for line in text.lines() {
        let Ok(mut v) = serde_json::from_str::<Value>(line) else {
            out.push_str(line);
            out.push('\n');
            out = out.trim_end().to_string();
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

// ── app state ──────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    User,
    Assistant,
    Tool,
    Thinking,
    Notice,
}

#[derive(Clone, Debug)]
struct Msg {
    kind: Kind,
    text: String,
    name: String,
    hint: String,
    detail: String,
    failed: bool,
    done: bool,
    expanded: bool,
    /// Whether the activity group starting at this message is expanded.
    group_open: bool,
}

impl Msg {
    fn line(kind: Kind, text: impl Into<String>) -> Self {
        Self {
            kind,
            text: text.into(),
            name: String::new(),
            hint: String::new(),
            detail: String::new(),
            failed: false,
            done: false,
            expanded: false,
            group_open: false,
        }
    }
}

/// Tool calls and thinking form one collapsed activity block per turn; only
/// the assistant's answer is always visible.
fn is_activity(kind: Kind) -> bool {
    matches!(kind, Kind::Tool | Kind::Thinking)
}

/// One row of the grouped model picker: a provider header or a model.
#[derive(Clone, Debug, PartialEq, Eq)]
struct PickCell {
    header: String,
    provider: String,
    count: usize,
    name: String,
    model_id: String,
    current: bool,
}

/// Flatten picker rows into provider headers + their models. The provider of
/// the current model comes first; inside a group the current model leads.
fn model_cells(models: &[ModelRow]) -> Vec<PickCell> {
    let mut groups: Vec<(String, Vec<ModelRow>)> = Vec::new();
    for m in models {
        match groups.iter_mut().find(|(p, _)| p == &m.provider) {
            Some((_, rows)) => rows.push(m.clone()),
            None => groups.push((m.provider.clone(), vec![m.clone()])),
        }
    }
    let cur = models.iter().find(|m| m.current).map(|m| m.provider.clone());
    groups.sort_by(|a, b| {
        let ac = Some(&a.0) == cur.as_ref();
        let bc = Some(&b.0) == cur.as_ref();
        bc.cmp(&ac)
            .then(a.0.to_lowercase().cmp(&b.0.to_lowercase()))
    });
    let mut out = Vec::new();
    for (provider, mut rows) in groups {
        rows.sort_by(|a, b| {
            b.current
                .cmp(&a.current)
                .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        out.push(PickCell {
            header: provider.clone(),
            provider: provider.clone(),
            count: rows.len(),
            name: String::new(),
            model_id: String::new(),
            current: false,
        });
        for r in rows {
            out.push(PickCell {
                header: String::new(),
                provider: provider.clone(),
                count: 0,
                name: r.name,
                model_id: r.id,
                current: r.current,
            });
        }
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ModelRow {
    name: String,
    provider: String,
    id: String,
    current: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Panel {
    More,
    SessionMenu(String),
    Models,
    Effort,
    Settings,
    Update,
    /// Slash-command palette; holds the query after the leading '/'.
    Commands(String),
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct TodoItem {
    content: String,
    status: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct TodoPhase {
    name: String,
    tasks: Vec<TodoItem>,
}

#[derive(Clone, Debug)]
struct Tab {
    shared: Arc<Shared>,
    msgs: Vec<Msg>,
    busy: bool,
    /// omp's own follow-up queue; sent with `streamingBehavior: "followUp"`.
    queue: Vec<String>,
    /// Steering entries omp already took or holds ahead of the queue.
    steering: Vec<String>,
    live_steered: usize,
    /// Queued text this UI asked omp to withdraw; it must not become a bubble.
    remove_echo: Option<String>,
    /// Abort drops the queue; do not replay those entries as user messages.
    drop_queue_echo: bool,
    /// Todo phases for the plan card, refreshed with get_state.
    todo: Vec<TodoPhase>,
    title: String,
    cwd: String,
    path: Option<String>,
    pending: bool,
    scroll_to: Option<usize>,
    model: String,
    /// Exact provider/id selector reported by omp (for --model on new chats).
    model_id: String,
    effort: String,
    models: Vec<ModelRow>,
    /// In-flight model-picker request, sequence, last sent query, loading flag.
    models_req: String,
    models_seq: u64,
    models_query_sent: String,
    models_pending: bool,
    /// Total models matching the current query (the picker caps its row list).
    models_total: usize,
    efforts: Vec<String>,
    context: (i64, i64),
    /// Slash commands advertised by the agent (available_commands_update).
    commands: Vec<(String, String)>,
    /// Turn finished while the reader was on another chat.
    done_unseen: bool,
    /// Ticks kept alive after a turn so late deltas are still drained.
    grace: u16,
    /// Unsent composer text kept per chat so switching tabs never loses it.
    draft: String,
    /// omp sent "ready" at least once; a death before that is a resume failure.
    ready: bool,
    /// A bad session model already triggered one revive attempt.
    recovered: bool,
    /// Poll tick should respawn this tab with a fallback model.
    needs_recovery: bool,
}

impl Tab {
    /// A new chat starts on the same model as the chat the reader is in,
    /// instead of falling back to whatever omp's config default happens to be.
    fn fresh_with(cwd: &str, model: Option<&str>) -> Self {
        let shared = spawn_omp(cwd, None, model);
        let tab = Self {
            shared,
            msgs: Vec::new(),
            busy: false,
            queue: Vec::new(),
            steering: Vec::new(),
            live_steered: 0,
            remove_echo: None,
            drop_queue_echo: false,
            todo: Vec::new(),
            title: "New chat".into(),
            cwd: cwd.into(),
            path: None,
            pending: true,
            scroll_to: None,
            model: String::new(),
            model_id: String::new(),
            effort: String::new(),
            models: Vec::new(),
            models_req: String::new(),
            models_seq: 0,
            models_query_sent: String::new(),
            models_pending: false,
            models_total: 0,
            efforts: Vec::new(),
            context: (0, 0),
            commands: Vec::new(),
            done_unseen: false,
            grace: 0,
            draft: String::new(),
            ready: false,
            recovered: false,
            needs_recovery: false,
        };
        tab.request_state();
        tab
    }

    fn resumed(path: &str, draft: String) -> Self {
        let p = PathBuf::from(path);
        let cwd = session_cwd(&p);
        let shared = spawn_omp(&cwd, Some(path), None);
        let tab = Self {
            shared,
            msgs: history_messages(&p),
            busy: false,
            queue: Vec::new(),
            steering: Vec::new(),
            live_steered: 0,
            remove_echo: None,
            drop_queue_echo: false,
            todo: Vec::new(),
            title: session_title(&p).unwrap_or_else(|| display_title(&p)),
            cwd,
            path: Some(path.into()),
            pending: true,
            scroll_to: None,
            model: String::new(),
            model_id: String::new(),
            effort: String::new(),
            models: Vec::new(),
            models_req: String::new(),
            models_seq: 0,
            models_query_sent: String::new(),
            models_pending: false,
            models_total: 0,
            efforts: Vec::new(),
            context: (0, 0),
            commands: Vec::new(),
            done_unseen: false,
            grace: 0,
            draft,
            ready: false,
            recovered: false,
            needs_recovery: false,
        };
        tab.request_state();
        tab
    }

    fn request_state(&self) {
        self.shared
            .rpc(json!({"id": "state", "type": "get_state"}));
    }

    fn request_models(&mut self, query: &str) {
        self.models_seq += 1;
        self.models_req = format!("models:{}", self.models_seq);
        self.models_query_sent = query.to_string();
        self.models_pending = true;
        let id = self.models_req.clone();
        self.shared.rpc(json!({
            "id": id,
            "type": "get_model_picker",
            "query": query,
            "limit": 500,
        }));
    }
}

#[derive(Clone, Debug)]
struct AppState {
    tabs: Vec<Tab>,
    active: usize,
    rows: Vec<Sess>,
    collapsed: Vec<String>,
    composer: String,
    folder: String,
    renaming: Option<String>,
    rename_text: String,
    /// Title shown in the rename dialog so the old name stays visible.
    rename_old: String,
    panel: Option<Panel>,
    search: String,
    /// Model panel's search box (server-side picker query).
    model_query: String,
    /// provider/model -> (context window, max output tokens).
    model_meta: BTreeMap<String, (u64, u64)>,
    /// Loader thread fills this; the poll tick installs it.
    meta_slot: Arc<Mutex<Option<BTreeMap<String, (u64, u64)>>>>,
    meta_loading: bool,
    models_refreshing: bool,
    /// Transient status message shown in the top bar.
    toast: Option<(String, Instant)>,
    /// Session-refresh spinner stays visible until this instant.
    refreshing_until: Option<Instant>,
    /// Result of the background repo-version check.
    update_slot: Arc<Mutex<Option<String>>>,
    /// Result of the background updater run.
    update_result: Arc<Mutex<Option<bool>>>,
    /// Newer repo version, when one is available.
    update_latest: Option<String>,
    update_checked: Option<Instant>,
    update_busy: bool,
    show_rail: bool,
    /// Last viewport width, so drag actions can clamp column widths.
    viewport_w: Arc<AtomicU32>,
    /// Last selection fingerprint that triggered a copy toast.
    copy_fingerprint: Arc<Mutex<Option<(usize, u128, usize, u128, usize)>>>,
    /// When the "Đã copy" toast should disappear.
    copy_until: Arc<Mutex<Option<Instant>>>,
    /// The App build measures the transcript here: auto-follow is off while the
    /// reader has scrolled up. Interior mutability because views only get &S.
    follow: Arc<AtomicBool>,
    /// Last measured transcript scroll offset; a drop is a reader gesture, a
    /// rise while content grows is just streaming.
    last_off: Arc<AtomicU32>,
    /// User preferences (fonts, column width, archive, offline drafts).
    settings: Settings,
    /// settings differs from the JSON on disk; the poll tick persists it.
    dirty: bool,
    /// Ticks to wait before the next save — keystrokes must not rewrite the
    /// file thirty times a second.
    save_cd: u8,
    /// 1 = plain Enter, 2 = ⇧⏎, seen before the text field inserts the newline.
    enter: u8,
    /// Viewport point of the button that opened the current panel, so menus
    /// anchor to their trigger. None for keyboard-opened panels.
    anchor: Option<(f32, f32)>,
    /// Idle ticks until the rail rescans sessions changed outside the app.
    scan_cd: u8,
}

impl GlobalState for AppState {}

impl Default for AppState {
    fn default() -> Self {
        let settings = Settings::load();
        let home_s = home().display().to_string();
        let cwd = std::env::current_dir().ok().map(|p| p.display().to_string());
        // omp stores $HOME sessions under the temp bucket, so a chat started
        // in ~ silently reappears as /tmp. Prefer the last folder used, then
        // the directory the app was launched from.
        let folder = if !settings.last_folder.is_empty() && Path::new(&settings.last_folder).is_dir() {
            settings.last_folder.clone()
        } else if let Some(c) = cwd.filter(|c| c != "/" && c != &home_s) {
            c
        } else {
            home_s
        };
        let rows = scan_sessions();
        let mut state = Self {
            tabs: vec![Tab::fresh_with(
                &folder,
                Some(settings.last_model_id.as_str()).filter(|m| !m.is_empty()),
            )],
            active: 0,
            rows,
            collapsed: vec![ARCHIVED.to_string()],
            composer: String::new(),
            folder,
            settings,
            dirty: false,
            save_cd: 0,
            renaming: None,
            rename_text: String::new(),
            rename_old: String::new(),
            panel: None,
            search: String::new(),
            model_query: String::new(),
            model_meta: BTreeMap::new(),
            meta_slot: Arc::new(Mutex::new(None)),
            meta_loading: false,
            models_refreshing: false,
            toast: None,
            refreshing_until: None,
            update_slot: Arc::new(Mutex::new(None)),
            update_result: Arc::new(Mutex::new(None)),
            update_latest: None,
            update_checked: None,
            update_busy: false,
            show_rail: true,
            viewport_w: Arc::new(AtomicU32::new(0)),
            copy_fingerprint: Arc::new(Mutex::new(None)),
            copy_until: Arc::new(Mutex::new(None)),
            follow: Arc::new(AtomicBool::new(true)),
            last_off: Arc::new(AtomicU32::new(0)),
            enter: 0,
            anchor: None,
            scan_cd: 30,
        };
        state.ensure_update_check();
        state
    }
}

impl AppState {
    /// Launch check and a 6-hour re-check while the app stays open.
    fn ensure_update_check(&mut self) {
        let due = self
            .update_checked
            .map(|t| t.elapsed() >= Duration::from_secs(6 * 60 * 60))
            .unwrap_or(true);
        if due {
            self.update_checked = Some(Instant::now());
            check_custom_update(self.update_slot.clone());
        }
    }

    fn tab(&self) -> &Tab {
        &self.tabs[self.active]
    }

    fn tab_mut(&mut self) -> &mut Tab {
        let i = self.active;
        &mut self.tabs[i]
    }

    fn save_settings(&mut self) {
        self.dirty = false;
        let p = settings_path();
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(j) = serde_json::to_string(&self.settings) {
            let _ = std::fs::write(&p, j);
        }
    }

    /// Move the on-screen composer text into the current tab (and its draft
    /// store when the chat is closed), so nothing unsent is ever lost.
    fn stash_composer(&mut self) {
        let text = std::mem::take(&mut self.composer);
        let tab = self.tab_mut();
        tab.draft = text.clone();
        match tab.path.clone() {
            Some(p) => {
                if text.is_empty() {
                    self.settings.drafts.remove(&p);
                } else {
                    self.settings.drafts.insert(p, text);
                }
                self.dirty = true;
            }
            // Untitled new chats live only as tabs; Tab.draft is their store.
            None => {}
        }
    }

    fn restore_composer(&mut self) {
        self.composer = self.tab().draft.clone();
    }

    fn unarchive(&mut self, path: &str) {
        if let Some(i) = self.settings.archived.iter().position(|p| p == path) {
            self.settings.archived.remove(i);
            self.dirty = true;
        }
    }

    fn transcript_width(&self) -> f32 {
        self.settings.transcript_width
    }

    /// Keep the three columns from starving the transcript. The activity rail
    /// only exists at the wide breakpoint.
    fn column_widths(&self, vw: f32) -> (f32, f32) {
        let mut rail = self.settings.rail_width.clamp(200.0, 420.0);
        let mut activity = self.settings.activity_width.clamp(200.0, 380.0);
        if vw >= 1040.0 {
            rail = rail.min((vw - activity - MIN_CHAT_WIDTH - HANDLE_WIDTH).max(200.0));
            activity = activity.min((vw - rail - MIN_CHAT_WIDTH - HANDLE_WIDTH).max(200.0));
        } else {
            rail = rail.min((vw - MIN_CHAT_WIDTH - HANDLE_WIDTH).max(200.0));
        }
        (rail, activity)
    }

    fn dot(&self) -> (Color, bool) {
        let tab = self.tab();
        if !tab.shared.alive.load(Ordering::SeqCst) && !tab.pending {
            (Color { r: 0xf2, g: 0x7c, b: 0x87, a: 255 }, true)
        } else if tab.busy {
            (Color { r: 0x6f, g: 0xb2, b: 0xff, a: 255 }, true)
        } else {
            (Color { r: 0x5f, g: 0xd0, b: 0xa0, a: 255 }, true)
        }
    }

    fn context_pct(&self) -> f32 {
        let (tokens, window) = self.tab().context;
        if window > 0 {
            (tokens as f32 / window as f32) * 100.0
        } else {
            0.0
        }
    }

    fn context_label(&self) -> String {
        let (tokens, window) = self.tab().context;
        if tokens == 0 && window == 0 {
            return "—".into();
        }
        format!("{}k / {}k", tokens / 1000, window / 1000)
    }

    fn recent_tools(&self) -> Vec<(String, bool, bool)> {
        let tab = self.tab();
        let mut out: Vec<(String, bool, bool)> = tab
            .msgs
            .iter()
            .filter(|m| m.kind == Kind::Tool)
            .map(|m| (m.name.clone(), m.failed, m.done))
            .collect();
        let keep = out.len().saturating_sub(6);
        out.drain(..keep);
        out
    }

    fn visible_groups(&self) -> Vec<(String, Vec<Sess>)> {
        let q = self.search.trim().to_lowercase();
        let mut rows: Vec<Sess> = self
            .rows
            .iter()
            .filter(|r| {
                !self.settings.archived.contains(&r.path)
                    && (q.is_empty()
                        || r.title.to_lowercase().contains(&q)
                        || r.cwd.to_lowercase().contains(&q))
            })
            .cloned()
            .collect();
        // omp flushes message records to the jsonl late, so a fresh chat's
        // file fails the has_messages scan for a while. Show a synthetic row
        // for every open tab whose chat is not on disk yet, so the rail
        // reflects what the user just sent; the real row replaces it once the
        // scan catches up.
        for t in self.tabs.iter() {
            let Some(p) = t.path.as_deref() else { continue };
            if self.rows.iter().any(|r| r.path == p) {
                continue;
            }
            let first = t
                .msgs
                .iter()
                .find(|m| m.kind == Kind::User)
                .map(|m| m.text.clone())
                .unwrap_or_default();
            let title = if t.title.trim().is_empty() || t.title == "New chat" {
                if first.is_empty() {
                    continue;
                }
                clip(&first, 60)
            } else {
                t.title.clone()
            };
            let stamp = Path::new(p)
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.split('_').next().unwrap_or_default().to_string())
                .unwrap_or_default();
            let row = Sess {
                title,
                cwd: t.cwd.clone(),
                path: p.to_string(),
                stamp,
                age: "now".into(),
                held: false,
                thread: session_thread(Path::new(p)),
                continuation: false,
            };
            if q.is_empty() || row.title.to_lowercase().contains(&q) || row.cwd.to_lowercase().contains(&q) {
                rows.push(row);
            }
        }
        // One row per conversation: hide continuation forks of a root that is
        // already listed, unless a tab has that fork open.
        let roots: Vec<String> = rows
            .iter()
            .filter(|r| !r.continuation)
            .map(|r| r.thread.clone())
            .collect();
        let open: Vec<String> = self
            .tabs
            .iter()
            .filter_map(|t| t.path.clone())
            .collect();
        rows.retain(|r| {
            !r.continuation
                || r.thread.is_empty()
                || !roots.contains(&r.thread)
                || open.contains(&r.path)
        });
        let mut groups: Vec<(String, Vec<Sess>)> = Vec::new();
        for row in rows {
            match groups.iter_mut().find(|(cwd, _)| cwd == &row.cwd) {
                Some((_, list)) => list.push(row),
                None => groups.push((row.cwd.clone(), vec![row])),
            }
        }
        groups.sort_by(|a, b| {
            let newest = |rows: &Vec<Sess>| rows.iter().map(|r| r.stamp.clone()).max().unwrap_or_default();
            newest(&b.1).cmp(&newest(&a.1))
        });
        // Parked sessions sit last in their own collapsed group (pi-gui style).
        let archived: Vec<Sess> = self
            .rows
            .iter()
            .filter(|r| {
                self.settings.archived.contains(&r.path)
                    && (q.is_empty()
                        || r.title.to_lowercase().contains(&q)
                        || r.cwd.to_lowercase().contains(&q))
            })
            .cloned()
            .collect();
        if !archived.is_empty() {
            groups.push((ARCHIVED.to_string(), archived));
        }
        groups
    }

    fn new_tab(&mut self) {
        // New chats continue in the active chat's project; fall back to the
        // last folder the reader actually used.
        let home_s = home().display().to_string();
        let folder = self
            .tabs
            .get(self.active)
            .map(|t| t.cwd.clone())
            .filter(|c| !c.is_empty() && c != &home_s)
            .unwrap_or_else(|| self.folder.clone());
        self.new_tab_in(folder);
    }

    fn new_tab_in(&mut self, folder: String) {
        self.stash_composer();
        // One chat on screen at a time: an untouched tab is reused instead of
        // stacking empty ones. A running chat keeps its tab alive in the
        // background so its answer (and its rail badge) survive the switch.
        let empty = self
            .tabs
            .get(self.active)
            .map(untouched)
            .unwrap_or(false);
        if !empty {
            // Stash before the switch or the draft lands on the new tab.
            self.stash_composer();
            // Background chats each hold an omp process; cap how many are
            // kept so long sessions cannot pile up unbounded children.
            if self.tabs.len() >= 8 {
                let active = self.active;
                if let Some(i) = self
                    .tabs
                    .iter()
                    .position(|t| t.path.is_none() && !t.busy && t.grace == 0)
                    .or_else(|| {
                        self.tabs
                            .iter()
                            .enumerate()
                            .filter(|(j, t)| *j != active && !t.busy && t.grace == 0 && !t.done_unseen)
                            .map(|(j, _)| j)
                            .next()
                    })
                {
                    self.tabs[i].shared.kill();
                    self.tabs.remove(i);
                    self.active = if i < self.active { self.active - 1 } else { self.active };
                }
            }
            let model = self
                .tabs
                .get(self.active)
                .map(|t| t.model_id.clone())
                .filter(|m| !m.is_empty())
                .or_else(|| Some(self.settings.last_model_id.clone()).filter(|m| !m.is_empty()));
            self.folder = folder.clone();
            if self.settings.last_folder != folder {
                self.settings.last_folder = folder.clone();
                self.dirty = true;
            }
            self.tabs.push(Tab::fresh_with(&folder, model.as_deref()));
            self.active = self.tabs.len() - 1;
        }
        // Draft was stashed above (before the switch); show the new tab's own.
        self.restore_composer();
        self.panel = None;
        self.follow.store(true, Ordering::Relaxed);
        self.last_off.store(0, Ordering::Relaxed);
    }

    fn close_active(&mut self) {
        self.panel = None;
        self.anchor = None;
        let keep_model = self.tabs[self.active].model_id.clone();
        let tab = &self.tabs[self.active];
        if !self.composer.is_empty() {
            if let Some(p) = tab.path.clone() {
                self.settings.drafts.insert(p, self.composer.clone());
                self.dirty = true;
            }
        }
        self.tabs[self.active].shared.kill();
        let folder = self.tabs[self.active].cwd.clone();
        self.folder = folder.clone();
        if self.settings.last_folder != folder {
            self.settings.last_folder = folder.clone();
            self.dirty = true;
        }
        self.tabs[self.active] =
            Tab::fresh_with(&folder, Some(keep_model.as_str()).filter(|m| !m.is_empty()));
        self.composer.clear();
    }

    /// (running, finished-unseen) for a rail row of a background chat.
    fn row_status(&self, path: &str) -> (bool, bool) {
        self.tabs
            .iter()
            .enumerate()
            .find(|(_, t)| t.path.as_deref() == Some(path))
            .map(|(i, t)| (t.busy, t.done_unseen && i != self.active))
            .unwrap_or((false, false))
    }

    fn show_models(&mut self) {
        let q = self.model_query.clone();
        self.tab_mut().request_models(&q);
        self.panel = Some(Panel::Models);
        if self.model_meta.is_empty() && !self.meta_loading {
            self.meta_loading = true;
            load_model_meta(self.meta_slot.clone(), false);
        }
    }

    fn show_effort(&mut self) {
        self.tab().request_state();
        self.tab_mut().pending = true;
        self.panel = Some(Panel::Effort);
    }

    fn reload_rows(&mut self) {
        let rows = scan_sessions();
        let n = rows.len();
        let dirs = rows
            .iter()
            .map(|r| r.cwd.as_str())
            .collect::<std::collections::BTreeSet<_>>()
            .len();
        self.rows = rows;
        self.panel = None;
        self.refreshing_until = Some(Instant::now() + Duration::from_millis(900));
        self.toast = Some((
            format!("Đã làm mới {n} phiên · {dirs} dự án"),
            Instant::now() + Duration::from_secs(3),
        ));
    }

    fn choose_folder(&mut self) {
        if let Some(dir) = rfd::FileDialog::new()
            .set_directory(&self.folder)
            .pick_folder()
        {
            self.new_tab_in(dir.display().to_string());
        }
    }

}

/// A chat tab with no real conversation yet: safe to reuse or drop. Notices
/// (extension messages) and unsent drafts do not make it a conversation —
/// and omp creates a session file for a fresh RPC chat, so a path does not
/// mean the tab has content.
fn untouched(t: &Tab) -> bool {
    !t.busy
        && t.draft.trim().is_empty()
        && !t.msgs.iter().any(|m| m.kind != Kind::Notice)
}

fn push_delta(tab: &mut Tab, kind: Kind, text: &str) {
    if text.is_empty() {
        return;
    }
    match tab.msgs.last_mut() {
        Some(m) if m.kind == kind => m.text.push_str(text),
        _ => tab.msgs.push(Msg::line(kind, text)),
    }
    // Follow on every delta, but only while the build says the reader is at the
    // bottom, and only if_needed: a visible block is left alone, a growing one
    // stays pinned, and a scrolled-up view is never yanked.
    tab.scroll_to = Some(tab.msgs.len() - 1);
}

fn last_tool_mut(tab: &mut Tab) -> Option<&mut Msg> {
    tab.msgs.iter_mut().rev().find(|m| m.kind == Kind::Tool)
}

/// Replace the queue from omp's `queue_update`/`get_state`. An entry that left
/// the queue was delivered (append its bubble) or withdrawn by this UI/abort
/// (drop it silently).
fn queue_leavers(old: &[String], new: &[String]) -> Vec<String> {
    old.iter().filter(|msg| !new.contains(msg)).cloned().collect()
}

fn sync_queue(tab: &mut Tab, steering: Vec<String>, follow_up: Vec<String>, live: usize) {
    let old = std::mem::take(&mut tab.queue);
    let drop_echo = std::mem::take(&mut tab.drop_queue_echo);
    for msg in queue_leavers(&old, &follow_up) {
        if tab.remove_echo.as_deref() == Some(msg.as_str()) {
            tab.remove_echo = None;
            continue;
        }
        if !drop_echo && !tab.msgs.iter().any(|m| m.kind == Kind::User && m.text == msg) {
            tab.msgs.push(Msg::line(Kind::User, msg.clone()));
            tab.scroll_to = Some(tab.msgs.len() - 1);
        }
    }
    tab.queue = follow_up;
    tab.steering = steering;
    tab.live_steered = live;
}

fn todo_phases(data: &Value) -> Vec<TodoPhase> {
    data["todoPhases"]
        .as_array()
        .map(|phases| {
            phases
                .iter()
                .map(|p| TodoPhase {
                    name: p["name"].as_str().unwrap_or_default().to_string(),
                    tasks: p["tasks"]
                        .as_array()
                        .map(|tasks| {
                            tasks
                                .iter()
                                .map(|t| TodoItem {
                                    content: t["content"].as_str().unwrap_or_default().to_string(),
                                    status: t["status"].as_str().unwrap_or("pending").to_string(),
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn queue_fields(data: &Value) -> (Vec<String>, Vec<String>, usize) {
    let list = |v: &Value| {
        v.as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    (
        list(&data["queuedMessages"]["steering"]),
        list(&data["queuedMessages"]["followUp"]),
        data["queuedMessages"]["liveSteered"].as_u64().unwrap_or(0) as usize,
    )
}


fn ingest(tab: &mut Tab, rows: &mut Vec<Sess>, line: &str) {
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return;
    };
    if v["__eof"] == true {
        tab.busy = false;
        let alive = tab.shared.alive.load(Ordering::SeqCst);
        if !alive {
            // A session whose model disappeared exits before "ready"; the
            // poll tick revives it with a known-good model. Anything else is
            // an ordinary exit.
            if !tab.ready && tab.path.is_some() && !tab.recovered {
                tab.recovered = true;
                tab.needs_recovery = true;
            } else {
                tab.msgs
                    .push(Msg::line(Kind::Notice, "omp exited — start a new chat"));
            }
        }
        return;
    }
    match v["type"].as_str().unwrap_or_default() {
        "ready" | "session_ready" => {
            tab.ready = true;
            tab.request_state();
        }
        "message_update" => {
            // Any streamed content means the run is still live; `turn_end`
            // arrives between tool steps, so it must not clear this.
            tab.busy = true;
            let ev = &v["assistantMessageEvent"];
            match ev["type"].as_str().unwrap_or_default() {
                "thinking_start" => {
                    tab.scroll_to = Some(tab.msgs.len());
                    tab.msgs.push(Msg::line(Kind::Thinking, String::new()));
                }
                "text_delta" => {
                    push_delta(tab, Kind::Assistant, ev["delta"].as_str().unwrap_or_default())
                }
                "thinking_delta" => {
                    push_delta(tab, Kind::Thinking, ev["delta"].as_str().unwrap_or_default())
                }
                "thinking_end" => {
                    // Collapse as soon as the block finishes: only a click opens it.
                    if let Some(m) = tab.msgs.iter_mut().rev().find(|m| m.kind == Kind::Thinking) {
                        m.expanded = false;
                    }
                }
                _ => {}
            }
        }
        "turn_start" | "agent_start" => {
            tab.busy = true;
        }
        "tool_execution_start" => {
            tab.busy = true;
            let name = v["toolName"].as_str().unwrap_or("tool").to_string();
            let a = &v["args"];
            let hint = ["command", "path", "pattern", "query", "description"]
                .iter()
                .find_map(|k| a[*k].as_str())
                .unwrap_or_default()
                .to_string();
            tab.scroll_to = Some(tab.msgs.len());
            let mut m = Msg::line(Kind::Tool, String::new());
            m.name = name;
            m.hint = hint;
            tab.msgs.push(m);
        }
        "tool_execution_update" => {
            if let Some(p) = v["partialResult"].as_str() {
                if let Some(m) = last_tool_mut(tab) {
                    m.detail = clip(&strip_ansi(p), 20_000);
                }
            }
        }
        "tool_execution_end" => {
            let failed = v["isError"].as_bool().unwrap_or(false);
            let result = v["result"].as_str().unwrap_or_default();
            if let Some(m) = last_tool_mut(tab) {
                m.done = true;
                m.failed = failed;
                if !result.is_empty() {
                    m.detail = clip(&strip_ansi(result), 20_000);
                }
            }
            // The todo tool has no event of its own; get_state carries the plan.
            tab.request_state();
        }
        "response" => {
            if v["command"] == "get_state" {
                tab.pending = false;
                let d = &v["data"];
                if let Some(m) = d["model"]["name"].as_str() {
                    tab.model = m.to_string();
                }
                if let Some(id) = d["model"]["id"].as_str().filter(|s| !s.is_empty()) {
                    tab.model_id = match d["model"]["provider"].as_str().filter(|s| !s.is_empty()) {
                        Some(provider) => format!("{provider}/{id}"),
                        None => id.to_string(),
                    };
                }
                if let Some(t) = d["thinkingLevel"].as_str() {
                    tab.effort = t.to_string();
                }
                if let Some(levels) = d["thinkingLevels"].as_array() {
                    tab.efforts = levels
                        .iter()
                        .filter_map(|l| l.as_str().map(str::to_string))
                        .collect();
                }
                let tokens = d["contextUsage"]["tokens"].as_i64().unwrap_or(0);
                let window = d["contextUsage"]["contextWindow"].as_i64().unwrap_or(0);
                if tokens > 0 && window > 0 {
                    tab.context = (tokens, window);
                }
                tab.todo = todo_phases(d);
                let (steering, follow_up, live) = queue_fields(d);
                sync_queue(tab, steering, follow_up, live);
                if let Some(p) = d["sessionFile"].as_str().filter(|p| !p.is_empty()) {
                    if let Some(t) = session_title(Path::new(p)).filter(|t| !t.trim().is_empty()) {
                        tab.title = t;
                    }
                    if tab.path.as_deref() != Some(p) {
                        tab.path = Some(p.to_string());
                        if tab.msgs.is_empty() {
                            tab.msgs = history_messages(Path::new(p));
                        }
                    }
                    // The file may be written after the first get_state (row
                    // missing) and the path stops being "new", so scan on the
                    // missing row rather than only on the path change — this
                    // is what surfaces background chats (and their badges).
                    if !rows.iter().any(|r| r.path == p) {
                        *rows = scan_sessions();
                    }
                }
            } else if v["command"] == "get_model_picker" {
                // Ignore a stale reply from an older query.
                if v["id"].as_str() != Some(tab.models_req.as_str()) {
                    return;
                }
                tab.models_pending = false;
                tab.models_total = v["data"]["total"].as_u64().unwrap_or(0) as usize;
                tab.models = v["data"]["rows"]
                    .as_array()
                    .map(|rows| {
                        rows.iter()
                            .map(|r| ModelRow {
                                name: r["name"].as_str().unwrap_or_default().to_string(),
                                provider: r["provider"].as_str().unwrap_or_default().to_string(),
                                id: r["id"].as_str().unwrap_or_default().to_string(),
                                current: r["current"].as_bool().unwrap_or(false),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
            }
        }
        // `prompt_result` is the terminal outcome of an accepted prompt.
        // `turn_end` fires between agent steps (after each assistant message),
        // so treating it as completion marked chats done while they were still
        // thinking or running tools.
        "prompt_result" => {
            let status = v["status"].as_str().unwrap_or("completed");
            let was_busy = tab.busy;
            tab.busy = false;
            tab.grace = 40;
            for m in tab.msgs.iter_mut().filter(|m| m.kind == Kind::Thinking) {
                m.expanded = false;
            }
            if tab.path.is_some() {
                tab.done_unseen = true;
            }
            if status == "completed" && was_busy {
                notify_done(&tab.title);
            }
            tab.request_state();
        }
        "turn_end" => {
            // Not the end of the run: tools, continuations or a queued prompt
            // may still follow. Only keep late deltas draining.
            tab.grace = 40;
        }
        // omp reports failures (bad model, prompt rejected) on stdout only;
        // without this arm they vanish silently.
        "error" => {
            let t = v["error"]
                .as_str()
                .or(v["message"].as_str())
                .unwrap_or("omp error");
            tab.busy = false;
            tab.grace = 40;
            tab.pending = false;
            tab.msgs.push(Msg::line(Kind::Notice, strip_ansi(t)));
        }
        "extension_ui_request" if v["method"].as_str() == Some("notify") => {
            if let Some(m) = v["message"].as_str() {
                tab.msgs.push(Msg::line(Kind::Notice, strip_ansi(m)));
            }
        }
        "available_commands_update" => {
            tab.commands = v["commands"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|c| {
                            c["name"]
                                .as_str()
                                .map(|n| (n.to_string(), c["description"].as_str().unwrap_or_default().to_string()))
                        })
                        .collect()
                })
                .unwrap_or_default();
        }
        "queue_update" => {
            // queue_update carries the lists at the top level; get_state nests
            // them under `queuedMessages`.
            let list = |key: &str| {
                v[key]
                    .as_array()
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                    .unwrap_or_default()
            };
            sync_queue(
                tab,
                list("steering"),
                list("followUp"),
                v["liveSteered"].as_u64().unwrap_or(0) as usize,
            );
        }
        _ => {}
    }
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push('…');
    out
}

/// macOS banner plus a short chime. The sound is played by `afplay` so it is
/// audible even when Notification Center banners are off.
fn notify_done(title: &str) {
    let title = title.replace('\\', "\\\\").replace('"', "\\\"");
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("/usr/bin/afplay")
                .arg("/System/Library/Sounds/Glass.aiff")
                .spawn();
            let script = format!(
                r#"display notification "Đã trả lời xong" with title "omp" subtitle "{title}""#
            );
            let _ = Command::new("/usr/bin/osascript")
                .arg("-e")
                .arg(script)
                .status();
        }
        #[cfg(target_os = "linux")]
        {
            let _ = Command::new("notify-send")
                .args(["omp", &format!("{title}: đã trả lời xong")])
                .status();
            let _ = Command::new("paplay")
                .arg("/usr/share/sounds/freedesktop/stereo/complete.oga")
                .status();
        }
        #[cfg(target_os = "windows")]
        {
            let _ = &title;
            let _ = Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-Command",
                    "[System.Media.SystemSounds]::Asterisk.Play()",
                ])
                .status();
        }
    });
}

/// Drop terminal control sequences (colour, cursor moves, OSC titles) so tool
/// output and notices read as plain text instead of raw escape codes.
fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\u{1b}' => match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    // CSI: parameters/intermediates then one final byte.
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    // OSC ends at BEL or ESC \.
                    while let Some(c) = chars.next() {
                        if c == '\u{7}' {
                            break;
                        }
                        if c == '\u{1b}' {
                            chars.next();
                            break;
                        }
                    }
                }
                _ => {
                    chars.next();
                }
            },
            '\r' => {}
            _ => out.push(ch),
        }
    }
    out
}

// ── actions ────────────────────────────────────────────────────────────

#[fission_action]
struct Tick;

#[fission_action]
struct Send;

#[fission_action]
struct Abort;

#[fission_action]
struct NewChat;

#[fission_action]
struct Refresh;

#[fission_action]
struct RefreshModels;

#[fission_action]
struct ShowUpdate;

#[fission_action]
struct RunUpdate;

#[fission_action]
struct PickFolder;

#[fission_action]
struct Toggle(pub String);

#[fission_action]
struct Open(pub String);

#[fission_action]
struct CloseTab;

#[fission_action]
struct StopTurn(pub String);

#[fission_action]
struct StartRename(pub String);

#[fission_action]
struct SaveRename;

#[fission_action]
struct CancelRename;

#[fission_action]
struct Trash(pub String);

#[fission_action]
struct OpenModels;

#[fission_action]
struct OpenEffort;

#[fission_action]
struct PickModel(pub String, pub String);

#[fission_action]
struct PickEffort(pub String);

#[fission_action]
struct ClosePanel;

#[fission_action]
struct OpenMore;

#[fission_action]
struct OpenSettings;

#[fission_action]
struct ScaleDelta(pub i16);

#[fission_action]
struct WidthDelta(pub i16);

#[fission_action]
struct ToggleArchive(pub String);

#[fission_action]
struct SessionMenu(pub String);

#[fission_action]
struct ToggleRail;

#[fission_action]
struct ResizeRail;

#[fission_action]
struct ResizeActivity;

#[fission_action]
struct UseStarter(pub String);

#[fission_action]
struct ComposerChanged;

#[fission_action]
struct JumpLatest;

#[fission_action]
struct ToggleTool(pub usize);

#[fission_action]
struct ToggleActivity(pub usize);

#[fission_action]
struct CopyText(pub String);

#[fission_action]
struct RemoveQueued(pub String);

#[fission_action]
struct Slash;

#[fission_action]
struct PickCommand(pub String);

fn poll(state: &mut AppState, _: Tick, cx: &mut ReducerContext<AppState>) {
    // Time-based toast/spinner expiry (tick rate changes with activity).
    let now = Instant::now();
    if state.toast.as_ref().map(|(_, until)| *until <= now).unwrap_or(false) {
        state.toast = None;
    }
    if state.refreshing_until.map(|t| t <= now).unwrap_or(false) {
        state.refreshing_until = None;
    }
    let landed_version = state.update_slot.lock().unwrap().take();
    if let Some(remote) = landed_version {
        let local = installed_custom_version();
        state.update_latest = version_newer(&remote, &local).then_some(remote);
    }
    state.ensure_update_check();
    let update_done = state.update_result.lock().unwrap().take();
    if let Some(ok) = update_done {
        state.update_busy = false;
        if ok {
            state.toast = Some((
                "Đã cập nhật — đang khởi động lại".into(),
                Instant::now() + Duration::from_secs(3),
            ));
            relaunch_self();
        } else {
            state.toast = Some((
                "Cập nhật thất bại — chạy `omp-custom-update` trong Terminal".into(),
                Instant::now() + Duration::from_secs(8),
            ));
        }
    }
    let landed_meta = state.meta_slot.lock().unwrap().take();
    if let Some(map) = landed_meta {
        let n = map.len();
        state.model_meta = map;
        state.meta_loading = false;
        if state.models_refreshing {
            state.models_refreshing = false;
            state.toast = Some((
                format!("Đã làm mới {n} model"),
                Instant::now() + Duration::from_secs(3),
            ));
            if state.panel == Some(Panel::Models) {
                let q = state.model_query.clone();
                state.tab_mut().request_models(&q);
            }
        }
    }
    // A stray "New chat" tab keeps a full omp runtime alive. Reap untouched
    // background tabs (extension notices and drafts included in the check).
    let mut i = 0;
    while i < state.tabs.len() {
        if i != state.active && untouched(&state.tabs[i]) {
            state.tabs[i].shared.kill();
            state.tabs.remove(i);
            if i < state.active {
                state.active -= 1;
            }
        } else {
            i += 1;
        }
    }
    // Live model search: the text field mutates `model_query`; the tick sends
    // it to the agent (server-side, fuzzy) once the query settles.
    if state.panel == Some(Panel::Models) {
        let q = state.model_query.clone();
        if state.tab().models_query_sent != q {
            state.tab_mut().request_models(&q);
        }
    }
    // Sessions created or renamed outside this app (terminal omp, another
    // window) appear on their own: a slow idle rescan, never while streaming.
    if state.tabs.iter().any(|t| t.busy || t.pending) {
        state.scan_cd = 30;
    } else {
        state.scan_cd = state.scan_cd.saturating_sub(1);
        if state.scan_cd == 0 {
            state.scan_cd = 30;
            state.rows = scan_sessions();
        }
    }
    for i in 0..state.tabs.len() {
        let lines = state.tabs[i].shared.drain();
        if lines.is_empty() {
            continue;
        }
        let tab = &mut state.tabs[i];
        for line in lines {
            ingest(tab, &mut state.rows, &line);
        }
    }
    for tab in state.tabs.iter_mut() {
        tab.grace = tab.grace.saturating_sub(1);
    }
    if let Some(m) = state.tabs.iter().map(|t| t.model.clone()).find(|m| !m.is_empty()) {
        if state.settings.last_model != m {
            state.settings.last_model = m;
            state.dirty = true;
        }
    }
    if let Some(id) = state.tabs.iter().map(|t| t.model_id.clone()).find(|m| !m.is_empty()) {
        if state.settings.last_model_id != id {
            state.settings.last_model_id = id;
            state.dirty = true;
        }
    }
    // A chat saved with a model that no longer exists exits before "ready"
    // (omp refuses to restore it in rpc mode). Revive it once with the last
    // model we know works so the transcript and the model picker stay usable.
    if state.tabs.iter().any(|t| t.needs_recovery) {
        let fallback = if !state.settings.last_model_id.is_empty() {
            state.settings.last_model_id.clone()
        } else {
            state.settings.last_model.clone()
        };
        if !fallback.is_empty() {
            for i in 0..state.tabs.len() {
                if !state.tabs[i].needs_recovery {
                    continue;
                }
                let t = &mut state.tabs[i];
                t.needs_recovery = false;
                let (cwd, path) = (t.cwd.clone(), t.path.clone().unwrap_or_default());
                t.shared.kill();
                t.shared = spawn_omp(&cwd, Some(&path), Some(&fallback));
                t.ready = false;
                t.busy = false;
                t.pending = true;
                t.msgs.push(Msg::line(
                    Kind::Notice,
                    format!("Model của phiên này không còn tồn tại — tạm dùng {fallback}. Đổi model trong Model."),
                ));
                t.request_state();
            }
        } else {
            for t in state.tabs.iter_mut() {
                if t.needs_recovery {
                    t.needs_recovery = false;
                    t.msgs.push(Msg::line(
                        Kind::Notice,
                        "Model của phiên này không còn tồn tại — mở Model để chọn model khác."
                            .to_string(),
                    ));
                }
            }
        }
    }
    // Debounced settings persistence (drafts change with every keystroke):
    // save on the first dirty tick, then wait ten ticks for the edits to settle.
    if state.dirty {
        if state.save_cd == 0 {
            state.save_settings();
            state.save_cd = 10;
        } else {
            state.save_cd -= 1;
        }
    } else {
        state.save_cd = 0;
    }
    // A new block must not yank the view down while the reader has taken over.
    let jump = state
        .tabs
        .get(state.active)
        .filter(|_| state.follow.load(Ordering::Relaxed))
        .and_then(|t| t.scroll_to);
    if let Some(t) = state.tabs.get_mut(state.active) {
        t.scroll_to = None;
    }
    if jump.is_some() {
        cx.effects.scroll_into_view(ScrollIntoViewRequest {
            container: Some(WidgetId::explicit("omp.transcript")),
            target: WidgetId::explicit("omp.transcript.end"),
            axis: ScrollAxis::Vertical,
            alignment: ScrollAlignment::End,
            padding: [0.0; 4],
            behavior: ScrollBehavior::Instant,
            if_needed: true,
        });
    }
}

fn dispatch_prompt(state: &mut AppState) {
    let text = state.composer.trim().to_string();
    if text.is_empty() {
        return;
    }
    if let Some(p) = state.tab().path.clone() {
        // Sending into an archived chat restores it to the active list.
        state.unarchive(&p);
    }
    state.follow.store(true, Ordering::Relaxed);
    state.last_off.store(0, Ordering::Relaxed);
    let tab = state.tab_mut();
    if !tab.shared.alive.load(Ordering::SeqCst) {
        return;
    }
    if tab.busy {
        // omp queues follow-ups itself; the queue_update event renders a chip.
        tab.shared.rpc(json!({
            "type": "prompt",
            "message": text,
            "streamingBehavior": "followUp",
        }));
    } else {
        tab.shared.rpc(json!({"type": "prompt", "message": text}));
        tab.scroll_to = Some(tab.msgs.len());
        tab.msgs.push(Msg::line(Kind::User, text));
        tab.busy = true;
    }
    tab.done_unseen = false;
    tab.draft.clear();
    if let Some(p) = tab.path.clone() {
        if state.settings.drafts.remove(&p).is_some() {
            state.dirty = true;
        }
    }
    state.composer.clear();
    state.panel = None;
}

fn send_prompt(state: &mut AppState, _: Send, _: &mut ReducerContext<AppState>) {
    dispatch_prompt(state);
}

fn composer_changed(
    state: &mut AppState,
    _: ComposerChanged,
    ctx: &mut ReducerContext<AppState>,
) {
    let Some(change) = ctx.input.text_change() else {
        return;
    };
    let mut text = change.new_text.clone();
    let enter = std::mem::take(&mut state.enter);
    let caret = change.new_caret.min(text.len());
    // Require the newline the key actually inserted, so an Enter press that
    // never reached this field cannot turn a later keystroke into a send.
    if enter == 1 && caret > 0 && text.as_bytes()[caret - 1] == b'\n' {
        text.remove(caret - 1);
        // With the palette open, Enter completes the top match instead of
        // sending a half-typed command.
        if let Some(Panel::Commands(q)) = state.panel.clone() {
            let hit = state
                .tab()
                .commands
                .iter()
                .find(|(n, _)| n.to_lowercase().starts_with(&q))
                .map(|(n, _)| n.clone());
            if let Some(name) = hit {
                state.composer = format!("/{name} ");
                state.panel = None;
                return;
            }
        }
        state.composer = text.trim_end().to_string();
        dispatch_prompt(state);
    } else if text.ends_with('\n') && enter != 2 {
        // A pasted trailing newline still sends.
        while text.ends_with('\n') {
            text.pop();
        }
        state.composer = text;
        dispatch_prompt(state);
    } else {
        state.composer = text.clone();
        // Keep the tab's draft current with every keystroke: quitting without
        // switching tabs must not lose what was typed.
        let changed = {
            let tab = state.tab_mut();
            if tab.draft != text {
                tab.draft = text.clone();
                tab.path.clone()
            } else {
                None
            }
        };
        if let Some(p) = changed {
            if text.is_empty() {
                state.settings.drafts.remove(&p);
            } else {
                state.settings.drafts.insert(p, text.clone());
            }
            state.dirty = true;
        }
        // A lone "/word" is a command invocation in the making: keep the
        // palette in sync while it is typed, drop it as soon as real prose
        // (a space, newline or argument) follows.
        if matches!(state.panel, Some(Panel::Commands(_))) || matches!(state.panel, None) {
            state.panel = match text.strip_prefix('/') {
                Some(rest) if !rest.is_empty() && !rest.contains(' ') && !rest.contains('\n') => {
                    Some(Panel::Commands(rest.to_lowercase()))
                }
                Some("") => Some(Panel::Commands(String::new())),
                _ => None,
            };
        }
    }
}

fn pick_command(state: &mut AppState, action: PickCommand, _: &mut ReducerContext<AppState>) {
    state.composer = format!("/{} ", action.0);
    state.panel = None;
}

fn abort_turn(state: &mut AppState, _: Abort, _: &mut ReducerContext<AppState>) {
    let tab = state.tab_mut();
    tab.shared.rpc(json!({"type": "abort"}));
    tab.busy = false;
    tab.drop_queue_echo = true;
    // Menu actions close their popup.
    state.panel = None;
    state.anchor = None;
}

fn new_chat(state: &mut AppState, _: NewChat, _: &mut ReducerContext<AppState>) {
    state.new_tab();
}

fn refresh(state: &mut AppState, _: Refresh, _: &mut ReducerContext<AppState>) {
    state.reload_rows();
    state.panel = None;
    state.anchor = None;
}

fn pick_folder(state: &mut AppState, _: PickFolder, _: &mut ReducerContext<AppState>) {
    state.choose_folder();
}

fn toggle(state: &mut AppState, action: Toggle, _: &mut ReducerContext<AppState>) {
    if let Some(i) = state.collapsed.iter().position(|c| c == &action.0) {
        state.collapsed.remove(i);
    } else {
        state.collapsed.push(action.0);
    }
}

fn open_session(state: &mut AppState, action: Open, _: &mut ReducerContext<AppState>) {
    state.follow.store(true, Ordering::Relaxed);
    state.last_off.store(0, Ordering::Relaxed);
    let path = action.0;
    if let Some(i) = state.tabs.iter().position(|t| t.path.as_deref() == Some(path.as_str())) {
        state.stash_composer();
        state.active = i;
        state.tabs[i].done_unseen = false;
        state.restore_composer();
        return;
    }
    let thread = session_thread(Path::new(&path));
    // A continuation fork is the same conversation: focus the open tab rather
    // than resuming again (each resume would fork another copy).
    if let Some(i) = state.tabs.iter().position(|t| {
        t.path
            .as_deref()
            .map(|p| !thread.is_empty() && session_thread(Path::new(p)) == thread)
            .unwrap_or(false)
    }) {
        state.stash_composer();
        state.active = i;
        state.tabs[i].done_unseen = false;
        state.restore_composer();
        return;
    }
    // Resuming a session another live omp process owns makes omp fork a
    // continuation file. Check the lease live and refuse instead of silently
    // duplicating the chat.
    let sid = session_id(Path::new(&path));
    if !sid.is_empty() && !held_ids(std::slice::from_ref(&sid)).is_empty() {
        let title = state
            .rows
            .iter()
            .find(|r| r.path == path)
            .map(|r| r.title.clone())
            .unwrap_or_else(|| display_title(Path::new(&path)));
        state.tab_mut().msgs.push(Msg::line(
            Kind::Notice,
            format!("“{title}” đang mở trong một omp khác. Đóng nó ở đó rồi mở lại để tránh tạo bản sao."),
        ));
        state.panel = None;
        return;
    }
    // Reuse an untouched tab instead of leaving an empty one behind.
    let reuse = state.tabs.iter().position(untouched);
    state.stash_composer();
    // Opening an archived chat restores it, same as sending into it.
    state.unarchive(&path);
    let draft = state.settings.drafts.get(&path).cloned().unwrap_or_default();
    let tab = Tab::resumed(&path, draft);
    // The next new chat starts where this one lives.
    state.folder = tab.cwd.clone();
    if state.settings.last_folder != tab.cwd {
        state.settings.last_folder = tab.cwd.clone();
        state.dirty = true;
    }
    match reuse {
        Some(i) => {
            state.tabs[i].shared.kill();
            state.tabs[i] = tab;
            state.active = i;
        }
        None => {
            state.tabs.push(tab);
            state.active = state.tabs.len() - 1;
        }
    }
    state.settings.drafts.remove(&path);
    state.restore_composer();
}

fn close_tab(state: &mut AppState, _: CloseTab, _: &mut ReducerContext<AppState>) {
    state.close_active();
}

/// Stop a chat from the rail without visiting it — the background turn dies
/// and its spinner badge clears with the busy flag.
fn stop_turn(state: &mut AppState, action: StopTurn, _: &mut ReducerContext<AppState>) {
    if let Some(t) = state.tabs.iter_mut().find(|t| t.path.as_deref() == Some(action.0.as_str())) {
        t.shared.rpc(json!({"type": "abort"}));
        t.busy = false;
        t.done_unseen = false;
        t.drop_queue_echo = true;
    }
    state.panel = None;
    state.anchor = None;
}


fn start_rename(state: &mut AppState, action: StartRename, _: &mut ReducerContext<AppState>) {
    state.rename_old = session_title(Path::new(&action.0))
        .unwrap_or_else(|| display_title(Path::new(&action.0)));
    state.rename_text = state.rename_old.clone();
    state.renaming = Some(action.0);
    state.panel = None;
    state.anchor = None;
}

fn save_rename(state: &mut AppState, _: SaveRename, _: &mut ReducerContext<AppState>) {
    let Some(path) = state.renaming.take() else {
        return;
    };
    let title = state.rename_text.trim().to_string();
    if title.is_empty() {
        return;
    }
    let _ = rename_session(Path::new(&path), &title);
    if let Some(tab) = state.tabs.iter_mut().find(|t| t.path.as_deref() == Some(path.as_str())) {
        tab.title = title.clone();
    }
    for row in state.rows.iter_mut().filter(|r| r.path == path) {
        row.title = title.clone();
    }
}

fn cancel_rename(state: &mut AppState, _: CancelRename, _: &mut ReducerContext<AppState>) {
    state.renaming = None;
}

fn trash(state: &mut AppState, action: Trash, _: &mut ReducerContext<AppState>) {
    let path = action.0;
    let _ = trash_session(Path::new(&path));
    if let Some(i) = state.tabs.iter().position(|t| t.path.as_deref() == Some(path.as_str())) {
        if state.tabs.len() > 1 {
            state.tabs[i].shared.kill();
            state.tabs.remove(i);
            state.active = state.active.min(state.tabs.len() - 1);
        } else {
            let folder = state.folder.clone();
            let model = state.tabs[0].model_id.clone();
            state.tabs[0].shared.kill();
            state.tabs[0] =
                Tab::fresh_with(&folder, Some(model.as_str()).filter(|m| !m.is_empty()));
        }
    }
    state.rows.retain(|r| r.path != path);
    state.settings.drafts.remove(&path);
    state.unarchive(&path);
    state.panel = None;
    state.anchor = None;
}

fn open_models(state: &mut AppState, _: OpenModels, ctx: &mut ReducerContext<AppState>) {
    state.anchor = pointer_anchor(ctx);
    state.model_query.clear();
    state.show_models();
}

fn show_update(state: &mut AppState, _: ShowUpdate, _: &mut ReducerContext<AppState>) {
    state.panel = Some(Panel::Update);
}

fn run_update(state: &mut AppState, _: RunUpdate, _: &mut ReducerContext<AppState>) {
    if state.update_busy {
        return;
    }
    state.update_busy = true;
    state.toast = Some((
        "Đang cập nhật omp-custom…".into(),
        Instant::now() + Duration::from_secs(30),
    ));
    let slot = state.update_result.clone();
    std::thread::spawn(move || {
        let ok = run_custom_update();
        *slot.lock().unwrap() = Some(ok);
    });
}

fn refresh_models(state: &mut AppState, _: RefreshModels, _: &mut ReducerContext<AppState>) {
    if state.meta_loading {
        return;
    }
    state.meta_loading = true;
    state.models_refreshing = true;
    state.toast = Some((
        "Đang làm mới danh sách model…".into(),
        Instant::now() + Duration::from_secs(6),
    ));
    load_model_meta(state.meta_slot.clone(), true);
}

fn open_effort(state: &mut AppState, _: OpenEffort, ctx: &mut ReducerContext<AppState>) {
    state.anchor = pointer_anchor(ctx);
    state.show_effort();
}

fn pick_model(state: &mut AppState, action: PickModel, _: &mut ReducerContext<AppState>) {
    let tab = state.tab_mut();
    let name = tab
        .models
        .iter()
        .find(|m| m.provider == action.0 && m.id == action.1)
        .map(|m| m.name.clone())
        .unwrap_or_default();
    tab.shared.rpc(
        json!({"type": "set_model", "provider": action.0, "modelId": action.1}),
    );
    tab.pending = true;
    tab.models_pending = true;
    tab.request_state();
    state.panel = None;
    if !name.is_empty() {
        state.toast = Some((
            format!("Đang dùng {name}"),
            Instant::now() + Duration::from_secs(3),
        ));
    }
}

fn pick_effort(state: &mut AppState, action: PickEffort, _: &mut ReducerContext<AppState>) {
    let tab = state.tab_mut();
    tab.shared
        .rpc(json!({"type": "set_thinking_level", "level": action.0}));
    tab.pending = true;
    tab.request_state();
    state.panel = None;
}

fn close_panel(state: &mut AppState, _: ClosePanel, _: &mut ReducerContext<AppState>) {
    state.panel = None;
    state.anchor = None;
    state.renaming = None;
}

fn open_more(state: &mut AppState, _: OpenMore, ctx: &mut ReducerContext<AppState>) {
    state.anchor = pointer_anchor(ctx);
    state.panel = Some(Panel::More);
}

fn open_settings(state: &mut AppState, _: OpenSettings, ctx: &mut ReducerContext<AppState>) {
    state.anchor = pointer_anchor(ctx);
    state.panel = Some(Panel::Settings);
}

fn scale_delta(state: &mut AppState, action: ScaleDelta, _: &mut ReducerContext<AppState>) {
    let v = state.settings.font_scale + action.0 as f32 / 100.0;
    state.settings.font_scale = v.clamp(0.7, 1.6);
    state.dirty = true;
}

fn width_delta(state: &mut AppState, action: WidthDelta, _: &mut ReducerContext<AppState>) {
    let v = state.settings.transcript_width + action.0 as f32;
    state.settings.transcript_width = v.clamp(600.0, 1400.0);
    state.dirty = true;
}

fn toggle_archive(state: &mut AppState, action: ToggleArchive, _: &mut ReducerContext<AppState>) {
    let path = action.0;
    state.panel = None;
    state.anchor = None;
    if let Some(i) = state.settings.archived.iter().position(|p| p == &path) {
        state.settings.archived.remove(i);
    } else {
        state.settings.archived.push(path.clone());
        // A parked chat holds no live tab; its process would just linger.
        if let Some(i) = state
            .tabs
            .iter()
            .position(|t| t.path.as_deref() == Some(path.as_str()))
        {
            state.tabs[i].shared.kill();
            state.tabs.remove(i);
            state.active = state.active.min(state.tabs.len() - 1);
            // The archived tab's draft went with it; show the new active chat's.
            state.composer = state.tabs[state.active].draft.clone();
        }
        state.panel = None;
        state.anchor = None;
    }
    state.dirty = true;
}

fn session_menu(state: &mut AppState, action: SessionMenu, ctx: &mut ReducerContext<AppState>) {
    state.anchor = pointer_anchor(ctx);
    state.panel = Some(Panel::SessionMenu(action.0));
}

/// Viewport point of the pointer that triggered the current input, if any.
fn pointer_anchor(ctx: &mut ReducerContext<AppState>) -> Option<(f32, f32)> {
    ctx.input.as_pointer().map(|(x, y, _, _)| (x, y))
}

fn slash(state: &mut AppState, _: Slash, _: &mut ReducerContext<AppState>) {
    open_palette(state);
}

/// Programmatic '/' insertion never fires the input's on_input, so the
/// palette open lives here as well as in composer_changed.
fn open_palette(state: &mut AppState) {
    if state.composer.is_empty() {
        state.composer.push('/');
    }
    let q = state.composer.strip_prefix('/').unwrap_or_default().to_lowercase();
    state.panel = Some(Panel::Commands(q));
}

fn jump_latest(state: &mut AppState, _: JumpLatest, cx: &mut ReducerContext<AppState>) {
    state.follow.store(true, Ordering::Relaxed);
    state.last_off.store(0, Ordering::Relaxed);
    let tab = state.tab();
    if tab.msgs.is_empty() {
        return;
    }
    cx.effects.scroll_into_view(ScrollIntoViewRequest {
        container: Some(WidgetId::explicit("omp.transcript")),
        target: WidgetId::explicit("omp.transcript.end"),
        axis: ScrollAxis::Vertical,
        alignment: ScrollAlignment::End,
        padding: [0.0; 4],
        behavior: ScrollBehavior::Instant,
        if_needed: false,
    });
}

fn copy_text(_state: &mut AppState, action: CopyText, ctx: &mut ReducerContext<AppState>) {
    ctx.effects
        .clipboard()
        .write_text(ClipboardWriteTextRequest { text: action.0 });
}

fn remove_queued(state: &mut AppState, action: RemoveQueued, _: &mut ReducerContext<AppState>) {
    let tab = state.tab_mut();
    tab.remove_echo = Some(action.0.clone());
    tab.shared.rpc(json!({
        "type": "remove_queued_message",
        "message": action.0,
        "queue": "followUp",
    }));
}

fn toggle_tool(state: &mut AppState, action: ToggleTool, ctx: &mut ReducerContext<AppState>) {
    let mut opened_thinking = false;
    if let Some(m) = state.tab_mut().msgs.get_mut(action.0) {
        m.expanded = !m.expanded;
        opened_thinking = m.expanded && m.kind == Kind::Thinking;
    }
    if opened_thinking {
        // Newest reasoning sits at the bottom of the capped pane.
        ctx.effects.scroll_into_view(ScrollIntoViewRequest {
            container: Some(WidgetId::explicit(&format!("omp.think.{}", action.0))),
            target: WidgetId::explicit(&format!("omp.think.end.{}", action.0)),
            axis: ScrollAxis::Vertical,
            alignment: ScrollAlignment::End,
            padding: [0.0; 4],
            behavior: ScrollBehavior::Instant,
            if_needed: false,
        });
    }
}

fn toggle_activity(state: &mut AppState, action: ToggleActivity, _: &mut ReducerContext<AppState>) {
    if let Some(m) = state.tab_mut().msgs.get_mut(action.0) {
        m.group_open = !m.group_open;
    }
}

fn toggle_rail(state: &mut AppState, _: ToggleRail, _: &mut ReducerContext<AppState>) {
    state.show_rail = !state.show_rail;
    state.panel = None;
}

const MIN_CHAT_WIDTH: f32 = 460.0;
const HANDLE_WIDTH: f32 = 12.0;

fn resize_rail(state: &mut AppState, _: ResizeRail, ctx: &mut ReducerContext<AppState>) {
    let Some((x, _, _, _)) = ctx.input.as_pointer() else { return };
    let vw = f32::from_bits(state.viewport_w.load(Ordering::Relaxed));
    let activity = state.settings.activity_width.clamp(200.0, 360.0);
    let max = (vw - activity - MIN_CHAT_WIDTH - HANDLE_WIDTH).clamp(200.0, 420.0);
    state.settings.rail_width = x.clamp(200.0, max);
    state.dirty = true;
}

fn resize_activity(state: &mut AppState, _: ResizeActivity, ctx: &mut ReducerContext<AppState>) {
    let Some((x, _, _, _)) = ctx.input.as_pointer() else { return };
    let vw = f32::from_bits(state.viewport_w.load(Ordering::Relaxed));
    let rail = state.settings.rail_width.clamp(200.0, 420.0);
    let max = (vw - rail - MIN_CHAT_WIDTH - HANDLE_WIDTH).clamp(200.0, 380.0);
    state.settings.activity_width = (vw - x).clamp(200.0, max);
    state.dirty = true;
}

fn use_starter(state: &mut AppState, action: UseStarter, _: &mut ReducerContext<AppState>) {
    state.composer = action.0;
}

fn tilde(path: &str) -> String {
    let h = home().display().to_string();
    if path == h {
        "~".into()
    } else if let Some(rest) = path.strip_prefix(&format!("{h}/")) {
        format!("~/{rest}")
    } else {
        path.to_string()
    }
}

fn basename(path: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| tilde(path))
}


fn main() -> anyhow::Result<()> {
    ui::run()
}

/// ⌘ shortcuts and Escape, mirroring the web UI's key map.
fn shortcuts(state: &mut AppState, code: &fission::KeyCode, mods: u8) -> bool {
    use fission::KeyCode;
    const CMD: u8 = 8;
    const MOD_SHIFT: u8 = 1;
    if mods & CMD == 0 {
        // The app handler runs before the text field, so record the modifier
        // here and let the resulting text change decide.
        state.enter = match *code {
            KeyCode::Enter if mods & MOD_SHIFT != 0 => 2,
            KeyCode::Enter => 1,
            _ => 0,
        };
        if *code == KeyCode::Escape {
            state.panel = None;
            state.anchor = None;
            state.renaming = None;
            return true;
        }
        return false;
    }
    match *code {
        KeyCode::Char('t') => state.new_tab(),
        KeyCode::Char('w') => state.close_active(),
        KeyCode::Char('k') => state.show_models(),
        KeyCode::Char('r') => state.reload_rows(),
        KeyCode::Char('o') => state.choose_folder(),
        KeyCode::Char(',') => {
            state.panel = Some(Panel::Settings);
            state.anchor = None;
        }
        KeyCode::Char('/') => open_palette(state),
        _ => return false,
    }
    true
}

#[cfg(test)]
mod tests {
    use super::{history_messages, queue_leavers, strip_ansi, todo_phases, Kind};
    use std::io::Write;

    #[test]
    fn ansi_colour_codes_are_dropped_not_printed() {
        assert_eq!(strip_ansi("\x1b[38;2;110;118;129mFULL\x1b[39m ⚡"), "FULL ⚡");
        assert_eq!(strip_ansi("a\r\nb"), "a\nb");
        assert_eq!(strip_ansi("\x1b]0;title\x07ok"), "ok");
        assert_eq!(strip_ansi("ắ ộ ữ → ✓ 🐴"), "ắ ộ ữ → ✓ 🐴");
    }

    #[test]
    fn queue_delivery_only_reports_entries_that_left() {
        let old = vec!["a".to_string(), "b".to_string(), "c".to_string()];
        let new = vec!["b".to_string(), "d".to_string()];
        assert_eq!(queue_leavers(&old, &new), vec!["a".to_string(), "c".to_string()]);
        assert!(queue_leavers(&old, &old).is_empty());
    }

    #[test]
    fn todo_phases_read_names_and_statuses() {
        let v: super::Value = serde_json::from_str(
            r#"{"todoPhases":[{"name":"Phase","tasks":[
                {"content":"one","status":"completed"},
                {"content":"two","status":"in_progress"}]}]}"#,
        )
        .unwrap();
        let phases = todo_phases(&v);
        assert_eq!(phases.len(), 1);
        assert_eq!(phases[0].name, "Phase");
        assert_eq!(phases[0].tasks[1].content, "two");
        assert_eq!(phases[0].tasks[1].status, "in_progress");
    }

    #[test]
    fn reopened_chat_keeps_thinking_and_tool_cards() {
        let path = std::env::temp_dir().join(format!("omp-fission-history-{}.jsonl", std::process::id()));
        let mut f = std::fs::File::create(&path).unwrap();
        let lines = [
            r#"{"type":"session","id":"s1","cwd":"/tmp"}"#,
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"pondering"},{"type":"toolCall","id":"c1","name":"bash","arguments":{"command":"ls -la"}}]}}"#,
            r#"{"type":"message","message":{"role":"toolResult","toolCallId":"c1","toolName":"bash","isError":false,"content":[{"type":"text","text":"total 0"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}"#,
        ];
        for l in lines {
            writeln!(f, "{l}").unwrap();
        }
        drop(f);
        let msgs = history_messages(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(
            msgs.iter().map(|m| m.kind).collect::<Vec<_>>(),
            vec![Kind::User, Kind::Thinking, Kind::Tool, Kind::Assistant]
        );
        assert_eq!(msgs[1].text, "pondering");
        assert_eq!(msgs[2].name, "bash");
        assert_eq!(msgs[2].hint, "ls -la");
        assert!(msgs[2].done && !msgs[2].failed);
        assert_eq!(msgs[2].detail, "total 0");
        assert!(!msgs[1].expanded, "thinking must reopen collapsed");
        assert_eq!(msgs[3].text, "done");
    }
}
