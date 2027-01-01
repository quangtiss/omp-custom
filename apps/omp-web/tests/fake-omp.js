#!/usr/bin/env node
// Minimal omp RPC stand-in for UI tests: no model calls, canned stream.
// Run omp-web with OMP_BIN=/abs/path/to/fake-omp.js.
'use strict';

const readline = require('readline');
const fs = require('fs');
const os = require('os');
const pathlib = require('path');

// `omp ps` stand-in for the Background Processes page. State lives in a file
// keyed by the server process so every CLI call sees the previous action.
if (process.argv[2] === 'ps') {
  process.exit(handlePsCli(process.argv.slice(3)));
}

function handlePsCli(args) {
  const fakeCwd = process.env.OMP_FAKE_CWD || process.cwd();
  const stateDir = process.env.OMP_E2E_SESSION_DIR || pathlib.join(os.tmpdir(), 'omp-fake-ps');
  const stateFile = process.env.OMP_FAKE_PS_FILE
    || pathlib.join(stateDir, `.fake-ps-${process.ppid}.json`);
  const now = () => Date.now();
  const initial = () => ({
    seq: 1,
    actions: [],
    units: [
      {
        id: 'ps-global-agents', kind: 'agents', scope: { kind: 'global' }, key: 'room', label: 'agent mesh',
        state: 'ready', pids: [], createdAt: now() - 86400000, startedAt: now() - 86400000,
        restartCount: 0, outputBytes: 0, leases: 2, supervised: true,
        policy: { hold: 'leases', idleMs: 0, onIdle: 'stop', restart: 'no', survive: 'none' },
      },
      {
        id: 'ps-global-relay', kind: 'proc', scope: { kind: 'global' }, key: 'omp.browser.relay', label: 'Browser relay',
        state: 'exited', pids: [], createdAt: now() - 3600000, startedAt: now() - 3600000,
        exitCode: 0, exitReason: 'idle', exitedAt: now() - 1800000, restartCount: 0,
        outputBytes: 241, leases: 0, command: 'omp browser-relay --port 9224', cwd: fakeCwd, supervised: true,
        policy: { hold: 'leases', idleMs: 3000, onIdle: 'stop', restart: 'no', survive: 'detached' },
      },
      {
        id: 'ps-dev', kind: 'proc', scope: { kind: 'project', dir: fakeCwd }, key: 'dish-dev', label: 'dish-dev',
        state: 'ready', pids: [32693], createdAt: now() - 3 * 86400000, startedAt: now() - 3 * 86400000,
        restartCount: 0, outputBytes: 128, leases: 0, command: 'rtk npm run dev', cwd: fakeCwd, supervised: true,
        policy: { hold: 'persist', idleMs: 0, onIdle: 'stop', restart: 'no', survive: 'exec' },
      },
      {
        id: 'ps-mcp', kind: 'mcp', scope: { kind: 'project', dir: fakeCwd }, key: 'mcp rea', label: 'mcp rea',
        state: 'ready', pids: [], createdAt: now() - 3600000, startedAt: now() - 3600000,
        restartCount: 0, outputBytes: 0, leases: 1, supervised: true,
        policy: { hold: 'leases', idleMs: 300000, onIdle: 'stop', restart: 'no', survive: 'exec' },
      },
      {
        id: 'ps-worker', kind: 'proc', scope: { kind: 'project', dir: fakeCwd }, key: 'old-worker', label: 'old-worker',
        state: 'exited', pids: [], createdAt: now() - 7200000, startedAt: now() - 7200000,
        exitCode: 0, exitedAt: now() - 600000, restartCount: 1, outputBytes: 64, leases: 0,
        command: 'npm run build', cwd: fakeCwd, supervised: true,
        policy: { hold: 'leases', idleMs: 0, onIdle: 'stop', restart: 'no', survive: 'none' },
      },
      {
        id: 'ps-other', kind: 'proc', scope: { kind: 'project', dir: '/tmp/other-project' }, key: 'api-dev', label: 'api-dev',
        state: 'ready', pids: [45120], createdAt: now() - 7200000, startedAt: now() - 7200000,
        restartCount: 0, outputBytes: 16, leases: 0, command: 'npm run api', cwd: '/tmp/other-project', supervised: true,
        policy: { hold: 'persist', idleMs: 0, onIdle: 'stop', restart: 'no', survive: 'exec' },
      },
      {
        id: 'ps-session', kind: 'proc', scope: { kind: 'session', id: 'fake-session', dir: fakeCwd }, key: 'tail-log', label: 'tail-log',
        state: 'ready', pids: [45200], createdAt: now() - 600000, startedAt: now() - 600000,
        restartCount: 0, outputBytes: 8, leases: 0, command: 'tail -f server.log', cwd: fakeCwd, supervised: true,
        policy: { hold: 'leases', idleMs: 0, onIdle: 'stop', restart: 'no', survive: 'session' },
      },
    ],
    logs: {
      'ps-global-agents': ['[agent mesh: ready]', 'agent mesh online'],
      'ps-global-relay': [
        'Waiting for the OMP Browser Relay extension to connect (omp browser-relay install)...',
        '  extension endpoint  ws://127.0.0.1:9224/ext',
        '[omp.browser.relay: exited]',
      ],
      'ps-dev': [
        'VITE v6.2.0  ready in 320 ms', 'Local:   http://localhost:5199/',
        'Network: use --host to expose', 'GET / 200 4ms', 'GET /src/main.ts 200 2ms',
      ],
      'ps-mcp': ['[mcp rea: ready]'],
      'ps-worker': ['[old-worker: exited]', 'build finished in 1.2s'],
      'ps-other': ['[api-dev: ready]', 'api listening on 4010'],
      'ps-session': ['[tail-log: ready]', 'watching server.log'],
    },
  });
  const readState = () => {
    try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return initial(); }
  };
  const saveState = (state) => {
    try {
      fs.mkdirSync(pathlib.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(state));
    } catch {}
  };
  const fail = (msg, code = 2) => {
    process.stderr.write(`${msg}\n`);
    return code;
  };
  const flags = { json: false, all: false, dir: '', lines: 300, head: false };
  const pos = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-j' || a === '--json') flags.json = true;
    else if (a === '--all' || a === '-a') flags.all = true;
    else if (a === '--dir') flags.dir = args[++i] || '';
    else if (a === '-n' || a === '--lines') flags.lines = Number(args[++i]) || 300;
    else if (a === '--head') flags.head = true;
    else if (a === '-f' || a === '--follow' || a === '--plain') { /* accepted */ }
    else if (a === '--grep') { i += 1; }
    else if (!a.startsWith('-')) pos.push(a);
  }
  const action = pos[0] || 'list';
  const name = pos[1] || '';
  const value = pos[2];
  const state = readState();
  const dir = flags.dir || fakeCwd;
  const findUnit = (needle) => state.units.find((u) => u.id === needle || u.key === needle || u.label === needle);
  const visible = () => state.units.filter((u) => {
    if (flags.all) return true;
    if (u.scope.kind === 'global') return true;
    return u.scope.kind === 'project' && (u.scope.dir === dir || u.scope.dir === fakeCwd);
  });
  const reports = (units) => {
    const out = [];
    const byScope = new Map();
    for (const u of units) {
      const k = `${u.scope.kind}:${u.scope.dir || ''}:${u.scope.id || ''}`;
      if (!byScope.has(k)) {
        const report = { scope: u.scope, units: [] };
        byScope.set(k, report);
        out.push(report);
      }
      byScope.get(k).units.push(u);
    }
    return out;
  };
  if (action === 'list') {
    const payload = {
      daemon: { pid: 2329, build: 'fake-ps', startedAt: now() - 5 * 86400000 },
      reports: reports(visible()),
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }
  if (action === 'info') {
    const unit = findUnit(name);
    if (!unit) return fail(`unknown unit: ${name}`);
    process.stdout.write(`${JSON.stringify(unit, null, 2)}\n`);
    return 0;
  }
  if (action === 'logs') {
    const unit = findUnit(name);
    if (!unit) return fail(`unknown unit: ${name}`);
    let lines = Array.isArray(state.logs[unit.id]) ? [...state.logs[unit.id]] : [];
    const max = Math.max(1, Math.min(1000, flags.lines));
    lines = flags.head ? lines.slice(0, max) : lines.slice(-max);
    lines.push(`[${unit.label || unit.key}: ${unit.state}]`);
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }
  if (action === 'send') {
    const unit = findUnit(name);
    if (!unit) return fail(`unknown unit: ${name}`);
    if (value === undefined) return fail('missing input');
    const decoded = String(value).replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r');
    state.logs[unit.id] = state.logs[unit.id] || [];
    for (const line of decoded.split('\n')) state.logs[unit.id].push(`[stdin] ${line}`);
    unit.lastInput = String(value);
    state.actions.push({ action, name: unit.id, value: String(value), at: now() });
    saveState(state);
    process.stdout.write(`sent input to ${unit.label || unit.key}\n`);
    return 0;
  }
  if (action === 'mode') {
    const unit = findUnit(name);
    if (!unit) return fail(`unknown unit: ${name}`);
    if (!['persist', 'session', 'detached'].includes(value)) return fail(`invalid mode: ${value}`);
    unit.policy = unit.policy || {};
    unit.policy.mode = value;
    unit.policy.hold = value === 'persist' ? 'persist' : 'leases';
    unit.policy.survive = value === 'persist' ? 'exec' : value === 'detached' ? 'detached' : 'session';
    state.logs[unit.id] = state.logs[unit.id] || [];
    state.logs[unit.id].push(`[mode] ${value}`);
    state.actions.push({ action, name: unit.id, value, at: now() });
    saveState(state);
    process.stdout.write(`mode ${value} for ${unit.label || unit.key}\n`);
    return 0;
  }
  if (['stop', 'kill', 'restart'].includes(action)) {
    const unit = findUnit(name);
    if (!unit) return fail(`unknown unit: ${name}`);
    state.logs[unit.id] = state.logs[unit.id] || [];
    if (action === 'restart') {
      state.seq += 1;
      unit.state = 'ready';
      unit.pids = [50000 + state.seq];
      unit.restartCount = Number(unit.restartCount) + 1;
      unit.startedAt = now();
      unit.readyAt = now();
      delete unit.exitedAt;
      delete unit.exitCode;
      delete unit.exitReason;
      state.logs[unit.id].push('[restart] process restarted');
      process.stdout.write(`restarted ${unit.label || unit.key}\n`);
    } else {
      unit.state = action === 'kill' ? 'failed' : 'exited';
      unit.pids = [];
      unit.exitCode = action === 'kill' ? 137 : 143;
      unit.exitReason = action;
      unit.exitedAt = now();
      state.logs[unit.id].push(`[${action}] ${action === 'kill' ? 'killed' : 'stopped'}`);
      process.stdout.write(`${action === 'kill' ? 'killed' : 'stopped'} ${unit.label || unit.key}\n`);
    }
    state.actions.push({ action, name: unit.id, at: now() });
    saveState(state);
    return 0;
  }
  return fail(`unknown action: ${action}`);
}

