(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const T = (key, vars) => window.I18N ? window.I18N.t(key, vars) : key;
  const pathKey = (p) => window.Format ? window.Format.pathKey(p) : String(p || '');
  const samePath = (a, b) => window.Format ? window.Format.samePath(a, b) : pathKey(a) === pathKey(b);
  const chatId = (p) => window.Format ? window.Format.chatId(p) : pathKey(p);
  function ageText(ms) {
    const s = window.Format ? window.Format.relativeAge(ms) : '';
    return s === 'now' ? T('now') : s;
  }

  // Default titles come from omp and must follow the UI language; real titles are user content.
  function titleText(title, path) {
    if (!title) return path ? T('Untitled') : T('New chat');
    if (title === 'New chat') return T('New chat');
    if (title === 'Untitled') return T('Untitled');
    return title;
  }

  // One-line tail of the live reasoning, so the status shows what omp is on.
  function latestLine(text) {
    const line = String(text || '').split('\n').map((s) => s.trim()).filter(Boolean).pop() || '';
    return line.length > 110 ? `…${line.slice(-110)}` : line;
  }

  // Shell-like split for the session-options field; quotes group a value.
  function parseArgs(text) {
    const out = [];
    let cur = '', quote = '';
    for (const ch of String(text || '')) {
      if (quote) {
        if (ch === quote) quote = '';
        else cur += ch;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (/\s/.test(ch)) { if (cur) { out.push(cur); cur = ''; } }
      else cur += ch;
    }
    if (cur) out.push(cur);
    return out;
  }

  function sessionFlags() {
    const flags = parseArgs(S.prefs.extraFlags);
    if (S.prefs.approvalMode) flags.push('--approval-mode', S.prefs.approvalMode);
    return flags;
  }

  const app = $('app');
  const transcript = $('transcript');
  const transcriptWrap = $('transcriptWrap');
  const emptyRoot = $('empty');
  const input = $('input');
  const token = new URLSearchParams(location.search).get('token') || '';
  const WS_PROTO = location.protocol === 'https:' ? 'wss' : 'ws';

  const ICONS = {
    hex: '<path d="M12 2.6 20.5 7.3v9.4L12 21.4 3.5 16.7V7.3Z"/><path d="M12 7.2v9.2M4 7.5l8 4.6 8-4.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    'arrow-left': '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    'panel-left': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    'panel-right': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h7.5A1.5 1.5 0 0 1 19.5 9.5v8A1.5 1.5 0 0 1 18 19H4.5A1.5 1.5 0 0 1 3 17.5Z"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'chevron-right': '<path d="m9 6 6 6-6 6"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    quote: '<path d="M7 7h4v4a4 4 0 0 1-4 4"/><path d="M15 7h4v4a4 4 0 0 1-4 4"/>',
    pin: '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5Z"/><path d="M12 14v6"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
    'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
    'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
    copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
    check: '<path d="m5 12 4.5 4.5L19 7"/>',
    brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8A3 3 0 0 0 8 18h1V4Z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8A3 3 0 0 1 16 18h-1V4Z"/>',
    cpu: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2"/>',
    terminal: '<path d="m5 7 4 4-4 4M11 17h7"/>',
    message: '<path d="M4 5h16v11H8l-4 3Z"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M18 10h.01M7 14h.01M18 14h.01M10 14h4"/>',
    external: '<path d="M14 5h5v5M19 5l-8 8"/><path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    paperclip: '<path d="M20.5 11.5 12 20a5 5 0 0 1-7-7l8.5-8.5a3.2 3.2 0 1 1 4.5 4.5L9.5 17.5a1.6 1.6 0 0 1-2.3-2.3L15 7.4"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1-1"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-5-5L5 20"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    diff: '<path d="M8 3v12M4 9h8M8 21h8M14 3h6v6M20 3l-7 7"/>',
    spark: '<path d="M12 3.5 13.6 8l4.4 1.6L13.6 11 12 15.5 10.4 11 6 9.6 10.4 8Z"/><path d="M18 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z"/>',
    goal: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  };

  function icon(name, cls = '') {
    const p = ICONS[name] || ICONS.hex;
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  }

  function setIcons() {
    for (const el of document.querySelectorAll('[data-icon]')) {
      if (el.dataset.iconReady) continue;
      el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
      el.dataset.iconReady = '1';
    }
  }

  const DEFAULTS = {
    fontScale: 1,
    railWidth: 272,
    activityWidth: 260,
    showRail: true,
    showActivity: true,
    outline: true,
    archived: [],
  pinned: [],
  snoozed: {},
    collapsedFolders: [],
    drafts: {},
    lastFolder: '',
    language: 'vi',
    theme: 'dark',
    sound: true,
    soundVolume: 0.9,
    shortcuts: {},
    approvalMode: '',
    extraFlags: '',
  };
  const PREFS_KEY = 'omp-web-prefs-v1';
  // Queued prompts live only in this tab's memory, so a reload used to drop them.
  // sessionStorage is exactly the lifetime wanted: it survives reload, and dies with
  // the tab, which matches the queue's meaning. Keyed like drafts (session path).
  const QUEUE_KEY = 'omp-web-queue-v1';
  const TABS_KEY = 'omp-web-tabs-v1';
  // Unsaved chats have no path to key a queue or parked child on. The tab
  // identity and queue key live in sessionStorage (one copy per browser tab,
  // survives reload, dies with the tab) alongside the saved path list.
  const LIVE_KEY = 'omp-web-live-tabs-v1';
  // The live current turn survives a reload too: the disk transcript only has
  // completed rows, and the parked child backlog only covers the disconnect.
  // A per-tab snapshot of the rendered working rows bridges both gaps.
  const LIVE_TURN_KEY = 'omp-web-live-turn-v1';
  const INITIAL_HISTORY = 220;

  // The lazy transcript window counts chat rows, not per-turn footer metadata:
  // one footer per turn must never shorten how many turns load initially or
  // per "Load earlier messages" click.
  function historyWindowStart(msgs, end, limit) {
    let start = Math.max(0, Math.min(Number(end) || 0, msgs.length));
    let count = 0;
    while (start > 0 && count < limit) {
      start -= 1;
      if (msgs[start] && msgs[start].role !== 'turn_footer') count += 1;
    }
    return start;
  }

  const S = {
    tabs: [],
    activeId: null,
    sessions: [],
    search: '',
    prefs: loadPrefs(),
    models: [],
    modelQuery: '',
    modelTotal: 0,
    modelIndex: 0,
    modelFollowCurrent: false,
    modelListOpen: false,
    modelRefreshing: '',
    modelRefreshId: '',
    modelRefreshTimer: 0,
    update: null,
    updateProgress: null,
    updateChecked: false,
    updateRestart: false,
    pendingReload: false,
    dirs: null,
    folderPath: '',
    helloCwd: '',
    // Every session path a scan has shown this page. A tab's own file must have
    // been seen here before a later scan going quiet can mean "it disappeared".
    knownPaths: new Set(),
    modal: null,
    modalKind: null,
    settingsOpen: false,
    settingsTab: 'agent',
    settingsOpener: null,
    processesOpen: false,
    processesOpener: null,
    ps: {
      data: null, all: false, openId: '', logs: {}, logsLoading: {}, logsError: {},
      busy: {}, drafts: {}, error: '', loading: false, timer: 0, pendingRender: false,
    },
    skillQuery: '',
    pathPending: null,
    modalOpener: null,
    menuAnchor: null,
    pendingOpener: null,
    popover: null,
    menu: null,
    ghostTimer: 0,
    archivedOpen: false,
  };

  function loadPrefs() {
    let p;
    try {
      p = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(PREFS_KEY)) || {}) };
    } catch {
      p = { ...DEFAULTS };
    }
    // A draft is keyed by session path or by a tab id. Tab ids are new every
    // load, so those drafts can never be restored and would sit in localStorage
    // forever; only path keys survive.
    if (p.drafts && typeof p.drafts === 'object') {
      const keep = {};
      for (const [k, v] of Object.entries(p.drafts)) {
        if (typeof v === 'string' && v && k.includes('/')) keep[k] = v;
      }
      p.drafts = keep;
    }
    return p;
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(S.prefs)); } catch {}
  }

  // Each chat gets its own short link: a session UUID (or a short path hash for
  // test/synthetic files), never the long filesystem path. Old path links still
  // open; switching rewrites them to the compact form. The fragment never reaches
  // the server, and the query token is left untouched.
  let pendingHash = '';
  function chatFromHash() {
    const m = /(?:^#|&)chat=([^&]+)/.exec(location.hash || '');
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch { return ''; }
  }

  function isPathHash(value) {
    const s = String(value || '');
    return /^[A-Za-z]:[\\/]/.test(s) || s.startsWith('/') || s.startsWith('\\\\');
  }

  function pathByChatId(id) {
    const want = String(id || '').toLowerCase();
    if (!want) return '';
    let saved = { paths: [], known: [] };
    try { saved = loadTabs(); } catch {}
    const pools = [
      S.tabs.map((t) => t.path),
      S.sessions.map((s) => s.path),
      [...S.knownPaths],
      saved.paths || [],
      saved.known || [],
    ];
    for (const p of pools.flat()) {
      if (p && chatId(p).toLowerCase() === want) return p;
    }
    return '';
  }

  function syncHash() {
    const have = chatFromHash();
    // Keep a linked hash intact while the first store scan resolves its UUID.
    if (pendingHash) {
      if (have.toLowerCase() === pendingHash.toLowerCase()) return;
      pendingHash = '';
    }
    const t = activeTab();
    const want = (t && t.path) ? chatId(t.path) : '';
    if (have === want) return;
    const frag = want ? `#chat=${encodeURIComponent(want)}` : '';
    // replaceState: switching chats must not fill the back stack with states that
    // would each resume a session.
    history.replaceState(null, '', location.pathname + location.search + frag);
  }

  function saveTabs() {
    try {
      // One chat is on screen at a time, so the visible one comes back on a
      // reload; a chat still replying in the background comes back too, or its
      // turn would be lost. Every other chat is resumed from the rail.
      // A `lost` tab is deliberately NOT saved: its transcript lives only in the
      // page, so a reload cannot restore it. Saving the path would make the next
      // boot resume a missing file and silently start a new chat instead.
      const active = activeTab();
      const keep = active && !active.lost ? active.path : null;
    const paths = S.tabs
      .filter((t) => t.path && !t.lost && (samePath(t.path, keep) || t.busy || t.pending.length))
      .map((t) => t.path);
      // `known` is every path this page has seen in a scan. A later scan that no
      // longer lists one of them means the file disappeared mid-session; a path
      // that was never listed is just a chat whose file omp has not written yet.
      localStorage.setItem(TABS_KEY, JSON.stringify({ paths, active: keep, known: [...S.knownPaths] }));
    } catch {}
    try {
      // A chat that never reached disk has no path, so it cannot ride in the
      // path list. Keep its tab identity here: it restores the same queue key,
      // draft, cwd and parked child on reload instead of dropping the queue.
      const active = activeTab();
      const live = S.tabs
        .filter((t) => !t.lost && !t.path && !t.probe && (t === active || t.busy || t.pending.length || t.draft || t.attachments.length || t.serverId))
        .map((t) => ({
          key: t.unsavedKey,
          cwd: t.cwd || '',
          title: t.title || '',
          serverId: t.serverId || null,
          active: t === active,
          flags: t.flags || [],
          draft: t.draft || '',
        }));
      sessionStorage.setItem(LIVE_KEY, JSON.stringify(live));
    } catch {}
  }

  // Persist a chat's queued prompts under its stable key (path, or the per-tab
  // unsaved key). An image's preview is the same bytes as its b64 body, so only
  // one copy is stored and the preview is rebuilt on load.
  function storedAttachment(a) {
    const out = {};
    for (const k of ['id', 'name', 'mime', 'size', 'kind', 'status', 'path', 'cachePath', 'isDir', 'b64']) {
      if (a && a[k] !== undefined && a[k] !== '') out[k] = a[k];
    }
    return out;
  }

  function saveQueue(t) {
    if (!t) return;
    const key = t.pendingKey();
    const prev = t._queueKey;
    if (!key && !prev) return;
    const readAll = () => {
      try { return JSON.parse(sessionStorage.getItem(QUEUE_KEY) || '{}') || {}; } catch { return {}; }
    };
    const write = (items) => {
      const all = readAll();
      if (prev && prev !== key) delete all[prev];
      if (key) {
        if (items.length) all[key] = items;
        else delete all[key];
      }
      sessionStorage.setItem(QUEUE_KEY, JSON.stringify(all));
    };
    const pending = t.pending || [];
    const items = pending.map((p) => ({
      id: p.id,
      text: p.text,
      attachments: (p.attachments || []).map(storedAttachment),
    }));
    try {
      write(items);
      t._queueKey = key;
      return;
    } catch {
      // sessionStorage is ~5 MB. Drop inline image bodies that still have an
      // uploaded/path copy so the rest of the queue survives; the file is then
      // sent by path after reload. path-less images cannot be shrunk.
      const slim = pending.map((p) => ({
        id: p.id,
        text: p.text,
        attachments: (p.attachments || []).map((a) => (a.path ? { ...storedAttachment(a), b64: undefined } : storedAttachment(a))),
      }));
      try {
        write(slim);
        t._queueKey = key;
      } catch {}
    }
  }

  function loadQueue(key) {
    if (!key) return [];
    try {
      const all = JSON.parse(sessionStorage.getItem(QUEUE_KEY) || '{}') || {};
      const items = Array.isArray(all[key]) ? all[key] : [];
      return items
        .filter((p) => p && typeof p.text === 'string')
        .map((p) => ({
          id: p.id || `q${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          text: p.text,
          attachments: (Array.isArray(p.attachments) ? p.attachments : []).filter((a) => a && typeof a === 'object').map((a) => {
            const out = { ...a };
            if (out.kind === 'image' && out.b64 && !out.preview) {
              out.preview = `data:${out.mime || 'image/png'};base64,${out.b64}`;
            } else if (out.kind === 'image' && !out.b64 && typeof out.preview === 'string' && out.preview.startsWith('data:')) {
              const comma = out.preview.indexOf(',');
              if (comma >= 0) out.b64 = out.preview.slice(comma + 1);
            }
            return out;
          }),
        }));
    } catch {
      return [];
    }
  }

  function removeQueueKey(key) {
    if (!key) return;
    try {
      const all = JSON.parse(sessionStorage.getItem(QUEUE_KEY) || '{}') || {};
      if (!(key in all)) return;
      delete all[key];
      sessionStorage.setItem(QUEUE_KEY, JSON.stringify(all));
    } catch {}
  }

  function loadLiveTabs() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(LIVE_KEY) || '[]');
      return Array.isArray(raw)
        ? raw.filter((d) => d && typeof d.key === 'string' && d.key)
        : [];
    } catch {
      return [];
    }
  }

  function readLiveTurns() {
    try {
      return JSON.parse(sessionStorage.getItem(LIVE_TURN_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  function writeLiveTurns(all) {
    try {
      sessionStorage.setItem(LIVE_TURN_KEY, JSON.stringify(all));
      return true;
    } catch {
      return false;
    }
  }

  function loadLiveTurn(key) {
    if (!key) return null;
    const snap = readLiveTurns()[key];
    return snap && Array.isArray(snap.msgs) && snap.msgs.length ? snap : null;
  }

  function clearLiveTurn(t) {
    if (!t) return;
    const keys = new Set([t.pendingKey(), t._liveTurnKey].filter(Boolean));
    t._liveTurnKey = null;
    t._liveSnapshot = null;
    if (!keys.size) return;
    const all = readLiveTurns();
    let changed = false;
    for (const key of keys) {
      if (key in all) { delete all[key]; changed = true; }
    }
    if (changed) writeLiveTurns(all);
  }

  function snapshotMsg(m) {
    const out = { role: m.role };
    const keep = [
      'text', 'key', 'live', 'streaming', 'streamingDone', 'done', 'failed', 'name', 'hint',
      'detail', 'id', 'phases', 'open', 'event', 'status', 'tokensUsed', 'tokenBudget',
      'timeUsedSeconds', 'elapsedMs', 'attachments', 'images', 'retry', 'cwd',
    ];
    for (const k of keep) if (m[k] !== undefined) out[k] = m[k];
    if (Array.isArray(out.images)) {
      // Server tool images already carry a URL; dropping their mirrored data keeps
      // the snapshot small without changing what renders.
      out.images = out.images.map((im) => (im && im.url
        ? { mimeType: im.mimeType, url: im.url }
        : im));
    }
    return out;
  }

  function isLiveTurn(t) {
    if (!t || t.closed || t.lost) return false;
    if (t._turnActive || t.busy) return true;
    return (t.msgs || []).some((m) => (m.role === 'thinking' && m.live)
      || (m.role === 'assistant' && m.streaming)
      || (m.role === 'tool' && !m.done));
  }

  function turnSnapshot(t) {
    const msgs = t.msgs || [];
    // Include the whole active turn (including actions before a mid-turn steer
    // prompt). turnUser is the first prompt of this turn; fall back to the last
    // user row for restored/goal-driven turns without a stored pointer.
    let start = t.turnUser ? msgs.indexOf(t.turnUser) : -1;
    if (start < 0) {
      start = 0;
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        if (msgs[i].role === 'user') { start = i; break; }
      }
    }
    const slice = msgs.slice(start);
    if (!slice.length) return null;
    const at = (m) => (m ? slice.indexOf(m) : -1);
    return {
      v: 1,
      busy: !!(t.busy || t._turnActive),
      turnStart: Number(t.turnStart) || 0,
      turnStep: String(t.turnStep || ''),
      turnPreview: String(t.turnPreview || ''),
      stick: t.stick !== false,
      scrollTop: Number(t.scrollTop) || 0,
      msgs: slice.map(snapshotMsg),
      turnUser: at(t.turnUser),
      curT: at(t.curT),
      curA: at(t.curA),
      curTool: at(t.curTool),
      curTools: [...t.curTools.entries()].map(([id, m]) => [id, at(m)]).filter(([, i]) => i >= 0),
      streaming: [...t.streamingMsgs].map(at).filter((i) => i >= 0),
      turnPlan: at(t.turnPlan),
      turnPlanSig: String(t.turnPlanSig || ''),
    };
  }

  function saveLiveTurn(t) {
    if (!t) return;
    const key = t.pendingKey();
    const prev = t._liveTurnKey;
    if (!key) {
      if (prev) {
        const all = readLiveTurns();
        if (prev in all) { delete all[prev]; writeLiveTurns(all); }
        t._liveTurnKey = null;
      }
      return;
    }
    const snap = isLiveTurn(t) ? turnSnapshot(t) : null;
    const attempt = (value) => {
      const all = readLiveTurns();
      if (prev && prev !== key) delete all[prev];
      if (value) all[key] = value;
      else delete all[key];
      return writeLiveTurns(all);
    };
    let ok = attempt(snap);
    if (!ok && snap) {
      // sessionStorage is ~5 MB. Keep every row and its status; trim only bulky
      // tool output and inline image bodies that have a URL copy.
      const slim = {
        ...snap,
        msgs: snap.msgs.map((m) => {
          if (m.role !== 'tool') return m;
          const out = { ...m };
          if (out.detail) out.detail = out.detail.slice(0, 4000);
          if (Array.isArray(out.images)) out.images = out.images.map((im) => (im && im.url ? { mimeType: im.mimeType, url: im.url } : im));
          return out;
        }),
      };
      ok = attempt(slim);
    }
    if (ok) t._liveTurnKey = snap ? key : null;
  }

  function saveAllLiveTurns() {
    for (const t of S.tabs) if (!t.closed) saveLiveTurn(t);
  }

  function snapshotMsgs(snap) {
    return (snap.msgs || []).map((m) => {
      const out = { ...m, _el: null, _live: false };
      // Keep the reveal cursor where the live page had it: a refresh must not
      // re-animate text that was already on screen.
      if (out.role === 'assistant' && out.streaming) out._shown = String(out.text || '').length;
      return out;
    });
  }

  function restoreSnapshotPointers(t, snap, msgs, offset = 0) {
    const at = (i) => (Number.isInteger(i) && i >= 0 && offset + i < msgs.length ? msgs[offset + i] : null);
    t.turnUser = at(snap.turnUser);
    t.curT = at(snap.curT);
    t.curA = at(snap.curA);
    t.curTool = at(snap.curTool);
    t.curTools = new Map();
    for (const pair of snap.curTools || []) {
      if (!Array.isArray(pair)) continue;
      const m = at(pair[1]);
      if (m) t.curTools.set(pair[0], m);
    }
    t.streamingMsgs = new Set((snap.streaming || []).map(at).filter(Boolean));
    t.turnPlan = at(snap.turnPlan);
    t.turnPlanSig = String(snap.turnPlanSig || '');
    t.turnStart = Number(snap.turnStart) || 0;
    t.turnStep = String(snap.turnStep || '');
    t.turnPreview = String(snap.turnPreview || '');
    t.stick = snap.stick !== false;
    t.scrollTop = Number(snap.scrollTop) || 0;
    t._pinTurn = false;
    t._turnActive = true;
  }

  function loadTabs() {
    try {
      const saved = JSON.parse(localStorage.getItem(TABS_KEY) || 'null');
      const paths = Array.isArray(saved?.paths)
        ? saved.paths.filter((p) => typeof p === 'string' && p).slice(0, 12)
        : [];
      const known = Array.isArray(saved?.known)
        ? saved.known.filter((p) => typeof p === 'string' && p).slice(0, 200)
        : [];
      return { paths, active: typeof saved?.active === 'string' ? saved.active : null, known };
    } catch {
      return { paths: [], active: null, known: [] };
    }
  }

  function resolveThemePreference(theme) {
    if (theme === 'light') return 'light';
    if (theme === 'system') {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    return 'dark';
  }

  function applyPrefs() {
    const p = S.prefs;
    $('composerWrap')?.setAttribute('data-drop-label', T('Drop files to attach'));
    if (window.I18N && window.I18N.language !== (p.language || 'vi')) window.I18N.setLanguage(p.language || 'vi');
    document.documentElement.dataset.theme = resolveThemePreference(p.theme);
    document.documentElement.style.setProperty('--font-scale', String(p.fontScale));
    document.documentElement.style.setProperty('--rail-w', `${p.railWidth}px`);
    document.documentElement.style.setProperty('--activity-w', `${p.activityWidth}px`);
    app.classList.toggle('rail-hidden', !p.showRail);
    app.classList.toggle('activity-hidden', !p.showActivity);
    refreshUserFolds();
    refreshGoalFolds();
    syncOutlineWidth(true);
    if (S.settingsOpen) renderSettingsPreview();
  }

  const fmt = (n) => n >= 1000000 ? `${(n / 1000000).toFixed(n % 1000000 ? 1 : 0)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
  const basename = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p || '—';
  const PROVIDER_COLORS = {
    commandcode: '#8b7cff', cliproxy: '#4fc3f7', openrouter: '#5fd0a0',
    deepinfra: '#f0b866', openai: '#9aa7bb', anthropic: '#e8a687',
    google: '#6fb2ff', deepseek: '#5b9dff', moonshot: '#b69cff',
    mistral: '#ffad66', 'github-copilot': '#c4cddd', apple: '#a8b0c2',
    qwen: '#7fd4c1', ollama: '#c4cddd', factory: '#ff8f70',
  };
  const COMMAND_GROUPS = { web: 'Web controls', builtin: 'Core', skill: 'Skills', extension: 'Extensions', custom: 'Project', file: 'Files', mcp_prompt: 'MCP prompts' };
  function catalogCommands(tab) {
    const engine = tab && Array.isArray(tab.commands) ? tab.commands : [];
    return window.OmpCommands ? OmpCommands.merge(engine) : engine;
  }
  const providerTone = (provider) => PROVIDER_COLORS[String(provider || '').toLowerCase()] || '#8d99ad';
  const fmtPrice = (n) => Number.isFinite(Number(n)) ? `$${Number(n).toFixed(2)}` : '';
  const fmtCtx = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return '';
    return v >= 1000000 ? `${(v / 1000000).toFixed(v % 1000000 ? 1 : 0)}M` : `${Math.round(v / 1000)}k`;
  };

  function esc(text) {
    const d = document.createElement('div');
    d.textContent = String(text ?? '');
    return d.innerHTML;
  }

  /* ── omp dialogs (tool approval, select, confirm, input, editor, ask) ──
     The CLI renders these in its TUI; in RPC mode omp blocks the turn until the
     host answers. Everything unsupported is cancelled, never left hanging. */

  const UI_PROMPTS = new Map();

  function closeUiPrompt(id) {
    const entry = UI_PROMPTS.get(id);
    if (!entry) return;
    UI_PROMPTS.delete(id);
    entry.node.remove();
    // Keep the backdrop while another modal (settings) is still open behind it.
    if (!UI_PROMPTS.size && !S.modal) $('scrim').classList.add('hidden');
  }

  // Answer every pending engine dialog with `cancelled` and remove it. omp blocks
  // on these, so hiding the node without replying deadlocks the turn for good.
  function cancelUiPrompts() {
    for (const [id, entry] of UI_PROMPTS) {
      const tab = entry.tab || activeTab();
      if (tab) tab.send({ type: 'ui_response', request: { type: 'extension_ui_response', id, cancelled: true } });
      entry.node.remove();
    }
    UI_PROMPTS.clear();
    if (!S.modal) $('scrim').classList.add('hidden');
  }

  function promptUi(tab, req) {
    closeUiPrompt(req.id);
    const title = req.title || T('omp needs an answer');
    const node = document.createElement('div');
    node.className = 'modal ui-prompt';
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-modal', 'true');
    node.setAttribute('aria-label', title);
    const answer = (payload) => {
      closeUiPrompt(req.id);
      tab.send({ type: 'ui_response', request: { type: 'extension_ui_response', id: req.id, ...payload } });
    };
    // Options answer with 1..9 (like an approval sheet), Enter takes the primary
    // and Esc cancels — the dialog blocks the turn, so keys must be enough.
    const choices = [];
    const onKey = (e) => {
      if (!node.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
      if (e.key === 'Escape') { e.preventDefault(); answer({ cancelled: true }); return; }
      if (/^[1-9]$/.test(e.key) && choices[Number(e.key) - 1]) {
        e.preventDefault();
        choices[Number(e.key) - 1]();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const button = (label, action, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn${primary ? ' primary' : ''}`;
      b.textContent = label;
      // The shortcut badge is painted by CSS so the button's text stays the label.
      if (choices.length < 9) b.dataset.key = String(choices.length + 1);
      choices.push(action);
      b.addEventListener('click', action);
      return b;
    };
    const head = document.createElement('div');
    head.className = 'ui-head';
    const h = document.createElement('h2');
    h.textContent = title;
    head.appendChild(h);
    const body = document.createElement('div');
    body.className = 'ui-body';
    const row = () => {
      const d = document.createElement('div');
      d.className = 'ui-options';
      body.appendChild(d);
      return d;
    };
    if (req.method === 'confirm') {
      const p = document.createElement('p');
      p.className = 'ui-message';
      p.textContent = req.message || '';
      body.appendChild(p);
    }
    if (req.method === 'select') {
      const opts = row();
      for (const o of req.options || []) opts.appendChild(button(String(o), () => answer({ value: String(o) })));
    } else if (req.method === 'confirm') {
      const opts = row();
      opts.append(button(T('Cancel'), () => answer({ confirmed: false })), button(T('Continue'), () => answer({ confirmed: true }), true));
    } else if (req.method === 'input' || req.method === 'editor') {
      // `editor` is the multi-line variant: Enter is a newline there and
      // Cmd/Ctrl+Enter commits, so a long answer is not squashed into one line.
      const field = req.method === 'editor' ? document.createElement('textarea') : document.createElement('input');
      if (req.method === 'editor') field.rows = 6;
      else field.type = req.secret ? 'password' : 'text';
      field.placeholder = req.placeholder || '';
      field.value = req.prefill || '';
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (req.method === 'input' || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          answer({ value: field.value });
        }
      });
      body.appendChild(field);
      const opts = row();
      opts.append(button(T('Cancel'), () => answer({ cancelled: true })), button(T('Send'), () => answer({ value: field.value }), true));
    } else if (req.method === 'ask') {
      // One radio-like choice per question; omp accepts option labels verbatim.
      const picks = new Map();
      (req.questions || []).forEach((q, i) => {
        const wrap = document.createElement('div');
        wrap.className = 'ui-question';
        const label = document.createElement('p');
        label.textContent = q.question || '';
        wrap.appendChild(label);
        const opts = document.createElement('div');
        opts.className = 'ui-options';
        for (const o of q.options || []) {
          const b = button(String(o.label), () => {
            picks.set(i, String(o.label));
            for (const other of opts.children) other.classList.remove('active');
            b.classList.add('active');
          });
          opts.appendChild(b);
        }
        wrap.appendChild(opts);
        body.appendChild(wrap);
      });
      const opts = row();
      opts.append(button(T('Cancel'), () => answer({ cancelled: true })), button(T('Send'), () => {
        const answers = (req.questions || []).map((q, i) => ({ id: q.id || String(i), selectedOptions: picks.has(i) ? [picks.get(i)] : [] }));
        answer({ answers });
      }, true));
    } else if (req.method === 'form') {
      // The form protocol expects a rendered HTML <form> posted back with its
      // values; hosting it in a sandboxed iframe would collect nothing, so be
      // honest instead of showing a dialog that cannot work.
      const p = document.createElement('p');
      p.className = 'ui-message';
      p.textContent = T('This agent wants a form, which the browser build cannot fill in. Cancel and ask it to use plain questions.');
      body.appendChild(p);
      row().appendChild(button(T('Cancel'), () => answer({ cancelled: true }), true));
    }
    node.append(head, body);
    UI_PROMPTS.set(req.id, { node, tab });
    $('modalRoot').appendChild(node);
    $('scrim').classList.remove('hidden');
    const first = node.querySelector('input, textarea') || node.querySelector('.btn.primary') || node.querySelector('.btn');
    if (first) first.focus();
  }

  function ghost(text) {
    const g = $('ghost');
    g.textContent = text;
    g.classList.add('show');
    clearTimeout(S.ghostTimer);
    S.ghostTimer = setTimeout(() => g.classList.remove('show'), 1900);
  }

  /* ── tabs ─────────────────────────────────────────────────────── */

  class ChatTab {
    constructor(opts = {}) {
      this.id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      // Stable across reloads for a chat that has not been written to disk yet.
      this.unsavedKey = opts.queueKey || `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      this.serverId = opts.serverId || null;
      this.cwd = opts.cwd || S.prefs.lastFolder || S.helloCwd || '';
      this.path = opts.path || null;
      // A linked chat code is resolved from the first store scan; wait for it
      // without spawning a throwaway `new` child that would race the resume.
      this.probe = !!opts.probe;
      this.flags = Array.isArray(opts.flags) ? opts.flags.slice() : [];
      this.thread = opts.thread || null;
      // Set when the tab's own file is confirmed gone from the store (the rail
      // scan stopped seeing it). The transcript still lives in this tab, so the
      // user can read and copy it, but nothing will be written to disk.
      this.lost = false;
      this.title = opts.title || '';
      this.pendingTitle = '';
      this.msgs = [];
      this.msgStart = null;
      this.busy = false;
      this.ready = false;
      this.offline = false;
      this.connected = false;
      this.model = '';
      this.modelId = '';
      this.efforts = [];
      this.effort = '';
      this.tokens = 0;
      this.window = 0;
      this.queue = { steering: [], followUp: [], liveSteered: 0 };
      this.pending = [];
      this.todo = [];
      this.commands = [];
      this.subagents = new Map();
      this.attachments = [];
      this.fast = false;
      this.fastEnabled = false;
      this.slow = false;
      this.slowSupported = false;
      this.autoCompaction = false;
      this.autoRetry = false;
      this.steeringMode = '';
      this.followUpMode = '';
      this.interruptMode = '';
      this.goal = null;
      this.goalCompose = false;
      this._turnFooterDone = false;
      this.stick = true;
      this.scrollTop = 0;
      this.programmaticScroll = false;
      this.done = false;
      this.unread = false;
      this.curA = null;
      this.curT = null;
      this.curTool = null;
      this.curTools = new Map();
      this.streamingMsgs = new Set();
      this._activityBox = null;
      this._turnBoxes = [];
      this._pinned = new Set();
      this._closedByUser = new Set();
      this._lastActivityEl = null;
      this.turnPlan = null;
      this.turnPlanSig = '';
      this.todoSig = '';
      this.turnStart = 0;
      this.turnStep = '';
      this.turnPreview = '';
      this.turnUser = null;
      this._pinTurn = false;
      this.draft = opts.draft != null ? String(opts.draft) : (S.prefs.drafts[this.draftKey()] || '');
      this.pending = loadQueue(this.pendingKey());
      this._queueKey = this.pendingKey();
      this._resumeQueue = this.pending.length > 0;
      this._turnActive = false;
      this._liveSnapshot = null;
      this._liveTurnKey = null;
      const live = loadLiveTurn(this.pendingKey());
      if (live) {
        this.msgs = snapshotMsgs(live);
        this.msgStart = historyWindowStart(this.msgs, this.msgs.length, INITIAL_HISTORY);
        restoreSnapshotPointers(this, live, this.msgs, 0);
        this.busy = !!live.busy;
        this._liveSnapshot = live;
        this._liveTurnKey = this.pendingKey();
      }
      this.streamEl = null;
      this.closed = false;
      this.connect();
    }

    draftKey() { return this.path || this.id; }

    // What the queue is stored under: a saved chat by its path, an unsaved chat
    // by its per-tab key (persisted in LIVE_KEY so reload finds it again).
    pendingKey() { return this.path || (this.lost ? null : this.unsavedKey); }

    // Identity of the live omp child, kept across reloads so a running turn can be
    // adopted instead of restarted. Unsaved chats have no path to key on.
    parkedKey() {
      return this.path ? null : this.serverId || null;
    }

    connect() {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
      const url = `${WS_PROTO}://${location.host}/ws?token=${encodeURIComponent(token)}`;
      let ws;
      try { ws = new WebSocket(url); } catch { this.offline = true; this.scheduleReconnect(); return; }
      this.ws = ws;
      ws.onopen = () => {
        // The server swapped itself after a web update: this reconnect is the new
        // binary, so load the page it now serves instead of keeping old assets.
        if (S.pendingReload) { location.reload(); return; }
        this.connected = true;
        if (this.path) this.send({ type: 'resume', path: this.path });
        else if (!this.probe) this.send({ type: 'new', cwd: this.cwd, args: this.flags, parkedId: this.serverId || null });
        if (!S.updateChecked) { S.updateChecked = true; this.send({ type: 'update_check' }); }
        this.send({ type: 'commands' });
        renderAll();
      };
      ws.onmessage = (e) => {
        let v;
        try { v = JSON.parse(e.data); } catch { return; }
        this.onEvent(v);
      };
      ws.onclose = () => {
        if (this.closed) return;
        this.connected = false;
        this.ready = false;
        this.offline = true;
        this.busy = false;
        // Keep the streaming message and its cursor pointers: a reconnect that
        // adopts the parked child continues the same turn where it stopped.
        renderAll();
        this.scheduleReconnect();
      };
      ws.onerror = () => { this.connected = false; renderConn(); };
    }

    // A dropped socket used to leave the tab dead until a manual reload. Retry
    // with backoff; resume (or the parked-id adoption) reattaches the same turn.
    scheduleReconnect() {
      if (this.closed || this._retryTimer) return;
      this.reconnecting = true;
      const n = Math.min(6, (this._retryCount || 0) + 1);
      this._retryCount = n;
      this._retryTimer = setTimeout(() => {
        this._retryTimer = 0;
        if (!this.closed) { this.reconnecting = true; this.connect(); }
      }, Math.min(10000, 400 * 2 ** (n - 1)));
    }

    send(v) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
      this.ws.send(JSON.stringify(v));
      return true;
    }

    load(path, cwd, title) {
      const oldQueueKey = this._queueKey;
      clearLiveTurn(this);
      this.probe = false;
      this.path = path;
      this.pending = loadQueue(path);
      this._queueKey = path;
      if (oldQueueKey && oldQueueKey !== path) removeQueueKey(oldQueueKey);
      this._resumeQueue = this.pending.length > 0;
      this._turnActive = false;
      this.cwd = cwd || this.cwd;
      this.title = title || '';
      this.msgs = [];
      this.msgStart = null;
      this.flags = [];
      this.busy = false;
      this.ready = false;
      this.done = false;
      this.unread = false;
      this.turnUser = null;
      this._pinTurn = false;
      this.curA = this.curT = this.curTool = null;
      this.curTools = new Map();
      this.streamingMsgs = new Set();
      this.turnPlan = null;
      this.turnPlanSig = '';
      this.todoSig = '';
      this.stick = true;
      this.scrollTop = 0;
      this.queue = { steering: [], followUp: [], liveSteered: 0 };
      this.todo = [];
      this.attachments = [];
      this._liveSnapshot = null;
      this._liveTurnKey = null;
      const live = loadLiveTurn(path);
      if (live) {
        this.msgs = snapshotMsgs(live);
        this.msgStart = historyWindowStart(this.msgs, this.msgs.length, INITIAL_HISTORY);
        restoreSnapshotPointers(this, live, this.msgs, 0);
        this.busy = !!live.busy;
        this._liveSnapshot = live;
        this._liveTurnKey = path;
      }
      if (this.connected) this.send({ type: 'resume', path });
      if (!booting) saveTabs();
      renderAll();
    }

    isUntouched() {
      return !this.path && !this.busy && !this.msgs.length;
    }

    addCompactionEvent(detail = '') {
      const now = Date.now();
      if (this._lastCompactionAt && now - this._lastCompactionAt < 1500) return;
      this._lastCompactionAt = now;
      this.addMsg({ role: 'event', kind: 'compaction', detail });
    }

    syncLiveActivity() {
      if (this === activeTab()) {
        this.follow(false);
        renderActivity();
        updatePending();
      }
      renderChrome();
    }

    // Live OMP sends injected custom rows as `message_end` with role "custom"
    // (Paseo's OMP adapter does the same; there is no separate custom_message
    // runtime event). Visibility is `display !== false`; user-attributed
    // skill prompts are already on screen as the optimistic user bubble.
    handleCustomMessage(msg) {
      if (!msg || msg.display === false) return;
      const name = String(msg.customType || '').trim();
      const raw = eventContentText(msg.content);
      if (!raw.trim()) return;
      if (skillPromptUserText(msg)) return;
      const advisor = advisorMessageFields(msg, raw);
      if (advisor) {
        this.addMsg({ role: 'tool', name: 'advisor', hint: advisor.title, detail: advisor.detail, done: true, failed: false });
        this.syncLiveActivity();
        return;
      }
      if (isSystemNoticeText(raw)) {
        const info = systemNoticeInfo(raw);
        this.addMsg({ role: 'notification', level: info.level, text: info.label });
        this.syncLiveActivity();
        return;
      }
      const fields = customMessageFields(name, raw);
      this.addMsg({
        role: 'tool',
        name: name || 'custom-message',
        hint: fields.title,
        detail: fields.detail,
        done: true,
        failed: false,
      });
      this.syncLiveActivity();
    }

    handleRetryStart(v) {
      const attempt = Math.max(0, Number(v.attempt) || 0);
      const max = Math.max(0, Number(v.maxAttempts) || 0);
      const label = T('Retry {0}/{1}', { 0: attempt, 1: max });
      const error = String(v.errorMessage || '').trim();
      const wait = T('Retrying in {0}', { 0: retryDelayText(v.delayMs) });
      const detail = error ? `${wait}: ${error}` : wait;
      const tool = this.addMsg({
        role: 'tool',
        id: `retry-${attempt}`,
        name: 'auto-retry',
        hint: label,
        detail,
        done: false,
        failed: false,
      });
      this.curTools.set(`retry:${attempt}`, tool);
      this.turnStep = label;
      this.turnPreview = error;
      this.syncLiveActivity();
    }

    handleRetryEnd(v) {
      const attempt = Math.max(0, Number(v.attempt) || 0);
      const success = v.success !== false;
      const label = T(success ? 'Retry {0} recovered' : 'Retry {0} failed', { 0: attempt });
      const error = String(v.finalError || '').trim();
      const detail = error || T(success ? 'Retry recovered.' : 'Retry failed.');
      const tool = this.curTools.get(`retry:${attempt}`);
      if (tool) {
        tool.hint = label;
        tool.detail = detail;
        tool.done = true;
        tool.failed = !success;
        this.curTools.delete(`retry:${attempt}`);
        paintMsg(tool);
      } else {
        this.addMsg({
          role: 'tool',
          id: `retry-${attempt}`,
          name: 'auto-retry',
          hint: label,
          detail,
          done: true,
          failed: !success,
        });
      }
      this.turnStep = T('Thinking…');
      this.turnPreview = '';
      this.syncLiveActivity();
    }

    handleFallbackApplied(v) {
      const role = String(v.role || '').trim() || 'model';
      const from = String(v.from || '').trim();
      const to = String(v.to || '').trim();
      const label = T('Fallback applied for {0}', { 0: role });
      const detail = [from, to].filter(Boolean).join(' → ');
      this.addMsg({ role: 'tool', name: 'retry-fallback', hint: label, detail, done: true, failed: false });
      this.turnStep = label;
      this.turnPreview = detail;
      this.syncLiveActivity();
    }

    handleFallbackSucceeded(v) {
      const role = String(v.role || '').trim() || 'model';
      const model = String(v.model || '').trim();
      const label = T('Fallback succeeded for {0}', { 0: role });
      const detail = model ? T('Using {0}', { 0: model }) : '';
      this.addMsg({ role: 'tool', name: 'retry-fallback', hint: label, detail, done: true, failed: false });
      this.turnStep = label;
      this.turnPreview = model;
      this.syncLiveActivity();
    }

    addMsg(m) {
      m._el = null;
      m._live = true;
      // Goal lifecycle, model/effort events, notices and command output that
      // arrive while idle start a new timeline phase: they belong after the
      // finished turn's plan, never above it.
      const standalone = ['goal', 'event', 'notice', 'notification', 'command', 'turn_footer'].includes(m.role);
      const goalPhaseStart = m.role === 'goal' && ['set', 'resumed', 'updated'].includes(m.event);
      const boundary = m.role === 'user' || goalPhaseStart || (standalone && !this.busy && !this._turnActive);
      if (m.role === 'user') this.resetTurnCards();
      else if (boundary) {
        this.turnPlan = null;
        this.turnPlanSig = '';
        this._activityBox = null;
        this._lastActivityEl = null;
      }
      this.msgs.push(m);
      // A plan card lives at the bottom of its turn: whenever this turn gains new
      // content, the turn's plan moves to the end of the array too, so a re-render
      // and the live DOM show the same order.
      if (this.turnPlan && this.turnPlan !== m && m.role !== 'user' && m.role !== 'plan') {
        const pi = this.msgs.indexOf(this.turnPlan);
        if (pi >= 0 && pi < this.msgs.length - 1) {
          this.msgs.splice(pi, 1);
          this.msgs.push(this.turnPlan);
        }
      }
      if (this === activeTab()) {
        ensureStream();
        appendMsgEl(m);
        if (m.role === 'user') renderOutline(this, false);
        updatePending();
        this.follow(false);
      }
      return m;
    }

    resetTurnCards() {
      // Plan cards belong to the turn that produced them: the previous turn keeps
      // its card, and a new prompt starts with no card until the engine reports a
      // todo change during this turn.
      foldTurn(this);
      this.turnPlan = null;
      this.turnPlanSig = '';
      this._activityBox = null;
      this._activityOpen = null;
      this._turnBoxes = [];
      this._pinned = new Set();
      this._closedByUser = new Set();
      this._lastActivityEl = null;
      this._turnError = '';
      this._turnFooterDone = false;
    }

    // One plan card per turn, at the bottom of the turn (under its working rows
    // and output). The engine keeps reporting the same todoPhases across prompts,
    // so a new turn only gets a card when the plan actually changed in it; a turn
    // with no todo activity gets none. History rebuilds these per turn too.
    showPlan(phases) {
      const same = (m) => JSON.stringify(m.phases) === JSON.stringify(phases);
      const sig = planStruct(phases);
      // A plan belongs to the current user prompt or goal phase; a goal
      // lifecycle card starts a new phase, so the previous plan is not overwritten.
      let boundary = -1;
      for (let i = this.msgs.length - 1; i >= 0; i -= 1) {
        if (this.msgs[i].role === 'user' || this.msgs[i].role === 'goal') { boundary = i; break; }
      }
      let m = null;
      if (this.turnPlan && this.msgs.indexOf(this.turnPlan) > boundary) m = this.turnPlan;
      if (!m) {
        for (let i = this.msgs.length - 1; i > boundary; i -= 1) {
          if (this.msgs[i].role === 'plan') { m = this.msgs[i]; break; }
        }
      }
      if (!m) {
        const prev = [...this.msgs].reverse().find((x) => x.role === 'plan');
        if (prev && same(prev)) return prev;
        m = { role: 'plan', phases, open: true, _el: null };
        this.msgs.push(m);
        this.turnPlan = m;
        this.turnPlanSig = sig;
        if (this === activeTab()) {
          ensureStream();
          appendMsgEl(m);
          updatePending();
          this.follow(false);
        }
        return m;
      }
      m.phases = phases;
      this.turnPlan = m;
      this.turnPlanSig = sig;
      paintMsg(m);
      return m;
    }

    follow(force) {
      if (this !== activeTab()) return;
      if (force) {
        this.stick = true;
        releasePin(this);
      }
      if (!this.stick || this._pinTurn) { updateJump(); return; }
      // Transcript follows the real bottom every frame. Easing here lags behind
      // growing tool/thinking rows and reads as the page jumping upward.
      const max = transcript.scrollHeight - transcript.clientHeight;
      if (max > 0 && transcript.scrollTop < max - 1) {
        this._scrollGuardUntil = Math.max(this._scrollGuardUntil || 0, performance.now() + 100);
        this.programmaticScroll = true;
        transcript.scrollTop = max;
      }
      this.scrollTop = transcript.scrollTop;
      updateJump();
    }

    onEvent(v) {
      switch (v.type) {
        case 'hello':
          if (v.cwd) {
            S.helloCwd = v.cwd;
            if (!this.cwd) { this.cwd = v.cwd; renderHeader(); }
          }
          break;
        case 'sessions':
          // `complete: false` means the store could not be read at all; an empty
          // list there must not be read as "every file was deleted".
          S.sessions = Array.isArray(v.items) ? v.items : [];
          {
            // Only a path the store listed before may be called lost: a new chat
            // whose file omp has not written yet is simply not listed yet.
            const seen = [...S.knownPaths].map((p) => chatId(p));
            const onDisk = S.sessions.map((s) => ({ ...s, path: chatId(s && s.path) }));
            const gone = new Set(window.Format.lostAfterScan(seen, onDisk, v.complete));
            if (v.complete !== false) {
              for (const s of S.sessions) if (s && s.path) S.knownPaths.add(s.path);
            }
            // A tab whose file the store no longer lists is still usable: the child
            // holds the transcript in memory and keeps appending. Mark it so the
            // rail warns instead of hiding it.
            for (const t of S.tabs) {
              if (!t.path || t.lost || !gone.has(chatId(t.path))) continue;
              t.lost = true;
              // Say it in the chat too: the rail badge is easy to miss and this is
              // the only warning before a restart takes the transcript.
              if (t.msgs.length) {
                t.addMsg({ role: 'notice', text: T('This chat is no longer on disk. The transcript above lives only in this browser tab — copy what you need before restarting omp-web.') });
              }
            }
            saveTabs();
          }
          if (pendingHash) {
            const pending = pendingHash;
            const target = S.sessions.find((s) => s.path && chatId(s.path).toLowerCase() === pending.toLowerCase());
            if (target) {
              pendingHash = '';
              const open = S.tabs.find((t) => t.path && samePath(t.path, target.path));
              if (open) activateTab(open.id);
              else {
                const cur = activeTab();
                if (cur && (cur.isUntouched() || cur.probe)) {
                  cur.load(target.path, target.cwd, target.title);
                  renderAll();
                  syncHash();
                } else {
                  createTab({ path: target.path, cwd: target.cwd, title: target.title });
                }
              }
            } else if (v.complete !== false) {
              pendingHash = '';
              const cur = activeTab();
              if (cur && cur.probe) {
                cur.probe = false;
                cur.send({ type: 'new', cwd: cur.cwd, args: cur.flags, parkedId: cur.serverId || null });
                saveTabs();
                renderAll();
              }
              syncHash();
            }
          }
          renderSessions();
          break;
        case 'session_started': {
          if (v.sid) this.serverId = v.sid;
          // An adopted parked child keeps the replayed transcript even on a fresh
          // page load: the server sends the backlog right after this event, and a
          // reset here would wipe it. Only a genuinely fresh child starts empty.
          const adopted = !!v.adopted;
          this.reconnecting = false;
          this._retryCount = 0;
          if (!adopted) {
            clearLiveTurn(this);
            this._turnActive = false;
            this.msgs = [];
            this.msgStart = null;
            this.path = null;
            // The title survives a fresh session: it is the same chat from the
            // reader's side, and the prompt-derived name must not fall back to
            // "New chat" while omp's own label is still on its way.
            this.done = false;
            this.unread = false;
            this.todo = [];
            this.attachments = [];
            // Never erase pending/queued prompts on a session reset: they are
            // the reader's unsent messages and are drained once the child is idle.
            this.queue = { steering: [], followUp: [], liveSteered: 0 };
            this.curA = this.curT = this.curTool = null;
            this.curTools = new Map();
            this.streamingMsgs = new Set();
            this.turnPlan = null;
            this.turnPlanSig = '';
            this.todoSig = '';
            saveTabs();
          } else {
            // The parked child continues the turn restored from the snapshot;
            // the server backlog applies on top of it.
            this._liveSnapshot = null;
          }
          this.busy = false;
          this.ready = false;
          this.offline = false;
          if (this === activeTab()) renderAll();
          else renderChrome();
          break;
        }
        case 'history':
          {
          // A short socket drop already has the whole turn on screen, and the
          // server replays what it missed; swapping in the history would drop the
          // partial reply it never wrote to disk. A real reload has no DOM to keep.
          const keep = this.reconnecting && v.adopted;
          this.reconnecting = false;
          this._retryCount = 0;
          if (keep) { if (v.path) this.path = v.path; break; }
          if (Array.isArray(v.messages)) {
            const base = v.messages.map((m) => ({ ...m }));
            const snap = v.adopted ? this._liveSnapshot : null;
            let merged = false;
            let offset = 0;
            if (snap) {
              const snapMsgs = snapshotMsgs(snap);
              const first = snapMsgs[0];
              let cut = base.length;
              if (first && first.role === 'user') {
                const head = String(first.text || '').trim();
                for (let i = base.length - 1; i >= 0; i -= 1) {
                  if (base[i].role === 'user' && String(base[i].text || '').trim() === head) { cut = i; break; }
                }
              }
              this.msgs = base.slice(0, cut).concat(snapMsgs);
              offset = cut;
              merged = true;
            } else {
              this.msgs = base;
            }
            this.msgStart = historyWindowStart(this.msgs, this.msgs.length, INITIAL_HISTORY);
            this.curA = this.curT = this.curTool = null;
            this.curTools = new Map();
            this.streamingMsgs = new Set();
            this.turnPlan = null;
            this.turnPlanSig = '';
            this.todoSig = '';
            this.stick = merged ? snap.stick !== false : true;
            this._pinTurn = false;
            this.turnUser = null;
            this._historyOpen = !merged;
            this._userInteracted = false;
            if (v.path) this.path = v.path;
            if (v.title) this.title = normalizeTitle(v.title);
            titleFromPrompt(this);
            if (this === activeTab()) renderTranscript();
            if (merged) {
              restoreSnapshotPointers(this, snap, this.msgs, offset);
              this.busy = !!snap.busy;
              this.done = false;
              this._liveSnapshot = null;
            } else {
              this._liveSnapshot = null;
              this._turnActive = false;
              clearLiveTurn(this);
            }
            // The plan has no stored history row: draw it here, under the newest
            // prompt, so a reload shows the card the live page showed.
            if (this.todo && this.todo.length && this.msgs.length) this.showPlan(this.todo);
            renderChrome();
          }
          break;
          }
        case 'session':
          let metaChanged = false;
          if (v.path && v.path !== this.path) {
            // The queue is keyed by path: an unsaved chat that just got its file
            // migrates its queue from the per-tab key to the path key and drops
            // the old one, or a reload would find it at the wrong key.
            this.path = v.path;
            saveQueue(this);
            saveLiveTurn(this);
            saveTabs();
            if (this === activeTab()) syncHash();
            metaChanged = true;
            // A rename typed before the file existed had nowhere to go; write it now.
            if (this.pendingTitle) {
              this.send({ type: 'rename', path: v.path, title: this.pendingTitle });
            }
          }
          // A pending rename wins over the label the scan derived from the first
          // prompt; the rename response clears it.
          const incomingTitle = normalizeTitle(v.title);
          if (incomingTitle && incomingTitle !== this.title && !this.pendingTitle && !this._titleLock) {
            this.title = incomingTitle;
            metaChanged = true;
          } else if (!incomingTitle && (this.title === 'Untitled' || this.title === 'New chat')) {
            this.title = '';
            metaChanged = true;
          }
          if (v.cwd) this.cwd = v.cwd;
          if (v.thread) this.thread = v.thread;
          if (v.model) this.model = v.model;
          if (v.modelId) this.modelId = v.modelId;
          if (Array.isArray(v.efforts)) {
            this.efforts = v.efforts;
            const cur = v.effort || '';
            this.effort = this.efforts.includes(cur) ? cur : (this.efforts.includes('auto') ? 'auto' : (this.efforts[0] || ''));
          } else {
            this.effort = v.effort || '';
          }
          if (typeof v.fast === 'boolean') this.fast = v.fast;
          if (typeof v.fastEnabled === 'boolean') this.fastEnabled = v.fastEnabled;
          if (typeof v.slow === 'boolean') this.slow = v.slow;
          if (typeof v.slowSupported === 'boolean') this.slowSupported = v.slowSupported;
          if (typeof v.autoCompaction === 'boolean') this.autoCompaction = v.autoCompaction;
          if (typeof v.autoRetry === 'boolean') this.autoRetry = v.autoRetry;
          if (v.steeringMode) this.steeringMode = v.steeringMode;
          if (v.followUpMode) this.followUpMode = v.followUpMode;
          if (v.interruptMode) this.interruptMode = v.interruptMode;
          if ('goal' in v) this.goal = v.goal;
          this.tokens = Number(v.tokens) || 0;
          this.window = Number(v.window) || 0;
          if (Array.isArray(v.todo)) {
            const sig = JSON.stringify(v.todo);
            if (sig !== this.todoSig) {
              this.todoSig = sig;
              // One card, wherever the current prompt is: live and replayed must
              // agree, and a finished turn must not adopt the next turn's plan.
              // On a fresh page get_state can arrive before history; the plan is
              // then drawn when history lands, from `this.todo`.
              if (v.todo.length && this.msgs.length) this.showPlan(v.todo);
            }
            this.todo = v.todo;
          }
          if (v.queue) {
            this.queue = {
              steering: Array.isArray(v.queue.steering) ? v.queue.steering : [],
              followUp: Array.isArray(v.queue.followUp) ? v.queue.followUp : [],
              liveSteered: Number(v.queue.liveSteered) || 0,
            };
          }
          if (this.path && !S.sessions.some((s) => samePath(s.path, this.path))) this.send({ type: 'list' });
          if (this === activeTab()) { renderHeader(); renderActivity(); renderQueue(); renderGoal(); }
          if (metaChanged) { renderChrome(); renderSessions(); }
          break;
        case 'ready':
          this.ready = true;
          this.offline = false;
          this.reconnecting = false;
          this._retryCount = 0;
          this._resumeQueue = false;
          renderAll();
          setTimeout(() => drainPending(this), 0);
          break;
        case 'reattached':
          this.reconnecting = false;
          this._retryCount = 0;
          this.ready = true;
          this.offline = false;
          this.busy = !!v.busy;
          if (this.busy) {
            this._turnActive = true;
            this.turnStart = Number(v.startedAt) || this.turnStart || Date.now();
          }
          // A replayed turn that is already over satisfies a restored queue now;
          // a running one waits for its prompt_result/session_settled.
          this._resumeQueue = false;
          if (!this.busy) setTimeout(() => drainPending(this), 0);
          renderAll();
          break;
        case 'prompt_sent':
          this.busy = true;
          this.done = false;
          this.ready = true;
          this._turnActive = true;
          renderChrome();
          renderHeader();
          renderComposer();
          updatePending();
          // Ask for the session list so this chat appears in the rail while it runs.
          this.send({ type: 'list' });
          renderSessions();
          break;
        case 'turn_start':
        case 'agent_start':
          this.busy = true;
          this.done = false;
          this._turnActive = true;
          renderChrome();
          renderHeader();
          renderSessions();
          renderComposer();
          updatePending();
          this.send({ type: 'list' });
          break;
        case 'uploaded': {
          const a = this.attachments.find((x) => x.id === v.id);
          if (a) {
            a.status = 'ready';
            a.path = v.path;
            a.cachePath = v.path;
            a.mime = v.mime || a.mime;
          } else {
            // The X was clicked while this upload was in flight: the pending
            // attachment is already gone, so remove the cache file immediately.
            this.send({ type: 'delete_upload', path: v.path });
          }
          if (this === activeTab()) renderAttachments();
          break;
        }
        case 'uploads_cleaned': {
          const id = this._pendingCloseTab;
          this._pendingCloseTab = null;
          if (id) closeTab(id, true);
          break;
        }
        case 'upload_failed': {
          const a = this.attachments.find((x) => x.id === v.id);
          if (a) { a.status = 'error'; a.error = v.message || 'upload failed'; }
          if (this === activeTab()) renderAttachments();
          ghost(v.message || T('Upload failed'));
          break;
        }
        case 'path_attached': {
          const current = S.pathPending === v.id;
          if (current) S.pathPending = null;
          if (this.attachments.length >= MAX_ATTACHMENTS) {
            const message = T('Up to {0} files per message', { 0: MAX_ATTACHMENTS });
            if (current && $('pathHint')) $('pathHint').textContent = message;
            else ghost(message);
            if (current && S.modalKind === 'path') closeModal();
            break;
          }
          {
            const name = String(v.name || 'file');
            const mime = v.isDir ? '' : imageNameMime(name);
            this.attachments.push({
              id: v.id, name, mime: mime || 'application/octet-stream',
              size: Number(v.size) || 0, kind: mime ? 'image' : 'file', status: 'ready',
              path: String(v.path || ''), isDir: !!v.isDir,
            });
          }
          if (this === activeTab()) renderAttachments();
          // A stale reply (modal already closed or reopened) must not close the
          // dialog the user is working in now.
          if (current && S.modalKind === 'path') closeModal();
          break;
        }
        case 'path_attach_failed': {
          const current = S.pathPending === v.id;
          if (current) S.pathPending = null;
          const hint = $('pathHint');
          const message = pathErrorText(v);
          if (current && S.modalKind === 'path' && hint) {
            hint.textContent = message;
            hint.title = String(v.message || '');
            $('pathGo')?.removeAttribute('disabled');
          } else {
            ghost(message);
          }
          break;
        }
        case 'commands':
          this.commands = Array.isArray(v.commands) ? v.commands : [];
          if (this === activeTab()) {
            if (S.settingsOpen) renderSettingsCommands();
            drawPalette();
          }
          break;
        case 'command_output':
          if (v.text) this.addMsg({ role: 'command', text: String(v.text), name: this._lastCommand || '' });
          break;
        case 'goal_result':
          if (!v.ok) ghost(String(v.message || T('Goal action failed')));
          else if (this === activeTab()) renderGoal();
          break;
        case 'goal_updated': {
          const prev = goalFacts(this.goal);
          const nextRaw = v.state || (v.goal ? { enabled: true, goal: v.goal } : null);
          const next = goalFacts(nextRaw);
          const event = goalEventFor(prev, next);
          this.goal = nextRaw;
          if (next && this.goalCompose) {
            this.goalCompose = false;
            if (this === activeTab()) renderComposer();
          }
          if (event) addGoalEventMsg(this, event, next || prev);
          if (this === activeTab()) renderGoal();
          break;
        }
        case 'subagents':
          this.subagents = new Map();
          for (const item of Array.isArray(v.subagents) ? v.subagents : []) {
            const id = item.id || item.progress?.id;
            if (id) this.subagents.set(id, { ...item, id });
          }
          if (this === activeTab()) renderTasks();
          break;
        case 'subagent_lifecycle': {
          const p = v.payload || {};
          if (!p.id) break;
          const old = this.subagents.get(p.id) || {};
          const terminal = ['completed', 'failed', 'aborted'].includes(p.status);
          this.subagents.set(p.id, {
            ...old,
            ...p,
            id: p.id,
            status: terminal ? p.status : (old.status && old.status !== 'started' ? old.status : 'running'),
            done: terminal,
            lastUpdate: Date.now(),
          });
          if (this === activeTab()) renderTasks();
          break;
        }
        case 'subagent_progress': {
          const p = v.payload || {};
          const pr = p.progress || {};
          const id = pr.id || p.id;
          if (!id) break;
          const old = this.subagents.get(id) || {};
          this.subagents.set(id, {
            ...old,
            id,
            index: pr.index ?? p.index ?? old.index,
            agent: p.agent || old.agent || 'task',
            description: pr.description || old.description || '',
            task: p.task || old.task || '',
            assignment: p.assignment || old.assignment || '',
            status: pr.status || old.status || 'running',
            detached: p.detached ?? old.detached,
            sessionFile: p.sessionFile || old.sessionFile,
            progress: pr,
            lastUpdate: Date.now(),
          });
          if (this === activeTab()) renderTasks();
          break;
        }
        case 'prompt_local':
          this.busy = false;
          this.ready = true;
          this.done = true;
          this._turnActive = false;
          clearLiveTurn(this);
          this.finishTools();
          renderAll();
          setTimeout(() => drainPending(this), 0);
          break;
        case 'prompt_failed':
          this.busy = false;
          this._lastCommand = '';
          this._turnActive = false;
          clearLiveTurn(this);
          this.finishTools();
          this.addMsg({ role: 'notice', text: v.message || T('omp cannot run this command.') });
          renderAll();
          setTimeout(() => drainPending(this), 0);
          break;
        case 'context_cleared':
          this._turnActive = false;
          clearLiveTurn(this);
          this.msgs = [];
          this.streamingMsgs.clear();
          this.pending = [];
          saveQueue(this);
          this.queue = { steering: [], followUp: [], liveSteered: 0 };
          this.closeText();
          if (this === activeTab()) renderTranscript();
          ghost(T('Context cleared'));
          break;
        case 'session_info_update':
          if (v.title) { this.title = v.title; renderChrome(); renderHeader(); renderSessions(); }
          break;
        case 'model_changed':
        case 'model_change': {
          const to = eventModelName(v.model ?? v.modelId ?? v.newModel ?? v.modelName);
          if (to) this.modelId = to;
          // Paseo/OMP keeps model changes in the agent controls: refresh state so
          // the header pill updates, without adding a transcript event row.
          if (this.connected) this.send({ type: 'state' });
          break;
        }
        case 'thinking_level_changed':
        case 'thinking_level_change': {
          const to = String(v.configured ?? v.thinkingLevel ?? v.level ?? '').trim();
          if (!to) break;
          this.effort = to;
          if (this === activeTab()) renderHeader();
          break;
        }
        case 'auto_compaction_start':
        case 'compaction_start':
        case 'manual_compaction_start':
          this._compactionOpen = true;
          if (this.busy) {
            this.turnStep = T('Compacting context…');
            this.turnPreview = '';
            if (this === activeTab()) updatePending();
          }
          break;
        case 'auto_compaction_end':
        case 'compaction_end':
        case 'manual_compaction_end':
          this._compactionOpen = false;
          if (this.busy && this.turnStep === T('Compacting context…')) {
            this.turnStep = T('Thinking…');
            this.turnPreview = '';
          }
          if (v.result != null && !v.aborted && !v.error && !v.errorMessage && !v.skipped) {
            this.addCompactionEvent(compactionSummary(v));
          }
          break;
        case 'compaction':
          this._compactionOpen = false;
          if (this.busy && this.turnStep === T('Compacting context…')) {
            this.turnStep = T('Thinking…');
            this.turnPreview = '';
          }
          this.addCompactionEvent(compactionSummary(v));
          break;
        // Control/telemetry events stay out of the transcript (Paseo OMP adapter
        // ignores them; model/effort/tier already update the header or settings).
        case 'service_tier_change':
        case 'ttsr_injection':
        case 'ttsr_triggered':
        case 'mode_change':
        case 'custom':
          break;
        case 'notice': {
          const level = ['info', 'warning', 'error'].includes(v.level) ? v.level : 'info';
          const text = String(v.message ?? v.text ?? '').trim();
          if (!text) break;
          this.addMsg({ role: 'notification', level, text });
          break;
        }
        case 'auto_retry_start':
          this.handleRetryStart(v);
          break;
        case 'auto_retry_end':
          this.handleRetryEnd(v);
          break;
        case 'retry_fallback_applied':
          this.handleFallbackApplied(v);
          break;
        case 'retry_fallback_succeeded':
          this.handleFallbackSucceeded(v);
          break;
        case 'message_start':
          this._turnActive = true;
          if (v.message && v.message.role === 'assistant') {
            finishStreaming(this.curA);
            this.curA = this.curT = null;
          }
          break;
        case 'message_end':
          if (v.message && v.message.role === 'assistant') {
            this._turnActive = true;
            finishStreaming(this.curA);
          } else if (v.message && v.message.role === 'custom') {
            this.handleCustomMessage(v.message);
          }
          break;
        case 'message_update': {
          this._turnActive = true;
          const e = v.assistantMessageEvent || {};
          const idx = e.contentIndex ?? 0;
          const part = (e.partial && e.partial.content && e.partial.content[idx]) || {};
          const kind = part.type || e.type || '';
          const content = e.content;
          const delta = e.delta;
          if (kind === 'thinking' || kind === 'reasoning') {
            const key = `${idx}:thinking`;
            if (!this.curT || this.curT.key !== key) {
              if (this.curT) paintMsg(this.curT);
              finishStreaming(this.curA);
              this.curA = null;
              this.turnStep = T('Thinking…');
              this.curT = this.addMsg({ role: 'thinking', text: '', key, live: true });
            }
            if (content != null) this.curT.text = String(content);
            else if (delta != null) this.curT.text += delta;
            this.turnPreview = latestLine(this.curT.text);
            schedulePaint(this.curT);
            updatePending();
          } else if (kind === 'text') {
            const key = `${idx}:text`;
            if (!this.curA || this.curA.key !== key) {
              // A second text part in one assistant message ends the first one;
              // otherwise its cursor keeps blinking under the new text.
              finishStreaming(this.curA);
              this.curA = null;
              if (this.curT) { this.curT.live = false; this.curT.open = false; paintMsg(this.curT); }
              this.turnStep = T('Writing…');
              this.turnPreview = '';
              this.curA = this.addMsg({ role: 'assistant', text: '', key, streaming: true, _shown: 0 });
              this.streamingMsgs.add(this.curA);
            }
            if (content != null) this.curA.text = String(content);
            else if (delta != null) this.curA.text += delta;
            scheduleStreamTick();
            updatePending();
          } else if (kind === 'thinking_end' && this.curT) {
            this.curT.live = false;
            this.curT.open = false;
            paintMsg(this.curT);
            this.curT = null;
          }
          break;
        }
        case 'tool_execution_start': {
          this._turnActive = true;
          this.closeText();
          if (v.toolName === 'goal') { this.turnStep = T('Goal mode…'); break; }
          const a = v.args || {};
          const hint = ['command', 'path', 'pattern', 'query', 'description']
            .map((k) => a[k]).find((x) => typeof x === 'string') || '';
          this.turnStep = T('Running {0}…', { 0: v.toolName || 'tool' });
          this.turnPreview = hint;
          const toolId = v.toolCallId || `tool-${this.msgs.length}`;
          const tool = this.addMsg({
            role: 'tool',
            id: toolId,
            name: v.toolName || 'tool',
            hint,
            detail: '',
            images: [],
            done: false,
            failed: false,
          });
          this.curTools.set(toolId, tool);
          this.curTool = tool;
          if (this === activeTab()) { renderActivity(); updatePending(); this.follow(false); }
          renderChrome();
          break;
        }
        case 'tool_execution_update': {
          this._turnActive = true;
          if (v.toolName === 'goal') break;
          const tool = (v.toolCallId && this.curTools.get(v.toolCallId)) || this.curTool;
          if (tool && v.partialResult != null) {
            tool.detail = toolText(v.partialResult);
            const imgs = toolImages(v.partialResult);
            if (imgs.length) tool.images = imgs;
            this.turnPreview = latestLine(tool.detail) || this.turnPreview;
            schedulePaint(tool);
            updatePending();
          }
          break;
        }
        case 'tool_execution_end': {
          this._turnActive = true;
          if (v.toolName === 'goal') {
            this.turnStep = T('Thinking…');
            this.turnPreview = '';
            renderActivity();
            updatePending();
            break;
          }
          const key = v.toolCallId;
          const tool = (key && this.curTools.get(key))
            || [...this.curTools.values()].find((m) => m.name === v.toolName)
            || this.curTool;
          if (tool) {
            tool.done = true;
            tool.failed = !!v.isError;
            if (v.result != null && v.result !== '') {
              tool.detail = toolText(v.result);
              const imgs = toolImages(v.result);
              if (imgs.length) tool.images = imgs;
            }
            if (key) this.curTools.delete(key);
            for (const [id, m] of this.curTools) if (m === tool) this.curTools.delete(id);
            if (this.curTool === tool) this.curTool = null;
            this.turnStep = T('Thinking…');
            this.turnPreview = '';
            paintMsg(tool);
            renderActivity();
            updatePending();
            this.follow(false);
          }
          break;
        }
        case 'prompt_result': {
          if (v.id && v.id === S.modelRefreshId) {
            clearTimeout(S.modelRefreshTimer);
            S.modelRefreshId = '';
            S.modelRefreshing = '';
            renderModelList();
            this.send({ type: 'models', query: S.modelQuery });
            break;
          }
          // A steered continuation (an extension sending with `triggerTurn`) runs
          // after this event, so `sessionSettled:false` is not the end of the chat.
          // Treating it as one left the page on "replying" after the chat was done.
          if (v.sessionSettled === false) break;
          // A turn can also end without a visible answer: an error, or omp's own
          // abort (a timeout, a provider that gave up). Showing the usual "done"
          // makes that look like the agent finished on purpose — the reported
          // "the chat stops by itself". Say what happened instead.
          this._turnError = v.status && v.status !== 'completed' ? (v.status === 'aborted' ? 'aborted' : 'error') : '';
          if (v.status && v.status !== 'completed') {
            const err = v.error || {};
            const why = [err.message, err.code, v.status === 'aborted' ? T('interrupted') : '']
              .filter(Boolean).join(' · ');
            this.addMsg({ role: 'notice', text: why || T('The turn ended without an answer.') });
          }
          this.closeText();
          this.finishTools();
          // The chime is unconditional: it is the completion signal, not a
          // "you missed it" signal. Only the banner depends on being away.
          playDoneSound();
          const seen = turnInView(this);
          this.busy = false;
          this._turnActive = false;
          clearLiveTurn(this);
          this._activityBox = null;
          this._lastActivityEl = null;
          if (this.turnStart) {
            const completedAt = Date.now();
            const elapsed = Math.max(0, completedAt - this.turnStart);
            if (this.turnUser) this.turnUser.elapsedMs = elapsed;
            finishTurnFooter(this, elapsed, completedAt, this._turnError || '');
          }
          this.ready = true;
          this.done = true;
          if (!seen) {
            this.unread = true;
            if (turnHidden()) maybeNotify(this);
            else if (this !== activeTab()) ghost(T('«{0}» replied', { 0: titleText(this.title, this.path) }));
          }
          renderChrome();
          renderHeader();
          renderSessions();
          renderComposer();
          if (this === activeTab()) this.follow(false);
          renderActivity();
          updatePending();
          this.send({ type: 'list' });
          setTimeout(() => drainPending(this), 50);
          break;
        }
        // The engine's own idle signal. `prompt_result` can arrive before a
        // steered continuation still runs, so this is what proves the chat is done.
        case 'session_settled': {
          if (!this.busy) break;
          this._turnActive = false;
          clearLiveTurn(this);
          this.closeText();
          this.finishTools();
          // The chime is unconditional: it is the completion signal, not a
          // "you missed it" signal. Only the banner depends on being away.
          playDoneSound();
          const seen = turnInView(this);
          this.busy = false;
          this._activityBox = null;
          this._lastActivityEl = null;
          if (this.turnStart) {
            const completedAt = Date.now();
            const elapsed = Math.max(0, completedAt - this.turnStart);
            if (this.turnUser) this.turnUser.elapsedMs = elapsed;
            finishTurnFooter(this, elapsed, completedAt, this._turnError || '');
          }
          this.ready = true;
          this.done = true;
          if (!seen) {
            this.unread = true;
            if (turnHidden()) maybeNotify(this);
            else if (this !== activeTab()) ghost(T('«{0}» replied', { 0: titleText(this.title, this.path) }));
          }
          renderChrome();
          renderHeader();
          renderSessions();
          renderComposer();
          if (this === activeTab()) this.follow(false);
          renderActivity();
          updatePending();
          this.send({ type: 'list' });
          setTimeout(() => drainPending(this), 50);
          break;
        }
        case 'queue_update':
          this.queue = {
            steering: Array.isArray(v.steering) ? v.steering : [],
            followUp: Array.isArray(v.followUp) ? v.followUp : [],
            liveSteered: Number(v.liveSteered) || 0,
          };
          if (this === activeTab()) renderQueue();
          break;
        case 'available_commands_update':
          this.commands = Array.isArray(v.commands) ? v.commands : [];
          if (this === activeTab()) drawPalette();
          break;
        case 'models': {
          S.modelRows = Array.isArray(v.rows) ? v.rows : [];
          renderProviders();
          // Rows are per session, so a late reply for a tab that is no longer
          // active must not repaint (or re-centre) the picker of the new one.
          if (!S.modelListOpen || this !== activeTab()) break;
          S.models = Array.isArray(v.rows) ? v.rows : [];
          S.modelTotal = Number(v.total) || S.models.length;
          S.modelsLoading = false;
          if (S.modelFollowCurrent) {
            const current = S.models.findIndex((r) => r.current === true);
            if (current >= 0) S.modelIndex = current;
            S.modelFollowCurrent = false;
          }
          S.modelIndex = Math.min(S.modelIndex, Math.max(0, S.models.length - 1));
          renderModelList();
          break;
        }
        case 'models_refresh_failed':
          if (v.id && v.id === S.modelRefreshId) {
            clearTimeout(S.modelRefreshTimer);
            S.modelRefreshId = '';
            S.modelRefreshing = '';
            renderModelList();
          }
          ghost(String(v.message || T('Refresh failed')));
          break;
        case 'update':
          S.update = v;
          renderHeader();
          renderUpdateEntry();
          if (v.available) ghost(T('Update available: v{0}', {0: v.latest}));
          if (S.modalKind === 'update') renderUpdateModal();
          break;
        case 'update_progress':
          // The run reports its position from the server; the rail owns the bar
          // and the modal shows the live step/percent while it is open.
          if (!S.updating) S.updating = 'all';
          S.updateRestart = false;
          S.updateProgress = {
            pct: Math.max(0, Math.min(100, Number(v.pct) || 0)),
            step: String(v.step || ''),
            line: String(v.line || ''),
          };
          renderUpdateEntry();
          renderHeader();
          refreshUpdateModalProgress();
          break;
        case 'update_result': {
          closeModal();
          S.updating = '';
          S.updateProgress = null;
          if (v.ok) {
            if (S.update) S.update = { ...S.update, available: false };
            S.updateRestart = !v.restart;
            if (v.restart) S.pendingReload = true;
          }
          renderUpdateEntry();
          renderHeader();
          if (v.ok) {
            // A restart skipped because a turn is still open leaves an explicit
            // button instead of a toast the reader can miss.
            const detail = String(v.detail || '').trim();
            ghost(detail || (v.restart
              ? T('Updated — omp-web was restarted')
              : T('Updated — restart omp-web to use the new version')));
            // Ask again so "update available" cannot stay on screen after the update
            // it was reporting: the badge and the modal must show the new state.
            const tab = activeTab() || S.tabs[0];
            if (tab) setTimeout(() => tab.send({ type: 'update_check' }), 500);
          } else {
            const detail = String(v.detail || '').trim().replace(/^Update failed:\s*/i, '');
            ghost(`${T('Update failed')}${detail ? `: ${detail}` : ''}`);
          }
          break;
        }
        case 'restart_result': {
          if (v.ok) {
            S.pendingReload = true;
            S.updateRestart = false;
            S.updating = '';
            S.updateProgress = null;
            if (S.modalKind === 'update') closeModal();
            renderUpdateEntry();
            renderHeader();
            ghost(T('Restarting omp-web…'));
          } else {
            ghost(String(v.detail || T('Could not restart omp-web right now.')));
          }
          break;
        }
        case 'dirs':
          S.dirs = v;
          renderFolderList();
          break;
        case 'settings': {
          const op = String(v.op || '');
          if (v.ok === false) break;
          S.integrations = S.integrations || {};
          S.integrations[op] = v;
          renderIntegrations();
          break;
        }
        case 'panel': {
          const op = String(v.op || '');
          if (v.ok === false) {
            if (op === 'files') renderFileList([]);
            else if (op === 'diff') renderDiffPanel([], '');
            else if (op === 'file') showFilePanel(v);
            else if (op === 'reveal') ghost(String(v.error || T('Could not reveal the file.')));
            break;
          }
          if (op === 'files') {
            const list = Array.isArray(v.files) ? v.files : [];
            const prev = S.files && S.files.selected;
            const requested = S.files && S.files.requestedFile;
            const selected = prev && (list.includes(prev) || prev === requested) ? prev : null;
            const pendingLine = S.files && S.files.pendingLine;
            S.files = { cwd: this.cwd || '', list, selected, requestedFile: requested, pendingLine };
            renderFileList(list);
            if (!selected) hideFilePanel();
            if (fileMenu.open) renderFileMenu();
            if (cmdEl) refreshPaletteItems();
          }
          else if (op === 'diff') {
            renderDiffPanel(Array.isArray(v.files) ? v.files : [], String(v.patch || ''));
          } else if (op === 'file') {
            showFilePanel(v);
          }
          break;
        }
        case 'ps_list_result':
        case 'ps_logs_result':
        case 'ps_action_result':
          psHandleEvent(v);
          break;
        case 'renamed':
          S.sessions = S.sessions.map((s) => samePath(s.path, v.path) ? { ...s, title: v.title } : s);
          // The reply lands on whichever socket sent the rename; apply it to the
          // tab that owns that path, never to the connection's active chat.
          for (const t of S.tabs) {
            if (!samePath(t.path, v.path)) continue;
            if (v.title) { t.title = v.title; t._titleLock = v.title; }
            t.pendingTitle = '';
          }
          if (samePath(this.path, v.path)) {
            if (v.title) { this.title = v.title; this._titleLock = v.title; }
            this.pendingTitle = '';
          }
          renderSessions();
          renderChrome();
          renderHeader();
          this.send({ type: 'list' });
          break;
        case 'trashed':
          S.sessions = S.sessions.filter((s) => !samePath(s.path, v.path));
          const hit = S.tabs.find((t) => samePath(t.path, v.path));
          if (hit) closeTab(hit.id, true);
          renderSessions();
          break;
        case 'unresumable': {
          // The file cannot be resumed at all.
          this.ready = false;
          this.offline = true;
          if (v.code === 'missing' && this.msgs.length) {
            // The transcript is on screen but the file is gone: this tab holds the
            // only copy. Spawning `new` here would clear it through session_started
            // and silently erase the conversation, so keep it, mark it, and let the
            // user copy it out. Close the chat to start over.
            this.lost = true;
            this.addMsg({
              role: 'notice',
              text: T('This chat is no longer on disk. The transcript above lives only in this browser tab — copy what you need before restarting omp-web.'),
            });
            saveTabs();
            renderAll();
            break;
          }
          // Drop the path first, or every reload restores the same tab and repeats
          // this.
          this.path = null;
          saveTabs();
          if (v.code === 'missing') {
            // A chat that never reached the disk has no transcript to lose: it
            // was empty. Restart it in the same folder silently instead of
            // claiming something is broken.
            this.offline = false;
            this.send({ type: 'new', cwd: this.cwd, args: this.flags });
            renderAll();
            break;
          }
          this.addMsg({ role: 'notice', text: String(v.message || T('This session cannot be resumed.')), retry: true });
          renderAll();
          break;
        }
        case 'eof': {
          this.offline = true;
          this.ready = false;
          this.busy = false;
          this._turnActive = false;
          clearLiveTurn(this);
          this.closeText();
          this.finishTools();
          // A refused resume (corrupt header, missing model) exits in
          // milliseconds; the bridge now forwards why, so say it and offer a way
          // forward instead of stranding the tab on a dead composer.
          const reason = String(v.reason || '').trim();
          this.addMsg({
            role: 'notice',
            text: reason ? T('omp exited: {0}', { 0: reason }) : T('omp exited — start a new chat.'),
            retry: true,
          });
          renderAll();
          break;
        }
        case 'error':
          this._turnActive = false;
          clearLiveTurn(this);
          this.addMsg({ role: 'notice', text: v.message || 'omp error' });
          // A spawn failure never sends `ready`; without this the composer stays
          // "omp is starting…" and Enter does nothing for the rest of the tab.
          if (!this.ready) this.offline = true;
          renderAll();
          break;
        case 'extension_ui_request':
          // omp blocks on these (a tool approval is a `select`), so every one must
          // be answered or the turn hangs until its own timeout. Chrome owns those.
          if (v.method === 'notify') { if (v.notifyType !== 'info') ghost(v.message); break; }
          if (v.method === 'cancel') { closeUiPrompt(v.targetId); break; }
          if (['select', 'confirm', 'input', 'editor', 'ask', 'form'].includes(v.method)) {
            promptUi(this, v);
            break;
          }
          if (v.method === 'open_url' && v.url) { window.open(v.url, '_blank', 'noopener'); break; }
          this.send({ type: 'ui_response', request: { type: 'extension_ui_response', id: v.id, cancelled: true } });
          break;
        default:
          // Unsupported runtime events (retry telemetry, unknown/custom engine
          // events) are dropped, matching Paseo's OMP adapter. A visible row per
          // unknown event flooded the chat without giving the reader an action.
          break;
      }
    }

    closeText() {
      finishStreaming(this.curA);
      // A thinking block that ends because the model started writing must stop
      // looking live; otherwise its spinner keeps breathing forever.
      if (this.curT && this.curT.live) {
        this.curT.live = false;
        paintMsg(this.curT);
      }
      this.curA = null;
      this.curT = null;
      this.curTool = null;
    }

    finishTools() {
      for (const m of this.msgs) {
        if (m.role === 'tool' && !m.done) {
          m.done = true;
          paintMsg(m);
        }
      }
      this.curTools.clear();
      this.curTool = null;
    }
  }

  function activeTab() {
    return S.tabs.find((t) => t.id === S.activeId) || null;
  }

  let booting = false;

  function createTab(opts = {}) {
    if (!booting && pendingHash) pendingHash = '';
    const existing = opts.path && S.tabs.find((t) => samePath(t.path, opts.path));
    if (existing) { activateTab(existing.id); return existing; }
    if (!opts.path && !opts.flags) opts = { ...opts, flags: sessionFlags() };
    const t = new ChatTab(opts);
    S.tabs.push(t);
    S.activeId = t.id;
    if (opts.cwd) { S.prefs.lastFolder = opts.cwd; savePrefs(); }
    pruneChats(t.id);
    if (!booting) saveTabs();
    renderAll();
    syncHash();
    sideRefresh();
    setTimeout(() => input.focus(), 0);
    return t;
  }

  // One chat is visible at a time. A background chat is only worth keeping while
  // it is still replying (its child keeps streaming, its socket stays up) or
  // still settling; anything idle is closed so switching never leaves unused omp
  // children behind. A draft on a saved chat survives (drafts are keyed by path).
  function pruneChats(keepId) {
    // Booting restores several chats on purpose (one visible, others replying).
    if (booting) return;
    for (const t of [...S.tabs]) {
      // A tab restored from localStorage has not reached the server yet, so its
      // live state is unknown: closing it now would kill a turn still running.
      if (t.id === keepId || t.busy || t.reconnecting || !t.connected) continue;
      // A lost tab's transcript exists only in this page: closing it destroys the
      // last copy, so it stays until the user closes it explicitly.
      if (t.lost) continue;
      // Queued prompts belong to this tab until they are sent or removed; closing
      // it while switching chats would silently drop them from the queue.
      if (t.pending.length) continue;
      // Text typed, or files attached, in a chat that never reached disk has
      // nowhere to be restored from, so that chat stays until it is sent or cleared.
      if (!t.path && (t.draft || t.attachments.length)) continue;
      closeTab(t.id);
    }
  }

  function activateTab(id, focusComposer = true) {
    pendingHash = '';
    if (S.activeId === id) return;
    S.activeId = id;
    const t = activeTab();
    if (t) t.unread = false;
    pruneChats(id);
    saveTabs();
    closeMobileRail();
    closeOverlays();
    renderAll();
    syncHash();
    if (focusComposer) setTimeout(() => input.focus(), 0);
  }

  function closeTab(id, force = false) {
    const i = S.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const t = S.tabs[i];
    t.closed = true;
    // A closed chat's queued prompts must not come back if the same file reopens.
    t.pending = [];
    saveQueue(t);
    clearLiveTurn(t);
    try { t.ws && t.ws.close(); } catch {}
    S.tabs.splice(i, 1);
    if (S.activeId === id) {
      const next = S.tabs[Math.max(0, i - 1)] || S.tabs[0];
      S.activeId = next ? next.id : null;
    }
    if (!S.tabs.length) createTab({ cwd: S.prefs.lastFolder || S.helloCwd });
    else { renderAll(); syncHash(); }
    saveTabs();
  }

  function openSession(s) {
    pendingHash = '';
    closeMobileRail();
    // A synthetic rail row belongs to a tab with no scannable file (no name yet,
    // a file not listed while replying, or one that disappeared). Opening it must
    // focus that tab; resuming its pseudo-path would spawn or fail.
    if (s.synthetic) {
      const live = tabForSynthetic(s);
      if (live) activateTab(live.id);
      return;
    }
    const open = S.tabs.find((t) => sameSession(t, s));
    if (open) { activateTab(open.id); return; }
    const t = activeTab();
    if (t && t.isUntouched()) {
      t.load(s.path, s.cwd, s.title);
      renderAll();
      syncHash();
      return;
    }
    createTab({ path: s.path, cwd: s.cwd, title: s.title });
  }

  /* ── rendering ────────────────────────────────────────────────── */

  let streamEl = null;
  let roRaf = 0;
  // Pin before paint when content height changes: this is what prevents a
  // one-frame upward jump while activity rows grow or collapse.
  const transcriptRO = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (roRaf) return;
    roRaf = requestAnimationFrame(() => {
      roRaf = 0;
      syncOutlineWidth();
      const t = activeTab();
      if (!t) return;
      if (t._pinTurn) { pinTurn(t); return; }
      if (!t.stick) { updateJump(); return; }
      const max = transcript.scrollHeight - transcript.clientHeight;
      if (max > 0 && transcript.scrollTop < max - 1) {
        t._scrollGuardUntil = Math.max(t._scrollGuardUntil || 0, performance.now() + 100);
        t.programmaticScroll = true;
        transcript.scrollTop = max;
      }
      t.scrollTop = transcript.scrollTop;
      updateJump();
    });
  });
  // The viewport itself changes height when the composer grows or a soft
  // keyboard appears; observing only the message stream left the bottom clipped.
  if (transcriptRO) {
    transcriptRO.observe(transcript);
    transcriptRO.observe(transcriptWrap);
  }

  // Keep the newest prompt at the top with one viewport of room for the reply.
  // The spacer shrinks as the reply grows; once it is gone, normal follow takes over.
  // Reserve-a-viewport only makes sense while the turn is pinned. The moment the
  // reader scrolls, the spacer must shrink or it becomes scrollable dead air.
  function releasePin(t) {
    t._pinTurn = false;
    const spacer = document.getElementById('turnSpacer');
    if (spacer) spacer.style.height = '0px';
  }

  function pinTurn(t) {
    const inner = streamEl;
    if (!inner || !inner.isConnected) return;
    const user = [...inner.querySelectorAll('.msg.user')].pop();
    let spacer = document.getElementById('turnSpacer');
    if (!user) { if (spacer) spacer.remove(); return; }
    if (!spacer) {
      spacer = document.createElement('div');
      spacer.id = 'turnSpacer';
      spacer.className = 'turn-spacer';
      inner.appendChild(spacer);
    }
    const ir = inner.getBoundingClientRect();
    const ur = user.getBoundingClientRect();
    const top = ur.top - ir.top;
    const current = parseFloat(spacer.style.height) || 0;
    const below = inner.scrollHeight - current - (top + ur.height);
    const need = Math.max(0, transcript.clientHeight - below - 24);
    if (Math.abs(need - current) > 1) spacer.style.height = `${need}px`;
    // A prompt taller than the viewport fills it: reserving another viewport below
    // pushes the activity card — and its "Working" clock — off screen until the
    // answer grows. Nothing can be reserved and nothing can be pinned, so fall
    // straight through to normal follow, which keeps the live row visible.
    if (ur.height > transcript.clientHeight - 64) {
      spacer.style.height = '0px';
      t._pinTurn = false;
      t.stick = true;
      t.follow(true);
      return;
    }
    const next = Math.max(0, top - 16);
    if (Math.abs(transcript.scrollTop - next) > 1) {
      t.programmaticScroll = true;
      t._scrollGuardUntil = Math.max(t._scrollGuardUntil || 0, performance.now() + 100);
      transcript.scrollTop = next;
    }
    t.scrollTop = transcript.scrollTop;
    updateJump();
    if (need <= 0) {
      t._pinTurn = false;
      t.stick = true;
      t.follow(true);
    }
  }

  // ── workspace panel: Session / Files / Diffs ─────────────────────
  // The right rail keeps the session facts; the other two tabs read the working
  // folder straight from the host (read-only) so a chat shows what it changed.
  // Typing @ in the composer pulls the working folder's files (from the panel
  // command) into a picker and inserts the chosen path.
  let fileMenu = { open: false, start: 0, query: '', index: 0 };

  const SIDE_TABS = ['session', 'files', 'diff', 'tasks'];
  const sideBodyId = (name) => `side${name[0].toUpperCase()}${name.slice(1)}`;

  function activeSide() {
    return SIDE_TABS.includes(S.prefs.sideTab) ? S.prefs.sideTab : 'session';
  }

  function requestPanel(op, path) {
    const t = activeTab();
    if (!t) return;
    t.send({ type: 'panel', op, path: path || '', cwd: t.cwd || '' });
  }

  function setSideTab(name, reveal = false) {
    if (!SIDE_TABS.includes(name)) return;
    S.prefs.sideTab = name;
    savePrefs();
    for (const n of SIDE_TABS) $(sideBodyId(n)).classList.toggle('hidden', n !== name);
    for (const b of document.querySelectorAll('.side-tab')) b.classList.toggle('on', b.dataset.side === name);
    sideRefresh();
    if (reveal && innerWidth <= 1100) openMobilePanel();
  }

  // The dragon ring is a real path in pixel space: a rounded frame with a sine
  // offset along its normal, so it winds on every edge (a stretched filter/rect
  // flattened it). The bright head is a dash that travels the same path.
  const DRAGON_PAD = 9;

  function dragonPath(w, h, phase, frameInset) {
    const inset = frameInset || 2;
    const r = Math.min(13, Math.max(6, h / 2 - 3));
    const amp = Math.min(3.4, h / 10);
    const wave = 50;
    const ph = phase || 0;
    const x0 = inset;
    const y0 = inset;
    const x1 = w - inset;
    const y1 = h - inset;
    let d = '';
    let s = 0;
    const add = (x, y) => { d += `${d ? ' L' : 'M'} ${x.toFixed(2)} ${y.toFixed(2)}`; };
    const off = (dist) => amp * Math.sin((dist / wave) * Math.PI * 2 + ph);
    const line = (ax, ay, bx, by, nx, ny, len) => {
      const steps = Math.max(6, Math.round(len / 7));
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const o = off(s + len * t);
        add(ax + (bx - ax) * t + nx * o, ay + (by - ay) * t + ny * o);
      }
      s += len;
    };
    const corner = (cx, cy, a0) => {
      const steps = 7;
      const arc = (Math.PI / 2) * r;
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const a = a0 + (Math.PI / 2) * t;
        const o = r + off(s + arc * t);
        add(cx + Math.cos(a) * o, cy + Math.sin(a) * o);
      }
      s += arc;
    };
    add(x0 + r, y0 + off(0));
    line(x0 + r, y0, x1 - r, y0, 0, -1, x1 - x0 - 2 * r);
    corner(x1 - r, y0 + r, -Math.PI / 2);
    line(x1, y0 + r, x1, y1 - r, 1, 0, y1 - y0 - 2 * r);
    corner(x1 - r, y1 - r, 0);
    line(x1 - r, y1, x0 + r, y1, 0, 1, x1 - x0 - 2 * r);
    corner(x0 + r, y1 - r, Math.PI / 2);
    line(x0, y1 - r, x0, y0 + r, -1, 0, y1 - y0 - 2 * r);
    corner(x0 + r, y0 + r, Math.PI);
    return `${d} Z`;
  }

  function drawDragon(phase) {
    const box = $('composer');
    const svg = document.querySelector('.dragon');
    if (!box || !svg) return;
    const wave = typeof phase === 'number' && Number.isFinite(phase) ? phase : 0;
    // The svg reaches DRAGON_PAD px past the composer on every side; the viewBox
    // must match that box exactly or preserveAspectRatio stretches the wave.
    const w = box.clientWidth + DRAGON_PAD * 2;
    const h = box.clientHeight + DRAGON_PAD * 2;
    if (w < 40 || h < 16) return;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const d = dragonPath(w, h, wave, DRAGON_PAD + 2);
    const base = svg.querySelector('.dragon-a');
    const head = svg.querySelector('.dragon-b');
    if (base) base.setAttribute('d', d);
    if (!head) return;
    head.setAttribute('d', d);
    // Measuring the path forces geometry; the dash pattern only changes with size.
    const sig = `${w}x${h}`;
    if (head._sig !== sig) {
      head._sig = sig;
      const len = head.getTotalLength();
      head.style.strokeDasharray = `${Math.round(len * 0.15)} ${Math.round(len * 0.85)}`;
      head.style.setProperty('--dash-len', `${len}`);
    }
  }

  // The wave itself travels: the sine phase advances, so crests flow around the
  // frame instead of only the colours moving along a frozen shape.
  let dragonPhase = 0;
  let dragonRaf = 0;
  let dragonLast = 0;
  function dragonFrame(ts) {
    const t = activeTab();
    if (!t || !t.busy) { dragonRaf = 0; return; }
    const dt = dragonLast ? Math.min(64, ts - dragonLast) : 16;
    dragonLast = ts;
    dragonPhase += dt * 0.0028;
    drawDragon(dragonPhase);
    dragonRaf = requestAnimationFrame(dragonFrame);
  }
  function dragonAnimate(on) {
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (on && !dragonRaf && !still) {
      dragonLast = 0;
      dragonRaf = requestAnimationFrame(dragonFrame);
    } else if (!on && dragonRaf) {
      cancelAnimationFrame(dragonRaf);
      dragonRaf = 0;
    }
  }

  function sideRefresh() {
    const name = activeSide();
    if (name === 'files') requestPanel('files');
    else if (name === 'diff') requestPanel('diff');
    else if (name === 'tasks') renderTasks();
  }

  let fileFilter = '';
  const fileClosedDirs = new Set();

  function renderFilePreview() {
    const toggle = $('filePreviewToggle');
    const view = $('fileView');
    const md = $('fileMdPreview');
    if (!toggle || !view || !md) return;
    const f = S.files || {};
    const can = !!f.isMarkdown && typeof f.text === 'string' && f.text.length > 0;
    toggle.classList.toggle('hidden', !can);
    if (!can) {
      md.classList.add('hidden');
      md.textContent = '';
      return;
    }
    const preview = !!f.previewMode;
    toggle.textContent = preview ? T('Source') : T('Preview');
    toggle.setAttribute('aria-pressed', String(preview));
    if (preview) {
      md.innerHTML = DOMPurify.sanitize(parseMarkdown(f.text));
      md.classList.remove('hidden');
      view.classList.add('hidden');
    } else {
      md.classList.add('hidden');
      md.textContent = '';
      view.classList.remove('hidden');
    }
  }

  function hideFilePanel() {
    $('fileBar').classList.add('hidden');
    $('fileView').classList.add('hidden');
    $('filePreviewToggle').classList.add('hidden');
    $('fileMdPreview').classList.add('hidden');
    $('fileMdPreview').textContent = '';
    const img = $('fileImage');
    img.classList.add('hidden');
    img.removeAttribute('src');
  }

  // Text renders in the pre; images render full width; anything omp-web cannot
  // preview (binary, too big) still names the file and keeps the Reveal in Finder
  // button one click away.
  function showFilePanel(v) {
    const name = (S.files && S.files.selected) || '';
    $('fileName').textContent = name;
    $('fileBar').classList.toggle('hidden', !name);
    const view = $('fileView');
    const img = $('fileImage');
    const preview = $('fileMdPreview');
    view.classList.add('hidden');
    img.classList.add('hidden');
    img.removeAttribute('src');
    preview.classList.add('hidden');
    preview.textContent = '';
    $('filePreviewToggle').classList.add('hidden');
    if (S.files) {
      S.files.text = '';
      S.files.isMarkdown = false;
      S.files.previewMode = false;
    }
    if (!v.ok) {
      view.textContent = String(v.error || T('Preview unavailable'));
      view.classList.remove('hidden');
      return;
    }
    if (v.kind === 'image' && v.dataUrl) {
      img.src = v.dataUrl;
      img.alt = name;
      if (name) { img.dataset.path = name; img.dataset.cwd = activeTab()?.cwd || ''; }
      img.classList.remove('hidden');
      return;
    }
    view.textContent = String(v.text || '') + (v.truncated ? '\n… truncated' : '');
    view.classList.remove('hidden');
    if (S.files) {
      S.files.text = String(v.text || '');
      S.files.isMarkdown = /\.(?:md|markdown)$/i.test(name);
      S.files.previewMode = false;
    }
    renderFilePreview();
    const pending = S.files && S.files.pendingLine;
    if (pending > 0) {
      const lineHeight = parseFloat(getComputedStyle(view).lineHeight) || 16;
      view.scrollTop = Math.max(0, (pending - 1) * lineHeight - view.clientHeight / 3);
      S.files.pendingLine = 0;
    }
  }

  function resolveProjectFilePath(raw) {
    const t = activeTab();
    if (!t) return '';
    let p = String(raw || '').trim().replace(/\\/g, '/');
    if (!p) return '';
    const cwd = String(t.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (/^file:\/\//i.test(p)) {
      try { p = decodeURIComponent(new URL(p).pathname); } catch { return ''; }
    }
    if (cwd && p.startsWith(`${cwd}/`)) p = p.slice(cwd.length + 1);
    if (p.startsWith('./')) p = p.slice(2);
    if (!p || p.startsWith('../') || p.startsWith('~')) return '';
    if (p.startsWith('/')) return '';
    const list = S.files && S.files.cwd === t.cwd && Array.isArray(S.files.list) ? S.files.list : [];
    if (list.includes(p)) return p;
    if (list.length) {
      const matches = list.filter((f) => f.endsWith(`/${p}`));
      if (matches.length === 1) return matches[0];
    }
    return p;
  }

  function openFileInPanel(raw, line = 0) {
    const t = activeTab();
    const file = resolveProjectFilePath(raw);
    if (!t || !file) return;
    if (!S.prefs.showActivity) {
      S.prefs.showActivity = true;
      savePrefs();
      applyPrefs();
      renderChrome();
    }
    if (!S.files || S.files.cwd !== (t.cwd || '')) {
      S.files = { cwd: t.cwd || '', list: [], selected: null, pendingLine: 0 };
    }
    const hadList = S.files.list.length > 0;
    S.files.selected = file;
    S.files.requestedFile = file;
    S.files.pendingLine = line || 0;
    setSideTab('files', true);
    if (hadList) renderFileList(S.files.list);
    $('fileName').textContent = file;
    $('fileBar').classList.remove('hidden');
    requestPanel('file', file);
  }

  function renderFileTree(node, box, forceOpen) {
    const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
    const files = node.files.sort((a, b) => a.name.localeCompare(b.name));
    for (const dir of dirs) {
      const details = document.createElement('details');
      details.className = 'file-dir';
      details.open = forceOpen || !fileClosedDirs.has(dir.path);
      const summary = document.createElement('summary');
      summary.innerHTML = `${icon('chevron-right', 'file-dir-chevron')}${icon('folder', 'file-dir-icon')}<span class="file-dir-label"></span>`;
      summary.querySelector('.file-dir-label').textContent = dir.name;
      summary.title = dir.path;
      details.addEventListener('toggle', () => {
        if (details.open) fileClosedDirs.delete(dir.path);
        else fileClosedDirs.add(dir.path);
      });
      const children = document.createElement('div');
      children.className = 'file-dir-children';
      renderFileTree(dir, children, forceOpen);
      details.append(summary, children);
      box.appendChild(details);
    }
    for (const file of files) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `file-entry${S.files && S.files.selected === file.path ? ' on' : ''}`;
      b.dataset.path = file.path;
      b.title = file.path;
      b.innerHTML = `${icon('file', 'file-entry-icon')}<span class="file-entry-label"></span>`;
      b.querySelector('.file-entry-label').textContent = file.name;
      b.addEventListener('click', () => {
        if (!S.files) return;
        S.files.selected = file.path;
        S.files.requestedFile = file.path;
        S.files.pendingLine = 0;
        const listBox = $('fileList');
        if (listBox) for (const x of listBox.querySelectorAll('.file-entry.on')) x.classList.remove('on');
        b.classList.add('on');
        $('fileName').textContent = file.path;
        $('fileBar').classList.remove('hidden');
        requestPanel('file', file.path);
      });
      box.appendChild(b);
    }
  }

  function renderFileList(files) {
    const box = $('fileList');
    const all = Array.isArray(files) ? files : [];
    if (!all.length) {
      box.innerHTML = `<span class="muted">${esc(T('No files.'))}</span>`;
      return;
    }
    const q = fileFilter.trim().toLowerCase();
    const shown = q ? all.filter((f) => f.toLowerCase().includes(q)) : all;
    if (!shown.length) {
      box.innerHTML = `<span class="file-empty">${esc(T('No files match.'))}</span>`;
      return;
    }
    const root = { dirs: new Map(), files: [] };
    for (const path of shown) {
      const parts = path.split('/').filter(Boolean);
      let node = root;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const key = parts[i];
        if (!node.dirs.has(key)) {
          node.dirs.set(key, {
            name: key,
            path: parts.slice(0, i + 1).join('/'),
            dirs: new Map(),
            files: [],
          });
        }
        node = node.dirs.get(key);
      }
      if (parts.length) node.files.push({ name: parts[parts.length - 1], path });
    }
    const frag = document.createDocumentFragment();
    renderFileTree(root, frag, !!q);
    box.replaceChildren(frag);
  }

  function diffLine(line) {
    const cls = line.startsWith('@@') || line.startsWith('+++') || line.startsWith('---')
      ? 'hunk'
      : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : '';
    const text = esc(line) || ' ';
    return cls ? `<span class="${cls}">${text}</span>` : text;
  }

  // Split a git patch into one collapsible block per file, the way a review pane
  // shows it: name and +/− counts first, then only that file's hunks.
  function diffSections(patch) {
    const files = [];
    let current = null;
    for (const line of patch.split('\n')) {
      if (line.startsWith('diff --git ')) {
        current = { name: line.replace(/^diff --git a\/\S+ b\//, ''), lines: [], add: 0, del: 0 };
        files.push(current);
        continue;
      }
      if (!current) continue;
      if (line.startsWith('+++ ')) current.name = line.slice(4).replace(/^b\//, '');
      if (!line.startsWith('+++') && !line.startsWith('---')) {
        if (line.startsWith('+')) current.add += 1;
        else if (line.startsWith('-')) current.del += 1;
      }
      current.lines.push(line);
    }
    return files;
  }

  function renderDiffPanel(files, patch) {
    const sections = patch ? diffSections(patch) : [];
    const add = sections.reduce((n, f) => n + f.add, 0);
    const del = sections.reduce((n, f) => n + f.del, 0);
    $('diffStat').textContent = files.length
      ? `${T('{0} files changed', { 0: files.length })}${sections.length ? ` · +${add} −${del}` : ''}`
      : T('No changes.');
    const view = $('diffPatch');
    if (!patch) {
      view.textContent = '';
      view.classList.add('hidden');
      return;
    }
    if (!sections.length) {
      view.innerHTML = `<pre>${patch.split('\n').map(diffLine).join('\n')}</pre>`;
      view.classList.remove('hidden');
      return;
    }
    view.innerHTML = sections.map((f) => `<details class="diff-file" open>
      <summary><span class="diff-name">${esc(f.name)}</span><span class="diff-count"><span class="add">+${f.add}</span> <span class="del">−${f.del}</span></span></summary>
      <pre>${f.lines.slice(0, 600).map(diffLine).join('\n')}</pre>
    </details>`).join('');
    view.classList.remove('hidden');
  }

  function renderAll() {
    applyPrefs();
    setIcons();
    renderChrome();
    renderHeader();
    renderSessions();
    renderTranscript();
    renderComposer();
    renderGoal();
    renderActivity();
    renderTasks();
    renderConn();
  }

  // One chat is on screen at a time, so there is no tab strip to paint: this
  // only keeps the browser-title unread count and the rail's live counter honest.
  function renderChrome() {
    updateDocTitle();
    const running = S.tabs.filter((t) => t.busy).length;
    const badge = $('railLive');
    badge.textContent = running ? `${running} ${T('live')}` : '';
    badge.classList.toggle('hidden', !running);
  }

  function svgEl(name) {
    const span = document.createElement('span');
    span.innerHTML = icon(name);
    return span.firstChild;
  }

  // The browser tab is the only place a user sees a reply while another chat is
  // open, so unread replies number it: "(2) Chat · omp".
  function updateDocTitle() {
    const t = activeTab();
    const unread = S.tabs.filter((x) => x.unread).length;
    const base = t ? `${titleText(t.title, t.path)} · omp` : 'omp';
    const title = unread ? `(${unread}) ${base}` : base;
    if (document.title !== title) document.title = title;
  }

  function renderHeader() {
    const t = activeTab();
    if (!t) return;
    $('crumb').textContent = basename(t.cwd) || T('Projects');
    $('crumb').title = t.cwd || '';
    $('chatTitle').textContent = titleText(t.title, t.path);
    $('modelText').textContent = t.model || T('default model');
    $('modelBtn').title = t.modelId ? `${t.model} (${t.modelId})` : T('Choose model (Alt K)');
    $('modelBtn').style.setProperty('--prov', providerTone((t.modelId || '').split('/')[0] || t.model));
    const efforts = Array.isArray(t.efforts) ? t.efforts : [];
    const hasEffort = efforts.some((x) => x && x !== 'off');
    $('effortBtn').classList.toggle('hidden', !hasEffort);
    $('effortText').textContent = t.effort ? T(t.effort) : T('effort');
    $('ctxText').textContent = t.window ? `${fmt(t.tokens)} / ${fmt(t.window)}` : '';
    // An update runs for a minute (custom) with no other sign of life; keep the
    // badge on screen saying so until update_result lands.
    const restartNeeded = !S.updating && !!S.updateRestart;
    $('updateBadge').classList.toggle('hidden', !S.updating && !restartNeeded && !(S.update && S.update.available));
    $('updateBadge').title = restartNeeded ? T('Restart to apply the update') : T('Update available');
    if (S.updating) $('updateText').textContent = S.updateProgress ? `${S.updateProgress.pct}%` : T('Updating…');
    else if (restartNeeded) $('updateText').textContent = T('Restart omp-web');
    else if (S.update && S.update.latest) $('updateText').textContent = `v${S.update.latest}`;
    $('factCwd').textContent = basename(t.cwd);
    $('factCwd').title = t.cwd || '';
    $('factModel').textContent = t.model || '—';
    $('factModel').title = t.modelId || '';
    $('factCtx').textContent = t.window ? `${fmt(t.tokens)} / ${fmt(t.window)}` : '—';
    $('factState').textContent = t.busy ? T('running') : t.ready ? T('ready') : t.offline ? T('offline') : T('starting');
    $('liveStatus').classList.toggle('hidden', !t.busy);
    $('liveText').textContent = t.busy ? T('replying') : '';
    const pct = t.window ? Math.min(100, Math.round((t.tokens / t.window) * 100)) : 0;
    $('meterFill').style.width = `${pct}%`;
    updateDocTitle();
  }

  // A synthetic rail row belongs to a tab, never to a file: `tab:<tabId>` maps
  // back to it so opening the row focuses the live chat instead of resuming a
  // pseudo-path that is not a session file.
  function tabForSynthetic(s) {
    const id = String(s.path || '').replace(/^tab:/, '');
    return S.tabs.find((t) => t.id === id) || null;
  }

  function sameSession(t, s) {
    return !!t && !!s && samePath(t.path, s.path);
  }

  // A fresh chat gets its path only once omp writes the session; until then the rail
  // row for that session must still show the tab's live state. Title alone is not
  // enough (many rows share a first prompt), so require an unsettled tab in the same
  // folder and take the newest one.
  function tabForSession(s) {
    const direct = S.tabs.find((t) => sameSession(t, s));
    if (direct) return direct;
    const loose = S.tabs.filter((t) => !t.path && t.cwd === s.cwd);
    // Once a tab settles into a path, only the exact path identifies it.
    return loose.length === 1 && loose[0].busy ? loose[0] : null;
  }

  // Many events (turn start, list, title, queue) ask for the rail on the same tick.
  // Coalesce them into one paint per frame instead of rebuilding 40 rows each time.
  let railFrame = 0;
  function renderSessions() {
    if (railFrame) return;
    railFrame = requestAnimationFrame(() => {
      railFrame = 0;
      drawSessions();
    });
  }

  function drawSessions() {
    const root = $('sessionList');
    root.textContent = '';
    const q = S.search.trim().toLowerCase();
    const match = (s) => !q || (s.title || '').toLowerCase().includes(q) || (s.cwd || '').toLowerCase().includes(q);
    const archived = new Set(S.prefs.archived || []);
    const collapsed = new Set(S.prefs.collapsedFolders || []);
    const pinned = new Set(S.prefs.pinned || []);
    const snoozed = S.prefs.snoozed || {};
    const nowMs = Date.now();
    const asleep = (s) => (Number(snoozed[s.path]) || 0) > nowMs;
    // A chat whose session file is gone from omp's list must still have a row:
    // the store is scanned off disk, so a file removed underneath a live child
    // (trash, cleanup, disk trouble) leaves the tab usable and invisible. A
    // blank untitled chat is the one thing excluded — it is the "New chat" tab,
    // not a conversation, and giving it a row would duplicate itself everywhere.
    // `lost` marks a row whose transcript lives only in memory.
    // A row is needed when a tab has no row of its own in the scan: no path yet
    // (untouched chats excepted), a path the scan has not listed yet while the
    // chat is replying, or a file that disappeared mid-session (`lost`).
    const synthetic = S.tabs
      .filter((t) => (t.path
        ? !S.sessions.some((s) => samePath(s.path, t.path)) && (t.busy || t.lost)
        : !t.isUntouched()))
      .map((t) => ({
        // Keyed by tab whenever the scan has no row for it: `tabForSynthetic`
        // maps that key back to the tab, so no pseudo-path can ever be resumed.
        path: `tab:${t.id}`,
        title: t.title || T('New chat'), cwd: t.cwd, age: '',
        // Same ordering key as a saved chat, so a live row does not jump around
        // the folder while it runs.
        started: t.turnStart || 0, synthetic: true, lost: t.lost,
      }));
    // One order for the whole rail: when the chat was started. Sorting by mtime
    // made every open/refresh move rows; this key never changes for a chat.
    const all = synthetic.concat(S.sessions)
      .sort((a, b) => (Number(b.started) || 0) - (Number(a.started) || 0));
    // Pinned chats first, then the usual start order; snoozed ones are parked in
    // their own group until their time passes.
    const recent = all
      .filter((s) => !archived.has(s.path) && !asleep(s) && match(s))
      .sort((a, b) => (pinned.has(b.path) ? 1 : 0) - (pinned.has(a.path) ? 1 : 0)
        || (Number(b.started) || 0) - (Number(a.started) || 0));
    const parked = all.filter((s) => archived.has(s.path) && match(s));
    const sleeping = all.filter((s) => !archived.has(s.path) && asleep(s) && match(s));
    const label = (text, action) => {
      const d = document.createElement('div');
      d.className = 'rail-label';
      const s = document.createElement('span');
      s.textContent = T(text);
      d.appendChild(s);
      if (action) {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = T('Refresh sessions');
        b.setAttribute('aria-label', T('Refresh sessions'));
        b.appendChild(svgEl('refresh'));
        b.addEventListener('click', (e) => { e.stopPropagation(); refreshSessions(); });
        d.appendChild(b);
      }
      return d;
    };
    root.appendChild(label('Folders', true));
    if (!recent.length) {
      const d = document.createElement('div');
      d.className = 'empty-note';
      d.textContent = q ? T('No matches') : T('No sessions yet');
      root.appendChild(d);
    }

    const groups = new Map();
    for (const s of recent) {
      const key = s.cwd || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    // Folders are ordered by their newest chat, so the folder order is stable too
    // while rows inside a folder never move on their own.
    const groupsSorted = [...groups].sort((a, b) =>
      (Number(b[1][0]?.started) || 0) - (Number(a[1][0]?.started) || 0));
    for (const [cwd, list] of groupsSorted) {
      const isOpen = !!q || !collapsed.has(cwd);
      let running = 0;
      // Same matcher as the row: a fresh chat has no path yet, and the folder
      // dot must agree with the row it labels.
      for (const s of list) {
        const ot = s.synthetic ? tabForSynthetic(s) : tabForSession(s);
        if (ot && ot.busy) running++;
      }
      const head = document.createElement('button');
      head.className = `folder-group${isOpen ? ' open' : ''}`;
      head.type = 'button';
      head.title = cwd || T('Unknown folder');
      head.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      head.appendChild(svgEl('chevron-right'));
      head.appendChild(svgEl('folder'));
      const name = document.createElement('span');
      name.className = 'folder-name';
      name.textContent = basename(cwd) || T('Unknown folder');
      head.appendChild(name);
      const count = document.createElement('span');
      count.className = 'folder-count';
      count.textContent = String(list.length);
      head.appendChild(count);
      if (running) {
        const live = document.createElement('span');
        live.className = 'folder-live';
        live.textContent = '●';
        live.title = T('{0} replying', {0: running});
        head.appendChild(live);
      }
      head.addEventListener('click', () => {
        if (collapsed.has(cwd)) collapsed.delete(cwd);
        else collapsed.add(cwd);
        S.prefs.collapsedFolders = [...collapsed];
        savePrefs();
        renderSessions();
      });
      root.appendChild(head);
      if (!isOpen) continue;
      for (const s of list) {
        const row = sessionRow(s, false, archived);
        row.classList.add('nested');
        root.appendChild(row);
      }
    }

    if (parked.length) {
      const toggle = document.createElement('button');
      toggle.className = `archived-toggle${S.archivedOpen ? ' open' : ''}`;
      toggle.type = 'button';
      toggle.appendChild(svgEl('chevron-right'));
      const txt = document.createElement('span');
      txt.textContent = `${T('Archived')} · ${parked.length}`;
      toggle.appendChild(txt);
      toggle.addEventListener('click', () => { S.archivedOpen = !S.archivedOpen; renderSessions(); });
      root.appendChild(toggle);
      if (S.archivedOpen) for (const s of parked) root.appendChild(sessionRow(s, true, archived));
    }

    if (sleeping.length) {
      const toggle = document.createElement('button');
      toggle.className = `archived-toggle${S.snoozedOpen ? ' open' : ''}`;
      toggle.type = 'button';
      toggle.appendChild(svgEl('chevron-right'));
      const txt = document.createElement('span');
      txt.textContent = `${T('Snoozed')} · ${sleeping.length}`;
      toggle.appendChild(txt);
      toggle.addEventListener('click', () => { S.snoozedOpen = !S.snoozedOpen; renderSessions(); });
      root.appendChild(toggle);
      if (S.snoozedOpen) for (const s of sleeping) root.appendChild(sessionRow(s, false, archived));
    }
  }

  function refreshSessionAges() {
    for (const sub of document.querySelectorAll('.session-sub[data-finished]')) {
      const ms = Number(sub.dataset.finished);
      if (ms > 0) sub.textContent = `${ageText(ms)}${sub.dataset.tail || ''}`;
    }
  }

  function sessionRow(s, isArchived, archived) {
    const b = document.createElement('div');
    b.className = 'session';
    const openTab = s.synthetic ? tabForSynthetic(s) : tabForSession(s);
    if (openTab && openTab.id === S.activeId) b.classList.add('active');
    const replyingNow = !!(openTab && openTab.busy);
    if (replyingNow) b.classList.add('running');
    if (openTab && openTab.done && !openTab.busy) b.classList.add('done');
    const isPinned = (S.prefs.pinned || []).includes(s.path);
    if (isPinned) b.classList.add('pinned');
    const kind = s.lost ? T('unsaved chat') : (s.fork ? T('forked continuation') : T('session'));
    // The open tab knows the name the reader just typed; the store scan only learns
    // it after the file is rewritten, so prefer the tab while it is on screen.
    const shown = (openTab && openTab.title) || s.title;
    const finishedMs = Number(s.finished) || 0;
    const age = finishedMs > 0 ? ageText(finishedMs) : (s.age || '');
    b.title = `${titleText(shown, s.path)} · ${kind}`;
    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'session-main';
    main.title = b.title;
    main.setAttribute('aria-label', `${titleText(shown, s.path)} — ${age} ${basename(s.cwd)} ${kind}`.trim());
    const dot = document.createElement('span');
    dot.className = 'status-dot';
    const body = document.createElement('span');
    body.className = 'session-body';
    const title = document.createElement('span');
    title.className = 'session-title';
    if (isPinned) {
      const pin = document.createElement('span');
      pin.className = 'pin-mark';
      pin.innerHTML = icon('pin');
      main.insertBefore(pin, main.firstChild);
    }
    title.textContent = titleText(shown, s.path);
    const sub = document.createElement('span');
    sub.className = 'session-sub';
    const replying = replyingNow;
    const folderHint = isArchived && s.cwd ? ` · ${basename(s.cwd)}` : '';
    const forkHint = s.fork ? ' · fork' : '';
    const lostHint = s.lost ? ' · ' + T('not saved — memory only') : '';
    const tail = `${folderHint}${forkHint}${replying ? ' · ' + T('replying') : ''}${lostHint}`;
    sub.textContent = `${age}${tail}`;
    sub.dataset.finished = String(finishedMs);
    sub.dataset.tail = tail;
    sub.classList.toggle('live', replying);
    if (s.lost) {
      b.classList.add('lost');
      dot.title = T('This chat is not on disk. Restarting omp-web loses it.');
    }
    body.append(title, sub);
    main.append(dot, body);
    main.addEventListener('click', () => openSession(s));
    const more = document.createElement('button');
    more.className = 'session-more';
    more.type = 'button';
    more.title = T('Session actions');
    more.setAttribute('aria-label', T('Session actions'));
    more.appendChild(svgEl('more'));
    more.addEventListener('click', (e) => { e.stopPropagation(); sessionMenu(s, more, isArchived); });
    b.append(main, more);
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); sessionMenu(s, b, isArchived); });
    return b;
  }

  function ensureStream() {
    if (!streamEl) {
      streamEl = document.createElement('div');
      streamEl.className = 'transcript-inner';
      if (transcriptRO) transcriptRO.observe(streamEl);
    }
    if (!streamEl.isConnected) {
      emptyEl().hidden = true;
      transcript.textContent = '';
      transcript.appendChild(streamEl);
      if (transcriptRO) transcriptRO.observe(streamEl);
    }
    return streamEl;
  }

  function emptyEl() { return emptyRoot; }

  function loadEarlierMessages() {
    const t = activeTab();
    if (!t) return;
    const oldHeight = transcript.scrollHeight;
    const oldTop = transcript.scrollTop;
    t.msgStart = historyWindowStart(t.msgs, t.msgStart, INITIAL_HISTORY);
    t.stick = false;
    t.scrollTop = oldTop;
    renderTranscript();
    transcript.scrollTop = oldTop + Math.max(0, transcript.scrollHeight - oldHeight);
    t.scrollTop = transcript.scrollTop;
    updateJump();
  }

  function renderTranscript() {
    const t = activeTab();
    if (chatFind.open && chatFind.tabId !== (t ? t.id : null)) closeChatFind(false);
    closeOutlineOverlays(true);
    transcript.textContent = '';
    streamEl = null;
    if (!t || !t.msgs.length) {
      const e = emptyEl();
      // A resumed chat whose history has not arrived yet also has no messages;
      // showing the starter screen there reads as "your session is gone".
      const wait = !!(t && t.path && !t.ready);
      e.hidden = wait;
      if (wait) {
        streamEl = null;
        const note = document.createElement('div');
        note.className = 'empty-note';
        note.textContent = T('Loading conversation…');
        transcript.appendChild(note);
      } else {
        transcript.appendChild(e);
        renderStarters();
      }
      $('jump').classList.add('hidden');
      renderOutline(t, true);
      if (chatFind.open && t && chatFind.tabId === t.id) scheduleChatFindRefresh();
      return;
    }
    emptyEl().hidden = true;
    ensureStream();
    // Re-rendering resets scrollTop; do not let that scroll event turn follow off.
    t._scrollGuardUntil = performance.now() + 250;
    t._activityBox = null;
    t._turnBoxes = [];
    t._pinned = new Set();
    t._closedByUser = new Set();
    t._lastActivityEl = null;
    if (t.msgStart == null) t.msgStart = historyWindowStart(t.msgs, t.msgs.length, INITIAL_HISTORY);
    t.msgStart = Math.max(0, Math.min(t.msgStart, t.msgs.length));
    t.turnPlan = null;
    t.turnPlanSig = '';
    if (t.msgStart > 0) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'history-more';
      more.textContent = T('Load earlier messages · {0} hidden', {0: t.msgStart});
      more.addEventListener('click', loadEarlierMessages);
      ensureStream().appendChild(more);
    }
    t._replayingHistory = true;
    for (let i = t.msgStart; i < t.msgs.length; i++) {
      if (t.msgs[i].role === 'plan') t.msgs[i].open = true;
      const m = t.msgs[i];
      m._el = null;
      if (m.role === 'assistant' && m.streaming) {
        m._shown = (m.text || '').length;
        if (m.streamingDone) m.streaming = false;
      }
      appendMsgEl(m);
    }
    t._replayingHistory = false;
    if (t.stick) {
      scheduleStickScroll(transcript, () => activeTab() === t && t.stick, () => { t.scrollTop = transcript.scrollTop; });
    } else {
      transcript.scrollTop = t.scrollTop || 0;
    }
    if (t._historyOpen) {
      t._historyOpen = false;
      t.stick = true;
      const settle = () => {
        if (t._userInteracted || activeTab() !== t || !t.stick) return;
        transcript.scrollTop = transcript.scrollHeight;
        t.scrollTop = transcript.scrollTop;
        updateJump();
      };
      requestAnimationFrame(() => { settle(); requestAnimationFrame(settle); });
      setTimeout(settle, 120);
      setTimeout(settle, 320);
    }
    updatePending();
    updateJump();
    renderOutline(t, true);
    scheduleOutlineActive();
    if (chatFind.open && chatFind.tabId === t.id) scheduleChatFindRefresh();
  }

  // One collapsible card per contiguous run of turn activity. A run is a stretch of
  // thinking/tool rows; an answer (or a plan card) ends it, so a turn that thinks,
  // runs tools, answers, then thinks again shows several cards instead of one blob.
  // Only the newest card of a running turn is open; the rest wait folded.
  function activityBox(t, fresh = false) {
    // The current card keeps receiving rows until an answer (or a plan) closes the run,
    // and updatePending reuses it for the live clock instead of stacking duplicates.
    if (!fresh && t && t._activityBox && t._activityBox.isConnected) return t._activityBox;
    const root = ensureStream();
    const spacer = document.getElementById('turnSpacer');
    const at = spacer && spacer.parentElement === root ? spacer : null;
    const box = document.createElement('details');
    box.className = 'turn-activity';
    box.innerHTML = '<summary class="ta-head"></summary><div class="ta-body"></div>';
    wireCard(box.querySelector('.ta-body'));
    const head = box.querySelector('.ta-head');
    head.addEventListener('click', (e) => {
      // Drive the toggle ourselves so opening/closing eases instead of snapping.
      // Toggle against what the reader asked for, not the DOM: closing eases over
      // 200ms, and reading `box.open` there swallowed a re-open click, leaving the
      // card shut ("sometimes it opens, sometimes it does not").
      e.preventDefault();
      // Nothing to unfold yet (the turn is still waiting on the model): opening an
      // empty box reads as a dead click, so leave the header as a status line.
      if (!box.querySelector('.ta-body').children.length) return;
      // A pending animation owns the DOM; once it has settled, the DOM is the truth
      // (a direct `open` write elsewhere would otherwise leave the mirror stale and
      // swallow every later click).
      if (!box._openTimer && box._wantOpen != null && box._wantOpen !== !!box.open) {
        box._wantOpen = !!box.open;
      }
      const open = !(box._wantOpen ?? box.open);
      if (t) {
        // Opening pins the card; closing is remembered so nothing reopens it.
        if (open) { t._pinned.add(box); t._closedByUser.delete(box); }
        else { t._pinned.delete(box); t._closedByUser.add(box); }
      }
      setDetailsOpen(box, open);
    });
    // A replayed turn renders its status line before the card exists; adopt it.
    const planEl = t && t.turnPlan && t.turnPlan._el && t.turnPlan._el.isConnected
      && t.turnPlan._el.parentElement === root ? t.turnPlan._el : null;
    const prev = at ? at.previousElementSibling : root.lastElementChild;
    if (planEl) root.insertBefore(box, planEl);
    else if (at) root.insertBefore(box, at);
    else root.appendChild(box);
    if (prev && prev.classList.contains('turn-status')) {
      head.appendChild(prev);
    }
    // A header with no child is display:none, which made a replayed card unfoldable
    // ("sometimes the card opens, sometimes it does not" after a refresh). Every
    // card carries a status node from birth, live or replayed.
    if (!head.querySelector('.turn-status')) head.appendChild(statusNode());
    if (t) {
      t._activityBox = box;
      t._turnBoxes.push(box);
    }
    return box;
  }

  // One sentence of what a folded activity card did, like Paseo's turn summary
  // ("Edited 1 file, ran 2 commands and read 1 file"). Counts come from the rows
  // already in the DOM so live and replayed cards derive the same label.
  function activitySummary(box) {
    const body = box.querySelector('.ta-body');
    if (!body) return '';
    const edited = new Set();
    const read = new Set();
    let commands = 0;
    let searches = 0;
    let others = 0;
    let thoughts = 0;
    [...body.children].forEach((el, i) => {
      const m = el._msg;
      if (!m) return;
      if (m.role === 'thinking') { thoughts += 1; return; }
      if (m.role !== 'tool') return;
      const name = String(m.name || '').toLowerCase();
      const file = String(m.hint || m.file || m.path || `#${i}`).trim() || `#${i}`;
      if (/write|edit|patch|apply/.test(name)) edited.add(file);
      else if (/bash|shell|exec|terminal|command|run/.test(name)) commands += 1;
      else if (/grep|search|find|glob|ls|list/.test(name)) searches += 1;
      else if (/read|cat|view|open|file/.test(name)) read.add(file);
      else others += 1;
    });
    const count = (n, one, many) => T(n === 1 ? one : many, { 0: n });
    const parts = [];
    if (edited.size) parts.push(count(edited.size, 'edited {0} file', 'edited {0} files'));
    if (commands) parts.push(count(commands, 'ran {0} command', 'ran {0} commands'));
    if (read.size) parts.push(count(read.size, 'read {0} file', 'read {0} files'));
    if (searches) parts.push(count(searches, 'searched {0} time', 'searched {0} times'));
    if (others) parts.push(count(others, 'used {0} other tool', 'used {0} other tools'));
    if (!parts.length) return thoughts ? T('Thought') : '';
    const out = parts.length === 1 ? parts[0]
      : parts.length === 2 ? `${parts[0]} ${T('and')} ${parts[1]}`
        : `${parts.slice(0, -1).join(', ')} ${T('and')} ${parts.at(-1)}`;
    return out ? out[0].toLocaleUpperCase() + out.slice(1) : out;
  }

  // A finished status line: checkmark (or error mark), optional summary, no step text.
  function doneStatus(node, label, summary = '', state = '') {
    node.classList.remove('live');
    node.classList.add('done');
    node.classList.toggle('failed', state === 'error');
    node.classList.toggle('aborted', state === 'aborted');
    const step = node.querySelector('.ts-step');
    if (step) step.textContent = '';
    const sum = node.querySelector('.ts-summary');
    if (sum) sum.textContent = summary || '';
    const mark = node.querySelector('.ts-mark');
    if (mark) {
      const failed = !!state;
      mark.dataset.kind = failed ? 'x' : 'check';
      mark.innerHTML = icon(failed ? 'x' : 'check');
    }
    const time = node.querySelector('.ts-time');
    if (time) time.textContent = label || '';
  }

  function statusNode() {
    const node = document.createElement('div');
    node.className = 'turn-status';
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    node.innerHTML = '<span class="ts-mark"></span><span class="ts-time"></span><span class="ts-summary"></span><span class="ts-step"></span>';
    return node;
  }

  // Fold a finished card and give it the one-line header the reader can click.
  // `keepOpen` is the reader's choice: the card stays expanded, but its status must
  // still stop claiming the turn is running.
  function foldBox(box, keepOpen = false, state = '') {
    // A card that only ever held the live status (thinking moved on before any row
    // landed) adds noise; drop it instead of leaving an empty folded line. Hidden
    // rows count as empty: an empty thinking placeholder is display:none live and
    // absent from a replayed transcript, and the two must render the same.
    const rows = [...box.querySelector('.ta-body').children];
    if (!rows.some((el) => el.getClientRects().length)) {
      box.remove();
      return;
    }
    if (box.open && !keepOpen) setDetailsOpen(box, false);
    if (!keepOpen) {
      // Force the cache to the folded state so a later click is not swallowed as a no-op.
      box._wantOpen = false;
    }
    const live = box.querySelector('.turn-status');
    if (live) doneStatus(live, '', activitySummary(box), state);
  }

  function turnLabel(ms, state = '') {
    const key = state === 'aborted' ? 'Stopped after {0}' : state === 'error' ? 'Error after {0}' : 'Worked for {0}';
    return T(key, { 0: Format.duration(Math.max(0, Number(ms) || 0)) });
  }

  function endedAtText(ms) {
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return '';
    try {
      const lang = window.I18N && I18N.language === 'en' ? 'en-US' : 'vi-VN';
      return date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    } catch { return ''; }
  }

  // Paseo's completed-turn footer: one duration per turn after its reply, with
  // the ending clock time on hover/tap. Cards keep only the work summary.
  function makeTurnFooterEl(m) {
    const state = m.state === 'error' || m.state === 'aborted' ? m.state : '';
    const el = document.createElement('div');
    el.className = 'turn-status turn-footer';
    el.setAttribute('role', 'status');
    const label = turnLabel(m.elapsedMs, state);
    const ended = Number(m.completedAt) > 0 ? endedAtText(Number(m.completedAt)) : '';
    const mark = document.createElement('span');
    mark.className = 'ts-mark';
    const timeEl = document.createElement('span');
    timeEl.className = 'ts-time';
    const endedEl = document.createElement('span');
    endedEl.className = 'tf-ended';
    const host = document.createElement(ended ? 'button' : 'span');
    host.className = 'tf-label';
    if (ended) {
      host.type = 'button';
      endedEl.textContent = T('Ended at {0}', { 0: ended });
      el.classList.add('swappable');
      el.dataset.completedAt = String(m.completedAt);
      host.setAttribute('aria-label', `${label} · ${T('Ended at {0}', { 0: ended })}`);
      host.title = T('Ended at {0}', { 0: ended });
      host.addEventListener('click', () => el.classList.toggle('show-ended'));
    }
    host.append(timeEl, endedEl);
    el.append(mark, host);
    doneStatus(el, label, '', state);
    el.dataset.elapsedMs = String(Math.max(0, Number(m.elapsedMs) || 0));
    return el;
  }

  function finishTurnFooter(t, elapsed, completedAt, state = '') {
    if (!t || t._turnFooterDone) return;
    t._turnFooterDone = true;
    const m = {
      role: 'turn_footer',
      elapsedMs: Math.max(0, Number(elapsed) || 0),
      completedAt: Number(completedAt) || Date.now(),
      state: state || '',
    };
    t.msgs.push(m);
    if (t === activeTab()) appendMsgEl(m);
  }

  // Fold every card of the finished turn. A card the reader opened stays expanded,
  // but every card still switches from the live clock to its final label.
  function foldTurn(t) {
    const state = t._turnError || '';
    for (const box of t._turnBoxes || []) {
      if (!box.isConnected) continue;
      // A card the reader opened keeps its expanded body; everything else folds.
      const keepOpen = t._pinned.has(box);
      foldBox(box, keepOpen, state);
    }
  }

  function appendMsgEl(m) {
    const t = activeTab();
    const root = ensureStream();
    const el = makeMsgEl(m);
    m._el = el;
    el._msg = m;
    const footerSpacer = document.getElementById('turnSpacer');
    if (m.role === 'turn_footer') {
      if (footerSpacer && footerSpacer.parentElement === root) root.insertBefore(el, footerSpacer);
      else root.appendChild(el);
      return el;
    }
    // The reply belongs directly under the prompt, not after the reserved space.
    const spacer = document.getElementById('turnSpacer');
    const inFlow = spacer && spacer.parentElement === root;
    if (m.role === 'thinking' || m.role === 'tool') {
      // A new card only when something else was appended since the last activity.
      const reuse = t && t._activityBox && t._activityBox.isConnected
        && t._activityBox.querySelector('.ta-body').lastElementChild === t._lastActivityEl;
      const box = activityBox(t, !reuse);
      const body = box.querySelector('.ta-body');
      body.appendChild(el);
      // Keep the newest row in view unless the reader scrolled this card up.
      stickCard(body);
      if (t) t._lastActivityEl = el;
    } else if (m.role === 'plan') {
      // The plan card sits at the bottom of its turn: after the working cards and
      // the answer, right before the pinned spacer.
      if (inFlow) root.insertBefore(el, spacer);
      else root.appendChild(el);
      if (t) t.turnPlan = m;
    } else {
      // An answer ends the current run, but the turn's plan card stays at the
      // bottom: insert the answer above it.
      if (t) t._activityBox = null;
      // Live assistant content belongs above its turn's plan. Replayed history is
      // already in final order, and standalone rows (goal/event/notice/command)
      // must never jump above a plan that preceded them.
      const standalone = ['goal', 'event', 'notice', 'notification', 'command', 'turn_footer'].includes(m.role);
      const planEl = t && m.role !== 'user' && (!standalone || m._live) && t.turnPlan && t.turnPlan._el
        && t.turnPlan._el.isConnected && t.turnPlan._el.parentElement === root ? t.turnPlan._el : null;
      if (planEl) root.insertBefore(el, planEl);
      else if (inFlow) root.insertBefore(el, spacer);
      else root.appendChild(el);
      if (t && m.role === 'user') {
        t._turnUserEl = el;
        t.turnPlan = null;
      }
    }
    // A user row starts a turn: its duration is the turn's, used by every card that
    // follows, so a reloaded transcript labels them exactly as the live one did.
    if ((m.role === 'user' || m.role === 'goal') && t) titleFromPrompt(t);
    paintMsg(m);
    if (m.role === 'user') setupUserFold(m, el);
    if (m.role === 'goal') setupGoalFold(m, el);
    if ((m.role === 'thinking' || m.role === 'tool') && t) t.follow(false);
    return el;
  }

  // pi-gui maps a tool to a glyph by name and labels the row with what happened, not
  // with the raw tool name. Copy that so a transcript scans instead of decoding.
  function toolGlyph(toolName) {
    const n = String(toolName || '');
    if (/^advisor$/i.test(n)) return 'brain';
    if (/write|edit|patch|apply/i.test(n)) return 'diff';
    if (/bash|shell|exec|terminal|command|run/i.test(n)) return 'terminal';
    if (/read|view|cat|open|file|glob|grep|search|ls/i.test(n)) return 'file';
    return 'spark';
  }

  function shortPath(p) {
    const parts = String(p || '').split(/[\\/]/).filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : String(p || '');
  }

  function compactToolLabel(m) {
    const raw = m.hint || '';
    if (/write|edit|patch|apply/i.test(m.name || '')) {
      return raw ? T('Edited {0}', { 0: shortPath(raw) }) : T('Edited files');
    }
    return raw || (m.name || 'tool');
  }

  function toolState(m) {
    if (!m.done) return T('running');
    return m.failed ? T('failed') : T('done');
  }

  // Animate a plan card open instead of snapping it.
  function wireDetails(d, s, m) {
    d._wantOpen = d.open;
    s.addEventListener('click', (e) => {
      e.preventDefault();
      const open = !d._wantOpen;
      m.open = open;
      setDetailsOpen(d, open);
    });
  }

  function setDetailsOpen(el, open) {
    if (!el) return;
    if (el._wantOpen == null) el._wantOpen = !!el.open;
    if (el._wantOpen === open) return;
    el._wantOpen = open;
    const body = el.querySelector('.ta-body, .think-body, .detail, .plan-body');
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!body || reduce) { el.open = open; return; }
    clearTimeout(el._openTimer);
    body.style.boxSizing = 'border-box';
    body.style.willChange = 'height';
    if (open) {
      const current = body.offsetHeight;
      el.open = true;
      const target = Math.max(1, body.scrollHeight);
      body.style.overflow = 'hidden';
      if (current > 1) {
        body.style.height = `${current}px`;
        void body.offsetHeight;
        body.style.transition = 'height .24s cubic-bezier(.2,.7,.2,1)';
        body.style.height = `${target}px`;
      } else {
        body.style.height = '0px';
        void body.offsetHeight;
        body.style.transition = 'height .24s cubic-bezier(.2,.7,.2,1)';
        body.style.height = `${target}px`;
      }
      el._openTimer = setTimeout(() => {
        el._openTimer = 0;
        body.style.height = '';
        body.style.overflow = '';
        body.style.transition = '';
        body.style.willChange = '';
        // The eased open hid the real height; re-stick so a growing card is at its
        // newest row instead of left at the top with a tall gap.
        if (body.classList.contains('ta-body')) stickCard(body);
      }, 260);
    } else {
      const start = body.offsetHeight;
      if (start < 1) {
        el.open = false;
        body.style.willChange = '';
        return;
      }
      body.style.overflow = 'hidden';
      body.style.height = `${start}px`;
      void body.offsetHeight;
      body.style.transition = 'height .2s cubic-bezier(.4,0,.2,1)';
      body.style.height = '0px';
      el._openTimer = setTimeout(() => {
        el._openTimer = 0;
        el.open = false;
        body.style.height = '';
        body.style.overflow = '';
        body.style.transition = '';
        body.style.willChange = '';
      }, 230);
    }
  }

  // The rail names a new chat after its first prompt until omp's own label lands.
  // A fresh session and a replayed history both replace `msgs`, so derive it where
  // the messages actually land instead of once at send time.
  function titleFromText(text) {
    const one = String(text || '').trim().split(/\s+/).filter(Boolean).join(' ');
    if (!one) return '';
    const chars = Array.from(one);
    return chars.length > 80 ? `${chars.slice(0, 80).join('')}…` : one;
  }

  function normalizeTitle(value) {
    const title = String(value || '').trim();
    return title && title !== 'New chat' && title !== 'Untitled' ? title : '';
  }

  function eventContentText(value) {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      return value.map((part) => (typeof part === 'string' ? part : (part && typeof part.text === 'string' ? part.text : ''))).filter(Boolean).join('\n');
    }
    if (value && typeof value === 'object' && typeof value.text === 'string') return value.text;
    return '';
  }

  function clipDetailText(text, limit = 12000) {
    const clean = String(text || '').trim();
    const chars = Array.from(clean);
    return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : clean;
  }

  function isSystemNoticeText(text) {
    return /^\s*<system-notice/.test(String(text || ''));
  }

  // Paseo's system-notice.ts: level comes from <task-result status>, label is
  // `Background job <id> <status>` when that tag has an id, else the first
  // non-tag line inside <system-notice> (fallback System notice). Curly quotes
  // are accepted because transcripts round-trip through copy/paste.
  function tagAttr(tag, name) {
    const text = String(tag || '');
    const needle = `${name}=`;
    const quotes = '"\'“”‘’';
    let from = 0;
    while (true) {
      const rel = text.indexOf(needle, from);
      if (rel < 0) return '';
      const before = rel === 0 ? '<' : text[rel - 1];
      if (before === '<' || /\s/.test(before)) {
        let rest = text.slice(rel + needle.length).replace(/^\s+/, '');
        const open = rest[0];
        if (!open || !quotes.includes(open)) return '';
        rest = rest.slice(1);
        let end = -1;
        for (let i = 0; i < rest.length; i += 1) {
          if (quotes.includes(rest[i])) { end = i; break; }
        }
        if (end < 0) return '';
        return rest.slice(0, end);
      }
      from = rel + needle.length;
    }
  }

  function systemNoticeInfo(text) {
    const raw = String(text || '').trimStart();
    let level = 'info';
    const taskIdx = raw.toLowerCase().indexOf('<task-result');
    if (taskIdx >= 0) {
      const tagEnd = raw.indexOf('>', taskIdx);
      const tag = raw.slice(taskIdx, tagEnd >= 0 ? tagEnd : raw.length);
      const id = tagAttr(tag, 'id').trim();
      const status = tagAttr(tag, 'status').trim();
      const st = status.toLowerCase();
      if (st === 'failed' || st === 'error') level = 'error';
      else if (st === 'canceled' || st === 'cancelled' || st === 'stopped') level = 'warning';
      if (id) return { level, label: `Background job ${id} ${status || 'completed'}` };
    }
    const open = raw.indexOf('>');
    const body = open >= 0 ? raw.slice(open + 1) : raw;
    const close = body.toLowerCase().indexOf('</system-notice>');
    const inside = close >= 0 ? body.slice(0, close) : body;
    const label = inside.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith('<')) || 'System notice';
    return { level, label };
  }

  function lineSummary(text) {
    const line = String(text || '').split(/\r?\n/).map((row) => row.trim()).find(Boolean);
    if (!line) return '';
    const one = line.split(/\s+/).filter(Boolean).join(' ');
    const chars = Array.from(one);
    return chars.length > 120 ? `${chars.slice(0, 120).join('')}…` : one;
  }

  function customMessageFields(name, raw) {
    const clean = String(raw || '').trim();
    let title = lineSummary(clean);
    if (!title) title = name || 'custom-message';
    const detail = clean && clean !== title ? clipDetailText(clean) : '';
    return { title, detail };
  }

  function skillPromptUserText(message) {
    if (!message || message.customType !== 'skill-prompt' || message.attribution !== 'user') return '';
    const details = message.details && typeof message.details === 'object' ? message.details : {};
    const name = typeof details.name === 'string' ? details.name.trim() : '';
    if (!name) return '';
    const args = typeof details.args === 'string' ? details.args.trim() : '';
    return args ? `/skill:${name} ${args}` : `/skill:${name}`;
  }

  function advisorMessageFields(message, raw) {
    if (!message || message.customType !== 'advisor') return null;
    const details = message.details && typeof message.details === 'object' ? message.details : {};
    const notes = Array.isArray(details.notes) ? details.notes : [];
    const lines = [];
    let blockers = 0;
    for (const note of notes) {
      if (!note || typeof note !== 'object') continue;
      const text = typeof note.note === 'string' ? note.note.trim() : '';
      if (!text) continue;
      const severity = typeof note.severity === 'string' && ['nit', 'concern', 'blocker'].includes(note.severity) ? note.severity : '';
      if (severity === 'blocker') blockers += 1;
      const advisor = typeof note.advisor === 'string' ? note.advisor.trim() : '';
      const prefix = [severity ? `[${severity}]` : '', advisor ? `[${advisor}]` : ''].filter(Boolean).join(' ');
      lines.push(prefix ? `${prefix} ${text}` : text);
    }
    const count = lines.length;
    let title = 'Advisor';
    if (count > 0) {
      title = `Advisor · ${count} ${count === 1 ? 'note' : 'notes'}`;
      if (blockers > 0) title += ` · ${blockers} ${blockers === 1 ? 'blocker' : 'blockers'}`;
    }
    const detail = lines.length ? lines.join('\n\n') : String(raw || '').trim();
    return { title, detail: clipDetailText(detail) };
  }

  function retryDelayText(ms) {
    const value = Math.max(0, Number(ms) || 0);
    if (value < 1000) return `${Math.round(value)}ms`;
    if (value < 60000) {
      const seconds = value / 1000;
      return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
    }
    return Format.duration(value);
  }

  function stableJson(value) {
    const normalize = (v) => {
      if (Array.isArray(v)) return v.map(normalize);
      if (v && typeof v === 'object') {
        const out = {};
        for (const key of Object.keys(v).sort()) out[key] = normalize(v[key]);
        return out;
      }
      return v;
    };
    try { return JSON.stringify(normalize(value), null, 2); } catch { return ''; }
  }

  function compactionSummary(v) {
    const result = v && typeof v.result === 'object' && v.result ? v.result : null;
    const summary = (result && typeof result.summary === 'string' ? result.summary : '')
      || (typeof v?.summary === 'string' ? v.summary : '')
      || (typeof v?.message === 'string' ? v.message : '');
    return clipDetailText(summary);
  }

  function eventModelName(value) {
    if (typeof value === 'string') return value.trim();
    if (!value || typeof value !== 'object') return '';
    const provider = String(value.provider || value.providerId || '');
    const id = String(value.id || value.model || value.name || '');
    if (!provider || !id || id.startsWith(`${provider}/`)) return id;
    return `${provider}/${id}`;
  }

  function eventLabel(m) {
    switch (m.kind) {
      case 'compaction':
        return T('Context compacted');
      default:
        return T('Event: {0}', { 0: m.name || m.kind || 'event' });
    }
  }

  // Same fast title the bridge derives from the file: a user-given title record,
  // else the first substantive event in transcript order -- the goal objective for
  // goal-first chats, otherwise the first user prompt. Live, click and reload all
  // produce this exact string instead of waiting for model title generation.
  function titleFromPrompt(t) {
    if (!t) return;
    if (normalizeTitle(t.title)) return;
    const source = t.msgs.find((m) => ((m.role === 'goal' || m.role === 'user') && m.text));
    if (!source) return;
    const next = titleFromText(source.text);
    if (!next || next === t.title) return;
    t.title = next;
    if (t === activeTab()) renderSessions();
  }

  function planScore(phases) {
    let done = 0;
    let total = 0;
    for (const phase of phases || []) {
      for (const task of phase.tasks || []) {
        total += 1;
        if (task.status === 'completed') done += 1;
      }
    }
    return { done, total };
  }

  function planLabel(phases) {
    const { done, total } = planScore(phases);
    return `${T('Plan')} · ${done}/${total}`;
  }

  function planStruct(phases) {
    return (phases || [])
      .map((p) => `${p.name || ''}:${(p.tasks || []).map((t) => t.content || '').join('|')}`)
      .join('||');
  }

  function fillPlan(box, phases) {
    box.textContent = '';
    for (const phase of phases || []) {
      const p = document.createElement('div');
      p.className = 'plan-phase';
      p.textContent = phase.name || T('Plan');
      box.appendChild(p);
      for (const task of phase.tasks || []) {
        const d = document.createElement('div');
        d.className = 'plan-task';
        if (task.status === 'completed') d.classList.add('done');
        else if (task.status === 'in_progress' || task.status === 'in-progress') d.classList.add('active');
        d.textContent = task.content || '';
        box.appendChild(d);
      }
    }
  }

  // Bare links in text that is not run through markdown (user bubbles): blue,
  // clickable in a new tab, selectable/copyable, Alt-click copies the URL.
  const LINK_RE = /\b(https?:\/\/[^\s<>"'`]+|www\.[^\s<>"'`]+)/gi;
  function linkify(text) {
    const frag = document.createDocumentFragment();
    const str = String(text || '');
    let last = 0;
    let match;
    const re = new RegExp(LINK_RE.source, 'gi');
    while ((match = re.exec(str))) {
      const raw = match[0];
      const trimmed = raw.replace(/[.,;:!?)\]}"']+$/, '');
      const tail = raw.slice(trimmed.length);
      if (match.index > last) frag.appendChild(document.createTextNode(str.slice(last, match.index)));
      if (trimmed) {
        const a = document.createElement('a');
        a.className = 'msg-link';
        a.href = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
        a.textContent = trimmed;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = T('Click to open · Alt-click to copy');
        a.addEventListener('click', (e) => {
          if (!e.altKey) return;
          e.preventDefault();
          copyText(a.href);
          ghost(T('Copied'));
        });
        frag.appendChild(a);
      }
      if (tail) frag.appendChild(document.createTextNode(tail));
      last = match.index + raw.length;
    }
    if (last < str.length) frag.appendChild(document.createTextNode(str.slice(last)));
    return frag;
  }

  const GOAL_FOLD_HEIGHT = 104;

  function applyGoalFold(m, el) {
    const text = el.querySelector('.goal-msg-text');
    const toggle = el.querySelector('.goal-fold-toggle');
    if (!text || !toggle) return;
    const foldable = text.scrollHeight > GOAL_FOLD_HEIGHT + 8;
    const open = m.goalExpanded === true;
    el.classList.toggle('goal-foldable', foldable);
    el.classList.toggle('goal-collapsed', foldable && !open);
    toggle.hidden = !foldable;
    toggle.setAttribute('aria-expanded', String(foldable && open));
    const label = toggle.querySelector('.goal-fold-label');
    if (label) label.textContent = open ? T('Show less') : T('Show more');
    toggle.title = open ? T('Collapse message') : T('Expand message');
  }

  function setupGoalFold(m, el) {
    const toggle = el.querySelector('.goal-fold-toggle');
    if (!toggle) return;
    toggle.addEventListener('click', () => {
      if (toggle.hidden) return;
      m.goalExpanded = el.classList.contains('goal-collapsed');
      applyGoalFold(m, el);
      const t = activeTab();
      if (t) {
        t.stick = false;
        t._pinTurn = false;
        t._userScrollAt = performance.now();
      }
      updateJump();
    });
    applyGoalFold(m, el);
  }

  function refreshGoalFolds() {
    for (const el of document.querySelectorAll('.msg.goal')) {
      if (el._msg) applyGoalFold(el._msg, el);
    }
  }

  const USER_FOLD_HEIGHT = 160;
  const USER_FOLD_CHARS = 500;
  const USER_FOLD_LINES = 7;
  const USER_FOLD_MIN_HEIGHT = 120;

  // One rule for old history and freshly sent prompts: any message whose rendered
  // text passes the height limit, or is long by characters/source lines and tall
  // enough to actually be cut, folds. Always create the toggle and re-evaluate on
  // resize/font changes so history rows cannot miss it due to an early heuristic.
  function applyUserFold(m, el) {
    const col = el.querySelector('.user-col');
    const text = el.querySelector('.bubble-text');
    const toggle = el.querySelector('.bubble-toggle');
    if (!col || !text || !toggle) return;
    const natural = text.scrollHeight;
    const content = text.textContent || '';
    const long = content.length > USER_FOLD_CHARS || content.split('\n').length > USER_FOLD_LINES;
    const foldable = natural > USER_FOLD_HEIGHT
      || (natural > USER_FOLD_MIN_HEIGHT && long);
    col.classList.toggle('foldable', foldable);
    toggle.hidden = !foldable;
    const paint = (open) => {
      col.classList.toggle('collapsed', !open);
      toggle.setAttribute('aria-expanded', String(open));
      const label = toggle.querySelector('.bubble-toggle-label');
      if (label) label.textContent = open ? T('Show less') : T('Show more');
      toggle.title = open ? T('Collapse message') : T('Expand message');
    };
    if (!foldable) {
      col.classList.remove('collapsed');
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    paint(m.userExpanded === true);
  }

  function refreshUserFolds() {
    for (const el of document.querySelectorAll('.msg.user')) {
      if (el._msg) applyUserFold(el._msg, el);
    }
  }

  function setupUserFold(m, el) {
    const toggle = el.querySelector('.bubble-toggle');
    if (!toggle) return;
    toggle.addEventListener('click', () => {
      if (toggle.hidden) return;
      const col = el.querySelector('.user-col');
      const open = col && col.classList.contains('collapsed');
      m.userExpanded = open;
      applyUserFold(m, el);
      const t = activeTab();
      // Expanding or collapsing is deliberate reading: stop auto-follow so the
      // viewport does not jump to the bottom or snap the message to the top.
      if (t) {
        t.stick = false;
        t._pinTurn = false;
        t._userScrollAt = performance.now();
      }
      updateJump();
    });
    applyUserFold(m, el);
  }

  function makeMsgEl(m) {
    const live = !!m._live;
    if (m.role === 'turn_footer') return makeTurnFooterEl(m);
    if (m.role === 'notification') {
      const level = ['info', 'warning', 'error'].includes(m.level) ? m.level : 'info';
      const wrap = document.createElement('div');
      wrap.className = `msg notification ${level}`;
      wrap.setAttribute('role', 'status');
      const glyph = document.createElement('span');
      glyph.className = 'notification-glyph';
      glyph.innerHTML = icon(level === 'error' ? 'x' : level === 'warning' ? 'clock' : 'message');
      const text = document.createElement('span');
      text.className = 'notification-text';
      text.textContent = m.text || '';
      wrap.append(glyph, text);
      return wrap;
    }
    if (m.role === 'user') {
      const wrap = document.createElement('div');
      wrap.className = `msg user${live ? ' in' : ''}`;
      const col = document.createElement('div');
      col.className = 'user-col';
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      const cwd = activeTab()?.cwd || '';
      const hasPreview = (m.attachments || []).some((a) => !!attachmentPreview(a, cwd));
      const shownText = m.text === '[image]' && hasPreview ? '' : (m.text || '');
      const copyValue = shownText;
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'bubble-toggle';
      toggle.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = `${icon('chevron-down', 'bubble-toggle-icon')}<span class="bubble-toggle-label"></span>`;
      col.appendChild(toggle);
      const textBox = document.createElement('div');
      textBox.className = 'bubble-text';
      textBox.replaceChildren(linkify(shownText));
      bubble.appendChild(textBox);
      if (m.attachments && m.attachments.length) {
        const strip = document.createElement('div');
        strip.className = 'bubble-attachments';
        for (const a of m.attachments) {
          const item = document.createElement('span');
          const preview = attachmentPreview(a, cwd);
          item.className = `bubble-attachment ${preview ? 'image' : a.kind}`;
          if (preview) {
            const img = document.createElement('img');
            img.src = preview;
            img.alt = a.name;
            if (a.path) { img.dataset.path = a.path; img.dataset.cwd = cwd; }
            item.appendChild(img);
          } else {
            item.innerHTML = icon('file');
          }
          const label = document.createElement('span');
          label.textContent = a.name;
          item.appendChild(label);
          strip.appendChild(item);
        }
        bubble.appendChild(strip);
      }
      col.appendChild(bubble);
      if (copyValue) {
        const actions = document.createElement('div');
        actions.className = 'msg-actions user-actions';
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'msg-action';
        copy.innerHTML = `${icon('copy')}<span>${T('Copy')}</span>`;
        copy.addEventListener('click', async () => {
          // User prompts copy as plain text only; attached file chips stay out.
          await copyText(copyValue);
          copy.querySelector('span').textContent = T('Copied');
          setTimeout(() => { copy.querySelector('span').textContent = T('Copy'); }, 1200);
        });
        actions.appendChild(copy);
        col.appendChild(actions);
      }
      wrap.appendChild(col);
      return wrap;
    }
    if (m.role === 'goal') {
      const labels = {
        set: T('Goal set'), paused: T('Goal paused'), resumed: T('Goal resumed'),
        updated: T('Goal updated'), completed: T('Goal completed'), dropped: T('Goal dropped'),
      };
      const wrap = document.createElement('div');
      wrap.className = `msg goal goal-${m.event || 'set'}`;
      const glyph = document.createElement('div');
      glyph.className = 'goal-msg-glyph';
      glyph.innerHTML = icon('goal');
      const body = document.createElement('div');
      body.className = 'goal-msg-body';
      const head = document.createElement('div');
      head.className = 'goal-msg-head';
      const label = document.createElement('div');
      label.className = 'goal-msg-label';
      label.textContent = labels[m.event] || T('Goal');
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'goal-fold-toggle';
      toggle.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = `${icon('chevron-down', 'goal-fold-icon')}<span class="goal-fold-label"></span>`;
      head.append(label, toggle);
      const text = document.createElement('div');
      text.className = 'goal-msg-text';
      text.textContent = m.text || '';
      const meta = document.createElement('div');
      meta.className = 'goal-msg-meta';
      const parts = [];
      if (m.status) parts.push(goalStatusLabel(m.status));
      if (m.tokensUsed) parts.push(`${fmt(m.tokensUsed)} tok${m.tokenBudget ? ` / ${fmt(m.tokenBudget)}` : ''}`);
      if (m.timeUsedSeconds) parts.push(Format.duration(m.timeUsedSeconds * 1000));
      meta.textContent = parts.join(' · ');
      body.append(head, text, meta);
      wrap.append(glyph, body);
      return wrap;
    }
    if (m.role === 'assistant') {
      const wrap = document.createElement('div');
      wrap.className = `msg assistant${live ? ' in' : ''}`;
      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.innerHTML = icon('hex');
      const body = document.createElement('div');
      body.className = 'body';
      const md = document.createElement('div');
      md.className = 'md';
      m._mdDone = 0;
      body.appendChild(md);
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      actions.hidden = true;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'msg-action';
      copy.innerHTML = `${icon('copy')}<span>${T('Copy')}</span>`;
      copy.addEventListener('click', async () => {
        // Copy what the reader sees (rendered HTML + readable text), not the
        // markdown source: the point of this button is pasting into other pages.
        const md = m._el && m._el.querySelector('.md');
        if (md) await copyRich(clipboardNode(md).innerHTML, clipboardText(md));
        else await copyText(m.text || '');
        copy.querySelector('span').textContent = T('Copied');
        setTimeout(() => { copy.querySelector('span').textContent = T('Copy'); }, 1200);
      });
      actions.appendChild(copy);
      const quote = document.createElement('button');
      quote.type = 'button';
      quote.className = 'msg-action';
      quote.innerHTML = `${icon('quote')}<span>${T('Quote')}</span>`;
      quote.addEventListener('click', () => {
        const src = String(m.text || '').trim();
        const lines = src.split('\n').slice(0, 6).join('\n');
        const quoted = lines.split('\n').map((line) => `> ${line}`).join('\n');
        input.value = `${input.value.trim() ? `${input.value.trim()}\n\n` : ''}${quoted}\n\n`;
        autosize();
        input.focus();
      });
      actions.appendChild(quote);
      body.appendChild(actions);
      m._actions = actions;
      wrap.append(avatar, body);
      return wrap;
    }
    if (m.role === 'thinking') {
      const d = document.createElement('div');
      d.className = 'thinking';
      const glyph = document.createElement('span');
      glyph.className = 'row-glyph';
      glyph.innerHTML = icon('brain');
      const body = document.createElement('div');
      body.className = 'think-body';
      body.textContent = m.text || '';
      d.append(glyph, body);
      return d;
    }
    if (m.role === 'tool') {
      // One line per call, pi-gui style: glyph by tool kind, a compact label, and a
      // status pip with `tool · state` on the right. Output is the expandable body.
      const d = document.createElement('div');
      d.className = 'tool';
      const row = document.createElement('div');
      row.className = 'tool-head';
      const glyph = document.createElement('span');
      glyph.className = 'tool-glyph';
      const glyphKind = toolGlyph(m.name);
      glyph.dataset.kind = glyphKind;
      glyph.innerHTML = icon(glyphKind);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = compactToolLabel(m);
      name.title = m.hint || m.name || '';
      const meta = document.createElement('span');
      meta.className = 'tool-meta';
      const pip = document.createElement('span');
      pip.className = 'tool-pip';
      const label = document.createElement('span');
      label.className = 'tool-state';
      meta.append(pip, label);
      row.append(glyph, name, meta);
      if (m.detail) {
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'tool-copy';
        copy.title = T('Copy output');
        copy.innerHTML = icon('copy');
        copy.addEventListener('click', async (e) => {
          e.stopPropagation();
          await copyText(m.detail);
          copy.classList.add('copied');
          setTimeout(() => copy.classList.remove('copied'), 900);
        });
        row.append(copy);
      }
      const pre = document.createElement('pre');
      pre.className = 'detail';
      pre.textContent = m.detail || '';
      row.addEventListener('click', () => {
        if (!m.detail) return;
        d.classList.toggle('open');
      });
      d.append(row, pre);
      setToolImages(d, m);
      return d;
    }
    if (m.role === 'plan') {
      const d = document.createElement('details');
      d.className = 'plan-card';
      // Collapsed by default: the plan is reference, not the main read. A replayed
      // transcript can hold several snapshots and renderTranscript keeps only the
      // newest open, so the per-message flag alone would reopen all of them.
      d.open = m.open === true;
      const s = document.createElement('summary');
      s.textContent = planLabel(m.phases);
      const body = document.createElement('div');
      body.className = 'plan plan-body';
      fillPlan(body, m.phases);
      d.append(s, body);
      wireDetails(d, s, m);
      return d;
    }
    if (m.role === 'event') {
      const wrap = document.createElement('div');
      wrap.className = 'msg event';
      wrap.dataset.kind = m.kind || 'event';
      wrap.dataset.name = m.name || '';
      const head = document.createElement('div');
      head.className = 'event-head';
      const left = document.createElement('span');
      left.className = 'event-line';
      const labelText = eventLabel(m);
      const hasDetail = !!(m.detail && m.detail !== labelText);
      let pill;
      if (hasDetail) {
        pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'event-pill event-toggle';
        pill.setAttribute('aria-expanded', 'false');
      } else {
        pill = document.createElement('span');
        pill.className = 'event-pill';
      }
      const label = document.createElement('span');
      label.className = 'event-label';
      label.textContent = labelText;
      pill.append(label);
      if (hasDetail) pill.insertAdjacentHTML('beforeend', icon('chevron-down', 'event-chevron'));
      pill.title = labelText;
      const right = document.createElement('span');
      right.className = 'event-line';
      head.append(left, pill, right);
      wrap.append(head);
      if (hasDetail) {
        const detail = document.createElement('div');
        detail.className = 'event-detail';
        detail.hidden = true;
        detail.textContent = m.detail;
        pill.addEventListener('click', () => {
          const open = detail.hidden;
          detail.hidden = !open;
          pill.setAttribute('aria-expanded', String(open));
          wrap.classList.toggle('open', open);
        });
        wrap.append(detail);
      }
      return wrap;
    }
    if (m.role === 'command') {
      const box = document.createElement('div');
      box.className = 'msg command';
      box.innerHTML = `<div class="command-output"><div class="command-label"><span class="command-dot"></span><span class="command-name"></span><button type="button" class="chip command-copy"></button></div><pre></pre></div>`;
      box.querySelector('.command-name').textContent = m.name ? `/${m.name}` : T('omp output');
      box.querySelector('pre').textContent = m.text || '';
      const copy = box.querySelector('.command-copy');
      copy.textContent = T('Copy');
      copy.onclick = () => {
        navigator.clipboard?.writeText(m.text || '').catch(() => {});
        ghost(T('Copied'));
      };
      return box;
    }
    const n = document.createElement('div');
    n.className = 'notice';
    n.textContent = m.text || '';
    // A dead child (refused resume, crash) leaves the tab unusable; one click
    // starts a fresh chat in the same folder instead of reloading the page.
    if (m.retry) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn notice-retry';
      b.textContent = T('Start a new chat');
      b.addEventListener('click', () => { createTab({ cwd: m.cwd || activeTab()?.cwd || '' }); });
      n.appendChild(b);
    }
    return n;
  }

  function toolText(x) {
    if (x == null) return '';
    if (typeof x === 'string') return x;
    const parts = x.content || x.result || x.partialResult;
    if (Array.isArray(parts)) {
      return parts.map((p) => (typeof p === 'string' ? p : p.text || p.thinking || '')).filter(Boolean).join('\n');
    }
    if (typeof parts === 'string') return parts;
    if (typeof x.text === 'string') return x.text;
    return JSON.stringify(x, null, 2);
  }

  function toolImages(x) {
    if (!x || typeof x !== 'object') return [];
    const parts = x.content || x.result || x.partialResult;
    const list = Array.isArray(parts) ? parts : Array.isArray(x.images) ? x.images : [];
    return list
      .filter((p) => p && (p.type === 'image' || p.data || p.url) && (p.data || p.url || p.source?.data))
      .slice(0, 4)
      .map((p) => ({
        mimeType: p.mimeType || p.source?.media_type || 'image/png',
        data: p.data || p.source?.data,
        url: p.url,
      }));
  }

  function setToolImages(d, m) {
    const imgs = m.images || [];
    let box = d.querySelector('.tool-images');
    if (!imgs.length) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement('div');
      box.className = 'tool-images';
      d.append(box);
    }
    const sig = `${imgs.length}:${imgs[0].url || imgs[0].data.slice(0, 24)}`;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.replaceChildren(...imgs.map((im) => {
      const el = document.createElement('img');
      el.src = im.url || `data:${im.mimeType};base64,${im.data}`;
      el.alt = m.name || 'tool output';
      el.loading = 'lazy';
      if (im.url && im.url.startsWith('/tool-image/')) el.dataset.path = `~/.cache/omp-web/tool-images/${im.url.split('/').pop()}`;
      return el;
    }));
  }

  // Local file paths in markdown images (Downloads, temp outputs) cannot be
  // loaded by the browser directly: `file://` is stripped by the sanitizer and
  // absolute paths hit omp-web's origin and 404 (alt text only). Route them
  // through the authenticated local-image endpoint while keeping remote/data
  // images untouched.
  function localImageUrl(path, cwd) {
    const q = new URLSearchParams({ token, path: String(path) });
    if (cwd) q.set('cwd', String(cwd));
    return `/local-image?${q.toString()}`;
  }
  function localImageSource(href, cwd) {
    let s = String(href || '').trim();
    if (!s) return '';
    if (/^(?:https?:|data:|blob:|\/\/|\/local-image(?:\?|$)|\/tool-image\/)/i.test(s)) return s;
    if (/^file:\/\//i.test(s)) {
      s = s.replace(/^file:\/\/(?:localhost)?/i, '');
      try { s = decodeURIComponent(s); } catch {}
    }
    return localImageUrl(s, cwd);
  }
  const mdRenderer = new marked.Renderer();
  const mdBaseImage = mdRenderer.image.bind(mdRenderer);
  mdRenderer.image = function (token) {
    return mdBaseImage({ ...token, href: localImageSource(token.href, activeTab()?.cwd || '') });
  };
  // CommonMark rejects spaces in a bare image destination, so an agent writing
  // `![shot](/Users/me/Downloads/my shot.png)` would render the alt text/raw
  // syntax instead of an image. Wrap local destinations with spaces in <...>;
  // skip fenced and inline code so examples stay verbatim.
  function normalizeLocalMarkdownImages(text) {
    const lines = String(text || '').split('\n');
    let fence = '';
    return lines.map((line) => {
      const fm = /^\s*(```+|~~~+)/.exec(line);
      if (fm) {
        if (!fence) fence = fm[1][0];
        else if (fm[1][0] === fence) fence = '';
        return line;
      }
      if (fence) return line;
      return line.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (whole, alt, dest, offset, full) => {
        if ((full.slice(0, offset).match(/`/g) || []).length % 2) return whole;
        let raw = dest.trim();
        let title = '';
        if (!raw.startsWith('<')) {
          const tm = /\s+("[^"]*"|'[^']*')$/.exec(raw);
          if (tm) { raw = raw.slice(0, tm.index).trim(); title = tm[0]; }
        } else {
          return whole;
        }
        if (/^(?:https?:|data:|blob:|\/\/|\/local-image(?:\?|$)|\/tool-image\/)/i.test(raw)) return whole;
        if (!/\s/.test(raw)) return whole;
        return `![${alt}](<${raw}>${title})`;
      });
    }).join('\n');
  }
  function parseMarkdown(text) {
    return marked.parse(normalizeLocalMarkdownImages(text), { renderer: mdRenderer });
  }

  function applyMarkdown(target, html) {
    if (target.dataset.html === html) return false;
    target.dataset.html = html;
    const box = document.createElement('div');
    box.innerHTML = html;
    const old = [...target.children];
    const next = [...box.children];
    const count = Math.max(old.length, next.length);
    for (let i = 0; i < count; i += 1) {
      if (i >= next.length) old[i].remove();
      else if (i >= old.length) target.appendChild(next[i]);
      else if (old[i].outerHTML !== next[i].outerHTML) target.replaceChild(next[i], old[i]);
    }
    return true;
  }

  // Boundary of the settled prefix: everything except the trailing run of top-level
  // blocks. Lists and reference links stay in the tail — see web/stream-md.js.
  const mdBlockEnd = StreamMd.blockEnd;

  function renderStreamingMarkdown(target, full) {
    if (target._mdDone == null || full.length < target._mdDone || full.length < (target._mdScanned || 0)) {
      target.textContent = '';
      target._mdDone = 0;
      target._mdEnd = null;
      target._mdScanned = 0;
    }
    let tail = target.lastElementChild;
    if (!tail || !tail.classList.contains('md-tail')) {
      tail = document.createElement('div');
      tail.className = 'md-tail';
      target.appendChild(tail);
    }
    // Block boundaries can only change when a new line arrives; avoid lexing
    // the whole reply on every character tick.
    const fresh = full.slice(target._mdScanned || 0);
    if (target._mdEnd == null || fresh.includes('\n')) target._mdEnd = mdBlockEnd(full);
    target._mdScanned = full.length;
    const end = target._mdEnd || 0;
    if (end > target._mdDone) {
      const html = DOMPurify.sanitize(parseMarkdown(full.slice(target._mdDone, end)));
      const box = document.createElement('div');
      box.innerHTML = html;
      tail.textContent = '';
      while (box.firstChild) target.insertBefore(box.firstChild, tail);
      target._mdDone = end;
    }
    const tailHtml = DOMPurify.sanitize(parseMarkdown(full.slice(target._mdDone)));
    if (tail.dataset.html !== tailHtml) {
      tail.dataset.html = tailHtml;
      tail.innerHTML = tailHtml;
    }
  }

  function paintMsg(m, streamTick = false) {
    if (!m._el) return;
    if (m.role === 'assistant') {
      if (m._actions) m._actions.hidden = !!m.streaming;
      const target = m._el.querySelector('.md');
      if (m.streaming) {
        m._streamed = true;
        const now = performance.now();
        if (streamTick && m._mdAt && now - m._mdAt < 50) return;
        m._mdAt = now;
        const shown = m._shown == null ? (m.text || '').length : m._shown;
        target.classList.add('streaming');
        renderStreamingMarkdown(target, (m.text || '').slice(0, shown));
        return;
      }
      const before = target.offsetHeight;
      target.classList.remove('streaming');
      const tail = target.lastElementChild;
      if (tail && tail.classList.contains('md-tail')) tail.remove();
      const next = DOMPurify.sanitize(parseMarkdown(m.text || ''));
      const changed = applyMarkdown(target, next);
      decorate(target);
      if (!m._streamed && changed && before && target.offsetHeight !== before) animateHeight(target, before, target.offsetHeight);
    } else if (m.role === 'thinking') {
      const text = m.text || '';
      m._el.style.display = text.trim() ? '' : 'none';
      m._el.classList.toggle('live', !!m.live);
      m._el.querySelector('.think-body').textContent = text;
    } else if (m.role === 'plan') {
      const s = m._el.querySelector('summary');
      if (s) s.textContent = planLabel(m.phases);
      const body = m._el.querySelector('.plan-body');
      if (body) fillPlan(body, m.phases);
    } else if (m.role === 'tool') {
      m._el.classList.toggle('live', !m.done);
      m._el.classList.toggle('ok', !!m.done && !m.failed);
      m._el.classList.toggle('fail', !!m.done && !!m.failed);
      const label = m._el.querySelector('.tool-state');
      if (label) label.textContent = `${m.name || 'tool'} · ${toolState(m)}`;
      const nameEl = m._el.querySelector('.name');
      if (nameEl) nameEl.textContent = compactToolLabel(m);
      const detail = m._el.querySelector('.detail');
      const nextDetail = m.detail || '';
      if (detail.textContent !== nextDetail) detail.textContent = nextDetail;
      setToolImages(m._el, m);
      // Growing output inside an open row: follow it unless the reader scrolled away.
      if (detail.classList.contains('open') || m._el.classList.contains('open')) {
        const near = detail.scrollHeight - detail.scrollTop - detail.clientHeight < 40;
        if (near) detail.scrollTop = detail.scrollHeight;
      }
    }
  }

  // Rows are appended to the card and then grow in place as text streams, so the
  // card's own scroll surface must follow too — transcript follow alone leaves the
  // newest row below the card's visible area.
  // A card follows its newest row unless the reader scrolled up inside it.
  // The flag is per-card so scrolling one card never affects another.
  function cardFollows(body) {
    return !!body && body._follow !== false;
  }

  function stickCard(body) {
    if (!cardFollows(body)) return;
    const gap = body.scrollHeight - body.scrollTop - body.clientHeight;
    if (gap > 0) {
      // Ignore the scroll event this causes, but never leak the flag: a short
      // timer clears it even if no event arrives (or two stick calls race).
      body._selfScroll = true;
      body.scrollTop = body.scrollHeight;
      clearTimeout(body._selfTimer);
      body._selfTimer = setTimeout(() => { body._selfScroll = false; }, 120);
    }
  }

  // A reader who scrolls this card back to its bottom resumes the follow; one who
  // scrolls up stops it. Our own stickCard() never counts as a gesture.
  function noteCardScroll(body) {
    if (body._selfScroll) { body._selfScroll = false; return; }
    const gap = body.scrollHeight - body.scrollTop - body.clientHeight;
    if (gap <= 8) body._follow = true;
    else body._follow = false;
  }

  function wireCard(body) {
    body._follow = true;
    body.addEventListener('scroll', () => noteCardScroll(body), { passive: true });
  }

  function followCard(m) {
    const body = m && m._el && m._el.parentElement;
    if (!body || !body.classList.contains('ta-body')) return;
    stickCard(body);
  }

  function schedulePaint(m) {
    if (!m || m._raf) return;
    m._raf = requestAnimationFrame(() => {
      m._raf = 0;
      paintMsg(m);
      followCard(m);
      const t = activeTab();
      if (t) t.follow(false);
    });
  }

  let streamRaf = 0;
  function scheduleStreamTick() {
    if (streamRaf) return;
    streamRaf = requestAnimationFrame(streamTick);
  }

  function streamTick() {
    streamRaf = 0;
    const t = activeTab();
    if (!t) return;
    let more = false;
    for (const m of t.streamingMsgs) {
      if (!m.streaming) { t.streamingMsgs.delete(m); continue; }
      const len = (m.text || '').length;
      if (m._shown == null) m._shown = 0;
      if (m._shown < len) {
        const gap = len - m._shown;
        // Steady reveal, but catch up with the backlog: a fixed 4 chars/frame
        // leaves a long reply seconds behind the model and keeps the frame loop
        // busy the whole time.
        const step = Math.min(gap, Math.max(4, Math.min(64, Math.ceil(gap / 6))));
        m._shown = Math.min(len, m._shown + step);
        paintMsg(m, true);
        more = true;
      } else if (m.streamingDone) {
        m.streaming = false;
        paintMsg(m);
        t.streamingMsgs.delete(m);
        t.follow(false);
      }
    }
    if (more) {
      t.follow(false);
      scheduleStreamTick();
    }
  }

  function finishStreaming(m) {
    if (!m || m.role !== 'assistant') return;
    m.streamingDone = true;
    if (!m.text) { m.streaming = false; paintMsg(m); }
    else m._shown = m.text.length;
    scheduleStreamTick();
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
  }

  // Rich copy: paste into Docs/Word/Notion keeps headings, lists, tables and
  // code; plain-text targets get `text` (tables as TSV so spreadsheets split
  // cells). Raw markdown is never what the reader sees, so never copy it.
  async function copyRich(html, text) {
    const plain = String(text == null ? '' : text);
    if (html != null && window.ClipboardItem && navigator.clipboard?.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        })]);
        return;
      } catch {}
    }
    let handled = false;
    const onCopy = (e) => {
      if (!e.clipboardData) return;
      e.preventDefault();
      if (html != null) e.clipboardData.setData('text/html', html);
      e.clipboardData.setData('text/plain', plain);
      handled = true;
    };
    document.addEventListener('copy', onCopy, true);
    try { document.execCommand('copy'); } catch {}
    document.removeEventListener('copy', onCopy, true);
    if (!handled) await copyText(plain);
  }

  // Rendered DOM -> clean clipboard node: drop our buttons/labels, keep inline
  // code as <code> and paths as text, unwrap the table/code chrome wrappers.
  function clipboardNode(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll('button').forEach((n) => { if (!n.classList.contains('chip')) n.remove(); });
    clone.querySelectorAll('.md-card-head, .code-head, .msg-actions, .md-tail').forEach((n) => n.remove());
    clone.querySelectorAll('.chip').forEach((n) => {
      const el = document.createElement(n.tagName === 'CODE' ? 'code' : 'span');
      el.textContent = n.textContent;
      n.replaceWith(el);
    });
    clone.querySelectorAll('.md-card, .code-wrap, .md-table-scroll').forEach((w) => w.replaceWith(...w.childNodes));
    clone.querySelectorAll('[data-code]').forEach((n) => n.removeAttribute('data-code'));
    return clone;
  }

  // Plain-text mirror that keeps block breaks and emits tables as TSV (what
  // spreadsheets and plain editors expect), rather than running cells together.
  function clipboardText(root) {
    const clone = clipboardNode(root);
    const walk = (node) => {
      if (node.nodeType === 3) return node.nodeValue;
      if (node.nodeType !== 1) return '';
      const tag = node.tagName;
      if (tag === 'BR') return '\n';
      if (tag === 'TABLE') {
        return [...node.rows].map((row) => [...row.cells]
          .map((cell) => walk(cell).replace(/\s+/g, ' ').trim())
          .join('\t')).join('\n') + '\n';
      }
      if (tag === 'PRE') return (node.textContent || '').replace(/\n+$/, '') + '\n';
      let out = '';
      for (const child of node.childNodes) out += walk(child);
      if (/^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|TR|SECTION|ARTICLE)$/.test(tag)) {
        return out.replace(/[ \t]+\n/g, '\n').trimEnd() + '\n';
      }
      return out;
    };
    return walk(clone).replace(/\n{3,}/g, '\n\n').trim();
  }

  // Anything that is not prose reads as a surface you can copy: tables, code,
  // paths. Links stay links (blue, new tab) and are never chipped.
  // A path must look like one: two or more segments, an explicit ./ ~/ prefix,
  // or a file extension. A lone "/word" is prose ("mờ/phóng to"), not a path.
  const MD_PATH = /((?:~|\.{1,2})(?:\/[\w.@+-]+)+|(?:\/[\w.@+-]+){2,}\/?|\/[\w.@+-]+\.[a-z0-9]{1,8}\b|[\w.@+-]+\/[\w.@+-]*\.[a-z0-9]{1,8}\b|[\w.@+-]+(?:\/[\w.@+-]+){2,})/g;

  function copyChip(label, cls, payload, html) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `chip ${cls}`;
    b.textContent = label;
    b.title = T('Copy');
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (html != null) await copyRich(html, payload == null ? label : payload);
      else await copyText(payload == null ? label : payload);
      b.classList.add('copied');
      setTimeout(() => b.classList.remove('copied'), 900);
    });
    return b;
  }

  function tableText(table) {
    return [...table.rows]
      .map((row) => [...row.cells]
        .map((cell) => cell.textContent.trim().replace(/\s*\n\s*/g, ' '))
        .join('\t'))
      .join('\n');
  }

  function knownProjectFile(raw) {
    const t = activeTab();
    if (!t) return '';
    let p = String(raw || '').replace(/\\/g, '/').trim();
    const cwd = String(t.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (cwd && p.startsWith(`${cwd}/`)) p = p.slice(cwd.length + 1);
    if (p.startsWith('./')) p = p.slice(2);
    if (!p || p.startsWith('/') || p.startsWith('../') || p.startsWith('~')) return '';
    const list = S.files && S.files.cwd === t.cwd && Array.isArray(S.files.list) ? S.files.list : [];
    if (list.includes(p)) return p;
    if (list.length && !p.includes(':')) {
      const matches = list.filter((f) => f.endsWith(`/${p}`));
      if (matches.length === 1) return matches[0];
    }
    return '';
  }

  const FileLinks = window.OmpFileLinks;

  function fileLinkOptions() {
    const t = activeTab();
    return {
      cwd: t ? t.cwd || '' : '',
      knownFile: (path) => knownProjectFile(path),
    };
  }

  function parseFileLineSuffix(text) {
    return FileLinks.parseLineSuffix(text);
  }

  function parseInlineFileRef(raw) {
    return FileLinks.parseInline(raw, fileLinkOptions());
  }

  function parseMarkdownFileLink(href) {
    return FileLinks.parseMarkdownHref(href, fileLinkOptions());
  }

  function decoratePaths(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      if (parent && !parent.closest('a, code, pre, button, .md-card-head, .path-chip')
        && node.nodeValue.includes('/')) {
        nodes.push(node);
      }
      node = walker.nextNode();
    }
    for (const textNode of nodes) {
      const parts = String(textNode.nodeValue).split(MD_PATH);
      if (parts.length < 3) continue;
      const frag = document.createDocumentFragment();
      parts.forEach((part, i) => {
        if (i % 2) {
          const trimmed = part.replace(/[.,;:)\]}]+$/, '');
          const tail = part.slice(trimmed.length);
          if (!trimmed || trimmed.includes('://')) {
            frag.appendChild(document.createTextNode(part));
            return;
          }
          const chip = copyChip(trimmed, 'path-chip');
          const fileRef = parseInlineFileRef(trimmed);
          if (fileRef) {
            chip.classList.add('file-ref');
            chip.title = T('Click to copy · Alt-click to open file');
            chip.addEventListener('click', (event) => {
              if (!event.altKey) return;
              event.preventDefault();
              event.stopImmediatePropagation();
              openFileInPanel(fileRef.path, fileRef.line);
            }, true);
          }
          frag.appendChild(chip);
          if (tail) frag.appendChild(document.createTextNode(tail));
        } else if (part) {
          frag.appendChild(document.createTextNode(part));
        }
      });
      textNode.parentNode.replaceChild(frag, textNode);
    }
  }

  function decorate(root) {
    root.querySelectorAll('a[href]').forEach((a) => {
      const ref = parseMarkdownFileLink(a.getAttribute('href') || '');
      if (ref) {
        a.classList.add('file-link');
        a.removeAttribute('target');
        a.title = ref.line ? `${T('Open file')} · ${ref.path}:${ref.line}` : T('Open file');
        a.addEventListener('click', (event) => {
          event.preventDefault();
          openFileInPanel(ref.path, ref.line);
        });
        return;
      }
      a.target = '_blank';
      a.rel = 'noreferrer noopener';
    });
    // Raw HTML <img src="/Users/..."> also bypassed markdown's renderer. Point
    // every still-local src at the authenticated local-image endpoint.
    root.querySelectorAll('img[src]').forEach((img) => {
      const raw = img.getAttribute('src') || '';
      const next = localImageSource(raw, activeTab()?.cwd || '');
      if (next && next !== raw) img.setAttribute('src', next);
    });
    root.querySelectorAll('table').forEach((table) => {
      if (table.closest('.md-card')) return;
      const wrap = document.createElement('div');
      wrap.className = 'md-card';
      const head = document.createElement('div');
      head.className = 'md-card-head';
      const label = document.createElement('span');
      label.textContent = T('Table');
      head.appendChild(label);
      head.appendChild(copyChip(T('Copy'), 'md-card-copy', tableText(table), clipboardNode(table).outerHTML));
      wrap.appendChild(head);
      const scroll = document.createElement('div');
      scroll.className = 'md-table-scroll';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(scroll);
      scroll.appendChild(table);
    });
    root.querySelectorAll('code').forEach((code) => {
      if (code.closest('pre')) return;
      if (code.classList.contains('chip')) return;
      // A URL the model wrapped in backticks is still a link, not a code box.
      const urlText = String(code.textContent || '').trim();
      if (/^(https?:\/\/|www\.)[^\s]+$/i.test(urlText)) {
        const a = document.createElement('a');
        a.href = /^www\./i.test(urlText) ? `https://${urlText}` : urlText;
        a.textContent = urlText;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = T('Click to open · Alt-click to copy');
        a.addEventListener('click', (e) => {
          if (!e.altKey) return;
          e.preventDefault();
          copyText(a.href);
          ghost(T('Copied'));
        });
        code.replaceWith(a);
        return;
      }
      const fileRef = parseInlineFileRef(urlText);
      code.classList.add('chip', 'inline-chip');
      if (fileRef) {
        code.classList.add('file-ref');
        code.title = T('Click to copy · Alt-click to open file');
      } else {
        code.title = T('Copy');
      }
      code.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.altKey && fileRef) {
          openFileInPanel(fileRef.path, fileRef.line);
          return;
        }
        await copyText(code.textContent || '');
        code.classList.add('copied');
        setTimeout(() => code.classList.remove('copied'), 900);
      });
    });
    decoratePaths(root);
    root.querySelectorAll('pre').forEach((pre) => {
      // The button must not live inside the horizontally scrolling <pre>, or it
      // slides out of view when a long line is scrolled. Wrap first, then pin it
      // to the wrapper so only the code moves.
      pre.querySelectorAll(':scope > .copy-code').forEach((n) => n.remove());
      let wrap = pre.parentElement;
      if (!wrap || !wrap.classList.contains('code-wrap')) {
        wrap = document.createElement('div');
        wrap.className = 'code-wrap';
        pre.parentNode.insertBefore(wrap, pre);
        wrap.appendChild(pre);
      }
      pre.dataset.code = (pre.querySelector('code') || pre).textContent;
      let head = wrap.querySelector(':scope > .code-head');
      if (!head) {
        head = document.createElement('div');
        head.className = 'code-head';
        wrap.insertBefore(head, pre);
      }
      const codeEl = pre.querySelector('code');
      const lang = (codeEl && /language-([\w+-]+)/.exec(codeEl.className) || [])[1] || 'code';
      if (head.dataset.lang !== lang) {
        head.dataset.lang = lang;
        const label = document.createElement('span');
        label.textContent = lang;
        head.replaceChildren(label);
        const old = wrap.querySelector(':scope > .copy-code');
        if (old) old.remove();
      }
      if (head.querySelector(':scope > .copy-code')) return;
      const b = document.createElement('button');
      b.className = 'copy-code';
      b.type = 'button';
      b.textContent = T('Copy');
      b.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await copyText(pre.dataset.code || '');
        b.textContent = T('Copied');
        setTimeout(() => { b.textContent = T('Copy'); }, 1200);
      });
      head.appendChild(b);
    });
  }

  function renderStarters(force = false) {
    const root = $('starters');
    if (!root) return;
    if (!force && root.childElementCount) return;
    root.textContent = '';
    const items = [
      T('Summarize this project in 5 lines'),
      T('Check the current build for errors'),
      T('Review uncommitted changes'),
    ];
    for (const text of items) {
      const b = document.createElement('button');
      b.className = 'starter';
      b.type = 'button';
      b.textContent = T(text);
      b.addEventListener('click', () => { input.value = text; const t = activeTab(); if (t) { t.draft = text; saveDraft(t); } autosize(); input.focus(); });
      root.appendChild(b);
    }
  }

  function renderComposer() {
    const t = activeTab();
    if (!t) return;
    const goalMode = !!t.goalCompose;
    if (input.value !== t.draft) input.value = t.draft || '';
    input.placeholder = goalMode ? T('Describe the goal…') : t.busy ? T('Do something…') : T('Ask omp anything…');
    autosize();
    $('plusBtn')?.classList.toggle('hidden', goalMode);
    $('goalModeChip')?.classList.toggle('hidden', !goalMode);
    $('goalComposeBar')?.classList.toggle('hidden', !goalMode);
    $('composer').classList.toggle('goal-mode', goalMode);
    const send = $('send');
    send.title = goalMode ? T('Start goal') : T('Send');
    send.setAttribute('aria-label', goalMode ? T('Start goal') : T('Send'));
    $('stop').classList.toggle('hidden', !t.busy);
    send.disabled = !t.ready;
    $('composer').classList.toggle('busy', t.busy);
    dragonAnimate(t.busy);
    $('composer').setAttribute('aria-busy', t.busy ? 'true' : 'false');
    $('busyHint').textContent = t.busy ? T('omp is running…') : '';
    $('hintText').textContent = t.lost
      ? T('This chat is not on disk — copy it before restarting omp-web')
      : t.ready
        ? (t.busy ? T('Enter to queue · Alt+Enter to steer') : T('Enter to send · Shift+Enter newline · paste or drop files'))
        : (t.offline ? T('omp failed to start — press Enter to retry') : T('omp is starting…'));
    renderAttachments();
    renderQueue();
    updatePending();
    drawPalette();
  }

  const IMAGE_TYPES = /^image\//i;
  // Small PNG/JPEG/WebP bytes are sent as-is: re-encoding them through a canvas
  // throws away text sharpness, and omp already downsizes large images itself.
  const RAW_IMAGE_TYPES = /^image\/(png|jpe?g|webp)$/i;
  const RAW_IMAGE_MAX = 800_000;
  const MAX_ATTACHMENTS = 8;
  const MAX_UPLOAD = 20 * 1024 * 1024;
  const IMAGE_NAME_TYPES = /\.(png|jpe?g|gif|webp|bmp|avif|svg|ico|tiff?|heic|heif)$/i;
  const IMAGE_MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff' };
  function imageNameMime(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    return m ? (IMAGE_MIME_BY_EXT[m[1].toLowerCase()] || '') : '';
  }
  function isImageFile(file) {
    return /^image\//i.test(String(file?.type || '')) || IMAGE_NAME_TYPES.test(String(file?.name || ''));
  }
  function attachmentPreview(a, cwd) {
    if (!a) return '';
    if (a.preview) return a.preview;
    if (a.path && (a.kind === 'image' || imageNameMime(a.name))) return localImageUrl(a.path, cwd);
    return '';
  }
  function uploadName(name, mime) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' }[mime];
    if (!ext) return name;
    return `${String(name || 'image').replace(/\.[^./]+$/, '')}.${ext}`;
  }

  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('read failed'));
      reader.readAsDataURL(file);
    });
  }

  async function prepareImage(file) {
    try {
      const bitmap = await createImageBitmap(file);
      const max = 1400;
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      let quality = 0.86;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > 800_000 && quality > 0.45) {
        quality -= 0.1;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
      return dataUrl;
    } catch {
      return readDataUrl(file);
    }
  }

  function attachmentSize(n) {
    return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
  }

  function removeAttachment(id) {
    const t = activeTab();
    if (!t) return;
    const gone = t.attachments.find((a) => a.id === id);
    // Only copies made by the upload endpoint are ours to delete. Attach-by-path
    // entries point at the user's original file and stay untouched.
    if (gone && gone.cachePath) t.send({ type: 'delete_upload', path: gone.cachePath });
    t.attachments = t.attachments.filter((a) => a.id !== id);
    renderAttachments();
  }

  async function addFiles(list) {
    const t = activeTab();
    if (!t) return;
    const files = [...list].filter(Boolean);
    if (!files.length) return;
    if (t.attachments.length + files.length > MAX_ATTACHMENTS) {
      ghost(T('Up to {0} files per message', {0: MAX_ATTACHMENTS}));
      return;
    }
    for (const file of files) {
      if (file.size > MAX_UPLOAD) { ghost(T('{0}: file exceeds 20 MB — use Attach by path', {0: file.name})); continue; }
      const id = `a${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const image = isImageFile(file);
      const keepOriginal = image && file.size <= RAW_IMAGE_MAX
        && (RAW_IMAGE_TYPES.test(String(file.type || '')) || /\.(png|jpe?g|webp)$/i.test(file.name || ''));
      const item = {
        id, name: file.name || 'file', mime: file.type || imageNameMime(file.name) || 'application/octet-stream',
        size: file.size, kind: image ? 'image' : 'file', status: 'uploading',
      };
      t.attachments.push(item);
      renderAttachments();
      try {
        let dataUrl = image && !keepOriginal ? await prepareImage(file) : await readDataUrl(file);
        if (image && !/^data:image\//i.test(dataUrl)) {
          const mime = imageNameMime(item.name) || file.type || 'image/png';
          const comma = dataUrl.indexOf(',');
          if (comma >= 0) dataUrl = `data:${mime};base64,${dataUrl.slice(comma + 1)}`;
        }
        const dataMime = /^data:([^;,]+)/.exec(dataUrl)?.[1] || '';
        if (image) {
          item.preview = dataUrl;
          item.b64 = dataUrl.split(',')[1] || '';
          item.mime = /^image\//i.test(dataMime) ? dataMime : (imageNameMime(item.name) || file.type || 'image/png');
        }
        // Keep the served copy so the transcript can show it, reveal it in
        // Finder, and still render it after the inline base64 prompt is gone.
        if (!t.send({ type: 'upload', id, name: uploadName(item.name, item.mime), mime: item.mime, data: item.b64 || dataUrl.split(',')[1] || '' })) {
          item.status = 'error'; item.error = 'disconnected';
        }
      } catch {
        item.status = 'error'; item.error = 'read failed';
      }
      if (t === activeTab()) renderAttachments();
    }
  }

  function renderAttachments() {
    const root = $('attachments');
    if (!root) return;
    const t = activeTab();
    const items = t?.attachments || [];
    root.textContent = '';
    root.classList.toggle('hidden', !items.length);
    if (!items.length) return;
    for (const a of items) {
      const node = document.createElement('div');
      node.className = `attachment ${a.kind}${a.status === 'error' ? ' error' : ''}${a.status === 'uploading' ? ' uploading' : ''}`;
      const preview = attachmentPreview(a, t.cwd || '');
      if (preview) {
        const img = document.createElement('img');
        img.src = preview;
        img.alt = a.name;
        if (a.path) { img.dataset.path = a.path; img.dataset.cwd = t.cwd || ''; }
        node.appendChild(img);
      } else {
        const ic = document.createElement('span');
        ic.className = 'attachment-icon';
        ic.innerHTML = icon('file');
        node.appendChild(ic);
      }
      const meta = document.createElement('span');
      meta.className = 'attachment-meta';
      const name = document.createElement('span');
      name.className = 'attachment-name';
      name.textContent = a.name;
      name.title = a.name;
      const sub = document.createElement('span');
      sub.className = 'attachment-sub';
      sub.textContent = a.status === 'uploading' ? T('uploading…') : a.status === 'error' ? (a.error || T('upload failed')) : a.isDir ? T('folder') : attachmentSize(a.size);
      meta.append(name, sub);
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'attachment-remove';
      x.title = T('Remove {0}', {0: a.name});
      x.setAttribute('aria-label', T('Remove {0}', {0: a.name}));
      x.innerHTML = icon('x');
      x.addEventListener('click', () => removeAttachment(a.id));
      node.append(meta, x);
      root.appendChild(node);
    }
  }

  function renderQueue() {
    const t = activeTab();
    const root = $('queue');
    root.textContent = '';
    if (!t) return;
    const local = (t.pending || []).map((p) => ({ ...p, local: true }));
    const external = [
      ...(t.queue.steering || []).map((text) => ({ text, queue: 'steering' })),
      ...(t.queue.followUp || []).map((text) => ({ text, queue: 'followUp' })),
    ];
    for (const item of local) {
      const chip = document.createElement('div');
      chip.className = 'queue-chip queued';
      const kind = document.createElement('span');
      kind.className = 'queue-kind';
      kind.textContent = T('queued');
      const s = document.createElement('span');
      s.textContent = item.text || T('{0} attachment(s)', {0: item.attachments?.length || 0});
      s.title = s.textContent;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.title = T('Edit queued message');
      edit.setAttribute('aria-label', T('Edit queued message'));
      edit.appendChild(svgEl('pencil'));
      edit.addEventListener('click', () => editQueued(item.id));
      const x = document.createElement('button');
      x.type = 'button';
      x.title = T('Remove queued message');
      x.setAttribute('aria-label', T('Remove queued message'));
      x.appendChild(svgEl('x'));
      x.addEventListener('click', () => removeQueued(item.id));
      const sendNowBtn = document.createElement('button');
      sendNowBtn.type = 'button';
      sendNowBtn.className = 'queue-send';
      sendNowBtn.title = T('Send now');
      sendNowBtn.setAttribute('aria-label', T('Send now'));
      sendNowBtn.appendChild(svgEl('arrow-up'));
      sendNowBtn.addEventListener('click', () => sendQueuedNow(item.id));
      chip.append(kind, s, ...(t.busy && t.ready && !t.offline ? [sendNowBtn] : []), edit, x);
      root.appendChild(chip);
    }
    for (const item of external) {
      const chip = document.createElement('div');
      chip.className = `queue-chip ${item.queue === 'steering' ? 'steering' : 'follow-up'}`;
      const kind = document.createElement('span');
      kind.className = 'queue-kind';
      kind.textContent = item.queue === 'steering' ? T('steer') : T('next');
      const s = document.createElement('span');
      s.textContent = item.text;
      s.title = item.text;
      const x = document.createElement('button');
      x.type = 'button';
      x.title = T('Remove queued message');
      x.setAttribute('aria-label', T('Remove queued message'));
      x.appendChild(svgEl('x'));
      x.addEventListener('click', () => { t.send({ type: 'remove_queued', message: item.text, queue: item.queue }); });
      chip.append(kind, s, x);
      root.appendChild(chip);
    }
  }

  function renderActivity() {
    const t = activeTab();
    if (!t) return;
    const tools = t.msgs.filter((m) => m.role === 'tool');
    $('activityCount').textContent = tools.length ? String(tools.length) : '';
    const root = $('tools');
    root.textContent = '';
    if (!tools.length) {
      const s = document.createElement('span');
      s.className = 'muted';
      s.textContent = T('No tools yet.');
      root.appendChild(s);
    } else {
      for (const tool of tools.slice(-8)) {
        const row = document.createElement('div');
        row.className = 'tool-row';
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = tool.name || 'tool';
        n.title = tool.hint || '';
        const mark = document.createElement('span');
        if (!tool.done) { mark.className = 'spin'; }
        else { mark.className = tool.failed ? 'fail' : 'ok'; mark.textContent = tool.failed ? '✕' : '✓'; }
        row.append(n, mark);
        root.appendChild(row);
      }
    }
    // The turn's inline plan card carries the live plan; the rail is the
    // fallback for a resumed session whose turn snapshots are not in history.
    $('planSection').classList.toggle('hidden', !(t.todo && t.todo.length) || !!t.turnPlan);
    fillPlan($('plan'), t.todo);
  }

  function renderConn() {
    const t = activeTab();
    const dot = $('connDot');
    if (!t) { dot.className = 'dot off'; $('connText').textContent = T('no chat'); return; }
    if (t.offline || !t.connected) { dot.className = 'dot off'; $('connText').textContent = T('disconnected'); }
    else if (t.ready) { dot.className = 'dot on'; $('connText').textContent = T('connected'); }
    else { dot.className = 'dot'; $('connText').textContent = T('starting'); }
  }

  /* ── actions ──────────────────────────────────────────────────── */

  function refreshSessions() {
    const t = activeTab() || S.tabs[0];
    if (t) t.send({ type: 'list' });
  }

  function promptPayload(t, text, attachments) {
    const images = attachments
      .filter((a) => a.kind === 'image' && a.b64)
      .map((a) => ({ type: 'image', data: a.b64, mimeType: a.mime }));
    // Path-attached images carry no inline b64; send them as local paths so the
    // engine can read them with its tools. Uploaded images have both and stay inline.
    const files = attachments
      .filter((a) => a.path && !a.b64)
      .map((a) => ({ path: a.path, name: a.name, mime: a.mime }));
    return { type: 'prompt', text, images, files };
  }

  // What the transcript keeps about an attachment. The preview data URL and the
  // base64 body are only needed to send the message; keeping them per message
  // multiplies the image bytes in RAM for the whole life of the tab.
  function sentAttachments(list) {
    return (list || []).map((a) => ({ id: a.id, name: a.name, mime: a.mime, size: a.size, kind: a.kind, status: 'ready', path: a.path || '', isDir: !!a.isDir }));
  }

  function queuePrompt(t, text, attachments) {
    t.pending.push({
      id: `q${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      attachments: attachments.map((a) => ({ ...a })),
    });
    t.attachments = [];
    input.value = '';
    hidePalette();
    t.draft = '';
    saveDraft(t);
    saveQueue(t);
    saveTabs();
    autosize();
    renderComposer();
    renderQueue();
    ghost(T('Added to queue'));
  }

  function sendSteer(t, text, attachments) {
    const payload = promptPayload(t, text, attachments);
    payload.streamingBehavior = 'steer';
    if (!t.send(payload)) { ghost(T('Connection lost')); return; }
    t.addMsg({ role: 'user', text, attachments: sentAttachments(attachments) });
    t.attachments = [];
    input.value = '';
    hidePalette();
    t.draft = '';
    saveDraft(t);
    autosize();
    renderComposer();
    t.stick = true;
    t.follow(true);
    ghost(T('Steered into the current turn'));
  }

  // Re-open the child for a tab whose spawn failed (missing binary, bad cwd,
  // occupied lease). The socket is still open; only the agent is missing.
  function retryStart(t) {
    if (!t.ws || t.ws.readyState !== WebSocket.OPEN) { ghost(T('Connection lost')); return; }
    // A lost tab must not respawn: `new` would clear the only copy of the
    // transcript through session_started.
    if (t.lost) { ghost(T('This chat is not on disk — copy it before restarting omp-web')); return; }
    t.offline = false;
    t.ready = false;
    t.send(t.path ? { type: 'resume', path: t.path } : { type: 'new', cwd: t.cwd, args: t.flags });
    renderComposer();
    ghost(T('Restarting omp…'));
  }

  function sendNow(t, item) {
    t._lastCommand = '';
    // Nothing can be written for a lost chat, and omp has no child for it: the
    // only correct answer is to keep the transcript and refuse the send.
    if (t.lost) { ghost(T('This chat is not on disk — copy it before restarting omp-web')); return false; }
    const payload = promptPayload(t, item.text, item.attachments || []);
    ensureNotifyPermission();
    primeAudio();
    if (!t.send(payload)) { ghost(T('Connection lost')); return false; }
    clearLiveTurn(t);
    t._turnActive = true;
    t.turnStart = Date.now();
    t.turnStep = T('Thinking…');
    t.turnPreview = '';
    t.busy = true;
    t.done = false;
    t.turnPlan = null;
    t.turnPlanSig = '';
    t.todoSig = '';
    t.turnUser = t.addMsg({ role: 'user', text: item.text, attachments: sentAttachments(item.attachments) });
    // Name the row as soon as the prompt exists: the store scan only lists a chat
    // after omp writes its file, and until then the rail said "New chat".
    titleFromPrompt(t);
    if (!normalizeTitle(t.title) && item.text) t.title = titleFromText(item.text);
    renderSessions();
    t.stick = true;
    t._pinTurn = true;
    renderChrome();
    renderHeader();
    renderComposer();
    updatePending();
    // Put the new prompt at the top and reserve a viewport for the reply.
    requestAnimationFrame(() => {
      if (t !== activeTab() || !t._pinTurn) return;
      pinTurn(t);
    });
    return true;
  }

  function drainPending(t) {
    if (!t || t.busy || !t.ready || t.offline || !t.pending?.length) return;
    const item = t.pending.shift();
    saveQueue(t);
    renderQueue();
    if (!sendNow(t, item)) { t.pending.unshift(item); saveQueue(t); }
  }

  // Paseo queue track: Send now promotes a queued message into the running turn
  // (steer) instead of waiting for the long turn to finish. The composer draft
  // and attachments are left untouched.
  function sendQueuedNow(id) {
    const t = activeTab();
    if (!t || !t.busy || !t.ready || t.offline) return;
    const i = t.pending.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [item] = t.pending.splice(i, 1);
    saveQueue(t);
    const payload = promptPayload(t, item.text, item.attachments || []);
    payload.streamingBehavior = 'steer';
    if (!t.send(payload)) {
      t.pending.splice(i, 0, item);
      saveQueue(t);
      renderQueue();
      ghost(T('Connection lost'));
      return;
    }
    t.addMsg({ role: 'user', text: item.text, attachments: sentAttachments(item.attachments || []) });
    renderQueue();
    t.stick = true;
    t.follow(true);
    ghost(T('Sent now'));
  }

  function editQueued(id) {
    const t = activeTab();
    if (!t) return;
    const i = t.pending.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [item] = t.pending.splice(i, 1);
    saveQueue(t);
    t.attachments = (item.attachments || []).map((a) => ({ ...a }));
    input.value = item.text || '';
    t.draft = input.value;
    saveDraft(t);
    autosize();
    renderComposer();
    renderQueue();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function removeQueued(id) {
    const t = activeTab();
    if (!t) return;
    t.pending = t.pending.filter((x) => x.id !== id);
    saveQueue(t);
    renderQueue();
  }

  // ── goal mode (RPC goal controller) ──────────────────────────────
  function goalStatusLabel(status) {
    const s = String(status || '').toLowerCase();
    return {
      active: T('Active'),
      paused: T('Paused'),
      'budget-limited': T('Budget reached'),
      completed: T('Completed'),
      complete: T('Completed'),
      stopped: T('Stopped'),
      dropped: T('Dropped'),
    }[s] || (status ? String(status) : '');
  }

  function normalizedGoal(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const g = raw.goal && typeof raw.goal === 'object' ? raw.goal : raw;
    if (!g || typeof g !== 'object' || !g.objective) return null;
    const status = String(g.status || (raw.enabled ? 'active' : 'paused'));
    if (status === 'dropped') return null;
    return {
      ...g,
      status,
      active: raw.enabled === true || status === 'active' || status === 'budget-limited',
    };
  }

  function renderGoal() {
    const bar = $('goalBar');
    if (!bar) return;
    const t = activeTab();
    const g = t ? normalizedGoal(t.goal) : null;
    bar.classList.toggle('hidden', !g);
    if (!g) return;
    const objective = g.objective || T('(untitled goal)');
    $('goalObjective').textContent = objective;
    $('goalObjective').title = objective;
    const parts = [goalStatusLabel(g.status)];
    if (g.tokenBudget) parts.push(`${fmt(g.tokensUsed || 0)} / ${fmt(g.tokenBudget)} tok`);
    else if (g.tokensUsed) parts.push(`${fmt(g.tokensUsed)} tok`);
    if (g.timeUsedSeconds) parts.push(Format.duration((g.timeUsedSeconds || 0) * 1000));
    $('goalMeta').textContent = parts.join(' · ');
    $('goalPause').classList.toggle('hidden', !(g.active && g.status !== 'paused'));
    $('goalResume').classList.toggle('hidden', g.status !== 'paused');
  }
  function goalFacts(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const g = raw.goal && typeof raw.goal === 'object' ? raw.goal : raw;
    if (!g || typeof g !== 'object' || typeof g.objective !== 'string') return null;
    return {
      objective: g.objective,
      status: String(g.status || (raw.enabled ? 'active' : 'paused')),
      enabled: raw.enabled !== false,
      mode: String(raw.mode || ''),
      tokensUsed: Number(g.tokensUsed) || 0,
      tokenBudget: Number.isFinite(Number(g.tokenBudget)) ? Number(g.tokenBudget) : undefined,
      timeUsedSeconds: Number(g.timeUsedSeconds) || 0,
    };
  }
  function goalEventFor(prev, next) {
    if (!next) {
      // Dropping clears the goal state entirely; without this the live
      // transcript missed the "dropped" row that a reload rebuilt from disk.
      if (!prev || prev.status === 'dropped' || prev.status === 'complete') return null;
      return 'dropped';
    }
    if (next.status === 'complete' || next.mode === 'exiting') {
      if (prev && prev.objective === next.objective && (prev.status === 'complete' || prev.mode === 'exiting')) return null;
      return 'completed';
    }
    if (next.status === 'dropped') {
      if (prev && prev.objective === next.objective && prev.status === 'dropped') return null;
      return 'dropped';
    }
    if (!prev || prev.status === 'dropped' || prev.status === 'complete') {
      // A paused state arriving before any local goal was known is a restore/
      // reload observation, not a new goal being set.
      return next.status === 'paused' ? 'paused' : 'set';
    }
    if (prev.objective !== next.objective) return prev.status === 'paused' ? 'set' : 'updated';
    if (prev.status === 'paused' && next.status !== 'paused') return 'resumed';
    if (next.status === 'paused' && prev.status !== 'paused') return 'paused';
    return null;
  }
  function addGoalEventMsg(t, event, info) {
    if (!t || !event || !info) return;
    const msg = {
      role: 'goal',
      event,
      text: info.objective || '',
      status: info.status || '',
    };
    for (const k of ['tokensUsed', 'tokenBudget', 'timeUsedSeconds']) {
      if (info[k] != null) msg[k] = info[k];
    }
    t.addMsg(msg);
  }

  function sendGoal(t, payload) {
    if (!t) return false;
    if (!t.ready) { ghost(T('omp is starting…')); return false; }
    if (!t.send({ type: 'goal', ...payload })) { ghost(T('Connection lost')); return false; }
    return true;
  }

  function setGoalCompose(t, on) {
    if (!t) return;
    if (on) {
      if (normalizedGoal(t.goal)) { openGoalModal(); return; }
      if (!t.ready) { ghost(T('omp is starting…')); return; }
      if (t.busy) { ghost(T('Wait for the current turn to finish')); return; }
    }
    t.goalCompose = !!on;
    if (!on && $('goalBudgetInline')) $('goalBudgetInline').value = '';
    renderComposer();
    if (on) input.focus();
  }

  function goalQuickAction() {
    const t = activeTab();
    if (!t) return;
    if (normalizedGoal(t.goal)) openGoalModal();
    else setGoalCompose(t, true);
  }

  function openGoalModal() {
    const t = activeTab();
    if (!t) return;
    const g = normalizedGoal(t.goal);
    if (!g) { setGoalCompose(t, true); return; }
    openModal({
      title: T('Goal'),
      kind: 'goal',
      small: true,
      body: `<div class="goal-modal-current"><div class="goal-modal-status">${esc(goalStatusLabel(g.status))}</div><div class="goal-modal-objective">${esc(g.objective)}</div></div>`,
      footer: `<button class="btn" id="goalCancel">${T('Cancel')}</button>${g.status === 'paused' ? '<button class="btn primary" id="goalResumeGo">Resume</button>' : '<button class="btn" id="goalPauseGo">Pause</button>'}<button class="btn danger" id="goalDrop">${T('Drop goal')}</button>`,
      onMount: () => {
        $('goalCancel').onclick = closeModal;
        $('goalResumeGo')?.addEventListener('click', () => { closeModal(); sendGoal(t, { op: 'resume' }); });
        $('goalPauseGo')?.addEventListener('click', () => { closeModal(); sendGoal(t, { op: 'pause' }); });
        $('goalDrop').onclick = () => { closeModal(); sendGoal(t, { op: 'drop' }); };
      },
    });
  }

  function handleGoalSlash(t, cmd) {
    if (!t || !cmd) return;
    if (cmd.action === 'open') {
      if (normalizedGoal(t.goal)) openGoalModal();
      else setGoalCompose(t, true);
      return;
    }
    if (cmd.action === 'pause' || cmd.action === 'resume' || cmd.action === 'drop') {
      sendGoal(t, { op: cmd.action });
      return;
    }
    if (cmd.action === 'budget') {
      ghost(T('Change the budget by creating a new goal after dropping the current one'));
      return;
    }
    if (cmd.action === 'create') {
      if (!cmd.objective) { setGoalCompose(t, true); return; }
      sendGoal(t, { op: 'create', objective: cmd.objective });
    }
  }

  function requestClearContext() {
    openModal({
      title: 'Clear context',
      kind: 'clear-context',
      small: true,
      body: `<p>${T('Clear the current conversation context? The transcript on disk is kept.')}</p><p class="muted">${T('Press Enter to confirm · Esc to cancel')}</p>`,
      footer: '<button class="btn" id="clearCancel">Cancel</button><button class="btn danger" id="clearOk">Clear context</button>',
      onMount: () => {
        $('clearCancel').onclick = closeModal;
        $('clearOk').onclick = () => { const tab = activeTab(); if (tab) tab.send({ type: 'clear_context' }); closeModal(); };
        $('clearOk').focus();
      },
    });
  }

  // ── background/parallel subagents ───────────────────────────────
  function renderTasks() {
    const root = $('taskList');
    if (!root) return;
    const t = activeTab();
    const list = t ? [...t.subagents.values()] : [];
    const active = list.filter((s) => !['completed', 'failed', 'aborted'].includes(s.status) && s.done !== true).length;
    $('taskCount').textContent = list.length ? (active ? `${active}/${list.length}` : String(list.length)) : '';
    root.textContent = '';
    if (!list.length) {
      const empty = document.createElement('span');
      empty.className = 'muted';
      empty.textContent = T('No background tasks.');
      root.appendChild(empty);
      return;
    }
    list.sort((a, b) => {
      const ad = ['completed', 'failed', 'aborted'].includes(a.status) || a.done;
      const bd = ['completed', 'failed', 'aborted'].includes(b.status) || b.done;
      if (ad !== bd) return ad ? 1 : -1;
      return (Number(a.index) || 0) - (Number(b.index) || 0) || (Number(b.lastUpdate) || 0) - (Number(a.lastUpdate) || 0);
    });
    for (const s of list) {
      const done = ['completed', 'failed', 'aborted'].includes(s.status) || s.done === true;
      const row = document.createElement('div');
      row.className = `task-row ${done ? 'done' : 'live'}`;
      const main = document.createElement('div');
      main.className = 'task-main';
      const title = document.createElement('div');
      title.className = 'task-title';
      const pipe = document.createElement('span');
      pipe.className = done ? (s.status === 'completed' ? 'ok' : 'fail') : 'spin';
      if (done) pipe.textContent = s.status === 'completed' ? '✓' : '✕';
      const code = document.createElement('code');
      code.textContent = s.agent || 'task';
      const status = document.createElement('span');
      status.className = 'muted';
      const statusKey = done ? (s.status === 'failed' ? 'failed' : s.status === 'aborted' ? 'aborted' : 'completed') : (s.status || 'running');
      status.textContent = `${T(statusKey)}${s.detached ? ` · ${T('background')}` : ''}`;
      title.append(pipe, code, status);
      const desc = document.createElement('div');
      desc.className = 'task-desc';
      const descText = s.description || s.task || s.assignment || s.sessionFile || s.id || '';
      desc.textContent = descText;
      main.append(title, desc);
      const metaText = s.progress && (s.progress.description || s.progress.toolName);
      if (metaText && ![s.description, s.task, s.assignment, descText].includes(metaText)) {
        const meta = document.createElement('div');
        meta.className = 'task-meta';
        meta.textContent = metaText;
        main.appendChild(meta);
      }
      row.appendChild(main);
      if (!done && t) {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'chip task-cancel';
        cancel.textContent = T('Cancel task');
        cancel.onclick = () => {
          cancel.disabled = true;
          t.send({ type: 'cancel_subagent', subagentId: s.id });
        };
        row.appendChild(cancel);
      }
      root.appendChild(row);
    }
  }

  /* ── slash palette ───────────────────────────────────────────── */
  let paletteIndex = 0;
  let paletteItems = [];

  function paletteQuery() {
    const m = /^\/([^\s]*)$/.exec(input.value);
    return m ? m[1].toLowerCase() : null;
  }

  function hidePalette() {
    const root = $('palette');
    if (root) root.classList.add('hidden');
    paletteItems = [];
  }

  function insertCommand(c) {
    const takesArgs = !!(c.input && (c.input.hint || c.input.type)) || !!(c.subcommands && c.subcommands.length);
    input.value = `/${c.name}${takesArgs ? ' ' : ''}`;
    const t = activeTab();
    if (t) { t.draft = input.value; saveDraft(t); }
    autosize();
    hidePalette();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function choosePaletteCommand(c) {
    hidePalette();
    if (!c.local) { insertCommand(c); return; }
    const t = activeTab();
    input.value = '';
    if (t) { t.draft = ''; saveDraft(t); }
    autosize();
    if (c.local === 'goal') openGoalModal();
    else if (c.local === 'new') createTab({});
    else if (c.local === 'clear') requestClearContext();
    input.focus();
  }

  // Typing `/` is the CLI habit: list omp's commands and web controls with what
  // they do, grouped by source, filter as the user types, and let Tab/Enter
  // complete instead of memorising names. The UI duplicates (/switch) stay out.
  function drawPalette() {
    const root = $('palette');
    if (!root) return;
    const t = activeTab();
    const q = paletteQuery();
    if (!t || q == null || document.activeElement !== input) {
      hidePalette();
      return;
    }
    const all = catalogCommands(t);
    const hits = (window.OmpCommands ? OmpCommands.search(all, q) : all).slice(0, 60);
    if (!hits.length) { hidePalette(); return; }
    paletteItems = hits;
    paletteIndex = Math.max(0, Math.min(paletteIndex, hits.length - 1));
    root.textContent = '';
    let group = '';
    hits.forEach((c, i) => {
      const g = T(COMMAND_GROUPS[c.source] || c.source || 'Commands');
      if (g !== group) {
        group = g;
        const h = document.createElement('div');
        h.className = 'palette-group';
        h.textContent = g;
        root.appendChild(h);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `palette-item${i === paletteIndex ? ' active' : ''}`;
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', i === paletteIndex ? 'true' : 'false');
      const code = document.createElement('code');
      code.textContent = `/${c.name}`;
      const desc = document.createElement('span');
      desc.className = 'palette-desc';
      const hint = (c.input && c.input.hint) || (c.subcommands || []).map((s) => s.name).join(' | ');
      desc.textContent = `${c.description || ''}${hint ? ` · ${hint}` : ''}`;
      b.append(code, desc);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); choosePaletteCommand(c); });
      root.appendChild(b);
    });
    root.classList.remove('hidden');
    root.querySelector('.palette-item.active')?.scrollIntoView({ block: 'nearest' });
  }

  function sendPrompt(steer = false) {
    const t = activeTab();
    if (!t) return;
    const text = input.value.trim();
    const attachments = t.attachments || [];
    if (!text && !attachments.length) return;
    if (t.goalCompose) {
      if (!text) { input.focus(); return; }
      if (!t.ready) {
        if (t.offline) retryStart(t);
        else ghost(T('omp is starting…'));
        return;
      }
      if (t.busy) { ghost(T('Wait for the current turn to finish')); return; }
      if (normalizedGoal(t.goal)) { setGoalCompose(t, false); openGoalModal(); return; }
      if (attachments.some((a) => a.status === 'uploading' || !a.path)) { ghost(T('Upload in progress')); return; }
      if (attachments.some((a) => a.status === 'error')) { ghost(T('A file failed to upload — remove it and try again')); return; }
      const rawBudget = ($('goalBudgetInline')?.value || '').trim();
      const budget = rawBudget ? Number(rawBudget) : undefined;
      if (rawBudget && (!Number.isInteger(budget) || budget <= 0)) {
        ghost(T('Token budget must be a positive integer'));
        return;
      }
      const objective = window.OmpCommands ? OmpCommands.goalObjective(text, attachments) : text;
      const payload = { op: 'create', objective };
      if (budget) payload.token_budget = budget;
      if (!sendGoal(t, payload)) return;
      t.goalCompose = false;
      t.attachments = [];
      input.value = '';
      t.draft = '';
      saveDraft(t);
      autosize();
      hidePalette();
      if ($('goalBudgetInline')) $('goalBudgetInline').value = '';
      renderAttachments();
      renderComposer();
      return;
    }
    if (text && window.OmpCommands) {
      const local = OmpCommands.parseLocal(text);
      const goalCreate = local && local.kind === 'goal' && local.action === 'create' && attachments.length > 0;
      if (local && (goalCreate || !attachments.length)) {
        if (goalCreate) {
          if (attachments.some((a) => a.status === 'uploading')) { ghost(T('Upload in progress')); return; }
          if (attachments.some((a) => a.status === 'error')) { ghost(T('A file failed to upload — remove it and try again')); return; }
          if (attachments.some((a) => !a.path)) { ghost(T('Upload in progress')); return; }
          local.objective = OmpCommands.goalObjective(local.objective, attachments);
        }
        input.value = '';
        t.draft = '';
        saveDraft(t);
        autosize();
        hidePalette();
        if (local.kind === 'goal') {
          handleGoalSlash(t, local);
          if (goalCreate) { t.attachments = []; renderAttachments(); }
        } else if (local.kind === 'new') createTab({});
        else if (local.kind === 'clear') requestClearContext();
        return;
      }
    }
    if (!t.ready) {
      if (t.offline) { retryStart(t); return; }
      ghost(T('omp is starting…'));
      return;
    }
    if (attachments.some((a) => a.status === 'uploading')) { ghost(T('Upload in progress')); return; }
    if (attachments.some((a) => a.status === 'error')) { ghost(T('A file failed to upload — remove it and try again')); return; }
    if (t.busy) {
      if (steer) sendSteer(t, text, attachments);
      else queuePrompt(t, text, attachments);
      return;
    }
    const item = {
      id: `q${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      attachments,
    };
    t.attachments = [];
    input.value = '';
    t.draft = '';
    saveDraft(t);
    autosize();
    if (!sendNow(t, item)) {
      /* restore editor if the socket closed between the check and send */
      input.value = text;
      t.draft = text;
      t.attachments = attachments;
      saveDraft(t);
      renderComposer();
    }
  }

  // localStorage is synchronous and the prefs blob is small but not free: typing
  // must not rewrite it once per keystroke. Coalesce to one write per idle beat.
  let draftTimer = 0;
  function saveDraft(t) {
    if (!t) return;
    const key = t.draftKey();
    if (t.draft) S.prefs.drafts[key] = t.draft;
    else delete S.prefs.drafts[key];
    clearTimeout(draftTimer);
    draftTimer = setTimeout(savePrefs, 250);
  }

  function autosize() {
    const t = activeTab();
    const stick = !!(t && t.stick);
    const before = input.offsetHeight;
    const scrollBefore = transcript.scrollTop;
    // Measuring needs the composer collapsed; for that layout pass the
    // transcript is taller and clamps its scrollTop. Put it back in the same
    // task, or every keystroke nudges the transcript once.
    input.style.height = 'auto';
    const max = Math.max(120, Math.round(window.innerHeight * 0.4));
    const next = Math.min(input.scrollHeight, max);
    input.style.height = `${next}px`;
    input.style.maxHeight = `${max}px`;
    // A pinned transcript keeps its bottom edge on screen; a reader who scrolled
    // up stays exactly where they were.
    const wanted = stick ? scrollBefore + (next - before) : scrollBefore;
    if (Math.abs(transcript.scrollTop - wanted) >= 1) transcript.scrollTop = wanted;
  }

  function abortTurn() {
    const t = activeTab();
    if (!t) return;
    t.send({ type: 'abort' });
    t.finishTools();
    ghost(T('Stopping…'));
  }

  /* ── session menus ───────────────────────────────────────────── */

  function sessionMenu(s, anchor, isArchived) {
    // A lost chat has no file: rename writes the transcript back from disk and
    // delete would move nothing. Offering both would look like it worked.
    if (s.lost) {
      openMenu(anchor, [
        { label: 'Copy transcript', icon: 'copy', action: () => copyTranscript(tabForSynthetic(s)) },
        { sep: true },
        { label: 'Delete', icon: 'trash', danger: true, action: () => confirmTrash(s) },
        { label: 'Close chat', icon: 'x', danger: true, action: () => { const t = tabForSynthetic(s); if (t) closeTab(t.id, true); } },
      ]);
      return;
    }
    // A live chat's row has a pseudo-path (`tab:<id>`) until the store lists
    // its file: pin/snooze/archive/delete would key on that fake path and do
    // nothing. Only rename makes sense while it is still unsaved.
    if (s.synthetic) {
      const live = tabForSynthetic(s);
      openMenu(anchor, [
        { label: 'Rename', icon: 'pencil', action: () => openRename(s) },
        ...(live ? [{ label: 'Delete', icon: 'trash', danger: true, action: () => confirmTrash(s) }] : []),
      ]);
      return;
    }
    const pinned = (S.prefs.pinned || []).includes(s.path);
    const snoozedUntil = Number((S.prefs.snoozed || {})[s.path]) || 0;
    openMenu(anchor, [
      { label: 'Rename', icon: 'pencil', action: () => openRename(s) },
      { label: pinned ? 'Unpin' : 'Pin', icon: 'pin', action: () => togglePin(s.path) },
      snoozedUntil > Date.now()
        ? { label: 'Unsnooze', icon: 'clock', action: () => setSnooze(s.path, 0) }
        : { label: 'Snooze 1 hour', icon: 'clock', action: () => setSnooze(s.path, 3600e3) },
      {
        label: isArchived ? 'Unarchive' : 'Archive',
        icon: 'archive',
        action: () => toggleArchive(s.path),
      },
      { sep: true },
      { label: 'Delete', icon: 'trash', danger: true, action: () => confirmTrash(s) },
    ]);
  }

  // The only copy of a lost transcript is this tab's DOM; the messages array is
  // the plain-text source, so copy that instead of scraping rendered HTML.
  function copyTranscript(t) {
    if (!t) return;
    const text = t.msgs.map((m) => {
      if (m.role === 'user') return `## You\n\n${m.text || ''}`;
      if (m.role === 'assistant') return `## omp\n\n${m.text || ''}`;
      if (m.role === 'notice') return `> ${m.text || ''}`;
      if (m.role === 'event') return `> ${eventLabel(m)}`;
      return '';
    }).filter(Boolean).join('\n\n');
    const done = () => ghost(T('Transcript copied'));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => ghost(T('Copy failed')));
    else ghost(T('Copy failed'));
  }

  function togglePin(path) {
    const list = new Set(S.prefs.pinned || []);
    if (list.has(path)) list.delete(path); else list.add(path);
    S.prefs.pinned = [...list];
    savePrefs();
    renderSessions();
    ghost(list.has(path) ? T('Pinned') : T('Unpinned'));
  }

  function setSnooze(path, ms) {
    const map = { ...(S.prefs.snoozed || {}) };
    if (ms <= 0) delete map[path];
    else map[path] = Date.now() + ms;
    S.prefs.snoozed = map;
    savePrefs();
    renderSessions();
    ghost(ms > 0 ? T('Snoozed for an hour') : T('Unsnoozed'));
  }

  function toggleArchive(path) {
    const set = new Set(S.prefs.archived || []);
    if (set.has(path)) set.delete(path); else set.add(path);
    S.prefs.archived = [...set];
    savePrefs();
    renderSessions();
  }

  function openRename(s) {
    openModal({
      title: 'Rename session',
      small: true,
      body: `<div class="field"><label for="renameInput">Title</label><input id="renameInput" type="text" value="${esc(s.title || '')}"></div>`,
      footer: `<button class="btn" id="renameCancel">Cancel</button><button class="btn primary" id="renameSave">Save</button>`,
      onMount: () => {
        const el = $('renameInput');
        el.focus(); el.select();
        const save = () => {
          const title = el.value.trim();
          if (!title) return;
          // A synthetic row belongs to its tab; an open saved chat to its own
          // tab. A saved chat not open anywhere must rename `s.path` through a
          // live connection — routing it through activeTab() renamed the chat
          // in front of the reader instead of the one whose menu was used.
          const open = s.synthetic ? tabForSynthetic(s) : tabForSession(s);
          if (open) {
            open.title = title;
            open.pendingTitle = title;
            if (open.path) open.send({ type: 'rename', path: open.path, title });
          } else if (s.path) {
            const conn = S.tabs.find((t) => t.connected && t.ws?.readyState === WebSocket.OPEN);
            if (conn) conn.send({ type: 'rename', path: s.path, title });
            else ghost(T('Not connected — try again when the chat reconnects.'));
          }
          renderChrome();
          renderSessions();
          closeModal();
        };
        $('renameSave').onclick = save;
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
        $('renameCancel').onclick = closeModal;
      },
    });
  }

  function confirmTrash(s) {
    openModal({
      title: 'Delete session',
      small: true,
      body: `<p>${T('Delete {0}?', { 0: `<strong>${esc(s.title || T('this session'))}</strong>` })}<br><span class="muted">${T('The file is moved to ~/.Trash.')}</span></p><p class="modal-key-hint"><kbd>Enter</kbd> ${T('delete')} · <kbd>Esc</kbd> ${T('cancel')}</p>`,
      footer: `<button class="btn" id="trashCancel">Cancel</button><button class="btn danger" id="trashOk">Delete</button>`,
      onMount: () => {
        $('trashCancel').onclick = closeModal;
        $('trashOk').onclick = () => {
          const open = s.synthetic ? tabForSynthetic(s) : tabForSession(s);
          const sender = open || activeTab() || S.tabs.find((x) => x.connected) || S.tabs[0];
          if (!sender) { closeModal(); return; }
          const livePath = open && /^\//.test(String(open.path || '')) ? open.path : '';
          const realPath = s.synthetic || s.lost ? (livePath || (s.lost && /^\//.test(String(s.path || '')) ? s.path : '')) : s.path;
          if (realPath) {
            sender.send({ type: 'trash', path: realPath });
          } else {
            // Wait for the server to clear the cache before closing the socket;
            // a send immediately followed by closeTab can race the command.
            sender._pendingCloseTab = open ? open.id : null;
            sender.send({ type: 'cleanup_uploads' });
          }
          if (s.synthetic || s.lost) {
            S.sessions = S.sessions.filter((x) => x !== s);
            renderSessions();
          }
          closeModal();
        };
        $('trashOk').focus();
      },
    });
  }

  /* ── menus and popovers ──────────────────────────────────────── */

  function closeMenu() {
    $('menuRoot').textContent = '';
    S.menu = null;
    S.popover = null;
    document.removeEventListener('pointerdown', outsideMenu, true);
  }

  function openMenu(anchor, items) {
    closeMenu();
    closePopover();
    const root = $('menuRoot');
    root.textContent = '';
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.setAttribute('role', 'menu');
    for (const it of items) {
      if (it.sep) { const s = document.createElement('div'); s.className = 'menu-sep'; menu.appendChild(s); continue; }
      const b = document.createElement('button');
      b.className = 'menu-item' + (it.danger ? ' danger' : '');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.innerHTML = `${icon(it.icon || 'chevron-right')}<span>${esc(it.label)}</span>${it.shortcut ? `<span class="shortcut">${esc(it.shortcut)}</span>` : ''}`;
      b.addEventListener('click', () => {
        const opener = S.menuAnchor || anchor;
        S.pendingOpener = opener;
        closeMenu();
        it.action();
        setTimeout(() => { if (S.pendingOpener === opener) S.pendingOpener = null; }, 0);
      });
      menu.appendChild(b);
    }
    root.appendChild(menu);
    if (window.I18N) I18N.localize(menu);
    menu.tabIndex = -1;
    const menuItems = [...menu.querySelectorAll('.menu-item')];
    menuItems[0]?.focus();
    menu.addEventListener('keydown', (e) => {
      const i = menuItems.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); menuItems[Math.min(menuItems.length - 1, i + 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); menuItems[Math.max(0, i - 1)]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); menuItems[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); menuItems[menuItems.length - 1]?.focus(); }
    });
    S.menuAnchor = anchor;
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
    // Open upward when the anchor sits in the composer near the bottom edge.
    let top = r.bottom + 5;
    if (top + menu.offsetHeight > innerHeight - 8) {
      top = Math.max(8, r.top - menu.offsetHeight - 5);
    }
    menu.style.top = `${top}px`;
    S.menu = menu;
    document.addEventListener('pointerdown', outsideMenu, true);
  }

  function outsideMenu(e) {
    if (S.menu && !S.menu.contains(e.target)) closeMenu();
  }

  function closePopover() {
    S.modelListOpen = false;
    if (S.popover) { S.popover.remove(); S.popover = null; }
  }

  function openPopover(anchor, node, width = 390) {
    closeMenu();
    closePopover();
    node.classList.add('popover');
    node.style.width = `${width}px`;
    node.style.left = '0px'; node.style.top = '0px';
    $('menuRoot').appendChild(node);
    const r = anchor.getBoundingClientRect();
    const w = node.offsetWidth;
    const centred = r.left + r.width / 2 - w / 2;
    const left = w > r.width ? centred : r.left;
    node.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
    node.style.top = `${Math.min(r.bottom + 6, innerHeight - node.offsetHeight - 8)}px`;
    S.popover = node;
    if (window.I18N) I18N.localize(node);
    setTimeout(() => node.querySelector('input')?.focus(), 0);
  }

  function openNewChatOptions() {
    const p = S.prefs;
    const approval = [
      ['', 'Default'],
      ['always-ask', 'Always ask'],
      ['always-ask-cached', 'Always ask once'],
      ['write', 'Before write'],
      ['yolo', 'YOLO (no approval)'],
    ].map(([v, label]) => `<option value="${v}" ${p.approvalMode === v ? 'selected' : ''}>${esc(T(label))}</option>`).join('');
    openModal({
      title: T('New chat options'),
      kind: 'new-chat-options',
      small: true,
      body: `<div class="field"><label for="sessApproval">${T('Approval mode')}</label><select id="sessApproval">${approval}</select></div>
        <div class="field"><label for="sessFlags">${T('Extra omp arguments')}</label><input id="sessFlags" type="text" value="${esc(p.extraFlags || '')}" placeholder="--add-dir /path --tools read,write --max-cost 2" autocomplete="off"></div>
        <p class="settings-hint">${T('Applied when a new chat starts. Quote values that contain spaces.')}</p>`,
      footer: `<button class="btn" id="newOptsCancel">${T('Cancel')}</button><button class="btn primary" id="newOptsSave">${T('Save')}</button>`,
      onMount: () => {
        $('newOptsCancel').onclick = closeModal;
        $('newOptsSave').onclick = () => {
          p.approvalMode = $('sessApproval').value;
          p.extraFlags = $('sessFlags').value.trim();
          savePrefs();
          const flags = sessionFlags();
          const t = activeTab();
          if (t && t.isUntouched()) {
            t.flags = flags;
            t.msgs = [];
            t.streamingMsgs.clear();
            t.path = null;
            t.title = '';
            t.ready = false;
            t.busy = false;
            t.send({ type: 'new', cwd: t.cwd, args: flags });
            renderAll();
          }
          closeModal();
          ghost(T('Session options saved'));
        };
      },
    });
  }

  // ── command palette (⌘K) ─────────────────────────────────────────
  let cmdEl = null;
  let cmdIndex = 0;
  let cmdItems = [];

  function commandItems(query) {
    const q = query.trim().toLowerCase();
      const items = [
        { label: T('New chat'), hint: 'Alt N', match: 'new chat', run: () => createTab({}) },
        { label: T('Switch model'), hint: 'Alt K', match: 'model provider switch', section: T('Agent'), run: openModelPicker },
        { label: T('Thinking effort'), match: 'effort reasoning thinking', section: T('Agent'), run: openEffortPicker },
      {
        label: T('Find in chat'),
        hint: /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘F' : 'Ctrl+F',
        match: 'find search messages transcript',
        run: () => openChatFind(),
      },
      { label: T('Settings'), hint: 'Alt ,', match: 'settings preferences', run: openSettings },
      { label: T('Keyboard shortcuts'), match: 'shortcuts keys', run: openShortcuts },
      { label: T('Choose folder'), hint: 'Alt O', match: 'folder project', run: openFolderModal },
      { label: T('Refresh sessions'), hint: 'Alt R', match: 'refresh reload', run: refreshSessions },
      { label: T('Goal'), match: 'goal objective manage task', section: T('Actions'), run: goalQuickAction },
      { label: T('Compact context'), match: 'compact summarize context', section: T('Actions'), run: () => runQuickCommand('compact') },
      { label: T('Retry last turn'), match: 'retry again', section: T('Actions'), run: () => runQuickCommand('retry') },
      { label: T('Export HTML'), match: 'export download transcript', section: T('Actions'), run: () => runQuickCommand('export') },
      { label: T('Clear context'), match: 'clear reset context', section: T('Actions'), run: requestClearContext },
        { label: T('Files tab'), match: 'files panel', section: T('Panel'), run: () => setSideTab('files', true) },
        { label: T('Diffs tab'), match: 'diff changes panel', section: T('Panel'), run: () => setSideTab('diff', true) },
        { label: T('Tasks tab'), match: 'tasks subagents background', section: T('Panel'), run: () => setSideTab('tasks', true) },
        { label: T('Background processes'), match: 'processes services daemon ps jobs', section: T('Panel'), run: openProcessesPage },
        { label: T('Appearance'), match: 'theme appearance light dark', section: T('Panel'), run: () => openSettings('appearance') },
      { label: S.prefs.showRail ? T('Hide sidebar') : T('Show sidebar'), match: 'sidebar rail', run: toggleRail },
      { label: S.prefs.showActivity ? T('Hide panel') : T('Show panel'), match: 'panel activity', run: toggleActivity },
    ];
    const tab = activeTab();
    if (q && S.files && tab && S.files.cwd === tab.cwd && Array.isArray(S.files.list)) {
      for (const file of S.files.list.filter((f) => f.toLowerCase().includes(q)).slice(0, 12)) {
        items.push({
          label: file,
          hint: T('File'),
          match: `file ${file}`,
          section: T('Files'),
          run: () => openFileInPanel(file),
        });
      }
    }
    for (const s of S.sessions.slice(0, 40)) {
      items.push({
        label: titleText(s.title, s.path),
        hint: s.age || '',
        section: T('Sessions'),
        run: () => openSession(s),
      });
    }
    const seen = new Set();
    return items
      .filter((i) => !q || `${i.label} ${i.hint || ''} ${i.match || ''}`.toLowerCase().includes(q))
      .filter((i) => {
        const key = `${i.label}|${i.hint || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 40);
  }

  function renderPalette() {
    if (!cmdEl) return;
    const list = cmdEl.querySelector('.cmd-list');
    const frag = document.createDocumentFragment();
    let section = '';
    for (const [i, item] of cmdItems.entries()) {
      if (item.section && item.section !== section) {
        section = item.section;
        const head = document.createElement('div');
        head.className = 'cmd-section';
        head.textContent = section;
        frag.appendChild(head);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `cmd-item${i === cmdIndex ? ' on' : ''}`;
      b.innerHTML = `<span class="cmd-label">${esc(item.label)}</span>${item.hint ? `<kbd>${esc(item.hint)}</kbd>` : ''}`;
      b.addEventListener('click', () => runPalette(item));
      frag.appendChild(b);
    }
    if (!cmdItems.length) {
      const empty = document.createElement('div');
      empty.className = 'cmd-section';
      empty.textContent = T('Nothing matches.');
      frag.appendChild(empty);
    }
    list.replaceChildren(frag);
    const on = list.querySelector('.cmd-item.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }

  function closePalette() {
    if (!cmdEl) return;
    cmdEl.remove();
    cmdEl = null;
  }

  function refreshPaletteItems() {
    if (!cmdEl) return;
    const field = cmdEl.querySelector('.cmd-input');
    if (!field) return;
    cmdItems = commandItems(field.value);
    cmdIndex = Math.min(cmdIndex, Math.max(0, cmdItems.length - 1));
    renderPalette();
  }

  function runPalette(item) {
    closePalette();
    if (item) item.run();
  }

  function openPalette() {
    closePalette();
    closeSettings();
    closeProcessesPage();
    closeChatFind();
    const t = activeTab();
    if (t && (!S.files || S.files.cwd !== t.cwd || !S.files.list.length)) {
      t.send({ type: 'panel', op: 'files', cwd: t.cwd || '' });
    }
    cmdEl = document.createElement('div');
    cmdEl.className = 'cmd-overlay';
    cmdEl.innerHTML = `<div class="cmd-box" role="dialog" aria-label="${esc(T('Commands'))}">
      <input class="cmd-input" type="text" placeholder="${esc(T('Type a command or a chat…'))}" aria-label="${esc(T('Commands'))}" autocomplete="off">
      <div class="cmd-list" role="listbox"></div>
    </div>`;
    document.body.appendChild(cmdEl);
    const field = cmdEl.querySelector('.cmd-input');
    cmdItems = commandItems('');
    cmdIndex = 0;
    renderPalette();
    field.addEventListener('input', () => {
      cmdItems = commandItems(field.value);
      cmdIndex = 0;
      renderPalette();
    });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); cmdIndex = Math.min(cmdItems.length - 1, cmdIndex + 1); renderPalette(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cmdIndex = Math.max(0, cmdIndex - 1); renderPalette(); }
      else if (e.key === 'Enter') { e.preventDefault(); runPalette(cmdItems[cmdIndex]); }
    });
    cmdEl.addEventListener('pointerdown', (e) => { if (e.target === cmdEl) closePalette(); });
    setTimeout(() => field.focus(), 0);
  }

  function fileContext() {
    const caret = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, caret);
    const m = /(?:^|\s)@([^\s@]*)$/.exec(before);
    return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
  }

  function fileMatches() {
    const q = fileMenu.query.toLowerCase();
    const list = (S.files && S.files.list) || [];
    const rows = q ? list.filter((p) => p.toLowerCase().includes(q)) : list;
    return rows.slice(0, 30);
  }

  function renderFileMenu() {
    const el = $('fileMenu');
    if (!el || !fileMenu.open) return;
    const rows = fileMatches();
    if (!rows.length) {
      el.innerHTML = `<div class="palette-empty">${esc(T('No files match.'))}</div>`;
      el.classList.remove('hidden');
      return;
    }
    fileMenu.index = Math.min(fileMenu.index, rows.length - 1);
    fileMenu.index = Math.max(0, fileMenu.index);
    el.innerHTML = rows.map((p, i) => `<button type="button" class="palette-item${i === fileMenu.index ? ' on' : ''}" data-path="${esc(p)}"><span class="palette-name">${esc(p)}</span></button>`).join('');
    el.querySelectorAll('.palette-item').forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); insertFile(b.dataset.path); }));
    el.classList.remove('hidden');
  }

  function openFileMenu(ctx) {
    fileMenu = { open: true, start: ctx.start, query: ctx.query, index: 0 };
    const t = activeTab();
    if (t && (!S.files || S.files.cwd !== t.cwd || !S.files.list.length)) {
      t.send({ type: 'panel', op: 'files', cwd: t.cwd || '' });
    }
    renderFileMenu();
  }

  function closeFileMenu() {
    fileMenu.open = false;
    $('fileMenu')?.classList.add('hidden');
  }

  function insertFile(path) {
    const caret = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, fileMenu.start);
    const after = input.value.slice(caret);
    const text = `@${path} `;
    input.value = before + text + after;
    const pos = before.length + text.length;
    input.setSelectionRange(pos, pos);
    closeFileMenu();
    autosize();
    input.focus();
  }

  function providerKey(row) {
    const id = String(row.id || '');
    return String(row.provider || id.split('/')[0] || 'other');
  }

  function renderProviders() {
    const box = $('providerList');
    if (!box) return;
    const rows = S.modelRows || [];
    if (!rows.length) {
      box.innerHTML = `<span class="muted">${esc(T('No models reported yet.'))}</span>`;
      return;
    }
    const groups = new Map();
    for (const row of rows) {
      const key = providerKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(String(row.name || row.label || row.id || ''));
    }
    box.innerHTML = [...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([provider, models]) => `<div class="settings-item">
        <div class="settings-item-main"><strong>${esc(provider)}</strong><small>${esc(models.slice(0, 4).join(' · '))}${models.length > 4 ? ' …' : ''}</small></div>
        <span class="settings-tag">${models.length}</span>
      </div>`).join('');
  }

  function renderIntegrations() {
    const mcp = $('mcpList');
    const skills = $('skillList');
    if (!mcp || !skills) return;
    const data = S.integrations || {};
    if (data.mcp) {
      const rows = Array.isArray(data.mcp.servers) ? data.mcp.servers : [];
      if ($('mcpCount')) $('mcpCount').textContent = rows.length ? String(rows.length) : '';
      if ($('mcpPath')) {
        $('mcpPath').textContent = data.mcp.path || '';
        $('mcpPath').title = data.mcp.path || '';
      }
      mcp.innerHTML = rows.length
        ? rows.map((srv) => {
          const args = Array.isArray(srv.args) ? srv.args : [];
          const how = srv.type === 'stdio'
            ? [srv.command, ...args].filter(Boolean).join(' ')
            : (srv.url || '');
          const meta = [
            srv.env ? T('{0} env vars', { 0: srv.env }) : '',
            srv.disabled ? T('Disabled') : T('Enabled on the next omp start'),
          ].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');
          return `<div class="settings-item mcp-card${srv.disabled ? ' off' : ''}">
            <div class="mcp-head"><strong>${esc(srv.name)}</strong><span class="settings-tag">${esc(srv.type || 'stdio')}</span><span class="settings-tag">${srv.disabled ? esc(T('off')) : esc(T('on'))}</span></div>
            <div class="mcp-cmd">${esc(how || T('No endpoint configured'))}</div>
            ${meta ? `<div class="mcp-meta">${meta}</div>` : ''}
          </div>`;
        }).join('')
        : `<div class="settings-empty">${esc(T('No MCP servers configured.'))}</div>`;
    }
    if (data.skills) {
      const rows = Array.isArray(data.skills.skills) ? data.skills.skills : [];
      const query = String(S.skillQuery || '').trim().toLowerCase();
      const shown = query
        ? rows.filter((sk) => [sk.name, sk.description, sk.dir, sk.license, sk.compatibility, sk.allowedTools, sk.path]
          .some((x) => String(x || '').toLowerCase().includes(query)))
        : rows;
      if ($('skillCount')) $('skillCount').textContent = rows.length ? `${shown.length}/${rows.length}` : '';
      if ($('skillPath')) {
        $('skillPath').textContent = data.skills.path || '';
        $('skillPath').title = data.skills.path || '';
      }
      const lang = S.prefs.language === 'en' ? 'en-US' : 'vi-VN';
      skills.innerHTML = rows.length
        ? (shown.length
          ? shown.map((sk) => {
            const bytes = Number(sk.bytes) || 0;
            const size = bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
            const when = sk.modified ? new Date(Number(sk.modified) * 1000).toLocaleDateString(lang) : '';
            const badges = [
              `<span>${esc(sk.modelInvocable === false ? T('model disabled') : T('model invocable'))}</span>`,
              `<span>${esc(sk.userInvocable === false ? T('user disabled') : T('command available'))}</span>`,
              sk.license ? `<span>${esc(T('License'))}: ${esc(sk.license)}</span>` : '',
              sk.compatibility ? `<span>${esc(sk.compatibility)}</span>` : '',
              sk.allowedTools ? `<span>${esc(T('Allowed tools'))}: ${esc(sk.allowedTools)}</span>` : '',
            ].filter(Boolean).join('');
            return `<div class="settings-item skill-card">
              <div class="skill-head"><strong>${esc(sk.name)}</strong><span class="settings-tag">${esc(sk.dir || '')}</span></div>
              <p class="skill-desc" title="${esc(sk.description || '')}">${esc(sk.description || T('No description provided.'))}</p>
              <div class="skill-meta">${badges}<span>${esc(size)}</span>${when ? `<span>${esc(when)}</span>` : ''}</div>
              <div class="skill-path"><code>${esc(sk.path || sk.root || '')}</code><button type="button" class="chip path-copy" data-copy-path="${esc(sk.path || sk.root || '')}">${esc(T('Copy path'))}</button></div>
            </div>`;
          }).join('')
          : `<div class="settings-empty">${esc(T('No skills match this search.'))}</div>`)
        : `<div class="settings-empty">${esc(T('No skills installed.'))}</div>`;
      skills.querySelectorAll('[data-copy-path]').forEach((b) => b.addEventListener('click', async () => {
        await copyText(b.dataset.copyPath);
        ghost(T('Copied'));
      }));
    }
  }

  function runQuickCommand(name) {
    const t = activeTab();
    if (!t) return;
    if (!t.ready) { ghost(T('omp is starting…')); return; }
    if (t.busy) { ghost(T('Wait for the current turn to finish')); return; }
    runOmpCommand(name);
  }

  function openCommitCommand() {
    const t = activeTab();
    if (!t) return;
    if (!t.ready) { ghost(T('omp is starting…')); return; }
    if (t.busy) { ghost(T('Wait for the current turn to finish')); return; }
    const cmd = (t.commands || []).find((c) => c.name === 'commit')
      || { name: 'commit', description: T('Commit only the changes this agent made'), input: { hint: '[instructions]' } };
    configureCommand(cmd);
  }

  function openPlusMenu() {
    const t = activeTab();
    if (!t) return;
    const activeGoal = !!normalizedGoal(t.goal);
    const items = [
      { label: activeGoal ? T('Manage goal') : T('Goal'), icon: 'goal', action: goalQuickAction },
      { label: T('Compact context'), icon: 'archive', action: () => runQuickCommand('compact') },
      { label: T('Retry last turn'), icon: 'refresh', action: () => runQuickCommand('retry') },
      { label: T('Reload context'), icon: 'refresh', action: () => runQuickCommand('reload') },
      { label: T('Commit changes…'), icon: 'check', action: openCommitCommand },
      { label: T('Export HTML'), icon: 'external', action: () => runQuickCommand('export') },
      { label: T('Clear context'), icon: 'trash', action: requestClearContext },
      { sep: true },
      { label: T('Choose folder'), icon: 'folder', action: openFolderModal },
      { label: T('Initialize AGENTS.md'), icon: 'file', action: () => runQuickCommand('init') },
      { label: T('All actions…'), icon: 'settings', action: () => openSettings('commands') },
    ];
    // Tiny phones hide the path button beside attach to keep the textarea usable;
    // keep the action reachable from the plus menu there.
    if (innerWidth <= 380) items.splice(7, 0, { label: T('Attach by path…'), icon: 'link', action: openPathModal });
    openMenu($('plusBtn'), items);
  }

  function openMoreMenu() {
    openMenu($('moreBtn'), [
      { label: 'Refresh sessions', icon: 'refresh', shortcut: 'Alt R', action: refreshSessions },
      { label: 'Settings', icon: 'settings', shortcut: 'Alt ,', action: openSettings },
      { label: 'New chat options', icon: 'settings', action: openNewChatOptions },
      { label: 'Background processes', icon: 'terminal', action: openProcessesPage },
      { label: 'Choose folder', icon: 'folder', shortcut: 'Alt O', action: openFolderModal },
      { sep: true },
      { label: S.prefs.showRail ? 'Hide sidebar' : 'Show sidebar', icon: 'panel-left', action: toggleRail },
      { label: S.prefs.showActivity ? 'Hide activity' : 'Show activity', icon: 'panel-right', action: toggleActivity },
      { label: 'Keyboard shortcuts', icon: 'keyboard', action: openShortcuts },
      { sep: true },
      { label: 'Check for updates', icon: 'refresh', action: checkUpdates },
    ]);
  }

  function toggleRail() {
    S.prefs.showRail = !S.prefs.showRail;
    savePrefs(); applyPrefs(); renderAll();
  }

  function toggleActivity() {
    S.prefs.showActivity = !S.prefs.showActivity;
    savePrefs(); applyPrefs(); renderAll();
  }

  /* ── model and effort ────────────────────────────────────────── */

  function openModelPicker() {
    const t = activeTab();
    if (!t) return;
    closeSettings();
    const node = document.createElement('div');
    node.innerHTML = `<div class="popover-head"><div class="popover-kicker">Model</div><div class="popover-search"><input id="modelSearch" type="search" placeholder="Search models, provider/…, or @role" autocomplete="off" aria-label="Search models"></div><div class="popover-meta" id="modelMeta">Loading catalog…</div></div><div class="popover-list" id="modelList"></div><div class="popover-foot"><span><kbd>↑</kbd><kbd>↓</kbd> browse</span><span><kbd>Enter</kbd> select</span><span><kbd>Esc</kbd> close</span></div>`;
    node.classList.add('model-popover');
    openPopover($('modelBtn'), node, 560);
    const search = $('modelSearch');
    let timer = 0;
    S.modelListOpen = true;
    S.modelIndex = 0;
    S.modelFollowCurrent = true;
    const cachedCurrent = (S.models || []).findIndex((r) => r.current === true);
    if (cachedCurrent >= 0) S.modelIndex = cachedCurrent;
    search.addEventListener('input', () => {
      S.modelFollowCurrent = false;
      clearTimeout(timer);
      timer = setTimeout(() => {
        S.modelQuery = search.value;
        S.modelsLoading = true;
        renderModelList();
        t.send({ type: 'models', query: search.value });
      }, 160);
    });
    search.addEventListener('keydown', (e) => {
      const rows = S.models || [];
      if (e.key === 'ArrowDown') { e.preventDefault(); S.modelFollowCurrent = false; S.modelIndex = Math.min(rows.length - 1, S.modelIndex + 1); renderModelList(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); S.modelFollowCurrent = false; S.modelIndex = Math.max(0, S.modelIndex - 1); renderModelList(); }
      else if (e.key === 'Enter' && rows[S.modelIndex]) { e.preventDefault(); selectModel(rows[S.modelIndex]); }
      else if (e.key === 'Escape') { e.preventDefault(); closePopover(); }
    });
    S.modelQuery = '';
    S.modelsLoading = true;
    t.send({ type: 'models', query: '' });
    renderModelList();
  }

  function modelBadges(r) {
    const badges = [];
    const ctx = fmtCtx(r.contextWindow);
    if (ctx) badges.push(`<span class="m-badge ctx">${esc(ctx)} ctx</span>`);
    const input = Array.isArray(r.input) ? r.input : [];
    if (input.includes('image')) badges.push(`<span class="m-badge vision">${T('Vision')}</span>`);
    else if (input.length) badges.push(`<span class="m-badge">${T('Text')}</span>`);
    if (r.reasoning === true) badges.push(`<span class="m-badge reasoning">${T('Reasoning')}</span>`);
    const cost = r.cost || {};
    const pin = fmtPrice(cost.input), pout = fmtPrice(cost.output);
    if (pin || pout) badges.push(`<span class="m-badge price">${esc(pin || '?')} / ${esc(pout || '?')} Mtok</span>`);
    return badges.join('');
  }

  function selectModel(r) {
    const tab = activeTab();
    if (!tab) return;
    // Hide the effort control until get_state confirms the new model's list:
    // offering levels for the wrong model risks setting a costly or unsupported
    // thinking level.
    tab.efforts = [];
    tab.effort = '';
    renderHeader();
    tab.send({ type: 'model', provider: r.provider, modelId: r.id });
    closePopover();
    ghost(T('Using {0}', {0: r.name || r.id}));
  }

  // The engine has no RPC to refresh a provider's catalog; the refresh-models
  // extension runs inside omp and updates the live registry the picker reads.
  function refreshProviderModels(provider) {
    const t = activeTab();
    if (!t || !provider || S.modelRefreshing) return;
    if (t.busy) { ghost(T('Wait for the current turn to finish')); return; }
    if (!(t.commands || []).some((c) => c.name === 'refresh-models')) {
      ghost(T('Restart omp-web to enable model refresh'));
      return;
    }
    const id = `mr${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    if (!t.send({ type: 'refresh_models', provider, id })) { ghost(T('Connection lost')); return; }
    S.modelRefreshing = provider;
    S.modelRefreshId = id;
    clearTimeout(S.modelRefreshTimer);
    S.modelRefreshTimer = setTimeout(() => {
      if (S.modelRefreshId !== id) return;
      S.modelRefreshId = '';
      S.modelRefreshing = '';
      renderModelList();
      ghost(T('Model refresh timed out'));
    }, 90000);
    renderModelList();
  }

  function renderModelList() {
    const root = $('modelList');
    if (!root) return;
    const rows = S.models || [];
    const total = S.modelTotal || rows.length;
    const meta = $('modelMeta');
    if (meta) meta.textContent = S.modelsLoading
      ? T('Loading catalog…')
      : T('{0} models · ↑↓ Enter', { 0: `${rows.length}${total > rows.length ? ` / ${total}` : ''}` });
    root.textContent = '';
    if (!rows.length) {
      const d = document.createElement('div');
      d.className = 'empty-note';
      d.textContent = S.modelsLoading ? T('Loading catalog…') : T('No models match this search');
      root.appendChild(d);
      return;
    }
    const t = activeTab();
    const groups = new Map();
    for (const r of rows) {
      const p = r.provider || 'other';
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(r);
    }
    let index = 0;
    const canRefresh = (t?.commands || []).some((c) => c.name === 'refresh-models');
    for (const [provider, list] of groups) {
      const h = document.createElement('div');
      h.className = 'popover-group model-provider';
      const refreshing = S.modelRefreshing === provider;
      h.innerHTML = `<span class="provider-dot" style="--prov:${providerTone(provider)}"></span><span>${esc(provider)}</span><span class="provider-count">${list.length}</span>${canRefresh ? `<button class="model-refresh${refreshing ? ' refreshing' : ''}" type="button" data-provider="${esc(provider)}" title="${esc(T('Refresh {0} models', { 0: provider }))}" aria-label="${esc(T('Refresh {0} models', { 0: provider }))}"${refreshing ? ' disabled' : ''}>${icon('refresh')}</button>` : ''}`;
      if (canRefresh) {
        h.querySelector('.model-refresh')?.addEventListener('click', () => refreshProviderModels(provider));
      }
      root.appendChild(h);
      for (const r of list) {
        const i = index++;
        const b = document.createElement('button');
        b.type = 'button';
        // The keyboard cursor is a highlight only; the checkmark is reserved for
        // the model this chat already uses, so a tick never means "the cursor".
        b.className = 'model-row' + (i === S.modelIndex ? ' active' : '') + (r.current ? ' current' : '');
        b.style.setProperty('--prov', providerTone(provider));
        b.innerHTML = `<span class="model-rail"></span><span class="model-main"><span class="model-top"><span class="m-name">${esc(r.name || r.id || 'model')}</span>${(r.roles || []).map((x) => `<span class="m-badge role">${esc(x.label || x.role || '')}</span>`).join('')}<span class="m-provider">${esc(provider)}</span></span><span class="m-idline"><span class="m-id">${esc(r.id || '')}</span><span class="m-meta">${modelBadges(r)}</span></span></span><span class="model-check">${r.current ? icon('check') : ''}</span>`;
        b.addEventListener('click', () => selectModel(r));
        root.appendChild(b);
      }
    }
    // Centre the chat's own model, not merely the first row that fits.
    root.querySelector('.model-row.current')?.scrollIntoView({ block: 'center' });
  }

  function openEffortPicker() {
    const t = activeTab();
    if (!t) return;
    // Only the levels the current model actually supports: the engine reports
    // them per model (empty means no reasoning effort control at all).
    const levels = Array.isArray(t.efforts) ? t.efforts.filter(Boolean) : [];
    if (!levels.some((x) => x !== 'off')) return;
    const node = document.createElement('div');
    const list = document.createElement('div');
    list.className = 'levels';
    for (const level of levels) {
      const b = document.createElement('button');
      b.className = 'level-row' + (t.effort === level ? ' current' : '');
      b.type = 'button';
      const label = T(level);
      b.innerHTML = `${icon('brain')}<span>${esc(label)}</span>`;
      b.addEventListener('click', () => {
        t.send({ type: 'effort', level });
        closePopover();
        ghost(T('Effort: {0}', { 0: label }));
      });
      list.appendChild(b);
    }
    node.appendChild(list);
    openPopover($('effortBtn'), node, 180);
  }

  /* ── folder picker ───────────────────────────────────────────── */

  function openFolderModal() {
    const t = activeTab();
    closeSettings();
    const start = (t && t.cwd) || S.prefs.lastFolder || S.helloCwd || '';
    S.folderPath = start;
    const body = `<div class="dir-path"><input id="dirInput" type="text" value="${esc(start)}" spellcheck="false"><button class="btn" id="dirGo">${T('Go')}</button></div><div class="dir-list" id="dirList"><div class="empty-note">${T('Loading…')}</div></div>`;
    openModal({
      title: 'Project folder',
      body,
      footer: `<button class="btn" id="folderCancel">Cancel</button><button class="btn primary" id="folderUse">Use this folder</button>`,
      onMount: () => {
        const send = (path) => { S.folderPath = path; $('dirInput').value = path; const tab = activeTab() || S.tabs[0]; if (tab) tab.send({ type: 'list_dirs', path }); };
        $('dirGo').onclick = () => send($('dirInput').value.trim());
        $('dirInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send($('dirInput').value.trim()); } });
        $('folderCancel').onclick = closeModal;
        $('folderUse').onclick = () => {
          const path = ($('dirInput').value || S.folderPath || '').trim();
          if (!path) return;
          closeModal();
          S.prefs.lastFolder = path; savePrefs();
          const current = activeTab();
          if (current && current.isUntouched()) {
            current.cwd = path;
            current.path = null;
            current.title = '';
            current.msgs = [];
            current.ready = false;
            current.busy = false;
            current.flags = sessionFlags();
            current.send({ type: 'new', cwd: path, args: current.flags });
            renderAll();
          } else {
            createTab({ cwd: path });
          }
        };
        send(start);
      },
    });
  }

  // The browser cannot hand a page an absolute path, so the server resolves it.
  // It only stats the target: omp's own tools read the file later.
  const PATH_ERRORS = {
    empty: 'Enter a path',
    line_break: 'That path is not valid',
    not_found: 'Path not found on this machine',
    denied: 'No permission to read that path',
    unreadable: 'Could not read that path',
  };

  // Server codes are stable; the OS detail stays in the title so the UI text is
  // translated without losing why the stat failed.
  function pathErrorText(v) {
    const code = String(v.code || '');
    if (PATH_ERRORS[code]) return T(PATH_ERRORS[code]);
    return `${T('Attach failed')}: ${String(v.message || '')}`;
  }

  function openPathModal() {
    const t = activeTab();
    if (!t) return;
    S.pathPending = null;
    const body = `<div class="dir-path"><input id="pathInput" type="text" placeholder="${esc(T('Path on the machine running omp'))}" spellcheck="false" aria-label="${esc(T('Path'))}"><button class="btn" id="pathGo">${T('Attach')}</button></div><div class="empty-note" id="pathHint">${esc(T('File, folder or ZIP — it stays where it is; only the path is sent.'))}</div>`;
    openModal({
      title: T('Attach by path'),
      kind: 'path',
      body,
      footer: `<button class="btn" id="pathCancel">${T('Cancel')}</button>`,
      onMount: () => {
        const input = $('pathInput');
        const hint = $('pathHint');
        const attach = () => {
          if (S.pathPending) return;
          const path = input.value.trim();
          if (!path) { input.focus(); return; }
          if (t.attachments.length >= MAX_ATTACHMENTS) {
            hint.textContent = T('Up to {0} files per message', { 0: MAX_ATTACHMENTS });
            return;
          }
          const id = `p${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          if (!t.send({ type: 'attach_path', id, path })) {
            hint.textContent = T('Connection lost');
            return;
          }
          S.pathPending = id;
          $('pathGo')?.setAttribute('disabled', 'disabled');
          hint.textContent = T('Checking path…');
        };
        $('pathGo').onclick = attach;
        $('pathCancel').onclick = closeModal;
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); attach(); } });
      },
    });
  }

  function renderFolderList() {
    if (!$('dirList') || !S.dirs) return;
    $('dirInput').value = S.dirs.path || '';
    const root = $('dirList');
    root.textContent = '';
    if (S.dirs.parent) {
      const b = document.createElement('button');
      b.className = 'dir-row parent';
      b.type = 'button';
      b.innerHTML = `${icon('arrow-up')}<span>..</span><span class="dir-path-hint">${esc(S.dirs.parent)}</span>`;
      b.addEventListener('click', () => { const tab = activeTab() || S.tabs[0]; if (tab) tab.send({ type: 'list_dirs', path: S.dirs.parent }); });
      root.appendChild(b);
    }
    const entries = S.dirs.entries || [];
    if (!entries.length) {
      const d = document.createElement('div');
      d.className = 'empty-note';
      d.textContent = T('No folders');
      root.appendChild(d);
    }
    for (const e of entries) {
      const b = document.createElement('button');
      b.className = 'dir-row';
      b.type = 'button';
      b.innerHTML = `${icon('folder')}<span>${esc(e.name)}</span><span class="dir-path-hint">${esc(e.path)}</span>`;
      b.addEventListener('click', () => { const tab = activeTab() || S.tabs[0]; if (tab) tab.send({ type: 'list_dirs', path: e.path }); });
      root.appendChild(b);
    }
    S.folderPath = S.dirs.path;
  }

  /* ── settings / update / shortcuts ───────────────────────────── */

  function settingsTab(name) {
    S.settingsTab = name;
    for (const b of document.querySelectorAll('[data-settings-tab]')) {
      b.classList.toggle('active', b.dataset.settingsTab === name);
      b.setAttribute('aria-selected', b.dataset.settingsTab === name ? 'true' : 'false');
    }
    for (const p of document.querySelectorAll('[data-settings-pane]')) {
      p.classList.toggle('active', p.dataset.settingsPane === name);
    }
    const active = document.querySelector('.settings-nav-item.active');
    const crumb = $('settingsCrumb');
    if (crumb && active) crumb.textContent = active.querySelector('.settings-nav-text strong')?.textContent || '';
    const nav = document.querySelector('.settings-nav');
    if (nav && active && nav.scrollWidth > nav.clientWidth + 1) {
      nav.scrollLeft = Math.max(0, active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2);
    }
    document.querySelector('.settings-panes')?.scrollTo({ top: 0 });
  }

  function runOmpCommand(name, args = '') {
    closeModal();
    closeSettings();
    const t = activeTab();
    if (!t) return;
    if (!t.ready) { ghost(T('omp is starting…')); return; }
    const text = `/${name}${args ? ` ${args}` : ''}`;
    if (t.busy) { queuePrompt(t, text, []); return; }
    t._lastCommand = name;
    if (!t.send({ type: 'prompt', text })) { ghost(T('Connection lost')); return; }
    t.turnStart = Date.now();
    t.turnStep = T('Thinking…');
    t.turnPreview = '';
    t.busy = true;
    t.done = false;
    t.turnPlan = null;
    t.turnPlanSig = '';
    t.todoSig = '';
    t.turnUser = null;
    t.stick = true;
    renderAll();
    ghost(T('Running {0}…', {0: name}));
  }

  function runCatalogCommand(c, args = '') {
    if (c && c.local) {
      if (c.local === 'new') { createTab({}); return; }
      if (c.local === 'clear') { requestClearContext(); return; }
      if (c.local === 'goal') {
        const line = args ? `/goal ${args}` : '/goal';
        handleGoalSlash(activeTab(), OmpCommands.parseGoal(line));
        return;
      }
    }
    runOmpCommand(c.name, args);
  }

  function configureCommand(c) {
    const hint = c.input?.hint || '';
    openModal({
      title: c.name,
      kind: 'command-config',
      small: true,
      body: `<p>${esc(c.description || '')}</p><div class="field"><label for="commandArgs">${esc(hint || T('Arguments'))}</label><input id="commandArgs" type="text" placeholder="${esc(hint)}" autocomplete="off"></div><p class="settings-hint">${T('Leave blank if the command takes no arguments.')}</p>`,
      footer: '<button class="btn" id="commandCancel">Cancel</button><button class="btn primary" id="commandRun">Run</button>',
      onMount: () => {
        const el = $('commandArgs');
        el.focus();
        const run = () => { runCatalogCommand(c, el.value.trim()); };
        $('commandCancel').onclick = closeModal;
        $('commandRun').onclick = run;
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
      },
    });
  }

  function settingsCommandRows(t) {
    const q = ($('settingsCommandSearch')?.value || '').trim();
    const all = catalogCommands(t);
    return window.OmpCommands ? OmpCommands.search(all, q) : all;
  }

  function interfaceActions() {
    return [
      { names: ['goal'], label: T('Goal'), desc: T('Open goal mode in the composer or manage the active goal'), run: goalQuickAction },
      { names: ['new'], label: T('New chat'), desc: T('Start a fresh chat in the current folder'), run: () => createTab({}) },
      { names: ['switch', 'model'], label: T('Change model'), desc: T('Open the model picker (same as /switch and /model)'), run: openModelPicker },
      { names: ['effort'], label: T('Reasoning effort'), desc: T('Choose a supported thinking level for the active model'), run: openEffortPicker, enabled: (tt) => (tt?.efforts || []).some((x) => x && x !== 'off') },
      { names: ['fast'], label: T('Fast mode'), desc: T('Configure priority service in Agent settings'), run: () => settingsTab('agent'), keep: true },
      { names: ['slow'], label: T('Slow mode'), desc: T('Configure low-priority lane in Agent settings'), run: () => settingsTab('agent'), keep: true },
      { names: ['compact'], label: T('Compact context'), desc: T('Compact the conversation now'), run: () => runOmpCommand('compact') },
      { names: ['retry'], label: T('Retry last turn'), desc: T('Retry the last failed agent turn'), run: () => runOmpCommand('retry') },
      { names: ['clear'], label: T('Clear context'), desc: T('Clear model context while keeping the transcript on disk'), run: requestClearContext },
      { names: ['export'], label: T('Export HTML'), desc: T('Export this session to an HTML file'), run: () => runOmpCommand('export') },
      { names: ['context'], label: T('Context usage'), desc: T('Open the Session panel for context facts'), run: () => setSideTab('session', true) },
      { names: ['usage'], label: T('Token usage'), desc: T('Ask omp for the token usage report'), run: () => runOmpCommand('usage') },
      { names: ['todo'], label: T('Todo plan'), desc: T('Ask omp for the current todo list'), run: () => runOmpCommand('todo') },
      { names: ['rename'], label: T('Rename chat'), desc: T('Rename the active session'), run: renameActiveTab },
      { names: ['session'], label: T('Session info'), desc: T('Open the Session panel for facts and plan'), run: () => setSideTab('session', true) },
      { names: ['pin', 'unpin'], label: T('Pin / unpin chat'), desc: T('Pin or unpin the active saved chat'), run: toggleActivePin, enabled: (tt) => !!tt?.path },
      { names: ['refresh-models'], label: T('Refresh model catalog'), desc: T('Open the model picker; each provider has a refresh control'), run: openModelPicker },
      { names: ['update'], label: T('Update omp'), desc: T('Update omp-custom, omp-web and the omp engine'), run: openUpdateModal },
    ];
  }

  function renameActiveTab() {
    const t = activeTab();
    if (!t) return;
    openRename(t.path ? { path: t.path, title: t.title, cwd: t.cwd } : { synthetic: true, path: `tab:${t.id}`, title: t.title, cwd: t.cwd });
  }

  function toggleActivePin() {
    const t = activeTab();
    if (!t?.path) { ghost(T('Pin this chat after its first turn')); return; }
    togglePin(t.path);
  }

  function renderSettingsCommands() {
    const root = $('settingsCommands');
    if (!root) return;
    const t = activeTab();
    root.textContent = '';
    if (!t) return;
    const q = ($('settingsCommandSearch')?.value || '').trim().toLowerCase();
    const ui = interfaceActions().filter((a) => !q || `${a.names.join(' ')} ${a.label} ${a.desc}`.toLowerCase().includes(q));
    const list = settingsCommandRows(t);
    if (!ui.length && !list.length) {
      root.innerHTML = `<div class="empty-note">${T('No matching commands.')}</div>`;
      return;
    }
    if (ui.length) {
      const h = document.createElement('div');
      h.className = 'settings-command-group';
      h.textContent = T('Interface controls');
      root.appendChild(h);
      for (const a of ui) {
        const disabled = !!a.enabled && !a.enabled(t);
        const row = document.createElement('div');
        row.className = 'settings-command';
        row.innerHTML = `<div class="settings-command-main"><div class="settings-command-title">${a.names.map((n) => `<code>/${esc(n)}</code>`).join(' ')}<span class="action-kind">${esc(T('UI'))}</span></div><div class="settings-command-desc">${esc(a.label)} — ${esc(a.desc)}</div></div><button type="button" class="btn"${disabled ? ' disabled' : ''}>${esc(T('Open'))}</button>`;
        row.querySelector('button').addEventListener('click', () => {
          if (disabled) return;
          if (!a.keep) closeSettings();
          a.run(t);
        });
        root.appendChild(row);
      }
    }
    let group = '';
    for (const c of list) {
      const g = T(COMMAND_GROUPS[c.source] || c.source || 'Commands');
      if (g !== group) {
        group = g;
        const h = document.createElement('div');
        h.className = 'settings-command-group';
        h.textContent = g;
        root.appendChild(h);
      }
      const row = document.createElement('div');
      row.className = 'settings-command';
      const hint = c.input?.hint ? `<span class="cmd-hint">${esc(c.input.hint)}</span>` : '';
      row.innerHTML = `<div class="settings-command-main"><div class="settings-command-title"><code>/${esc(c.name)}</code>${hint}<span class="action-kind">${esc(T('command'))}</span></div><div class="settings-command-desc">${esc(c.description || '')}</div></div><button type="button" class="btn">${c.input?.hint ? T('Configure') : T('Run')}</button>`;
      row.querySelector('button').addEventListener('click', () => c.input?.hint ? configureCommand(c) : runCatalogCommand(c));
      root.appendChild(row);
    }
    if (window.I18N) I18N.localize(root);
  }

  function closeSettings() {
    if (!S.settingsOpen) return;
    S.settingsOpen = false;
    const page = $('settingsPage');
    if (page) {
      page.classList.add('hidden');
      page.textContent = '';
    }
    const opener = S.settingsOpener;
    S.settingsOpener = null;
    if (opener && opener.isConnected && opener !== document.body && typeof opener.focus === 'function') opener.focus();
  }

  function renderSettingsPreview() {
    const shell = $('previewShell');
    if (!shell) return;
    const p = S.prefs;
    shell.classList.toggle('no-rail', !p.showRail);
    shell.classList.toggle('no-activity', !p.showActivity);
    const compact = innerWidth <= 520;
    const rail = Math.max(56, Math.min(128, Math.round((compact ? 60 : 72) + ((Number(p.railWidth) || 272) - 210) * (compact ? 0.24 : 0.34))));
    const act = Math.max(52, Math.min(116, Math.round((compact ? 54 : 86) + ((Number(p.activityWidth) || 260) - 210) * (compact ? 0.24 : 0.34))));
    shell.style.setProperty('--pv-rail', `${rail}px`);
    shell.style.setProperty('--pv-act', `${act}px`);
    const label = $('previewSizeLabel');
    if (label) label.textContent = `${Math.round((Number(p.fontScale) || 1) * 100)}% · ${document.documentElement.dataset.theme === 'light' ? T('Light') : T('Dark')}`;
  }

  /* ── background processes (omp ps) ─────────────────────────────── */
  function psUnitId(u) {
    return String((u && (u.id || u.key || u.label)) || '');
  }

  function psTab() {
    return activeTab() || S.tabs.find((t) => t.connected) || S.tabs[0];
  }

  function psFindUnit(id) {
    if (!id || !S.ps.data || !window.OmpPs) return null;
    return OmpPs.flatten(S.ps.data).find((u) => psUnitId(u) === id) || null;
  }

  function psTyping() {
    const el = document.activeElement;
    const body = $('psBody');
    return !!(el && body && body.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  function psSend(payload) {
    const t = psTab();
    if (!t || !t.send(payload)) { ghost(T('Connection lost')); return false; }
    return true;
  }

  function renderPsRailBadge() {
    const el = $('railPsCount');
    if (!el) return;
    const n = S.ps.data && window.OmpPs ? OmpPs.countActive(S.ps.data) : 0;
    el.textContent = n ? String(n) : '';
    el.classList.toggle('hidden', !n);
  }

  function psRequestList(silent = false) {
    const t = psTab();
    if (!t) return;
    if (!silent) {
      S.ps.loading = true;
      S.ps.error = '';
      S.ps.pendingRender = false;
    }
    const btn = $('psRefresh');
    if (btn) { btn.disabled = true; btn.classList.add('ps-busy'); }
    if (psSend({ type: 'ps_list', all: !!S.ps.all, cwd: t.cwd || '' }) && S.processesOpen && !silent) {
      renderProcessesBody(true);
    }
  }

  function psFetchLogs(id) {
    if (!id || S.ps.logsLoading[id]) return;
    S.ps.logsLoading[id] = true;
    delete S.ps.logsError[id];
    if (psSend({ type: 'ps_logs', name: id, lines: 300, cwd: psTab()?.cwd || '' }) === false) {
      delete S.ps.logsLoading[id];
      S.ps.logsError[id] = T('Connection lost');
    }
    if (S.processesOpen) renderProcessesBody(true);
  }

  function psSendAction(unit, action, value) {
    const id = psUnitId(unit);
    if (!id || S.ps.busy[id]) return false;
    if (action === 'send') {
      const input = [...($('psBody')?.querySelectorAll('[data-ps-input]') || [])]
        .find((el) => el.dataset.psInput === id);
      S.ps.drafts[id] = input ? input.value : (S.ps.drafts[id] || '');
    }
    const payload = { type: 'ps_action', action, name: id, cwd: psTab()?.cwd || '' };
    if (value !== undefined) payload.value = value;
    if (!psSend(payload)) return false;
    S.ps.busy[id] = action;
    renderProcessesBody(true);
    return true;
  }

  function psHandleEvent(v) {
    if (v.type === 'ps_list_result') {
      S.ps.loading = false;
      const btn = $('psRefresh');
      if (btn) { btn.disabled = false; btn.classList.remove('ps-busy'); }
      if (v.ok) {
        S.ps.data = v.data && typeof v.data === 'object' ? v.data : { reports: [] };
        S.ps.error = '';
        if (S.ps.openId && !psFindUnit(S.ps.openId)) S.ps.openId = '';
        renderPsRailBadge();
      } else {
        S.ps.error = String(v.message || T('Could not load processes'));
      }
      if (!S.processesOpen) return;
      if (psTyping() && v.ok) { S.ps.pendingRender = true; return; }
      S.ps.pendingRender = false;
      renderProcessesBody(true);
      return;
    }
    if (v.type === 'ps_logs_result') {
      const id = String(v.name || '');
      delete S.ps.logsLoading[id];
      if (v.ok) {
        S.ps.logs[id] = window.OmpPs ? OmpPs.normalizeLogs(v.text) : String(v.text || '');
        delete S.ps.logsError[id];
      } else {
        S.ps.logsError[id] = String(v.message || T('Could not load logs'));
      }
      if (S.processesOpen) renderProcessesBody(true);
      return;
    }
    if (v.type === 'ps_action_result') {
      const id = String(v.name || '');
      const action = String(v.action || '');
      delete S.ps.busy[id];
      if (v.ok) {
        if (action === 'send') S.ps.drafts[id] = '';
        if (S.ps.openId === id) { delete S.ps.logs[id]; delete S.ps.logsLoading[id]; }
        ghost(v.message ? String(v.message) : T('Done'));
        psRequestList(true);
        if (S.ps.openId === id) psFetchLogs(id);
      } else {
        ghost(String(v.message || T('Action failed')));
      }
      if (S.processesOpen) renderProcessesBody(true);
    }
  }

  function openProcessesPage() {
    if (S.processesOpen) { psRequestList(false); return; }
    closePalette();
    closeChatFind(false);
    closeSettings();
    closeMenu();
    closePopover();
    if (typeof closeMobileRail === 'function') closeMobileRail();
    if (typeof closeMobilePanel === 'function') closeMobilePanel();
    if (S.modal) closeModal(); else if (UI_PROMPTS.size) cancelUiPrompts();
    S.processesOpener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    S.processesOpen = true;
    S.ps.openId = '';
    S.ps.logs = {};
    S.ps.logsLoading = {};
    S.ps.logsError = {};
    S.ps.busy = {};
    S.ps.drafts = {};
    S.ps.error = '';
    S.ps.pendingRender = false;
    S.ps.loading = true;
    clearInterval(S.ps.timer);
    S.ps.timer = setInterval(() => {
      if (S.processesOpen && !document.hidden) psRequestList(true);
    }, 4000);
    const page = $('processesPage');
    page.innerHTML = `<header class="settings-top">
      <button type="button" class="btn settings-back" id="psBack" title="${esc(T('Back'))}" aria-label="${esc(T('Back'))}">${icon('arrow-left')}<span class="settings-back-label">${esc(T('Back'))}</span></button>
      <div class="settings-heading"><h1>${esc(T('Background processes'))}</h1><small>${esc(T('Daemon-supervised services and jobs'))}</small></div>
      <div class="settings-top-right"><button class="btn mini" id="psRefresh" type="button" title="${esc(T('Refresh'))}" aria-label="${esc(T('Refresh'))}">${icon('refresh')}<span>${esc(T('Refresh'))}</span></button></div>
    </header><div class="ps-body" id="psBody"></div>`;
    page.classList.remove('hidden');
    $('psBack').onclick = closeProcessesPage;
    $('psRefresh').onclick = () => psRequestList(false);
    const body = $('psBody');
    body.addEventListener('click', onPsClick);
    body.addEventListener('input', onPsInput);
    body.addEventListener('change', onPsChange);
    body.addEventListener('keydown', onPsKeydown);
    body.addEventListener('focusout', () => {
      if (!S.ps.pendingRender) return;
      setTimeout(() => {
        if (S.processesOpen && S.ps.pendingRender && !psTyping()) {
          S.ps.pendingRender = false;
          renderProcessesBody(true);
        }
      }, 0);
    });
    renderProcessesBody(true);
    psRequestList(false);
    $('psBack').focus();
  }

  function closeProcessesPage() {
    if (!S.processesOpen) return;
    S.processesOpen = false;
    clearInterval(S.ps.timer);
    S.ps.timer = 0;
    S.ps.pendingRender = false;
    const page = $('processesPage');
    if (page) { page.classList.add('hidden'); page.textContent = ''; }
    const opener = S.processesOpener;
    S.processesOpener = null;
    if (opener && opener.isConnected && opener !== document.body && typeof opener.focus === 'function') opener.focus();
  }

  function psToggleRow(unit) {
    if (!unit) return;
    const id = psUnitId(unit);
    if (S.ps.openId === id) {
      S.ps.openId = '';
    } else {
      S.ps.openId = id;
      if (S.ps.logs[id] === undefined && !S.ps.logsLoading[id]) psFetchLogs(id);
    }
    renderProcessesBody(true);
  }

  function confirmPsKill(unit) {
    const label = window.OmpPs ? OmpPs.unitLabel(unit) : psUnitId(unit);
    openModal({
      title: T('Kill {0}?', { 0: label }),
      small: true,
      body: `<p>${esc(T('Force stop this process now? Unsaved output may be lost.'))}</p><p class="muted">${esc(T('Press Enter to confirm · Esc to cancel'))}</p>`,
      footer: `<button class="btn" id="psKillCancel">${esc(T('Cancel'))}</button><button class="btn danger" id="psKillOk">${esc(T('Kill'))}</button>`,
      onMount: () => {
        $('psKillCancel').onclick = closeModal;
        $('psKillOk').onclick = () => { closeModal(); psSendAction(unit, 'kill'); };
        $('psKillOk').focus();
      },
    });
  }

  function onPsClick(e) {
    const btn = e.target.closest('button');
    if (!btn || !$('psBody')?.contains(btn)) return;
    if (btn.hasAttribute('data-ps-retry')) { psRequestList(false); return; }
    const scope = btn.dataset.psScope;
    if (scope) {
      const next = scope === 'all';
      if (next === S.ps.all) return;
      S.ps.all = next;
      S.ps.openId = '';
      psRequestList(false);
      return;
    }
    const unit = psFindUnit(btn.dataset.id || btn.dataset.psId || '');
    if (!unit) return;
    if (btn.hasAttribute('data-ps-toggle')) { psToggleRow(unit); return; }
    const act = btn.dataset.psAct;
    const id = psUnitId(unit);
    if (!act || S.ps.busy[id]) return;
    if (act === 'logs') {
      S.ps.openId = id;
      delete S.ps.logs[id];
      psFetchLogs(id);
      return;
    }
    if (act === 'logs-refresh') {
      delete S.ps.logs[id];
      psFetchLogs(id);
      return;
    }
    if (act === 'copy-logs') {
      const text = S.ps.logs[id];
      if (text === undefined) return;
      copyText(text).then(() => ghost(T('Copied')), () => ghost(T('Copy failed')));
      return;
    }
    if (act === 'stop') { psSendAction(unit, 'stop'); return; }
    if (act === 'restart') { psSendAction(unit, 'restart'); return; }
    if (act === 'kill') { confirmPsKill(unit); return; }
    if (act === 'send') {
      const input = [...($('psBody')?.querySelectorAll('[data-ps-input]') || [])]
        .find((el) => el.dataset.psInput === id);
      const value = input ? input.value : (S.ps.drafts[id] || '');
      if (!value.trim()) { if (input) input.focus(); return; }
      S.ps.drafts[id] = value;
      psSendAction(unit, 'send', value);
    }
  }

  function onPsInput(e) {
    const el = e.target.closest('[data-ps-input]');
    if (el) S.ps.drafts[el.dataset.psInput] = el.value;
  }

  function onPsChange(e) {
    const sel = e.target.closest('[data-ps-mode]');
    if (!sel || !sel.value) return;
    const unit = psFindUnit(sel.dataset.psMode);
    if (unit) psSendAction(unit, 'mode', sel.value);
  }

  function onPsKeydown(e) {
    const el = e.target.closest('[data-ps-input]');
    if (!el || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    const unit = psFindUnit(el.dataset.psInput);
    if (!unit) return;
    const value = el.value;
    if (!value.trim()) return;
    S.ps.drafts[el.dataset.psInput] = value;
    psSendAction(unit, 'send', value);
  }

  function psUnitHtml(unit) {
    const ps = S.ps;
    const id = psUnitId(unit);
    const label = OmpPs.unitLabel(unit);
    const stateKey = OmpPs.stateLabel(unit);
    const stateText = T(stateKey);
    const tone = OmpPs.stateTone(unit);
    const active = OmpPs.isActive(unit);
    const open = ps.openId === id;
    const busy = ps.busy[id] || '';
    const lock = busy ? ' disabled' : '';
    const kind = String(unit.kind || 'process');
    const meta = OmpPs.unitMeta(unit, Date.now());
    const cmd = String(unit.command || '');
    const draft = ps.drafts[id] || '';
    const logs = ps.logs[id];
    const logsLoading = !!ps.logsLoading[id];
    const logsError = ps.logsError[id] || '';
    const action = (act, text) => `<button type="button" class="btn mini${act === 'kill' ? ' danger' : ''}" data-ps-act="${act}" data-id="${esc(id)}"${lock}>${esc(text)}</button>`;
    let detail = '';
    if (open) {
      const isProc = kind === 'proc';
      let logBody = '';
      if (logsLoading || logs === undefined) {
        logBody = `<div class="ps-loading">${esc(T('Loading…'))}</div>`;
      } else if (logsError) {
        logBody = `<div class="ps-error">${esc(T('Could not load logs: {0}', { 0: logsError }))}</div>`;
      } else if (!logs) {
        logBody = `<div class="ps-logs-empty">${esc(T('No logs yet.'))}</div>`;
      } else {
        logBody = `<pre class="ps-logs" tabindex="0">${esc(logs)}</pre>`;
      }
      detail = `<div class="ps-detail">
        <div class="ps-facts">
          <span>${esc(T('Unit'))}: <code>${esc(id)}</code></span>
          ${unit.key ? `<span>${esc(T('Key'))}: <code>${esc(unit.key)}</code></span>` : ''}
          ${unit.cwd ? `<span>${esc(T('Folder'))}: <code>${esc(unit.cwd)}</code></span>` : ''}
          ${unit.owner ? `<span>${esc(T('Owner'))}: <code>${esc(unit.owner)}</code></span>` : ''}
        </div>
        ${(active || isProc) ? `<div class="ps-send">
          ${active ? `<input data-ps-input="${esc(id)}" value="${esc(draft)}" placeholder="${esc(T('Text to send to stdin (\\n for Enter)'))}" aria-label="${esc(T('Send input'))}" autocomplete="off" spellcheck="false"><button type="button" class="btn mini" data-ps-act="send" data-id="${esc(id)}"${lock}>${esc(busy === 'send' ? T('Sending…') : T('Send'))}</button>` : ''}
          ${isProc ? `<select data-ps-mode="${esc(id)}" aria-label="${esc(T('Set mode…'))}"${lock}><option value="">${esc(T('Set mode…'))}</option><option value="persist">persist</option><option value="session">session</option><option value="detached">detached</option></select>` : ''}
        </div>` : ''}
        <div class="ps-logs-head"><strong>${esc(T('Logs'))}</strong><div class="ps-logs-btns">
          <button type="button" class="btn mini" data-ps-act="logs-refresh" data-id="${esc(id)}">${esc(T('Refresh'))}</button>
          <button type="button" class="btn mini" data-ps-act="copy-logs" data-id="${esc(id)}">${esc(T('Copy logs'))}</button>
        </div></div>
        ${logBody}
      </div>`;
    }
    const buttons = [];
    if (kind === 'proc') {
      if (active) buttons.push(action('stop', busy === 'stop' ? T('Stopping…') : T('Stop')));
      buttons.push(action('restart', busy === 'restart' ? T('Restarting…') : T('Restart')));
      if (active) buttons.push(action('kill', busy === 'kill' ? T('Killing…') : T('Kill')));
    }
    return `<article class="ps-row${open ? ' open' : ''}" data-ps-row="${esc(id)}">
      <div class="ps-row-head">
        <button type="button" class="ps-toggle" data-ps-toggle data-id="${esc(id)}" title="${esc(T('Logs'))}" aria-label="${esc(T('Logs'))} ${esc(label)}" aria-expanded="${open}">${icon('chevron-right')}</button>
        <div class="ps-unit">
          <div class="ps-title"><strong>${esc(label)}</strong><span class="ps-tag">${esc(kind)}</span><span class="ps-state ${tone}">${esc(stateText)}</span></div>
          ${meta.length ? `<div class="ps-meta">${esc(meta.join(' · '))}</div>` : ''}
          ${cmd ? `<div class="ps-cmd" title="${esc(cmd)}">${esc(cmd)}</div>` : ''}
        </div>
        <div class="ps-actions">
          <button type="button" class="btn mini" data-ps-act="logs" data-id="${esc(id)}"${lock}>${esc(T('Logs'))}</button>
          ${buttons.join('')}
        </div>
      </div>
      ${detail}
    </article>`;
  }

  function renderProcessesBody(force = false) {
    const body = $('psBody');
    if (!body || !S.processesOpen) return;
    if (!force && psTyping()) { S.ps.pendingRender = true; return; }
    const ps = S.ps;
    const data = ps.data;
    const groups = data && window.OmpPs ? OmpPs.groups(data) : [];
    const activeCount = data && window.OmpPs ? OmpPs.countActive(data) : 0;
    const totalCount = data && window.OmpPs ? OmpPs.countTotal(data) : 0;
    let html = `<div class="ps-inner"><div class="ps-toolbar">
      <div class="ps-seg" role="group" aria-label="${esc(T('Scope'))}">
        <button type="button" class="ps-seg-btn${ps.all ? '' : ' on'}" data-ps-scope="project" aria-pressed="${!ps.all}">${esc(T('This project'))}</button>
        <button type="button" class="ps-seg-btn${ps.all ? ' on' : ''}" data-ps-scope="all" aria-pressed="${ps.all}">${esc(T('All scopes'))}</button>
      </div>
      <span class="ps-summary" id="psSummary">${esc(T('{0} active · {1} total', { 0: activeCount, 1: totalCount }))}</span>
    </div>`;
    if (ps.error) {
      html += `<div class="ps-error" role="alert">${esc(T('Could not load processes: {0}', { 0: ps.error }))} <button type="button" class="btn mini" data-ps-retry>${esc(T('Retry'))}</button></div>`;
    }
    if (ps.loading && !data) {
      html += `<div class="ps-loading">${esc(T('Loading…'))}</div>`;
    } else if (!data) {
      if (!ps.error) html += `<div class="ps-loading">${esc(T('Loading…'))}</div>`;
    } else if (!groups.length) {
      html += `<div class="ps-empty"><strong>${esc(T('No background processes.'))}</strong><span>${esc(T('Long-running services and jobs managed by the omp daemon appear here.'))}</span></div>`;
    } else {
      for (const group of groups) {
        const scope = group.scope || {};
        const kind = OmpPs.scopeKind(scope);
        const title = kind === 'global' ? T('Global') : kind === 'project' ? T('Project') : kind === 'session' ? T('Session') : T('Other');
        const detail = OmpPs.scopeDetail(scope);
        html += `<section class="ps-group" aria-label="${esc(title)}">
          <div class="ps-group-title"><span>${esc(title)}</span>${detail ? `<code>${esc(detail)}</code>` : ''}</div>
          ${group.units.map(psUnitHtml).join('')}
        </section>`;
      }
    }
    html += '</div>';
    const scroll = body.scrollTop;
    body.innerHTML = html;
    body.scrollTop = scroll;
  }

  function openSettings(tabName = 'agent') {
    closeChatFind(false);
    closeProcessesPage();
    const mod = navigator.platform && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
    const p = S.prefs;
    const t = activeTab();
    const modelLabel = t?.model || T('No model yet');
    const effortLevels = Array.isArray(t?.efforts) ? t.efforts : [];
    const effortField = effortLevels.length
      ? `<h3 class="settings-title">${T('Reasoning effort')}</h3>
            <div class="settings-field"><label for="setEffort">${T('Thinking level')}</label><select id="setEffort">${effortLevels.map((x) => `<option value="${esc(x)}" ${t?.effort === x ? 'selected' : ''}>${esc(T(x))}</option>`).join('')}</select><small>${T('Applies to upcoming turns.')}</small></div>`
      : `<h3 class="settings-title">${T('Reasoning effort')}</h3><p class="settings-note">${esc(T('This model has no reasoning effort levels.'))}</p>`;
    const modeOptions = (current, values) => {
      const list = values.includes(current) ? values : [current || values[0], ...values.filter((v) => v !== (current || values[0]))];
      return list.map((v) => `<option value="${esc(v)}" ${current === v ? 'selected' : ''}>${esc(T(v))}</option>`).join('');
    };
    const steeringCurrent = t?.steeringMode || 'one-at-a-time';
    const followCurrent = t?.followUpMode || 'one-at-a-time';
    const interruptCurrent = t?.interruptMode || 'immediate';
    const sections = [
      ['agent', 'cpu', T('Agent'), T('Model, reasoning, runtime & queue')],
      ['appearance', 'spark', T('Appearance'), T('Theme, density & live preview')],
      ['commands', 'terminal', T('Actions'), T('Commands as buttons')],
      ['models', 'hex', T('Models'), T('Providers & catalog')],
      ['integrations', 'link', T('Integrations'), T('MCP servers & skills')],
      ['notifications', 'message', T('Notifications'), T('Sound & desktop alerts')],
      ['shortcuts', 'keyboard', T('Shortcuts'), T('Keys & navigation')],
    ];
    const nav = sections.map(([id, ic, label, sub]) => `<button type="button" class="settings-nav-item${id === tabName ? ' active' : ''}" data-settings-tab="${id}" role="tab" aria-selected="${id === tabName}"><span class="settings-nav-icon">${icon(ic)}</span><span class="settings-nav-text"><strong>${esc(label)}</strong><small>${esc(sub)}</small></span></button>`).join('');
    const html = `
      <header class="settings-top">
        <button type="button" class="btn settings-back" id="settingsBack" title="${esc(T('Back'))}" aria-label="${esc(T('Back'))}">${icon('arrow-left')}<span class="settings-back-label">${esc(T('Back'))}</span></button>
        <div class="settings-heading"><h1 id="settingsTitle">${esc(T('Settings'))}</h1><small id="settingsCrumb"></small></div>
        <div class="settings-top-right"><span class="settings-auto">${esc(T('Changes are saved automatically'))}</span></div>
      </header>
      <div class="settings-body">
        <nav class="settings-nav" role="tablist" aria-label="${esc(T('Settings sections'))}">${nav}</nav>
        <div class="settings-panes">
          <section class="settings-pane${tabName === 'agent' ? ' active' : ''}" role="tabpanel" data-settings-pane="agent">
            <div class="settings-pane-head"><h2>${esc(T('Agent'))}</h2><p>${esc(T('Model, reasoning, runtime and queue behavior for this chat.'))}</p></div>
            <div class="settings-hero">
              <div class="settings-hero-mark">${icon('cpu')}</div>
              <div class="grow"><div class="settings-eyebrow">${esc(T('Active model'))}</div><div class="settings-model">${esc(modelLabel)}</div><div class="muted settings-sub">${esc(t?.modelId || T('The session model'))}</div></div>
              <button class="btn" id="settingsModel" type="button">${esc(T('Change model…'))}</button>
            </div>
            ${effortField}
            <div class="settings-two-col">
              <div class="settings-card">
                <h3 class="settings-title">${esc(T('Runtime'))}</h3>
                <div class="settings-toggles">
                  <label class="settings-toggle"><span><strong>${esc(T('Fast mode'))}</strong><small>${esc(T('Priority service tier'))}${t?.fastEnabled ? '' : ` · ${esc(T('unavailable for this model'))}`}</small></span><input id="setFast" type="checkbox" ${t?.fast ? 'checked' : ''} ${t?.fastEnabled ? '' : 'disabled'}></label>
                  <label class="settings-toggle"><span><strong>${esc(T('Slow mode'))}</strong><small>${esc(T('Low-priority lane'))}${t?.slowSupported ? '' : ` · ${esc(T('unavailable for this model'))}`}</small></span><input id="setSlow" type="checkbox" ${t?.slow ? 'checked' : ''} ${t?.slowSupported ? '' : 'disabled'}></label>
                  <label class="settings-toggle"><span><strong>${esc(T('Auto-compaction'))}</strong><small>${esc(T('Compact when context fills up'))}</small></span><input id="setAutoCompaction" type="checkbox" ${t?.autoCompaction ? 'checked' : ''}></label>
                  <label class="settings-toggle"><span><strong>${esc(T('Auto-retry'))}</strong><small>${esc(T('Retry transient provider failures'))}</small></span><input id="setAutoRetry" type="checkbox" ${t?.autoRetry ? 'checked' : ''}></label>
                </div>
              </div>
              <div class="settings-card">
                <h3 class="settings-title">${esc(T('Queue behavior'))}</h3>
                <div class="settings-select-row"><span><strong>${esc(T('Steering delivery'))}</strong><small>${esc(T('How queued steering is sent while omp is working'))}</small></span><select id="setSteering">${modeOptions(steeringCurrent, ['one-at-a-time', 'all'])}</select></div>
                <div class="settings-select-row"><span><strong>${esc(T('Follow-up delivery'))}</strong><small>${esc(T('How follow-up messages are drained after a turn'))}</small></span><select id="setFollowUp">${modeOptions(followCurrent, ['one-at-a-time', 'all'])}</select></div>
                <div class="settings-select-row"><span><strong>${esc(T('Steering interrupts'))}</strong><small>${esc(T('When steering interrupts the current tool'))}</small></span><select id="setInterrupt">${modeOptions(interruptCurrent, ['immediate', 'wait'])}</select></div>
              </div>
            </div>
            <div class="settings-card">
              <h3 class="settings-title">${esc(T('Quick commands'))}</h3>
              <div class="settings-actions">
                <button type="button" class="btn" data-cmd="compact">${esc(T('Compact context'))}</button>
                <button type="button" class="btn" data-cmd="context">${esc(T('Context usage'))}</button>
                <button type="button" class="btn" data-cmd="todo">${esc(T('Todo'))}</button>
                <button type="button" class="btn" data-cmd="usage">${esc(T('Usage'))}</button>
                <button type="button" class="btn" data-cmd="retry">${esc(T('Retry last turn'))}</button>
                <button type="button" class="btn" data-cmd="export">${esc(T('Export HTML'))}</button>
                <button type="button" class="btn danger" id="setClearContext">${esc(T('Clear context'))}</button>
              </div>
              <p class="settings-inline-note">${esc(T('While omp is replying, new messages wait in the queue and are sent only after the current turn finishes.'))}</p>
            </div>
          </section>
          <section class="settings-pane${tabName === 'appearance' ? ' active' : ''}" role="tabpanel" data-settings-pane="appearance">
            <div class="settings-pane-head"><h2>${esc(T('Appearance'))}</h2><p>${esc(T('Choose theme, language, typography and workspace layout. Every change updates the live preview immediately.'))}</p></div>
            <div class="settings-appearance-grid">
              <div class="settings-appearance-controls">
                <div class="settings-card">
                  <h3 class="settings-title">${esc(T('Theme & language'))}</h3>
                  <div class="settings-field"><label for="setLanguage">${esc(T('Interface language'))}</label><select id="setLanguage">${I18N.languages.map((l) => `<option value="${esc(l.code)}" ${p.language === l.code ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select></div>
                  <div class="settings-field"><label for="setTheme">${esc(T('Theme'))}</label><select id="setTheme"><option value="dark" ${p.theme === 'light' || p.theme === 'system' ? '' : 'selected'}>${esc(T('Dark'))}</option><option value="light" ${p.theme === 'light' ? 'selected' : ''}>${esc(T('Light'))}</option><option value="system" ${p.theme === 'system' ? 'selected' : ''}>${esc(T('System'))}</option></select></div>
                  <p class="settings-inline-note">${esc(T('Motion respects prefers-reduced-motion; no animation is required to understand state.'))}</p>
                </div>
                <div class="settings-card">
                  <h3 class="settings-title">${esc(T('Density & layout'))}</h3>
                  <div class="field"><label>${esc(T('Font size'))}</label><div class="row"><input class="grow" id="setFont" type="range" min="0.85" max="1.6" step="0.05" value="${p.fontScale}"><output id="setFontVal">${Math.round(p.fontScale * 100)}%</output></div></div>
                  <div class="field"><label>${esc(T('Session rail width'))}</label><div class="row"><input class="grow" id="setRail" type="range" min="210" max="360" step="2" value="${p.railWidth}"><output id="setRailVal">${p.railWidth}px</output></div></div>
                  <div class="field"><label>${esc(T('Activity rail width'))}</label><div class="row"><input class="grow" id="setAct" type="range" min="210" max="340" step="2" value="${p.activityWidth}"><output id="setActVal">${p.activityWidth}px</output></div></div>
                  <div class="settings-toggles">
                    <label class="settings-toggle"><span><strong>${esc(T('Session sidebar'))}</strong><small>${esc(T('Folder groups and chat history'))}</small></span><input id="setShowRail" type="checkbox" ${p.showRail ? 'checked' : ''}></label>
                    <label class="settings-toggle"><span><strong>${esc(T('Activity rail'))}</strong><small>${esc(T('Plan, context, tool activity'))}</small></span><input id="setShowAct" type="checkbox" ${p.showActivity ? 'checked' : ''}></label>
                    <label class="settings-toggle"><span><strong>${esc(T('Conversation outline'))}</strong><small>${esc(T('Thin turn ticks with prompt and reply previews'))}</small></span><input id="setShowOutline" type="checkbox" ${p.outline !== false ? 'checked' : ''}></label>
                  </div>
                </div>
                <button type="button" class="btn" id="setReset">${esc(T('Reset appearance'))}</button>
              </div>
              <aside class="settings-preview-card" aria-label="${esc(T('Live preview'))}">
                <div class="settings-preview-head"><span>${esc(T('Live preview'))}</span><span id="previewSizeLabel"></span></div>
                <div class="preview-shell" id="previewShell">
                  <div class="preview-rail"><div class="preview-brand">omp</div><div class="preview-new">+ ${esc(T('New chat'))}</div><div class="preview-session active">${esc(T('Fix sidebar layout'))}</div><div class="preview-session">${esc(T('Update settings page'))}</div><div class="preview-session">${esc(T('Preview images'))}</div></div>
                  <div class="preview-main">
                    <div class="preview-top"><strong>proj / Preview</strong><span class="preview-pill">${esc(T('Auto'))}</span></div>
                    <div class="preview-msg user">${esc(T('Make settings a proper page'))}</div>
                    <div class="preview-msg assistant"><strong>omp</strong>${esc(T('Theme, density and rails update live.'))}<div class="preview-code"># preview</div></div>
                    <div class="preview-composer"><span>${esc(T('Ask omp anything…'))}</span><span class="preview-send">↑</span></div>
                  </div>
                  <div class="preview-activity"><div class="preview-rail-title">${esc(T('Session'))}</div><div class="preview-plan"><b>${esc(T('Plan'))}</b><br>✓ ${esc(T('Layout'))}<br>● ${esc(T('Preview'))}</div></div>
                </div>
              </aside>
            </div>
          </section>
          <section class="settings-pane${tabName === 'commands' ? ' active' : ''}" role="tabpanel" data-settings-pane="commands">
            <div class="settings-pane-head"><h2>${esc(T('Actions'))}</h2><p>${esc(T('Every command is a button here. Interface controls use the native web UI; engine commands run in the active chat with their arguments.'))}</p></div>
            <div class="settings-command-head"><div class="settings-search">${icon('search')}<input id="settingsCommandSearch" type="search" placeholder="${esc(T('Search commands and capabilities'))}" autocomplete="off" aria-label="${esc(T('Search commands and capabilities'))}"></div><button type="button" class="btn" id="settingsRefreshCommands">${esc(T('Refresh'))}</button></div>
            <div id="settingsCommands" class="settings-commands"></div>
          </section>
          <section class="settings-pane${tabName === 'models' ? ' active' : ''}" role="tabpanel" data-settings-pane="models">
            <div class="settings-pane-head"><h2>${esc(T('Models'))}</h2><p>${esc(T('Every provider this omp can reach, with how many models it offers. Switch models with the model pill or Alt K.'))}</p></div>
            <div class="settings-list" id="providerList"><span class="ps-loading">${esc(T('Loading…'))}</span></div>
            <button class="btn" id="providersReload" type="button">${esc(T('Reload models'))}</button>
          </section>
          <section class="settings-pane${tabName === 'integrations' ? ' active' : ''}" role="tabpanel" data-settings-pane="integrations">
            <div class="settings-pane-head"><h2>${esc(T('Integrations'))}</h2><p>${esc(T('What this machine has installed for omp. MCP servers add tools; skills add domain instructions and workflows.'))}</p></div>
            <div class="integrations-head"><h3 class="settings-title">${esc(T('MCP servers'))} <span id="mcpCount" class="side-count"></span></h3></div>
            <div class="settings-list" id="mcpList"><span class="ps-loading">${esc(T('Loading…'))}</span></div>
            <div class="integration-path"><code id="mcpPath"></code><button type="button" class="chip path-copy" id="mcpPathCopy">${esc(T('Copy path'))}</button></div>
            <div class="integrations-head"><h3 class="settings-title">${esc(T('Skills'))} <span id="skillCount" class="side-count"></span></h3><div class="integration-search">${icon('search')}<input id="skillSearch" type="search" placeholder="${esc(T('Search skills'))}" autocomplete="off" aria-label="${esc(T('Search skills'))}"></div></div>
            <div class="settings-list" id="skillList"><span class="ps-loading">${esc(T('Loading…'))}</span></div>
            <div class="integration-path"><code id="skillPath"></code><button type="button" class="chip path-copy" id="skillPathCopy">${esc(T('Copy path'))}</button></div>
          </section>
          <section class="settings-pane${tabName === 'notifications' ? ' active' : ''}" role="tabpanel" data-settings-pane="notifications">
            <div class="settings-pane-head"><h2>${esc(T('Notifications'))}</h2><p>${esc(T('Sound and desktop notifications when a turn finishes while you are away.'))}</p></div>
            <div class="settings-card">
              <h3 class="settings-title">${esc(T('Completion feedback'))}</h3>
              <label class="settings-toggle"><span><strong>${esc(T('Completion sound'))}</strong><small>${esc(T('Chime when a turn finishes'))}</small></span><input id="setSound" type="checkbox" ${p.sound ? 'checked' : ''}></label>
              <div class="field"><label>${esc(T('Volume'))}</label><div class="row"><input class="grow" id="setVol" type="range" min="0" max="1" step="0.05" value="${p.soundVolume}"><output id="setVolVal">${Math.round(p.soundVolume * 100)}%</output></div></div>
              <button class="btn" id="testSound" type="button">${esc(T('Test sound'))}</button>
            </div>
            <div class="settings-card">
              <h3 class="settings-title">${esc(T('Desktop notifications'))}</h3>
              <div class="settings-field settings-field-row"><span class="muted" id="notifyState">${esc(T('Checking…'))}</span><button class="btn mini" id="enableNotify" type="button">${esc(T('Enable'))}</button></div>
              <p class="settings-note">${esc(T('A notification and a chime only fire when the turn finishes while the page is hidden or unfocused. Nothing from the transcript is included.'))}</p>
            </div>
          </section>
          <section class="settings-pane${tabName === 'shortcuts' ? ' active' : ''}" role="tabpanel" data-settings-pane="shortcuts">
            <div class="settings-pane-head"><h2>${esc(T('Shortcuts'))}</h2><p>${esc(T('Alt (or Cmd on macOS) plus a letter. Cmd+T and Cmd+W stay with the browser.'))}</p></div>
            <div class="settings-card"><h3 class="settings-title">${esc(T('Global'))}</h3><div class="shortcut-grid">
              <div><span>${esc(T('New chat'))}</span><kbd>Alt N</kbd></div><div><span>${esc(T('Close chat'))}</span><kbd>Alt W</kbd></div>
              <div><span>${esc(T('Choose model'))}</span><kbd>Alt K</kbd></div><div><span>${esc(T('Choose folder'))}</span><kbd>Alt O</kbd></div>
              <div><span>${esc(T('Refresh sessions'))}</span><kbd>Alt R</kbd></div><div><span>${esc(T('Settings'))}</span><kbd>Alt ,</kbd></div>
              <div><span>${esc(T('Find in chat'))}</span><kbd>${mod}F</kbd></div><div><span>${esc(T('Command palette'))}</span><kbd>${mod}K</kbd></div>
              <div><span>${esc(T('Attach files'))}</span><kbd>${esc(T('Paste · Drop'))}</kbd></div><div><span>${esc(T('Shortcut help'))}</span><kbd>?</kbd></div>
            </div></div>
            <div class="settings-card"><h3 class="settings-title">${esc(T('Dialogs & composer'))}</h3><div class="shortcut-grid">
              <div><span>${esc(T('Confirm delete'))}</span><kbd>Enter</kbd></div><div><span>${esc(T('Cancel dialog'))}</span><kbd>Esc</kbd></div>
              <div><span>${esc(T('Send'))}</span><kbd>Enter</kbd></div><div><span>${esc(T('New line'))}</span><kbd>Shift Enter</kbd></div>
              <div><span>${esc(T('Queue message'))}</span><kbd>Enter</kbd></div><div><span>${esc(T('Steer current turn'))}</span><kbd>Alt Enter</kbd></div>
              <div><span>${esc(T('Close overlay'))}</span><kbd>Esc</kbd></div>
            </div></div>
          </section>
        </div>
      </div>`;
    if (S.modal) closeModal();
    else if (UI_PROMPTS.size) cancelUiPrompts();
    closePopover();
    closeMenu();
    if (typeof closeMobileRail === 'function') closeMobileRail();
    if (typeof closeMobilePanel === 'function') closeMobilePanel();
    const wasOpen = S.settingsOpen;
    S.settingsOpen = true;
    S.settingsTab = tabName;
    if (!wasOpen) {
      S.settingsOpener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    }
    const page = $('settingsPage');
    page.innerHTML = html;
    page.classList.remove('hidden');
    settingsTab(tabName);
    $('settingsBack').onclick = closeSettings;
    document.querySelectorAll('[data-settings-tab]').forEach((b) => b.addEventListener('click', () => settingsTab(b.dataset.settingsTab)));
    if (t) {
      t.send({ type: 'settings', op: 'mcp' });
      t.send({ type: 'settings', op: 'skills' });
      t.send({ type: 'models', query: '' });
    }
    renderIntegrations();
    renderProviders();
    if ($('skillSearch')) {
      $('skillSearch').value = S.skillQuery || '';
      $('skillSearch').addEventListener('input', () => { S.skillQuery = $('skillSearch').value; renderIntegrations(); });
    }
    const copyPath = (el, getter) => el?.addEventListener('click', async () => {
      const value = getter();
      if (!value) return;
      await copyText(value);
      ghost(T('Copied'));
    });
    copyPath($('mcpPathCopy'), () => S.integrations?.mcp?.path || '');
    copyPath($('skillPathCopy'), () => S.integrations?.skills?.path || '');
    $('providersReload')?.addEventListener('click', () => { const tab = activeTab(); if (tab) tab.send({ type: 'models', query: '' }); });
    const update = () => {
      const font = $('setFont'); if (!font) return;
      p.fontScale = Number(font.value);
      p.railWidth = Number($('setRail').value);
      p.activityWidth = Number($('setAct').value);
      p.showRail = $('setShowRail').checked;
      p.showActivity = $('setShowAct').checked;
      p.outline = $('setShowOutline') ? $('setShowOutline').checked : p.outline !== false;
      if ($('setSound')) p.sound = $('setSound').checked;
      if ($('setVol')) p.soundVolume = Number($('setVol').value);
      $('setFontVal').textContent = `${Math.round(p.fontScale * 100)}%`;
      $('setRailVal').textContent = `${p.railWidth}px`;
      $('setActVal').textContent = `${p.activityWidth}px`;
      if ($('setVolVal')) $('setVolVal').textContent = `${Math.round(p.soundVolume * 100)}%`;
      applyPrefs();
      savePrefs();
      renderSettingsPreview();
    };
    $('setLanguage').onchange = (e) => {
      p.language = e.target.value;
      savePrefs();
      I18N.setLanguage(p.language, true);
      closeSettings();
      renderAll();
      renderStarters(true);
      setTimeout(() => openSettings('appearance'), 0);
    };
    $('setTheme').onchange = (e) => {
      p.theme = ['light', 'system'].includes(e.target.value) ? e.target.value : 'dark';
      applyPrefs();
      savePrefs();
      renderSettingsPreview();
    };
    ['setFont', 'setRail', 'setAct', 'setVol'].forEach((id) => $(id)?.addEventListener('input', update));
    ['setShowRail', 'setShowAct', 'setShowOutline', 'setSound'].forEach((id) => $(id)?.addEventListener('change', update));
    renderSettingsPreview();
    $('settingsModel').onclick = () => { closeSettings(); setTimeout(openModelPicker, 0); };
    const setEffort = $('setEffort');
    if (setEffort) setEffort.onchange = (e) => { if (t) t.send({ type: 'effort', level: e.target.value }); ghost(T('Effort: {0}', { 0: T(e.target.value) })); };
    const toggleLabel = { fast: 'Fast mode', slow: 'Slow mode', auto_compaction: 'Auto-compaction', auto_retry: 'Auto-retry' };
    const agentToggle = (id, key) => $(id)?.addEventListener('change', (e) => {
      if (!t) return;
      t.send({ type: 'agent_setting', key, value: e.target.checked });
      ghost(`${T(toggleLabel[key] || key)}: ${T(e.target.checked ? 'on' : 'off')}`);
    });
    agentToggle('setFast', 'fast');
    agentToggle('setSlow', 'slow');
    agentToggle('setAutoCompaction', 'auto_compaction');
    agentToggle('setAutoRetry', 'auto_retry');
    const bindMode = (id, key, label) => $(id)?.addEventListener('change', (e) => {
      if (!t) return;
      t.send({ type: 'agent_setting', key, value: e.target.value });
      ghost(`${T(label)}: ${T(e.target.value)}`);
    });
    bindMode('setSteering', 'steering_mode', 'Steering delivery');
    bindMode('setFollowUp', 'follow_up_mode', 'Follow-up delivery');
    bindMode('setInterrupt', 'interrupt_mode', 'Steering interrupts');
    document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => runOmpCommand(b.dataset.cmd)));
    $('setClearContext').onclick = () => { closeSettings(); requestClearContext(); };
    $('testSound').onclick = () => playDoneSound(true);
    $('enableNotify').onclick = async () => {
      if (!('Notification' in window)) return;
      await Notification.requestPermission().catch(() => {});
      renderNotifyState();
    };
    renderNotifyState();
    $('setReset').onclick = () => {
      p.fontScale = 1; p.railWidth = 272; p.activityWidth = 260; p.showRail = true; p.showActivity = true; p.outline = true;
      savePrefs(); applyPrefs(); openSettings('appearance');
    };
    $('settingsRefreshCommands')?.addEventListener('click', () => { t?.send({ type: 'commands' }); ghost(T('Loading command catalog from omp…')); });
    $('settingsCommandSearch')?.addEventListener('input', renderSettingsCommands);
    renderSettingsCommands();
    const active = document.querySelector('.settings-nav-item.active');
    if (active) $('settingsCrumb').textContent = active.querySelector('strong')?.textContent || '';
    $('settingsBack').focus();
  }

  function checkUpdates() {
    const t = activeTab() || S.tabs[0];
    if (t) t.send({ type: 'update_check' });
    ghost(T('Checking for updates…'));
  }

  const UPDATE_STEP = {
    prepare: 'Preparing update…',
    custom: 'Installing omp-custom…',
    web: 'Installing omp-web server…',
    web_build: 'Building omp-web from source…',
    web_download: 'Downloading prebuilt omp-web…',
    web_install: 'Installing omp-web binary…',
    engine: 'Updating the omp engine…',
    stamp: 'Saving version info…',
    deps: 'Checking optional tools…',
    tools: 'Checking desktop tools…',
    restart: 'Restarting omp-web…',
    update: 'Updating omp, omp-custom and omp-web…',
    done: 'Update complete',
  };

  // The rail owns the single entry: one label, one progress bar, one note.
  function renderUpdateEntry() {
    const btn = $('railUpdateBtn');
    if (!btn) return;
    const u = S.update;
    const p = S.updateProgress;
    const text = $('railUpdateText');
    const bar = $('railUpdateBar');
    const restartNeeded = !S.updating && !!S.updateRestart;
    // Keep the entry clickable while running: clicking it must open the live
    // progress dialog instead of a dead disabled control.
    btn.disabled = false;
    btn.classList.toggle('running', !!S.updating);
    // No pending update and nothing running: no entry at all. "Check for
    // updates" lives in the palette/settings when there is nothing to show.
    btn.classList.toggle('hidden', !S.updating && !restartNeeded && !(u && u.available));
    btn.classList.toggle('available', !!(u && u.available) || restartNeeded);
    btn.title = restartNeeded ? T('Restart to apply the update') : T('Update omp-custom, omp-web and the omp engine');
    if (S.updating) text.textContent = p ? `${p.pct}%` : T('Updating…');
    else if (restartNeeded) text.textContent = T('Restart omp-web');
    else if (u && u.available && u.latest) text.textContent = `v${u.latest}`;
    else text.textContent = T('Update');
    const active = !!(S.updating || p);
    bar.classList.toggle('hidden', !active);
    if (p) {
      $('railUpdateFill').style.width = `${p.pct}%`;
      bar.setAttribute('aria-valuenow', String(p.pct));
    }
    const note = $('railUpdateNote');
    const label = p ? T(UPDATE_STEP[p.step] || 'Updating…') : '';
    note.textContent = p ? (p.line ? `${label} · ${p.line}` : label) : '';
    note.classList.toggle('hidden', !active || !note.textContent);
  }

  function renderUpdateRunning() {
    const p = S.updateProgress || { pct: 0, step: 'prepare', line: '' };
    const pct = Math.max(0, Math.min(100, Number(p.pct) || 0));
    const label = T(UPDATE_STEP[p.step] || 'Updating…');
    const detail = String(p.line || '').trim();
    return `<div class="update-all update-running" data-updating="1">
      <div class="update-progress-head">
        <span class="update-pct" id="updatePct">${pct}%</span>
        <span class="update-step" id="updateStep">${esc(label)}</span>
      </div>
      <div class="update-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(T('Update progress'))}">
        <i id="updateFill" style="width:${pct}%"></i>
      </div>
      <p class="update-current" id="updateDetail">${esc(detail || label)}</p>
      <p class="muted">${T('You can close this dialog; the update keeps running in the background.')}</p>
    </div>`;
  }

  function refreshUpdateModalProgress() {
    if (S.modalKind !== 'update') return;
    const body = $('updateBody');
    if (body) {
      body.innerHTML = renderUpdateBody();
      if (window.I18N) I18N.localize(body);
    }
    const check = $('updateCheck');
    if (check) check.disabled = !!S.updating;
  }

  function openUpdateModal() {
    S.modalKind = 'update';
    S.update = S.update || null;
    openModal({
      title: 'Updates',
      kind: 'update',
      small: true,
      body: `<div id="updateBody">${renderUpdateBody()}</div>`,
      footer: `<button class="btn" id="updateClose">Close</button><button class="btn" id="updateCheck"${S.updating ? ' disabled' : ''}>Check again</button>`,
      onMount: () => {
        $('updateClose').onclick = closeModal;
        $('updateCheck').onclick = () => { checkUpdates(); setTimeout(renderUpdateModal, 600); };
        document.querySelectorAll('#modalRoot [data-update-run]').forEach((b) => {
          b.onclick = () => runUpdateLayer(b.dataset.updateRun);
        });
        document.querySelectorAll('#modalRoot [data-update-restart]').forEach((b) => {
          b.onclick = () => restartServer();
        });
      },
    });
  }

  function restartServer() {
    const t = activeTab() || S.tabs[0];
    if (!t) { ghost(T('Connection lost')); return; }
    if (t.send({ type: 'restart_server' }) === false) { ghost(T('Connection lost')); return; }
    ghost(T('Restarting omp-web…'));
  }

  function runUpdateLayer() {
    const t = activeTab() || S.tabs[0];
    if (!t) { ghost(T('Connection lost')); return; }
    S.updateRestart = false;
    S.updating = 'all';
    S.updateProgress = { pct: 1, step: 'prepare', line: '' };
    renderUpdateEntry();
    renderHeader();
    refreshUpdateModalProgress();
    ghost(T('Updating…'));
    if (t.send({ type: 'update_run', layer: 'all' }) === false) {
      S.updating = '';
      S.updateProgress = null;
      renderUpdateEntry();
      renderHeader();
      refreshUpdateModalProgress();
      ghost(T('Connection lost'));
    }
  }

  // One unified update: core omp + omp-custom (config/extensions/skills) +
  // omp-web binary are installed and running instances are restarted together.
  function renderUpdateBody() {
    if (S.updating) return renderUpdateRunning();
    const u = S.update;
    const current = (u && u.current) || '—';
    const latest = (u && u.latest) || '';
    const engine = (u && u.engine) || T('not installed');
    const status = !u
      ? T('Not checked yet.')
      : u.available
        ? T('A new version is available: {0}', { 0: `${current} → ${latest}` })
        : T('You are on the latest version ({0}).', { 0: current });
    const action = S.updateRestart
      ? `<p class="muted">${T('omp-web was updated, but a session was running. Restart omp-web to load the new version.')}</p>
         <button class="btn primary" type="button" data-update-restart="1">${T('Restart omp-web')}</button>`
      : `<button class="btn primary" type="button" data-update-run="all" ${S.updating ? 'disabled' : ''}>${T('Update')}</button>`;
    return `<div class="update-all">
      <div class="update-facts muted"><span>${T('omp-custom')}: ${esc(current)}${latest && u?.available ? ` → ${esc(latest)}` : ''}</span><span>${T('omp engine')}: ${esc(engine)}</span></div>
      <p class="muted">${status}</p>
      ${action}
      <p class="muted">${T('Updates the omp engine, omp-custom (config, extensions, skills) and omp-web in one run.')}</p>
    </div>`;
  }

  function renderUpdateModal() {
    if (S.modalKind === 'update') openUpdateModal();
  }

  function openShortcuts() {
    openModal({
      title: 'Keyboard shortcuts',
      small: true,
      body: `<div style="display:grid;gap:8px;font-size:calc(12px * var(--font-scale))">
        <div class="row"><span class="grow">New chat</span><kbd>Alt N</kbd></div>
        <div class="row"><span class="grow">Close chat</span><kbd>Alt W</kbd></div>
        <div class="row"><span class="grow">Choose model</span><kbd>Alt K</kbd></div>
        <div class="row"><span class="grow">Choose folder</span><kbd>Alt O</kbd></div>
        <div class="row"><span class="grow">Refresh sessions</span><kbd>Alt R</kbd></div>
        <div class="row"><span class="grow">Settings</span><kbd>Alt ,</kbd></div>
        <div class="row"><span class="grow">${T('Command palette')}</span><kbd>${navigator.platform && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'}</kbd></div>
        <div class="row"><span class="grow">Find in chat</span><kbd>${navigator.platform && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl+F'}</kbd></div>
        <div class="row"><span class="grow">Close overlay</span><kbd>Esc</kbd></div>
      </div><p class="muted" style="font-size:calc(11px * var(--font-scale));margin:12px 0 0">${T('Alt (or Cmd on macOS) plus a letter. Cmd+T and Cmd+W stay with the browser.')}</p>`,
      footer: `<button class="btn primary" id="shortcutsDone">Done</button>`,
      onMount: () => { $('shortcutsDone').onclick = closeModal; },
    });
  }

  /* ── modals ──────────────────────────────────────────────────── */

  function openModal({ title, body, footer = '', small = false, kind, onMount }) {
    // The modal root is about to be replaced; a pending engine dialog would be
    // removed along with it and omp would wait forever for its answer.
    if (UI_PROMPTS.size) cancelUiPrompts();
    const ae = document.activeElement;
    S.modalOpener = S.pendingOpener && S.pendingOpener.isConnected
      ? S.pendingOpener
      : (ae && ae !== document.body ? ae : null);
    S.pendingOpener = null;
    closePopover();
    closeMenu();
    closeChatFind(false);
    S.modal = title;
    S.modalKind = kind || title;
    $('scrim').classList.remove('hidden');
    const root = $('modalRoot');
    root.innerHTML = `<div class="modal-wrap"><div class="modal${small ? ' small' : ''}${kind === 'settings' ? ' settings' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
      <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" id="modalX" type="button" aria-label="Close">${icon('x')}</button></div>
      <div class="modal-body">${body}</div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div></div>`;
    $('modalX').onclick = closeModal;
    $('modalRoot').querySelector('.modal-wrap').addEventListener('pointerdown', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });
    if (window.I18N) I18N.localize(root);
    if (onMount) onMount();
    const rootEl = root.querySelector('.modal');
    if (rootEl && !rootEl.contains(document.activeElement)) {
      const first = kind === 'settings'
        ? rootEl.querySelector('.settings-nav-item.active')
        : rootEl.querySelector('input:not([type="hidden"]), textarea, select, button');
      (first || rootEl).focus();
    }
  }

  function closeModal() {
    if (UI_PROMPTS.size) cancelUiPrompts();
    if (S.modalKind === 'path') S.pathPending = null;
    $('modalRoot').textContent = '';
    $('scrim').classList.add('hidden');
    S.modal = null;
    S.modalKind = null;
    const opener = S.modalOpener;
    S.modalOpener = null;
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
  }

  function closeOverlays() {
    closePopover();
    closeMenu();
    closeModal();
    closeSettings();
  }


  /* ── notifications ───────────────────────────────────────────── */

  function ensureNotifyPermission() {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }

  let audioCtx = null;
  let lastChimeAt = 0;

  function ensureAudio() {
    if (audioCtx) return audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try { audioCtx = new Ctx(); } catch { return null; }
    return audioCtx;
  }

  function primeAudio() {
    const ctx = ensureAudio();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function playDoneSound(force = false) {
    const vol = Number(S.prefs.soundVolume);
    if (!force && !S.prefs.sound) return;
    if (!(vol > 0)) return;
    const nowMs = performance.now();
    if (!force && nowMs - lastChimeAt < 350) return;
    lastChimeAt = nowMs;
    const ctx = ensureAudio();
    if (!ctx) return;
    const play = () => {
      try {
        const t0 = ctx.currentTime;
        const master = ctx.createGain();
        master.gain.value = Math.max(0.05, Math.min(1, vol));
        master.connect(ctx.destination);
        const notes = [
          { f: 880.0, at: 0.00, dur: 0.16, amp: 0.55 },
          { f: 1174.66, at: 0.15, dur: 0.30, amp: 0.60 },
        ];
        for (const n of notes) {
          const osc = ctx.createOscillator();
          const env = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(n.f, t0 + n.at);
          env.gain.setValueAtTime(0.0001, t0 + n.at);
          env.gain.exponentialRampToValueAtTime(n.amp, t0 + n.at + 0.012);
          env.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
          osc.connect(env);
          env.connect(master);
          osc.start(t0 + n.at);
          osc.stop(t0 + n.at + n.dur + 0.02);
        }
      } catch {}
    };
    if (ctx.state === 'suspended') ctx.resume().then(play).catch(() => {});
    else play();
  }

  function notifyPermission() {
    return 'Notification' in window ? Notification.permission : 'unsupported';
  }

  function renderNotifyState() {
    const el = $('notifyState');
    if (!el) return;
    const p = notifyPermission();
    el.textContent = T(p === 'granted' ? 'Allowed' : p === 'denied' ? 'Blocked in browser settings' : p === 'unsupported' ? 'Not supported' : 'Not enabled');
    const b = $('enableNotify');
    if (b) {
      b.textContent = T(p === 'granted' ? 'Allowed' : 'Enable');
      b.classList.toggle('hidden', p !== 'default');
    }
  }

  // A turn that finishes while the reader is looking at it needs no sound and no
  // OS notification: they watch it arrive. Everything else (another chat on screen,
  // another tab, another app) gets a chime; the OS banner is only for the cases
  // where the page itself is not being looked at.
  function turnInView(tab) {
    return tab === activeTab() && !document.hidden && document.hasFocus();
  }

  function turnHidden() {
    return document.hidden || !document.hasFocus();
  }

  function maybeNotify(tab) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification('omp', {
        body: T('{0} — turn complete', {0: titleText(tab.title)}),
        silent: true,
        tag: `omp-${tab.id}`,
      });
    } catch {}
  }

  /* ── keyboard and input ──────────────────────────────────────── */

  window.addEventListener('pagehide', () => { clearTimeout(draftTimer); savePrefs(); });

  // Anything the reader does inside the chat counts as reading it: the open chat
  // must lose its unread mark without a trip to the rail row. Before this, an
  // unread reply left the "(1)" title and the dot up until the reader switched
  // chats and switched back.
  function markActiveRead() {
    const t = activeTab();
    if (!t || !t.unread) return;
    t.unread = false;
    renderChrome();
    updateDocTitle();
  }
  document.addEventListener('pointerdown', markActiveRead, true);
  window.addEventListener('focus', markActiveRead);
  input.addEventListener('focus', markActiveRead);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    markActiveRead();
    updateDocTitle();
  });

  input.addEventListener('input', () => {
    const t = activeTab();
    if (t) { t.draft = input.value; saveDraft(t); }
    autosize();
    paletteIndex = 0;
    drawPalette();
  });

  input.addEventListener('blur', () => setTimeout(hidePalette, 120));

  let recallAt = -1;
  let recallText = '';
  let recallTabId = null;
  input.addEventListener('input', () => {
    recallAt = -1;
    recallText = '';
    const ctx = fileContext();
    if (ctx) openFileMenu(ctx);
    else if (fileMenu.open) closeFileMenu();
  });
  input.addEventListener('keydown', (e) => {
    if (fileMenu.open) {
      const rows = fileMatches();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        fileMenu.index = (fileMenu.index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(1, rows.length);
        renderFileMenu();
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); closeFileMenu(); return; }
      if ((e.key === 'Enter' || e.key === 'Tab') && rows.length) {
        e.preventDefault();
        insertFile(rows[fileMenu.index]);
        return;
      }
    }
    const open = paletteItems.length > 0 && !$('palette').classList.contains('hidden');
    if (e.key === 'Escape' && !open && !fileMenu.open) {
      const t = activeTab();
      if (t?.goalCompose) {
        e.preventDefault();
        e.stopPropagation();
        setGoalCompose(t, false);
        return;
      }
    }
    // Shell-style history like Paseo ComposerRecall: an empty composer recalls the
    // last prompt on ArrowUp; further Up/Down walk the chat's own prompts while the
    // recalled text is still unedited and the caret sits on the matching edge line.
    if (!open && !fileMenu.open && (e.key === 'ArrowUp' || e.key === 'ArrowDown')
      && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const t = activeTab();
      if (t) {
        if (recallTabId !== t.id) { recallAt = -1; recallText = ''; recallTabId = t.id; }
        const prompts = (t.msgs || []).filter((m) => m.role === 'user' && m.text).map((m) => m.text);
        const value = input.value;
        const start = input.selectionStart ?? value.length;
        const end = input.selectionEnd ?? start;
        const showing = recallAt >= 0 && recallText !== '' && value === recallText && recallTabId === t.id;
        if (prompts.length) {
          if (e.key === 'ArrowUp') {
            let next = -1;
            if (!showing) {
              if (value === '') next = prompts.length - 1;
            } else if (start === end && !value.slice(0, start).includes('\n')) {
              next = recallAt - 1;
            }
            if (next >= 0 && next < prompts.length) {
              e.preventDefault();
              recallAt = next;
              recallText = prompts[next];
              input.value = recallText;
              autosize();
              input.setSelectionRange(recallText.length, recallText.length);
              return;
            }
          } else if (showing && start === end && !value.slice(start).includes('\n')) {
            e.preventDefault();
            if (recallAt >= prompts.length - 1) {
              recallAt = -1;
              recallText = '';
              input.value = '';
              autosize();
            } else {
              recallAt += 1;
              recallText = prompts[recallAt];
              input.value = recallText;
              autosize();
              input.setSelectionRange(recallText.length, recallText.length);
            }
            return;
          }
        }
      }
    }
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        paletteIndex = (paletteIndex + step + paletteItems.length) % paletteItems.length;
        drawPalette();
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); hidePalette(); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        const cmd = paletteItems[paletteIndex];
        if (cmd.local) choosePaletteCommand(cmd);
        else insertCommand(cmd);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        const cmd = paletteItems[paletteIndex];
        if (cmd.local) { choosePaletteCommand(cmd); return; }
        const needsArgs = !!(cmd.input && (cmd.input.hint || cmd.input.type)) || !!(cmd.subcommands && cmd.subcommands.length);
        const typed = input.value.trim();
        // A bare "/" or a command that takes arguments only completes; running
        // something the user has not seen yet would be a surprise.
        if (typed === '/' || needsArgs) { insertCommand(cmd); return; }
        insertCommand(cmd);
        sendPrompt(!!e.altKey);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendPrompt(!!e.altKey);
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (S.popover && !S.popover.contains(e.target) && !e.target.closest('#modelBtn, #effortBtn')) closePopover();
  }, true);

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdEl) closePalette();
      else openPalette();
      return;
    }
    if (S.modal && e.key === 'Tab') {
      const root = $('modalRoot').querySelector('.modal');
      if (!root) return;
      const items = [...root.querySelectorAll('input:not([type="hidden"]), textarea, select, button, [href], [tabindex]:not([tabindex="-1"])')]
        .filter((el) => !el.disabled && el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); root.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (UI_PROMPTS.size) { cancelUiPrompts(); return; }
      if (S.modal) { closeModal(); return; }
      if (S.popover) { closePopover(); return; }
      if (S.menu) { closeMenu(); return; }
      if (S.settingsOpen) { closeSettings(); return; }
      if (S.processesOpen) { closeProcessesPage(); return; }
      if (app.classList.contains('mobile-panel-open')) { closeMobilePanel(); return; }
      if (app.classList.contains('mobile-rail-open')) { closeMobileRail(); return; }
      return;
    }
    if (e.key === '?' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !e.target?.isContentEditable) {
        e.preventDefault(); openShortcuts(); return;
      }
    }
    if (!e.altKey && !e.metaKey) return;
    // Option on macOS turns e.key into a composed character (Option+N → "Dead"),
    // so match the physical key instead.
    const code = e.code || '';
    if (code === 'KeyN') { e.preventDefault(); createTab({}); }
    else if (code === 'KeyW') { if (activeTab()) { e.preventDefault(); closeTab(activeTab().id); } }
    else if (code === 'KeyK') { e.preventDefault(); openModelPicker(); }
    else if (code === 'KeyO') { e.preventDefault(); openFolderModal(); }
    else if (code === 'KeyR') { e.preventDefault(); refreshSessions(); }
    else if (code === 'Comma') { e.preventDefault(); openSettings(); }
  });

  window.addEventListener('resize', autosize);
  $('attachBtn').addEventListener('click', () => $('fileInput').click());
  $('pathBtn').addEventListener('click', openPathModal);
  $('fileInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  // Files can land anywhere on the page, not only on the composer: drop on the
  // transcript, the rail, anywhere. The overlay is the whole window's affordance.
  const dropOverlay = $('dropOverlay');
  let dragDepth = 0;
  const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth += 1;
    dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add('hidden');
    const dt = e.dataTransfer;
    const items = dt ? [...dt.items] : [];
    // A folder arrives as a 0-byte File; uploading that is junk, so drop it and
    // point at the path picker while still accepting the real files in the drop.
    let skippedFolder = false;
    const picked = [];
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.();
      if (entry && entry.isDirectory) { skippedFolder = true; continue; }
      const file = item.kind === 'file' ? item.getAsFile() : null;
      if (file) picked.push(file);
    }
    if (skippedFolder) ghost(T("Folder drop isn't supported — use Attach by path"));
    addFiles(items.length ? picked : (dt?.files || []));
  });
  // Paste of files works wherever focus is (a copied screenshot usually comes
  // from another app, so the composer is not necessarily focused).
  window.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });
  window.addEventListener('resize', () => { refreshUserFolds(); refreshGoalFolds(); });

  // Image preview: click a thumbnail anywhere to look at it full size, with
  // zoom controls and a Reveal in Finder action when the image has a local file.
  const lightbox = $('lightbox');
  const lightboxImg = $('lightboxImg');
  const LIGHTBOX_MAX = 8;
  const LIGHTBOX_MIN = 0.25;
  let lightboxZoom = 1;
  let lightboxBase = { w: 0, h: 0 };
  let lightboxReveal = null;

  function revealFromImg(img) {
    if (!img) return null;
    if (img.dataset.path) return { path: img.dataset.path, cwd: img.dataset.cwd || '' };
    const src = img.getAttribute('src') || img.src || '';
    try {
      const u = new URL(src, location.origin);
      if (u.pathname === '/local-image') {
        return { path: u.searchParams.get('path') || '', cwd: u.searchParams.get('cwd') || '' };
      }
      if (u.pathname.startsWith('/tool-image/')) {
        return { path: `~/.cache/omp-web/tool-images/${u.pathname.split('/').pop()}`, cwd: '' };
      }
    } catch {}
    return null;
  }
  function applyLightboxZoom() {
    const label = $('lightboxZoomReset');
    if (label) label.textContent = `${Math.round(lightboxZoom * 100)}%`;
    if (!lightboxBase.w) return;
    lightboxImg.style.maxWidth = 'none';
    lightboxImg.style.maxHeight = 'none';
    lightboxImg.style.width = `${Math.round(lightboxBase.w * lightboxZoom)}px`;
    lightboxImg.style.height = `${Math.round(lightboxBase.h * lightboxZoom)}px`;
  }
  function fitLightbox() {
    const nw = lightboxImg.naturalWidth || 0;
    const nh = lightboxImg.naturalHeight || 0;
    if (!nw || !nh) return;
    const maxW = Math.max(120, innerWidth * 0.92);
    const maxH = Math.max(120, innerHeight * 0.80 - 52);
    const fit = Math.min(1, maxW / nw, maxH / nh);
    lightboxBase = { w: nw * fit, h: nh * fit };
    applyLightboxZoom();
  }
  function setLightboxZoom(z) {
    lightboxZoom = Math.min(LIGHTBOX_MAX, Math.max(LIGHTBOX_MIN, z));
    applyLightboxZoom();
  }
  function openLightbox(src, alt, reveal) {
    if (!src) return;
    lightboxZoom = 1;
    lightboxBase = { w: 0, h: 0 };
    lightboxReveal = reveal || null;
    lightboxImg.style.width = '';
    lightboxImg.style.height = '';
    lightboxImg.style.maxWidth = '';
    lightboxImg.style.maxHeight = '';
    lightboxImg.src = src;
    lightboxImg.alt = alt || '';
    const revealBtn = $('lightboxReveal');
    if (revealBtn) revealBtn.classList.toggle('hidden', !(lightboxReveal && lightboxReveal.path));
    if ($('lightboxZoomReset')) $('lightboxZoomReset').textContent = '100%';
    lightbox.classList.remove('hidden');
    if (lightboxImg.complete && lightboxImg.naturalWidth) fitLightbox();
  }
  lightboxImg.addEventListener('load', fitLightbox);
  function closeLightbox() {
    lightbox.classList.add('hidden');
    lightboxImg.removeAttribute('src');
    lightboxImg.style.width = '';
    lightboxImg.style.height = '';
    lightboxReveal = null;
  }
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && img.closest?.('.md') && !img.alt) img.classList.add('img-broken');
  }, true);
  document.addEventListener('click', (e) => {
    const img = e.target.closest?.('.attachment.image img, .bubble-attachment.image img, .md img, .file-image, .tool-images img');
    if (!img) return;
    e.preventDefault();
    openLightbox(img.currentSrc || img.src, img.alt, revealFromImg(img));
  });
  $('lightboxClose').addEventListener('click', closeLightbox);
  $('lightboxZoomIn').addEventListener('click', () => setLightboxZoom(lightboxZoom * 1.25));
  $('lightboxZoomOut').addEventListener('click', () => setLightboxZoom(lightboxZoom / 1.25));
  $('lightboxZoomReset').addEventListener('click', () => setLightboxZoom(1));
  $('lightboxReveal').addEventListener('click', () => {
    const t = activeTab();
    if (!t || !lightboxReveal || !lightboxReveal.path) return;
    t.send({ type: 'panel', op: 'reveal', path: lightboxReveal.path, cwd: lightboxReveal.cwd || t.cwd || '' });
  });
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) closeLightbox(); });
  document.addEventListener('keydown', (e) => {
    if (lightbox.classList.contains('hidden')) return;
    if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); setLightboxZoom(lightboxZoom * 1.25); }
    else if (e.key === '-') { e.preventDefault(); setLightboxZoom(lightboxZoom / 1.25); }
  }, true);

  function updatePending() {
    const t = activeTab();
    if (!t) return;

    if (t.busy) {
      if (!streamEl || !streamEl.isConnected) return;
      if (!t.turnStart) t.turnStart = Date.now();
      // The newest card of the running turn carries the live clock and step; every
      // older card stays folded so the transcript reads Work -> text -> Work -> text.
      const box = activityBox(t);
      const head = box.querySelector('.ta-head');
      const node = head.querySelector('.turn-status') || head.appendChild(statusNode());
      // Only the newest card may look live. A card the reader opened keeps its body
      // expanded, but its status must settle so two clocks never run at once.
      for (const other of t._turnBoxes) {
        if (other === box || !other.isConnected) continue;
        foldBox(other, t._pinned.has(other));
      }
      // Never reopen a card the reader collapsed; only the live-follow default opens
      // it. A card with no rows yet stays folded: there is nothing to unfold until
      // the first thinking/tool row lands, and an open empty box looks broken.
      if (!t._pinned.has(box) && !t._closedByUser.has(box) && box._wantOpen !== false) {
        // A pending fold would close this again mid-flight; the live card wins.
        clearTimeout(box._openTimer);
        box._openTimer = 0;
        box.open = true;
        // Keep the intent mirror honest: the header toggles against it, so a card
        // opened here must read as open to the next click.
        box._wantOpen = true;
        // Opening is a no-op while it is already open, but a card reopened after a
        // fold left its scroll at the top; keep the newest row in view.
        stickCard(box.querySelector('.ta-body'));
      }

      node.classList.add('live');
      node.classList.remove('done');
      // Partial tool output fires many times a second; only write text that changed,
      // so the header does not flicker between identical strings.
      const timeText = T('Working for {0}', { 0: Format.duration(Date.now() - t.turnStart) });
      const timeEl = node.querySelector('.ts-time');
      if (timeEl.textContent !== timeText) timeEl.textContent = timeText;
      const step = t.turnStep || T('Thinking…');
      const stepText = t.turnPreview ? `${step} · ${t.turnPreview}` : step;
      const stepEl = node.querySelector('.ts-step');
      if (stepEl.textContent !== stepText) stepEl.textContent = stepText;
      // Glyph in the header tells at a glance what the turn is doing now.
      const liveRow = box.querySelector('.ta-body').lastElementChild;
      const glyphKind = !liveRow || liveRow.classList.contains('thinking')
        ? 'brain'
        : (liveRow.querySelector('.tool-glyph')?.dataset.kind || toolGlyph(t.curTool || ''));
      const markEl = node.querySelector('.ts-mark');
      if (markEl && markEl.dataset.kind !== glyphKind) {
        markEl.dataset.kind = glyphKind;
        markEl.innerHTML = icon(glyphKind);
      }
      if (t.stick) t.follow(false);
      return;
    }

    t._pinTurn = false;
    const spacer = document.getElementById('turnSpacer');
    if (spacer) spacer.remove();
    // Turn over: every card folds, including the one that was live.
    foldTurn(t);
    t._activityBox = null;
    t._lastActivityEl = null;
    t.turnStart = 0;
    t.turnStep = '';
    t.turnPreview = '';
    if (t.stick) t.follow(false);
  }

  function scheduleStickScroll(el, allowed, after) {
    if (!el || el._stickRaf || !allowed()) return;
    const tick = () => {
      el._stickRaf = 0;
      if (!el.isConnected || !allowed()) return;
      const target = el.scrollHeight - el.clientHeight;
      const diff = target - el.scrollTop;
      if (diff > 1) {
        // Ease toward the newest content instead of snapping; 35% per frame
        // keeps up with streaming while still looking continuous.
        const move = Math.max(6, diff * 0.35);
        el.scrollTop = Math.min(target, el.scrollTop + move);
        el._lastAutoTop = el.scrollTop;
      }
      if (after) after();
      if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
        el._stickRaf = requestAnimationFrame(tick);
      }
    };
    el._stickRaf = requestAnimationFrame(tick);
  }

  function animateHeight(el, from, to) {
    if (!el || !el.isConnected || from === to || from < 1) return;
    clearTimeout(el._heightTimer);
    el.style.transition = 'none';
    el.style.height = `${from}px`;
    void el.offsetHeight;
    el.style.transition = 'height .18s ease';
    el.style.height = `${to}px`;
    el._heightTimer = setTimeout(() => {
      if (!el.isConnected) return;
      el.style.height = '';
      el.style.transition = '';
    }, 200);
  }

  function updateJump() {
    const t = activeTab();
    if (!t) { $('jump').classList.add('hidden'); return; }
    const near = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 90;
    $('jump').classList.toggle('hidden', t.stick || near);
  }

  function userScrollActive(t) {
    const now = performance.now();
    return !!t._userDragging
      || now - (t._userScrollAt || 0) < 250
      || now < (t._touchMomentumUntil || 0);
  }

  // A wheel over a scrollable card body belongs to that card until the body
  // reaches its edge; only then may the transcript change its follow intent.
  function nestedScroller(target) {
    for (let el = target; el && el !== transcript; el = el.parentElement) {
      if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight + 1) continue;
      const mode = getComputedStyle(el).overflowY;
      if (mode === 'auto' || mode === 'scroll') return el;
    }
    return null;
  }

  transcript.addEventListener('scroll', () => {
    const t = activeTab();
    if (!t) return;
    scheduleOutlineActive();
    if (performance.now() < (t._scrollGuardUntil || 0)) {
      t.programmaticScroll = false;
      t.scrollTop = transcript.scrollTop;
      return;
    }
    if (t.programmaticScroll) {
      t.programmaticScroll = false;
      t.scrollTop = transcript.scrollTop;
      return;
    }
    // Layout/clamping/follow scrolls happen without user input. Only let a
    // real gesture (wheel, touch, scrollbar drag, keys) change follow intent.
    if (!userScrollActive(t)) {
      t.scrollTop = transcript.scrollTop;
      return;
    }
    const near = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 90;
    const prev = t.scrollTop || 0;
    if (transcript.scrollTop !== prev) releasePin(t);
    if (transcript.scrollTop < prev - 1) t.stick = false;
    else if (near) t.stick = true;
    // Back at the bottom of the transcript: the live card resumes following too.
    if (near) {
      const body = t._activityBox?.querySelector('.ta-body');
      if (body && !body._follow) { body._follow = true; stickCard(body); }
    }
    t.scrollTop = transcript.scrollTop;
    updateJump();
  }, { passive: true });

  transcript.addEventListener('wheel', (e) => {
    const t = activeTab();
    if (!t) return;
    const inner = nestedScroller(e.target);
    if (inner) {
      const maxInner = inner.scrollHeight - inner.clientHeight;
      const gapInner = maxInner - inner.scrollTop;
      // A live activity card keeps growing while it follows its newest row: a
      // row appended between paint frames puts it ~50px from the bottom without
      // the reader ever scrolling it. Treat that as the bottom so wheel-down
      // advances the transcript instead of forever feeding the card.
      const atInnerBottom = gapInner <= (inner.classList.contains('ta-body') && inner._follow !== false ? 120 : 1);
      if (e.deltaY > 0 ? !atInnerBottom : e.deltaY < 0 && inner.scrollTop > 1) return;
    }
    const dy = e.deltaMode === 1 ? e.deltaY * 16
      : e.deltaMode === 2 ? e.deltaY * transcript.clientHeight : e.deltaY;
    t._userInteracted = true;
    t._userScrollAt = performance.now();
    releasePin(t);
    t.programmaticScroll = false;
    if (inner && dy > 0) {
      // At the card's bottom while rows keep streaming in, a positive delta
      // grows the card instead of advancing the transcript. Drive the transcript
      // here so the reader can scroll to the newest answer without the Latest pill.
      e.preventDefault();
      const max = transcript.scrollHeight - transcript.clientHeight;
      transcript.scrollTop = Math.min(max, transcript.scrollTop + dy);
    }
    const near = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 90;
    if (dy > 0) {
      // Scrolling down must never turn follow off while a streaming turn is
      // growing: that is what forced repeated Latest clicks.
      if (t.stick || near) t.stick = true;
    } else if (dy < 0) {
      t.stick = false;
    }
    updateJump();
  }, { passive: false });

  transcript.addEventListener('pointerdown', (e) => {
    const t = activeTab();
    if (!t) return;
    if (e.pointerType && e.pointerType !== 'mouse') return;
    t._userInteracted = true;
    const rect = transcript.getBoundingClientRect();
    if (e.target === transcript && e.clientX >= rect.right - 24) {
      t._userDragging = true;
      t._userScrollAt = performance.now();
      releasePin(t);
      t.stick = false;
    }
  }, { passive: true });

  transcript.addEventListener('touchstart', (e) => {
    const t = activeTab();
    if (!t) return;
    t._userInteracted = true;
    t._touchMomentumUntil = 0;
    t._userScrollAt = performance.now();
    // Touching inside a scrollable card body is scrolling that card first; if the
    // gesture chains to the transcript, the scroll listener updates follow intent.
    if (nestedScroller(e.target)) return;
    releasePin(t);
    t.programmaticScroll = false;
    // Do not drop follow on touch-down: a swipe toward the bottom should keep
    // following; an upward scroll event flips stick=false by direction.
  }, { passive: true });

  transcript.addEventListener('touchmove', () => {
    const t = activeTab();
    if (t) {
      t._userScrollAt = performance.now();
      // Keep inertial scroll events counted after the finger lifts so reaching
      // the bottom on momentum re-enables follow.
      t._touchMomentumUntil = performance.now() + 1200;
    }
  }, { passive: true });

  window.addEventListener('pointerup', () => {
    const t = activeTab();
    if (t) t._userDragging = false;
  }, { passive: true });

  transcript.addEventListener('keydown', (e) => {
    const t = activeTab();
    if (!t) return;
    t._userScrollAt = performance.now();
    if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'Home') {
      releasePin(t);
      t.stick = false;
    }
    if (e.key === 'End') { t._pinTurn = false; t.stick = true; t.follow(true); }
    updateJump();
  });

  $('jump').addEventListener('click', () => {
    const t = activeTab();
    if (t) { t.stick = true; t.follow(true); updateJump(); }
  });

  // ── conversation outline: thin turn ticks with prompt + reply previews ──
  // Paseo-style chat outline: a rail on the chat pane's left edge, one tick per
  // user turn (capped at 24 ticks above 24 turns, where hovering opens a
  // virtualized outline list). Hover previews include the prompt and a short
  // assistant reply excerpt; clicking jumps to that prompt.
  const OUTLINE_MIN_WIDTH = 700;
  const OUTLINE_MAX_TICKS = 24;
  const OUTLINE_ADJUST_DELAY = 150;
  const OUTLINE_CLOSE_GRACE = 160;
  const OUTLINE_MAG_RADIUS = 3;
  const OUTLINE_ROW_HEIGHT = 44;
  const OUTLINE_ROW_PAD = 8;
  const OUTLINE_LIST_HEIGHT = 7 * OUTLINE_ROW_HEIGHT + OUTLINE_ROW_PAD * 2;
  const outlineRoot = $('chatOutlineRoot');
  const outlineRail = $('chatOutline');
  const outlinePreview = $('outlinePreview');
  const outlineList = $('outlineList');
  const outlineListScroll = $('outlineListScroll');
  const outlineListSpacer = $('outlineListSpacer');
  const outlineListWindow = $('outlineListWindow');
  const outlineState = {
    tabId: null,
    turns: [],
    sig: '',
    long: false,
    wide: false,
    activeSeq: null,
    activeTick: null,
    hoverIndex: null,
    focusIndex: null,
    pendingHover: null,
    hoverTimer: 0,
    hoverArmed: false,
    pointerInsideRail: false,
    pointerInsideList: false,
    pointerType: 'mouse',
    listOpen: false,
    listFollowing: true,
    listRange: null,
    listHeight: OUTLINE_LIST_HEIGHT,
    touchPinned: false,
    hoverSuppressed: false,
    hoverSuppressX: 0,
    hoverSuppressY: 0,
    lastPointerX: 0,
    lastPointerY: 0,
    closeTimer: 0,
    liveTimer: 0,
    listRaf: 0,
    activeRaf: 0,
    previewSeq: null,
  };

  function outlineReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function outlineCollapse(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function outlineClamp(text, max) {
    const s = outlineCollapse(text);
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function outlineCleanReply(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/[*_~`>#|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function outlinePromptText(m) {
    const raw = outlineCollapse(m && m.text);
    if (raw && raw !== '[image]') return raw;
    const n = Array.isArray(m && m.attachments) ? m.attachments.length : 0;
    if (n) return `${T('Attachment')}${n > 1 ? ` ×${n}` : ''}`;
    return raw || '—';
  }

  function outlineReplyRange(t, start, end) {
    let reply = '';
    let notice = '';
    for (let i = start; i < end; i += 1) {
      const m = t.msgs[i];
      if (!m) continue;
      if (m.role === 'assistant' && m.text && String(m.text).trim()) {
        const clean = outlineCleanReply(m.text);
        if (clean) reply = clean;
      } else if (m.role === 'notice' && !reply && m.text) {
        const clean = outlineCleanReply(m.text);
        if (clean) notice = clean;
      }
    }
    if (reply) return { text: outlineClamp(reply, 160), empty: false };
    if (notice) return { text: outlineClamp(notice, 160), empty: false };
    return { text: '', empty: true };
  }

  function outlineRefreshTurnReply(t, turn) {
    if (!t || !turn) return turn;
    const turns = outlineState.turns;
    const index = turns.indexOf(turn);
    const end = index >= 0 && index + 1 < turns.length ? turns[index + 1].msgIndex : t.msgs.length;
    const found = outlineReplyRange(t, turn.msgIndex + 1, end);
    if (found.text) {
      turn.reply = found.text;
      turn.replyEmpty = false;
    } else if (t.busy && index === turns.length - 1) {
      turn.reply = T('Replying…');
      turn.replyEmpty = true;
    } else {
      turn.reply = T('No reply yet');
      turn.replyEmpty = true;
    }
    return turn;
  }

  function outlineCollectTurns(t) {
    const turns = [];
    let cur = null;
    for (let i = 0; i < t.msgs.length; i += 1) {
      const m = t.msgs[i];
      if (m.role === 'user') {
        const prompt = outlinePromptText(m);
        cur = {
          seq: turns.length + 1,
          msgIndex: i,
          msg: m,
          prompt,
          preview: outlineClamp(prompt, 120),
          reply: '',
          replyEmpty: true,
        };
        turns.push(cur);
      } else if (cur && m.role === 'assistant' && m.text && String(m.text).trim()) {
        const clean = outlineCleanReply(m.text);
        if (clean) {
          cur.reply = outlineClamp(clean, 160);
          cur.replyEmpty = false;
        }
      } else if (cur && cur.replyEmpty && m.role === 'notice' && m.text) {
        const clean = outlineCleanReply(m.text);
        if (clean) {
          cur.reply = outlineClamp(clean, 160);
          cur.replyEmpty = false;
        }
      }
    }
    for (let i = 0; i < turns.length; i += 1) {
      if (turns[i].reply) continue;
      turns[i].reply = t.busy && i === turns.length - 1 ? T('Replying…') : T('No reply yet');
      turns[i].replyEmpty = true;
    }
    return turns;
  }

  function outlineTurnAria(turn, total) {
    const detail = turn.reply && !turn.replyEmpty ? `${turn.preview} — ${turn.reply}` : turn.preview;
    return T('Turn {0} of {1}: {2}', { 0: turn.seq, 1: total, 2: detail });
  }

  function outlineTickRange(tickIndex, count) {
    if (count <= 0) return { tickIndex: 0, start: 0, end: 0 };
    const k = Math.max(0, Math.min(OUTLINE_MAX_TICKS - 1, tickIndex));
    return {
      tickIndex: k,
      start: Math.floor((k * count) / OUTLINE_MAX_TICKS),
      end: Math.floor(((k + 1) * count) / OUTLINE_MAX_TICKS),
    };
  }

  function outlineActiveTick(turnIndex, count, long) {
    if (count <= 0 || turnIndex == null || turnIndex < 0 || turnIndex >= count) return null;
    if (!long) return turnIndex;
    return Math.max(0, Math.min(OUTLINE_MAX_TICKS - 1, Math.floor(((turnIndex + 1) * OUTLINE_MAX_TICKS - 1) / count)));
  }

  function outlineRepresentative(tickIndex, count) {
    if (count <= 0) return null;
    const k = Math.max(0, Math.min(OUTLINE_MAX_TICKS - 1, tickIndex));
    if (k === 0) return 0;
    if (k === OUTLINE_MAX_TICKS - 1) return count - 1;
    const range = outlineTickRange(k, count);
    if (range.end <= range.start) return Math.min(count - 1, range.start);
    return Math.floor((range.start + range.end - 1) / 2);
  }

  function outlineAttentionTick() {
    return outlineState.hoverIndex != null ? outlineState.hoverIndex : outlineState.focusIndex;
  }

  function outlineTurnBySeq(seq) {
    return outlineState.turns.find((turn) => turn.seq === seq) || null;
  }

  function outlineWrapWidth() {
    return transcriptWrap ? transcriptWrap.getBoundingClientRect().width : 0;
  }

  function outlineHidePreview() {
    if (!outlinePreview) return;
    outlinePreview.classList.add('hidden');
    outlineState.previewSeq = null;
  }

  function outlinePreviewParts() {
    let prompt = outlinePreview.querySelector('.outline-preview-prompt');
    let reply = outlinePreview.querySelector('.outline-preview-reply');
    if (!prompt || !reply) {
      outlinePreview.textContent = '';
      prompt = document.createElement('div');
      prompt.className = 'outline-preview-prompt';
      reply = document.createElement('div');
      reply.className = 'outline-preview-reply';
      outlinePreview.append(prompt, reply);
    }
    return { prompt, reply };
  }

  function positionOutlinePreview() {
    if (!outlinePreview || outlinePreview.classList.contains('hidden')) return;
    const turn = outlineTurnBySeq(outlineState.previewSeq);
    if (!turn) return;
    const btn = outlineRail.children[turn.seq - 1];
    if (!btn) return;
    const wrapRect = transcriptWrap.getBoundingClientRect();
    const tickRect = btn.getBoundingClientRect();
    const height = outlinePreview.offsetHeight || 60;
    const top = Math.max(
      wrapRect.top + 8,
      Math.min(wrapRect.bottom - height - 8, tickRect.top + tickRect.height / 2 - height / 2),
    );
    outlinePreview.style.top = `${Math.round(top - wrapRect.top)}px`;
  }

  function showOutlinePreview(turn) {
    if (!outlinePreview || !turn) { outlineHidePreview(); return; }
    const t = activeTab();
    if (t) outlineRefreshTurnReply(t, turn);
    const { prompt, reply } = outlinePreviewParts();
    prompt.textContent = turn.preview;
    reply.textContent = turn.reply;
    reply.classList.toggle('is-empty', turn.replyEmpty === true);
    outlinePreview.classList.remove('hidden');
    outlineState.previewSeq = turn.seq;
    positionOutlinePreview();
    startOutlineLive();
  }

  function drawOutlineTicks(attentionTick) {
    if (!outlineRail) return;
    const reduce = outlineReducedMotion();
    for (const btn of outlineRail.children) {
      const index = Number(btn.dataset.outlineTick);
      const active = outlineState.activeTick === index;
      const attention = attentionTick === index;
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-attention', attention);
      if (active) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
      const pill = btn.querySelector('.outline-pill');
      if (!pill) continue;
      const resting = active ? 18 : 10;
      let mag = 0;
      if (attentionTick != null && !reduce) {
        const distance = Math.abs(index - attentionTick);
        if (distance < OUTLINE_MAG_RADIUS) {
          mag = (1 + Math.cos((Math.PI * distance) / OUTLINE_MAG_RADIUS)) / 2;
        }
      }
      pill.style.width = `${(resting + mag * (26 - resting)).toFixed(2)}px`;
      pill.style.height = `${(2 + mag * 2).toFixed(2)}px`;
    }
  }

  function paintOutlineAttention() {
    const attention = outlineAttentionTick();
    drawOutlineTicks(attention);
    if (!outlineState.long) {
      if (attention == null) outlineHidePreview();
      else {
        const turn = outlineState.turns[attention];
        if (turn) showOutlinePreview(turn);
      }
    } else {
      outlineHidePreview();
      if (outlineList) outlineList.classList.toggle('hidden', !outlineState.listOpen);
    }
  }

  function positionOutlineList() {
    if (!outlineList) return;
    const wrapRect = transcriptWrap.getBoundingClientRect();
    const height = Math.max(
      OUTLINE_ROW_HEIGHT + OUTLINE_ROW_PAD * 2,
      Math.min(OUTLINE_LIST_HEIGHT, wrapRect.height - 16),
    );
    outlineList.style.height = `${height}px`;
    const top = Math.max(8, Math.min(wrapRect.height - height - 8, Math.round(wrapRect.height / 2 - height / 2)));
    outlineList.style.top = `${top}px`;
    outlineState.listHeight = height;
  }

  function outlineComputeListScrollTop(center, count, listHeight) {
    const rowHeight = OUTLINE_ROW_HEIGHT;
    const pad = OUTLINE_ROW_PAD;
    const visibleRows = 7;
    const fullHeight = visibleRows * rowHeight + pad * 2;
    const contentHeight = count * rowHeight + pad * 2;
    const maxScroll = Math.max(0, contentHeight - listHeight);
    let raw;
    if (listHeight >= fullHeight) {
      raw = Math.round(center - (visibleRows - 1) / 2) * rowHeight;
    } else {
      raw = Math.round(pad + (center + 0.5) * rowHeight - listHeight / 2);
    }
    return Math.max(0, Math.min(maxScroll, raw));
  }

  function scrollOutlineListToTick(tickIndex, smooth) {
    if (!outlineState.listOpen || !outlineListScroll) return;
    const count = outlineState.turns.length;
    if (!count) return;
    const range = outlineTickRange(tickIndex, count);
    const center = range.end <= range.start ? range.start : (range.start + range.end - 1) / 2;
    outlineState.listRange = range;
    const target = outlineComputeListScrollTop(center, count, outlineState.listHeight);
    if (Math.abs(outlineListScroll.scrollTop - target) < 1) {
      scheduleOutlineListRows();
      return;
    }
    if (smooth && !outlineReducedMotion() && typeof outlineListScroll.scrollTo === 'function') {
      outlineListScroll.scrollTo({ top: target, behavior: 'smooth' });
    } else {
      outlineListScroll.scrollTop = target;
    }
    scheduleOutlineListRows();
  }

  function renderOutlineListRows() {
    if (!outlineState.listOpen || !outlineListWindow || !outlineListScroll) return;
    const t = activeTab();
    if (!t || outlineState.tabId !== t.id) return;
    const turns = outlineState.turns;
    if (!turns.length) { outlineListWindow.textContent = ''; return; }
    const rowHeight = OUTLINE_ROW_HEIGHT;
    const pad = OUTLINE_ROW_PAD;
    outlineListSpacer.style.height = `${turns.length * rowHeight}px`;
    const viewport = outlineListScroll.clientHeight || outlineState.listHeight;
    const contentTop = Math.max(0, outlineListScroll.scrollTop - pad);
    const first = Math.floor(contentTop / rowHeight);
    const visible = Math.ceil(viewport / rowHeight) + 1;
    const start = Math.max(0, first - 4);
    const end = Math.min(turns.length, first + visible + 4);
    outlineListWindow.style.top = `${start * rowHeight}px`;
    outlineListWindow.textContent = '';
    for (let i = start; i < end; i += 1) {
      const turn = outlineRefreshTurnReply(t, turns[i]);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'outline-list-row';
      btn.dataset.outlineSeq = String(turn.seq);
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-label', outlineTurnAria(turn, turns.length));
      const active = turn.seq === outlineState.activeSeq;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (outlineState.listFollowing && outlineState.listRange
        && i >= outlineState.listRange.start && i < outlineState.listRange.end) {
        btn.classList.add('in-range');
      }
      btn.innerHTML = '<span class="outline-list-marker"></span><span class="outline-list-copy"><span class="outline-list-prompt"></span><span class="outline-list-reply"></span></span><span class="outline-list-index"></span>';
      btn.querySelector('.outline-list-prompt').textContent = turn.preview;
      const reply = btn.querySelector('.outline-list-reply');
      reply.textContent = turn.reply;
      reply.classList.toggle('is-empty', turn.replyEmpty === true);
      btn.querySelector('.outline-list-index').textContent = String(i + 1);
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        jumpToOutlineTurn(turn.seq);
        closeOutlineOverlays(true);
      });
      outlineListWindow.appendChild(btn);
    }
  }

  function scheduleOutlineListRows() {
    if (outlineState.listRaf) return;
    outlineState.listRaf = requestAnimationFrame(() => {
      outlineState.listRaf = 0;
      renderOutlineListRows();
    });
  }

  function openOutlineList(tickIndex) {
    const count = outlineState.turns.length;
    if (!count || !outlineList) return;
    clearOutlineCloseTimer();
    outlineState.listOpen = true;
    outlineState.listFollowing = true;
    outlineState.listRange = outlineTickRange(tickIndex, count);
    outlineHidePreview();
    outlineList.classList.remove('hidden');
    positionOutlineList();
    outlineListSpacer.style.height = `${count * OUTLINE_ROW_HEIGHT}px`;
    renderOutlineListRows();
    scrollOutlineListToTick(tickIndex, false);
    renderOutlineListRows();
    startOutlineLive();
    drawOutlineTicks(outlineAttentionTick());
  }

  function startOutlineLive() {
    if (outlineState.liveTimer) return;
    outlineState.liveTimer = setInterval(refreshOutlineLive, 400);
  }

  function stopOutlineLive() {
    if (!outlineState.liveTimer) return;
    clearInterval(outlineState.liveTimer);
    outlineState.liveTimer = 0;
  }

  function refreshOutlineLive() {
    const t = activeTab();
    if (!t || outlineState.tabId !== t.id
      || (!outlineState.listOpen && outlinePreview.classList.contains('hidden'))) {
      stopOutlineLive();
      return;
    }
    if (!outlinePreview.classList.contains('hidden')) {
      const turn = outlineTurnBySeq(outlineState.previewSeq);
      if (turn) {
        outlineRefreshTurnReply(t, turn);
        const parts = outlinePreviewParts();
        if (parts.prompt.textContent !== turn.preview) parts.prompt.textContent = turn.preview;
        if (parts.reply.textContent !== turn.reply) parts.reply.textContent = turn.reply;
        parts.reply.classList.toggle('is-empty', turn.replyEmpty === true);
        positionOutlinePreview();
      }
    }
    if (outlineState.listOpen) {
      for (const row of outlineListWindow.children) {
        const turn = outlineTurnBySeq(Number(row.dataset.outlineSeq));
        if (!turn) continue;
        outlineRefreshTurnReply(t, turn);
        const reply = row.querySelector('.outline-list-reply');
        if (reply && reply.textContent !== turn.reply) {
          reply.textContent = turn.reply;
          reply.classList.toggle('is-empty', turn.replyEmpty === true);
        }
        const label = outlineTurnAria(turn, outlineState.turns.length);
        if (row.getAttribute('aria-label') !== label) row.setAttribute('aria-label', label);
      }
    }
  }

  function activateOutlineTick(index, source) {
    if (source === 'hover') outlineState.hoverIndex = index;
    else outlineState.focusIndex = index;
    const attention = outlineAttentionTick();
    if (outlineState.long) {
      if (!outlineState.listOpen) {
        openOutlineList(attention);
      } else {
        clearOutlineCloseTimer();
        outlineState.listFollowing = true;
        outlineState.listRange = outlineTickRange(attention, outlineState.turns.length);
        outlineList.classList.remove('hidden');
        drawOutlineTicks(attention);
        scrollOutlineListToTick(attention, true);
        renderOutlineListRows();
        startOutlineLive();
      }
      outlineHidePreview();
    } else {
      const turn = outlineState.turns[attention];
      if (turn) showOutlinePreview(turn);
      drawOutlineTicks(attention);
    }
  }

  function clearOutlineCloseTimer() {
    if (outlineState.closeTimer) {
      clearTimeout(outlineState.closeTimer);
      outlineState.closeTimer = 0;
    }
  }

  function scheduleOutlineClose() {
    if (outlineState.closeTimer || outlineState.touchPinned) return;
    outlineState.closeTimer = setTimeout(() => {
      outlineState.closeTimer = 0;
      if (outlineState.pointerInsideRail || outlineState.pointerInsideList) return;
      if (outlineRoot.contains(document.activeElement)) return;
      closeOutlineOverlays(true);
    }, OUTLINE_CLOSE_GRACE);
  }

  function closeOutlineOverlays(resetFocus = false) {
    clearOutlineCloseTimer();
    if (outlineState.hoverTimer) { clearTimeout(outlineState.hoverTimer); outlineState.hoverTimer = 0; }
    if (outlineState.activeRaf) { cancelAnimationFrame(outlineState.activeRaf); outlineState.activeRaf = 0; }
    if (outlineState.listRaf) { cancelAnimationFrame(outlineState.listRaf); outlineState.listRaf = 0; }
    outlineState.pendingHover = null;
    outlineState.hoverArmed = false;
    outlineState.hoverIndex = null;
    outlineState.focusIndex = null;
    outlineState.pointerInsideRail = false;
    outlineState.pointerInsideList = false;
    outlineState.listOpen = false;
    outlineState.listFollowing = true;
    outlineState.listRange = null;
    outlineState.touchPinned = false;
    outlineHidePreview();
    if (outlineList) outlineList.classList.add('hidden');
    if (outlineListWindow) outlineListWindow.textContent = '';
    if (outlineListScroll) outlineListScroll.scrollTop = 0;
    stopOutlineLive();
    drawOutlineTicks(null);
    if (resetFocus && outlineRoot.contains(document.activeElement)) {
      try { transcript.focus({ preventScroll: true }); } catch {}
    }
  }

  function onOutlineTickPointerEnter(index, event) {
    if (event.pointerType === 'touch') return;
    if (outlineState.hoverSuppressed) {
      if (Math.abs(event.clientX - outlineState.hoverSuppressX) <= 2
        && Math.abs(event.clientY - outlineState.hoverSuppressY) <= 2) return;
      outlineState.hoverSuppressed = false;
    }
    outlineState.pointerType = event.pointerType || 'mouse';
    outlineState.pointerInsideRail = true;
    if (outlineState.long && outlineState.listOpen) {
      clearOutlineCloseTimer();
      outlineState.hoverIndex = index;
      outlineState.hoverArmed = true;
      outlineState.listFollowing = true;
      outlineState.listRange = outlineTickRange(index, outlineState.turns.length);
      listScrollerCancelSmooth();
      scrollOutlineListToTick(index, true);
      renderOutlineListRows();
      startOutlineLive();
      drawOutlineTicks(outlineAttentionTick());
      return;
    }
    if (outlineState.hoverArmed && outlineState.hoverIndex != null) {
      activateOutlineTick(index, 'hover');
      return;
    }
    outlineState.pendingHover = index;
    if (outlineState.hoverTimer) return;
    outlineState.hoverTimer = setTimeout(() => {
      outlineState.hoverTimer = 0;
      const pending = outlineState.pendingHover;
      outlineState.pendingHover = null;
      if (pending == null || !outlineState.pointerInsideRail) return;
      outlineState.hoverArmed = true;
      activateOutlineTick(pending, 'hover');
    }, OUTLINE_ADJUST_DELAY);
  }

  function listScrollerCancelSmooth() {
    if (!outlineListScroll || typeof outlineListScroll.scrollTo !== 'function') return;
    outlineListScroll.scrollTo({ top: outlineListScroll.scrollTop, behavior: 'auto' });
  }

  function onOutlineRailLeave() {
    outlineState.pointerInsideRail = false;
    if (outlineState.hoverTimer) { clearTimeout(outlineState.hoverTimer); outlineState.hoverTimer = 0; }
    outlineState.pendingHover = null;
    outlineState.hoverArmed = false;
    outlineState.hoverIndex = null;
    if (outlineState.long && outlineState.listOpen) {
      drawOutlineTicks(outlineAttentionTick());
      scheduleOutlineClose();
    } else {
      paintOutlineAttention();
      if (!outlineState.long && outlineAttentionTick() == null) stopOutlineLive();
    }
  }

  function onOutlineListEnter() {
    clearOutlineCloseTimer();
    outlineState.pointerInsideList = true;
    outlineState.listFollowing = false;
    outlineState.listRange = null;
    outlineState.hoverIndex = null;
    outlineState.hoverArmed = false;
    outlineState.pendingHover = null;
    listScrollerCancelSmooth();
    drawOutlineTicks(outlineAttentionTick());
    renderOutlineListRows();
  }

  function onOutlineListLeave() {
    outlineState.pointerInsideList = false;
    if (outlineRoot.contains(document.activeElement)) return;
    scheduleOutlineClose();
  }

  function onOutlineTickFocus(index, event) {
    if (outlineState.pointerType === 'touch') return;
    outlineState.focusIndex = index;
    activateOutlineTick(index, 'focus');
  }

  function onOutlineTickBlur(index) {
    if (outlineState.focusIndex !== index) return;
    outlineState.focusIndex = null;
    setTimeout(() => {
      if (outlineRoot.contains(document.activeElement)) return;
      if (outlineState.long && outlineState.listOpen) {
        drawOutlineTicks(outlineAttentionTick());
        scheduleOutlineClose();
      } else {
        paintOutlineAttention();
        if (!outlineState.long && outlineAttentionTick() == null) stopOutlineLive();
      }
    }, 0);
  }

  function onOutlineTickClick(index, event) {
    const touch = outlineState.pointerType === 'touch';
    const count = outlineState.turns.length;
    if (!count) return;
    if (outlineState.long) {
      if (touch) {
        outlineState.touchPinned = true;
        outlineState.hoverIndex = index;
        outlineState.listFollowing = true;
        outlineState.listRange = outlineTickRange(index, count);
        if (!outlineState.listOpen) openOutlineList(index);
        else {
          clearOutlineCloseTimer();
          listScrollerCancelSmooth();
          scrollOutlineListToTick(index, true);
          renderOutlineListRows();
          startOutlineLive();
          drawOutlineTicks(outlineAttentionTick());
        }
        return;
      }
      const representative = outlineRepresentative(index, count);
      if (representative != null) jumpToOutlineTurn(outlineState.turns[representative].seq);
      closeOutlineOverlays(true);
      return;
    }
    jumpToOutlineTurn(outlineState.turns[index].seq);
    closeOutlineOverlays(true);
  }

  function onOutlineTickKey(event, index) {
    outlineState.pointerType = 'keyboard';
    const count = outlineState.long ? OUTLINE_MAX_TICKS : outlineState.turns.length;
    let next = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = Math.min(count - 1, index + 1);
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOutlineTickClick(index, event);
      return;
    } else if (event.key === 'Escape') {
      if (outlineState.listOpen || !outlinePreview.classList.contains('hidden')) {
        event.preventDefault();
        event.stopPropagation();
        closeOutlineOverlays(true);
      }
      return;
    }
    if (next != null) {
      event.preventDefault();
      const btn = outlineRail.children[next];
      if (btn) btn.focus();
    }
  }

  function updateOutlineListActive() {
    if (!outlineState.listOpen || !outlineListWindow) return;
    for (const row of outlineListWindow.children) {
      const active = Number(row.dataset.outlineSeq) === outlineState.activeSeq;
      row.classList.toggle('is-active', active);
      row.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  function scheduleOutlineActive() {
    if (!outlineState.turns.length || !outlineRoot || outlineRoot.classList.contains('hidden')) return;
    if (outlineState.activeRaf) return;
    outlineState.activeRaf = requestAnimationFrame(() => {
      outlineState.activeRaf = 0;
      syncOutlineActive();
    });
  }

  function syncOutlineActive() {
    if (!outlineRoot || outlineRoot.classList.contains('hidden')) return;
    const t = activeTab();
    if (!t || outlineState.tabId !== t.id || !outlineState.turns.length) return;
    const els = streamEl ? [...streamEl.querySelectorAll('.msg.user[data-outline-seq]')] : [];
    let seq = null;
    if (els.length) {
      const threshold = transcript.getBoundingClientRect().top + 48;
      let lo = 0;
      let hi = els.length - 1;
      let answer = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (els[mid].getBoundingClientRect().top <= threshold) { answer = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      if (answer >= 0) seq = Number(els[answer].dataset.outlineSeq);
    }
    const turnIndex = seq == null ? -1 : outlineState.turns.findIndex((turn) => turn.seq === seq);
    const activeTick = outlineActiveTick(turnIndex, outlineState.turns.length, outlineState.long);
    if (outlineState.activeSeq === seq && outlineState.activeTick === activeTick) return;
    outlineState.activeSeq = seq;
    outlineState.activeTick = activeTick;
    drawOutlineTicks(outlineAttentionTick());
    updateOutlineListActive();
  }

  function repositionOutlineOverlays() {
    if (!outlineRoot || outlineRoot.classList.contains('hidden')) return;
    if (outlineState.listOpen) {
      positionOutlineList();
      scheduleOutlineListRows();
    }
    if (outlinePreview && !outlinePreview.classList.contains('hidden')) positionOutlinePreview();
  }

  function syncOutlineWidth(force = false) {
    if (!outlineRoot) return;
    const t = activeTab();
    const wide = !!t && outlineWrapWidth() >= OUTLINE_MIN_WIDTH;
    if (!force && wide === outlineState.wide) {
      repositionOutlineOverlays();
      return;
    }
    outlineState.wide = wide;
    renderOutline(t, false);
  }

  function renderOutline(t, forceRebuild = false) {
    if (!outlineRoot) return;
    if (!t) {
      outlineRoot.classList.add('hidden');
      transcriptWrap.classList.remove('outline-active');
      closeOutlineOverlays(true);
      outlineState.tabId = null;
      outlineState.turns = [];
      outlineState.sig = '';
      outlineState.long = false;
      outlineState.activeSeq = null;
      outlineState.activeTick = null;
      outlineRail.textContent = '';
      return;
    }
    const turns = outlineCollectTurns(t);
    const wide = outlineWrapWidth() >= OUTLINE_MIN_WIDTH;
    const enabled = S.prefs.outline !== false && wide && turns.length >= 2;
    outlineState.wide = wide;
    if (!enabled) {
      outlineRoot.classList.add('hidden');
      transcriptWrap.classList.remove('outline-active');
      if (outlineState.tabId !== t.id || outlineState.sig) closeOutlineOverlays(true);
      outlineState.tabId = t.id;
      outlineState.turns = turns;
      outlineState.sig = '';
      outlineState.long = false;
      outlineState.activeSeq = null;
      outlineState.activeTick = null;
      outlineRail.textContent = '';
      outlineRail.classList.remove('is-capped');
      outlineList.classList.add('hidden');
      outlineHidePreview();
      stopOutlineLive();
      return;
    }
    outlineRoot.classList.remove('hidden');
    transcriptWrap.classList.add('outline-active');
    outlineState.wide = wide;
    const sig = `${t.id}|${turns.map((turn) => turn.msgIndex).join(',')}`;
    if (!forceRebuild && outlineState.tabId === t.id && outlineState.sig === sig) {
      paintOutlineAttention();
      scheduleOutlineActive();
      repositionOutlineOverlays();
      return;
    }
    closeOutlineOverlays(true);
    outlineState.tabId = t.id;
    outlineState.turns = turns;
    outlineState.sig = sig;
    outlineState.long = turns.length > OUTLINE_MAX_TICKS;
    outlineRail.classList.toggle('is-capped', outlineState.long);
    outlineState.activeSeq = null;
    outlineState.activeTick = null;
    for (const turn of turns) {
      const el = turn.msg && turn.msg._el;
      if (el && el.isConnected) el.dataset.outlineSeq = String(turn.seq);
    }
    outlineRail.textContent = '';
    outlineRail.setAttribute('aria-label', T('Conversation outline'));
    const count = outlineState.long ? OUTLINE_MAX_TICKS : turns.length;
    for (let i = 0; i < count; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'outline-tick';
      btn.dataset.outlineTick = String(i);
      let label;
      if (outlineState.long) {
        const range = outlineTickRange(i, turns.length);
        if (range.end - range.start === 1) {
          label = T('Turn {0} of {1}: {2}', {
            0: range.start + 1, 1: turns.length, 2: turns[range.start].preview,
          });
        } else {
          label = T('Turns {0}–{1} of {2}: {3}', {
            0: range.start + 1, 1: range.end, 2: turns.length, 3: turns[range.start].preview,
          });
        }
      } else {
        label = outlineTurnAria(turns[i], turns.length);
      }
      btn.setAttribute('aria-label', label);
      btn.innerHTML = '<span class="outline-pill"></span>';
      btn.addEventListener('pointerenter', (event) => onOutlineTickPointerEnter(i, event));
      btn.addEventListener('focus', (event) => onOutlineTickFocus(i, event));
      btn.addEventListener('blur', () => onOutlineTickBlur(i));
      btn.addEventListener('click', (event) => onOutlineTickClick(i, event));
      btn.addEventListener('keydown', (event) => onOutlineTickKey(event, i));
      btn.addEventListener('pointerdown', (event) => {
        outlineState.pointerType = event.pointerType || 'mouse';
      });
      outlineRail.appendChild(btn);
    }
    drawOutlineTicks(null);
    scheduleOutlineActive();
  }

  function jumpToOutlineTurn(seq) {
    const t = activeTab();
    if (!t) return;
    const turn = outlineTurnBySeq(seq);
    if (!turn) return;
    const msgIndex = turn.msgIndex;
    outlineState.hoverSuppressed = true;
    outlineState.hoverSuppressX = outlineState.lastPointerX;
    outlineState.hoverSuppressY = outlineState.lastPointerY;
    t.stick = false;
    t._pinTurn = false;
    releasePin(t);
    closeOutlineOverlays();
    if (!turn.msg._el || msgIndex < (t.msgStart ?? 0)) {
      t.msgStart = Math.max(0, Math.min(t.msgStart ?? 0, msgIndex - 30));
      t._scrollGuardUntil = performance.now() + 250;
      renderTranscript();
    }
    requestAnimationFrame(() => {
      if (activeTab() !== t) return;
      const target = t.msgs[msgIndex];
      const el = target && target._el;
      if (!el) return;
      const trRect = transcript.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      const top = transcript.scrollTop + (er.top - trRect.top) - 16;
      t._scrollGuardUntil = performance.now() + 120;
      t.programmaticScroll = true;
      transcript.scrollTop = Math.max(0, top);
      t.scrollTop = transcript.scrollTop;
      updateJump();
      scheduleOutlineActive();
    });
  }

  if (outlineRail) {
    outlineRail.addEventListener('pointerleave', onOutlineRailLeave);
    outlineRail.addEventListener('wheel', (event) => {
      if (!outlineState.long || !outlineState.listOpen) return;
      if (event.deltaY === 0) return;
      event.preventDefault();
      outlineState.listFollowing = false;
      outlineState.listRange = null;
      outlineState.touchPinned = false;
      const scale = event.deltaMode === 1 ? OUTLINE_ROW_HEIGHT
        : event.deltaMode === 2 ? outlineListScroll.clientHeight : 1;
      outlineListScroll.scrollTop += event.deltaY * scale;
      scheduleOutlineListRows();
    }, { passive: false });
  }
  if (outlineList) {
    outlineList.addEventListener('pointerenter', onOutlineListEnter);
    outlineList.addEventListener('pointerleave', onOutlineListLeave);
  }
  if (outlineListScroll) {
    outlineListScroll.addEventListener('scroll', scheduleOutlineListRows, { passive: true });
    outlineListScroll.addEventListener('pointerdown', () => {
      outlineState.listFollowing = false;
      outlineState.listRange = null;
      outlineState.touchPinned = true;
      drawOutlineTicks(outlineAttentionTick());
    }, { passive: true });
  }
  if (outlineRoot) {
    outlineRoot.addEventListener('focusout', () => {
      requestAnimationFrame(() => {
        if (outlineRoot.contains(document.activeElement)) return;
        if (outlineState.pointerInsideRail || outlineState.pointerInsideList) return;
        if (outlineState.long && outlineState.listOpen) scheduleOutlineClose();
        else {
          paintOutlineAttention();
          if (!outlineState.long && outlineAttentionTick() == null) stopOutlineLive();
        }
      });
    });
  }
  document.addEventListener('pointermove', (event) => {
    outlineState.lastPointerX = event.clientX;
    outlineState.lastPointerY = event.clientY;
    outlineState.hoverSuppressed = false;
  }, { passive: true });
  document.addEventListener('pointerdown', (event) => {
    outlineState.lastPointerX = event.clientX;
    outlineState.lastPointerY = event.clientY;
    if (outlineRoot && outlineRoot.contains(event.target)) {
      outlineState.pointerType = event.pointerType || 'mouse';
      return;
    }
    if (outlineState.listOpen) closeOutlineOverlays(true);
  }, true);
  document.addEventListener('keydown', (event) => {
    outlineState.pointerType = 'keyboard';
    if (event.key !== 'Escape') return;
    if (!outlineRoot || outlineRoot.classList.contains('hidden')) return;
    if (S.settingsOpen || S.modal || S.menu || S.popover) return;
    const lightbox = $('lightbox');
    if (lightbox && !lightbox.classList.contains('hidden')) return;
    const open = outlineState.listOpen || !outlinePreview.classList.contains('hidden');
    if (!open) return;
    event.preventDefault();
    event.stopPropagation();
    closeOutlineOverlays(true);
  }, true);
  window.addEventListener('blur', () => {
    if (outlineState.listOpen || !outlinePreview.classList.contains('hidden')) closeOutlineOverlays(true);
  });
  document.addEventListener('pointerout', (event) => {
    if (!event.relatedTarget && (outlineState.listOpen || !outlinePreview.classList.contains('hidden'))) {
      closeOutlineOverlays(true);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (outlineState.listOpen || !outlinePreview.classList.contains('hidden'))) {
      closeOutlineOverlays(true);
    }
  });

  // ── in-chat find: Paseo PaneFind-style overlay (⌘/Ctrl+F) ───────
  const chatFind = {
    el: $('chatFind'),
    input: $('chatFindInput'),
    count: $('chatFindCount'),
    prev: $('chatFindPrev'),
    next: $('chatFindNext'),
    close: $('chatFindClose'),
    more: $('chatFindMore'),
    open: false,
    tabId: null,
    query: '',
    matches: [],
    index: 0,
    lastFocus: null,
    observer: null,
    refreshTimer: 0,
  };

  function chatFindRanges(query) {
    const needle = String(query || '');
    const matches = [];
    if (!needle.trim()) return matches;
    const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const roots = transcript.querySelectorAll('.msg .bubble-text, .msg .goal-msg-text, .msg .md');
    for (const root of roots) {
      if (!root.isConnected || !root.offsetParent) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent || parent.closest('.md-card-head, .code-head, .md-actions, .bubble-attachments')) {
            return NodeFilter.FILTER_REJECT;
          }
          return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        },
      });
      let node = walker.nextNode();
      while (node) {
        const text = node.nodeValue || '';
        pattern.lastIndex = 0;
        let hit = pattern.exec(text);
        while (hit) {
          if (!hit[0].length) { pattern.lastIndex += 1; hit = pattern.exec(text); continue; }
          const range = document.createRange();
          range.setStart(node, hit.index);
          range.setEnd(node, hit.index + hit[0].length);
          const msgEl = node.parentElement && node.parentElement.closest('.msg');
          matches.push({ range, msg: msgEl && msgEl._msg ? msgEl._msg : null });
          if (matches.length >= 3000) return matches;
          hit = pattern.exec(text);
        }
        node = walker.nextNode();
      }
    }
    return matches;
  }

  function chatFindPaint() {
    const n = chatFind.matches.length;
    const query = chatFind.query.trim();
    chatFind.prev.disabled = !n;
    chatFind.next.disabled = !n;
    if (!query) chatFind.count.textContent = '';
    else if (!n) chatFind.count.textContent = T('No matches');
    else chatFind.count.textContent = T('Match {0} of {1}', { 0: chatFind.index + 1, 1: n });
    const t = activeTab();
    const hidden = t && t.msgStart > 0 ? t.msgStart : 0;
    if (chatFind.more) {
      chatFind.more.classList.toggle('hidden', !query || !hidden);
      if (hidden && query) chatFind.more.textContent = T('Search earlier messages · {0} hidden', { 0: hidden });
    }
    const supported = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function';
    if (!supported) return;
    CSS.highlights.delete('omp-chat-find');
    CSS.highlights.delete('omp-chat-find-active');
    if (!n) return;
    const all = new Highlight();
    for (const match of chatFind.matches) all.add(match.range);
    CSS.highlights.set('omp-chat-find', all);
    const active = chatFind.matches[chatFind.index];
    if (active) {
      const one = new Highlight();
      one.add(active.range);
      CSS.highlights.set('omp-chat-find-active', one);
    }
  }

  function chatFindReveal(index) {
    const match = chatFind.matches[index];
    if (!match) return;
    chatFind.index = index;
    const parent = match.range.startContainer.parentElement;
    if (!parent) return;
    const msgEl = parent.closest('.msg');
    const m = msgEl && msgEl._msg;
    if (m && m.role === 'user' && msgEl.querySelector('.user-col.foldable.collapsed')) {
      m.userExpanded = true;
      applyUserFold(m, msgEl);
    } else if (m && m.role === 'goal' && msgEl.classList.contains('goal-collapsed')) {
      m.goalExpanded = true;
      applyGoalFold(m, msgEl);
    }
    chatFindPaint();
    const t = activeTab();
    if (t) {
      t.stick = false;
      t._pinTurn = false;
      releasePin(t);
      t._userScrollAt = performance.now();
    }
    const trRect = transcript.getBoundingClientRect();
    const rangeRect = match.range.getBoundingClientRect();
    const rect = rangeRect.height > 0 && (rangeRect.top || rangeRect.left) ? rangeRect : parent.getBoundingClientRect();
    const top = transcript.scrollTop + (rect.top - trRect.top) - Math.max(48, transcript.clientHeight * 0.35);
    const max = Math.max(0, transcript.scrollHeight - transcript.clientHeight);
    transcript.scrollTop = Math.max(0, Math.min(max, top));
    if (t) t.scrollTop = transcript.scrollTop;
    updateJump();
    scheduleOutlineActive();
  }

  function chatFindRefresh({ scroll = true, keepIndex = true } = {}) {
    if (!chatFind.open) return;
    if (!activeTab()) { closeChatFind(false); return; }
    const previous = chatFind.index;
    chatFind.matches = chatFindRanges(chatFind.query);
    chatFind.index = chatFind.matches.length
      ? Math.min(chatFind.matches.length - 1, Math.max(0, keepIndex ? previous : 0))
      : 0;
    chatFindPaint();
    if (scroll && chatFind.matches.length) chatFindReveal(chatFind.index);
  }

  function chatFindStep(delta) {
    if (!chatFind.matches.length) return;
    const count = chatFind.matches.length;
    const next = (chatFind.index + delta + count) % count;
    chatFindReveal(next);
  }

  function scheduleChatFindRefresh() {
    if (!chatFind.open) return;
    clearTimeout(chatFind.refreshTimer);
    chatFind.refreshTimer = setTimeout(() => {
      chatFind.refreshTimer = 0;
      chatFindRefresh({ scroll: false, keepIndex: true });
    }, 110);
  }

  function chatFindSearchEarlier() {
    const t = activeTab();
    if (!t || !(t.msgStart > 0)) return;
    loadEarlierMessages();
    clearTimeout(chatFind.refreshTimer);
    chatFind.refreshTimer = 0;
    chatFindRefresh({ scroll: true, keepIndex: false });
  }

  function closeChatFind(restoreFocus = true) {
    if (!chatFind.el) return;
    clearTimeout(chatFind.refreshTimer);
    chatFind.refreshTimer = 0;
    if (chatFind.observer) chatFind.observer.disconnect();
    chatFind.el.classList.add('hidden');
    const wasOpen = chatFind.open;
    chatFind.open = false;
    chatFind.tabId = null;
    chatFind.matches = [];
    chatFind.index = 0;
    if (typeof CSS !== 'undefined' && CSS.highlights) {
      CSS.highlights.delete('omp-chat-find');
      CSS.highlights.delete('omp-chat-find-active');
    }
    chatFind.count.textContent = '';
    chatFind.prev.disabled = true;
    chatFind.next.disabled = true;
    if (chatFind.more) chatFind.more.classList.add('hidden');
    const previous = chatFind.lastFocus;
    chatFind.lastFocus = null;
    if (restoreFocus && wasOpen) {
      if (previous && previous.isConnected && previous !== document.body && !previous.closest('.hidden')) {
        try { previous.focus({ preventScroll: true }); } catch {}
      } else {
        try { transcript.focus({ preventScroll: true }); } catch {}
      }
    }
  }

  function openChatFind() {
    if (!chatFind.el) return;
    const t = activeTab();
    if (!t || S.modal || S.settingsOpen) return;
    if (chatFind.open) {
      chatFind.input.focus();
      chatFind.input.select();
      return;
    }
    closeOutlineOverlays(true);
    chatFind.lastFocus = document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : null;
    chatFind.tabId = t.id;
    chatFind.open = true;
    chatFind.el.classList.remove('hidden');
    chatFind.input.value = chatFind.query;
    if (!chatFind.observer) {
      chatFind.observer = new MutationObserver(() => {
        if (chatFind.open) scheduleChatFindRefresh();
      });
    }
    chatFind.observer.observe(transcript, { subtree: true, childList: true, characterData: true });
    chatFindRefresh({ scroll: true, keepIndex: true });
    requestAnimationFrame(() => {
      if (!chatFind.open) return;
      chatFind.input.focus();
      chatFind.input.select();
    });
  }

  chatFind.input?.addEventListener('input', () => {
    chatFind.query = chatFind.input.value;
    chatFindRefresh({ scroll: true, keepIndex: false });
  });
  chatFind.input?.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      chatFindStep(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeChatFind();
    }
  });
  chatFind.prev?.addEventListener('click', () => chatFindStep(-1));
  chatFind.next?.addEventListener('click', () => chatFindStep(1));
  chatFind.close?.addEventListener('click', () => closeChatFind());
  chatFind.more?.addEventListener('click', () => chatFindSearchEarlier());
  document.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
      if (S.modal || S.settingsOpen || S.menu || S.popover || cmdEl) return;
      const lightbox = $('lightbox');
      if (lightbox && !lightbox.classList.contains('hidden')) return;
      if (!activeTab()) return;
      event.preventDefault();
      openChatFind();
      return;
    }
    if (event.key !== 'Escape' || !chatFind.open) return;
    if (S.modal || S.settingsOpen || S.menu || S.popover || cmdEl) return;
    const lightbox = $('lightbox');
    if (lightbox && !lightbox.classList.contains('hidden')) return;
    event.preventDefault();
    event.stopPropagation();
    closeChatFind();
  }, true);

  function openMobileRail() {
    closeMobilePanel();
    app.classList.remove('rail-hidden');
    app.classList.add('mobile-rail-open');
    $('railScrim').classList.remove('hidden');
    $('mobileRail')?.setAttribute('aria-expanded', 'true');
  }
  function closeMobileRail() {
    app.classList.remove('mobile-rail-open');
    $('railScrim').classList.add('hidden');
    $('mobileRail')?.setAttribute('aria-expanded', 'false');
    applyPrefs();
  }
  function openMobilePanel() {
    closeMobileRail();
    app.classList.add('mobile-panel-open');
    $('panelScrim').classList.remove('hidden');
    $('mobilePanel')?.setAttribute('aria-expanded', 'true');
  }
  function closeMobilePanel() {
    app.classList.remove('mobile-panel-open');
    $('panelScrim').classList.add('hidden');
    $('mobilePanel')?.setAttribute('aria-expanded', 'false');
  }

  /* ── wire buttons ────────────────────────────────────────────── */

  $('newBtn').addEventListener('click', () => createTab({}));
  $('railToggle').addEventListener('click', () => { if (innerWidth <= 760) closeMobileRail(); else toggleRail(); });
  $('mobileRail').addEventListener('click', openMobileRail);
  $('railScrim').addEventListener('click', closeMobileRail);
  $('mobilePanel').addEventListener('click', () => {
    if (app.classList.contains('mobile-panel-open')) closeMobilePanel();
    else openMobilePanel();
  });
  $('panelScrim').addEventListener('click', closeMobilePanel);
  $('sidePanelClose').addEventListener('click', closeMobilePanel);
  addEventListener('resize', () => { if (innerWidth > 760) closeMobileRail(); if (innerWidth > 1100) closeMobilePanel(); });
  $('sideTabs').addEventListener('click', (e) => {
    const b = e.target.closest('.side-tab');
    if (b) setSideTab(b.dataset.side);
  });
  $('filesRefresh').addEventListener('click', () => requestPanel('files'));
  $('fileSearch').addEventListener('input', (e) => {
    fileFilter = e.target.value;
    if (S.files && Array.isArray(S.files.list)) renderFileList(S.files.list);
  });
  $('filePreviewToggle').addEventListener('click', () => {
    if (!S.files || !S.files.isMarkdown) return;
    S.files.previewMode = !S.files.previewMode;
    renderFilePreview();
  });
  $('fileCopyPath').addEventListener('click', async () => {
    const file = S.files && S.files.selected;
    if (!file) return;
    await copyText(file);
    ghost(T('Copied'));
  });
  $('fileReveal').addEventListener('click', () => {
    const file = S.files && S.files.selected;
    if (file) requestPanel('reveal', file);
  });
  $('diffRefresh').addEventListener('click', () => requestPanel('diff'));
  $('goalManage').addEventListener('click', openGoalModal);
  $('plusBtn').addEventListener('click', openPlusMenu);
  $('goalModeCancel').addEventListener('click', () => { setGoalCompose(activeTab(), false); input.focus(); });
  $('goalPause').addEventListener('click', () => sendGoal(activeTab(), { op: 'pause' }));
  $('goalResume').addEventListener('click', () => sendGoal(activeTab(), { op: 'resume' }));
  $('tasksRefresh').addEventListener('click', () => {
    const t = activeTab();
    if (t) t.send({ type: 'subagents' });
    renderTasks();
  });

  $('refreshBtn').addEventListener('click', refreshSessions);
  $('moreBtn').addEventListener('click', openMoreMenu);
  $('railPsBtn').addEventListener('click', openProcessesPage);
  $('folderBtn').addEventListener('click', openFolderModal);
  $('modelBtn').addEventListener('click', openModelPicker);
  $('effortBtn').addEventListener('click', openEffortPicker);
  $('updateBadge').addEventListener('click', () => {
    if (S.updateRestart && !S.updating) restartServer();
    else openUpdateModal();
  });
  $('railUpdateBtn').addEventListener('click', () => {
    if (S.updateRestart && !S.updating) restartServer();
    else openUpdateModal();
  });
  renderUpdateEntry();
  $('send').addEventListener('click', () => sendPrompt(false));
  $('stop').addEventListener('click', abortTurn);
  $('search').addEventListener('input', () => { S.search = $('search').value; renderSessions(); });
  $('conn').addEventListener('click', () => { refreshSessions(); ghost(T('Refreshing…')); });
  $('scrim').addEventListener('click', () => {
    // A dialog omp is waiting on must be answered even when dismissed: cancel it.
    cancelUiPrompts();
    closeModal();
  });

  /* ── boot ────────────────────────────────────────────────────── */

  setIcons();
  applyPrefs();
  renderStarters();
  if (!token) {
    openModal({
      title: T('Missing token'),
      small: true,
      body: `<p class="muted">${T('Open the URL printed by <code>omp-web</code> (it contains <code>?token=…</code>).')}</p>`,
      footer: `<button class="btn primary" id="tokenClose">${T('Close')}</button>`,
      onMount: () => { $('tokenClose').onclick = closeModal; },
    });
    $('connDot').className = 'dot off';
    $('connText').textContent = T('Missing token');
    return;
  }
  setInterval(() => {
    if (document.hidden) return;
    const t = activeTab();
    if (t && t.busy) updatePending();
    if (t && isLiveTurn(t)) saveLiveTurn(t);
  }, 1000);
  // Relative ages tick in place; rebuilding the rail every minute would disturb
  // focus, hover and scroll state.
  setInterval(() => { if (!document.hidden) refreshSessionAges(); }, 30000);
  // Page unload is the last synchronous chance to preserve the current live
  // turn. sessionStorage survives a reload, unlike the in-memory rows.
  window.addEventListener('pagehide', saveAllLiveTurns);
  window.addEventListener('beforeunload', saveAllLiveTurns);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveAllLiveTurns();
  });
  const savedTabs = loadTabs();
  const liveTabs = loadLiveTabs();
  for (const p of savedTabs.known) S.knownPaths.add(p);
  booting = true;
  const wanted = chatFromHash();
  let linked = '';
  if (wanted) {
    if (isPathHash(wanted)) linked = wanted;
    else {
      linked = pathByChatId(wanted);
      if (!linked) pendingHash = wanted;
    }
  }
  if (savedTabs.paths.length || linked || liveTabs.length) {
    // The visible chat goes last so it starts out active: the others are chats
    // that were still replying, kept alive in the background. A chat named in the
    // URL is the one the link asked for.
    const keepPath = linked || savedTabs.active;
    const paths = savedTabs.paths.filter((p) => p !== keepPath);
    const liveKeep = !keepPath ? liveTabs.find((d) => d.active) : null;
    const liveOthers = liveTabs.filter((d) => d !== liveKeep);
    const createLive = (d) => createTab({
      cwd: d.cwd,
      title: d.title,
      queueKey: d.key,
      serverId: d.serverId || null,
      flags: d.flags || [],
      draft: d.draft || '',
    });
    for (const path of paths) createTab({ path });
    for (const d of liveOthers) createLive(d);
    if (keepPath) createTab({ path: keepPath });
    else if (liveKeep) createLive(liveKeep);
  } else if (pendingHash) {
    createTab({ cwd: S.prefs.lastFolder || '', probe: true });
  } else {
    createTab({ cwd: S.prefs.lastFolder || '' });
  }
  booting = false;
  setSideTab(activeSide());
  if (window.matchMedia) {
    const themeQuery = window.matchMedia('(prefers-color-scheme: light)');
    const onThemeChange = () => { if (S.prefs.theme === 'system') applyPrefs(); };
    if (themeQuery.addEventListener) themeQuery.addEventListener('change', onThemeChange);
    else if (themeQuery.addListener) themeQuery.addListener(onThemeChange);
  }
  drawDragon();
  if (window.ResizeObserver) new ResizeObserver(drawDragon).observe($('composer'));
  window.addEventListener('resize', drawDragon);
  window.addEventListener('hashchange', () => {
    const want = chatFromHash();
    if (!want) return;
    const t = activeTab();
    if (t && t.path && chatId(t.path).toLowerCase() === want.toLowerCase()) return;
    const target = isPathHash(want) ? want : pathByChatId(want);
    pendingHash = '';
    if (!target) {
      pendingHash = want;
      refreshSessions();
      return;
    }
    if (t && t.path && samePath(t.path, target)) return;
    createTab({ path: target });
  });
})();
