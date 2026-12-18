// Pure command-catalog helpers for the web composer and the settings Actions
// tab. Kept dependency-free/UMD so node unit tests can exercise parity rules
// without starting a server or touching the DOM.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OmpCommands = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // TUI-only slash commands that the RPC command catalog does not advertise.
  // They are implemented by the engine RPC methods (goal) or by the web host
  // itself (new/clear), so the palette shows one unified catalog.
  const HOST_COMMANDS = [
    {
      name: 'goal',
      source: 'web',
      local: 'goal',
      description: 'Set or manage a persistent goal; the web RPC session auto-continues it',
      input: { hint: '[objective] | pause | resume | drop' },
    },
    {
      name: 'new',
      source: 'web',
      local: 'new',
      description: 'Start a new chat in the current folder',
    },
    {
      name: 'clear',
      source: 'web',
      local: 'clear',
      description: 'Clear the conversation context in place (transcript file is kept)',
    },
  ];

  // The model picker lives in the header; /switch just duplicates it and its
  // output is confusing next to a visible selector.
  const HIDDEN_COMMANDS = new Set(['switch']);

  const GROUP_ORDER = [
    'web', 'builtin', 'extension', 'custom', 'project', 'file', 'mcp_prompt', 'skill',
  ];

  function rank(c) {
    if (c && c.local) return 0;
    const i = GROUP_ORDER.indexOf(c && c.source);
    return i < 0 ? GROUP_ORDER.length : i + 1;
  }

  function merge(engineCommands) {
    const engine = Array.isArray(engineCommands) ? engineCommands : [];
    const hostNames = new Set(HOST_COMMANDS.map((c) => c.name));
    const entries = [
      ...HOST_COMMANDS,
      ...engine
        .filter((c) => c && typeof c.name === 'string' && !hostNames.has(c.name) && !HIDDEN_COMMANDS.has(c.name))
        .map((c) => ({ ...c, source: c.source || 'builtin' })),
    ];
    return entries
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
      .map((x) => x.c);
  }

  function matches(c, q) {
    const hay = [
      c.name,
      c.description || '',
      c.input?.hint || '',
      ...(c.aliases || []),
      ...(c.subcommands || []).flatMap((s) => [s.name, s.description || '']),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  }

  function search(entries, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((c) => matches(c, q));
  }

  function parseGoal(text) {
    const m = /^\/goal(?:\s+([\s\S]*))?$/i.exec(String(text || '').trim());
    if (!m) return null;
    const raw = (m[1] || '').trim();
    if (!raw) return { action: 'open' };
    const first = raw.split(/\s+/, 1)[0].toLowerCase();
    const rest = raw.slice(first.length).trim();
    if (['pause', 'resume', 'drop', 'show', 'status'].includes(first)) {
      return { action: first === 'show' || first === 'status' ? 'open' : first };
    }
    if (first === 'set' || first === 'create') {
      return rest ? { action: 'create', objective: rest } : { action: 'open' };
    }
    if (first === 'budget') {
      return { action: 'budget', value: rest };
    }
    return { action: 'create', objective: raw };
  }

  function parseLocal(text) {
    const goal = parseGoal(text);
    if (goal) return { kind: 'goal', ...goal };
    const bare = String(text || '').trim();
    if (/^\/new\s*$/i.test(bare)) return { kind: 'new' };
    if (/^\/clear\s*$/i.test(bare)) return { kind: 'clear' };
    return null;
  }

  return {
    HOST_COMMANDS,
    HIDDEN_COMMANDS,
    GROUP_ORDER,
    merge,
    search,
    parseGoal,
    parseLocal,
  };
});