const send = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The bridge shells out to `omp session lease` before resuming a path; answer
// it here instead of becoming a second hung RPC process.
if (process.argv.includes('session') && process.argv.includes('lease')) {
  send({ held: [] });
  process.exit(0);
}

const resumeAt = process.argv.indexOf('--resume');
// Keep test sessions out of the user's real session list: e2e points this at a
// throwaway dir. Falls back to a dedicated subfolder when run by hand.
// Outside the sessions root by default, so a hand-run test server never shows its
// fake chats in the user's real rail. e2e sets OMP_E2E_SESSION_DIR under the root
// (the rail test needs it listed) and deletes it afterwards.
const sessionDir = process.env.OMP_E2E_SESSION_DIR
  || pathlib.join(os.homedir(), '.local/share/omp-web/fake-sessions');
fs.mkdirSync(sessionDir, { recursive: true });
// Real omp names a session after the instant it was created; the rail orders on
// that stamp, so the stub must carry one too or it would sort by mtime.
const stampName = () => {
  const d = new Date();
  const p2 = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T`
    + `${p2(d.getUTCHours())}-${p2(d.getUTCMinutes())}-${p2(d.getUTCSeconds())}-`
    + `${p2(d.getUTCMilliseconds(), 3)}Z_fake-${process.pid}`;
};
const sessionFile = resumeAt >= 0 && process.argv[resumeAt + 1]
  ? process.argv[resumeAt + 1]
  : pathlib.join(sessionDir, `${stampName()}.jsonl`);
// Drives todo progress for the /plan check: the engine's get_state carries the
// plan's per-task status, and the page must repaint the open plan card in place.
// The engine keeps the plan in the session; the fake has to persist it too, or a
// reload (a fresh process resuming the file) would invent a different plan.
const planStateFile = `${sessionFile}.plan`;
let planStep = (() => { try { return Number(fs.readFileSync(planStateFile, 'utf8')) || 0; } catch { return 0; } })();
const setPlanStep = (n) => { planStep = n; try { fs.writeFileSync(planStateFile, String(n)); } catch {} };
let planCalls = 0;
// History rows accumulate so a reload rebuilds every turn's plan card, exactly as
// the real session file does (the `todo` tool prints the whole plan each call).
let histRows = [];
if (resumeAt >= 0) {
  // A resumed process continues the same transcript; without this it would rewrite
  // the file with only the new turn and lose every earlier turn's plan.
  try {
    histRows = fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((r) => r.type !== 'session');
  } catch {}
}
const todoText = () => {
  const phases = planPhases();
  let done = 0;
  let total = 0;
  for (const p of phases) for (const t of p.tasks) { total += 1; if (t.status === 'completed') done += 1; }
  const lines = [`Overall: ${done}/${total} done.`, `Active phase 1/${phases.length} \"${phases[0].name}\" (${done}/${total}).`];
  for (const p of phases) {
    lines.push(`  ${p.name}:`);
    for (const t of p.tasks) {
      lines.push(`    - [${t.status === 'completed' ? 'X' : ' '}] ${t.content}${t.status === 'in_progress' ? ' (in progress)' : ''}`);
    }
  }
  return lines.join('\n');
};
const writeHistory = () => {
  try {
    fs.writeFileSync(sessionFile, [JSON.stringify({ type: 'session', id: 'fake', cwd: FAKE_CWD }), ...histRows.map((r) => JSON.stringify(r))].join('\n') + '\n');
  } catch {}
};
const planPhases = () => [{
  name: 'Setup',
  tasks: [
    { content: 'Scaffold the project', status: planStep > 0 ? 'completed' : 'in_progress' },
    { content: 'Build the world', status: planStep > 1 ? 'completed' : planStep > 0 ? 'in_progress' : 'pending' },
    { content: 'Ship it', status: planStep > 2 ? 'completed' : planStep > 1 ? 'in_progress' : 'pending' },
    { content: 'Polish it', status: planStep > 4 ? 'completed' : planStep > 2 ? 'in_progress' : 'pending' },
  ],
}];

