#!/usr/bin/env node
// Minimal omp RPC stand-in for UI tests: no model calls, canned stream.
// Run omp-web with OMP_BIN=/abs/path/to/fake-omp.js.
'use strict';

const readline = require('readline');

const send = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    steeringMode: 'queue',
    followUpMode: 'queue',
    interruptMode: 'queue',
    todoPhases: [],
    queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
    sessionFile: '',
  },
};

const modelPicker = {
  type: 'response',
  command: 'get_model_picker',
  success: true,
  data: {
    total: 1,
    rows: [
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
    ],
  },
};

async function answerPrompt() {
  send({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'thinking',
      content: 'Canned reasoning line one.\nCanned reasoning line two.',
    },
  });
  await sleep(350);
  send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } });

  send({
    type: 'tool_execution_start',
    toolName: 'bash',
    args: { command: 'echo fake-output' },
  });
  for (const chunk of ['fake-output\n', 'line-two\n']) {
    await sleep(300);
    send({ type: 'tool_execution_update', partialResult: chunk });
  }
  await sleep(300);
  send({ type: 'tool_execution_end', result: 'fake-output\nline-two\n' });
  await sleep(250);

  const text = [
    'Fake response line one.\n',
    'Fake response line two with more words to grow the bubble.\n',
    'Fake response line three, staying completely offline.\n',
  ];
  for (const chunk of text) {
    send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: chunk } });
    await sleep(300);
  }
  send({ type: 'prompt_result' });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return;
  }
  switch (v.type) {
    case 'get_state':
      send(state);
      break;
    case 'get_model_picker':
      send(modelPicker);
      break;
    case 'get_available_commands':
      send(commands);
      break;
    case 'prompt':
      send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
      answerPrompt().catch(() => {});
      break;
    case 'abort':
      send({ type: 'prompt_result' });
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