let promptText = '';
let turnSeq = 0;
// In-memory goal/subagent stand-ins for command + background-task UI checks.
const goalFile = `${sessionFile}.goal`;
let goalState = null;
try { goalState = JSON.parse(fs.readFileSync(goalFile, 'utf8')); } catch {}
const saveGoal = () => {
  try {
    if (goalState) fs.writeFileSync(goalFile, JSON.stringify(goalState));
    else fs.rmSync(goalFile, { force: true });
    // Real omp records mode changes in the transcript; web history rebuilds
    // goal cards from them after a reload.
    if (goalState) {
      const mode = goalState.goal?.status === 'paused' ? 'goal_paused' : 'goal';
      histRows.push({ type: 'mode_change', timestamp: new Date().toISOString(), mode, data: { goal: JSON.parse(JSON.stringify(goalState.goal)) } });
    } else {
      histRows.push({ type: 'mode_change', timestamp: new Date().toISOString(), mode: 'none' });
    }
    writeHistory();
  } catch {}
};
const fakeSubagents = new Map();
let fakeSubagentSeq = 0;
const goalPayload = () => ({ goal: goalState ? goalState.goal : null, state: goalState });
const goalReply = (id, data) => send({ type: 'response', command: 'goal', id, success: true, data });
const goalUpdated = () => send({ type: 'goal_updated', goal: goalState ? goalState.goal : null, state: goalState });

const state = {
  type: 'response',
  command: 'get_state',
  success: true,
  data: {
    model: { name: 'Fake Model', provider: 'fake', id: 'fake-1' },
    thinkingLevel: 'high',
    thinkingLevels: ['off', 'low', 'high'],
    contextUsage: { tokens: 1200, contextWindow: 200000 },
    fastModeActive: false,
    fastModeEnabled: true,
    slowModeSupported: false,
    slowModeEnabled: false,
    autoCompactionEnabled: true,
    autoRetryEnabled: true,
    steeringMode: 'one-at-a-time',
    followUpMode: 'one-at-a-time',
    interruptMode: 'immediate',
    todoPhases: [],
    queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
    sessionFile,
  },
};

// E2E can simulate a chat whose engine has not reported a session path yet:
// the marker makes get_state omit sessionFile, so the bridge keeps s.path None.
if (fs.existsSync(pathlib.join(sessionDir, '.no-session-file'))) delete state.data.sessionFile;

if (resumeAt >= 0 && planStep === 0) {
  state.data.todoPhases = [{
    name: 'Plan revision',
    tasks: [{ content: 'Use the revised plan', status: 'completed' }],
  }];
}

const modelPicker = {
  type: 'response',
  command: 'get_model_picker',
  success: true,
  data: {
    total: 2,
    rows: [
      {
        provider: 'other',
        id: 'other-1',
        name: 'Other Model',
        contextWindow: 100000,
        input: ['text'],
        reasoning: false,
        cost: { input: 0, output: 0 },
        current: false,
      },
      {
        provider: 'fake',
        id: 'fake-1',
        name: 'Fake Model',
        contextWindow: 200000,
        input: ['text'],
        reasoning: true,
        cost: { input: 0, output: 0 },
        current: true,
      },
    ],
  },
};

const commands = {
  type: 'response',
  command: 'get_available_commands',
  success: true,
  data: {
    commands: [
      { name: 'demo', description: 'Run the canned UI test turn', source: 'builtin' },
      { name: 'refresh-models', description: 'Refresh the model catalog', source: 'extension' },
    ],
  },
};

let approved = false;
// The e2e can point the fake chat at a real project so the panel has files/diffs.
const FAKE_CWD = process.env.OMP_FAKE_CWD || '/tmp';
let aborted = false;
let pendingPrompt = '';
// After the approval answer lands the turn finishes; keep the two in one place.
const awaitMsg = () => {
  send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: approved ? 'Approval granted.' : 'Approval denied.' } });
  setTimeout(() => send({ type: 'prompt_result' }), 60);
};

const answerPrompt = async (turnText, seq) => {
  const promptText = String(turnText || '');
  const stale = () => seq !== turnSeq || aborted;
  const started = Date.now();
  send({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'thinking',
      content: 'Canned reasoning line one.\nCanned reasoning line two.',
    },
  });
  await sleep(350);
  if (stale()) return;
  send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } });

  state.data.todoPhases = [{
    name: 'Fake plan',
    tasks: [
      { content: 'Think about the task', status: 'completed' },
      { content: 'Run two tools in parallel', status: 'in_progress' },
      { content: 'Write the answer', status: 'pending' },
    ],
  }];
  send(state);
  await sleep(250);
  if (stale()) return;

  state.data.todoPhases = [{
    name: 'Plan revision',
    tasks: [{ content: 'Use the revised plan', status: 'in_progress' }],
  }];
  send(state);
  await sleep(200);
  if (stale()) return;

  send({ type: 'tool_execution_start', toolCallId: 'a', toolName: 'bash', args: { command: 'echo parallel-a' } });
  send({ type: 'tool_execution_start', toolCallId: 'b', toolName: 'read', args: { path: '/tmp/fake-b' } });
  await sleep(300);
  if (stale()) return;
  const shot = 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMTIwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjEyMCIgcng9IjEyIiBmaWxsPSIjMWIyMjMzIi8+PHRleHQgeD0iMTYwIiB5PSI2NiIgZmlsbD0iI2IzYThmZiIgZm9udC1mYW1pbHk9InNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMjAiIHRleHQtYW5jaG9yPSJtaWRkbGUiPmZha2Ugc2NyZWVuc2hvdDwvdGV4dD48L3N2Zz4=';
  send({ type: 'tool_execution_end', toolCallId: 'a', result: { content: [
    { type: 'text', text: 'parallel-a\n' },
    { type: 'image', data: shot, mimeType: 'image/svg+xml' },
  ] } });
  await sleep(300);
  if (stale()) return;
  send({ type: 'tool_execution_end', toolCallId: 'b', result: { content: [
    { type: 'text', text: 'fake-b\n' },
  ] } });
  // Deliberately leave this one without an end event: the turn must still
  // settle it when prompt_result arrives.
  send({ type: 'tool_execution_start', toolCallId: 'c', toolName: 'glob', args: { pattern: '**/*' } });
  await sleep(250);
  if (stale()) return;

  state.data.todoPhases[0].tasks[0].status = 'completed';
  send(state);

    const editorMode = promptText.includes('editor');
    if (editorMode) {
      send({ type: 'extension_ui_request', id: 'ask-editor', method: 'editor', title: 'Paste the notes', prefill: '' });
      return;
    }
  const approveMode = promptText.includes('approve');
  if (approveMode) {
    // Real omp blocks here: no message_update, no prompt_result until the host
    // answers the `select`. The answer path above finishes the turn.
    send({ type: 'extension_ui_request', id: 'ask-approve', method: 'select',
      title: 'Allow tool: bash\nCommand: echo approved', options: ['Approve', 'Deny'] });
    return;
  }

  if (promptText.includes('turnfail')) {
    // A turn that ends with an error and no answer — what a provider timeout or an
    // omp-side abort looks like. The page must not present it as a finished reply.
    send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'partial' } });
    await sleep(80);
    send({ type: 'prompt_result', status: 'error', error: { message: 'stream closed', code: 'transient' } });
    return;
  }

  if (promptText.includes('many')) {
    for (let i = 0; i < 12; i += 1) {
      send({ type: 'message_update', assistantMessageEvent: { type: 'thinking', content: `Thought ${i + 1}: checking the next step.` } });
      await sleep(90);
      send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } });
      send({ type: 'tool_execution_start', toolCallId: `m${i}`, toolName: 'bash', args: { command: `echo activity-${i}` } });
      await sleep(90);
      send({ type: 'tool_execution_end', toolCallId: `m${i}`, result: { content: [{ type: 'text', text: `activity-${i}\n` }] } });
      await sleep(60);
    }
  }

  // "think" streams one long thinking block that grows in place — the case where
  // the card must keep following a single row as it expands.
  const thinkMode = promptText.includes('think');
  const longMode = promptText.includes('long');
  // "list" exercises loose list items plus a reference link that only resolves once
  // its definition arrives — the shape that used to split into several <ol>.
  const listMode = promptText.includes('list');
  // "rich" exercises every non-prose surface: table, fenced code, inline code,
  // an absolute path, a relative file path and a link.
  const richMode = promptText.includes('rich');
  const text = richMode
    ? [
        'Here is a table:\n\n',
        '| name | value |\n| --- | --- |\n| one | 1 |\n| two | 2 |\n\n',
        'Copy `inline-code` and `src/main.rs` from the repo at /workspace/omp-custom.\n\n',
        'Prose with slashes: mờ/phóng to and ảnh/bg are not paths.\n\n',
        '```ts\nconst rich = true;\n```\n\n',
        'See [docs](https://example.com/rich).\n',
      ]
    : longMode
    ? Array.from({ length: 70 }, (_, i) => `Paragraph ${i + 1}: streaming line for scroll and smoothness checks.\n\n`)
    : listMode
      ? [
          '1. first\n\n',
          '2. second\n\n',
          '3. third\n\n',
          'See [docs][d].\n\n',
          '[d]: https://example.com\n',
        ]
      : [
          '## Fake response\n\n',
          '**Bold** and `inline code` arrive formatted.\n\n',
          '- first item\n- second item\n\n',
          '```js\nconst fake = true;\n```\n',
        ];
  if (thinkMode) {
    for (let i = 1; i <= 90; i += 1) {
      send({ type: 'message_update', assistantMessageEvent: {
        type: 'thinking', delta: `Thought line ${i}: reasoning that keeps growing in place.\n`,
      } });
      await sleep(45);
    }
    send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } });
  }
  // An abort must land mid-stream: the long turn is what the stop button interrupts.
  for (const chunk of text) {
    if (stale()) return;
    send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: chunk } });
    await sleep(longMode ? 70 : 300);
  }
  const end = Date.now();
  const line = (ts, message) => JSON.stringify({
    type: 'message',
    timestamp: new Date(ts).toISOString(),
    message,
  });
  const attachedSuffix = (() => {
    const attached = promptText.split('\n').filter((l) => l.startsWith('- ')).join('\n');
    return attached ? `\n\nAttached paths:\n${attached}` : '';
  })();
  if (attachedSuffix) {
    send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: attachedSuffix } });
    await sleep(60);
  }
  const finalText = text.join('') + attachedSuffix;
  const rows = [
    JSON.stringify({ type: 'session', id: 'fake', cwd: FAKE_CWD }),
    line(started, { role: 'user', content: [{ type: 'text', text: promptText || 'fake prompt' }] }),
    line(started + 300, {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'Canned reasoning line one.\nCanned reasoning line two.' },
        { type: 'toolCall', id: 'a', name: 'bash', arguments: { command: 'echo parallel-a' } },
        { type: 'toolCall', id: 'b', name: 'read', arguments: { path: '/tmp/fake-b' } },
        { type: 'toolCall', id: 'c', name: 'glob', arguments: { pattern: '**/*' } },
      ],
    }),
    line(started + 900, { role: 'toolResult', toolCallId: 'a', isError: false, content: [
      { type: 'text', text: 'parallel-a\n' },
      { type: 'image', data: shot, mimeType: 'image/svg+xml' },
    ] }),
    line(started + 1200, { role: 'toolResult', toolCallId: 'b', isError: false, content: [{ type: 'text', text: 'fake-b\n' }] }),
    line(started + 1500, { role: 'toolResult', toolCallId: 'c', isError: false, content: [{ type: 'text', text: 'fake-c\n' }] }),
    line(end, { role: 'assistant', content: [{ type: 'text', text: finalText }] }),
  ];
  try {
    fs.writeFileSync(sessionFile, `${rows.join('\n')}\n`);
  } catch {}

  send({ type: 'prompt_result' });
}

// Real omp's RPC `--resume` reconciles the mode without preserveActiveGoal and
// pauses an active goal (persisting goal_paused) before the bridge can restore it.
if (resumeAt >= 0 && goalState && goalState.goal?.status === 'active') {
  goalState.enabled = false;
  goalState.mode = 'active';
  goalState.goal.status = 'paused';
  saveGoal();
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return;
  }
  // A tool approval, exactly like the real child: the turn must not finish until
  // the host answers the `select`. `fake prompt` triggers it so e2e can cover it.
  if (v.type === 'extension_ui_response') {
    if (v.id === 'ask-editor') {
      const value = v.cancelled === true ? '(cancelled)' : String(v.value || '');
      send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: `Editor got: ${value}` } });
      setTimeout(() => send({ type: 'prompt_result' }), 60);
      return;
    }
    if (v.id === 'ask-approve') {
      approved = v.cancelled !== true && v.value === 'Approve';
      send({ type: 'tool_execution_start', toolCallId: 'ap', toolName: 'bash', args: { command: 'echo approved' } });
      send({ type: 'tool_execution_end', toolCallId: 'ap', result: { content: [{ type: 'text', text: approved ? 'approved\n' : 'denied\n' }] } });
      awaitMsg();
    }
    return;
  }
  switch (v.type) {
    case 'get_state':
      // The plain-property assignment below stays legal; the /plan check only
      // overrides the field here, where the engine would report its current plan.
      if (planStep > 0) state.data.todoPhases = planPhases();
      state.data.goal = goalState;
      send(state);
      break;
    case 'set_fast_mode':
      state.data.fastModeActive = !!v.enabled;
      send({ type: 'response', command: 'set_fast_mode', id: v.id, success: true, data: {} });
      break;
    case 'set_slow_mode':
      state.data.slowModeEnabled = !!v.enabled;
      send({ type: 'response', command: 'set_slow_mode', id: v.id, success: true, data: {} });
      break;
    case 'set_auto_compaction':
      state.data.autoCompactionEnabled = !!v.enabled;
      send({ type: 'response', command: 'set_auto_compaction', id: v.id, success: true, data: {} });
      break;
    case 'set_auto_retry':
      state.data.autoRetryEnabled = !!v.enabled;
      send({ type: 'response', command: 'set_auto_retry', id: v.id, success: true, data: {} });
      break;
    case 'set_steering_mode':
      state.data.steeringMode = String(v.mode || 'one-at-a-time');
      send({ type: 'response', command: 'set_steering_mode', id: v.id, success: true, data: {} });
      break;
    case 'set_follow_up_mode':
      state.data.followUpMode = String(v.mode || 'one-at-a-time');
      send({ type: 'response', command: 'set_follow_up_mode', id: v.id, success: true, data: {} });
      break;
    case 'set_interrupt_mode':
      state.data.interruptMode = String(v.mode || 'immediate');
      send({ type: 'response', command: 'set_interrupt_mode', id: v.id, success: true, data: {} });
      break;
    case 'set_model': {
      const row = modelPicker.data.rows.find((r) => r.provider === v.provider && r.id === v.modelId);
      if (!row) {
        send({ type: 'response', command: 'set_model', id: v.id || 'set-model', success: false, error: 'unknown model' });
        break;
      }
      modelPicker.data.rows.forEach((r) => { r.current = r === row; });
      state.data.model = { name: row.name, provider: row.provider, id: row.id };
      state.data.thinkingLevels = row.reasoning ? ['off', 'low', 'high'] : ['off'];
      if (!state.data.thinkingLevels.includes(state.data.thinkingLevel)) state.data.thinkingLevel = 'off';
      send({ type: 'response', command: 'set_model', id: v.id || 'set-model', success: true, data: {} });
      break;
    }
    case 'set_thinking_level':
      if (!state.data.thinkingLevels.includes(String(v.level))) {
        send({ type: 'response', command: 'set_thinking_level', id: v.id || 'set-level', success: false, error: 'unsupported effort' });
        break;
      }
      state.data.thinkingLevel = String(v.level);
      send({ type: 'response', command: 'set_thinking_level', id: v.id || 'set-level', success: true, data: {} });
      break;
    case 'clear_context':
      send({ type: 'response', command: 'clear_context', id: v.id || 'clear', success: true, data: { droppedCount: 0 } });
      break;
    case 'goal': {
      const op = String(v.op || '');
      let error = '';
      if (op === 'create') {
        const objective = String(v.objective || '').trim();
        if (!objective) error = 'objective is required when op=create';
        else if (goalState && goalState.goal && goalState.goal.status !== 'dropped') error = 'A goal is already active. Drop it before creating another.';
        else goalState = {
          enabled: true, mode: 'active',
          goal: { id: 'g1', objective, status: 'active', tokensUsed: 0, tokenBudget: v.token_budget, timeUsedSeconds: 0 },
        };
      } else if (op === 'pause') {
        if (!goalState) error = 'There is no active goal to pause.';
        else { goalState.enabled = false; goalState.goal.status = 'paused'; }
      } else if (op === 'resume') {
        if (!goalState || goalState.goal.status !== 'paused') error = 'No paused goal to resume.';
        else { goalState.enabled = true; goalState.mode = 'active'; goalState.goal.status = 'active'; }
      } else if (op === 'drop') {
        goalState = null;
      } else if (op !== 'get') {
        error = `Unknown goal op: ${op}`;
      }
      if (error) send({ type: 'response', command: 'goal', id: v.id, success: false, error });
      else {
        if (op !== 'get') saveGoal();
        goalReply(v.id, goalPayload());
        goalUpdated();
      }
      break;
    }
    case 'set_subagent_subscription':
      send({ type: 'response', command: 'set_subagent_subscription', id: v.id, success: true, data: { level: String(v.level || 'off') } });
      break;
    case 'get_subagents':
      send({ type: 'response', command: 'get_subagents', id: v.id, success: true, data: { subagents: [...fakeSubagents.values()] } });
      break;
    case 'cancel_subagent': {
      const id = String(v.subagentId || '');
      const old = fakeSubagents.get(id);
      if (old) {
        old.status = 'aborted';
        fakeSubagents.delete(id);
        send({ type: 'subagent_lifecycle', payload: { id, agent: old.agent, agentSource: 'user', status: 'aborted', index: old.index, parentToolCallId: old.parentToolCallId } });
      }
      send({ type: 'response', command: 'cancel_subagent', id: v.id, success: true, data: { cancelled: !!old } });
      break;
    }
    case 'get_model_picker': {
      const q = String(v.query || '').trim().toLowerCase();
      if (!q) { send(modelPicker); break; }
      const rows = modelPicker.data.rows.filter((r) => `${r.provider} ${r.id} ${r.name}`.toLowerCase().includes(q));
      send({ type: 'response', command: 'get_model_picker', success: true, data: { ...modelPicker.data, total: rows.length, rows } });
      break;
    }
    case 'get_available_commands':
      send(commands);
      break;
    case 'list':
      // Mirror what the real bridge does: one row for this session, so the rail has
      // something to attribute the live state to while the turn runs.
      send({
        type: 'sessions',
        items: [{
          path: sessionFile,
          title: promptText || 'Fake session',
          cwd: FAKE_CWD,
          thread: 'fake',
          age: 'now',
          fork: false,
        }],
      });
      break;
    case 'prompt':
      if (typeof v.message === 'string' && v.message === '/goalcomplete' && goalState) {
        // Simulates the model calling its goal tool to complete the goal.
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const done = { ...goalState.goal, status: 'complete', tokensUsed: 1234, timeUsedSeconds: 42 };
        send({ type: 'tool_execution_start', toolCallId: 'g1', toolName: 'goal', args: { op: 'complete' } });
        send({ type: 'goal_updated', goal: done, state: { enabled: false, mode: 'exiting', goal: done } });
        send({ type: 'tool_execution_end', toolCallId: 'g1', toolName: 'goal', result: { content: [{ type: 'text', text: 'Goal: done\nStatus: complete' }] } });
        histRows.push({ type: 'mode_change', timestamp: new Date().toISOString(), mode: 'none' });
        histRows.push({ type: 'custom', customType: 'goal-completed', timestamp: new Date().toISOString(), data: { objective: done.objective, tokensUsed: done.tokensUsed, tokenBudget: done.tokenBudget, timeUsedSeconds: done.timeUsedSeconds } });
        writeHistory();
        goalState = null;
        try { fs.rmSync(goalFile, { force: true }); } catch {}
        send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Goal complete.' } });
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 120);
        setTimeout(() => send({ type: 'session_settled' }), 140);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/parallel')) {
        // Two background subagents: one finishes quickly, one stays live across
        // a reload so the Tasks panel and cancel action can be checked.
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const mk = (agent, description) => {
          const id = `sa${++fakeSubagentSeq}`;
          const item = { id, index: fakeSubagentSeq, agent, agentSource: 'user', description, task: description, status: 'running', progress: { id, index: fakeSubagentSeq, agent, status: 'running', description } };
          fakeSubagents.set(id, item);
          send({ type: 'subagent_lifecycle', payload: { id, index: item.index, agent, agentSource: 'user', description, status: 'started', parentToolCallId: `p${item.index}` } });
          send({ type: 'subagent_progress', payload: { index: item.index, agent, agentSource: 'user', task: description, parentToolCallId: `p${item.index}`, progress: item.progress } });
          return id;
        };
        const a = mk('Explore', 'Map the repository');
        const b = mk('Fixer', 'Patch the failing test');
        setTimeout(() => {
          fakeSubagents.delete(a);
          send({ type: 'subagent_lifecycle', payload: { id: a, index: 1, agent: 'Explore', agentSource: 'user', description: 'Map the repository', status: 'completed', parentToolCallId: 'p1' } });
        }, 400);
        setTimeout(() => send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Started two tasks.' } }), 100);
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 3000);
        setTimeout(() => send({ type: 'session_settled' }), 3020);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/gap')) {
        // Model latency: the card exists with nothing to show yet. Clicking it must
        // not unfold an empty box, and the first row must open it.
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        setTimeout(() => send({ type: 'message_update', assistantMessageEvent: { type: 'thinking', content: 'First thought.' } }), 1500);
        setTimeout(() => send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } }), 1650);
        setTimeout(() => send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'ok' } }), 1750);
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 5000);
        setTimeout(() => send({ type: 'session_settled' }), 5020);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/carry')) {
        // A turn that writes no plan: the unfinished one from the previous turn
        // continues here, and a reload must show the same carried card.
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const ts = new Date().toISOString();
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'No plan change.' }] } });
        writeHistory();
        send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'No plan change.' } });
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 300);
        setTimeout(() => send({ type: 'session_settled' }), 320);
        break;
      }
      if (typeof v.message === 'string' && v.message === '/plancomplete') {
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        setPlanStep(5);
        state.data.todoPhases = planPhases();
        send(state);
        const ts = new Date().toISOString();
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'toolCall', id: 'pc1', name: 'todo', arguments: { op: 'done' } }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'toolResult', toolCallId: 'pc1', isError: false, content: [{ type: 'text', text: todoText() }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Plan complete.' }] } });
        writeHistory();
        setTimeout(() => send({ type: 'tool_execution_end', toolCallId: 'pc1', toolName: 'todo', result: { content: [{ type: 'text', text: todoText() }] } }), 140);
        setTimeout(() => send({ type: 'message_update', assistantMessageEvent: { type: 'text', content: 'Plan complete.', partial: { content: [{ type: 'text', text: 'Plan complete.' }] } } }), 320);
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 400);
        setTimeout(() => send({ type: 'session_settled' }), 420);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/planturn')) {
        // A running turn that already has rows and a plan. Reloading it must keep
        // the live clock on the card that holds those rows, not on a new empty one.
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        setPlanStep(1);
        const ts = new Date().toISOString();
        try {
          fs.writeFileSync(sessionFile, [
            JSON.stringify({ type: 'session', id: 'fake', cwd: FAKE_CWD }),
            JSON.stringify({ type: 'message', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: v.message }] } }),
            JSON.stringify({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'toolCall', id: 'pt1', name: 'bash', arguments: { command: 'echo pt' } }] } }),
            JSON.stringify({ type: 'message', timestamp: ts, message: { role: 'toolResult', toolCallId: 'pt1', isError: false, content: [{ type: 'text', text: 'pt\n' }] } }),
          ].join('\n') + '\n');
        } catch {}
        send({ type: 'tool_execution_start', toolCallId: 'pt1', toolName: 'bash', args: { command: 'echo pt' } });
        send({ type: 'tool_execution_end', toolCallId: 'pt1', toolName: 'bash', result: { content: [{ type: 'text', text: 'pt\n' }] } });
        setTimeout(() => send({ type: 'tool_execution_start', toolCallId: 'pt2', toolName: 'bash', args: { command: 'echo late' } }), 4000);
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 8000);
        setTimeout(() => send({ type: 'session_settled' }), 8020);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/plan')) {
        // The plan advances while the turn runs: step 1 done, step 2 running.
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Working the plan.' } });
        planCalls += 1;
        const now = new Date().toISOString();
        histRows.push({ type: 'message', timestamp: now, message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        const mid = planCalls === 1 ? 1 : 3;
        setTimeout(() => { setPlanStep(mid); send({ type: 'tool_execution_end', toolCallId: 'p1', toolName: 'bash', result: {} }); }, 150);
        setTimeout(() => { setPlanStep(mid + 1); send({ type: 'tool_execution_end', toolCallId: 'p2', toolName: 'bash', result: {} }); }, 500);
        setTimeout(() => {
          const ts = new Date().toISOString();
          histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'toolCall', id: `td${planCalls}`, name: 'todo', arguments: { op: 'init' } }] } });
          histRows.push({ type: 'message', timestamp: ts, message: { role: 'toolResult', toolCallId: `td${planCalls}`, isError: false, content: [{ type: 'text', text: todoText() }] } });
          histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Working the plan.' }] } });
          writeHistory();
        }, 640);
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 700);
        setTimeout(() => send({ type: 'session_settled' }), 720);
        break;
      }
      if (typeof v.message === 'string' && v.message === '/interleaved') {
        // A turn with assistant text between tool runs plus a background-job
        // completion notice: the text segments must stay assistant messages and
        // the job notice must stay a separate event, live and after reload.
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const ts = new Date().toISOString();
        const assistantText = (text) => {
          send({ type: 'message_start', message: { role: 'assistant' } });
          send({ type: 'message_update', assistantMessageEvent: { type: 'text', content: text, partial: { content: [{ type: 'text', text }] } } });
          send({ type: 'message_end', message: { role: 'assistant' } });
        };
        const jobNotice = '<system-notice>\nBackground job job-interleaved (echo hi) has completed. Resume your work using the result below.\n<task-result id="job-interleaved" agent="explore" status="completed" duration="1s">\n<output>exit 0\ninterleaved output</output>\n</task-result>\n</system-notice>';
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Checking the files first.' }, { type: 'toolCall', id: 'i1', name: 'bash', arguments: { command: 'echo one' } }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'toolResult', toolCallId: 'i1', isError: false, content: [{ type: 'text', text: 'ok\n' }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Running the second check.' }, { type: 'toolCall', id: 'i2', name: 'bash', arguments: { command: 'echo two' } }] } });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'toolResult', toolCallId: 'i2', isError: false, content: [{ type: 'text', text: 'ok\n' }] } });
        histRows.push({ type: 'custom_message', customType: 'async-result', display: true, content: jobNotice, timestamp: ts });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Final answer after both checks.' }] } });
        writeHistory();
        assistantText('Checking the files first.');
        send({ type: 'tool_execution_start', toolCallId: 'i1', toolName: 'bash', args: { command: 'echo one' } });
        setTimeout(() => {
          send({ type: 'tool_execution_end', toolCallId: 'i1', toolName: 'bash', result: { content: [{ type: 'text', text: 'ok\n' }] } });
          assistantText('Running the second check.');
          send({ type: 'tool_execution_start', toolCallId: 'i2', toolName: 'bash', args: { command: 'echo two' } });
        }, 80);
        setTimeout(() => {
          send({ type: 'tool_execution_end', toolCallId: 'i2', toolName: 'bash', result: { content: [{ type: 'text', text: 'ok\n' }] } });
          send({ type: 'message_end', message: { role: 'custom', customType: 'async-result', display: true, content: jobNotice, id: 'job-interleaved-note' } });
          assistantText('Final answer after both checks.');
        }, 160);
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 450);
        setTimeout(() => send({ type: 'session_settled' }), 470);
        break;
      }
      if (typeof v.message === 'string' && v.message === '/timing') {
        // A text-only turn with a stable duration: live and reload must both show
        // one Worked-for footer with the elapsed time and ending clock time.
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const started = Date.now();
        histRows.push({ type: 'message', timestamp: new Date(started).toISOString(), message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        setTimeout(() => {
          send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Timed answer.' } });
          const ended = Date.now();
          histRows.push({ type: 'message', timestamp: new Date(ended).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Timed answer.' }] } });
          writeHistory();
          send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true });
          send({ type: 'session_settled' });
        }, 1250);
        break;
      }
      if (typeof v.message === 'string' && (v.message === '/errorload' || v.message === '/abortload')) {
        // Persisted failed/aborted stopReason: live and reload must both render the
        // red failure footer with the same state and duration.
        const abortedTurn = v.message === '/abortload';
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const started = Date.now();
        histRows.push({ type: 'message', timestamp: new Date(started).toISOString(), message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        setTimeout(() => {
          send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Partial answer.' } });
          const ended = Date.now();
          histRows.push({
            type: 'message',
            timestamp: new Date(ended).toISOString(),
            message: { role: 'assistant', stopReason: abortedTurn ? 'aborted' : 'error', content: [{ type: 'text', text: 'Partial answer.' }] },
          });
          writeHistory();
          send({
            type: 'prompt_result',
            id: v.id,
            agentInvoked: true,
            status: abortedTurn ? 'aborted' : 'error',
            error: abortedTurn ? undefined : { message: 'stream closed', code: 'transient' },
          });
        }, 550);
        break;
      }
      if (typeof v.message === 'string' && v.message === '/retry') {
        // Runtime retry/fallback telemetry: maps to status rows inside the live
        // activity card (Paseo event-mapper) instead of disappearing or becoming
        // transcript event bars. A notice is a notification banner.
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const started = Date.now();
        histRows.push({ type: 'message', timestamp: new Date(started).toISOString(), message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        send({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 1500, errorMessage: 'rate limited' });
        setTimeout(() => {
          send({ type: 'notice', level: 'warning', message: 'Provider rate limited; retrying.' });
          send({ type: 'auto_retry_end', attempt: 1, success: false, finalError: 'still rate limited' });
        }, 120);
        setTimeout(() => send({ type: 'auto_retry_start', attempt: 2, maxAttempts: 3, delayMs: 500, errorMessage: 'retrying once more' }), 160);
        setTimeout(() => send({ type: 'auto_retry_end', attempt: 2, success: true }), 280);
        setTimeout(() => send({ type: 'retry_fallback_applied', role: 'model', from: 'provider/primary', to: 'provider/backup' }), 340);
        setTimeout(() => send({ type: 'retry_fallback_succeeded', role: 'model', model: 'provider/backup' }), 390);
        setTimeout(() => {
          send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Recovered answer.' } });
          const ended = Date.now();
          histRows.push({ type: 'message', timestamp: new Date(ended).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Recovered answer.' }] } });
          writeHistory();
          send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true });
          send({ type: 'session_settled' });
        }, 650);
        break;
      }
      if (typeof v.message === 'string' && (v.message === '/skill:demo' || v.message.startsWith('/skill:demo '))) {
        // OMP persists /skill prompts as a custom_message with attribution user,
        // not as a user message. Live shows one optimistic bubble; reload rebuilds
        // the same `/skill:name args` bubble instead of a tool row with the skill body.
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const started = Date.now();
        const args = v.message.slice('/skill:demo'.length).trim();
        const skillBody = '[IMPORTANT: User invoked the "demo" skill; follow its instructions.]\n\n# Demo skill';
        const details = { name: 'demo', path: '/skills/demo/SKILL.md', args };
        histRows.push({ type: 'custom_message', customType: 'skill-prompt', display: true, attribution: 'user', content: skillBody, details, id: 'skill-1', timestamp: new Date(started).toISOString() });
        setTimeout(() => {
          send({ type: 'message_end', message: { role: 'custom', customType: 'skill-prompt', display: true, attribution: 'user', content: skillBody, details, id: 'skill-1' } });
          send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Skill applied.' } });
          const ended = Date.now();
          histRows.push({ type: 'message', timestamp: new Date(ended).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Skill applied.' }] } });
          writeHistory();
          send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true });
          send({ type: 'session_settled' });
        }, 800);
        break;
      }
      if (typeof v.message === 'string' && v.message === '/events') {
        // Paseo-style reduction: this prompt fires model/effort/tier/TTSR/custom/
        // unknown control events plus compaction, visible system-notice, advisor
        // and plain custom messages. Only compaction stays an event; notices
        // become banners and visible custom messages become tool rows.
        const customEnd = (msg) => send({ type: 'message_end', message: { role: 'custom', ...msg } });
        const notice = '<system-notice>\n2 background jobs have completed. Resume your work using the results below.\n<task-result id="job-1" agent="explore" status="completed">\n<output>job output line</output>\n</task-result>\n</system-notice>';
        const advisorContent = '<advisory severity="blocker">Add an authorization check.</advisory>\n<advisory severity="concern">Exercise the failure path.</advisory>';
        const advisorDetails = { notes: [
          { note: 'Add an authorization check.', severity: 'blocker', advisor: 'security' },
          { note: 'Exercise the failure path.', severity: 'concern' },
        ] };
        const failedNotice = '<system-notice>\nJob failed without a result tag.\n<task-result status="failed">boom</task-result>\n</system-notice>';
        send({ type: 'response', command: 'prompt', id: v.id, success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const ts = new Date().toISOString();
        histRows.push({ type: 'model_change', timestamp: ts, model: 'fake/fake-1' });
        histRows.push({ type: 'thinking_level_change', timestamp: ts, thinkingLevel: 'high' });
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: '/events' }] } });
        send({ type: 'model_changed' });
        send({ type: 'thinking_level_changed', thinkingLevel: 'low' });
        send({ type: 'service_tier_change', serviceTier: 'priority' });
        send({ type: 'ttsr_triggered', rules: [{ name: 'rule-a', path: 'a', content: 'x' }, { name: 'rule-b', path: 'b', content: 'y' }] });
        send({ type: 'auto_compaction_start', reason: 'context-full', action: 'context-full' });
        send({ type: 'auto_compaction_end', action: 'context-full', result: { summary: 'Archived earlier turns' }, aborted: false });
        send({ type: 'custom', customType: 'demo-event', data: { note: 'hello' } });
        send({ type: 'custom', customType: 'session_activation' });
        // No display field: OMP legacy rows are visible unless display === false.
        customEnd({ customType: 'demo-note', content: 'Demo note for user' });
        customEnd({ customType: 'async-result', display: true, content: notice });
        customEnd({ customType: 'advisor', display: true, content: advisorContent, details: advisorDetails });
        customEnd({ customType: 'launch-completion', display: true, content: 'Supervised process test8797 exited with exit code 0.' });
        customEnd({ customType: 'async-result', display: true, content: failedNotice });
        customEnd({ customType: 'hidden-note', display: false, content: 'Should not show' });
        send({ type: 'demo_unknown_event', detail: 'x' });
        histRows.push({ type: 'model_change', timestamp: ts, model: 'fake/fake-2' });
        histRows.push({ type: 'thinking_level_change', timestamp: ts, thinkingLevel: 'low' });
        histRows.push({ type: 'service_tier_change', timestamp: ts, serviceTier: 'priority' });
        histRows.push({ type: 'ttsr_injection', timestamp: ts, injectedRules: ['rule-a', 'rule-b'] });
        histRows.push({ type: 'compaction', timestamp: ts, summary: 'Archived earlier turns' });
        histRows.push({ type: 'custom', customType: 'demo-event', timestamp: ts, data: { note: 'hello' } });
        histRows.push({ type: 'custom', customType: 'session_activation', timestamp: ts });
        histRows.push({ type: 'custom_message', customType: 'demo-note', content: 'Demo note for user', timestamp: ts });
        histRows.push({ type: 'custom_message', customType: 'async-result', display: true, content: notice, timestamp: ts });
        histRows.push({ type: 'custom_message', customType: 'advisor', display: true, content: advisorContent, details: advisorDetails, timestamp: ts });
        histRows.push({ type: 'custom_message', customType: 'launch-completion', display: true, content: 'Supervised process test8797 exited with exit code 0.', timestamp: ts });
        histRows.push({ type: 'custom_message', customType: 'async-result', display: true, content: failedNotice, timestamp: ts });
        histRows.push({ type: 'custom_message', customType: 'hidden-note', display: false, content: 'Should not show', timestamp: ts });
        histRows.push({ type: 'demo_unknown_event', timestamp: ts, detail: 'x' });
        state.data.model = { name: 'Next Fake Model', provider: 'fake', id: 'fake-2' };
        state.data.thinkingLevel = 'low';
        histRows.push({ type: 'message', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Events recorded.' }] } });
        writeHistory();
        send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'Events recorded.' } });
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 300);
        setTimeout(() => send({ type: 'session_settled' }), 320);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/showimage ')) {
        // Markdown local-image fixture: the browser must load a file path from
        // disk through the local-image route (not just show the alt title).
        const img = v.message.slice('/showimage '.length).trim();
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        const text = `Generated image:

![local shot](${img})`;
        const now = new Date().toISOString();
        histRows.push({ type: 'message', timestamp: now, message: { role: 'user', content: [{ type: 'text', text: v.message }] } });
        histRows.push({ type: 'message', timestamp: now, message: { role: 'assistant', content: [{ type: 'text', text }] } });
        writeHistory();
        send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: text } });
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: true }), 200);
        setTimeout(() => send({ type: 'session_settled' }), 220);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/steer')) {
        // Mirrors a steered continuation: the engine settles the first turn with
        // `sessionSettled:false`, runs the continuation, then reports idle with
        // `session_settled`. Ending the page on prompt_result alone left it on
        // "replying" after the chat was done.
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
        send({ type: 'agent_start' });
        send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: 'First part.' } });
        setTimeout(() => send({ type: 'prompt_result', id: v.id, agentInvoked: true, status: 'completed', sessionSettled: false }), 120);
        setTimeout(() => send({ type: 'agent_start' }), 140);
        setTimeout(() => send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: ' Continued part.' } }), 400);
        setTimeout(() => send({ type: 'session_settled' }), 900);
        break;
      }
      if (typeof v.message === 'string' && v.message.startsWith('/refresh-models')) {
        // Mirrors omp: the extension command finishes without invoking the model,
        // and prompt_result carries the request id the web correlates.
        send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: false } });
        const provider = v.message.split(/\s+/)[1] || '';
        if (provider && !modelPicker.data.rows.some((r) => r.id === 'fake-refreshed')) {
          modelPicker.data.rows.push({
            provider,
            id: 'fake-refreshed',
            name: 'Refreshed Model',
            contextWindow: 1000,
            input: ['text'],
            reasoning: false,
            cost: { input: 0, output: 0 },
            current: false,
          });
          modelPicker.data.total = modelPicker.data.rows.length;
        }
        setTimeout(() => send({
          type: 'prompt_result',
          id: v.id,
          agentInvoked: false,
          status: 'completed',
          sessionSettled: true,
        }), 50);
        break;
      }
      send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
      promptText = typeof v.message === 'string' ? v.message : '';
      aborted = false;
      answerPrompt(promptText, ++turnSeq).catch(() => {});
      break;
    case 'abort':
      aborted = true;
      turnSeq += 1;
      send({ type: 'prompt_result', status: 'aborted' });
      break;
    case 'update_check':
      send({ type: 'update', current: '0.2.4', latest: '0.2.5', available: true, engine: '19.4.4' });
      break;
    case 'update_run':
      // The bridge answers with update_result; the fake never updates anything.
      // Report step keys/new lines like the real updater's OMP_PROGRESS stream.
      setTimeout(() => send({ type: 'update_progress', pct: 8, step: 'prepare', line: '' }), 60);
      setTimeout(() => send({ type: 'update_progress', pct: 24, step: 'custom', line: 'config, extensions, skills' }), 180);
      setTimeout(() => send({ type: 'update_progress', pct: 50, step: 'web_download', line: 'omp-web-darwin-arm64' }), 520);
      setTimeout(() => send({ type: 'update_progress', pct: 86, step: 'engine', line: '' }), 760);
      setTimeout(() => send({ type: 'update_result', layer: v.layer || 'all', ok: true, detail: '' }), 2300);
      break;
    default:
      if (v.id) send({ type: 'response', id: v.id, command: v.type, success: true, data: {} });
      break;
  }
});

send({ type: 'ready' });
const keep = setInterval(() => {}, 1 << 30);
process.on('SIGTERM', () => {
  clearInterval(keep);
  process.exit(0);
});
